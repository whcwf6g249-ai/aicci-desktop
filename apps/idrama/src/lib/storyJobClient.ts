import type { IdeaPlanInput } from './adaptation/llmPlan';
import type { AdaptationPlan } from '../types/adaptation';
import { serverBase, studioFetch } from './serverConfig';
import type { StoryTask } from '../../shared/storyTasks.mjs';

export type StoryJobInput = IdeaPlanInput & { model?: string };

export interface StoryJob {
  id: string;
  status: 'queued' | 'running' | 'failed' | 'completed';
  stage: number;
  attempt: number;
  tasks?: StoryTask[];
  createdAt: number;
  progress: {
    startedAt: number;
    responseAt: number | null;
    httpStatus: number | null;
    throttledUntil?: number | null;
    firstOutputAt: number | null;
    lastOutputAt: number | null;
    contentChars: number;
    reasoningChars: number;
    preview: string;
  } | null;
  error: { code: string; message: string } | null;
  result: { plan: AdaptationPlan; model: string; requestedModel: string; totalTokens: number } | null;
}

export class StoryRequestError extends Error {
  constructor(message: string, readonly code: string, readonly status: number) {
    super(message);
  }
}

export function getStoryJob(id: string, signal: AbortSignal) {
  return requestJob(id, '', 'GET', signal);
}

export function startStoryJob(id: string, input: StoryJobInput, signal: AbortSignal, source: { docName: string; images: string[] }) {
  return requestJob(id, '', 'PUT', signal, { ...input, source });
}

export function resumeStoryJob(id: string, attempt: number) {
  return requestJob(id, '/resume', 'POST', new AbortController().signal, { attempt });
}

async function requestJob(id: string, suffix: string, method: string, signal: AbortSignal, payload?: object): Promise<StoryJob> {
  const timeout = new AbortController();
  const abort = () => timeout.abort();
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = window.setTimeout(abort, 8000);

  try {
    const res = await studioFetch(`${serverBase()}/api/llm/story-jobs/${encodeURIComponent(id)}${suffix}`, {
      method,
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      cache: 'no-store',
      signal: timeout.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new StoryRequestError(data?.message || `剧本任务接口返回 HTTP ${res.status}`, data?.error || 'STORY_HTTP_ERROR', res.status);
    }
    if (data?.id !== id || typeof data?.status !== 'string') {
      throw new StoryRequestError('当前后端没有返回剧本任务数据，请确认前后端已同时更新', 'STORY_BAD_RESPONSE', 0);
    }
    return data as StoryJob;
  } catch (err) {
    if (err instanceof StoryRequestError) throw err;
    throw new StoryRequestError('暂时无法读取后台任务状态', 'STORY_CONNECTION', 0);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export async function getCurrentStoryRun(signal: AbortSignal) {
  const response = await studioFetch(`${serverBase()}/api/llm/story-jobs/current`, { signal });
  if (!response.ok) return null;
  const data = await response.json();
  return data.run as { id: string; input: StoryJobInput; docName: string; images: string[]; acknowledged: true } | null;
}

export async function clearCurrentStoryRun(id: string) {
  await studioFetch(`${serverBase()}/api/llm/story-jobs/current`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
    signal: AbortSignal.timeout(6000),
  });
}
