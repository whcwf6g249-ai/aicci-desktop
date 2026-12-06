import { createHash } from "node:crypto";
import { aicciSeedAudioModel } from "@toonflow/providers";
import { getAicciApiKey, getAicciBaseUrl, getAicciMediaKey } from "@/utils/credential";
import type { ModelContract } from "@/utils/repair/catalog";

const refreshInterval = 5 * 60_000;
const retryInterval = 30_000;
const requestTimeout = 8000;

type CatalogEntry = ModelContract & { display_name?: string };
type Snapshot = { key: string; models: Map<string, CatalogEntry>; fetchedAt: number; revision: number };
type ContractLookup = { pending: Promise<CatalogEntry | undefined>; expires: number };

let snapshot: Snapshot | undefined;
let revision = 0;
let refresh: { key: string; pending: Promise<Snapshot> } | undefined;
let lastAttempt: { key: string; at: number } | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
const details = new Map<string, ContractLookup>();

function cacheKey(apiKey: string) {
  return createHash("sha256").update(getAicciBaseUrl()).update("\0").update(apiKey).digest("hex");
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function catalogEntry(value: unknown): CatalogEntry | undefined {
  const item = record(value);
  if (typeof item?.id !== "string" || !item.id.trim() || item.id.length > 256 || /^\.{1,2}$/.test(item.id.trim())) return;
  return { ...item, id: item.id.trim() } as CatalogEntry;
}

async function fetchCatalog(apiKey: string, modelId?: string, signal?: AbortSignal, compact = "0") {
  const url = new URL(`${getAicciBaseUrl()}/v1/model-catalog${modelId === undefined ? "" : `/${encodeURIComponent(modelId)}`}`);
  url.searchParams.set("compact", compact);
  const deadline = AbortSignal.timeout(requestTimeout);
  const response = await fetch(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error(`上游模型目录返回 HTTP ${response.status}`), { status: response.status });
  }
  return await response.json() as unknown;
}

export async function readAicciCatalog(apiKey: string, signal?: AbortSignal) {
  const requestRevision = ++revision;
  const key = cacheKey(apiKey);
  const body = record(await fetchCatalog(apiKey, undefined, signal).catch(cause => {
    if ([400, 404, 422].includes((cause as { status?: number }).status ?? 0)) {
      return fetchCatalog(apiKey, undefined, signal, "1");
    }
    throw cause;
  }));
  const models = body?.models ?? record(body?.data)?.models;
  if (!Array.isArray(models)) throw new Error("上游模型目录缺少 models 列表");
  const entries = new Map<string, CatalogEntry>();
  for (const value of models) {
    const model = catalogEntry(value);
    if (model) entries.set(model.id, model);
  }
  if (models.length && !entries.size) throw new Error("上游模型目录中的模型记录格式无效");
  return { key, models: entries, fetchedAt: Date.now(), revision: requestRevision };
}

export function applyAicciCatalog(result: Snapshot, apiKey: string) {
  if ((apiKey !== getAicciMediaKey() && apiKey !== getAicciApiKey()) || result.key !== cacheKey(apiKey)) return;
  if (snapshot?.key === result.key && snapshot.revision > result.revision) return;
  snapshot = result;
  details.clear();
}

export async function refreshAicciCatalog() {
  const apiKey = getAicciMediaKey();
  if (!apiKey) throw new Error("还没有配置 AICCI API 密钥");
  const key = cacheKey(apiKey);
  if (refresh?.key === key) return refresh.pending;
  lastAttempt = { key, at: Date.now() };
  const pending = readAicciCatalog(apiKey).then(result => {
    applyAicciCatalog(result, apiKey);
    return result;
  });
  refresh = { key, pending };
  try { return await pending; }
  finally { if (refresh?.pending === pending) refresh = undefined; }
}

// ACT: 首次进入时等待目录，过期时先使用同一密钥的最近快照并在后台更新。
export async function ensureAicciCatalog() {
  const apiKey = getAicciMediaKey();
  if (!apiKey) return;
  const key = cacheKey(apiKey);
  const cached = snapshot?.key === key ? snapshot : undefined;
  if (cached && Date.now() - cached.fetchedAt < refreshInterval) return;
  if (lastAttempt?.key === key && Date.now() - lastAttempt.at < retryInterval && refresh?.key !== key) return;
  const updating = refreshAicciCatalog().catch(() => undefined);
  if (!cached) await updating;
}

function currentTextCatalog() {
  const apiKey = getAicciApiKey();
  if (!apiKey || snapshot?.key !== cacheKey(apiKey)) return;
  return [...snapshot.models.values()].filter(model => model.category === "chat" && !aicciMediaType(model.category, model.endpoints?.submit?.path, model.id));
}

export function getAicciCatalogModels() {
  return currentTextCatalog()?.map(model => ({ id: model.id, label: catalogLabel(model) }));
}

export function getAicciChatModels() {
  return currentTextCatalog()?.filter(model => model.primary_protocol === "openai-chat"
    || Array.isArray(model.protocols) && model.protocols.includes("openai-chat")
    || /\/chat\/completions\/?$/.test(model.endpoints?.submit?.path ?? ""))
    .map(model => ({ id: model.id, label: catalogLabel(model) }));
}

export function aicciMediaType(category: unknown, submitPath?: string, modelId?: string) {
  // ACT: Seed Audio 借用视频任务端点，实际交付物是 MP3。
  if (modelId === aicciSeedAudioModel) return "audio";
  // ACT: 目录将部分 TTS 列在 chat 下。提交端点和实际音频范式决定它走媒体生成还是对话。
  if (typeof submitPath === "string" && /\/(?:v1\/(?:audio|audios)(?:\/|[?#]|$)|suno\/submit\/)/i.test(submitPath)) return "audio";
  if (category === "video" || category === "upscale") return "video";
  if (category === "image") return "image";
  if (category === "music" || category === "audio" || category === "speech" || category === "tts") return "audio";
}

export function catalogLabel(model: CatalogEntry) {
  return typeof model.display_name === "string" && model.display_name.trim() ? model.display_name.trim() : model.id;
}

function currentMediaCatalog() {
  const apiKey = getAicciMediaKey();
  return apiKey && snapshot?.key === cacheKey(apiKey) ? snapshot.models : undefined;
}

export function getAicciMediaModels() {
  const models = currentMediaCatalog();
  return models && [...models.values()].filter(model => aicciMediaType(model.category, model.endpoints?.submit?.path, model.id));
}

// undefined 表示本次还没有可读取的目录，null 表示目录确认该模型不可用。
export function findAicciMediaModel(modelId: string) {
  const catalog = currentMediaCatalog();
  if (!catalog) return;
  const model = catalog.get(modelId);
  return model && aicciMediaType(model.category, model.endpoints?.submit?.path, model.id) ? model : null;
}

export function hasAicciContract(model: ModelContract | undefined) {
  return Array.isArray(model?.request?.fields);
}

export async function getAicciMediaContract(modelId: string) {
  const apiKey = getAicciMediaKey();
  if (!apiKey) return;
  const key = cacheKey(apiKey);
  const listed = snapshot?.key === key ? snapshot.models.get(modelId) : undefined;
  if (hasAicciContract(listed)) return listed;
  const lookupKey = `${key}:${modelId}`;
  const previous = details.get(lookupKey);
  if (previous && previous.expires > Date.now()) return previous.pending;
  if (details.size >= 512) details.delete(details.keys().next().value!);
  const pending = fetchCatalog(apiKey, modelId).then(raw => {
    const body = record(raw);
    const payload = record(body?.data) ?? body;
    const model = catalogEntry(payload?.model ?? payload);
    if (getAicciMediaKey() !== apiKey || cacheKey(apiKey) !== key || model?.id !== modelId) return;
    return { ...listed, ...model, capabilities: { ...listed?.capabilities, ...model.capabilities } };
  }).catch(() => undefined);
  const lookup = { pending, expires: Date.now() + refreshInterval };
  details.set(lookupKey, lookup);
  void pending.then(result => { if (!result) lookup.expires = Date.now() + retryInterval; });
  return pending;
}

export function startAicciCatalogSync() {
  if (timer) return;
  const refreshInBackground = () => void ensureAicciCatalog().catch(() => {});
  refreshInBackground();
  timer = setInterval(refreshInBackground, refreshInterval);
  timer.unref?.();
}

export function stopAicciCatalogSync() {
  if (timer) { clearInterval(timer); timer = undefined; }
}
