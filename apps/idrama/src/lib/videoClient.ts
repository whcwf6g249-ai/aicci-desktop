import type { RenderJob, StoryNode, StoryProject } from '../types';
import { loadImage } from './media';
import { composeVideoPrompt, referenceList } from './promptUtils';
import { serverBase, studioFetch } from './serverConfig';
import { resolveMediaUrl } from './storage';

export interface VideoChoice {
  modelId: string;
  modelName: string;
  durations: number[];
  resolutions: string[];
  matrix: { duration: number[]; resolution: string[]; ratio?: string[] }[];
  modes: (string | string[])[];
  maxImages?: number;
}

export interface VideoStatus extends VideoChoice {
  available: boolean;
  choices: VideoChoice[];
  quote: number | null;
  message: string;
}

export function videoOptions(model: VideoChoice | null, aspect: string, duration?: number) {
  const rows = (model?.matrix || []).filter(row => !row.ratio?.length || row.ratio.includes(aspect));
  const durations = [...new Set(rows.flatMap(row => row.duration))].sort((a, b) => a - b);
  const matched = duration === undefined ? undefined : durations.find(seconds => seconds >= duration);
  const resolutions = [...new Set(rows.filter(row => matched === undefined || row.duration.includes(matched)).flatMap(row => row.resolution))];
  return { durations, resolutions };
}

export interface VideoJob extends RenderJob {
  upstreamId?: string;
  promptSnapshot: string;
  uncertain: boolean;
  retryable: boolean;
  canResume?: boolean;
  result?: {
    mediaRef: string;
    durationMs?: number;
    width?: number;
    height?: number;
    hasAudio?: boolean;
  };
}

interface VideoRequest {
  id: string;
  nodeId: string;
  prompt: string;
  duration: number;
  modelId: string;
  resolution: string;
  firstFrame?: string;
  lastFrame?: string;
  aspect: StoryProject['aspect'];
  images: string[];
  generateAudio: boolean;
}

async function requestJson<T>(route: string, method = 'GET', payload?: unknown, timeout = 15000): Promise<T> {
  const response = await studioFetch(`${serverBase()}${route}`, {
    method,
    ...(payload === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
    signal: AbortSignal.timeout(timeout),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.message || body?.error || `导演台媒体请求失败（HTTP ${response.status}）`);
  return body as T;
}

function routeFor(projectId: string) {
  return `/api/projects/${encodeURIComponent(projectId)}/media-jobs`;
}

export function fetchVideoStatus(): Promise<VideoStatus> {
  return requestJson('/api/video/status');
}

export async function listVideoJobs(projectId: string): Promise<VideoJob[]> {
  return (await requestJson<{ jobs: VideoJob[] }>(routeFor(projectId))).jobs;
}

export async function cancelVideoJob(job: Pick<RenderJob, 'id' | 'projectId'>): Promise<VideoJob> {
  return (await requestJson<{ job: VideoJob }>(
    `${routeFor(job.projectId)}/${encodeURIComponent(job.id)}/cancel`, 'POST',
  )).job;
}

export async function resumeVideoJob(job: VideoJob): Promise<VideoJob> {
  return (await requestJson<{ job: VideoJob }>(
    `${routeFor(job.projectId)}/${encodeURIComponent(job.id)}/resume`, 'POST', {},
  )).job;
}

async function encodeReference(reference: string): Promise<string> {
  const url = await resolveMediaUrl(reference);
  if (!url) throw new Error('找不到视频参考图原文件');
  const image = await loadImage(url);
  const scale = Math.min(1, 720 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器无法转换视频参考图');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

function shotReferences(project: StoryProject, node: StoryNode) {
  if (node.videoMode === 'i2v_keyframe') return [];
  const framingImages = Number(Boolean(node.keyframeUrl)) + Number(Boolean(node.lastFrameUrl));
  return referenceList(project, node).filter((ref) =>
    ref.kind !== 'scene' || node.includeSceneAnchor,
  ).filter((ref) => Boolean(ref.url)).slice(0, 9 - framingImages);
}

export function videoPromptSnapshot(project: StoryProject, node: StoryNode): string {
  const references = shotReferences(project, node);
  const numbered = new Map(references.map((ref, i) => [ref.index, i + 1]));
  const parts = [
    composeVideoPrompt(project, node).replace(/（参考图(\d+)）/g, (_, index: string) => {
      const order = numbered.get(Number(index));
      return order ? `（参考图${order}）` : '';
    }),
  ];
  if (node.keyframeUrl) parts.push(`镜头起始构图见参考图${references.length + 1}`);
  if (node.lastFrameUrl) parts.push(`镜头结束构图见参考图${references.length + (node.keyframeUrl ? 2 : 1)}`);
  const lines = node.dialogue.filter((line) => line.text.trim()).map((line) => {
    const character = project.characters.find((item) => item.id === line.speakerId);
    return `${character?.name || '旁白'}：${line.text.trim()}`;
  });
  if (lines.length) parts.push(`对白：${lines.join('；')}`);
  return parts.join('。').trim();
}

export async function submitMediaJobs(project: StoryProject, jobs: RenderJob[], videoChoices: VideoChoice[]): Promise<VideoJob[]> {
  const encoded = new Map<string, Promise<string>>();
  const payload: (VideoRequest | Pick<RenderJob, 'id' | 'targetId' | 'nodeId' | 'lineId' | 'modelId' | 'type' | 'payload'>)[] = [];
  for (const job of jobs) {
    if (job.type !== 'node_video') {
      const { id, type, targetId, nodeId, lineId, modelId, payload: settings } = job;
      payload.push({ id, type, targetId, nodeId, lineId, modelId, payload: settings });
      continue;
    }
    const config = videoChoices.find(choice => choice.modelId === job.modelId);
    if (!config) throw new Error('所选视频模型不可用，请同步目录');
    const node = project.nodes.find((item) => item.id === job.nodeId);
    if (!node) throw new Error('找不到待生成的场次');
    const requestedDuration = job.payload?.durationSec ?? node.durationSec;
    const options = videoOptions(config, project.aspect, requestedDuration);
    const duration = options.durations.find(seconds => seconds >= requestedDuration);
    const resolution = options.resolutions.find(value => value === node.videoResolution)
      || options.resolutions.find(value => value === node.quality) || options.resolutions[0];
    if (!resolution || !options.resolutions.includes(resolution)) {
      throw new Error(`「${node.title}」的画幅、分辨率或时长不受当前视频模型支持`);
    }
    if (!duration) throw new Error(`「${node.title}」超过当前模型单段时长，请拆分场次或缩短镜头`);
    const allowReferences = config.modes.some(mode => mode !== 'text');
    const urls = allowReferences ? shotReferences(project, node).map((ref) => ref.url!) : [];
    const encode = (url: string) => {
      if (!encoded.has(url)) encoded.set(url, encodeReference(url));
      return encoded.get(url)!;
    };
    const [images, firstFrame, lastFrame] = await Promise.all([
      Promise.all(urls.map(encode)),
      allowReferences && node.keyframeUrl ? encode(node.keyframeUrl) : undefined,
      allowReferences && node.lastFrameUrl ? encode(node.lastFrameUrl) : undefined,
    ]);
    payload.push({
      id: job.id, nodeId: node.id, prompt: videoPromptSnapshot(project, node), modelId: config.modelId,
      duration, aspect: project.aspect, resolution, images, firstFrame, lastFrame, generateAudio: node.generateAudio,
    });
  }

  const projectRoute = `/api/projects/${encodeURIComponent(project.id)}`;
  try {
    await requestJson(projectRoute, 'PUT', project);
  } catch (err) {
    // 新版本可能已由自动保存写入，后端会按最新工程复核场次和预算。
    if (!(err instanceof Error) || err.message !== 'revision conflict') throw err;
  }
  const route = routeFor(project.id);
  try {
    return (await requestJson<{ jobs: VideoJob[] }>(route, 'POST', { jobs: payload }, 120000)).jobs;
  } catch (err) {
    // 若本机连接在返回响应前中断，用相同本地任务 ID 核对提交结果。
    const existing = await listVideoJobs(project.id).catch(() => []);
    const ids = new Set(jobs.map((job) => job.id));
    const confirmed = existing.filter((job) => ids.has(job.id));
    if (confirmed.length === jobs.length) return confirmed;
    throw err;
  }
}
