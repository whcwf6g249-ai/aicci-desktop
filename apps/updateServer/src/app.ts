import express from "express";
import type { Request, Response, NextFunction } from "express";
import { lstatSync, withFileAccess } from "@toonflow/file";
import { createHash, timingSafeEqual } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import supportQr from "@toonflow/assets/communityQr.jpg" with { type: "file" };
import { error } from "@/lib/responseFormat";
import { findDownload, latestDownloadVersion, listDownloads, renderDownloadPage } from "@/downloads";

// ACT: 设置 UPDATE_TOKEN 后所有更新文件都要求 Bearer 鉴权；未设置时保持公开，兼容本地测试。
function readToken() {
  return (process.env.UPDATE_TOKEN ?? process.env.AICCI_UPDATE_TOKEN ?? "").trim();
}

// ACT: 设置 UPDATE_VERIFY_URL 后，除固定密钥外还接受该地址鉴权通过的密钥（填网关的 /v1/models，实现一个 API 密钥通用）。
function readVerifyUrl() {
  return (process.env.UPDATE_VERIFY_URL ?? "").trim();
}

// ACT: 设置 DOWNLOAD_MIRROR_BASE 后，下载页主按钮改走该镜像（如 TOS 传输加速域名），本站链接作为备用。
// 未设置时保持原行为，零配置变更。示例：https://6663.tos-accelerate.volces.com
function readDownloadMirror() {
  return (process.env.DOWNLOAD_MIRROR_BASE ?? "").trim().replace(/\/+$/, "");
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

// ACT: 下载页与安装包对外公开，更新清单和增量补丁仍走鉴权；大文件保留 Range 与断点续传。
function serveFile(req: Request, res: Response, filePath: string, downloadName?: string) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  // Bun 在响应头发出前断开只触发请求 aborted，不能只监听响应 close。
  req.once("aborted", cancel);
  res.once("close", cancel);
  return withFileAccess([filePath], "read", () => new Promise<void>((done, fail) => {
    if (req.aborted || res.destroyed) return done();
    if (downloadName) res.attachment(downloadName);
    res.sendFile(filePath, { cacheControl: false, lastModified: false, etag: false }, err => err ? fail(err) : done());
  }), controller.signal).catch(err => {
    if (!controller.signal.aborted && !req.aborted && !res.destroyed) throw err;
  }).finally(() => {
    req.off("aborted", cancel);
    res.off("close", cancel);
  });
}

export function createApp(publicDirectory: string) {
  const app = express();
  const publicDir = resolve(publicDirectory);
  const token = readToken();
  const verifyUrl = readVerifyUrl();
  const mirrorBase = readDownloadMirror();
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

  const pageRevision = createHash("sha256").update(renderDownloadPage([])).digest("hex").slice(0, 16);
  const qrFile = resolve(dirname(fileURLToPath(import.meta.url)), supportQr);
  function downloadRelease(assets: ReturnType<typeof listDownloads>) {
    const version = latestDownloadVersion(assets);
    return { version, id: `${pageRevision}:${version}` };
  }

  app.get("/supportQr.jpg", async (req, res) => {
    res.set("Cache-Control", "public, max-age=3600");
    await serveFile(req, res, qrFile);
  });

  // 客户端下载页公开访问，方便直接发给新用户；更新清单与增量补丁仍需密钥。
  app.get("/", (_req, res) => {
    const assets = listDownloads(publicDir);
    res.set("Cache-Control", "no-cache").type("html").send(renderDownloadPage(assets, mirrorBase, downloadRelease(assets).id));
  });

  app.get("/downloads.json", (_req, res) => {
    const assets = listDownloads(publicDir);
    res.json({ assets, mirrorBase, release: downloadRelease(assets) });
  });

  app.get("/download/:name", async (req, res) => {
    const asset = findDownload(publicDir, req.params.name);
    if (!asset) {
      res.status(404).end();
      return;
    }
    res.set("Cache-Control", "public, max-age=3600");
    await serveFile(req, res, join(publicDir, asset.file), asset.file);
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
    await serveFile(req, res, filePath);
  });

  app.use((err: Error & { status?: number; code?: string }, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const status = err.status ?? (err.code === "ENOENT" ? 404 : 500);
    const message = status >= 500 ? "服务器内部错误" : err.message;
    res.status(status).json(error(message, null, status));
  });
  return app;
}
