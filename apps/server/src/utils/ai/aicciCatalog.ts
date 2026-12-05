import { getAicciApiKey } from "@/utils/credential";

// ACT: AICCI 统一密钥模式下，运行时从网站模型目录增补文本与媒体模型。
// 网站目录 (/v1/model-catalog) 随数据库自动更新，客户端不再依赖发行包里写死的模型列表。
// 纯查询 GET，不提交任何生成任务、不消耗额度。

const CATALOG_URL = "https://api.lolol1010.icu/v1/model-catalog?compact=1";
const REFRESH_INTERVAL = 6 * 60 * 60 * 1000; // 6 小时
const REQUEST_TIMEOUT = 30_000;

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
  timer?: ReturnType<typeof setInterval>;
};

const state: CacheState = { text: [], media: [], catalogVersion: "", fetchedAt: 0 };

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

export function startAicciCatalogSync() {
  if (state.timer) return;
  void refreshAicciCatalog();
  state.timer = setInterval(() => { void refreshAicciCatalog(); }, REFRESH_INTERVAL);
  state.timer.unref?.();
}

export function stopAicciCatalogSync() {
  if (state.timer) { clearInterval(state.timer); state.timer = undefined; }
}
