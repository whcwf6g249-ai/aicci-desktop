const rules = [
  {
    type: "input",
    field: "apiKey" as const,
    title: "API Key（留空则使用统一密钥）",
    value: "",
    props: { type: "password", showPassword: true, autocomplete: "off" },
  },
] as const;

const version = "2.2.0";
const baseUrl = "https://api.lolol1010.icu";
const catalogTtl = 60_000;

type Context = {
  config: { apiKey?: string };
  signal?: AbortSignal;
  saveTaskData?: (data: Record<string, unknown>) => Promise<void>;
  tool: { fetch: typeof fetch };
};

type Field = {
  name: string;
  type?: string;
  required?: boolean;
  default?: unknown;
  enum?: unknown[];
  const?: unknown;
  aliases?: string[];
  max_items?: number;
};

type CatalogModel = {
  id: string;
  category?: string;
  endpoints?: {
    submit?: { method?: string; path?: string; content_type?: string };
    poll?: { method?: string; path?: string };
    content?: { method?: string; path?: string };
  };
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

type VideoTaskData = {
  kind: "aicciVideo";
  taskId: string;
  model: string;
  pollPath: string;
  contentPath: string;
  statusPath: string;
  success: string[];
  failure: string[];
  resultPath: string;
  errorPath: string;
  deadline: number;
};

const catalogCache = new Map<string, { at: number; value?: CatalogModel }>();

function fail(message: string): never {
  throw new Error(message);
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

async function requestJson(context: Context, method: string, path: string, body?: unknown, signal?: AbortSignal) {
  const response = await context.tool.fetch(baseUrl + path, {
    method,
    headers: authHeaders(context, body !== undefined),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ?? context.signal,
    redirect: "error",
  });
  if (!response.ok) fail(`AICCI 请求失败（HTTP ${response.status}）：${await errorMessage(response)}`);
  const data = await response.json().catch(() => undefined);
  const error = object(object(data)?.error);
  if (error?.message) fail(`AICCI 请求失败：${String(error.message).slice(0, 500)}`);
  return data;
}

async function loadCatalog(context: Context, model: string): Promise<CatalogModel | undefined> {
  const hit = catalogCache.get(model);
  if (hit && Date.now() - hit.at < catalogTtl) return hit.value;
  try {
    const data = await requestJson(context, "GET", `/v1/model-catalog/${encodeURIComponent(model)}?compact=0`, undefined, context.signal);
    const value = object(object(data)?.model) as CatalogModel | undefined;
    catalogCache.set(model, { at: Date.now(), value: value?.id === model ? value : undefined });
    return value?.id === model ? value : undefined;
  } catch {
    catalogCache.set(model, { at: Date.now(), value: undefined });
    return undefined;
  }
}

function fieldName(fields: Field[], ...names: string[]) {
  for (const field of fields) {
    if (names.includes(field.name)) return field.name;
    if (Array.isArray(field.aliases) && field.aliases.some(alias => names.includes(alias))) return field.name;
  }
  return undefined;
}

// 用户明确选择的值一律原样透传：UI 档位本身来自模型能力目录，提交时不得再按
// 运行时目录做"吸附/模糊匹配/回退"，否则会出现"选 30 秒提交成 15 秒"
// 或"选 1080p 被换成别的分辨率"这类与用户选择不一致的情况。
function pickNumber(values: number[] | undefined, requested: number | undefined) {
  if (typeof requested === "number" && Number.isFinite(requested)) return requested;
  if (!Array.isArray(values) || !values.length) return requested;
  const allowed = values.filter(value => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b);
  return allowed[0];
}

function pickText(values: string[] | undefined, requested: string | undefined) {
  if (typeof requested === "string" && requested.trim()) return requested;
  if (!Array.isArray(values) || !values.length) return requested;
  return values[0];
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

async function fetchBytes(context: Context, input: { type: "url" | "base64" | "binary"; url?: string; data?: string | Uint8Array }, signal?: AbortSignal) {
  if (input.type !== "url") return mediaBytes(input);
  const response = await context.tool.fetch(input.url!, { signal: signal ?? context.signal, redirect: "follow" });
  if (!response.ok) fail(`参考素材下载失败（HTTP ${response.status}）`);
  return new Uint8Array(await response.arrayBuffer());
}

async function uploadReference(context: Context, input: { type: "url" | "base64" | "binary"; url?: string; data?: string | Uint8Array; mimeType?: string }, model: string): Promise<string> {
  const mimeType = input.mimeType || (input.type === "url" ? "application/octet-stream" : "image/png");
  const bytes = await fetchBytes(context, input);
  if (!bytes.byteLength) fail("参考素材内容为空，无法上传");
  const boundary = `----aicci${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="reference.${extension(mimeType)}"\r\nContent-Type: ${mimeType}\r\n\r\n`;
  const tail = `\r\n--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nvision\r\n--${boundary}--\r\n`;
  const response = await context.tool.fetch(`${baseUrl}/v1/files`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey(context)}`, Accept: "application/json", "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: new Blob([head, new Uint8Array(bytes), tail]),
    signal: context.signal,
  });
  if (!response.ok) fail(`参考素材上传失败（HTTP ${response.status}）：${await errorMessage(response)}`);
  const data = await response.json().catch(() => undefined);
  const record = object(data);
  const id = record?.id ?? object(record?.data)?.id ?? record?.file_id ?? record?.upload_id;
  if (typeof id !== "string" || !id.trim()) fail("参考素材上传未返回文件标识");
  return id.trim();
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

type ResultAsset =
  | { type: "url"; url: string; mediaType: "image" | "video" | "audio"; mimeType?: string }
  | { type: "base64"; data: string; mimeType: string; mediaType: "image" | "video" | "audio" }
  | { type: "binary"; data: Uint8Array; mimeType: string; mediaType: "image" | "video" | "audio" };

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
  if (value.startsWith("/")) return baseUrl + value;
  return undefined;
}

function dataList(payload: unknown): unknown[] {
  const record = object(payload);
  if (!record) return [];
  for (const key of ["data", "images", "output", "outputs", "results", "result"]) {
    const value = record[key];
    if (Array.isArray(value)) return value;
    if (object(value)) return [value];
  }
  return [];
}

function assetOf(value: unknown, mediaType: "image" | "video" | "audio", depth = 0): ResultAsset | undefined {
  if (depth > 3) return undefined;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return undefined;
    const data = /^data:([^;,]+);base64,([\s\S]+)$/.exec(text);
    if (data && data[1]) return { type: "base64", data: text, mimeType: data[1], mediaType };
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
  for (const key of ["b64_json", "base64", "b64", "image_base64", "data"]) {
    const candidate = record[key];
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    // ACT: data 字段偶尔直接放地址，先按 URL 识别，避免把它当 base64 解码成无效字节。
    const asAsset = assetOf(candidate, mediaType, depth + 1);
    if (asAsset) return asAsset;
    const data = /^data:([^;,]+);base64,/.exec(candidate);
    return { type: "base64", data: data ? candidate : `data:${mediaType}/png;base64,${candidate}`, mimeType: data?.[1] ?? `${mediaType}/png`, mediaType };
  }
  return undefined;
}

function resultAssets(payload: unknown, catalog: CatalogModel | undefined, mediaType: "image" | "video" | "audio", overridePath?: string) {
  const response = catalog?.response;
  const assets: ResultAsset[] = [];
  const seen = new Set<string>();
  const push = (value: unknown) => {
    const asset = assetOf(value, mediaType);
    if (!asset) return;
    const key = asset.type === "url" ? asset.url : `b64:${asset.data.length}:${asset.data.slice(0, 64)}`;
    if (seen.has(key)) return;
    seen.add(key);
    assets.push(asset);
  };
  const paths = [overridePath, response?.result_path].filter((path): path is string => !!path);
  for (const path of paths) {
    for (const value of collectPath(payload, path)) push(value);
    // ACT: 目录可能只写字段名（如 url / b64_json）而省略数组层级，逐条再解析一次。
    for (const item of dataList(payload)) for (const value of collectPath(item, path)) push(value);
  }
  for (const path of [response?.b64_path].filter((item): item is string => !!item)) {
    for (const value of collectPath(payload, path)) push(value);
    for (const item of dataList(payload)) for (const value of collectPath(item, path)) push(value);
  }
  // 兜底：目录未提供契约时按常见字段扫描，保持对旧版接口的兼容。
  push(payload);
  for (const item of dataList(payload)) push(item);
  return assets;
}

// ACT: 同源结果地址通常要求 Bearer；宿主下载器不带密钥，会以 401/403 收场并表现为「没有结果」。
// 这里对同源地址先行取回二进制；非 401/403 或取回失败时保留原 URL 交给宿主。
async function materializeAssets(context: Context, assets: ResultAsset[]) {
  const host = new URL(baseUrl).host;
  const output: ResultAsset[] = [];
  for (const asset of assets) {
    if (asset.type !== "url") { output.push(asset); continue; }
    let sameHost = false;
    try { sameHost = new URL(asset.url).host === host; } catch { /* 非法地址交给宿主报错 */ }
    if (!sameHost) { output.push(asset); continue; }
    let response: Response | undefined;
    try {
      response = await context.tool.fetch(asset.url, { headers: authHeaders(context), signal: context.signal, redirect: "follow" });
    } catch { /* 网络异常时保留 URL，由宿主统一报错 */ }
    if (!response?.ok) { output.push(asset); continue; }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength) { output.push(asset); continue; }
    output.push({ type: "binary", data: bytes, mimeType: response.headers.get("content-type") || `${asset.mediaType}/png`, mediaType: asset.mediaType });
  }
  return output;
}

async function pollVideo(context: Context, task: VideoTaskData) {
  let delayMs = 4000;
  while (true) {
    if (Date.now() > task.deadline) fail("视频生成超时，请稍后在平台查看任务结果");
    await delay(context, delayMs);
    delayMs = Math.min(Math.round(delayMs * 1.5), 20000);
    const info = object(await requestJson(context, "GET", task.pollPath, undefined, context.signal));
    const status = String(getPath(info, task.statusPath) ?? "").toLowerCase();
    if (task.success.includes(status)) {
      const response = await context.tool.fetch(baseUrl + task.contentPath, { headers: authHeaders(context), signal: context.signal, redirect: "follow" });
      if (!response.ok) fail(`视频下载失败（HTTP ${response.status}）：${await errorMessage(response)}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.byteLength) fail("视频下载失败：服务器返回空文件");
      return [{ type: "binary" as const, data: bytes, mimeType: response.headers.get("content-type") || "video/mp4", mediaType: "video" as const }];
    }
    if (task.failure.includes(status)) {
      const reason = getPath(info, task.errorPath);
      fail(`视频生成失败：${typeof reason === "string" && reason.trim() ? reason.trim() : status}`);
    }
  }
}

function buildVideoBody(context: Context, request: Record<string, unknown>, catalog: CatalogModel | undefined) {
  const fields = catalog?.request?.fields ?? [];
  const sample = object(catalog?.request?.sample);
  const body: Record<string, unknown> = sample ? JSON.parse(JSON.stringify(sample)) : {};
  body.model = request.model;
  body.prompt = request.prompt;
  const capabilities = catalog?.capabilities;
  const durationName = fieldName(fields, "seconds", "duration");
  const duration = pickNumber(capabilities?.durations, typeof request.duration === "number" ? request.duration : undefined);
  if (durationName && duration !== undefined) body[durationName] = duration;
  const ratioName = fieldName(fields, "ratio", "aspect_ratio");
  const ratio = pickText(capabilities?.aspect_ratios, typeof request.ratio === "string" ? request.ratio : undefined);
  if (ratioName && ratio) body[ratioName] = ratio;
  const resolutionName = fieldName(fields, "resolution", "size");
  const resolution = pickText(capabilities?.resolutions, typeof request.resolution === "string" ? request.resolution : undefined);
  if (resolutionName && resolution) body[resolutionName] = resolution;
  if (fieldName(fields, "generate_audio") && typeof request.generateAudio === "boolean") body.generate_audio = request.generateAudio;
  if (fieldName(fields, "watermark") && typeof request.watermark === "boolean") body.watermark = request.watermark;
  return { body, fields };
}

async function attachVideoReferences(context: Context, body: Record<string, unknown>, fields: Field[], request: Record<string, unknown>, model: string) {
  const images = Array.isArray(request.images) ? request.images as { type: "url" | "base64" | "binary" }[] : [];
  const videos = Array.isArray(request.videos) ? request.videos as { type: "url" | "base64" | "binary" }[] : [];
  const audios = Array.isArray(request.audios) ? request.audios as { type: "url" | "base64" | "binary" }[] : [];
  const first = request.firstFrame as { type: "url" | "base64" | "binary" } | undefined;
  const last = request.lastFrame as { type: "url" | "base64" | "binary" } | undefined;
  const ordered: { type: "image" | "video" | "audio"; input: { type: "url" | "base64" | "binary"; url?: string; data?: string | Uint8Array; mimeType?: string } }[] = [];
  if (first) ordered.push({ type: "image", input: { ...first, mimeType: first.mimeType || "image/png" } });
  if (last) ordered.push({ type: "image", input: { ...last, mimeType: last.mimeType || "image/png" } });
  for (const image of images) ordered.push({ type: "image", input: image });
  for (const video of videos) ordered.push({ type: "video", input: video });
  for (const audio of audios) ordered.push({ type: "audio", input: audio });
  if (!ordered.length) return;
  const imagesField = fieldName(fields, "images", "image");
  const referencesField = fieldName(fields, "references");
  if (referencesField) {
    const references: { upload_id: string; index: number }[] = [];
    for (let index = 0; index < ordered.length; index++) {
      references.push({ upload_id: await uploadReference(context, ordered[index]!.input, model), index });
    }
    body[referencesField] = references;
    return;
  }
  if (imagesField) {
    const imagesOnly = ordered.filter(item => item.type === "image").map(item => mediaUrl(item.input));
    if (imagesOnly.length) body[imagesField] = imagesOnly;
    const videosField = fieldName(fields, "videos", "video");
    const audiosField = fieldName(fields, "audios", "audio");
    const videoList = ordered.filter(item => item.type === "video").map(item => mediaUrl(item.input));
    const audioList = ordered.filter(item => item.type === "audio").map(item => mediaUrl(item.input));
    if (videosField && videoList.length) body[videosField] = videoList;
    if (audiosField && audioList.length) body[audiosField] = audioList;
    return;
  }
  // 模型未声明参考素材字段时只提交文本生成，避免字段白名单拒绝整个请求。
}

async function generateVideo(this: Context, request: Record<string, unknown>) {
  const model = String(request.model ?? "");
  const catalog = await loadCatalog(this, model);
  const { body, fields } = buildVideoBody(this, request, catalog);
  await attachVideoReferences(this, body, fields, request, model);
  const submitPath = catalog?.endpoints?.submit?.path || "/v1/videos";
  const submit = object(await requestJson(this, "POST", submitPath, body, this.signal));
  const id = getPath(submit, catalog?.response?.submit?.id_path || "id") ?? submit?.task_id ?? submit?.id ?? object(submit?.data)?.id;
  if (typeof id !== "string" || !id.trim()) fail("视频提交未返回任务 ID");
  const task: VideoTaskData = {
    kind: "aicciVideo",
    taskId: id.trim(),
    model,
    pollPath: (catalog?.endpoints?.poll?.path || "/v1/videos/{id}").replace("{id}", encodeURIComponent(id.trim())),
    contentPath: (catalog?.endpoints?.content?.path || catalog?.response?.content?.path || "/v1/videos/{id}/content").replace("{id}", encodeURIComponent(id.trim())),
    statusPath: catalog?.response?.poll?.status_path || "status",
    success: (catalog?.response?.poll?.success || ["completed", "succeeded", "success"]).map(value => value.toLowerCase()),
    failure: (catalog?.response?.poll?.failure || ["failed", "failure", "error"]).map(value => value.toLowerCase()),
    resultPath: catalog?.response?.poll?.result_path || "url",
    errorPath: catalog?.response?.poll?.error_path || "error.message",
    deadline: Date.now() + 20 * 60 * 1000,
  };
  await this.saveTaskData?.({ ...task });
  return pollVideo(this, task);
}

// ACT: 少数图片模型在目录里标记为异步接单；没有同步结果时按 poll 契约取回，避免误报「没有结果」。
async function pollImage(context: Context, catalog: CatalogModel | undefined, taskId: string) {
  const pollPath = catalog?.endpoints?.poll?.path;
  if (!pollPath) return [] as ResultAsset[];
  const path = pollPath.replace("{id}", encodeURIComponent(taskId));
  const poll = catalog?.response?.poll;
  const statusPath = poll?.status_path || "status";
  const success = (poll?.success || ["completed", "succeeded", "success"]).map(value => value.toLowerCase());
  const failure = (poll?.failure || ["failed", "failure", "error"]).map(value => value.toLowerCase());
  const deadline = Date.now() + 10 * 60 * 1000;
  let delayMs = 3000;
  while (true) {
    if (Date.now() > deadline) fail("图片生成超时，请稍后在平台查看任务结果");
    await delay(context, delayMs);
    delayMs = Math.min(Math.round(delayMs * 1.5), 15000);
    const info = object(await requestJson(context, "GET", path, undefined, context.signal));
    const status = String(getPath(info, statusPath) ?? "").toLowerCase();
    if (success.includes(status)) return resultAssets(info, catalog, "image", poll?.result_path);
    if (failure.includes(status)) {
      const reason = getPath(info, poll?.error_path || "error.message");
      fail(`图片生成失败：${typeof reason === "string" && reason.trim() ? reason.trim() : status}`);
    }
  }
}

async function generateImage(this: Context, request: Record<string, unknown>) {
  const model = String(request.model ?? "");
  const catalog = await loadCatalog(this, model);
  const fields = catalog?.request?.fields ?? [];
  const sample = object(catalog?.request?.sample);
  const body: Record<string, unknown> = sample ? JSON.parse(JSON.stringify(sample)) : {};
  body.model = model;
  body.prompt = request.prompt;
  const capabilities = catalog?.capabilities;
  const requestedSize = typeof request.size === "string" ? request.size : undefined;
  const requestedRatio = typeof request.ratio === "string" ? request.ratio : undefined;
  // ACT: 按目录能力校正枚举。上游把 2K 改名成 2048x2048 时，直传旧值会得到 400 而不是图片。
  const size = pickText(capabilities?.resolutions, requestedSize);
  const ratio = pickText(capabilities?.aspect_ratios, requestedRatio);
  const sizeName = fieldName(fields, "size", "image_size");
  const resolutionName = fieldName(fields, "resolution");
  const ratioName = fieldName(fields, "aspect_ratio", "ratio");
  // size 与 resolution 在不同模型上互为别名，只为实际声明的字段赋值，避免同一值写两遍。
  if (sizeName && size) body[sizeName] = size;
  if (resolutionName && size && resolutionName !== sizeName) body[resolutionName] = size;
  if (ratioName && ratio) body[ratioName] = ratio;
  const countField = fields.find(field => field.name === "n");
  if (countField && typeof request.n === "number") {
    const limit = Number(countField.max_items);
    body[countField.name] = Number.isFinite(limit) && limit > 0 ? Math.min(request.n, limit) : request.n;
  }
  const responseFormat = fieldName(fields, "response_format");
  const formatField = fields.find(field => field.name === responseFormat);
  // sample 已声明时保持上游默认；仅在枚举允许 url 时显式要求地址。
  if (responseFormat && body[responseFormat] === undefined
    && (!Array.isArray(formatField?.enum) || formatField.enum.includes("url"))) body[responseFormat] = "url";
  const images = Array.isArray(request.images) ? request.images as { type: "url" | "base64" | "binary"; url?: string; data?: string | Uint8Array; mimeType?: string }[] : [];
  const maxImages = Number(capabilities?.max_images);
  const selected = Number.isFinite(maxImages) && maxImages > 0 ? images.slice(0, maxImages) : images;
  const imagesField = fieldName(fields, "images", "image");
  if (imagesField && selected.length) body[imagesField] = imagesField === "image" ? mediaUrl(selected[0]!) : selected.map(mediaUrl);
  const mask = request.mask as { type: "url" | "base64" | "binary"; url?: string; data?: string | Uint8Array; mimeType?: string } | undefined;
  const maskField = fieldName(fields, "mask", "mask_image");
  if (maskField && mask) body[maskField] = mediaUrl(mask);
  const submitPath = catalog?.endpoints?.submit?.path || "/v1/images/generations";
  const payload = await requestJson(this, "POST", submitPath, body, this.signal);
  let assets = resultAssets(payload, catalog, "image");
  if (!assets.length && catalog?.endpoints?.poll?.path && catalog?.response?.mode !== "sync") {
    const id = getPath(payload, catalog?.response?.submit?.id_path || "id")
      ?? object(payload)?.task_id ?? object(payload)?.id ?? object(object(payload)?.data)?.id;
    if (typeof id === "string" && id.trim()) assets = await pollImage(this, catalog, id.trim());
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
  const mapped = sunoVersions[raw];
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

function submittedTaskIds(payload: unknown) {
  const record = object(payload);
  const data = record?.data ?? payload;
  const ids: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string" && value.trim()) { ids.push(value.trim()); return; }
    const item = object(value);
    const id = item?.task_id ?? item?.id;
    if (typeof id === "string" && id.trim()) ids.push(id.trim());
  };
  if (Array.isArray(data)) data.forEach(push);
  else push(data);
  return [...new Set(ids)];
}

async function fetchSunoTask(context: Context, id: string) {
  const info = object(await requestJson(context, "GET", `/suno/fetch/${encodeURIComponent(id)}`, undefined, context.signal));
  const data = object(info?.data);
  const raw = data?.data ?? data?.items;
  const tracks = Array.isArray(raw) ? raw as unknown[] : object(raw) ? [raw] : [];
  const status = String(data?.status ?? info?.status ?? "").toUpperCase();
  const reason = data?.fail_reason ?? data?.failReason ?? info?.message;
  return { tracks, status, reason };
}

async function pollSuno(this: Context, task: SunoMusicTask) {
  const ids = [...new Set([task.taskId, ...(task.taskIds ?? [])].filter(Boolean))];
  if (!ids.length) fail("音乐任务缺少任务 ID");
  let delayMs = 5000;
  while (true) {
    if (Date.now() > task.deadline) fail("音乐生成超时，请稍后在平台查看任务结果");
    await delay(this, delayMs);
    delayMs = Math.min(Math.round(delayMs * 1.5), 20000);
    const assets: ResultAsset[] = [];
    const lyrics: string[] = [];
    const seen = new Set<string>();
    let allSuccess = true;
    for (const id of ids) {
      const { tracks, status, reason } = await fetchSunoTask(this, id);
      if (["FAILURE", "FAILED", "ERROR"].includes(status)) {
        fail(`音乐生成失败：${typeof reason === "string" && reason.trim() ? reason.trim() : status}`);
      }
      if (status !== "SUCCESS" && !tracks.length) allSuccess = false;
      for (const track of tracks) {
        const record = object(track);
        const text = record?.text ?? record?.lyric;
        if (typeof text === "string" && text.trim()) lyrics.push(text.trim());
        for (const asset of resultAssets(track, undefined, "audio")) {
          const key = asset.type === "url" ? asset.url : asset.data.slice(0, 128);
          if (seen.has(key)) continue;
          seen.add(key);
          assets.push(asset);
        }
      }
    }
    if (task.action === "LYRICS" && lyrics.length && allSuccess) {
      return lyrics.map(value => ({ type: "text" as const, text: value, mediaType: "audio" as const }));
    }
    if (assets.length && allSuccess) return assets;
    // 状态已完成却没有音频：继续等只会空转到超时，直接给出明确原因。
    if (allSuccess) fail("音乐生成完成，但没有返回音频");
  }
}

async function generateAudio(this: Context, request: Record<string, unknown>) {
  const model = String(request.model ?? "");
  const text = typeof request.text === "string" && request.text.trim() ? request.text : typeof request.prompt === "string" ? request.prompt : "";
  if (model.toLowerCase().startsWith("suno")) {
    const other = object(request.other) ?? {};
    const action = other.action === "EXTEND" || other.action === "LYRICS" ? other.action : "MUSIC";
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
    const submit = await requestJson(this, "POST", submitPath, body, this.signal);
    const ids = submittedTaskIds(submit);
    if (!ids.length) fail("音乐生成未返回任务 ID");
    const task: SunoMusicTask = { kind: "aicciSuno", taskId: ids[0]!, taskIds: ids, action, deadline: Date.now() + 15 * 60 * 1000 };
    await this.saveTaskData?.({ ...task });
    return pollSuno.call(this, task);
  }
  if (!text.trim()) fail("语音合成需要提供文本内容");
  const body: Record<string, unknown> = { model, input: text };
  if (typeof request.voice === "string" && request.voice.trim()) body.voice = request.voice;
  if (typeof request.format === "string" && request.format.trim()) body.response_format = request.format;
  if (typeof request.speed === "number") body.speed = request.speed;
  const response = await this.tool.fetch(`${baseUrl}/v1/audio/speech`, {
    method: "POST",
    headers: authHeaders(this, true),
    body: JSON.stringify(body),
    signal: this.signal,
    redirect: "error",
  });
  if (!response.ok) fail(`语音合成失败（HTTP ${response.status}）：${await errorMessage(response)}`);
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const payload = await response.json().catch(() => undefined);
    const assets = resultAssets(payload, undefined, "audio");
    if (assets.length) return assets;
    fail("语音合成返回了 JSON 但没有音频地址");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength) fail("语音合成返回了空音频");
  return [{ type: "binary" as const, data: bytes, mimeType: contentType || "audio/mpeg", mediaType: "audio" as const }];
}

async function resumeTask(this: Context, data: Record<string, unknown>) {
  const task = data as unknown as VideoTaskData | SunoMusicTask;
  if (typeof task?.taskId !== "string") fail("无法恢复该媒体任务");
  if (task.kind === "aicciSuno") return pollSuno.call(this, task as SunoMusicTask);
  if (task.kind === "aicciVideo") {
    const video = task as VideoTaskData;
    return pollVideo(this, { ...video, success: video.success || ["completed"], failure: video.failure || ["failed"], statusPath: video.statusPath || "status", errorPath: video.errorPath || "error.message" });
  }
  fail("无法恢复该媒体任务");
}

export default {
  id: "aicci",
  label: "AICCI",
  icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PGRlZnM+PGxpbmVhckdyYWRpZW50IGlkPSJnIiB4MT0iMCIgeTE9IjAiIHgyPSIxIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjNmQ1ZWZjIi8+PHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjMDBjOGZmIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTQiIGZpbGw9InVybCgjZykiLz48cGF0aCBkPSJNMTggNDQgMzIgMThsMTQgMjZoLTcuNGwtNi42LTEyLjZMMjUuNCA0NFoiIGZpbGw9IiNmZmYiLz48L3N2Zz4=",
  version,
  apiUrl: "https://api.lolol1010.icu/v1",
  readme: "## AICCI\nOpenAI 兼容的多模态 API 网关，支持文字、图像、视频与语音模型。\n\n- Base URL：`https://api.lolol1010.icu/v1`\n- 鉴权：`Authorization: Bearer sk-…`\n- 图像：`POST /v1/images/generations`（同步）\n- 视频：`POST /v1/videos` → 轮询 → `/content` 下载\n- 语音：`POST /v1/audio/speech`\n- 音乐：`POST /suno/submit/MUSIC` → `GET /suno/fetch/{id}`\n\n模型能力以账号可用的模型目录为准，适配器会自动读取 `/v1/model-catalog/{model}` 校正参数。",
  rules,
  models:     models:     [
  {
    "id": "ac-image-2",
    "label": "ac-image-2",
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
    "id": "ac-image-2-5-flare",
    "label": "ac-image-2-5-flare",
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
    "id": "ac-image-2-5-sunburst",
    "label": "ac-image-2-5-sunburst",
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
    "id": "ac-seedream-5-0-pro",
    "label": "ac-seedream-5-0-pro",
    "type": "image",
    "imageSizes": [
      "1K",
      "2K"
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
    "id": "image-2",
    "label": "image-2",
    "type": "image",
    "imageSizes": [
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
    "id": "kr-image-2-5-flare",
    "label": "kr-image-2-5-flare",
    "type": "image",
    "imageSizes": [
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
    "id": "kr-image-2-5-sunburst",
    "label": "kr-image-2-5-sunburst",
    "type": "image",
    "imageSizes": [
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
    "id": "kr-image-2-6-flare",
    "label": "kr-image-2-6-flare",
    "type": "image",
    "imageSizes": [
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
    "id": "kr-image-2-6-sunburst",
    "label": "kr-image-2-6-sunburst",
    "type": "image",
    "imageSizes": [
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
      "2K"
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
    "id": "ms-minimax-h3-image",
    "label": "ms-minimax-h3-image",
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
    "id": "mw-midjourney-8-2",
    "label": "mw-midjourney-8-2",
    "type": "image",
    "imageSizes": [
      "1K"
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
    "id": "nw-image-2",
    "label": "nw-image-2",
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
      "2K"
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
    "id": "sl-midjourney",
    "label": "sl-midjourney",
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
    "id": "sl-midjourney-niji",
    "label": "sl-midjourney-niji",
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
    "id": "tinysnow-banana-3-1",
    "label": "tinysnow-banana-3-1",
    "type": "image",
    "imageSizes": [
      "512",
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
    "id": "tinysnow-image-2-6",
    "label": "tinysnow-image-2-6",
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
    "id": "tinysnow-nano-banana-3",
    "label": "tinysnow-nano-banana-3",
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
    "id": "ty-nano-banana-3",
    "label": "ty-nano-banana-3",
    "type": "image",
    "imageSizes": [
      "1K",
      "2K",
      "4K",
      "8K"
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
      "2K"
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
    "id": "ty-seedream-5-pro",
    "label": "ty-seedream-5-pro",
    "type": "image",
    "imageSizes": [
      "1K",
      "2K"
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
    "id": "59-happywan-m5",
    "label": "59-happywan-m5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          2,
          3,
          4,
          5,
          6,
          7,
          8,
          9,
          10,
          11,
          12,
          13,
          14,
          15
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:50",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "SD2.5QC",
    "label": "SD2.5QC",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text"
    ]
  },
  {
    "id": "Y-HappyWan-按次",
    "label": "Y-HappyWan-按次",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "Y-sd2.5-满血",
    "label": "Y-sd2.5-满血",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "Y-sd2.6-flash",
    "label": "Y-sd2.6-flash",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "videoReference:5",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "Y-sd2.6-满血",
    "label": "Y-sd2.6-满血",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "aj-happywan-preview",
    "label": "aj-happywan-preview",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          2,
          5,
          8,
          11,
          14,
          17,
          20,
          23,
          26,
          29,
          32,
          35,
          38,
          41,
          44,
          45
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:50",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "alg-qn-2-6-flash",
    "label": "alg-qn-2-6-flash",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:10",
        "videoReference:5",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "am-happywan-hh",
    "label": "am-happywan-hh",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p",
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:50",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "ap-kling-4-5-preview",
    "label": "ap-kling-4-5-preview",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p",
          "1080p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired"
    ]
  },
  {
    "id": "ap-minimax-h3",
    "label": "ap-minimax-h3",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "16:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:9",
        "videoReference:3",
        "audioReference:3"
      ]
    ]
  },
  {
    "id": "ap-qn-2-5-flash-bj",
    "label": "ap-qn-2-5-flash-bj",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "videoReference:5",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "ap-qn-2-6-flash",
    "label": "ap-qn-2-6-flash",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:10",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "c1-qn-2-5-flash",
    "label": "c1-qn-2-5-flash",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          10,
          15,
          20,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:9",
        "audioReference:3"
      ]
    ]
  },
  {
    "id": "gt-happywan",
    "label": "gt-happywan",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:50",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "gt-happywan-prime",
    "label": "gt-happywan-prime",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:50",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "gt-kling-4-5-preview",
    "label": "gt-kling-4-5-preview",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p",
          "1080p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired"
    ]
  },
  {
    "id": "gt-qn-2-5-flash-sdj",
    "label": "gt-qn-2-5-flash-sdj",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "480p",
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:10",
        "videoReference:5",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "gt-qn-2-5-full-sdj",
    "label": "gt-qn-2-5-full-sdj",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p",
          "4k"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired"
    ]
  },
  {
    "id": "gt-qn-2-6-flash-sdj",
    "label": "gt-qn-2-6-flash-sdj",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p",
          "1080p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:10",
        "videoReference:5",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "gt-qn-2-6-full-sdj",
    "label": "gt-qn-2-6-full-sdj",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p",
          "1080p",
          "4k"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:30",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "gt-seed-audio-1-5",
    "label": "gt-seed-audio-1-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          5,
          6,
          8,
          10
        ],
        "resolution": [
          "480p",
          "720p",
          "768p",
          "1080p",
          "1080p-native",
          "1440p",
          "2k",
          "4k"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "videoReference:1",
        "audioReference:6"
      ]
    ]
  },
  {
    "id": "haya-qn-2-5-m",
    "label": "haya-qn-2-5-m",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "hc-qn-2-5-ip",
    "label": "hc-qn-2-5-ip",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "hc-qn-2-5-s",
    "label": "hc-qn-2-5-s",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "16:9",
          "9:16"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "jl-kling-4-5-preview",
    "label": "jl-kling-4-5-preview",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          3,
          6,
          9,
          12,
          15,
          18,
          21,
          24,
          27,
          30,
          33,
          36,
          39,
          42,
          45
        ],
        "resolution": [
          "480p",
          "1080p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired"
    ]
  },
  {
    "id": "jw-qn-2-5-full",
    "label": "jw-qn-2-5-full",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p",
          "1080p",
          "2k",
          "4k"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "ld-happywan",
    "label": "ld-happywan",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          2,
          5,
          8,
          11,
          14,
          17,
          20,
          23,
          26,
          29,
          32,
          35,
          38,
          40
        ],
        "resolution": [
          "480p",
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:50"
      ]
    ]
  },
  {
    "id": "ld-qn-2-5",
    "label": "ld-qn-2-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:10",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "ll-qn-2-5",
    "label": "ll-qn-2-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:30",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "ll-qn-2-5-flash",
    "label": "ll-qn-2-5-flash",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "480p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:10",
        "videoReference:5",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "mf-happywan",
    "label": "mf-happywan",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:50",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "mf-qn-2-5-gz",
    "label": "mf-qn-2-5-gz",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "mf-seed-audio-1-5",
    "label": "mf-seed-audio-1-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          2,
          11,
          20,
          29,
          38,
          47,
          56,
          65,
          74,
          83,
          92,
          101,
          110,
          119,
          120
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "videoReference:1",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "mf-video-upscale",
    "label": "mf-video-upscale",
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
    "id": "mg-qn-2-5",
    "label": "mg-qn-2-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30"
      ]
    ]
  },
  {
    "id": "mj-qn-2-5-bd-720p",
    "label": "mj-qn-2-5-bd-720p",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "mm-qn-2-5-full",
    "label": "mm-qn-2-5-full",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "mvd-kling-4-5",
    "label": "mvd-kling-4-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          3,
          6,
          9,
          12,
          15,
          18,
          21,
          24,
          27,
          30,
          33,
          36,
          39,
          42,
          45
        ],
        "resolution": [
          "480p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired"
    ]
  },
  {
    "id": "mw-happywan-deal",
    "label": "mw-happywan-deal",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:50",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "mw-kling-4-5",
    "label": "mw-kling-4-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p"
        ]
      }
    ],
    "mode": [
      "text",
      "singleImage"
    ]
  },
  {
    "id": "mw-qn-2-6",
    "label": "mw-qn-2-6",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "mw-qn-2-6-flash",
    "label": "mw-qn-2-6-flash",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:10",
        "videoReference:5",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "mw-qn-2-6-flash-t",
    "label": "mw-qn-2-6-flash-t",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:10",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "mw-qn-2-6-t",
    "label": "mw-qn-2-6-t",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "mw-seed-audio-1-5",
    "label": "mw-seed-audio-1-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          5,
          6,
          8,
          10
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "videoReference:1",
        "audioReference:6"
      ]
    ]
  },
  {
    "id": "qora-happywan",
    "label": "qora-happywan",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          8,
          11,
          14,
          17,
          20,
          23,
          26,
          29,
          32,
          35,
          38,
          41,
          44,
          45
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p",
          "1080p-native"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired"
    ]
  },
  {
    "id": "s5-happywan",
    "label": "s5-happywan",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:50",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "s5-qn-2-5",
    "label": "s5-qn-2-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p",
          "4k"
        ]
      }
    ],
    "mode": [
      "text",
      "singleImage",
      [
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "s5-qn-2-5-flash",
    "label": "s5-qn-2-5-flash",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "480p",
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "singleImage",
      [
        "imageReference:10",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "s5-qn-2-5-request",
    "label": "s5-qn-2-5-request",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p",
          "4k"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "s5-qn-2-6",
    "label": "s5-qn-2-6",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p",
          "1080p",
          "4k"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "seedance2.0-fast-per-v",
    "label": "seedance2.0-fast-per-v",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          5,
          6,
          7,
          8,
          9,
          10,
          11,
          12,
          13,
          14,
          15
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text"
    ]
  },
  {
    "id": "seedance2.5-1080p-per-v",
    "label": "seedance2.5-1080p-per-v",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "1080p"
        ]
      }
    ],
    "mode": [
      "text"
    ]
  },
  {
    "id": "seedance2.5-MAX",
    "label": "seedance2.5-MAX",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text"
    ]
  },
  {
    "id": "seedance2.5-flash-per-v",
    "label": "seedance2.5-flash-per-v",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text"
    ]
  },
  {
    "id": "sh-kling-4-5",
    "label": "sh-kling-4-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired"
    ]
  },
  {
    "id": "sh-qn-2-5",
    "label": "sh-qn-2-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "sh-qn-2-6",
    "label": "sh-qn-2-6",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "sh-qn-2-6-flash",
    "label": "sh-qn-2-6-flash",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "tk-qn-2-5-flash-official",
    "label": "tk-qn-2-5-flash-official",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          5,
          6,
          8,
          10
        ],
        "resolution": [
          "480p",
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired"
    ]
  },
  {
    "id": "tk-qn-2-5-full-official",
    "label": "tk-qn-2-5-full-official",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          5,
          6,
          8,
          10
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p",
          "4k"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired"
    ]
  },
  {
    "id": "tt-suno-music",
    "label": "tt-suno-music",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          5,
          6,
          8,
          10
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text"
    ]
  },
  {
    "id": "ty-happywan",
    "label": "ty-happywan",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          2,
          5,
          8,
          11,
          14,
          17,
          20,
          23,
          26,
          29,
          32,
          35,
          38,
          41,
          44,
          45
        ],
        "resolution": [
          "480p",
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      "startEndRequired",
      [
        "imageReference:50",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "ty-qn-2-5-1050-flxd",
    "label": "ty-qn-2-5-1050-flxd",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "480p",
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:10",
        "audioReference:5"
      ]
    ]
  },
  {
    "id": "vg-qn-2-5-request",
    "label": "vg-qn-2-5-request",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text"
    ]
  },
  {
    "id": "vp-happywan-4-5-prime",
    "label": "vp-happywan-4-5-prime",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          7,
          10,
          13,
          16,
          19,
          22,
          25,
          28,
          31,
          34,
          37,
          40,
          43,
          45
        ],
        "resolution": [
          "480p",
          "720p",
          "1080p"
        ],
        "ratio": [
          "1:1",
          "4:3",
          "3:4",
          "16:9",
          "9:16",
          "21:9"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:50",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "vp-qn-2-5-301010-49",
    "label": "vp-qn-2-5-301010-49",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p"
        ],
        "ratio": [
          "1:1",
          "16:9",
          "9:16"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "vr-qn-2-5",
    "label": "vr-qn-2-5",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          4,
          6,
          8,
          10,
          12,
          14,
          16,
          18,
          20,
          22,
          24,
          26,
          28,
          30
        ],
        "resolution": [
          "720p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "imageReference:30",
        "videoReference:10",
        "audioReference:10"
      ]
    ]
  },
  {
    "id": "特惠sd2.5-op",
    "label": "特惠sd2.5-op",
    "type": "video",
    "durationResolutionMap": [
      {
        "duration": [
          5,
          7,
          9,
          11,
          13,
          15,
          17,
          19,
          21,
          23,
          25,
          27,
          29,
          30
        ],
        "resolution": [
          "720p",
          "1080p"
        ]
      }
    ],
    "mode": [
      "text",
      [
        "audioReference:10"
      ]
    ]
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
      "versions": [
        "suno-v6",
        "suno-v6-mini",
        "suno-v6-wild"
      ],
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
  resumeTask,
};
