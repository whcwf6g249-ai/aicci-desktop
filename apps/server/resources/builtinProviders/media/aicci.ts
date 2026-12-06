const rules = [
  {
    type: "input",
    field: "apiKey" as const,
    title: "API Key（留空则使用统一密钥）",
    value: "",
    props: { type: "password", showPassword: true, autocomplete: "off" },
  },
] as const;

const version = "2.6.4";
const videoUpscaleModel = "mf-video-upscale";
// ACT: 公开接入页声明了目录未标记的传输差异。优先使用目录明确声明的上传接口和内联格式。
const httpsOnlyVideoModels = new Set(["zv-seedance-2-5", "OSD2.5 MAX", "O-SeedanceMXAQC301010", "Y-SeedanceMXAQC301010"]);
const videoLinkImportModels = new Set(["seedance2.0-fast-per-v", "seedance2.5-1080p-per-v", "seedance2.5-flash-per-v"]);
const videoUploadIdModels = new Set(["66-seedance-2.5-MAX", "MAX-seedance-2.5", "MMX-seedance-2.5", "seedance-2-5-fullparam", "seedance-2-5-fullparam-pro"]);
declare const aicciGateway: string | undefined;
const baseUrl = typeof aicciGateway === "string" ? aicciGateway : "https://api.lolol1010.icu";
const catalogTtl = 60_000;

type Context = {
  config: { apiKey?: string; catalogContract?: CatalogModel | null };
  signal?: AbortSignal;
  saveTaskData?: (data: Record<string, unknown>) => Promise<void>;
  tool: { fetch: typeof fetch };
};

type Field = {
  name: string;
  type?: string;
  required?: boolean;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  const?: unknown;
  aliases?: string[];
  min?: number;
  max?: number;
  max_items?: number;
  format?: string;
};

type CatalogModel = {
  id: string;
  category?: string;
  primary_protocol?: string;
  endpoints?: {
    submit?: { method?: string; path?: string; content_type?: string };
    poll?: { method?: string; path?: string };
    content?: { method?: string; path?: string };
    upload?: { method?: string; path?: string };
    quote?: { method?: string; path?: string };
    price?: { method?: string; path?: string };
  };
  pricing?: { currency?: string; unit?: string; amount?: number; rates?: Record<string, number>; tiers?: unknown[] };
  request?: { model_field?: string; content_type?: string; fields?: Field[]; sample?: Record<string, unknown> };
  response?: {
    mode?: string;
    submit?: { id_path?: string };
    result_path?: string;
    b64_path?: string;
    poll?: { status_path?: string; success?: string[]; failure?: string[]; progress_path?: string; result_path?: string; error_path?: string; tracks_path?: string };
    content?: { method?: string; path?: string };
    error_path?: string;
  };
  capabilities?: { durations?: number[]; resolutions?: string[]; aspect_ratios?: string[]; max_images?: number; max_videos?: number; max_audios?: number };
};

type MediaKind = "image" | "video" | "audio";
type CatalogMediaTask = {
  kind: "aicciImage" | "aicciVideo" | "aicciAudio";
  taskId: string;
  model: string;
  pollPath: string;
  pollMethod?: string;
  contentPath: string;
  contentMethod?: string;
  statusPath: string;
  success: string[];
  failure: string[];
  resultPath: string;
  base64Path?: string;
  errorPath: string;
  deadline: number;
};

const catalogCache = new Map<string, { at: number; value?: CatalogModel }>();

function fail(message: string): never {
  throw new Error(message);
}

function requestDeadline(context: Context, duration: number) {
  const timeout = AbortSignal.timeout(duration);
  return { timeout, signal: context.signal ? AbortSignal.any([context.signal, timeout]) : timeout };
}

function mediaNotSubmitted(message: string, status: number): never {
  throw Object.assign(new Error(message), { code: "AICCI_MEDIA_NOT_SUBMITTED", status });
}

function apiKey(context: Context) {
  const key = (context.config.apiKey ?? "").trim().replace(/^Bearer(?:\s+|$)/i, "").trim();
  if (!key) fail("请先在「设置 → API 密钥」填写统一密钥，或在此单独填写");
  return key;
}

function authHeaders(context: Context, json = false) {
  return {
    Authorization: `Bearer ${apiKey(context)}`,
    Accept: "application/json",
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function getPath(value: unknown, path: string): unknown {
  if (!path) return value;
  return path.split(".").reduce<unknown>((current, part) => {
    const match = /^([^\[\]]*)(?:\[(\d*)\])?$/.exec(part);
    if (!match || current == null) return undefined;
    const [, key, index] = match;
    let next: unknown = current;
    if (key) next = object(next)?.[key] ?? (Array.isArray(next) ? undefined : (next as Record<string, unknown>)?.[key]);
    if (index !== undefined) {
      if (!Array.isArray(next)) return undefined;
      next = index === "" ? next[0] : next[Number(index)];
    }
    return next;
  }, value);
}

async function errorMessage(response: Response) {
  const text = await response.text().catch(() => "");
  if (!text) return `HTTP ${response.status}`;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const error = object(parsed.error);
    const message = error?.message ?? parsed.message ?? parsed.detail ?? parsed.msg;
    if (typeof message === "string" && message.trim()) return message.trim().slice(0, 500);
  } catch { /* 非 JSON 错误正文按纯文本展示 */ }
  return text.trim().slice(0, 500) || `HTTP ${response.status}`;
}

function providerUrl(path: string) {
  const gateway = new URL(baseUrl);
  const prefix = gateway.pathname.replace(/\/+$/, "");
  const relativeEndpoint = path.startsWith("/") && !path.startsWith("//") && prefix && path !== prefix && !path.startsWith(`${prefix}/`);
  const url = new URL(relativeEndpoint ? `${prefix}${path}` : path, `${baseUrl.replace(/\/+$/, "")}/`);
  if (url.origin !== gateway.origin || url.username || url.password) fail("供应商接口地址不属于 AICCI 网关");
  return url;
}

async function requestJson(context: Context, method: string, path: string, body?: unknown, signal?: AbortSignal) {
  const response = await context.tool.fetch(providerUrl(path), {
    method,
    headers: authHeaders(context, body !== undefined),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ?? context.signal,
    redirect: "error",
  });
  return readModelJson(response);
}

async function loadCatalog(context: Context, model: string): Promise<CatalogModel | undefined> {
  if (Object.hasOwn(context.config, "catalogContract")) {
    return context.config.catalogContract?.id === model ? context.config.catalogContract : undefined;
  }
  const hit = catalogCache.get(model);
  if (hit && Date.now() - hit.at < catalogTtl) return hit.value;
  try {
    const data = await requestJson(context, "GET", `/v1/model-catalog/${encodeURIComponent(model)}?compact=0`, undefined, context.signal);
    const value = (object(object(data)?.model) ?? object(data)) as CatalogModel | undefined;
    catalogCache.set(model, { at: Date.now(), value: value?.id === model ? value : undefined });
    return value?.id === model ? value : undefined;
  } catch {
    catalogCache.set(model, { at: Date.now(), value: undefined });
    return undefined;
  }
}

function findField(fields: Field[], ...names: string[]) {
  for (const name of names) {
    const found = fields.find(field => field?.name === name);
    if (found) return found;
  }
  return fields.find(field => Array.isArray(field?.aliases) && names.some(name => field.aliases!.includes(name)));
}

function fieldName(fields: Field[], ...names: string[]) {
  return findField(fields, ...names)?.name;
}

function requestFields(catalog: CatalogModel | undefined) {
  return Array.isArray(catalog?.request?.fields) ? catalog.request.fields.filter(field => typeof field?.name === "string") : [];
}

function validWireName(name: string) {
  return /^[a-z][a-z0-9_]{0,100}$/i.test(name) && !/key|token|authorization|secret|password|endpoint|callback|webhook/i.test(name);
}

function fieldValue(field: Field, value: unknown) {
  if (value === undefined || value === null || value === "") return;
  if (Array.isArray(field.enum) && field.enum.length && !field.enum.includes(value)) {
    const wire = field.enum.find(item => typeof item === "string" && (
      typeof value === "number" && /^\d+(?:\.\d+)?$/.test(item) && Number(item) === value
      || typeof value === "boolean" && item.toLowerCase() === String(value)));
    if (wire === undefined) fail(`模型参数 ${field.name} 不支持 ${String(value)}`);
    return wire;
  }
  if (typeof value === "number" && ((typeof field.min === "number" && value < field.min) || (typeof field.max === "number" && value > field.max))) {
    fail(`模型参数 ${field.name} 超出允许范围`);
  }
  return value;
}

function setField(body: Record<string, unknown>, field: Field | undefined, value: unknown) {
  if (!field || !validWireName(field.name) || field.const !== undefined) return;
  const checked = fieldValue(field, value);
  if (checked !== undefined) body[field.name] = checked;
}

function createBody(catalog: CatalogModel | undefined, request: Record<string, unknown>, promptNames = ["prompt", "text", "input"]) {
  const fields = requestFields(catalog);
  const body: Record<string, unknown> = {};
  const other = object(request.other);
  const modelField = catalog?.request?.model_field;
  const modelName = typeof modelField === "string" && validWireName(modelField) ? modelField : "model";
  const promptName = fieldName(fields, ...promptNames) ?? (request.model === videoUpscaleModel ? undefined : promptNames[0]);
  for (const field of fields) {
    if (!validWireName(field.name) || field.name === modelName || field.name === promptName) continue;
    const candidate = field.const ?? other?.[field.name] ?? field.default;
    const safe = typeof candidate === "string" || typeof candidate === "number" || typeof candidate === "boolean"
      || candidate && typeof candidate === "object" && /^(object|array|json)/i.test(field.type ?? "");
    if (safe) {
      const value = fieldValue(field, candidate);
      if (value !== undefined) body[field.name] = value;
    }
  }
  body[modelName] = request.model;
  if (promptName) body[promptName] = request.prompt ?? request.text;
  return { body, fields };
}

function multipart(catalog: CatalogModel | undefined) {
  return /multipart\/form-data/i.test(catalog?.endpoints?.submit?.content_type ?? catalog?.request?.content_type ?? "");
}

function submitOptions(catalog: CatalogModel | undefined, fallback: string) {
  const method = (catalog?.endpoints?.submit?.method ?? "POST").toUpperCase();
  if (!["POST", "PUT", "PATCH"].includes(method)) fail(`此模型声明了不支持的提交方法 ${method}`);
  return { method, path: catalog?.endpoints?.submit?.path || fallback };
}

function encodeBody(body: Record<string, unknown>, catalog: CatalogModel | undefined) {
  if (!multipart(catalog)) return JSON.stringify(body);
  const form = new FormData();
  for (const [name, value] of Object.entries(body)) {
    if (value instanceof Blob) form.append(name, value, `reference.${extension(value.type)}`);
    else if (Array.isArray(value) && value.every(item => item instanceof Blob)) {
      for (const file of value) form.append(name, file, `reference.${extension(file.type)}`);
    } else if (value !== undefined && value !== null) {
      form.append(name, typeof value === "object" ? JSON.stringify(value) : String(value));
    }
  }
  return form;
}

async function sendModelRequest(context: Context, catalog: CatalogModel | undefined, body: Record<string, unknown>, fallback: string, signal = context.signal) {
  const { method, path } = submitOptions(catalog, fallback);
  const payload = encodeBody(body, catalog);
  return context.tool.fetch(providerUrl(path), {
    method, headers: authHeaders(context, typeof payload === "string"), body: payload, signal, redirect: "error",
  });
}

async function readModelJson(response: Response) {
  if (!response.ok) fail(`AICCI 请求失败（HTTP ${response.status}）：${await errorMessage(response)}`);
  const value = await response.json().catch(() => undefined);
  const record = object(value);
  const detail = object(record?.error)?.message ?? (typeof record?.error === "string" ? record.error : undefined);
  if (typeof detail === "string") fail(`AICCI 请求失败：${detail.slice(0, 500)}`);
  const code = Number(record?.code);
  if (record?.success === false || Number.isInteger(code) && code >= 400 && code < 600) {
    const message = record?.message ?? record?.msg;
    fail(`AICCI 请求失败：${typeof message === "string" ? message.slice(0, 500) : "中转站未返回成功结果"}`);
  }
  return value;
}

async function submitMedia<T>(context: Context, catalog: CatalogModel | undefined, body: Record<string, unknown>, fallback: string,
  label: string, timeout: number, decode: (response: Response) => Promise<T>) {
  const submission = requestDeadline(context, timeout);
  try {
    const response = await sendModelRequest(context, catalog, body, fallback, submission.signal);
    if ([400, 401, 403, 404, 405, 413, 415, 422, 429].includes(response.status)) {
      mediaNotSubmitted(`AICCI 拒绝${label}请求（HTTP ${response.status}）：${await errorMessage(response)}`, response.status);
    }
    const value = await decode(response);
    submission.signal.throwIfAborted();
    return value;
  } catch (error) {
    context.signal?.throwIfAborted();
    if (submission.timeout.aborted) fail(`等待 AICCI 确认${label}请求超时，请先在后台核对任务后再重试`);
    throw error;
  }
}

async function prepareMediaSubmission<T>(context: Context, label: string, prepare: (context: Context) => Promise<T>) {
  const preparation = requestDeadline(context, 60_000);
  try {
    const result = await prepare({ ...context, signal: preparation.signal });
    preparation.signal.throwIfAborted();
    return result;
  } catch (error) {
    context.signal?.throwIfAborted();
    const message = (error as { message?: string } | null)?.message;
    mediaNotSubmitted(preparation.timeout.aborted ? `准备${label}素材超时，本次未提交任务` : message || `准备${label}参数失败`,
      preparation.timeout.aborted ? 504 : 400);
  }
}

function taskPath(template: string, id: string) {
  return template.replace(/\{\{?(?:id|task_id|taskId)\}\}?/g, encodeURIComponent(id));
}

function readTaskId(payload: unknown, path?: string) {
  const record = object(payload);
  const nested = object(record?.data);
  for (const value of [path ? getPath(payload, path) : undefined, nested?.task_id, record?.task_id, nested?.id, record?.id]) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  }
}

async function queryMediaTask(context: Context, path: string, method: string | undefined, label: string) {
  const url = providerUrl(path);
  for (let attempt = 0; ; attempt++) {
    const query = requestDeadline(context, 30_000);
    let response: Response;
    try {
      response = await context.tool.fetch(url, { method: method?.toUpperCase() || "GET", headers: authHeaders(context), signal: query.signal, redirect: "error" });
    } catch (error) {
      context.signal?.throwIfAborted();
      if (attempt < 2 && (query.timeout.aborted || (error as { name?: string })?.name === "TypeError")) {
        await delay(context, 1000 * (attempt + 1));
        continue;
      }
      if (query.timeout.aborted) fail(`AICCI ${label}任务已提交，但查询超时，请复查原任务`);
      throw error;
    }
    if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
      const retryAfter = response.headers.get("retry-after");
      const delayMs = !retryAfter ? 0 : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
      await response.body?.cancel();
      await delay(context, Math.min(15_000, Math.max(1000 * (attempt + 1), delayMs || 0)));
      continue;
    }
    if (!response.ok) fail(`AICCI ${label}任务查询失败（HTTP ${response.status}）：${await errorMessage(response)}`);
    const value = object(await response.json());
    query.signal.throwIfAborted();
    if (!value) fail(`AICCI ${label}任务查询未返回状态对象`);
    return value;
  }
}

function mediaUrl(input: { type: "url" | "base64" | "binary"; url?: string; data?: string | Uint8Array; mimeType?: string }) {
  if (input.type === "url" && input.url) return input.url;
  const mimeType = input.mimeType || "application/octet-stream";
  const data = input.type === "binary" ? Buffer.from(input.data as Uint8Array).toString("base64") : String(input.data ?? "");
  return data.startsWith("data:") ? data : `data:${mimeType};base64,${data}`;
}

function mediaBytes(input: { type: "url" | "base64" | "binary"; url?: string; data?: string | Uint8Array }) {
  if (input.type === "binary") return input.data as Uint8Array;
  if (input.type === "base64") return Buffer.from(String(input.data ?? ""), "base64");
  fail("需要上传的素材缺少内容");
}

function extension(mimeType: string | undefined) {
  const type = (mimeType || "").toLowerCase();
  if (type.includes("png")) return "png";
  if (type.includes("jpeg") || type.includes("jpg")) return "jpg";
  if (type.includes("webp")) return "webp";
  if (type.includes("gif")) return "gif";
  if (type.includes("mp4")) return "mp4";
  if (type.includes("quicktime")) return "mov";
  if (type.includes("webm")) return "webm";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  if (type.includes("wav")) return "wav";
  return "bin";
}

async function fetchBytes(context: Context, input: { type: "url" | "base64" | "binary"; url?: string; data?: string | Uint8Array; passthrough?: boolean }, signal?: AbortSignal) {
  if (input.type !== "url") return mediaBytes(input);
  if (input.passthrough) fail("当前素材字段需要原始文件，请将素材下载到工作区后再添加");
  const response = await context.tool.fetch(input.url!, { signal: signal ?? context.signal, redirect: "follow" });
  if (!response.ok) fail(`参考素材下载失败（HTTP ${response.status}）`);
  return new Uint8Array(await response.arrayBuffer());
}

async function uploadReference(context: Context, input: MediaInput, model: string, catalog?: CatalogModel, fallbackPath?: string) {
  if (!model) fail("上传参考素材前需要指定模型名称");
  const endpoint = catalog?.endpoints?.upload;
  const path = endpoint?.path || fallbackPath;
  if (!path) fail(`模型 ${model} 需要素材上传接口，但 AICCI 模型目录未提供上传地址`);
  const method = endpoint?.method?.toUpperCase() ?? "POST";
  if (method !== "POST") fail("AICCI 素材上传接口需要支持 POST");
  const uploadUrl = providerUrl(path);
  if (catalog?.endpoints?.submit?.path && uploadUrl.href === providerUrl(catalog.endpoints.submit.path).href) fail("素材上传地址与生成地址冲突");
  const referenceEndpoint = uploadUrl.pathname.endsWith("/v1/references");
  const form = new FormData();
  form.append("model", model);
  if (referenceEndpoint && input.type === "url" && /^https:\/\//i.test(input.url)) {
    form.append("urls", input.url);
  } else {
    const mimeType = input.mimeType || "application/octet-stream";
    const bytes = await fetchBytes(context, input);
    if (!bytes.byteLength) fail("参考素材内容为空，无法上传");
    if (!referenceEndpoint) form.append("purpose", "vision");
    form.append("file", new Blob([new Uint8Array(bytes)], { type: mimeType }), `reference.${extension(mimeType)}`);
  }
  const response = await context.tool.fetch(uploadUrl, {
    method, redirect: "error",
    headers: authHeaders(context),
    body: form,
    signal: context.signal,
  });
  if (!response.ok) fail(`参考素材上传失败（HTTP ${response.status}）：${await errorMessage(response)}`);
  const data = await response.json().catch(() => undefined);
  context.signal?.throwIfAborted();
  const record = object(data);
  const nested = object(record?.data);
  const list = [data, record?.data, record?.references, nested?.references, record?.files, nested?.files].find(Array.isArray);
  const file = object(list?.[0]) ?? object(nested?.file) ?? object(record?.file);
  const values = [record, nested, file];
  const id = ["upload_id", "file_id", "id"].flatMap(key => values.map(value => value?.[key]))
    .find((value): value is string => typeof value === "string" && !!value.trim());
  const url = ["public_url", "download_url", "file_url", "url"].flatMap(key => values.map(value => value?.[key]))
    .find((value): value is string => typeof value === "string" && /^https:\/\//i.test(value.trim()));
  return {
    id: id?.trim(),
    url: url?.trim(),
  };
}

function delay(context: Context, ms: number, signal?: AbortSignal) {
  const target = signal ?? context.signal;
  target?.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(target?.reason ?? new Error("请求已取消"));
    };
    const timer = setTimeout(() => {
      target?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    target?.addEventListener("abort", abort, { once: true });
  });
}

type ResultAsset = (
  | { type: "url"; url: string; mediaType: "image" | "video" | "audio"; mimeType?: string }
  | { type: "base64"; data: string; mimeType: string; mediaType: "image" | "video" | "audio" }
  | { type: "binary"; data: Uint8Array; mimeType: string; mediaType: "image" | "video" | "audio" }) & { music?: MusicTrackInfo };


// ACT: 目录用 data[].url / choices[0].message.content 这类路径描述结果位置，
// 因此解析必须支持 []、[*] 与 [0] 三种写法，不能只认 data[] 这一种固定结构。
type PathToken = { key?: string; index?: number | "*" };

function pathTokens(path: string): PathToken[] {
  const tokens: PathToken[] = [];
  for (const part of path.split(".")) {
    const match = /^([^\[\]]*)((?:\[[^\]]*\])*)$/.exec(part);
    if (!match) continue;
    if (match[1]) tokens.push({ key: match[1] });
    for (const bracket of (match[2] ?? "").matchAll(/\[([^\]]*)\]/g)) {
      const raw = (bracket[1] ?? "").trim();
      if (!raw || raw === "*") tokens.push({ index: "*" });
      else if (/^\d+$/.test(raw)) tokens.push({ index: Number(raw) });
      else tokens.push({ key: raw });
    }
  }
  return tokens;
}

function collectPath(value: unknown, path: string | undefined): unknown[] {
  if (!path) return [];
  let current: unknown[] = [value];
  for (const token of pathTokens(path)) {
    const next: unknown[] = [];
    for (const item of current) {
      if (token.key !== undefined) {
        const record = object(item);
        if (record && token.key in record) next.push(record[token.key]);
        continue;
      }
      if (!Array.isArray(item)) continue;
      if (token.index === "*") next.push(...item);
      else if (typeof token.index === "number" && token.index < item.length) next.push(item[token.index]);
    }
    current = next;
    if (!current.length) return [];
  }
  return current;
}

function absoluteUrl(value: string) {
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("//")) return `https:${value}`;
  // ACT: 部分上游返回站内相对路径，直接丢弃会被误判成「没有结果」。
  if (value.startsWith("/")) return providerUrl(value).href;
  return undefined;
}

function dataList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = object(payload);
  if (!record) return [];
  for (const key of ["data", "images", "output", "outputs", "results", "result"]) {
    const value = record[key];
    if (Array.isArray(value)) return value;
    if (object(value)) return [value];
  }
  return [];
}

function base64Asset(value: string, mediaType: ResultAsset["mediaType"]): ResultAsset | undefined {
  const dataUrl = /^data:([^;,]+);base64,([\s\S]+)$/.exec(value);
  if (dataUrl?.[1]) return { type: "base64", data: value, mimeType: dataUrl[1], mediaType };
  const data = value.replace(/\s/g, "");
  if (!/^[a-z0-9+/]+={0,2}$/i.test(data)) return;
  const mimeType = { image: "image/png", video: "video/mp4", audio: "audio/mpeg" }[mediaType];
  return { type: "base64", data, mimeType, mediaType };
}

function assetOf(value: unknown, mediaType: "image" | "video" | "audio", depth = 0): ResultAsset | undefined {
  if (depth > 3) return undefined;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return undefined;
    if (/^data:/i.test(text)) return base64Asset(text, mediaType);
    const url = absoluteUrl(text);
    return url ? { type: "url", url, mediaType } : undefined;
  }
  const record = object(value);
  if (!record) return undefined;
  // ACT: 音乐结果同时带 image_url（封面）与 audio_url，视频结果带封面与视频地址；
  // 必须按媒体类型优先取自己的字段，否则会把封面图当音频/视频下载，最后报「格式不支持」。
  const keys = mediaType === "audio"
    ? ["audio_url", "url", "file_url", "download_url", "output_url", "output", "result", "src", "uri", "audio"]
    : mediaType === "video"
      ? ["video_url", "url", "file_url", "download_url", "output_url", "output", "result", "src", "uri", "video"]
      : ["url", "image_url", "file_url", "download_url", "output_url", "output", "result", "src", "image", "uri"];
  for (const key of keys) {
    const candidate = record[key];
    if (typeof candidate === "string" && candidate.trim()) {
      const asset = assetOf(candidate, mediaType, depth + 1);
      if (asset) return asset;
    } else if (object(candidate)) {
      const asset = assetOf(candidate, mediaType, depth + 1);
      if (asset) return asset;
    }
  }
  for (const key of ["b64_json", "base64", "b64", "image_base64", "video_base64", "audio_base64", "data"]) {
    const candidate = record[key];
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    // ACT: 已声明为 base64 的字段可能以 /9j/ 开头（JPEG）。只有不明确的 data 字段优先按 URL 解析。
    const asset = key === "data" ? assetOf(candidate, mediaType, depth + 1) ?? base64Asset(candidate, mediaType) : base64Asset(candidate, mediaType);
    if (asset) return asset;
  }
  return undefined;
}

function resultAssets(payload: unknown, catalog: CatalogModel | undefined, mediaType: "image" | "video" | "audio", overridePath?: string) {
  const response = catalog?.response;
  const assets: ResultAsset[] = [];
  const seen = new Set<string>();
  const push = (value: unknown, base64 = false) => {
    for (const item of Array.isArray(value) ? value.flat(2) : [value]) {
      const asset = assetOf(base64 && typeof item === "string" ? { b64_json: item } : item, mediaType);
      if (!asset) continue;
      const key = asset.type === "url" ? asset.url : String(asset.data);
      if (seen.has(key)) continue;
      seen.add(key);
      assets.push(asset);
    }
  };
  const paths = [...new Set([overridePath, response?.result_path, response?.b64_path].filter((path): path is string => !!path))];
  for (const path of paths) {
    const base64 = path === response?.b64_path || /(?:^|\.)(?:b64_json|base64|b64|(?:image|video|audio)_base64)$/i.test(path);
    for (const value of collectPath(payload, path)) push(value, base64);
    // ACT: 目录可能只写字段名（如 url / b64_json）而省略数组层级，逐条再解析一次。
    for (const item of dataList(payload)) for (const value of collectPath(item, path)) push(value, base64);
  }
  if (assets.length) return assets;
  // 兜底：目录未提供契约时按常见字段扫描，保持对旧版接口的兼容。
  push(payload);
  for (const item of dataList(payload)) push(item);
  return assets;
}

// ACT: 同源结果地址通常要求 Bearer；宿主下载器不带密钥，会以 401/403 收场并表现为「没有结果」。
// 这里对同源地址先行取回二进制；非 401/403 或取回失败时保留原 URL 交给宿主。
async function materializeAssets(context: Context, assets: ResultAsset[]) {
  const origin = new URL(baseUrl).origin;
  const output: ResultAsset[] = [];
  for (const asset of assets) {
    if (asset.type !== "url") { output.push(asset); continue; }
    let sameOrigin = false;
    try { sameOrigin = new URL(asset.url).origin === origin; } catch { /* 非法地址交给宿主报错 */ }
    if (!sameOrigin) { output.push(asset); continue; }
    let response: Response | undefined;
    try {
      response = await context.tool.fetch(asset.url, { headers: authHeaders(context), signal: requestDeadline(context, 120_000).signal, redirect: "manual" });
    } catch { /* 网络异常时保留 URL，由宿主统一报错 */ }
    if (!response?.ok) {
      const location = response && response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
      const redirected = location ? new URL(location, asset.url) : undefined;
      await response?.body?.cancel();
      output.push(redirected && /^https?:$/.test(redirected.protocol) ? { ...asset, url: redirected.href } : asset);
      continue;
    }
    const reader = response.body?.getReader();
    if (!reader) { output.push(asset); continue; }
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 100 * 1024 * 1024) fail("生成文件不能超过 100 MB");
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    const bytes = Buffer.concat(chunks, size);
    if (!bytes.byteLength) { output.push(asset); continue; }
    output.push({ type: "binary", data: bytes, mimeType: response.headers.get("content-type") || "", mediaType: asset.mediaType, music: asset.music });
  }
  return output;
}


async function readBinaryResult(response: Response, mimeType: string, mediaType: MediaKind, signal?: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) fail("生成结果为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 100 * 1024 * 1024) fail("生成文件不能超过 100 MB");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  if (!size) fail("生成结果为空");
  return { type: "binary" as const, data: Buffer.concat(chunks, size), mimeType, mediaType };
}

function makeMediaTask(catalog: CatalogModel | undefined, model: string, id: string, kind: CatalogMediaTask["kind"]): CatalogMediaTask {
  const video = kind === "aicciVideo";
  const poll = catalog?.response?.poll;
  const pollPath = catalog?.endpoints?.poll?.path || (video ? "/v1/videos/{id}" : "");
  if (!pollPath) fail("模型目录未提供该任务的查询地址，请在中转站查看原任务");
  const content = catalog?.endpoints?.content ?? catalog?.response?.content;
  const contentPath = content?.path || (video ? "/v1/videos/{id}/content" : "");
  return {
    kind, taskId: id, model,
    pollPath: taskPath(pollPath, id),
    pollMethod: catalog?.endpoints?.poll?.method || "GET",
    contentPath: contentPath ? taskPath(contentPath, id) : "",
    contentMethod: content?.method || "GET",
    statusPath: poll?.status_path || "status",
    success: poll?.success?.length ? poll.success : ["completed", "succeeded", "success"],
    failure: poll?.failure?.length ? poll.failure : ["failed", "failure", "error", "cancelled", "canceled"],
    resultPath: poll?.result_path || catalog?.response?.result_path || "",
    base64Path: catalog?.response?.b64_path || "",
    errorPath: poll?.error_path || catalog?.response?.error_path || "error.message",
    deadline: Date.now() + (video ? 20 : 10) * 60_000,
  };
}

async function fetchTaskContent(context: Context, path: string, method?: string) {
  return context.tool.fetch(providerUrl(path), {
    method: method?.toUpperCase() || "GET", headers: authHeaders(context), signal: requestDeadline(context, 120_000).signal, redirect: "manual",
  });
}

function resultRedirect(response: Response) {
  const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
  if (!location) return;
  const url = new URL(location, response.url || baseUrl);
  if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
}

async function readTaskContent(context: Context, path: string, method: string | undefined, mediaType: MediaKind, catalog?: CatalogModel): Promise<ResultAsset[]> {
  const response = await fetchTaskContent(context, path, method);
  const redirected = resultRedirect(response);
  if (redirected) {
    await response.body?.cancel();
    return [{ type: "url", url: redirected, mediaType }];
  }
  if (!response.ok) fail(`AICCI 任务结果下载失败（HTTP ${response.status}）：${await errorMessage(response)}`);
  const mimeType = response.headers.get("content-type") || "";
  if (isJsonType(mimeType)) return resultAssets(await readModelJson(response), catalog, mediaType);
  return [await readBinaryResult(response, mimeType, mediaType, context.signal)];
}

function isJsonType(contentType: string) {
  return /^(?:application\/json|[^;\s]+[+]json)(?:\s*;|$)/i.test(contentType);
}

async function pollMedia(context: Context, task: CatalogMediaTask) {
  const mediaType = task.kind === "aicciVideo" ? "video" : task.kind === "aicciImage" ? "image" : "audio";
  const label = { image: "图片", video: "视频", audio: "语音" }[mediaType];
  const success = new Set((task.success ?? ["completed", "succeeded", "success"]).map(value => value.toLowerCase()));
  const failure = new Set((task.failure ?? ["failed", "failure", "error"]).map(value => value.toLowerCase()));
  const responseCatalog = { id: task.model, response: { b64_path: task.base64Path } };
  let delayMs = mediaType === "video" ? 4000 : 3000;
  while (true) {
    if (Date.now() >= task.deadline) fail(`${label}生成超时，请到中转站查看原任务`);
    await delay(context, Math.min(delayMs, task.deadline - Date.now()));
    delayMs = Math.min(Math.round(delayMs * 1.5), 20_000);
    const info = await queryMediaTask(context, task.pollPath, task.pollMethod, label);
    const statusPath = task.statusPath || "status";
    const status = String(getPath(info, `data.${statusPath}`) ?? getPath(info, statusPath) ?? "").trim().toLowerCase();
    if (failure.has(status) || status === "cancelled" || status === "canceled") {
      const errorPath = task.errorPath || "error.message";
      const reason = getPath(info, `data.${errorPath}`) ?? getPath(info, errorPath);
      throw Object.assign(new Error(`${label}生成失败：${typeof reason === "string" && reason.trim() ? reason.trim() : status}`), { code: "MEDIA_TASK_FAILED" });
    }
    if (success.has(status)) {
      let assets = resultAssets(info, responseCatalog, mediaType, task.resultPath);
      if (!assets.length && task.contentPath) assets = await readTaskContent(context, task.contentPath, task.contentMethod, mediaType, responseCatalog);
      if (!assets.length) fail(`${label}任务已完成，但没有返回可用结果`);
      return materializeAssets(context, assets);
    }
    if (!status) {
      const detail = object(info.error)?.message ?? info.message;
      fail(`AICCI ${label}任务查询未返回状态${typeof detail === "string" ? "：" + detail : ""}`);
    }
  }
}


type ReferenceKind = "image" | "video" | "audio" | "firstFrame" | "lastFrame";
const referenceFields: Record<ReferenceKind, string[]> = {
  image: ["images", "reference_images", "image_urls", "image", "image_url", "reference_image", "input_image", "input_reference", "image_id", "image_upload_id"],
  video: ["videos", "reference_videos", "video_urls", "video", "video_url", "reference_video", "input_video", "source_video", "source_video_url", "input_video_url", "video_file", "video_id", "video_upload_id"],
  audio: ["audios", "reference_audios", "audio_urls", "audio", "audio_url", "reference_audio", "input_audio", "audio_id", "audio_upload_id"],
  firstFrame: ["first_frame", "start_frame", "first_frame_url", "start_image", "first_image", "first_image_url"],
  lastFrame: ["last_frame", "end_frame", "last_frame_url", "end_image", "last_image", "last_image_url"],
};

function mediaList(value: unknown) {
  return Array.isArray(value) ? value as MediaInput[] : [];
}

async function encodeReference(context: Context, item: MediaInput, field: Field, model: string, catalog?: CatalogModel) {
  if (multipart(catalog)) return new Blob([new Uint8Array(await fetchBytes(context, item))], { type: item.mimeType || "application/octet-stream" });
  const sample = catalog?.request?.sample?.[field.name];
  const sampleItem = Array.isArray(sample) ? sample[0] : sample;
  const format = (field.format ?? field.type ?? "").replace(/\[\]$/, "");
  const idField = /(?:^|_)id$|(?:^|_)ids$/i.test(field.name) || /^(?:file|upload)_id$/i.test(format);
  if (!idField && /^base64$/i.test(format)) return Buffer.from(await fetchBytes(context, item)).toString("base64");
  // ACT: 目录声明了上传地址时，链接字段使用该地址取得直链。明确支持内联的字段仍直接传素材。
  const inline = /^data[_-]?url$/i.test(format) || /\bdata[\s_-]+(?:url|uri)\b|data:[^\s]{0,100};base64/i.test(field.description ?? "")
    || /\bdata:(?:image|video|audio)\//i.test(field.description ?? "")
    || typeof sampleItem === "string" && /^data:/i.test(sampleItem);
  const urlField = !inline && (catalog?.endpoints?.upload?.path || catalog?.primary_protocol === "openai-video" || httpsOnlyVideoModels.has(model)
    || /\bHTTPS\b|公网.*(?:URL|链接|地址)/i.test(field.description ?? "")
    || /^(?:url|uri|https_url)$/i.test(format) || typeof sampleItem === "string" && /^https:\/\//i.test(sampleItem));
  if (!idField && (!urlField || item.type === "url" && /^https:\/\//i.test(item.url ?? ""))) return mediaUrl(item);
  // ACT: AICCI 的媒体接口能把对应字段里的 data URL 托管成直链。目录未声明上传端点时，将本地素材随生成请求提交。
  if (!idField && !catalog?.endpoints?.upload?.path) {
    if (httpsOnlyVideoModels.has(model) || /(?:仅|只)(?:能|收|接受|支持).*公网\s*HTTPS|不支持.*(?:base64|data\s*URL)/i.test(field.description ?? "")) {
      fail(`模型 ${model} 需要公网 HTTPS 素材直链，请在视频节点使用「添加直链」`);
    }
    if (item.type !== "url" || /^data:/i.test(item.url)) return mediaUrl(item);
    return mediaUrl({ type: "binary", data: await fetchBytes(context, item), mimeType: item.mimeType });
  }
  const uploaded = await uploadReference(context, item, model, catalog);
  const value = idField ? uploaded.id : uploaded.url;
  if (!value) fail(idField ? "AICCI 素材上传接口未返回文件 ID" : "当前模型需要公网 HTTPS 参考链接，但素材上传未返回可用地址");
  return value;
}

async function attachReferences(context: Context, body: Record<string, unknown>, fields: Field[], request: Record<string, unknown>, catalog?: CatalogModel) {
  const images = mediaList(request.images);
  const videos = mediaList(request.videos);
  const audios = mediaList(request.audios);
  const firstFrame = request.firstFrame as MediaInput | undefined;
  const lastFrame = request.lastFrame as MediaInput | undefined;
  const lists = { image: images, video: videos, audio: audios, firstFrame: firstFrame ? [firstFrame] : [], lastFrame: lastFrame ? [lastFrame] : [] };
  if (!Object.values(lists).some(list => list.length)) return;
  const model = String(request.model ?? "").trim();
  if (!fields.length) fail("没有读到当前模型的参考素材接入参数，请刷新模型目录后重试");
  for (const [type, count, limit] of [
    ["参考图", images.length + Number(!!firstFrame) + Number(!!lastFrame), catalog?.capabilities?.max_images],
    ["参考视频", videos.length, catalog?.capabilities?.max_videos],
    ["参考音频", audios.length, catalog?.capabilities?.max_audios],
  ] as const) if (typeof limit === "number" && count > limit) fail(`${type}超过当前模型的上限（${limit}）`);

  const mediaFields = fields.filter(field => !/^(?:bool(?:ean)?|number|integer|float)$/i.test(field.type ?? ""));
  const binding = {
    image: findField(mediaFields, ...referenceFields.image), video: findField(mediaFields, ...referenceFields.video, ...(model === videoUpscaleModel ? ["file", "input"] : [])),
    audio: findField(mediaFields, ...referenceFields.audio), firstFrame: findField(mediaFields, ...referenceFields.firstFrame),
    lastFrame: findField(mediaFields, ...referenceFields.lastFrame),
  };
  const referenceItems = [...images, ...videos, ...audios];
  const linkImport = videoLinkImportModels.has(model);
  const referencesEndpoint = videoUploadIdModels.has(model) || linkImport ? "/v1/references" : undefined;
  const importById = !multipart(catalog) && (videoUploadIdModels.has(model)
    || linkImport && referenceItems.some(item => item.type !== "url" || !/^https:\/\//i.test(item.url)));
  const mixed = findField(fields, "references", "reference_files") ?? (importById ? { name: "references" } : undefined);
  // 单图模式也可由上游独立的首帧或尾帧字段接收。
  if (!binding.image && images.length === 1 && !mixed) {
    const frame = binding.firstFrame?.required || !binding.lastFrame?.required && binding.firstFrame ? "firstFrame" : "lastFrame";
    if (binding[frame] && !lists[frame].length) { lists[frame] = lists.image; lists.image = []; }
  }

  // ACT: 双音频契约使用两个标量字段，连线顺序为音色参考、情绪参考。
  const emotionAudio = binding.audio?.name === "reference_audio" && findField(mediaFields, "emotion_audio");
  if (emotionAudio && audios.length > 1) {
    if (audios.length > 2) fail("最多连接两个音频，分别用作音色和情绪参考");
    body[emotionAudio.name] = await encodeReference(context, audios[1]!, emotionAudio, model, catalog);
    lists.audio = audios.slice(0, 1);
  }

  const mixedSlots = new Map<string, MediaInput>();
  for (const kind of Object.keys(lists) as ReferenceKind[]) {
    const items = lists[kind];
    if (!items.length) continue;
    const bound = binding[kind];
    const ordinary = kind !== "firstFrame" && kind !== "lastFrame";
    const field = ordinary && !bound?.required && (importById || mixed?.required) ? undefined : bound;
    if (!field) {
      if (!mixed) fail(`当前模型未声明可接收此类参考素材的字段（${kind}）`);
      if (typeof bound?.max_items === "number" && items.length > bound.max_items) fail(`字段 ${bound.name} 最多支持 ${bound.max_items} 个参考素材`);
      items.forEach((item, index) => mixedSlots.set(`${kind}:${index}`, item));
      continue;
    }
    if (!validWireName(field.name)) fail("模型声明了无效的参考素材字段");
    const upscaleVideo = model === videoUpscaleModel && kind === "video";
    const arrayField = /^(?:array|list)(?:$|[<\[])/i.test(field.type ?? "") || /\[\]$/.test(field.type ?? "")
      || Array.isArray(catalog?.request?.sample?.[field.name]);
    const single = !arrayField && (kind === "firstFrame" || kind === "lastFrame" || !(typeof field.max_items === "number" && field.max_items > 1)
      && (upscaleVideo || /^(?:string|url|uri|https_url|image|video|audio|file|file_id|upload_id|base64|data_url)$/i.test(field.type ?? "")
        || /(?:^|_)(?:image|video|audio)(?:_url|_id|_upload_id)?$/i.test(field.name)));
    const max = Math.min(field.max_items ?? Infinity, single ? 1 : Infinity);
    if (items.length > max) fail(`字段 ${field.name} 最多支持 ${max} 个参考素材`);
    const values = await Promise.all(items.map(item => encodeReference(context, item, field, model, catalog)));
    body[field.name] = single ? values[0] : values;
  }
  if (!mixed || !mixedSlots.size) return;
  if (!validWireName(mixed.name)) fail("模型声明了无效的混合参考字段");
  if (typeof mixed.max_items === "number" && mixedSlots.size > mixed.max_items) fail(`模型最多支持 ${mixed.max_items} 个混合参考素材`);
  const ordered: MediaInput[] = [];
  for (const reference of Array.isArray(request.referenceOrder) ? request.referenceOrder : []) {
    const key = `${reference?.type}:${reference?.index ?? 0}`;
    const input = mixedSlots.get(key);
    if (input) { ordered.push(input); mixedSlots.delete(key); }
  }
  ordered.push(...mixedSlots.values());
  const references: { upload_id: string; index: number }[] = [];
  for (const [index, item] of ordered.entries()) {
    const upload = await uploadReference(context, item, model, catalog, referencesEndpoint);
    if (!upload.id) fail("参考素材上传未返回文件标识");
    references.push({ upload_id: upload.id, index });
  }
  body[mixed.name] = references;
}

function confirmRequiredFields(body: Record<string, unknown>, fields: Field[]) {
  const missing = fields.find(field => field.required && validWireName(field.name)
    && (body[field.name] === undefined || body[field.name] === null || body[field.name] === ""));
  if (missing) fail(`当前模型需要填写 ${missing.description || missing.name}`);
}

async function generateVideo(this: Context, request: Record<string, unknown>) {
  const model = String(request.model ?? "");
  const { catalog, body } = await prepareMediaSubmission(this, "视频", async context => {
    const catalog = await loadCatalog(context, model);
    const { body, fields } = createBody(catalog, request);
    setField(body, findField(fields, "duration", "seconds", "duration_seconds"), request.duration);
    setField(body, findField(fields, "resolution", "output_resolution", "target_resolution", "size"), request.resolution);
    setField(body, findField(fields, "aspect_ratio", "ratio"), request.ratio);
    setField(body, findField(fields, "generate_audio"), request.generateAudio);
    if (model === videoUpscaleModel && mediaList(request.videos).length !== 1) fail("请提供一个待超分的视频");
    await attachReferences(context, body, fields, request, catalog);
    confirmRequiredFields(body, fields);
    return { catalog, body };
  });
  const payload = await submitMedia(this, catalog, body, "/v1/videos", "视频", 60_000, readModelJson);
  const assets = resultAssets(payload, catalog, "video");
  const id = readTaskId(payload, catalog?.response?.submit?.id_path);
  if (assets.length && (catalog?.response?.mode === "sync" || !id)) return materializeAssets(this, assets);
  if (!id) fail("视频提交未返回任务 ID");
  const task = makeMediaTask(catalog, model, id, "aicciVideo");
  await this.saveTaskData?.({ ...task });
  return pollMedia(this, task);
}

// 兼容升级前仅保存模型及任务 ID 的图片任务。
type LegacyImageTask = { kind: "aicciImage"; model: string; taskId: string; deadline: number };

async function generateImage(this: Context, request: Record<string, unknown>) {
  const model = String(request.model ?? "");
  const { catalog, body } = await prepareMediaSubmission(this, "图片", async context => {
    const catalog = await loadCatalog(context, model);
    const { body, fields } = createBody(catalog, request);
    const sizeFields = [...new Set(["size", "image_size", "resolution"].flatMap(name => findField(fields, name) ?? []))];
    const sample = catalog?.request?.sample ?? {};
    const sizeField = sizeFields.find(field => Object.hasOwn(sample, field.name));
    const size = request.size ?? sizeFields.map(field => object(request.other)?.[field.name]).find(value => typeof value === "string" && value);
    const acceptsSize = (field: Field) => field.const === undefined && Array.isArray(field.enum) && field.enum.includes(size);
    const selectedSize = size === undefined ? sizeField ?? sizeFields.find(field => body[field.name] !== undefined)
      : sizeField && acceptsSize(sizeField) ? sizeField : sizeFields.find(acceptsSize) ?? sizeField ?? sizeFields[0];
    for (const field of sizeFields) if (field !== selectedSize && !field.required && field.const === undefined) delete body[field.name];
    setField(body, selectedSize, size);
    const ratio = findField(fields, "aspect_ratio", "ratio");
    if (ratio && !ratio.required && sizeFields.length > 1 && typeof size === "string" && /^\d+x\d+$/i.test(size)) delete body[ratio.name];
    else setField(body, ratio, request.ratio);
    if (!catalog && typeof request.size === "string") body.size = request.size;
    const responseFormat = findField(fields, "response_format");
    if (responseFormat && body[responseFormat.name] === undefined
      && (!Array.isArray(responseFormat.enum) || responseFormat.enum.includes("url"))) setField(body, responseFormat, "url");
    await attachReferences(context, body, fields, request, catalog);
    const mask = request.mask as MediaInput | undefined;
    if (mask) {
      const field = findField(fields, "mask", "mask_image");
      if (!field || !validWireName(field.name)) fail("当前模型未声明遮罩接入参数");
      body[field.name] = await encodeReference(context, mask, field, model, catalog);
    }
    confirmRequiredFields(body, fields);
    return { catalog, body };
  });
  const payload = await submitMedia(this, catalog, body, "/v1/images/generations", "图片", 300_000, readModelJson);
  const assets = resultAssets(payload, catalog, "image");
  if (catalog?.endpoints?.poll?.path && (catalog.response?.mode === "async" || !assets.length && catalog.response?.mode !== "sync")) {
    const id = readTaskId(payload, catalog?.response?.submit?.id_path);
    if (id) {
      const task = makeMediaTask(catalog, model, id, "aicciImage");
      await this.saveTaskData?.({ ...task });
      return pollMedia(this, task);
    }
  }
  if (!assets.length) {
    const record = object(payload);
    const keys = record ? Object.keys(record).slice(0, 8) : [];
    // ACT: 部分上游用 200 + 空结果表达审核拒绝，把业务说明带出来，避免只报「没有地址」。
    const detail = record?.message ?? record?.msg ?? record?.detail ?? object(record?.error)?.message;
    const suffix = typeof detail === "string" && detail.trim() ? `：${detail.trim().slice(0, 200)}`
      : keys.length ? `（响应字段：${keys.join("、")}）` : "";
    fail(`图像生成未返回可用的图片地址${suffix}`);
  }
  return materializeAssets(this, assets);
}

type SunoMusicTask = {
  kind: "aicciSuno";
  taskId: string;
  taskIds?: string[];
  action: "MUSIC" | "EXTEND" | "LYRICS";
  poll?: { path?: string; method?: string; statusPath?: string; tracksPath?: string; errorPath?: string; success?: string[]; failure?: string[] };
  content?: { path: string; method?: string };
  deadline: number;
};

// ACT: 页面用 suno-v6 这类可读版本；Suno 实际只认 chirp-hawk / chirp-goose / chirp-hawk-wild。
const sunoVersions: Record<string, string> = {
  "suno-v6": "chirp-hawk",
  "suno-v6-mini": "chirp-goose",
  "suno-v6-wild": "chirp-hawk-wild",
  "v6": "chirp-hawk",
  "v6-mini": "chirp-goose",
  "v6-wild": "chirp-hawk-wild",
};

function sunoVersion(value: unknown, fallback: string) {
  const raw = typeof value === "string" && value.trim() ? value.trim().toLowerCase() : fallback.trim().toLowerCase();
  const mapped = Object.hasOwn(sunoVersions, raw) ? sunoVersions[raw] : undefined;
  if (mapped) return mapped;
  // 已经写成 chirp-* 的调用方保持原值，未知值回落到 v6。
  return /^chirp-[a-z0-9-]+$/.test(raw) ? raw : "chirp-hawk";
}

function sunoText(request: Record<string, unknown>) {
  return typeof request.text === "string" && request.text.trim()
    ? request.text.trim()
    : typeof request.prompt === "string" ? request.prompt.trim() : "";
}

function sunoField(request: Record<string, unknown>, key: string) {
  const value = object(request.other)?.[key];
  return typeof value === "string" ? value.trim() : "";
}

// ACT: 按上游文档映射：灵感模式用 gpt_description_prompt，自定义模式用 prompt(歌词)+tags(风格)+title，
// 纯音乐统一用 make_instrumental。旧实现发的 description/lyrics/instrumental 上游并不识别。
function sunoMusicBody(request: Record<string, unknown>, model: string): Record<string, unknown> {
  const other = object(request.other) ?? {};
  const text = sunoText(request);
  const custom = other.custom === true;
  const instrumental = other.instrumental === true;
  const lyrics = sunoField(request, "lyrics");
  const style = sunoField(request, "style");
  const title = sunoField(request, "title");
  const body: Record<string, unknown> = {
    mv: sunoVersion(other.version, model),
    make_instrumental: instrumental,
  };
  // 自定义模式但没写歌词且不是纯音乐时，退回灵感模式，避免上游直接拒绝。
  if (custom && (lyrics || instrumental)) {
    body.custom_mode = 1;
    if (lyrics) body.prompt = lyrics.slice(0, 3000);
    if (style) body.tags = style.slice(0, 120);
    if (title) body.title = title.slice(0, 100);
    return body;
  }
  // 自定义模式没写歌词时，prompt 往往就是曲风本身，别再拼一遍。
  const description = custom ? (style || text) : [style, text].filter(Boolean).join("，");
  if (description) body.gpt_description_prompt = description.slice(0, 200);
  return body;
}

function submittedTaskIds(payload: unknown, declaredPath?: string) {
  const record = object(payload);
  const declared = collectPath(payload, declaredPath).flat();
  const data = declared.length ? declared : record?.data ?? payload;
  const ids: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string" && value.trim()) { ids.push(value.trim()); return; }
    const item = object(value);
    const id = item?.task_id ?? item?.id;
    if (typeof id === "string" && id.trim()) ids.push(id.trim());
  };
  if (Array.isArray(data)) data.forEach(push);
  else push(data);
  if (!ids.length) push(readTaskId(payload, declaredPath));
  return [...new Set(ids)];
}

function sunoCatalogBody(catalog: CatalogModel, fields: Field[], request: Record<string, unknown>, legacy: Record<string, unknown>, action: SunoMusicTask["action"]) {
  const sample = catalog.request?.sample;
  const metaField = findField(fields, "metadata");
  const metaName = metaField?.name ?? "metadata";
  const sampleMeta = object(sample?.[metaName]);
  const custom = legacy.custom_mode === 1;
  const capability = action === "LYRICS" ? "lyrics" : action === "EXTEND" ? "extend"
    : request.model !== "suno" && typeof sampleMeta?.action === "string" ? sampleMeta.action : custom ? "music_custom" : "music";
  const prompt = action === "LYRICS" ? sunoText(request) : String(legacy.gpt_description_prompt ?? (sunoField(request, "style") || sunoText(request)));
  const { body } = createBody(catalog, { ...request, prompt });
  const metadata = { ...object(body[metaName]), action: capability } as Record<string, unknown>;
  function setOption(value: unknown, ...names: string[]) {
    if (value === undefined || value === "") return;
    const field = findField(fields, ...names);
    if (field && validWireName(field.name)) { setField(body, field, value); return; }
    const nested = findField(fields, ...names.map(name => `${metaName}.${name}`));
    const key = nested?.name.split(".").at(-1) ?? names.find(name => Object.hasOwn(sampleMeta ?? {}, name)) ?? names[0]!;
    metadata[key] = nested && nested.const !== undefined ? nested.const : nested ? fieldValue(nested, value) : value;
  }
  if (action !== "LYRICS") {
    const version = object(request.other)?.version;
    if (typeof version === "string" && version.trim()) {
      const field = findField(fields, "mv", "version", `${metaName}.mv`, `${metaName}.version`);
      setOption(field?.enum?.includes(version) ? version : sunoVersion(version, String(request.model)), "mv", "version");
    }
    setOption(legacy.title, "title");
    setOption(legacy.tags, "tags", "style");
    setOption(legacy.make_instrumental === true ? true : undefined, "make_instrumental", "instrumental");
    setOption(legacy.continue_clip_id, "continue_clip_id", "audio_id", "clip_id");
    setOption(legacy.continue_at, "continue_at");
    const lyrics = sunoField(request, "lyrics");
    if (lyrics && (capability === "music_custom" || action === "EXTEND")) {
      const field = findField(fields, "lyrics");
      if (field) setField(body, field, lyrics.slice(0, 3000));
      else if (Object.hasOwn(sample ?? {}, "lyrics")) body.lyrics = lyrics.slice(0, 3000);
      else setOption(lyrics.slice(0, 3000), "lyrics");
    }
  }
  body[metaName] = metadata;
  return body;
}


function sunoTracks(payload: unknown, path?: string): unknown[] {
  const declared = collectPath(payload, path).flat();
  if (declared.length) return declared;
  const info = object(payload);
  const data = object(info?.data);
  const raw = data?.data ?? data?.items ?? info?.items ?? info?.tracks ?? data?.tracks ?? info?.data ?? payload;
  return Array.isArray(raw) ? raw : object(raw) || typeof raw === "string" ? [raw] : [];
}

function sunoOutputs(tracks: unknown[], action: SunoMusicTask["action"]): ResultAsset[] {
  return tracks.flatMap<ResultAsset>(track => {
    const record = object(track);
    const text = typeof track === "string" ? track : record?.text ?? record?.lyric ?? record?.lyrics;
    const lyrics = typeof text === "string" && text.trim() ? text.trim().slice(0, 10_000) : undefined;
    if (action === "LYRICS") return lyrics
      ? [{ type: "binary", data: new TextEncoder().encode(lyrics), mimeType: "text/plain", mediaType: "audio", music: { lyrics } }] : [];
    const music = {
      id: typeof record?.id === "string" ? record.id.slice(0, 200) : undefined,
      title: typeof record?.title === "string" ? record.title.slice(0, 256) : undefined,
      lyrics,
      duration: typeof record?.duration === "number" && Number.isFinite(record.duration) && record.duration > 0 ? record.duration : undefined,
      coverUrl: typeof record?.image_url === "string" && record.image_url.length <= 4000 ? absoluteUrl(record.image_url) : undefined,
    };
    return resultAssets(track, undefined, "audio").map(asset => ({ ...asset, music }));
  });
}

async function fetchSunoContent(context: Context, task: SunoMusicTask, id: string): Promise<ResultAsset[]> {
  const content = task.content;
  if (!content) return [];
  const response = await fetchTaskContent(context, taskPath(content.path, id), content.method);
  const redirected = resultRedirect(response);
  if (redirected && task.action !== "LYRICS") {
    await response.body?.cancel();
    return [{ type: "url", url: redirected, mediaType: "audio" }];
  }
  if (!response.ok) fail(`AICCI 音乐结果下载失败（HTTP ${response.status}）：${await errorMessage(response)}`);
  const mimeType = response.headers.get("content-type") || "";
  if (isJsonType(mimeType)) {
    const payload = await readModelJson(response);
    return sunoOutputs(sunoTracks(payload, task.poll?.tracksPath), task.action);
  }
  if (task.action === "LYRICS") {
    if (!/^text\/plain(?:;|$)/i.test(mimeType)) fail("中转站没有返回歌词文本");
    const text = await readBinaryResult(response, mimeType, "audio", context.signal);
    return sunoOutputs([new TextDecoder().decode(text.data)], task.action);
  }
  return [await readBinaryResult(response, mimeType, "audio", context.signal)];
}

async function pollSuno(this: Context, task: SunoMusicTask) {
  const ids = [...new Set([task.taskId, ...(task.taskIds ?? [])].filter(Boolean))];
  if (!ids.length) fail("音乐任务缺少任务 ID");
  const success = (task.poll?.success || ["SUCCESS", "SUCCEEDED", "COMPLETED"]).map(value => value.toUpperCase());
  const failure = (task.poll?.failure || ["FAILURE", "FAILED", "ERROR", "CANCELLED", "CANCELED"]).map(value => value.toUpperCase());
  let delayMs = 5000;
  while (true) {
    if (Date.now() > task.deadline) fail("音乐生成超时，请稍后在中转站查看原任务");
    await delay(this, Math.min(delayMs, task.deadline - Date.now()));
    delayMs = Math.min(Math.round(delayMs * 1.5), 20000);
    const completed = new Map<string, ResultAsset[]>();
    for (const id of ids) {
      const poll = task.poll;
      const info = await queryMediaTask(this, taskPath(poll?.path || "/suno/fetch/{id}", id), poll?.method, "音乐");
      const data = object(info.data);
      const status = String((poll?.statusPath ? getPath(info, poll.statusPath) : undefined) ?? data?.status ?? info.status ?? "").trim().toUpperCase();
      if (failure.includes(status)) {
        const reason = (poll?.errorPath ? getPath(info, poll.errorPath) : undefined) ?? data?.fail_reason ?? data?.failReason ?? object(info.error)?.message ?? info.message;
        throw Object.assign(new Error(`音乐生成失败：${typeof reason === "string" && reason.trim() ? reason.trim() : status}`), { code: "MEDIA_TASK_FAILED" });
      }
      if (!status && object(info.error)?.message) fail(`AICCI 音乐任务查询失败：${String(object(info.error)?.message).slice(0, 500)}`);
      if (status && !success.includes(status)) continue;
      const outputs = sunoOutputs(sunoTracks(info, poll?.tracksPath), task.action);
      if (status || outputs.length) completed.set(id, outputs);
    }
    if (completed.size !== ids.length) continue;
    const assets: ResultAsset[] = [];
    const seen = new Set<string>();
    for (const [id, outputs] of completed) {
      const items = outputs.length ? outputs : await fetchSunoContent(this, task, id);
      if (!items.length) fail(task.action === "LYRICS" ? "歌词任务已完成，但没有返回歌词" : "音乐任务已完成，但没有返回音频");
      for (const asset of items) {
        const key = asset.type === "url" ? asset.url : typeof asset.data === "string" ? asset.data : Buffer.from(asset.data).toString("base64");
        if (seen.has(key)) continue;
        seen.add(key);
        assets.push(asset);
      }
    }
    return materializeAssets(this, assets);
  }
}

async function readSpeechEvents(response: Response, signal?: AbortSignal) {
  const content = await readBinaryResult(response, "text/event-stream", "audio", signal);
  const text = new TextDecoder().decode(content.data);
  const chunks: string[] = [];
  const results: unknown[] = [];
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n").trim();
    if (!data || data === "[DONE]") continue;
    let payload: unknown;
    try { payload = JSON.parse(data); } catch { continue; }
    const error = object(object(payload)?.error)?.message;
    if (typeof error === "string") fail(`AICCI 语音合成失败：${error.slice(0, 500)}`);
    const delta = getPath(payload, "choices[0].delta.content");
    if (typeof delta === "string") chunks.push(delta);
    results.push(payload);
  }
  return { results, text: chunks.join("") };
}


async function generateAudio(this: Context, request: Record<string, unknown>) {
  const model = String(request.model ?? "");
  const text = typeof request.text === "string" && request.text.trim() ? request.text : typeof request.prompt === "string" ? request.prompt : "";
  if (model.toLowerCase().startsWith("suno")) {
    const other = object(request.other) ?? {};
    const action = other.action === "EXTEND" ? "EXTEND" : other.action === "LYRICS" || model.toLowerCase() === "suno_lyrics" ? "LYRICS" : "MUSIC";
    const submitPath = action === "LYRICS" ? "/suno/submit/lyrics" : "/suno/submit/music";
    let body: Record<string, unknown>;
    if (action === "EXTEND") {
      const audioId = typeof other.audioId === "string" ? other.audioId.trim() : "";
      if (!audioId) fail("续写需要提供原曲 ID");
      const rawContinue = typeof other.continueAt === "number" ? other.continueAt : Number.parseFloat(String(other.continueAt ?? ""));
      const lyrics = sunoField(request, "lyrics");
      const style = sunoField(request, "style");
      const title = sunoField(request, "title");
      body = {
        mv: sunoVersion(other.version, model),
        make_instrumental: other.instrumental === true,
        ...(lyrics ? { prompt: lyrics.slice(0, 3000) } : {}),
        ...(style ? { tags: style.slice(0, 120) } : {}),
        ...(title ? { title: title.slice(0, 100) } : {}),
        continue_clip_id: audioId,
        ...(Number.isFinite(rawContinue) && rawContinue >= 0 ? { continue_at: rawContinue } : {}),
      };
    } else if (action === "LYRICS") {
      const prompt = sunoText(request);
      if (!prompt) fail("生成歌词需要提供提示词");
      body = { prompt: prompt.slice(0, 200) };
    } else {
      body = sunoMusicBody(request, model);
    }
    const catalog = await loadCatalog(this, model);
    const fields = requestFields(catalog);
    const versionField = findField(fields, "mv", "version");
    const unifiedTaskApi = /\/v1\/audio\/generations(?:$|\?)/.test(catalog?.endpoints?.submit?.path ?? "");
    const useMetadata = catalog && (unifiedTaskApi || findField(fields, "metadata") || fields.some(field => field.name.startsWith("metadata.")) || object(catalog.request?.sample?.metadata));
    if (catalog && useMetadata) body = sunoCatalogBody(catalog, fields, request, body, action);
    else if (action !== "LYRICS" && Array.isArray(versionField?.enum) && versionField.enum.length) {
      const value = other.version ?? versionField.default ?? versionField.enum[0];
      const selected = versionField.enum.includes(value) ? value : body.mv;
      if (!versionField.enum.includes(selected)) fail(`该音乐模型支持的版本：${versionField.enum.join("、")}`);
      if (versionField.name !== "mv" && validWireName(versionField.name)) delete body.mv;
      if (validWireName(versionField.name)) body[versionField.name] = selected;
    }
    await prepareMediaSubmission(this, "音乐", async context => {
      await attachReferences(context, body, fields, request, catalog);
      if (useMetadata) confirmRequiredFields(body, fields);
    });
    const submit = await submitMedia(this, catalog, body, submitPath, "音乐", 60_000, readModelJson);
    const ids = submittedTaskIds(submit, catalog?.response?.submit?.id_path);
    if (!ids.length) fail("音乐生成未返回任务 ID");
    const poll = catalog?.response?.poll;
    const content = catalog?.endpoints?.content ?? catalog?.response?.content;
    const contentPath = content?.path || (unifiedTaskApi ? "/v1/task/{id}/content" : "");
    const task: SunoMusicTask = {
      kind: "aicciSuno", taskId: ids[0]!, taskIds: ids, action, deadline: Date.now() + 15 * 60 * 1000,
      poll: { path: catalog?.endpoints?.poll?.path || (unifiedTaskApi ? "/v1/task/{id}" : "/suno/fetch/{id}"), method: catalog?.endpoints?.poll?.method || "GET",
        statusPath: poll?.status_path ?? "", tracksPath: poll?.tracks_path ?? "", errorPath: poll?.error_path ?? "",
        success: poll?.success || ["SUCCESS", "SUCCEEDED", "COMPLETED"], failure: poll?.failure || ["FAILURE", "FAILED", "ERROR"] },
      ...(contentPath ? { content: { path: contentPath, method: content?.method || "GET" } } : {}),
    };
    await this.saveTaskData?.({ ...task });
    return pollSuno.call(this, task);
  }
  if (!text.trim()) fail("语音合成需要提供文本内容");
  const { catalog, body } = await prepareMediaSubmission(this, "语音", async context => {
    const catalog = await loadCatalog(context, model);
    const { body, fields } = createBody(catalog, request, ["input", "text", "prompt"]);
    const seedDuration = model === "mw-seed-audio-1-5" ? object(request.other)?.duration : undefined;
    // ACT: Seed Audio 的文字接入说明有 duration，当前目录字段表尚未列出它。
    if (seedDuration !== undefined && seedDuration !== null && !findField(fields, "duration")) {
      if (typeof seedDuration !== "number" || !Number.isInteger(seedDuration) || seedDuration < 1 || seedDuration > 360) fail("Seed Audio 时长须为 1–360 秒的整数");
      body.duration = seedDuration;
    }
    for (const [names, value] of [
      [["voice"], request.voice], [["response_format", "format"], request.format], [["speed"], request.speed],
      [["language", "lang"], request.language], [["sample_rate", "sampleRate"], request.sampleRate],
      [["volume"], request.volume], [["pitch"], request.pitch],
    ] as const) setField(body, findField(fields, ...names), value);
    if (!catalog) {
      if (typeof request.voice === "string" && request.voice.trim()) body.voice = request.voice;
      if (typeof request.format === "string" && request.format.trim()) body.response_format = request.format;
      if (typeof request.speed === "number") body.speed = request.speed;
    }
    await attachReferences(context, body, fields, request, catalog);
    confirmRequiredFields(body, fields);
    return { catalog, body };
  });
  const result = await submitMedia(this, catalog, body, "/v1/audio/speech", "语音", 120_000, async response => {
    if (!response.ok) fail(`语音合成失败（HTTP ${response.status}）：${await errorMessage(response)}`);
    const contentType = response.headers.get("content-type") || "";
    if (isJsonType(contentType)) return { payload: await readModelJson(response) };
    if (/^text\/event-stream(?:\s*;|$)/i.test(contentType)) return { events: await readSpeechEvents(response, this.signal) };
    return { asset: await readBinaryResult(response, contentType || "audio/mpeg", "audio", this.signal) };
  });
  if (result.asset) return [result.asset];
  if (result.events) {
    const streamed = resultAssets(result.events.results, catalog, "audio");
    const audio = streamed.length ? streamed : resultAssets(result.events.text, catalog, "audio");
    const markdownUrl = /\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i.exec(result.events.text)?.[1];
    if (audio.length) return materializeAssets(this, audio);
    if (markdownUrl) return materializeAssets(this, [{ type: "url", url: markdownUrl, mediaType: "audio" }]);
    fail("流式语音响应结束，但没有返回音频地址");
  }
  const id = readTaskId(result.payload, catalog?.response?.submit?.id_path);
  const assets = resultAssets(result.payload, catalog, "audio");
  if (id && catalog?.endpoints?.poll?.path && catalog.response?.mode !== "sync") {
    const task = makeMediaTask(catalog, model, id, "aicciAudio");
    await this.saveTaskData?.({ ...task });
    return pollMedia(this, task);
  }
  if (assets.length) return materializeAssets(this, assets);
  fail("语音合成返回了 JSON 但没有音频地址或可查询的任务");
}

async function resumeTask(this: Context, data: Record<string, unknown>) {
  const task = data as unknown as CatalogMediaTask | LegacyImageTask | SunoMusicTask;
  if (typeof task?.taskId !== "string") fail("无法恢复该媒体任务");
  if (task.kind === "aicciSuno") return pollSuno.call(this, task);
  if (task.kind === "aicciImage" && !("pollPath" in task)) {
    const catalog = await loadCatalog(this, task.model);
    return pollMedia(this, { ...makeMediaTask(catalog, task.model, task.taskId, "aicciImage"), deadline: task.deadline });
  }
  if (task.kind === "aicciImage" || task.kind === "aicciVideo" || task.kind === "aicciAudio") return pollMedia(this, task);
  fail("无法恢复该媒体任务");
}

function nonnegativeAmount(value: unknown) {
  if (typeof value === "string" && !/^\d+(?:\.\d+)?$/.test(value.trim())) return undefined;
  const amount = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(amount) && amount >= 0 && amount <= Number.MAX_SAFE_INTEGER ? amount : undefined;
}

function priceOf(value: unknown): { price: string; tips: string; totalAmount?: number } | null {
  const envelope = object(value);
  const result = object(envelope?.data) ?? envelope;
  const amount = nonnegativeAmount(result?.totalAmount ?? result?.total_amount ?? result?.total ?? result?.amount ?? result?.price);
  const currency = result?.currency ?? result?.unit;
  const tips = typeof result?.tips === "string" ? result.tips.trim().slice(0, 600) : "预估费用，以供应商实际结算为准";
  if (amount !== undefined && typeof currency === "string" && currency.trim()) {
    return { price: `${amount} ${currency.trim().slice(0, 32)}`, totalAmount: amount, tips };
  }
  if (typeof result?.price === "string" && result.price.trim() && amount === undefined) {
    return { price: result.price.trim().slice(0, 120), tips };
  }
  return null;
}

async function getPrice(this: Context, request: Record<string, unknown>) {
  if (request.model !== videoUpscaleModel || request.type !== "video") return null;
  const catalog = await loadCatalog(this, videoUpscaleModel);
  const source = Array.isArray(request.videos) ? object(request.videos[0]) : undefined;
  const duration = typeof source?.duration === "number" && Number.isFinite(source.duration) && source.duration > 0 ? source.duration : undefined;
  const resolutionField = findField(catalog?.request?.fields ?? [], "resolution", "output_resolution", "target_resolution", "size");
  const output = resolutionField?.const ?? request.resolution ?? resolutionField?.default;
  const resolution = typeof output === "string" ? output : undefined;
  const endpoint = catalog?.endpoints?.quote ?? catalog?.endpoints?.price;
  if (endpoint?.path) {
    const url = providerUrl(endpoint.path);
    const submit = providerUrl(catalog?.endpoints?.submit?.path ?? "/v1/videos");
    const method = endpoint.method?.toUpperCase() ?? "GET";
    // ACT: 预估请求只允许声明的报价地址，不复用生成任务端点，也不上传素材。
    if (!/(?:^|[/_-])(?:quote|price|pricing|estimate)(?=$|[/_-])/i.test(url.pathname) || url.pathname === submit.pathname || !["GET", "POST"].includes(method)) {
      fail("模型声明的预估报价地址无效");
    }
    const params = { model: videoUpscaleModel, resolution, duration };
    if (method === "GET") {
      for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const response = await this.tool.fetch(url, {
      method, headers: authHeaders(this, method === "POST"),
      body: method === "POST" ? JSON.stringify(params) : undefined, signal: this.signal, redirect: "error",
    });
    if (response.status === 404 || response.status === 204) return null;
    return priceOf(await readModelJson(response));
  }

  const pricing = catalog?.pricing;
  if (!pricing?.currency) return null;
  if (Array.isArray(pricing.tiers) && pricing.tiers.length) {
    if (!resolution || duration === undefined) return null;
    const fields = requestFields(catalog);
    const other = object(request.other);
    const tier = findField(fields, "tier", "quality");
    const fps = findField(fields, "fps");
    const quality = tier && (tier.const ?? other?.[tier.name] ?? tier.default);
    const rate = fps && (fps.const ?? other?.[fps.name] ?? fps.default);
    const price = pricing.tiers.map(object).find(row => row?.tier_type === "upscale" && row.billing_unit === "second"
      && row.resolution === resolution && row.quality === quality && rate !== undefined && String(row.fps) === String(rate));
    const unitPrice = nonnegativeAmount(price?.final_price);
    if (unitPrice === undefined) return null;
    return priceOf({ amount: Number((unitPrice * duration).toPrecision(12)), currency: pricing.currency, tips: `按源视频 ${duration.toFixed(2)} 秒预估，以实际结算为准` });
  }
  const rates = object(pricing.rates);
  const rateKey = resolution && Object.keys(rates ?? {}).find(key => key.toLowerCase() === resolution.toLowerCase());
  // ACT: 声明了分辨率价目表时，只使用所选档位。缺档、缺时长或缺计价单位时不推算金额。
  const amount = nonnegativeAmount(rates ? rateKey ? rates[rateKey] : undefined : pricing.amount);
  if (amount === undefined) return null;
  if (pricing.unit === "request" || pricing.unit === "per_request" || pricing.unit === "task") return priceOf({ amount, currency: pricing.currency });
  if ((pricing.unit === "second" || pricing.unit === "per_second") && duration !== undefined) {
    return priceOf({ amount: Number((amount * duration).toPrecision(12)), currency: pricing.currency, tips: `按源视频 ${duration.toFixed(2)} 秒预估，以实际结算为准` });
  }
  return null;
}

export default {
  id: "aicci",
  label: "AICCI",
  icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PGRlZnM+PGxpbmVhckdyYWRpZW50IGlkPSJnIiB4MT0iMCIgeTE9IjAiIHgyPSIxIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjNmQ1ZWZjIi8+PHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjMDBjOGZmIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTQiIGZpbGw9InVybCgjZykiLz48cGF0aCBkPSJNMTggNDQgMzIgMThsMTQgMjZoLTcuNGwtNi42LTEyLjZMMjUuNCA0NFoiIGZpbGw9IiNmZmYiLz48L3N2Zz4=",
  version,
  apiUrl: "https://api.lolol1010.icu/v1",
  readme: "## AICCI\nOpenAI 兼容的多模态 API 网关，支持文字、图像、视频与语音模型。\n\n- Base URL：`https://api.lolol1010.icu/v1`\n- 鉴权：`Authorization: Bearer sk-…`\n- 图像与语音：按目录处理同步结果或异步任务\n- 视频：提交后轮询任务并取回结果\n- 音乐：按目录选择统一任务接口或旧 Suno 接口\n\n模型能力以账号可用的模型目录为准，适配器会自动读取 `/v1/model-catalog/{model}` 校正参数。",
  rules,
  models:     [
      {
        "id": "ac-seedream-5-0-lite",
        "label": "ac-seedream-5-0-lite",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "midjourney-v8-2",
        "label": "midjourney-v8-2",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "nw-image-2-5",
        "label": "nw-image-2-5",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "nw-image-2-6",
        "label": "nw-image-2-6",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "nw-nano-banana-2-1",
        "label": "nw-nano-banana-2-1",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "s9-image-2-5",
        "label": "s9-image-2-5",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "tinysnow-banana-3",
        "label": "tinysnow-banana-3",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "tinysnow-image-2",
        "label": "tinysnow-image-2",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "tinysnow-image-2-5-flare",
        "label": "tinysnow-image-2-5-flare",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "tinysnow-image-2-5-sunburst",
        "label": "tinysnow-image-2-5-sunburst",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "ty-seedream-5-5",
        "label": "ty-seedream-5-5",
        "type": "image",
        "imageSizes": [
          "1K",
          "2K",
          "4K"
        ],
        "imageRatios": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      },
      {
        "id": "66-seedance-2.5-MAX",
        "label": "66-seedance-2.5-MAX",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "am-minimax-h3-official",
        "label": "am-minimax-h3-official",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "am-seedance-2-5-nn",
        "label": "am-seedance-2-5-nn",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "ap-muse-video-720-10s",
        "label": "ap-muse-video-720-10s",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "ap-seedance-2-5-yz",
        "label": "ap-seedance-2-5-yz",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "hj-magi-2",
        "label": "hj-magi-2",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "jw-seedance-2-5-full",
        "label": "jw-seedance-2-5-full",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "magi-2",
        "label": "magi-2",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "MAX-seedance-2.5",
        "label": "MAX-seedance-2.5",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "mf-seedance-2-5-30ref",
        "label": "mf-seedance-2-5-30ref",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "mf-seedance-2-5-special",
        "label": "mf-seedance-2-5-special",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "mg-seedance-2-5",
        "label": "mg-seedance-2-5",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "minimax-h3-768p",
        "label": "minimax-h3-768p",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "mj-seedance-2-5-bd-720p",
        "label": "mj-seedance-2-5-bd-720p",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "mm-seedance-2-5-full",
        "label": "mm-seedance-2-5-full",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "MMX-seedance-2.5",
        "label": "MMX-seedance-2.5",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "mw-seedance-2-0-fast-stable",
        "label": "mw-seedance-2-0-fast-stable",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "mw-vidu-q4-nopeak",
        "label": "mw-vidu-q4-nopeak",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "O-SeedanceMXAQC301010",
        "label": "O-SeedanceMXAQC301010",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "seedance-2-5-fullparam",
        "label": "seedance-2-5-fullparam",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "seedance-2-5-fullparam-pro",
        "label": "seedance-2-5-fullparam-pro",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "shuikule-seedance-2-5-m",
        "label": "shuikule-seedance-2-5-m",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "vp-seedance-2-5-301010-49",
        "label": "vp-seedance-2-5-301010-49",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "vp-seedance-2-5-bd",
        "label": "vp-seedance-2-5-bd",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "Y-SeedanceMXAQC301010",
        "label": "Y-SeedanceMXAQC301010",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "zv-seedance-2-5",
        "label": "zv-seedance-2-5",
        "type": "video",
        "mode": [
          "text",
          "singleImage",
          "startEndRequired",
          "endFrameOptional"
        ],
        "audio": "optional",
        "durationResolutionMap": [
          {
            "duration": [
              4,
              5,
              6,
              8,
              10,
              12,
              15
            ],
            "resolution": [
              "720p"
            ],
            "ratio": [
              "16:9",
              "9:16",
              "1:1",
              "4:3",
              "3:4",
              "21:9"
            ]
          }
        ]
      },
      {
        "id": "mf-video-upscale",
        "label": "视频超分",
        "type": "video",
        "referenceLimits": { "video": 1, "image": 0, "audio": 0, "total": 1 }
      },
      {
        "id": "ad-indextts-2",
        "label": "IndexTTS 2",
        "type": "audio",
        "voices": [
          {
            "title": "alloy",
            "voice": "alloy"
          }
        ]
      },
      {
        "id": "suno",
        "label": "Suno v6 · 全能音乐",
        "type": "audio",
        "music": {
          "lyrics": true,
          "instrumental": true,
          "extend": true,
          "versions": ["suno-v6", "suno-v6-mini", "suno-v6-wild"],
          "maxLyrics": 5000,
          "maxStyle": 1000,
          "maxTitle": 100,
          "maxDescribe": 500
        }
      }
    ],
  generateImage,
  generateVideo,
  generateAudio,
  getPrice,
  resumeTask,
};
