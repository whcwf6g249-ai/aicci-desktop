import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { cp, existsSync, lstat, mkdir, rename, rm, stat, writeAtomic } from "@toonflow/file";
import { getMediaReferenceError, getVideoResolutions } from "@toonflow/providers";
import type { JobType, ModelSlots, StoryProject } from "@toonflow/idrama/types";
import { z } from "zod";
import { getAicciMediaKey, isAicciProvider } from "@/utils/credential";
import { getMediaPrice, listMediaModels } from "@/utils/media/generation";
import * as mediaTasks from "@/utils/media/tasks";
import { audioGenerationSchema, imageGenerationSchema, videoGenerationSchema } from "@/utils/media/schemas";
import { ensureAicciCatalog, getAicciMediaContract, getAicciMediaModels } from "@/utils/ai/aicciCatalog";
import { getStatus as getFfmpegStatus } from "@/utils/ffmpeg";
import { resolveWorkspacePath } from "@/utils/workspace/files";

const dataImage = z.string().max(800000).regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/);
const requestSchema = z.object({
  prompt: z.string().trim().min(1).max(10000),
  modelId: z.string().min(1).max(256),
  duration: z.number().finite().positive().max(3600),
  aspect: z.enum(["16:9", "9:16", "1:1"]),
  resolution: z.string().max(64).optional(),
  images: z.array(dataImage).max(9).default([]),
  firstFrame: dataImage.optional(),
  lastFrame: dataImage.optional(),
  generateAudio: z.boolean().optional(),
});
type VideoRequest = z.infer<typeof videoGenerationSchema>;
type AssetRequest = z.infer<typeof audioGenerationSchema> | z.infer<typeof imageGenerationSchema>;
type StudioRequest = (VideoRequest | AssetRequest) & {
  originalPrompt?: string; studioType?: JobType; targetId?: string; lineId?: string;
};
type Assets = { mediaDir: string; getMedia(id: string): { mime: string; bytes: number } | undefined; putMedia(id: string, mime: string, size: number): void };
type Snapshot = Awaited<ReturnType<typeof mediaTasks.start>>;
type CatalogModel = Awaited<ReturnType<typeof listMediaModels>>[number];
const exec = promisify(execFile);

function invalid(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

function supportedModes(model: CatalogModel) {
  const schema = videoGenerationSchema.shape.mode.unwrap();
  return (Array.isArray(model.mode) ? model.mode : []).flatMap((value: unknown) => {
    const check = schema.safeParse(value);
    return check.success ? [check.data] : [];
  });
}

function studioVideoModels(models: CatalogModel[]) {
  return models.filter(model => model.type === "video" && model.operation !== "upscale" && isAicciProvider(model.providerId)
    && model.durationResolutionMap?.some(row => row.duration.length && row.resolution.length)
    && supportedModes(model).some(mode => typeof mode === "string" || mode.some(slot => slot.startsWith("imageReference:"))));
}

function asChoice(model: CatalogModel) {
  return {
    modelId: model.modelId, modelName: model.label, matrix: model.durationResolutionMap ?? [],
    durations: [...new Set(model.durationResolutionMap?.flatMap(row => row.duration))].sort((a, b) => a - b),
    resolutions: getVideoResolutions(model.durationResolutionMap),
    modes: supportedModes(model),
    maxImages: model.referenceLimits?.image,
  };
}

function assetSlot(model: CatalogModel): keyof ModelSlots | undefined {
  if (model.type === "image") return "imageModel";
  if (model.type !== "audio") return;
  if (/^suno(?:_music|_custom|-v6(?:-mini|-wild)?)?$/i.test(model.modelId)) return "musicModel";
  if (!/^suno/i.test(model.modelId)) return "ttsModel";
}

const assetTypes = ["node_keyframe", "node_tts", "character_image", "scene_image", "scene_bgm", "project_poster_vertical", "project_poster_card"] as const;
const assetInput = z.object({
  type: z.enum(assetTypes), targetId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/), lineId: z.string().max(100).optional(),
  modelId: z.string().min(1).max(256),
  payload: z.object({ quality: z.string().max(64).optional() }).optional(),
});

export function createStudioVideo(root: string, enabled: () => boolean) {
  async function modelList(modelId?: string) {
    await ensureAicciCatalog();
    if (!getAicciMediaModels()) return [];
    return (await listMediaModels(modelId ? { providerId: "aicci", modelId } : undefined)).filter(model => isAicciProvider(model.providerId));
  }

  async function catalog() {
    const configured = Boolean(getAicciMediaKey());
    const choices = configured ? studioVideoModels(await modelList()).map(asChoice) : [];
    // 优先展示能接受多个场景和人物参考图的模型。
    choices.sort((a, b) => Number(b.modes.some(Array.isArray)) - Number(a.modes.some(Array.isArray)));
    const selected = choices[0];
    return {
      available: !!selected, choices, ...(selected ?? { modelId: "", modelName: "", matrix: [], durations: [], resolutions: [], modes: [] }), quote: null,
      message: !configured ? "请在 AICCI 设置中填写统一 API 密钥"
        : !selected ? "当前模型目录中没有可用的互动剧视频模型" : "",
    };
  }

  async function modelChoices() {
    const models = await modelList();
    if (!getAicciMediaModels()) invalid("无法读取 AICCI 上游模型目录，请检查统一密钥后刷新", 503);
    const video = new Set(studioVideoModels(models).map(model => model.modelId));
    const entries = getAicciMediaModels() ?? [];
    return models.flatMap(model => {
      const entry = entries.find(item => item.id === model.modelId);
      const slot = video.has(model.modelId) ? "videoModel" : entry?.category === "music" && !/^suno/i.test(model.modelId) ? undefined : assetSlot(model);
      if (!slot) return [];
      const reference = entry?.request?.fields?.find(field => field.name === "reference_audio" || field.name === "audio");
      return [{ id: model.modelId, name: model.label, slot, supportsPrice: model.supportsPrice,
        ...(slot === "ttsModel" ? { requiresVoiceReference: !!reference?.required } : {}),
        ...(slot === "videoModel" ? { video: asChoice(model) } : {}) }];
    });
  }

  async function saveImage(data: string) {
    const header = data.indexOf(",");
    const mimeType = data.slice(5, header - ";base64".length);
    const bytes = Buffer.from(data.slice(header + 1), "base64");
    if (!bytes.length) invalid("视频参考图为空");
    const name = createHash("sha256").update(bytes).digest("hex") + "." + mimeType.slice(6);
    const path = `references/${name}`;
    const dir = join(root, "references");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if (!(await lstat(dir)).isDirectory()) invalid("参考素材目录无效");
    const target = join(root, path);
    if (!existsSync(target)) await writeAtomic(target, bytes);
    return { path, mimeType };
  }

  async function prepareVideo(input: unknown) {
    const parsed = requestSchema.safeParse(input);
    if (!parsed.success) invalid("视频参数或参考图格式无效");
    const value = parsed.data;
    if (!getAicciMediaKey()) invalid("请在 AICCI 设置中配置统一 API 密钥", 503);
    const [model] = studioVideoModels(await modelList(value.modelId));
    if (!model) invalid("所选视频模型不可用，请刷新目录");

    const matches = (model.durationResolutionMap ?? []).filter(row =>
      row.duration.includes(value.duration) && (!row.ratio?.length || row.ratio.includes(value.aspect)));
    const resolutions = getVideoResolutions(matches, value.duration);
    const resolution = value.resolution || resolutions[0];
    if (!resolution || !resolutions.includes(resolution)) invalid("当前视频模型不支持所选时长、画幅和分辨率组合");

    const modes = supportedModes(model);
    let mode: VideoRequest["mode"];
    let requestImages = value.images;
    const frames = Boolean(value.firstFrame || value.lastFrame);
    if (!requestImages.length && frames) {
      const frameMode = value.firstFrame && value.lastFrame ? ["startEndRequired", "endFrameOptional", "startFrameOptional"]
        : value.firstFrame ? ["endFrameOptional", "singleImage"] : ["startFrameOptional"];
      mode = frameMode.find(candidate => modes.some(item => item === candidate)) as VideoRequest["mode"];
    }
    let firstFrame: VideoRequest["firstFrame"];
    let lastFrame: VideoRequest["lastFrame"];
    let referenceOrder: VideoRequest["referenceOrder"];
    if (mode) {
      if (value.firstFrame) firstFrame = await saveImage(value.firstFrame);
      if (value.lastFrame) lastFrame = await saveImage(value.lastFrame);
    } else if (requestImages.length || frames) {
      requestImages = [...requestImages, ...(value.firstFrame ? [value.firstFrame] : []), ...(value.lastFrame ? [value.lastFrame] : [])];
      const mixed = modes.find(candidate => Array.isArray(candidate) &&
        candidate.some(slot => slot.startsWith("imageReference:") && Number(slot.split(":")[1]) >= requestImages.length));
      if (mixed) {
        mode = mixed;
        referenceOrder = requestImages.map((_, index) => ({ type: "image", index }));
      } else if (!frames && requestImages.length === 1 && modes.includes("singleImage")) {
        mode = "singleImage";
      } else invalid("当前模型无法同时接收这些参考图和首尾帧，请更换模型或调整素材");
    } else {
      if (!modes.includes("text")) invalid("当前模型需要参考素材");
      mode = "text";
    }
    const refError = getMediaReferenceError(model.referenceLimits, {
      image: requestImages.length + Number(!!firstFrame) + Number(!!lastFrame), video: 0, audio: 0,
    });
    if (refError) invalid(refError);

    const prompt = referenceOrder
      ? value.prompt.replace(/参考图(\d+)/g, (text, index: string) => Number(index) <= referenceOrder!.length ? `{{ref ${index}}}` : text)
      : mode !== "singleImage" ? value.prompt.replace(/镜头起始构图见参考图\d+。?|镜头结束构图见参考图\d+。?/g, "") : value.prompt;
    const images = requestImages.length ? await Promise.all(requestImages.map(saveImage)) : undefined;
    const request = videoGenerationSchema.parse({
      providerId: model.providerId, modelId: model.modelId, prompt: prompt || value.prompt, ratio: value.aspect,
      duration: value.duration, resolution, mode, images, firstFrame, lastFrame, referenceOrder,
      ...(model.audio === true || model.audio === "optional" ? { generateAudio: model.audio === true || value.generateAudio !== false } : {}),
      outputDirectory: "generated",
    });
    const price = await getMediaPrice(root, "video", request).catch(() => null);
    const yuan = price && /CNY|RMB|人民币|[¥￥]|\d\s*元/i.test(price.price);
    return { request: { ...request, originalPrompt: value.prompt }, modelName: model.label,
      quote: yuan && price.totalAmount !== undefined ? price.totalAmount : null };
  }

  function localReference(ref: string | undefined, kind: "audio" | "image", store: Assets) {
    const id = /^server-media:([a-zA-Z0-9_-]+)$/.exec(ref ?? "")?.[1];
    const media = id && store.getMedia(id);
    if (!id || !media || !media.mime.startsWith(kind + "/")) return;
    return { path: "media/" + id, mimeType: media.mime };
  }

  async function prepareAsset(input: unknown, project: StoryProject, store: Assets) {
    const parsed = assetInput.safeParse(input);
    if (!parsed.success) invalid("导演台媒体任务参数无效");
    const value = parsed.data;
    const node = project.nodes.find(item => item.id === value.targetId);
    const character = project.characters?.find(item => item.id === value.targetId);
    const scene = project.scenes?.find(item => item.id === value.targetId);
    const slot = value.type === "node_tts" ? "ttsModel" : value.type === "scene_bgm" ? "musicModel" : "imageModel";
    const [model] = await modelList(value.modelId);
    if (!model || assetSlot(model) !== slot) invalid("所选模型不支持此导演台任务，请刷新模型目录后重新选择");
    const base = { providerId: model.providerId, modelId: model.modelId, outputDirectory: "generated" };
    let request: AssetRequest;
    let originalPrompt: string;
    if (value.type === "node_tts") {
      const line = node?.dialogue.find(item => item.id === value.lineId);
      if (!line?.text.trim()) invalid("没有可生成配音的台词");
      const speaker = project.characters?.find(item => item.id === line.speakerId);
      const contract = await getAicciMediaContract(model.modelId);
      const fields = contract?.request?.fields ?? [];
      const voiceField = fields.find(field => ["reference_audio", "audio", "audios"].includes(field.name));
      const ref = localReference(speaker?.voice?.referenceAudioUrl, "audio", store);
      if (voiceField?.required && !ref) invalid(`请先为「${speaker?.name || "旁白"}」挂载已同步的音色参考，或选用无需音色参考的模型`);
      const emotion = localReference(line.emotionReferenceAudioUrl, "audio", store);
      if (line.emotionReferenceAudioUrl && fields.some(field => field.name === "emotion_audio") && (!ref || !emotion)) invalid("请先同步音色和情绪参考音频");
      const audios = voiceField && ref ? [ref, ...(emotion && fields.some(field => field.name === "emotion_audio") ? [emotion] : [])] : undefined;
      const other: Record<string, number | string | boolean> = {};
      if (audios?.length === 2 && fields.some(field => field.name === "emotion_control")) {
        const choices = fields.find(field => field.name === "emotion_control")?.enum;
        const mode = choices?.find(option => typeof option === "string" && /reference.*audio|audio.*reference|emotion_audio/i.test(option) && option !== "same_as_reference");
        if (typeof mode === "string") other.emotion_control = mode;
      } else {
        for (const [emotion, weight] of Object.entries(line.emotionWeights ?? {})) {
          if (fields.some(field => field.name === "emo_" + emotion) && Number.isFinite(weight)) other["emo_" + emotion] = Math.min(1, Math.max(0, weight));
        }
        if (Object.values(other).some(weight => typeof weight === "number" && weight > 0)) {
          const options = fields.find(field => field.name === "emotion_control")?.enum;
          const vector = options?.find(item => typeof item === "string" && /vector/i.test(item));
          if (typeof vector === "string") other.emotion_control = vector;
        }
      }
      if (fields.some(field => field.name === "emo_random")) other.emo_random = speaker?.voice?.randomEmotion === true;
      if (model.modelId === "mw-seed-audio-1-5" && line.durationMs && line.durationMs > 0) {
        other.duration = Math.max(5, Math.min(360, Math.ceil(line.durationMs / 1000)));
      }
      const presetVoice = fields.find(field => field.name === "voice");
      const voice = presetVoice && model.voices?.find(item => item.voice === speaker?.voice?.presetVoiceId)?.voice;
      originalPrompt = line.text.trim();
      if (originalPrompt.length > 5000) invalid("单句台词超过 5000 字，请拆分后合成");
      request = audioGenerationSchema.parse({ ...base, prompt: originalPrompt, voice,
        speed: fields.some(field => field.name === "speed") ? speaker?.voice?.speed : undefined, audios, other });
    } else if (value.type === "scene_bgm") {
      if (!scene) invalid("找不到要配乐的场景");
      originalPrompt = [scene.bgmPrompt || scene.environmentPrompt || scene.name, scene.bgmStyleTags].filter(Boolean).join("，").slice(0, 200);
      request = audioGenerationSchema.parse({ ...base, prompt: originalPrompt, other: {
        action: "MUSIC", custom: model.modelId === "suno_custom" || (model.modelId !== "suno_music" && scene.bgmInstrumental !== false),
        style: (scene.bgmStyleTags || originalPrompt).slice(0, 120), title: scene.name.slice(0, 100), instrumental: scene.bgmInstrumental !== false,
      } });
    } else {
      if (value.type === "node_keyframe" && !node || value.type === "character_image" && !character || value.type === "scene_image" && !scene) invalid("找不到要生成的图像目标");
      const cast = (project.characters ?? []).filter(item => node?.characterIds?.includes(item.id));
      const location = project.scenes?.find(item => item.id === node?.sceneId);
      const parts = value.type === "node_keyframe" ? [node?.imagePrompt, node?.title, node?.summary,
        node?.includeSceneAnchor ? location?.environmentPrompt : undefined, ...cast.map(item => item.visualAnchorPrompt)]
        : value.type === "character_image" ? [character?.name, character?.visualAnchorPrompt]
        : value.type === "scene_image" ? [scene?.name, scene?.environmentPrompt]
        : ["生成没有水印的互动剧海报", project.title, project.synopsis];
      originalPrompt = [...parts, node?.includeGlobalStyle === false ? undefined : project.artStylePrompt].filter(Boolean).join("。").slice(0, 8000);
      const ratio = value.type === "project_poster_vertical" ? "9:16" : value.type === "project_poster_card" ? "3:4" : project.aspect;
      const references = value.type === "node_keyframe"
        ? [...cast.map(item => item.referenceImageUrls?.[0] || item.avatarUrl), node?.includeSceneAnchor ? location?.referenceImageUrl : undefined]
        : [];
      const images = [...new Set(references)].flatMap(reference => localReference(reference, "image", store) ?? [])
        .slice(0, model.referenceLimits?.image ?? 0);
      request = imageGenerationSchema.parse({ ...base, prompt: originalPrompt, ratio: model.imageRatios?.includes(ratio) ? ratio : undefined,
        ...(images.length ? { images } : {}),
        size: value.payload?.quality && model.imageSizes?.includes(value.payload.quality) ? value.payload.quality : undefined });
    }
    const price = await getMediaPrice(root, slot === "imageModel" ? "image" : "audio", request).catch(() => null);
    return { request: { ...request, originalPrompt, studioType: value.type, targetId: value.targetId, lineId: value.lineId }, modelName: model.label,
      quote: price && /(?:CNY|RMB|人民币|[¥￥]|\d\s*元)/i.test(price.price) ? price.totalAmount ?? null : null };
  }

  async function collect(snapshot: Snapshot, id: string, store: Assets, request: StudioRequest) {
    const type = mediaType(request);
    const file = snapshot.result?.data?.find(item => item.mediaType === type && item.mimeType.startsWith(type + "/"));
    if (!file) invalid("AICCI 返回的任务没有可用媒体");
    const { path } = await resolveWorkspacePath(root, file.path);
    let metadata = {};
    const ffprobe = type === "image" ? undefined : (await getFfmpegStatus().catch(() => undefined))?.tools.ffprobe;
    if (type === "video" && ffprobe?.path && !ffprobe.error) metadata = await probeVideo(ffprobe.path, path);
    if (type === "audio" && ffprobe?.path && !ffprobe.error) {
      const durationMs = await exec(ffprobe.path, ["-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", path], { timeout: 15000, maxBuffer: 65536, windowsHide: true })
        .then(({ stdout }) => Math.round(Number(stdout) * 1000)).catch(() => undefined);
      if (durationMs && Number.isFinite(durationMs) && durationMs > 0) metadata = { durationMs };
    }
    const mediaId = `vidjob-${id}`;
    const destination = join(store.mediaDir, mediaId);
    const temporary = `${destination}.${randomUUID()}.part`;
    try {
      await cp(path, temporary);
      const size = (await stat(temporary)).size;
      await rename(temporary, destination);
      store.putMedia(mediaId, file.mimeType, size);
    } finally {
      await rm(temporary, { force: true });
    }
    return { mediaRef: `server-media:${mediaId}`, ...metadata };
  }

  async function probeVideo(ffprobe: string, path: string) {
    const { stdout } = await exec(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,width,height,duration:format=duration,format_name",
      "-of", "json", path], { timeout: 15000, maxBuffer: 65536, windowsHide: true });
    const { streams, format } = JSON.parse(stdout) as {
      streams: { codec_type: string; width?: number; height?: number; duration?: string }[];
      format: { duration?: string; format_name?: string };
    };
    const stream = streams.find(item => item.codec_type === "video");
    const durationMs = Math.round((Number(stream?.duration) || Number(format.duration)) * 1000);
    const formats = format.format_name?.split(",") ?? [];
    const mime = formats.includes("mp4") ? "video/mp4" : formats.includes("webm") ? "video/webm" : "";
    if (!mime || !stream?.width || !stream.height || !Number.isFinite(durationMs) || durationMs <= 0) invalid("生成结果没有可播放的视频轨");
    return { durationMs, width: stream.width, height: stream.height,
      hasAudio: streams.some(item => item.codec_type === "audio") };
  }

  function mediaType(request: StudioRequest) {
    return !request.studioType || request.studioType === "node_video" ? "video"
      : request.studioType === "node_tts" || request.studioType === "scene_bgm" ? "audio" : "image";
  }

  return {
    catalog, modelChoices, collect, enabled,
    prepare: (input: { type?: unknown }, project: StoryProject, store: Assets) =>
      !input.type || input.type === "node_video" ? prepareVideo(input) : prepareAsset(input, project, store),
    start: (id: string, payload: StudioRequest, nodeId: string) => {
      const { originalPrompt, studioType, targetId, lineId, ...request } = payload;
      return mediaTasks.start(root, id, mediaType(payload), request, { nodeId });
    },
    status: async (id: string, resume = false) => (await mediaTasks.status(root, [id], resume))[0]!,
    cancel: (id: string) => mediaTasks.cancel(root, [id]),
  };
}
