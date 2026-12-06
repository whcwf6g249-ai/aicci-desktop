import { createContext, useContext } from 'react';
import type { JobType, RenderJob } from '../types';
import type { VideoStatus } from '../lib/videoClient';

export interface EnqueueInput {
  type: JobType;
  targetId: string;
  targetLabel: string;
  nodeId?: string;
  lineId?: string;
  modelId?: string;
  payload?: RenderJob['payload'];
}

export interface EnqueueResult {
  ok: boolean;
  jobs: RenderJob[];
  error?: string;
  total: number;
}

export interface RenderQueueContextValue {
  jobs: RenderJob[];
  activeCount: number;
  videoStatus: VideoStatus | null;
  enqueue: (input: EnqueueInput) => EnqueueResult;
  enqueueMany: (inputs: EnqueueInput[]) => EnqueueResult;
  quoteFor: (input: EnqueueInput) => number;
  inFlightQuoted: number;
  cancelJob: (jobId: string) => void;
  retryJob: (jobId: string) => void;
  retryAllFailed: () => void;
  cancelAll: () => void;
  clearFinished: () => void;
}

export const RenderQueueContext = createContext<RenderQueueContextValue | null>(null);

export function useRenderQueue(): RenderQueueContextValue {
  const ctx = useContext(RenderQueueContext);
  if (!ctx) throw new Error('useRenderQueue 必须在 RenderQueueProvider 内使用');
  return ctx;
}
