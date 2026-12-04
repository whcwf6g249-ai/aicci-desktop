import express from "express";
import type { Request, Response, NextFunction } from "express";
import { lstatSync, withFileAccess } from "@toonflow/file";
import { createHash, timingSafeEqual } from "node:crypto";
import { join, resolve } from "node:path";
import { error } from "@/lib/responseFormat";

// ACT: 设置 UPDATE_TOKEN 后所有更新文件都要求 Bearer 鉴权；未设置时保持公开，兼容本地测试。
function readToken() {
  return (process.env.UPDATE_TOKEN ?? process.env.AICCI_UPDATE_TOKEN ?? "").trim();
}

// ACT: 设置 UPDATE_VERIFY_URL 后，除固定密钥外还接受该地址鉴权通过的密钥（填网关的 /v1/models，实现一个 API 密钥通用）。
function readVerifyUrl() {
  return (process.env.UPDATE_VERIFY_URL ?? "").trim();
}

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requestToken(req: Request) {
  const header = req.headers.authorization ?? "";
  if (header.startsWith("Bearer ")) return header.slice(7).trim();
  const custom = req.headers["x-update-token"];
  return typeof custom === "string" ? custom.trim() : "";
}

export function createApp(publicDirectory: string) {
  const app = express();
  const publicDir = resolve(publicDirectory);
  const token = readToken();
  const verifyUrl = readVerifyUrl();
  const verifyCache = new Map<string, number>();
  const verifyTtl = 5 * 60_000;
  const hasAuth = Boolean(token || verifyUrl);

  // ACT: 上游网关鉴权结果缓存 5 分钟，命中后不再为每个更新包请求回源校验。
  async function verifyUpstream(supplied: string) {
    const cacheKey = createHash("sha256").update(supplied).digest("hex");
    const now = Date.now();
    const expiry = verifyCache.get(cacheKey);
    if (expiry && expiry > now) return true;
    try {
      const response = await fetch(verifyUrl, {
        headers: { Authorization: `Bearer ${supplied}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return false;
      if (verifyCache.size > 500) for (const [key, expires] of verifyCache) if (expires <= now) verifyCache.delete(key);
      verifyCache.set(cacheKey, now + verifyTtl);
      return true;
    } catch {
      return false;
    }
  }

  app.set("case sensitive routing", true);
  app.disable("x-powered-by");
  app.disable("etag");

  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // 探活用，不暴露目录内容，也不需要鉴权。
  app.get("/healthz", (_req, res) => {
    res.json({ ok: true, auth: token ? "bearer" : verifyUrl ? "upstream" : "none" });
  });

  app.use(async (req, res, next) => {
    if (!hasAuth) return next();
    const supplied = requestToken(req);
    if (token && safeEqual(supplied, token)) return next();
    if (verifyUrl && supplied && await verifyUpstream(supplied)) return next();
    res.set("WWW-Authenticate", 'Bearer realm="aicci-updates"');
    res.status(401).json(error("更新密钥无效或缺失", null, 401));
  });

  app.use(async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.set("Allow", "GET, HEAD").status(405).end();
      return;
    }
    const name = req.path.slice(1);
    const filePath = join(publicDir, name);
    // ACT: 只服务发布器生成的平铺 ASCII 文件名，不解码 URL，也不跟随符号链接。
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) || !lstatSync(filePath, { throwIfNoEntry: false })?.isFile()) {
      res.status(404).end();
      return;
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    // Bun 在响应头发出前断开只触发请求 aborted，不能只监听响应 close。
    req.once("aborted", cancel);
    res.once("close", cancel);
    try {
      await withFileAccess([filePath], "read", () => new Promise<void>((resolve, reject) => {
        if (req.aborted || res.destroyed) return resolve();
        res.sendFile(filePath, { cacheControl: false, lastModified: false, etag: false }, err => err ? reject(err) : resolve());
      }), controller.signal);
    } catch (error) {
      if (!controller.signal.aborted && !req.aborted && !res.destroyed) throw error;
    } finally {
      req.off("aborted", cancel);
      res.off("close", cancel);
    }
  });

  app.use((err: Error & { status?: number; code?: string }, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const status = err.status ?? (err.code === "ENOENT" ? 404 : 500);
    const message = status >= 500 ? "服务器内部错误" : err.message;
    res.status(status).json(error(message, null, status));
  });
  return app;
}
