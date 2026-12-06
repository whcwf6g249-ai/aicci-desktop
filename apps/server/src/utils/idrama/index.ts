import type { Express } from "express";
import { dirname, resolve } from "node:path";
import { existsSync } from "@toonflow/file";
import { openStudio } from "@toonflow/idrama/server";
import { createLlmService } from "@toonflow/idrama/llm";
import { ensureAicciCatalog } from "@/utils/ai/aicciCatalog";
import { getConfiguredProviders } from "@/utils/ai/provider";
import conf from "@/utils/conf";
import { getAicciApiKey, getAicciBaseUrl, isAicciProvider } from "@/utils/credential";
import { getRuntimePlatform } from "@/lib/platform";
import { isLocalHostRequest } from "@/utils/workspace";
import { createStudioVideo } from "./video";

function createStudioLlm() {
  let service: ReturnType<typeof createLlmService> | undefined;
  let previous = "";
  function current() {
    const apiKey = getAicciApiKey();
    const baseUrl = `${getAicciBaseUrl()}/v1`;
    const provider = getConfiguredProviders().find(item => isAicciProvider(item.id));
    const entries: { id?: unknown; type?: unknown }[] = Array.isArray(provider?.models) ? provider.models : [];
    const allowedModels = [...new Set(entries.flatMap(item => typeof item?.id === "string" && (!item.type || item.type === "text") ? [item.id] : []))];
    const model = allowedModels.find(id => /^ak-gpt-.*-sol$/i.test(id)) || allowedModels[0] || "";
    const settings = JSON.stringify([apiKey, baseUrl, allowedModels, model]);
    if (!service || settings !== previous) {
      service = createLlmService({ apiKey: model ? apiKey : "", baseUrl, allowedModels, model });
      previous = settings;
    }
    return service;
  }
  return {
    status: () => current().status(),
    chat: (...args: Parameters<ReturnType<typeof current>["chat"]>) => current().chat(...args),
    chatStream: (...args: Parameters<ReturnType<typeof current>["chatStream"]>) => current().chatStream(...args),
  };
}

export function mountIdrama(app: Express) {
  const dataDir = resolve(dirname(conf.path), "idrama");
  let studio: ReturnType<typeof openStudio> | undefined;
  let disposed = false;
  const enabled = () => !disposed && !getRuntimePlatform().mobile && conf.get("settings", {}).multiTenantEnabled !== true;
  const open = () => studio ??= openStudio({
    dataDir, llm: createStudioLlm(), video: createStudioVideo(dataDir, enabled),
  }).catch(error => {
    studio = undefined;
    throw error;
  });

  // 已使用过的工作台在宿主启动时恢复队列，首次使用前无需创建数据库。
  if (enabled() && existsSync(resolve(dataDir, "idrama.sqlite"))) void open().catch(error => console.error("导演工坊恢复失败", error));
  app.locals.closeIdrama = async () => {
    disposed = true;
    const current = studio;
    studio = undefined;
    if (current) await (await current).close();
  };

  app.use("/idrama", async (req, res, next) => {
    const site = req.get("sec-fetch-site");
    const origin = req.get("origin");
    const localOrigin = `${req.protocol}://${req.get("host")}`;
    const api = req.path.startsWith("/api/");
    const write = req.method !== "GET" && req.method !== "HEAD";
    if (!enabled() || !isLocalHostRequest(req) ||
        (origin && origin !== localOrigin) || (site && site !== "same-origin" && site !== "none") ||
        (api && write && req.get("x-toonflow-workspace") !== "1")) {
      res.status(403).json({ message: "互动剧导演工坊仅允许本机 AICCI 页面访问" });
      return;
    }
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
    if (!api) {
      next();
      return;
    }
    // 项目和媒体上传由工作台自己的限额与流式处理控制。
    if (req.path === "/api/llm/status" && getAicciApiKey()) void ensureAicciCatalog().catch(() => {});
    await (await open()).handle(req, res);
  });
}
