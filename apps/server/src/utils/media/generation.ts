import { t, translateMessage } from "@/lib/i18n";
import { mkdir, readFile, realpath, stat, unlink } from "@toonflow/file";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { aicciVideoUpscaleModel, getMediaReferenceError, getQuoteTotal, getVideoRatios, getVideoResolutions, isPublicMediaUrl, mediaAspectRatioPattern, type Provider, type ProviderTaskData } from "@toonflow/providers";
import type { GeneratedMedia, MediaGenerationRequest, MediaModel, MediaReference } from "@toonflow/tools-scaffold/runtime";
import conf from "@/utils/conf";
import { applyAicciMediaConfig, getAicciBaseUrl, isAicciProvider } from "@/utils/credential";
import { ensureAicciCatalog, findAicciMediaModel, getAicciMediaContract, getAicciMediaModels } from "@/utils/ai/aicciCatalog";
import { projectAicciModel } from "@/utils/media/aicciModel";
import { getAicciPrice } from "@/utils/media/aicciPrice";
import { getAccountProvider } from "@/utils/ai/provider";
import { getMediaProvider, listMediaProviders, loadMediaProviderSource } from "@/utils/media/provider";
import { lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { beginGeneration, getProviderPrice } from "@/utils/media/billing";
import { detectMimeType, readPriceReference } from "@/utils/media/priceReference";
import { modelGateway } from "@/utils/multiTenant/gateway";
import { musicTrackSchema } from "@/utils/media/schemas";

const maxMediaSize = 100 * 1024 * 1024;

// 仅用于界面展示：模型 ID 保持原值，避免影响生成与计费。
const brandModelLabel = (label: string) =>
  label.replace(/seedance[\s-]?2\.5/gi, "造化 · GENESIS-2.5").replace(/seedance/gi, "造化 · GENESIS");
export type MediaGenerationCheckpoint = {
  providerData?: ProviderTaskData;
  assets?: Extract<MediaAsset, { type: "url" }>[];
  assetCount?: number;
  files?: (GeneratedMedia & { index: number; hash: string })[];
};

type MediaGenerationTask = {
  taskId: string;
  resume: boolean;
  checkpoint: MediaGenerationCheckpoint;
  modelRouteCipher?: string;
  save: (patch: Partial<MediaGenerationCheckpoint>) => Promise<void>;
};
const notSubmittedFailures = new WeakSet<object>();

export function isMediaNotSubmitted(cause: unknown) {
  return !!cause && typeof cause === "object" && notSubmittedFailures.has(cause);
}
const mediaExtensions: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
  "image/avif": "avif", "image/bmp": "bmp", "image/tiff": "tiff",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/ogg": "ogv",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg", "audio/webm": "webm",
  "text/plain": "txt",
  "audio/flac": "flac", "audio/aac": "aac", "audio/mp4": "m4a", "audio/opus": "opus", "audio/pcm": "pcm",
};

function invalid(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}

type ProviderModelEntry = Awaited<ReturnType<typeof getMediaProvider>>["models"][number];
type CatalogModelEntry = NonNullable<ReturnType<typeof projectAicciModel>>;
type EffectiveModel = ProviderModelEntry | CatalogModelEntry;

function effectiveModels(provider: { id: string; models: ProviderModelEntry[] }): EffectiveModel[] {
  if (!isAicciProvider(provider.id)) return provider.models;
  const catalog = getAicciMediaModels();
  if (!catalog) return provider.models;
  // ACT: 有上游快照后按当前密钥的可用模型列出；列表和请求使用同一原始模型 ID。
  return catalog.flatMap(model => projectAicciModel(model) ?? []);
}

function validateCatalogSelection(model: CatalogModelEntry, request: MediaGenerationRequest) {
  const references = getMediaReferenceError(model.referenceLimits, {
    image: (request.images?.length ?? 0) + Number(!!request.firstFrame) + Number(!!request.lastFrame),
    video: request.videos?.length ?? 0, audio: request.audios?.length ?? 0,
  });
  if (references) invalid(references);
  const check = <T extends string | number>(value: T | undefined, options: T[] | undefined, label: string) => {
    if (value !== undefined && options?.length && !options.includes(value)) {
      invalid(`当前模型此组合不支持${label} ${value}，可选：${options.join("、")}`);
    }
  };
  if (model.type === "image") {
    check(request.size, model.imageSizes, "尺寸");
    check(request.ratio, model.imageRatios, "比例");
  } else if (model.type === "video") {
    const map = model.durationResolutionMap;
    if (model.operation !== "upscale") check(request.duration, map?.flatMap(row => row.duration), "时长");
    const tier = typeof request.other?.tier === "string" ? request.other.tier : model.upscaleOptions?.defaultTier;
    const tierResolutions = tier && model.upscaleOptions?.resolutionByTier?.[tier];
    check(request.resolution, Array.isArray(tierResolutions) ? tierResolutions : getVideoResolutions(map, model.operation === "upscale" ? undefined : request.duration), "分辨率");
    check(request.ratio, getVideoRatios(map, request.duration, request.resolution, false), "比例");
  } else {
    check(request.language, model.audioOptions?.languages, "语种");
    check(request.sampleRate, model.audioOptions?.sampleRates, "采样率");
    check(request.format, model.audioOptions?.formats, "输出格式");
  }
}

function requireGenerationMode(task?: MediaGenerationTask) {
  if (modelGateway.enabled()) {
    if (!task?.modelRouteCipher) invalid("多租户媒体生成必须通过持久任务提交");
  } else if (task?.modelRouteCipher) {
    throw Object.assign(new Error("多租户模型路由尚未开启"), { status: 403 });
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function imageOptions(value: unknown, pattern: RegExp) {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === "string" && item.length <= 64 && item === item.trim() && pattern.test(item)))] : undefined;
}

export async function listMediaModels(selection?: { providerId: string; modelId: string }): Promise<MediaModel[]> {
  if (modelGateway.enabled()) return modelGateway.catalog(["image", "video", "audio"]);
  await ensureAicciCatalog();
  const providers = await listMediaProviders();
  providers.sort((left, right) => Number(right.id === "toonflow") - Number(left.id === "toonflow"));
  const result: MediaModel[] = [];
  for (const provider of providers) {
    if (selection && provider.id !== selection.providerId || provider.id === "toonflow" && !getAccountProvider()) continue;
    for (const item of effectiveModels(provider)) {
      if (selection && item.id !== selection.modelId) continue;
      const contract = selection && isAicciProvider(provider.id) ? await getAicciMediaContract(item.id) : undefined;
      const model = (contract && projectAicciModel({ ...contract, category: contract.category ?? item.type }) || item) as ProviderModelEntry & Partial<CatalogModelEntry>;
      if (model.type !== "image" && model.type !== "video" && model.type !== "audio") continue;
      result.push({
        providerId: provider.id, providerLabel: provider.label, modelId: model.id, label: brandModelLabel(model.label), type: model.type,
        supportsPrice: isAicciProvider(provider.id) || ("supportsPrice" in provider && provider.supportsPrice === true),
        rules: model.rules, operation: model.operation ?? (isAicciProvider(provider.id) && model.id === aicciVideoUpscaleModel ? "upscale" : undefined),
        catalogManaged: model.catalogManaged ?? (isAicciProvider(provider.id) && model.id === aicciVideoUpscaleModel), catalogDetails: model.catalogDetails, upscaleOptions: model.upscaleOptions,
        mode: model.mode, durationResolutionMap: model.durationResolutionMap, audio: model.audio,
        referenceLimits: model.referenceLimits, audioOptions: model.audioOptions,
        ...(model.type === "audio" ? { voices: model.voices } : {}),
        ...(model.type === "image" ? {
          imageSizes: imageOptions(model.imageSizes, /^[^\u0000-\u001f\u007f]+$/),
          imageRatios: imageOptions(model.imageRatios, mediaAspectRatioPattern),
        } : {}),
      } as MediaModel);
    }
  }
  return result;
}

export async function readReference(cwd: string, reference: Extract<MediaReference, { path: string }>, mediaType: string, signal?: AbortSignal): Promise<Extract<MediaInput, { type: "base64" }>> {
  signal?.throwIfAborted();
  const { path } = await resolveWorkspacePath(cwd, reference.path);
  const info = await stat(path);
  if (!info.isFile() || info.size > maxMediaSize) invalid("参考媒体须为不超过 100 MB 的文件");
  const bytes = await readFile(path, { signal });
  if (!bytes.length || bytes.length > maxMediaSize) invalid("参考媒体为空或超过 100 MB");
  const mimeType = detectMimeType(bytes, reference.mimeType);
  if (!mimeType.startsWith(`${mediaType}/`)) invalid(t`参考媒体类型须为 ${mediaType}`);
  return { type: "base64", data: bytes.toString("base64"), mimeType, name: reference.path };
}

async function downloadAsset(url: string, signal?: AbortSignal) {
  if (!/^https?:\/\//i.test(url)) invalid("生成结果必须使用 HTTP 或 HTTPS 地址");
  const timeout = AbortSignal.timeout(120_000);
  const downloadSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetch(url, { signal: downloadSignal });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error(t`下载生成结果失败（HTTP ${response.status}）`), {
      code: [401, 403, 404, 410].includes(response.status) ? "MEDIA_ASSET_URL_EXPIRED" : "MEDIA_ASSET_DOWNLOAD_FAILED",
    });
  }
  if (Number(response.headers.get("content-length")) > maxMediaSize) {
    await response.body?.cancel();
    invalid("生成文件不能超过 100 MB");
  }
  const reader = response.body?.getReader();
  if (!reader) invalid("生成结果为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      downloadSignal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxMediaSize) invalid("生成文件不能超过 100 MB");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return { bytes: Buffer.concat(chunks, size), mimeType: response.headers.get("content-type") ?? "" };
}

async function assetBytes(asset: MediaAsset, mediaType: "image" | "video" | "audio", lyricsOnly: boolean, signal?: AbortSignal) {
  if (!asset || asset.mediaType !== mediaType) invalid("供应商返回的媒体类型不正确");
  let bytes: Uint8Array;
  let mimeType = asset.mimeType ?? "";
  if (asset.type === "url") {
    const result = await downloadAsset(asset.url, signal);
    bytes = result.bytes;
    const responseMimeType = result.mimeType.split(";")[0].trim().toLowerCase();
    mimeType = responseMimeType && responseMimeType !== "application/octet-stream" ? result.mimeType : mimeType;
  } else if (asset.type === "base64") {
    const data = /^data:([^;,]+);base64,([\s\S]+)$/.exec(asset.data);
    const content = (data?.[2] ?? asset.data).replace(/\s/g, "");
    if (content.length > Math.ceil(maxMediaSize / 3) * 4 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(content) || content.length % 4 === 1) invalid("生成结果的 base64 内容无效或超过 100 MB");
    bytes = Buffer.from(content, "base64");
    mimeType = data?.[1] ?? mimeType;
  } else if (asset.type === "binary" && ArrayBuffer.isView(asset.data) && asset.data.BYTES_PER_ELEMENT === 1) {
    bytes = asset.data;
  } else { return invalid("供应商返回了无效的媒体结果"); }
  if (!bytes.byteLength || bytes.byteLength > maxMediaSize) invalid("生成文件为空或超过 100 MB");
  if (lyricsOnly && asset.type === "binary" && mimeType === "text/plain" && musicTrackSchema.safeParse(asset.music).data?.lyrics) {
    return { bytes, mimeType };
  }
  mimeType = detectMimeType(bytes, mimeType);
  if (!mimeType.startsWith(`${mediaType}/`) || !mediaExtensions[mimeType]) invalid("生成结果不是支持的图片、视频或音频格式");
  return { bytes, mimeType };
}

function resumableAssets(assets: MediaAsset[], mediaType: "image" | "video" | "audio") {
  for (const asset of assets) {
    if (!asset || asset.mediaType !== mediaType || !["url", "base64", "binary"].includes(asset.type)) invalid("供应商返回的媒体类型不正确");
    if (asset.type === "url" && (typeof asset.url !== "string" || !/^https?:\/\//i.test(asset.url))) invalid("生成结果必须使用 HTTP 或 HTTPS 地址");
  }
  return assets.every(asset => asset.type === "url") ? assets.map(asset => {
    const value = asset as Extract<MediaAsset, { type: "url" }>;
    const music = mediaType === "audio" ? musicTrackSchema.safeParse(value.music).data : undefined;
    return { type: "url" as const, mediaType, url: value.url, ...(typeof value.mimeType === "string" ? { mimeType: value.mimeType } : {}), ...(music ? { music } : {}) };
  }) : undefined;
}

function validateReferenceLinks(request: MediaGenerationRequest, mediaType: "image" | "video" | "audio", routed = modelGateway.enabled()) {
  const references = [...(request.images ?? []), ...(request.videos ?? []), ...(request.audios ?? []), request.firstFrame, request.lastFrame];
  for (const reference of references) {
    if (!reference || !("url" in reference)) continue;
    if (routed || mediaType !== "video" || !isAicciProvider(request.providerId)) invalid("参考素材直链适用于 AICCI 视频模型");
    if (!isPublicMediaUrl(reference.url)) invalid("参考素材需使用公网 HTTPS 直链");
  }
}

async function prepareRequest<T>(directory: string | undefined, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest,
  read: (cwd: string, reference: Extract<MediaReference, { path: string }>, type: string, signal?: AbortSignal) => Promise<T>,
  readLink: (reference: Extract<MediaReference, { url: string }>) => T, signal?: AbortSignal) {
  // ACT: 仅向已适配引用映射的内置供应商传递，其他第三方适配器仍接收原有公共参数。
  const referenceOrder = mediaType === "video" && ["toonflow", "apiMart", "metaso", "compshare", "aicci"].includes(request.providerId) ? request.referenceOrder : undefined;
  if (referenceOrder) {
    const media = { image: request.images, video: request.videos, audio: request.audios };
    for (const [index, reference] of referenceOrder.entries()) {
      const available = reference.type === "text" || ("index" in reference
        ? Number.isSafeInteger(reference.index) && reference.index >= 0 && !!media[reference.type]?.[reference.index]
        : !!request[reference.type]);
      if (!available) invalid(`参考 ${index + 1} 指向的素材不存在，请重新选择引用`);
    }
    for (const match of request.prompt.matchAll(/\{\{ref (\d+)\}\}/g)) {
      if (!referenceOrder[Number(match[1]) - 1]) invalid(`引用标记 ${match[0]} 没有对应素材，请重新选择引用`);
    }
  }
  const references = async (items: MediaReference[] | undefined, type: string) => {
    if (!items?.length) return items ? [] : undefined;
    // ACT: 单次请求顺序处理引用，避免数十个参考媒体同时启动探测进程。
    const result: T[] = [];
    for (const item of items) {
      if ("url" in item) {
        if (!item.mimeType.startsWith(`${type}/`)) invalid(t`参考媒体类型须为 ${type}`);
        result.push(readLink(item));
      } else {
        if (!directory) invalid("参考媒体需要工作目录");
        result.push(await read(directory, item, type, signal));
      }
    }
    return result;
  };
  const images = await references(request.images, "image");
  if (mediaType === "audio") return {
    type: "audio" as const, model: request.modelId, text: request.prompt, images, audios: await references(request.audios, "audio"), other: request.other,
    ...(request.videos?.length ? { videos: await references(request.videos, "video") } : {}),
    voice: request.voice, speed: request.speed, volume: request.volume, pitch: request.pitch, language: request.language, format: request.format, sampleRate: request.sampleRate,
  };
  if (mediaType === "image") return { type: "image" as const, model: request.modelId, prompt: request.prompt, images, ratio: request.ratio, size: request.size, other: request.other };
  return {
    type: "video" as const, model: request.modelId, prompt: request.prompt, images, other: request.other,
    ...(referenceOrder ? { referenceOrder } : {}),
    videos: await references(request.videos, "video"), audios: await references(request.audios, "audio"),
    firstFrame: (await references(request.firstFrame ? [request.firstFrame] : undefined, "image"))?.[0],
    lastFrame: (await references(request.lastFrame ? [request.lastFrame] : undefined, "image"))?.[0],
    ratio: request.ratio, resolution: request.resolution, duration: request.duration, generateAudio: request.generateAudio, mode: request.mode,
  };
}

async function configuredProvider(request: MediaGenerationRequest, mediaType: "image" | "video" | "audio", signal?: AbortSignal, directory?: string,
  saveTaskData?: (data: ProviderTaskData) => Promise<void>, resume = false, modelRouteCipher?: string) {
  if (modelGateway.enabled() || modelRouteCipher) {
    const { upstream } = await modelGateway.resolve(mediaType, request.providerId, request.modelId, modelRouteCipher, request);
    const provider = await loadMediaProviderSource(upstream.source, upstream.config, signal, undefined, directory, saveTaskData, upstream.cloud);
    return { provider, request: { ...request, providerId: provider.id, modelId: upstream.upstreamModelId } };
  }
  const aicci = isAicciProvider(request.providerId);
  if (aicci && !resume) await ensureAicciCatalog();
  const info = await getMediaProvider(request.providerId);
  const entry = aicci ? findAicciMediaModel(request.modelId) : undefined;
  const allowed = entry === undefined ? info.models.find(model => model.id === request.modelId && model.type === mediaType)
    : entry ? projectAicciModel(entry) : undefined;
  if (!resume && (!allowed || allowed.type !== mediaType)) invalid("所选媒体模型不存在或当前密钥没有使用权限，请同步目录后重选");
  const contract = aicci ? await getAicciMediaContract(request.modelId) : undefined;
  if (!resume && entry && !Array.isArray(contract?.request?.fields)) invalid("暂时无法读取所选模型的接入参数，请刷新模型目录后重试");
  const projected = contract ? projectAicciModel({ ...contract, category: contract.category ?? mediaType }) : undefined;
  const upscaling = aicci && request.modelId === aicciVideoUpscaleModel;
  if (!resume && upscaling) {
    if (mediaType !== "video" || request.videos?.length !== 1 || request.images?.length || request.audios?.length || request.firstFrame || request.lastFrame) {
      invalid("超分节点需要一个源视频");
    }
    if (!Array.isArray(contract?.request?.fields)) invalid("尚未读取到超分模型的接入参数，请先同步上游模型目录");
    const { minInputDuration, maxInputDuration } = projected?.upscaleOptions ?? {};
    const sourceVideo = request.videos[0]!;
    const durationField = contract.request.fields.find(field => field && ["duration", "seconds", "duration_seconds"].includes(field.name));
    // ACT: 超分保持原片时长与画幅；只有中转站确实要求显式提交时长才探测并填入。
    const useSourceDuration = durationField?.required && durationField.const === undefined && durationField.default === undefined;
    request = { ...request, ratio: undefined, duration: undefined };
    if (useSourceDuration && "url" in sourceVideo) invalid("该模型需要读取源视频时长，请先将源视频保存到工作区");
    if (directory && "path" in sourceVideo && (useSourceDuration || minInputDuration || maxInputDuration)) {
      const source = await readPriceReference(directory, sourceVideo, "video", signal);
      if (source.duration === undefined && useSourceDuration) invalid("未能读取源视频的时长，无法提交超分");
      if (source.duration !== undefined && ((minInputDuration && source.duration < minInputDuration)
        || (maxInputDuration && source.duration > maxInputDuration))) invalid("源视频时长超出当前超分模型允许的范围");
      if (useSourceDuration && source.duration !== undefined) request = { ...request, duration: source.duration };
    }
  }
  const capabilities = projected ?? (allowed && "catalogManaged" in allowed ? allowed as CatalogModelEntry : undefined);
  if (!resume && capabilities) validateCatalogSelection(capabilities, request);
  if (!resume && !capabilities && allowed && "referenceLimits" in allowed) {
    const message = getMediaReferenceError(allowed.referenceLimits as MediaModel["referenceLimits"], {
      image: (request.images?.length ?? 0) + Number(!!request.firstFrame) + Number(!!request.lastFrame),
      video: request.videos?.length ?? 0, audio: request.audios?.length ?? 0,
    });
    if (message) invalid(message);
  }
  const configurations = record(conf.get("settings", {}).mediaProviderConfigs);
  const config = applyAicciMediaConfig(info.id, record(configurations[info.id]));
  const provider = await loadMediaProviderSource(info.source, aicci ? { ...config, gatewayUrl: getAicciBaseUrl(), catalogContract: contract ?? entry ?? null } : config,
    signal, undefined, directory, saveTaskData);

  return { provider, request, contract };
}

async function preparePriceRequest(directory: string | undefined, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(5000);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const prepared = await prepareRequest<Awaited<ReturnType<typeof readPriceReference>>>(directory, mediaType, request, readPriceReference,
      item => ({ mimeType: item.mimeType }), combined);
    if (prepared.type === "video") delete prepared.referenceOrder;
    return prepared;
  }
  catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error("读取参考媒体信息超时，请稍后重试");
    throw error;
  }
}

export async function getMediaPrice(directory: string | undefined, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest, signal?: AbortSignal, fresh = false, videoDurations?: number[]) {
  signal?.throwIfAborted();
  validateReferenceLinks(request, mediaType);
  if (modelGateway.enabled()) {
    const quote = await modelGateway.quoteRequest(mediaType, request.providerId, request.modelId, request);
    return { ...quote, price: `${quote.amount} ${quote.currency}`, tips: translateMessage("平台售价，按实际用量结算"), totalAmount: getQuoteTotal(quote.amount) };
  }
  const { provider, request: upstreamRequest, contract } = await configuredProvider(request, mediaType, signal, directory);
  const aicci = isAicciProvider(request.providerId);
  if (!aicci && !provider.getPrice) return null;
  const prepared = await preparePriceRequest(directory, mediaType, upstreamRequest, signal);
  signal?.throwIfAborted();
  // 参考视频提交前会被截取时，按截取后的时长估价，不超过文件实际时长。
  if (prepared.type === "video" && videoDurations) prepared.videos = prepared.videos?.map((video, index) => videoDurations[index] === undefined ? video
    : { ...video, duration: Math.min(video.duration ?? Infinity, videoDurations[index]) });
  if (aicci) {
    const price = await getAicciPrice(prepared, contract, signal, fresh);
    if (price !== undefined) return price;
  }
  return getProviderPrice(provider, prepared, fresh);
}

export async function generateMedia(
  cwd: string,
  mediaType: "image" | "video" | "audio",
  request: MediaGenerationRequest,
  signal?: AbortSignal,
  task?: MediaGenerationTask,
): Promise<GeneratedMedia[]> {
  requireGenerationMode(task);
  const checkpoint = task?.checkpoint;
  let submitted = task?.resume === true || !!checkpoint?.providerData || checkpoint?.assetCount !== undefined || !!checkpoint?.files?.length;
  try {
    return await executeMedia(cwd, mediaType, request, signal, task, () => { submitted = true; });
  } catch (cause) {
    // ACT: 桌面端的内置 AICCI 可以确认未接单。网关扣费仍只接受宿主确认的未提交状态。
    const failureCode = (cause as { code?: unknown } | null)?.code;
    const aicciRejected = !task?.modelRouteCipher && isAicciProvider(request.providerId)
      && (failureCode === "AICCI_MEDIA_NOT_SUBMITTED" || failureCode === "AICCI_VIDEO_NOT_SUBMITTED");
    if (submitted && !aicciRejected) throw cause;
    const failure = cause && typeof cause === "object" ? cause : new Error(String(cause));
    notSubmittedFailures.add(failure);
    throw failure;
  }
}

async function executeMedia(
  cwd: string,
  mediaType: "image" | "video" | "audio",
  request: MediaGenerationRequest,
  signal: AbortSignal | undefined,
  task: MediaGenerationTask | undefined,
  markSubmitted: () => void,
): Promise<GeneratedMedia[]> {
  signal?.throwIfAborted();
  if (!request.prompt.trim()) invalid("请输入生成提示词");
  const modelRouteCipher = task?.modelRouteCipher;
  validateReferenceLinks(request, mediaType, !!modelRouteCipher || modelGateway.enabled());
  const directory = await realpath(cwd);
  const outputDirectory = request.outputDirectory ?? "assets/generated";
  await resolveWorkspacePath(directory, outputDirectory, true);
  const checkpoint = task?.checkpoint;
  const saved = new Map<number, GeneratedMedia>();
  const sunoModel = request.modelId.toLowerCase();
  const lyricsOnly = mediaType === "audio" && isAicciProvider(request.providerId) && sunoModel.startsWith("suno")
    && (request.other?.action === "LYRICS" || sunoModel === "suno_lyrics");
  for (const file of checkpoint?.files ?? []) {
    const expected = join(outputDirectory, `${mediaType}${task!.taskId.replaceAll("-", "")}${file.index}.${mediaExtensions[file.mimeType]}`).replace(/\\/g, "/");
    if (file.path !== expected || file.mediaType !== mediaType) invalid("任务结果文件记录与原生成请求不匹配");
    const { path } = await resolveWorkspacePath(directory, file.path);
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size > maxMediaSize) invalid("任务结果文件已被修改，不能覆盖");
      const bytes = await readFile(path, { signal });
      if (createHash("sha256").update(bytes).digest("hex") !== file.hash) invalid("任务结果文件已被修改，不能覆盖");
      saved.set(file.index, { path: file.path, mimeType: file.mimeType, mediaType, ...(file.music ? { music: file.music } : {}) });
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  if (checkpoint?.assetCount && saved.size === checkpoint.assetCount && [...saved.keys()].every(index => index >= 0 && index < checkpoint.assetCount!)) {
    return Array.from({ length: checkpoint.assetCount }, (_, index) => saved.get(index)!);
  }
  let finish = () => {};
  const resumeAssets = async () => {
    const { provider } = await configuredProvider(request, mediaType, signal, directory, data => task!.save({ providerData: data }), true, modelRouteCipher);
    if (!checkpoint?.providerData || !provider.resumeTask) invalid("该任务没有可恢复的供应商凭据，不能重新提交生成");
    requireGenerationMode(task);
    finish();
    if (!modelRouteCipher) finish = beginGeneration(provider);
    // 恢复只使用已保存的凭据，不重新读取参考文件、预处理或提交生成。
    return provider.resumeTask(checkpoint.providerData);
  };
  const written: string[] = [];
  const result: GeneratedMedia[] = [];
  try {
    signal?.throwIfAborted();
    let assets: MediaAsset[] | undefined;
    if (task?.resume) {
      assets = checkpoint?.assets ?? await resumeAssets();
    } else {
      const { provider, request: upstreamRequest } = await configuredProvider(request, mediaType, signal, directory,
        task ? data => task.save({ providerData: data }) : undefined, false, modelRouteCipher);
      const generate = mediaType === "image" ? provider.generateImage : mediaType === "video" ? provider.generateVideo : provider.generateAudio;
      if (typeof generate !== "function") invalid(t`此供应商不支持${translateMessage({ image: "图片", video: "视频", audio: "音频" }[mediaType])}生成`);
      const rules = Array.isArray(provider.rules) ? provider.rules : [];
      if (provider.id !== "toonflow" && rules.some(rule => rule.field === "apiKey")
        && (typeof provider.config.apiKey !== "string" || !provider.config.apiKey.trim())) invalid("请先在媒体模型设置中配置供应商 API Key");
      const { type, ...parameters } = await prepareRequest<MediaInput>(directory, mediaType, upstreamRequest, readReference,
        item => ({ type: "url", ...item, passthrough: true }), signal);
      signal?.throwIfAborted();
      requireGenerationMode(task);
      if (!modelRouteCipher) finish = beginGeneration(provider);
      markSubmitted();
      assets = type === "audio" ? await provider.generateAudio!(parameters as AudioRequest)
        : type === "image" ? await provider.generateImage!(parameters as ImageRequest) : await provider.generateVideo!(parameters as VideoRequest);
    }
    if (!Array.isArray(assets) || !assets.length) invalid("供应商未返回生成结果");
    if (checkpoint?.assetCount !== undefined && checkpoint.assetCount !== assets.length) invalid("恢复任务的结果数量发生变化");
    // ACT: 只持久化下载地址；二进制直接落盘，避免把大媒体复制进任务 JSON。未落盘部分由 resumeTask 重新取回。
    await task?.save({ assetCount: assets.length, assets: resumableAssets(assets, mediaType) });
    let refreshed = false;
    for (let index = 0; index < assets.length; index++) {
      signal?.throwIfAborted();
      const existing = saved.get(index);
      if (existing) { result.push(existing); continue; }
      let content: Awaited<ReturnType<typeof assetBytes>>;
      try { content = await assetBytes(assets[index]!, mediaType, lyricsOnly, signal); }
      catch (cause) {
        if (refreshed || !checkpoint?.providerData || (cause as { code?: string } | null)?.code !== "MEDIA_ASSET_URL_EXPIRED") throw cause;
        // 下载地址过期时只重新查询原任务一次，不重提生成，也不无限重试同一失效地址。
        assets = await resumeAssets();
        refreshed = true;
        if (!Array.isArray(assets) || assets.length !== checkpoint.assetCount) invalid("恢复任务的结果数量发生变化");
        await task!.save({ assets: resumableAssets(assets, mediaType) });
        content = await assetBytes(assets[index]!, mediaType, lyricsOnly, signal);
      }
      const { bytes, mimeType } = content;
      signal?.throwIfAborted();
      const output = await resolveWorkspacePath(directory, outputDirectory, true);
      const file = join(outputDirectory, `${mediaType}${task ? `${task.taskId.replaceAll("-", "")}${index}` : crypto.randomUUID()}.${mediaExtensions[mimeType]}`);
      const { path } = await resolveWorkspacePath(directory, file, true);
      // 只锁本次写入的文件：同一节点的批量任务会同时写入同一输出目录，文件名已按任务区分；目录仍不能在写入期间被删改。
      const release = lockWorkspaceFiles([path]);
      try {
        await mkdir(output.path, { recursive: true });
        const music = mediaType === "audio" ? musicTrackSchema.safeParse(assets[index]?.music).data : undefined;
        const outputFile = { path: relative(directory, path).replace(/\\/g, "/"), mimeType, mediaType, ...(music ? { music } : {}) };
        if (task) {
          const fileRecord = { ...outputFile, index, hash: createHash("sha256").update(bytes).digest("hex") };
          await task.save({ files: [...(checkpoint?.files ?? []).filter(item => item.index !== index), fileRecord] });
        }
        signal?.throwIfAborted();
        await writeWorkspaceFile(path, bytes, true);
        written.push(path);
        result.push(outputFile);
      } finally { release(); }
    }
    signal?.throwIfAborted();
    return result;
  } catch (err) {
    // ACT: 只回滚本次创建的文件，保留目录中已有的节点资源。
    if (!task && !modelRouteCipher) await Promise.all(written.map(path => unlink(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; })));
    throw err;
  } finally { finish(); }
}
