import type { JobType, ModelInfo, ModelModality, ModelSlots, Quality, StoryProject } from '../types';

const healthy = (n = 12): ModelInfo['health'] => Array.from({ length: n }, () => 'healthy' as const);
const mixed = (pattern: Array<ModelInfo['health'][number]>, n = 12): ModelInfo['health'] =>
  Array.from({ length: n }, (_, i) => pattern[i % pattern.length]);

export const MODEL_CATALOG: ModelInfo[] = [
  /* ------------------------------- 视频 ------------------------------- */
  {
    id: 'seedance-2.5-fast',
    name: 'Seedance 2.5 Fast',
    family: 'Seedance 2.5',
    modality: 'video',
    channel: '官渠',
    recommended: true,
    successRate: 99.2,
    latencyMs: 2400,
    priceLabel: '¥0.80/秒',
    priceUnit: '秒',
    price: 0.8,
    health: healthy(),
    capabilities: ['多图参考锁定', '原生有声对白', '多镜快切', '16:9 / 9:16'],
    paramsCount: 14,
    supportsReferenceImages: true,
    supportsNativeAudio: true,
    maxDurationSec: 15,
    durations: [5, 8, 10, 12, 15],
    qualities: ['480p', '720p', '1080p'],
  },
  {
    id: 'seedance-2.0-pro',
    name: 'Seedance 2.0 Pro',
    family: 'Seedance 2.0',
    modality: 'video',
    channel: '官渠',
    recommended: true,
    successRate: 98.1,
    latencyMs: 3200,
    priceLabel: '¥1.20/秒',
    priceUnit: '秒',
    price: 1.2,
    health: mixed(['healthy', 'healthy', 'degraded']),
    capabilities: ['多主体锁定', '长镜头 30s', '原生音效', '运动幅度控制'],
    paramsCount: 18,
    supportsReferenceImages: true,
    supportsNativeAudio: true,
    maxDurationSec: 30,
    durations: [5, 8, 10, 15, 20, 25, 30],
    qualities: ['720p', '1080p'],
  },
  {
    id: 'kling-2.6',
    name: 'Kling 2.6',
    family: 'Kling',
    modality: 'video',
    channel: 'AC',
    successRate: 96.4,
    latencyMs: 4100,
    priceLabel: '¥1.50/秒',
    priceUnit: '秒',
    price: 1.5,
    health: mixed(['healthy', 'degraded', 'healthy', 'healthy']),
    capabilities: ['首尾帧过渡', '运镜控制', '人物一致性'],
    paramsCount: 12,
    supportsReferenceImages: true,
    supportsNativeAudio: false,
    maxDurationSec: 10,
    durations: [5, 8, 10],
    qualities: ['480p', '720p', '1080p'],
  },
  {
    id: 'hailuo-02',
    name: 'Hailuo 02',
    family: 'Hailuo',
    modality: 'video',
    channel: 'AD',
    successRate: 94.8,
    latencyMs: 3600,
    priceLabel: '¥0.90/秒',
    priceUnit: '秒',
    price: 0.9,
    health: mixed(['healthy', 'healthy', 'unknown', 'degraded']),
    capabilities: ['图生视频', '首帧锁定', '高动态'],
    paramsCount: 9,
    supportsReferenceImages: false,
    supportsNativeAudio: false,
    maxDurationSec: 10,
    durations: [5, 8, 10],
    qualities: ['720p', '1080p'],
  },
  {
    id: 'wan-2.5-fast',
    name: 'Wan 2.5 Fast',
    family: 'Wan',
    modality: 'video',
    channel: 'TT',
    successRate: 91.2,
    latencyMs: 2200,
    priceLabel: '¥0.60/秒',
    priceUnit: '秒',
    price: 0.6,
    health: mixed(['healthy', 'degraded', 'degraded', 'healthy']),
    capabilities: ['极速出片', '图生视频', '低成本走戏'],
    paramsCount: 7,
    supportsReferenceImages: false,
    supportsNativeAudio: false,
    maxDurationSec: 8,
    durations: [5, 8],
    qualities: ['480p', '720p'],
  },

  /* ------------------------------- 生图 ------------------------------- */
  {
    id: 'seedream-4',
    name: 'Seedream 4',
    family: 'Seedream',
    modality: 'image',
    channel: '官渠',
    recommended: true,
    successRate: 99.6,
    latencyMs: 1600,
    priceLabel: '¥0.25/次',
    priceUnit: '次',
    price: 0.25,
    health: healthy(),
    capabilities: ['多参考图垫图', '人物一致性', '2K / 4K', '海报排版'],
    paramsCount: 10,
    supportsReferenceImages: true,
  },
  {
    id: 'image-2.5-plus',
    name: 'Image 2.5+',
    family: 'Image',
    modality: 'image',
    channel: '官渠',
    recommended: true,
    successRate: 98.8,
    latencyMs: 1900,
    priceLabel: '¥0.18/次',
    priceUnit: '次',
    price: 0.18,
    health: mixed(['healthy', 'healthy', 'healthy', 'degraded']),
    capabilities: ['写实质感', '多参考图', '快速出图'],
    paramsCount: 8,
    supportsReferenceImages: true,
  },
  {
    id: 'flux-1.1-pro',
    name: 'FLUX 1.1 Pro',
    family: 'FLUX',
    modality: 'image',
    channel: 'AC',
    successRate: 96.2,
    latencyMs: 2600,
    priceLabel: '¥0.40/次',
    priceUnit: '次',
    price: 0.4,
    health: mixed(['healthy', 'degraded', 'healthy', 'unknown']),
    capabilities: ['电影光影', '高细节纹理', '构图控制'],
    paramsCount: 6,
    supportsReferenceImages: true,
  },
  {
    id: 'gpt-image-1',
    name: 'GPT Image 1',
    family: 'GPT 系列',
    modality: 'image',
    channel: 'VG',
    successRate: 97.5,
    latencyMs: 3400,
    priceLabel: '¥0.50/次',
    priceUnit: '次',
    price: 0.5,
    health: mixed(['healthy', 'healthy', 'unhealthy', 'healthy']),
    capabilities: ['语义理解强', '文字海报', '多图编辑'],
    paramsCount: 5,
    supportsReferenceImages: true,
  },

  /* ------------------------------- 对话 ------------------------------- */
  {
    id: 'ak-gpt-6.2-sol',
    name: 'GPT-6.2 Sol',
    family: 'GPT 系列',
    modality: 'chat',
    channel: '网关直连',
    recommended: true,
    live: true,
    successRate: 100,
    latencyMs: 0,
    priceLabel: '按上游用量计费',
    priceUnit: '千token',
    price: 0,
    health: Array.from({ length: 12 }, () => 'unknown' as const),
    capabilities: ['非推理直出', '结构稳定', '实测 34s 完成'],
    paramsCount: 7,
  },
  {
    id: 'ak-kimi-k3',
    name: 'Kimi K3',
    family: 'Kimi 系列',
    modality: 'chat',
    channel: '网关直连',
    recommended: false,
    live: true,
    successRate: 100,
    latencyMs: 0,
    priceLabel: '按上游用量计费',
    priceUnit: '千token',
    price: 0,
    health: Array.from({ length: 12 }, () => 'unknown' as const),
    capabilities: ['长上下文', '结构稳定', '偶有推理停顿'],
    paramsCount: 6,
  },
  {
    id: 'ak-deepseek-v4-pro',
    name: 'DeepSeek V4 Pro',
    family: 'DeepSeek 系列',
    modality: 'chat',
    channel: '网关直连',
    recommended: false,
    live: true,
    successRate: 100,
    latencyMs: 0,
    priceLabel: '按上游用量计费',
    priceUnit: '千token',
    price: 0,
    health: Array.from({ length: 12 }, () => 'unknown' as const),
    capabilities: ['结构化 JSON', '长任务可能超时'],
    paramsCount: 8,
  },
  {
    id: 'ak-val-gpt-6-sol',
    name: 'GPT-6 Sol',
    family: 'GPT 系列',
    modality: 'chat',
    channel: '网关直连',
    live: true,
    successRate: 100,
    latencyMs: 0,
    priceLabel: '按上游用量计费',
    priceUnit: '千token',
    price: 0,
    health: Array.from({ length: 12 }, () => 'unknown' as const),
    capabilities: ['多语言', '通道不稳定'],
    paramsCount: 7,
  },

  /* ------------------------------- 语音 ------------------------------- */
  {
    id: 'indextts-2',
    name: 'IndexTTS-2',
    family: 'IndexTTS',
    modality: 'audio',
    channel: '官渠',
    recommended: true,
    successRate: 99.1,
    latencyMs: 1500,
    priceLabel: '¥0.02/百字',
    priceUnit: '次',
    price: 0.02,
    health: healthy(),
    capabilities: ['零样本克隆', '八维情绪向量', '双参考音频', '5~10s 干音'],
    paramsCount: 12,
  },
  {
    id: 'openai-tts',
    name: 'OpenAI Speech',
    family: 'GPT 系列',
    modality: 'audio',
    channel: 'VG',
    successRate: 98.6,
    latencyMs: 900,
    priceLabel: '¥0.03/百字',
    priceUnit: '次',
    price: 0.03,
    health: mixed(['healthy', 'healthy', 'healthy', 'degraded']),
    capabilities: ['标准声线', '低延迟', '多语言'],
    paramsCount: 5,
  },
  {
    id: 'suno-v5',
    name: 'Suno v5',
    family: 'Suno',
    modality: 'audio',
    channel: '官渠',
    recommended: true,
    successRate: 97.9,
    latencyMs: 6800,
    priceLabel: '¥0.50/次',
    priceUnit: '次',
    price: 0.5,
    health: mixed(['healthy', 'healthy', 'degraded', 'healthy']),
    capabilities: ['纯音乐伴奏', '电影配器', '曲风标签', '60~110s'],
    paramsCount: 9,
  },
  {
    id: 'udio-music',
    name: 'Udio Music',
    family: 'Udio',
    modality: 'audio',
    channel: 'AC',
    successRate: 94.3,
    latencyMs: 8200,
    priceLabel: '¥0.42/次',
    priceUnit: '次',
    price: 0.42,
    health: mixed(['healthy', 'degraded', 'unhealthy', 'healthy']),
    capabilities: ['氛围铺底', '循环片段', '低成本'],
    paramsCount: 6,
  },
];

export const MODEL_MAP: Record<string, ModelInfo> = Object.fromEntries(
  MODEL_CATALOG.map((m) => [m.id, m]),
);

export function getModel(id: string | undefined, fallbackModality?: ModelModality): ModelInfo {
  const found = id ? MODEL_MAP[id] : undefined;
  if (found) return found;
  const pick = MODEL_CATALOG.find((m) => m.modality === fallbackModality) || MODEL_CATALOG[0];
  return pick;
}

export function modelsByModality(modality?: ModelModality): ModelInfo[] {
  if (!modality) return MODEL_CATALOG;
  return MODEL_CATALOG.filter((m) => m.modality === modality);
}

export const MODEL_SLOTS: Array<{
  key: keyof ModelSlots;
  title: string;
  modality: ModelModality;
  desc: string;
  bindLabel: string;
  boundLabel: string;
}> = [
  {
    key: 'videoModel',
    title: 'R2V / I2V 动态视频',
    modality: 'video',
    desc: '统管单场视频生成、1~4 连抽与 Step 4 分幕批量视频流渲染',
    bindLabel: '设为默认视频',
    boundLabel: '✓ 默认视频',
  },
  {
    key: 'imageModel',
    title: '角色 / 分镜 / 海报',
    modality: 'image',
    desc: '统管角色定妆照、场景基准图、场次首尾帧与剧集海报',
    bindLabel: '设为默认生图',
    boundLabel: '✓ 默认生图',
  },
  {
    key: 'chatModel',
    title: '编剧 / AI 审讯',
    modality: 'chat',
    desc: '统管一句话裂变、长剧本拆解、拓扑扩写与实时角色扮演',
    bindLabel: '设为默认编剧',
    boundLabel: '✓ 默认编剧',
  },
  {
    key: 'ttsModel',
    title: '角色情绪配音',
    modality: 'audio',
    desc: '统管声线试听、逐句台词合成与 Step 3 全幕批量配音',
    bindLabel: '设为配音',
    boundLabel: '✓ 默认配音',
  },
  {
    key: 'musicModel',
    title: '场景氛围配乐',
    modality: 'audio',
    desc: '统管实景空间电影纯音乐背景配乐（Suno / Udio）',
    bindLabel: '设为配乐',
    boundLabel: '✓ 默认配乐',
  },
];

export function quoteJob(input: {
  type: JobType;
  model: ModelInfo;
  durationSec?: number;
  count?: number;
  quality?: Quality;
  textLength?: number;
}): number {
  const qualityFactor = input.quality === '480p' ? 0.55 : input.quality === '1080p' ? 1.75 : 1;
  const count = Math.max(1, input.count || 1);
  switch (input.type) {
    case 'node_video':
      return round2(input.model.price * Math.max(1, input.durationSec || 5) * qualityFactor);
    case 'node_keyframe':
    case 'character_image':
    case 'scene_image':
    case 'project_poster_vertical':
    case 'project_poster_card':
      return round2(input.model.price * count * (input.type.includes('poster') ? 1 : qualityFactor));
    case 'node_tts':
      return round2(input.model.price * Math.max(1, Math.ceil((input.textLength || 20) / 100)));
    case 'scene_bgm':
      return round2(input.model.price);
    default:
      return round2(input.model.price);
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function estimatePipelineCost(
  project: StoryProject,
  nodes: StoryProject['nodes'],
  scope: 'keyframe' | 'video',
): number {
  if (scope === 'keyframe') {
    const imageModel = getModel(project.defaults.imageModel, 'image');
    const keyframe = nodes.reduce(
      (sum, n) => sum + quoteJob({ type: 'node_keyframe', model: imageModel, quality: n.quality }),
      0,
    );
    const ttsModel = getModel(project.defaults.ttsModel, 'audio');
    const tts = nodes.reduce((sum, n) => {
      const chars = n.dialogue.reduce((s, d) => s + d.text.length, 0);
      return sum + (chars ? quoteJob({ type: 'node_tts', model: ttsModel, textLength: chars }) : 0);
    }, 0);
    return round2(keyframe + tts);
  }
  const videoModel = getModel(project.defaults.videoModel, 'video');
  return round2(
    nodes.reduce(
      (sum, n) =>
        sum +
        quoteJob({
          type: 'node_video',
          model: videoModel,
          durationSec: n.durationSec,
          quality: n.quality,
        }),
      0,
    ),
  );
}

export function isModelHealthy(model: ModelInfo): boolean {
  return model.successRate >= 60;
}

export function modelStatusText(model: ModelInfo): string {
  if (!isModelHealthy(model)) return '通道维护';
  if (model.successRate >= 98) return `${model.successRate.toFixed(1)}% 可用`;
  return `${model.successRate.toFixed(1)}% 可用`;
}
