import conf from "@/utils/conf";

// ACT: 本地版统一密钥。一份 AICCI Key 同时驱动文本、图像、视频、语音与内置 Claude Code，
// 用户只需在「API 密钥」面板填写一次；任何供应商单独填写的 Key 仍然优先，便于临时切换。
export function getAicciApiKey() {
  return normalizeAicciApiKey(conf.get("settings.aicciApiKey"));
}

export function getAicciBaseUrl() {
  const providers = conf.get("settings", {}).customProviders;
  const configured = Array.isArray(providers) ? providers.find(item => isAicciProvider(item?.id))?.apiUrl : undefined;
  const savedUrl = typeof configured === "string" ? configured.trim() : "";
  const url = new URL(process.env.TOONFLOW_AICCI_BASE_URL?.trim() || savedUrl || "https://api.lolol1010.icu");
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("AICCI Base URL 须使用 HTTP 或 HTTPS，且不能包含认证信息、查询参数或片段");
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "").replace(/\/v1$/i, "")}`;
}

export function getAicciMediaKey() {
  return getAicciApiKey() || normalizeAicciApiKey(conf.get("settings.mediaProviderConfigs.aicci.apiKey"));
}

export function normalizeAicciApiKey(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/^Bearer(?:\s+|$)/i, "").trim() : "";
}

export function isAicciProvider(id: unknown) {
  return typeof id === "string" && id.toLowerCase() === "aicci";
}

export function applyAicciApiKey<T extends { id?: unknown; apiKey?: unknown }>(provider: T): T {
  if (!provider || !isAicciProvider(provider.id)) return provider;
  if (typeof provider.apiKey === "string" && provider.apiKey.trim()) return provider;
  const apiKey = getAicciApiKey();
  return (apiKey ? { ...provider, apiKey } : provider) as T;
}

// ACT: 媒体供应商配置同样回落到统一密钥；单独填写的 Key 保留优先权。
export function applyAicciMediaConfig<T extends Record<string, unknown>>(id: string, config: T): T {
  if (!isAicciProvider(id)) return config;
  const apiKey = getAicciMediaKey();
  return (apiKey ? { ...config, apiKey } : config) as T;
}

// ACT: 内置 AICCI 的供应商级 Key 会覆盖统一密钥。历史配置（测试 Key、旧账号 Key）残留时，
// 用户改了「API 密钥」仍会走旧 Key，表现为余额/权限不对。启动时清理一次，统一密钥非空才执行。
export function clearAicciProviderKeys(settings: Record<string, unknown>) {
  if (!normalizeAicciApiKey(settings.aicciApiKey)) return false;
  let changed = false;
  const providers = settings.customProviders;
  if (Array.isArray(providers)) {
    settings.customProviders = providers.map(provider => {
      const item = provider as { id?: unknown; apiKey?: unknown } | null | undefined;
      if (!item || !isAicciProvider(item.id) || typeof item.apiKey !== "string" || !item.apiKey.trim()) return provider;
      changed = true;
      return { ...item, apiKey: "" };
    });
  }
  const configs = settings.mediaProviderConfigs;
  if (configs && typeof configs === "object" && !Array.isArray(configs)) {
    const map = configs as Record<string, unknown>;
    const current = map.aicci;
    if (current && typeof current === "object" && !Array.isArray(current)) {
      const entry = current as Record<string, unknown>;
      if (typeof entry.apiKey === "string" && entry.apiKey.trim()) {
        settings.mediaProviderConfigs = { ...map, aicci: { ...entry, apiKey: "" } };
        changed = true;
      }
    }
  }
  return changed;
}

export function normalizeAicciCredentialOverride() {
  const settings = { ...conf.get("settings", {}) };
  if (clearAicciProviderKeys(settings)) conf.set("settings", settings);
}
