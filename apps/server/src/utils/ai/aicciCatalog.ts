import { getAicciApiKey } from "@/utils/credential";

// ACT: AICCI 统一密钥模式下，运行时从网站模型目录增补文本与媒体模型。
// 网站目录 (/v1/model-catalog) 随数据库自动更新，客户端不再依赖发行包里写死的模型列表。
// 纯查询 GET，不提交任何生成任务、不消耗额度。

const CATALOG_URL = "https://api.lolol1010.icu/v1/model-catalog?compact=1";
const MODEL_CONTRACT_URL = "https://api.lolol1010.icu/v1/model-catalog";
const REFRESH_INTERVAL = 6 * 60 * 60 * 1000; // 6 小时
const REQUEST_TIMEOUT = 30_000;
// ACT: 目录至少要有这么多的媒体模型，才认为是一次“健康”的完整拉取。
// 防止账号分组/权限异常导致目录残缺时，把在用模型误判为已下架。
const HEALTHY_MEDIA_MIN = 5;
// ACT: 独立协议模型（suno 走 /suno/*、tts 走 /v1/audio/speech、后处理走源任务），
// 它们不出现在标准媒体目录里，任何情况下都不得被自动剔除。
const PROTECTED_MODEL_IDS = new Set(["suno", "ad-indextts-2", "mf-video-upscale"]);

export type CatalogTextModel = { id: string; label: string };
export type CatalogMediaModel = {
  id: string;
  label: string;
  type: "image" | "video" | "audio";
  imageSizes?: string[];
  imageRatios?: string[];
  durationResolutionMap?: { duration: number[]; resolution: string[]; ratio?: string[] }[];
};

type CacheState = {
  text: CatalogTextModel[];
  media: CatalogMediaModel[];
  catalogVersion: string;
  fetchedAt: number;
  healthy: boolean;
  timer?: ReturnType<typeof setInterval>;
};

const state: CacheState = { text: [], media: [], catalogVersion: "", fetchedAt: 0, healthy: false };

// ACT: 经单模型契约接口确认“已下架（404）”的模型 id。只有确定性证据才会进入这里。
const removedModelIds = new Set<string>();
const probing = new Set<string>();
let probeScheduled = false;

function strings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.filter((item): item is string => typeof item === "string" && !!item.trim());
  return out.length ? out : undefined;
}

function numbers(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.filter((item): item is number => typeof item === "number" && Number.isFinite(item));
  return out.length ? out : undefined;
}

function parseCatalog(raw: unknown): { text: CatalogTextModel[]; media: CatalogMediaModel[] } {
  if (!raw || typeof raw !== "object") return { text: [], media: [] };
  const models = (raw as { models?: unknown }).models;
  if (!Array.isArray(models)) return { text: [], media: [] };
  const text: CatalogTextModel[] = [];
  const media: CatalogMediaModel[] = [];
  const seenText = new Set<string>();
  const seenMedia = new Set<string>();
  for (const item of models) {
    if (!item || typeof item !== "object") continue;
    const model = item as { id?: unknown; category?: unknown; display_name?: unknown; capabilities?: unknown };
    if (typeof model.id !== "string" || !model.id.trim()) continue;
    const label = typeof model.display_name === "string" && model.display_name.trim() ? model.display_name.trim() : model.id;
    const capabilities = model.capabilities && typeof model.capabilities === "object"
      ? model.capabilities as Record<string, unknown> : {};

    if (model.category === "chat") {
      if (seenText.has(model.id)) continue;
      seenText.add(model.id);
      text.push({ id: model.id, label });
      continue;
    }

    let type: CatalogMediaModel["type"] | undefined;
    if (model.category === "image") type = "image";
    else if (model.category === "video") type = "video";
    else if (model.category === "music") type = "audio";
    if (!type || seenMedia.has(model.id)) continue;
    seenMedia.add(model.id);

    const entry: CatalogMediaModel = { id: model.id, label, type };
    const resolutions = strings(capabilities.resolutions);
    const aspectRatios = strings(capabilities.aspect_ratios);
    const durations = numbers(capabilities.durations);
    if (type === "image") {
      if (resolutions) entry.imageSizes = resolutions;
      if (aspectRatios) entry.imageRatios = aspectRatios;
    } else if (type === "video") {
      if (durations && resolutions) {
        entry.durationResolutionMap = [{ duration: durations, resolution: resolutions, ...(aspectRatios ? { ratio: aspectRatios } : {}) }];
      } else if (resolutions) {
        entry.durationResolutionMap = [{ duration: [], resolution: resolutions, ...(aspectRatios ? { ratio: aspectRatios } : {}) }];
      }
    }
    media.push(entry);
  }
  return { text, media };
}

// ACT: 允许调用方（密钥验证、设置保存）把已经拿到的目录直接落入缓存，
// 避免同一次操作重复请求上游，也让“填完密钥立刻可见模型”成为确定行为。
export function applyAicciCatalog(data: unknown): number {
  const parsed = parseCatalog(data);
  // ACT: 只在拿到非空目录时才替换缓存，避免网络异常/权限问题把模型列表清空。
  if (parsed.text.length || parsed.media.length) {
    state.text = parsed.text;
    state.media = parsed.media;
    state.catalogVersion = typeof (data as { catalog_version?: unknown })?.catalog_version === "string"
      ? (data as { catalog_version: string }).catalog_version : "";
    state.fetchedAt = Date.now();
    // ACT: 媒体目录数量达标才算健康，作为“能否据目录判定模型下架”的前提。
    state.healthy = parsed.media.length >= HEALTHY_MEDIA_MIN;
  }
  return parsed.text.length + parsed.media.length;
}

export async function refreshAicciCatalog(signal?: AbortSignal): Promise<void> {
  const apiKey = getAicciApiKey();
  if (!apiKey) return;
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await fetch(CATALOG_URL, {
      headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
      signal: combined,
      redirect: "error",
    });
    if (!response.ok) return;
    applyAicciCatalog(await response.json());
  } catch { /* 拉取失败保留上一次成功的缓存 */ }
}

// ACT: 同步读取当前缓存，供 getConfiguredProviders / listMediaModels 合并模型使用。
export function getAicciCatalogModels(): CatalogTextModel[] {
  return state.text;
}

export function getAicciMediaModels(): CatalogMediaModel[] {
  return state.media;
}

// ACT: 已被确认下架的模型 id（只读副本）。生成列表与校验据此剔除。
export function getRemovedAicciModelIds(): ReadonlySet<string> {
  return removedModelIds;
}

// ACT: 单个模型的契约探测。只有 HTTP 404 才判定为“已下架”；
// 401/403（权限）、5xx、网络失败、超时一律不判定，避免误删在用模型。
async function probeModelRemoved(modelId: string, apiKey: string): Promise<boolean> {
  try {
    const url = `${MODEL_CONTRACT_URL}/${encodeURIComponent(modelId)}?compact=0`;
    const response = await fetch(url, {
      headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      redirect: "error",
    });
    return response.status === 404;
  } catch {
    return false;
  }
}

// ACT: 后台惰性探测内置模型里“目录已无、疑似下架”的候选。
// 触发条件严格：目录健康 + 有密钥 + 有候选；逐个并发探测，确认 404 才剔除。
// 这是纯查询 GET，不提交任何生成任务、不消耗额度。
export function scheduleRemovedModelProbe(builtinIds: string[]): void {
  if (probeScheduled || !state.healthy || !builtinIds.length) return;
  const apiKey = getAicciApiKey();
  if (!apiKey) return;
  const inCatalog = new Set(state.media.map(model => model.id));
  const candidates = [...new Set(builtinIds)].filter(id =>
    !PROTECTED_MODEL_IDS.has(id) && !inCatalog.has(id) && !removedModelIds.has(id) && !probing.has(id));
  if (!candidates.length) return;
  probeScheduled = true;
  void (async () => {
    for (const id of candidates) probing.add(id);
    try {
      const results = await Promise.all(candidates.map(id => probeModelRemoved(id, apiKey)));
      candidates.forEach((id, index) => { if (results[index]) removedModelIds.add(id); });
    } finally {
      for (const id of candidates) probing.delete(id);
      probeScheduled = false;
    }
  })();
}

export function startAicciCatalogSync() {
  if (state.timer) return;
  void refreshAicciCatalog();
  state.timer = setInterval(() => { void refreshAicciCatalog(); }, REFRESH_INTERVAL);
  state.timer.unref?.();
}

export function stopAicciCatalogSync() {
  if (state.timer) { clearInterval(state.timer); state.timer = undefined; }
}
