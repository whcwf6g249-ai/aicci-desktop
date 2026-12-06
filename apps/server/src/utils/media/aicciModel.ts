import { aicciSeedAudioModel, aicciVideoUpscaleModel, mediaAspectRatioPattern } from "@toonflow/providers";
import type { MediaModel } from "@toonflow/tools-scaffold/runtime";
import { aicciMediaType, catalogLabel, hasAicciContract } from "@/utils/ai/aicciCatalog";
import type { CatalogField, ModelContract } from "@/utils/repair/catalog";

type CatalogEntry = ModelContract & { display_name?: string };
type MediaKind = "image" | "video" | "audio";
type Scalar = string | number | boolean;
type CatalogRule = { type: string; field: string; title: string; value: Scalar | null; props?: Record<string, number>; options?: { label: string; value: Scalar }[] };
type ProjectedModel = Omit<ProviderModel, "type" | "rules"> & {
  type: MediaKind; operation?: "upscale"; upscaleOptions?: MediaModel["upscaleOptions"]; catalogManaged: true; catalogDetails: boolean; rules?: CatalogRule[];
};

const sizeNames = ["size", "image_size", "resolution"];
const ratioNames = ["aspect_ratio", "ratio"];
const imageNames = ["images", "reference_images", "image_urls", "image", "image_url", "reference_image", "input_image", "input_reference", "image_id", "image_upload_id"];
const videoNames = ["videos", "reference_videos", "video_urls", "video", "video_url", "reference_video", "input_video", "source_video", "source_video_url", "input_video_url", "video_file", "video_id", "video_upload_id"];
const audioNames = ["audios", "reference_audios", "audio_urls", "audio", "audio_url", "reference_audio", "input_audio", "audio_id", "audio_upload_id"];
const firstNames = ["first_frame", "start_frame", "first_frame_url", "start_image", "first_image", "first_image_url"];
const lastNames = ["last_frame", "end_frame", "last_frame_url", "end_image", "last_image", "last_image_url"];
const mixedNames = ["references", "reference_files"];

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function strings(value: unknown, pattern?: RegExp) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((entry): entry is string => typeof entry === "string" && entry.trim() === entry
    && !!entry && entry.length <= 128 && (!pattern || pattern.test(entry))))].slice(0, 256);
}

function numbers(value: unknown) {
  if (!Array.isArray(value)) return [];
  const out = value.flatMap(entry => {
    const numeric = typeof entry === "string" && /^\d+(?:\.\d+)?$/.test(entry) ? Number(entry) : entry;
    return typeof numeric === "number" && Number.isFinite(numeric) && numeric > 0 ? [numeric] : [];
  });
  return [...new Set(out)].slice(0, 256).sort((left, right) => left - right);
}

function findField(fields: CatalogField[], names: string[]) {
  for (const name of names) {
    const field = fields.find(field => field.name === name);
    if (field) return field;
  }
  return fields.find(field => names.some(name => field.aliases?.includes(name)));
}

function limit(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 64) : undefined;
}

function slotLimit(field?: CatalogField, sample?: Record<string, unknown>) {
  if (!field) return;
  const array = Array.isArray(sample?.[field.name]) || /^(?:array|list)(?:$|[<\[])/i.test(field.type ?? "") || /\[\]$/.test(field.type ?? "");
  return limit(field.max_items) ?? (!array && (/^(?:string|url|uri|https_url|image|video|audio|file|file_id|upload_id|base64|data_url)$/i.test(field.type ?? "")
    || /(?:^|_)(?:image|video|audio)(?:_url|_id|_upload_id)?$/i.test(field.name)) ? 1 : undefined);
}

function videoMode(capabilities: ModelContract["capabilities"], limits: MediaReferenceLimits, unknownLimit: boolean, first?: CatalogField, last?: CatalogField, mixed?: CatalogField) {
  const possible = capabilities?.mode ?? capabilities?.modes;
  const basic = ["text", "singleImage", "startEndRequired", "endFrameOptional", "startFrameOptional"];
  if (Array.isArray(possible)) {
    const modes = possible.filter((mode): mode is NonNullable<ProviderModel["mode"]>[number] => typeof mode === "string"
      ? basic.includes(mode)
      : Array.isArray(mode) && mode.length > 0 && mode.every(slot => typeof slot === "string" && /^(image|video|audio)Reference:[1-9]\d?$/.test(slot)));
    if (modes.length) return modes;
  }
  const modes: NonNullable<ProviderModel["mode"]> = [];
  if (unknownLimit) return modes;
  if (!first?.required && !last?.required && !mixed?.required) modes.push("text");
  if (first && last) modes.push(first.required && last.required ? "startEndRequired" : last.required ? "startFrameOptional" : "endFrameOptional");
  else if (first || last || limits.image === 1) modes.push("singleImage");
  const slots = (["image", "video", "audio"] as const).flatMap(type =>
    limits[type] && (type !== "image" || mixed || !first && !last) ? [`${type}Reference:${limits[type]}` as const] : []);
  if (slots.length) modes.push(slots);
  return modes;
}

function dedicatedFields(type: MediaKind, fields: CatalogField[]) {
  const referenceNames = [imageNames, videoNames, audioNames, firstNames, lastNames, mixedNames,
    ...(fields.some(field => field.name === "file") ? [["file"]] : []),
    ...(fields.some(field => field.name === "reference_audio") ? [["emotion_audio"]] : []),
  ];
  const referenceFields = fields.filter(field => !/^(?:bool(?:ean)?|number|integer|float)$/i.test(field.type ?? ""));
  const lists = [
    ratioNames,
    ["model"], ["prompt", "text", "input"], ["mask", "mask_image"], ["response_format"],
    ...(type === "image" ? sizeNames.map(name => [name]) : type === "video" ? [["resolution", "output_resolution", "target_resolution", "size"], ["duration", "seconds", "duration_seconds"], ["generate_audio"]]
      : [["language", "lang"], ["sample_rate", "sampleRate"], ["format", "response_format"]]),
  ];
  // ACT: 专用控件已覆盖的参数不再放进模型自定义表单。
  return new Set([
    ...lists.flatMap(names => findField(fields, names)?.name ?? []),
    ...referenceNames.flatMap(names => findField(referenceFields, names)?.name ?? []),
  ]);
}

function buildRules(fields: CatalogField[], type: MediaKind, modelField?: string) {
  const dedicated = dedicatedFields(type, fields);
  return fields.flatMap<CatalogRule>(field => {
    if (dedicated.has(field.name) || field.name === modelField || /key|token|authorization|secret|password|endpoint|callback|webhook/i.test(field.name)
      || field.const !== undefined || !/^[a-z][a-z0-9_]{0,100}$/i.test(field.name)) return [];
    const value = field.default;
    const options = Array.isArray(field.enum) ? field.enum.filter((item): item is Scalar => typeof item === "boolean" || typeof item === "number"
      || typeof item === "string" && item.length <= 128).slice(0, 256) : [];
    const title = field.description?.trim().slice(0, 100) || field.name;
    if (options.length) {
      // ACT: 选择器使用网关原始值，保留数字和字符串类型。
      return [{ type: "select", field: field.name, title, value: options.find(item => item === value) ?? (field.required ? options[0]! : ""), options: options.map(value => ({ label: String(value), value })) }];
    }
    const kind = field.type?.toLowerCase();
    if (kind === "boolean" || kind === "bool") return [{ type: "switch", field: field.name, title, value: typeof value === "boolean" ? value : field.required ? false : null }];
    if (kind === "number" || kind === "integer" || kind === "float") {
      return [{ type: "inputNumber", field: field.name, title, value: typeof value === "number" ? value : null, props: {
        ...(Number.isFinite(field.min) ? { min: field.min } : {}), ...(Number.isFinite(field.max) ? { max: field.max } : {}),
        ...(kind === "integer" ? { precision: 0 } : {}),
      } }];
    }
    if (kind === "string") return [{ type: "input", field: field.name, title, value: typeof value === "string" ? value : "" }];
    return [];
  });
}

export function projectAicciModel(entry: CatalogEntry): ProjectedModel | undefined {
  const type = aicciMediaType(entry.category, entry.endpoints?.submit?.path, entry.id);
  if (!type) return;
  const detailed = hasAicciContract(entry);
  const caps = entry.capabilities;
  const seedAudio = type === "audio" && entry.id === aicciSeedAudioModel;
  const fields = Array.isArray(entry.request?.fields) ? entry.request.fields.filter(field => typeof field?.name === "string"
    && (field.aliases === undefined || Array.isArray(field.aliases)) && (field.type === undefined || typeof field.type === "string")
    && (field.description === undefined || typeof field.description === "string")) : [];
  const mediaFields = fields.filter(field => !/^(?:bool(?:ean)?|number|integer|float)$/i.test(field.type ?? ""));
  const image = findField(mediaFields, imageNames);
  const upscale = type === "video" && entry.id === aicciVideoUpscaleModel;
  const video = findField(mediaFields, upscale ? [...videoNames, "file", "input"] : videoNames);
  const audio = findField(mediaFields, audioNames);
  const emotionAudio = audio?.name === "reference_audio" && findField(mediaFields, ["emotion_audio"]);
  const first = findField(fields, firstNames);
  const last = findField(fields, lastNames);
  const mixed = findField(fields, mixedNames);
  const refLimit = (value: unknown, field: CatalogField | undefined, frames?: number) => {
    const declared = limit(value);
    const fieldLimit = frames || slotLimit(field, entry.request?.sample);
    if (declared !== undefined && fieldLimit !== undefined) return Math.min(declared, fieldLimit);
    return declared ?? fieldLimit ?? (detailed && !mixed && !field ? 0 : undefined);
  };
  const referenceLimits = {
    image: refLimit(caps?.max_images ?? (seedAudio ? 1 : undefined), image, !image ? Number(Boolean(first)) + Number(Boolean(last)) : 0),
    video: refLimit(caps?.max_videos ?? (seedAudio ? 1 : undefined), video),
    audio: emotionAudio ? Math.min(limit(caps?.max_audios) ?? 2, 2) : refLimit(caps?.max_audios ?? (seedAudio ? 6 : undefined), audio),
    total: limit(caps?.max_references) ?? limit(caps?.max_total) ?? (!image && !video && !audio && !first && !last ? slotLimit(mixed, entry.request?.sample) : undefined),
  };
  const rules = detailed ? buildRules(fields, type, entry.request?.model_field) : undefined;
  if (rules && seedAudio && !findField(fields, ["duration"])) {
    rules.push({ type: "inputNumber", field: "duration", title: "生成时长（秒）", value: null, props: { min: 1, max: 360, precision: 0 } });
  }
  const declaration: ProjectedModel = {
    id: entry.id, label: catalogLabel(entry), type, ...(upscale ? { operation: "upscale" } : {}), catalogManaged: true, catalogDetails: detailed,
    ...(Object.values(referenceLimits).some(value => value !== undefined) ? { referenceLimits } : {}),
    ...(rules ? { rules } : {}),
  };
  const ratioField = findField(fields, ratioNames);
  const ratioEnums = strings(ratioField?.enum, mediaAspectRatioPattern);
  const ratios = ratioEnums.length ? ratioEnums : strings(caps?.aspect_ratios, mediaAspectRatioPattern);
  if (type === "image") {
    const size = strings(sizeNames.flatMap(name => {
      const options = findField(fields, [name])?.enum;
      return Array.isArray(options) ? options : [];
    }));
    return { ...declaration, imageSizes: size.length ? size : strings(caps?.resolutions), imageRatios: ratios };
  }
  if (type === "video") {
    const durationField = findField(fields, ["duration", "seconds", "duration_seconds"]);
    const duration = numbers(durationField?.enum);
    const min = durationField?.min;
    const max = durationField?.max;
    if (!duration.length && typeof min === "number" && typeof max === "number" && Number.isInteger(min) && Number.isInteger(max)
      && min > 0 && max >= min && max - min < 256) {
      for (let value = min; value <= max; value++) duration.push(value);
    }
    const resolutionField = findField(fields, ["resolution", "output_resolution", "target_resolution", "size"]);
    const resolution = strings(resolutionField?.const === undefined ? resolutionField?.enum : [resolutionField.const]);
    const matrix = caps?.duration_resolution_map ?? caps?.durationResolutionMap;
    const rows = Array.isArray(matrix) ? matrix.flatMap(item => {
      const row = object(item);
      const d = numbers(row?.duration ?? row?.durations);
      const r = strings(row?.resolution ?? row?.resolutions);
      const ratio = strings(row?.ratio ?? row?.aspect_ratios, mediaAspectRatioPattern);
      return d.length || r.length || ratio.length ? [{ duration: d, resolution: r, ratio }] : [];
    }) : [];
    const durations = duration.length ? duration : numbers(caps?.durations);
    const resolutions = resolution.length ? resolution : strings(caps?.resolutions);
    const map = rows.length ? rows : durations.length || resolutions.length || ratios.length
      ? [{ duration: durations, resolution: resolutions, ratio: ratios }] : [];
    const audioField = findField(fields, ["generate_audio"]);
    const audioMode = typeof audioField?.const === "boolean" ? audioField.const
      : Array.isArray(audioField?.enum) && audioField.enum.length === 1 && typeof audioField.enum[0] === "boolean" ? audioField.enum[0]
      : audioField ? "optional" as const : caps?.audio;
    if (upscale) {
      const minInputDuration = numbers([caps?.min_input_duration])[0];
      const sourceDurationNote = video?.description?.match(/最长\s*(\d+)\s*秒/);
      const maxInputDuration = numbers([caps?.max_input_duration ?? sourceDurationNote?.[1]])[0];
      const tier = findField(fields, ["tier"]);
      const tiers = strings(tier?.enum);
      const rows = Array.isArray(entry.pricing?.tiers) ? entry.pricing.tiers.flatMap(item => {
        const row = object(item);
        return row?.tier_type === "upscale" ? [row] : [];
      }) : [];
      const tierResolutions = tiers.map(value => [
        value, resolutions.filter(item => rows.some(row => row.quality === value && row.resolution === item)),
      ] as const);
      // ACT: 完整档位表是可用组合的依据。旧目录缺表时沿用声明的通用分辨率。
      const resolutionByTier = tierResolutions.length && tierResolutions.every(([, supported]) => supported.length)
        ? Object.fromEntries(tierResolutions) : undefined;
      return {
        ...declaration,
        referenceLimits: { image: 0, audio: 0, video: 1, total: 1 },
        upscaleOptions: {
          acceptsResolution: !!resolutionField && resolutionField.const === undefined,
          defaultResolution: strings([resolutionField?.default])[0],
          fixedResolution: strings([resolutionField?.const])[0],
          resolutionRequired: resolutionField?.required === true,
          ...(resolutionByTier ? { resolutionByTier, defaultTier: strings([tier?.default])[0] } : {}),
          minInputDuration,
          maxInputDuration,
        },
        durationResolutionMap: map,
      };
    }
    return { ...declaration, durationResolutionMap: map, mode: videoMode(caps, referenceLimits, [[image, referenceLimits.image], [video, referenceLimits.video], [audio, referenceLimits.audio]].some(([field, count]) => !!field && count === undefined), first, last, mixed), audio: audioMode };
  }
  return { ...declaration, ...(detailed ? { audioOptions: {
    languages: strings(findField(fields, ["language", "lang"])?.enum),
    sampleRates: numbers(findField(fields, ["sample_rate", "sampleRate"])?.enum),
    formats: strings(findField(fields, ["response_format", "format"])?.enum),
  } } : {}) };
}
