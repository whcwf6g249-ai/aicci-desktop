import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { cp, existsSync, lstat, mkdir, rename, rm, stat, writeAtomic } from "@toonflow/file";
import { getMediaReferenceError, getVideoResolutions } from "@toonflow/providers";
import { z } from "zod";
import { getAicciMediaKey, isAicciProvider } from "@/utils/credential";
import { getMediaPrice, listMediaModels } from "@/utils/media/generation";
import * as mediaTasks from "@/utils/media/tasks";
import { videoGenerationSchema } from "@/utils/media/schemas";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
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
});
type Request = z.infer<typeof videoGenerationSchema>;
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

export function createStudioVideo(root: string, enabled: () => boolean) {
  async function catalog() {
    const configured = Boolean(getAicciMediaKey());
    const choices = configured ? studioVideoModels(await listMediaModels()).map(asChoice) : [];
    // 优先展示能接受多个场景和人物参考图的模型。
    choices.sort((a, b) => Number(b.modes.some(Array.isArray)) - Number(a.modes.some(Array.isArray)));
    const selected = choices[0];
    return {
      available: !!selected, choices, ...(selected ?? { modelId: "", modelName: "", matrix: [], durations: [], resolutions: [], modes: [] }), quote: null,
      message: !configured ? "请在 AICCI 设置中填写统一 API 密钥"
        : !selected ? "当前模型目录中没有可用的互动剧视频模型" : "",
    };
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

  async function prepare(input: unknown) {
    const parsed = requestSchema.safeParse(input);
    if (!parsed.success) invalid("视频参数或参考图格式无效");
    const value = parsed.data;
    if (!getAicciMediaKey()) invalid("请在 AICCI 设置中配置统一 API 密钥", 503);
    const [model] = studioVideoModels(await listMediaModels({ providerId: "aicci", modelId: value.modelId }));
    if (!model) invalid("所选视频模型不可用，请刷新目录");
    await prepareWorkspaceFfmpeg();

    const matches = (model.durationResolutionMap ?? []).filter(row =>
      row.duration.includes(value.duration) && (!row.ratio?.length || row.ratio.includes(value.aspect)));
    const resolutions = getVideoResolutions(matches, value.duration);
    const resolution = value.resolution || resolutions[0];
    if (!resolution || !resolutions.includes(resolution)) invalid("当前视频模型不支持所选时长、画幅和分辨率组合");

    const modes = supportedModes(model);
    let mode: Request["mode"];
    let requestImages = value.images;
    const frames = Boolean(value.firstFrame || value.lastFrame);
    if (!requestImages.length && frames) {
      const frameMode = value.firstFrame && value.lastFrame ? ["startEndRequired", "endFrameOptional", "startFrameOptional"]
        : value.firstFrame ? ["endFrameOptional", "singleImage"] : ["startFrameOptional"];
      mode = frameMode.find(candidate => modes.some(item => item === candidate)) as Request["mode"];
    }
    let firstFrame: Request["firstFrame"];
    let lastFrame: Request["lastFrame"];
    let referenceOrder: Request["referenceOrder"];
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
      ...(model.audio === true || model.audio === "optional" ? { generateAudio: true } : {}),
      outputDirectory: "generated",
    });
    const price = await getMediaPrice(root, "video", request).catch(() => null);
    const yuan = price && /CNY|RMB|人民币|[¥￥]|\d\s*元/i.test(price.price);
    return { request: { ...request, originalPrompt: value.prompt }, modelName: model.label,
      quote: yuan && price.totalAmount !== undefined ? price.totalAmount : null };
  }

  async function collect(snapshot: Snapshot, id: string, store: { mediaDir: string; putMedia: (id: string, mime: string, size: number) => void }) {
    const video = snapshot.result?.data?.find(file => file.mediaType === "video");
    if (!video) invalid("AICCI 返回了空的视频结果");
    const { path } = await resolveWorkspacePath(root, video.path);
    const { ffprobe } = await prepareWorkspaceFfmpeg();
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
    const mediaId = `vidjob-${id}`;
    const destination = join(store.mediaDir, mediaId);
    const temporary = `${destination}.${randomUUID()}.part`;
    try {
      await cp(path, temporary);
      const size = (await stat(temporary)).size;
      await rename(temporary, destination);
      store.putMedia(mediaId, mime, size);
    } finally {
      await rm(temporary, { force: true });
    }
    return { mediaRef: `server-media:${mediaId}`, durationMs, width: stream.width, height: stream.height,
      hasAudio: streams.some(item => item.codec_type === "audio") };
  }

  return {
    catalog, prepare, collect, enabled,
    start: (id: string, payload: Request & { originalPrompt?: string }, nodeId: string) => {
      const { originalPrompt, ...request } = payload;
      return mediaTasks.start(root, id, "video", request, { nodeId });
    },
    status: async (id: string, resume = false) => (await mediaTasks.status(root, [id], resume))[0]!,
    cancel: (id: string) => mediaTasks.cancel(root, [id]),
  };
}
