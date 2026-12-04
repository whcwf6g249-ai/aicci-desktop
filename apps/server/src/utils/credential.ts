import conf from "@/utils/conf";

// ACT: 本地版统一密钥。一份 AICCI Key 同时驱动文本、图像、视频、语音与内置 Claude Code，
// 用户只需在「API 密钥」面板填写一次；任何供应商单独填写的 Key 仍然优先，便于临时切换。
export function getAicciApiKey() {
  const value: unknown = conf.get("settings.aicciApiKey");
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
  if (typeof config.apiKey === "string" && config.apiKey.trim()) return config;
  const apiKey = getAicciApiKey();
  return (apiKey ? { ...config, apiKey } : config) as T;
}
