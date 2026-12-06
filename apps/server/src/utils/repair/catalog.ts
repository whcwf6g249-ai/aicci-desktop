import { createHash } from "node:crypto";
import { getAicciBaseUrl, getAicciMediaKey, isAicciProvider } from "@/utils/credential";
import { getConfiguredProviders } from "@/utils/ai/provider";

// ACT: 模型接入契约（catalog）拉取。
// 这是纯 GET 查询，不提交生成任务、不消耗额度；仅在用户主动修复时按需调用。
// 目录随上游数据库更新，因此接入文档必须实时读取，不能写死在发行包里。

export type CatalogField = {
  name: string;
  type?: string;
  required?: boolean;
  description?: string;
  default?: unknown;
  const?: unknown;
  enum?: unknown[];
  aliases?: string[];
  min?: number;
  max?: number;
  max_items?: number;
  format?: string;
};

export type ModelContract = {
  id: string;
  category?: string;
  primary_protocol?: string;
  protocols?: string[];
  endpoints?: {
    submit?: { method?: string; path?: string; content_type?: string };
    poll?: { method?: string; path?: string };
    content?: { method?: string; path?: string };
    upload?: { method?: string; path?: string };
    quote?: { method?: string; path?: string };
    price?: { method?: string; path?: string };
  };
  pricing?: { currency?: string; unit?: string; amount?: number; rates?: Record<string, number>; tiers?: unknown[] };
  request?: {
    model_field?: string;
    content_type?: string;
    fields?: CatalogField[];
    sample?: Record<string, unknown>;
  };
  response?: {
    mode?: string;
    submit?: { id_path?: string };
    result_path?: string;
    b64_path?: string;
    content?: { method?: string; path?: string };
    poll?: {
      status_path?: string; success?: string[]; failure?: string[]; progress_path?: string;
      result_path?: string; error_path?: string; tracks_path?: string;
    };
    error_path?: string;
  };
  capabilities?: {
    durations?: number[]; resolutions?: string[]; aspect_ratios?: string[];
    max_images?: number; max_videos?: number; max_audios?: number; max_references?: number; max_total?: number;
    min_input_duration?: number; max_input_duration?: number;
    duration_resolution_map?: unknown;
    durationResolutionMap?: unknown;
    mode?: unknown;
    modes?: unknown;
    audio?: boolean | "optional";
  };
};

const TTL = 10 * 60_000;
const TIMEOUT = 15_000;
const cache = new Map<string, { at: number; value?: ModelContract }>();

export type RepairAuth = { baseUrl: string; apiKey: string };

// ACT: 按 providerId 解析出可用的网关地址与密钥。
// AICCI 走统一密钥；自定义供应商走自身配置，避免把 AICCI 的 key 发到第三方站点。
export function resolveProviderAuth(providerId?: string): RepairAuth | undefined {
  const wanted = providerId?.trim().toLowerCase();
  if (!wanted || isAicciProvider(wanted)) {
    const apiKey = getAicciMediaKey();
    if (apiKey) return { baseUrl: getAicciBaseUrl(), apiKey };
  }
  const configured = getConfiguredProviders().find(item => typeof item?.id === "string" && item.id.toLowerCase() === wanted);
  if (configured) {
    const apiKey = typeof configured.apiKey === "string" ? configured.apiKey.trim() : "";
    const apiUrl = typeof configured.apiUrl === "string" ? configured.apiUrl.trim() : "";
    if (apiUrl && apiKey) return { baseUrl: apiUrl, apiKey };
  }
  return undefined;
}

function catalogUrl(baseUrl: string, modelId: string) {
  const url = new URL(baseUrl);
  // ACT: 兼容用户把 Base URL 填成 .../v1 的写法，避免拼出 /v1/v1/model-catalog。
  url.pathname = `${url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "")}/v1/model-catalog/${encodeURIComponent(modelId)}`;
  url.search = "compact=0";
  return url;
}

export async function getModelContract(modelId: string, auth?: RepairAuth): Promise<ModelContract | undefined> {
  const trimmed = modelId.trim();
  if (!trimmed || !auth) return undefined;
  const key = `${createHash("sha256").update(auth.apiKey).digest("hex")}::${auth.baseUrl}::${trimmed}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  try {
    const response = await fetch(catalogUrl(auth.baseUrl, trimmed), {
      headers: { Authorization: `Bearer ${auth.apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) cache.set(key, { at: Date.now(), value: undefined });
      return undefined;
    }
    const body = await response.json().catch(() => null) as ModelContract | null;
    const value = body && typeof body === "object" && body.id === trimmed ? body : undefined;
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    // ACT: 网络失败不缓存，允许用户修好网络后立即重试。
    return undefined;
  }
}

export function clearModelContractCache(modelId?: string) {
  if (!modelId) { cache.clear(); return; }
  for (const key of cache.keys()) if (key.endsWith(`::${modelId.trim()}`)) cache.delete(key);
}
