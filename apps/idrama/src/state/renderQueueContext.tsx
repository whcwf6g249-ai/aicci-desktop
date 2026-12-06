import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JobQuote, JobType, RenderJob, StoryProject } from '../types';
import { uid } from '../lib/ids';
import { getModel, quoteJob } from '../data/models';
import { useStudio } from './studioContext';
import {
  generateCharacterDataUrl,
  generateKeyframeDataUrl,
  generatePosterDataUrl,
  generateSceneDataUrl,
  synthesizeBgmWav,
} from '../lib/media';
import { putResource } from '../lib/storage';
import { cancelVideoJob, fetchVideoStatus, listVideoJobs, resumeVideoJob, submitVideoJobs, videoPromptSnapshot, type VideoJob, type VideoStatus } from '../lib/videoClient';
import { RenderQueueContext, type EnqueueInput, type EnqueueResult, type RenderQueueContextValue } from './renderQueueStore';

const MAX_ACTIVE = 6;
const MAX_KEEP = 40;

export function RenderQueueProvider({ children }: { children: React.ReactNode }) {
  const { project, mutate, addCost, toast, projectId } = useStudio();
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [videoCatalog, setVideoCatalog] = useState<VideoStatus | null>(null);
  const videoStatus = useMemo(() => {
    if (!videoCatalog) return null;
    const selected = videoCatalog.choices.find(item => item.modelId === project?.videoModelId);
    if (selected) return { ...videoCatalog, ...selected };
    if (project?.videoModelId) return { ...videoCatalog, available: false, message: '之前选择的视频模型已不可用，请重新选择' };
    return videoCatalog;
  }, [videoCatalog, project?.videoModelId]);
  const hiddenVideoJobs = useRef(new Set<string>());
  const appliedVideoJobs = useRef(new Set<string>());
  const jobsRef = useRef<RenderJob[]>([]);
  const projectRef = useRef<StoryProject | null>(project);
  const finalizingRef = useRef<Set<string>>(new Set());
  const lastProjectIdRef = useRef<string | null>(null);

  useEffect(() => {
    projectRef.current = project;
  }, [project]);
  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  useEffect(() => {
    if (lastProjectIdRef.current !== projectId) {
      lastProjectIdRef.current = projectId;
      setJobs([]);
      jobsRef.current = [];
      finalizingRef.current.clear();
      hiddenVideoJobs.current.clear();
      appliedVideoJobs.current.clear();
    }
  }, [projectId]);

  const mergeVideoJobs = useCallback((id: string, remote: VideoJob[]) => {
    const current = projectRef.current;
    if (current?.id !== id) return;

    setJobs((previous) => {
      const changed = remote.filter((job) => !hiddenVideoJobs.current.has(job.id) &&
        !previous.some((item) => item.id === job.id && 'uncertain' in item &&
          (item.updatedAt > job.updatedAt || (item.updatedAt === job.updatedAt && item.status === job.status))));
      if (!changed.length) return previous;
      const merged = new Map(previous.map((job) => [job.id, job]));
      for (const job of changed) merged.set(job.id, job);
      return [...merged.values()].sort((a, b) => a.createdAt - b.createdAt);
    });

    const completed = remote.filter((job) => job.result && !appliedVideoJobs.current.has(job.id) &&
      current.nodes.some((node) => node.id === job.nodeId &&
        !node.appliedVideoJobIds?.includes(job.id) && !node.takes.some((take) => take.id === job.id)));
    if (!completed.length) return;
    for (const job of completed) appliedVideoJobs.current.add(job.id);
    mutate((draft) => {
      if (draft.id !== id) return;
      for (const job of completed) {
        const node = draft.nodes.find((item) => item.id === job.nodeId);
        const result = job.result!;
        if (!node || node.appliedVideoJobIds?.includes(job.id) || node.takes.some((take) => take.id === job.id)) continue;
        node.appliedVideoJobIds = [...(node.appliedVideoJobIds || []), job.id];
        node.takes.unshift({
          id: job.id, kind: 'video', url: result.mediaRef, thumbnailUrl: node.keyframeUrl,
          model: job.modelId, createdAt: job.updatedAt, durationMs: result.durationMs, promptSnapshot: job.promptSnapshot,
          hasNativeAudio: result.hasAudio,
        });
        if (!node.videoUrl && videoPromptSnapshot(draft, node) === job.promptSnapshot) {
          node.videoUrl = result.mediaRef;
          node.videoProducedModel = job.modelId;
          node.videoHasNativeAudio = result.hasAudio;
          node.durationSec = result.durationMs / 1000;
        }
      }
    }, { history: false });
  }, [mutate]);

  useEffect(() => {
    if (!projectId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      const [status, remote] = await Promise.all([fetchVideoStatus().catch(() => null), listVideoJobs(projectId!).catch(() => [])]);
      if (!live) return;
      setVideoCatalog((previous) => JSON.stringify(previous) === JSON.stringify(status) ? previous : status);
      mergeVideoJobs(projectId!, remote);
      timer = setTimeout(poll, 2500);
    }
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [projectId, mergeVideoJobs]);

  const resolveModel = useCallback((input: EnqueueInput) => {
    const modality =
      input.type === 'node_video'
        ? 'video'
        : input.type === 'node_tts'
          ? 'audio'
          : input.type === 'scene_bgm'
            ? 'audio'
            : 'image';
    let model = getModel(input.modelId, modality);
    if (model.modality !== modality) model = getModel(undefined, modality);
    if (model.successRate < 60) {
      const healthy = getModel(undefined, modality);
      model = healthy;
    }
    return model;
  }, []);

  const quoteFor = useCallback(
    (input: EnqueueInput) => {
      if (input.type === 'node_video') return videoStatus?.quote || 0;
      const model = resolveModel(input);
      const node = projectRef.current?.nodes.find((n) => n.id === input.nodeId);
      const line = node?.dialogue.find((l) => l.id === input.lineId);
      return quoteJob({
        type: input.type,
        model,
        durationSec: input.payload?.durationSec ?? node?.durationSec,
        count: input.payload?.count ?? 1,
        quality: input.payload?.quality ?? node?.quality,
        textLength: line?.text.length ?? node?.dialogue.reduce((s, d) => s + d.text.length, 0),
      });
    },
    [resolveModel, videoStatus?.quote],
  );

  const inFlightQuoted = useMemo(
    () =>
      jobs
        .filter((j) => ['queued', 'submitting', 'polling', 'downloading'].includes(j.status))
        .reduce((sum, j) => sum + j.quoted, 0),
    [jobs],
  );

  const enqueueMany = useCallback(
    (inputs: EnqueueInput[]): EnqueueResult => {
      const current = projectRef.current;
      if (!current) return { ok: false, jobs: [], total: 0, error: '工程未加载' };
      if (!inputs.length) return { ok: false, jobs: [], total: 0, error: '没有待提交的生成任务' };
      const wantsVideo = inputs.some((input) => input.type === 'node_video');
      if (wantsVideo && !videoStatus?.available) {
        return { ok: false, jobs: [], total: 0, error: videoStatus?.message || '请在 AICCI 设置中配置统一 API 密钥并选择可用模型' };
      }
      const pendingInFlight = jobsRef.current
        .filter((j) => ['queued', 'submitting', 'polling', 'downloading'].includes(j.status))
        .reduce((sum, j) => sum + j.quoted, 0);
      const prepared = inputs.map((input) => {
        const model = resolveModel(input);
        const quoted = quoteFor(input);
        return { input, model, quoted };
      });
      const total = Math.round(prepared.reduce((sum, p) => sum + p.quoted, 0) * 100) / 100;
      if (current.budgetCap > 0 && current.spent + pendingInFlight + total > current.budgetCap + 0.0001) {
        return {
          ok: false,
          jobs: [],
          total,
          error: `预计费用 ¥${total.toFixed(2)} 超出当前互动剧预算上限（已耗 ¥${current.spent.toFixed(2)} + 在途 ¥${pendingInFlight.toFixed(2)}）。请先调高预算上限后再提交。`,
        };
      }
      const now = Date.now();
      const batchId = prepared.length > 1 ? uid('batch') : undefined;
      const created: RenderJob[] = prepared.map(({ input, model, quoted }) => ({
        id: uid('job'),
        projectId: current.id,
        type: input.type,
        status: input.type === 'node_video' ? 'submitting' : 'queued',
        progress: 0,
        modelId: input.type === 'node_video' ? videoStatus!.modelId : model.id,
        modelName: input.type === 'node_video' ? videoStatus!.modelName : model.name,
        targetId: input.targetId,
        targetLabel: input.targetLabel,
        nodeId: input.nodeId,
        lineId: input.lineId,
        quoted,
        attempts: 1,
        createdAt: now,
        updatedAt: now,
        batchId,
        payload: input.payload,
      }));
      setJobs((prev) => [
        ...prev.filter((job) => !['completed', 'cancelled'].includes(job.status)),
        ...prev.filter((job) => ['completed', 'cancelled'].includes(job.status)).slice(-MAX_KEEP),
        ...created,
      ]);
      jobsRef.current = [...jobsRef.current, ...created];
      if (wantsVideo && videoStatus) {
        const batch = created.filter((job) => job.type === 'node_video');
        void submitVideoJobs(current, batch, videoStatus).then((result) => mergeVideoJobs(current.id, result)).catch((err) => {
          if (projectRef.current?.id !== current.id) return;
          const ids = new Set(batch.map((job) => job.id));
          const message = err instanceof Error ? err.message : '视频任务提交失败';
          setJobs((prev) => prev.map((job) => ids.has(job.id) && job.status === 'submitting'
            ? { ...job, status: 'failed', updatedAt: Date.now(), error: message, retryable: false }
            : job));
          toast(message, 'error');
        });
      }
      return { ok: true, jobs: created, total };
    },
    [quoteFor, resolveModel, mergeVideoJobs, videoStatus, toast],
  );

  const enqueue = useCallback(
    (input: EnqueueInput) => enqueueMany([input]),
    [enqueueMany],
  );

  const cancelJob = useCallback((jobId: string) => {
    const job = jobsRef.current.find((item) => item.id === jobId);
    if (job?.type === 'node_video') {
      if (job.status !== 'queued' && job.status !== 'polling') return;
      void cancelVideoJob(job as VideoJob).then((result) => mergeVideoJobs(job.projectId, [result]))
        .catch((err) => toast(err.message, 'warning'));
      return;
    }
    setJobs((prev) => prev.map((item) =>
      item.id === jobId && ['queued', 'submitting', 'polling', 'downloading'].includes(item.status)
        ? { ...item, status: 'cancelled', updatedAt: Date.now() } : item,
    ));
  }, [mergeVideoJobs, toast]);

  const retryJob = useCallback(
    (jobId: string) => {
      const job = jobsRef.current.find((j) => j.id === jobId);
      if (!job) return;
      const video = job as VideoJob;
      if (job.type === 'node_video' && video.canResume) {
        void resumeVideoJob(video).then((result) => mergeVideoJobs(job.projectId, [result]))
          .catch((err) => toast(err.message, 'warning'));
        return;
      }
      if (job.type === 'node_video' && video.retryable === false) return;
      const result = enqueueMany([
        {
          type: job.type,
          targetId: job.targetId,
          targetLabel: job.targetLabel,
          nodeId: job.nodeId,
          lineId: job.lineId,
          modelId: job.modelId,
          payload: job.payload,
        },
      ]);
      if (!result.ok) {
        toast(result.error || '重试失败', 'error');
        return;
      }
      if (job.type === 'node_video') hiddenVideoJobs.current.add(jobId);
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      toast('已签发全新幂等凭证并重新入队', 'success');
    },
    [enqueueMany, toast, mergeVideoJobs],
  );

  const retryAllFailed = useCallback(() => {
    const failed = jobsRef.current.filter((j) => j.status === 'failed' && j.retryable !== false).slice(0, 8);
    failed.forEach((job) => retryJob(job.id));
  }, [retryJob]);

  const cancelAll = useCallback(() => {
    for (const job of jobsRef.current) {
      if (['queued', 'submitting', 'polling', 'downloading'].includes(job.status)) cancelJob(job.id);
    }
  }, [cancelJob]);

  const clearFinished = useCallback(() => {
    const finished = jobsRef.current.filter((job) => ['completed', 'cancelled'].includes(job.status));
    for (const job of finished) {
      if (job.type === 'node_video') hiddenVideoJobs.current.add(job.id);
    }
    setJobs((prev) => prev.filter((job) => !['completed', 'cancelled'].includes(job.status)));
  }, []);

  const finalizeJob = useCallback(
    async (job: RenderJob) => {
      if (finalizingRef.current.has(job.id)) return;
      finalizingRef.current.add(job.id);
      const projectNow = projectRef.current;
      const node = projectNow?.nodes.find((n) => n.id === job.nodeId);
      try {
        if (!projectNow) return;
        if (job.type === 'node_keyframe' && node) {
          const seed = `${projectNow.id}-${node.id}-${job.id}`;
          const chars = node.characterIds
            .map((id) => projectNow.characters.find((c) => c.id === id)?.name)
            .filter(Boolean) as string[];
          const url = generateKeyframeDataUrl({
            seed,
            aspect: projectNow.aspect,
            title: node.title,
            characters: chars,
            shotType: node.shotType,
          });
          mutate((draft) => {
            const target = draft.nodes.find((n) => n.id === node.id);
            if (!target) return;
            target.keyframeUrl = url;
            target.producedModel = job.modelId;
            target.takes = [
              { id: uid('take'), kind: 'keyframe' as const, url, createdAt: Date.now(), model: job.modelId },
              ...target.takes,
            ].slice(0, 24);
          }, { history: false });
        } else if (job.type === 'node_tts' && node) {
          const line = job.lineId
            ? node.dialogue.find((l) => l.id === job.lineId)
            : node.dialogue[0];
          if (line) {
            const duration = Math.max(1200, Math.round((line.text.length / 4.2) * 1000));
            mutate((draft) => {
              const target = draft.nodes.find((n) => n.id === node.id);
              const targetLine = target?.dialogue.find((l) => l.id === line.id);
              if (!target || !targetLine) return;
              let cursor = 300;
              for (const l of target.dialogue) {
                l.durationMs = Math.max(1200, Math.round((l.text.length / 4.2) * 1000));
                l.startMs = cursor;
                l.endMs = cursor + l.durationMs;
                l.ttsReady = true;
                cursor = l.endMs + 180;
              }
              target.takes = [
                {
                  id: uid('take'),
                  kind: 'tts' as const,
                  url: '',
                  createdAt: Date.now(),
                  model: job.modelId,
                  lineId: line.id,
                  promptSnapshot: line.text,
                  durationMs: duration,
                },
                ...target.takes,
              ].slice(0, 30);
            }, { history: false });
          }
        } else if (job.type === 'character_image') {
          const character = projectNow.characters.find((c) => c.id === job.targetId);
          if (character) {
            const url = generateCharacterDataUrl(character.name, `${character.id}-${job.id}`);
            mutate((draft) => {
              const target = draft.characters.find((c) => c.id === character.id);
              if (!target) return;
              target.avatarUrl = url;
              target.referenceImageUrls = [url, ...target.referenceImageUrls.filter((u) => u !== url)].slice(0, 4);
              target.takeImageUrls = [url, ...(target.takeImageUrls || [])].slice(0, 12);
            }, { history: false });
          }
        } else if (job.type === 'scene_image') {
          const scene = projectNow.scenes.find((s) => s.id === job.targetId);
          if (scene) {
            const url = generateSceneDataUrl(scene.name, `${scene.id}-${job.id}`, projectNow.aspect);
            mutate((draft) => {
              const target = draft.scenes.find((s) => s.id === scene.id);
              if (!target) return;
              target.referenceImageUrl = url;
              target.takeImageUrls = [url, ...(target.takeImageUrls || [])].slice(0, 12);
            }, { history: false });
          }
        } else if (job.type === 'scene_bgm') {
          const scene = projectNow.scenes.find((s) => s.id === job.targetId);
          if (scene) {
            const blob = synthesizeBgmWav(`${scene.id}-${job.id}`, 8);
            const ref = await putResource(blob);
            mutate((draft) => {
              const target = draft.scenes.find((s) => s.id === scene.id);
              if (target) target.bgmUrl = ref;
            }, { history: false });
          }
        } else if (job.type === 'project_poster_vertical') {
          const url = generatePosterDataUrl(projectNow.title, projectNow.genre, `${projectNow.id}-${job.id}`, 'vertical');
          mutate((draft) => {
            draft.posterVerticalUrl = url;
          }, { history: false });
        } else if (job.type === 'project_poster_card') {
          const url = generatePosterDataUrl(projectNow.title, projectNow.genre, `${projectNow.id}-${job.id}`, 'card');
          mutate((draft) => {
            draft.posterCardUrl = url;
          }, { history: false });
        }
        addCost(job.quoted);
        setJobs((prev) =>
          prev.map((j) => (j.id === job.id ? { ...j, status: 'completed', progress: 100, updatedAt: Date.now() } : j)),
        );
      } catch (err) {
        setJobs((prev) =>
          prev.map((j) =>
            j.id === job.id
              ? { ...j, status: 'failed', error: err instanceof Error ? err.message : '生成失败', updatedAt: Date.now() }
              : j,
          ),
        );
      } finally {
        finalizingRef.current.delete(job.id);
      }
    },
    [addCost, mutate, toast],
  );

  // 异步调度器：单项目最高 6 路并发
  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = jobsRef.current.filter((job) => job.type !== 'node_video');
      const active = current.filter((j) => ['submitting', 'polling', 'downloading'].includes(j.status)).length;
      let slots = Math.max(0, MAX_ACTIVE - active);
      const updates = new Map<string, Partial<RenderJob>>();
      for (const job of current) {
        if (job.status === 'queued' && slots > 0) {
          slots--;
          updates.set(job.id, { status: 'submitting', progress: 3 });
          continue;
        }
        if (job.status === 'submitting') {
          const p = job.progress + 10;
          updates.set(job.id, p >= 12 ? { status: 'polling', progress: p } : { progress: p });
          continue;
        }
        if (job.status === 'polling') {
          const step = job.type === 'node_tts' ? 16 : 11;
          const p = Math.min(94, job.progress + step + Math.random() * 4);
          if (Math.random() < 0.008) {
            updates.set(job.id, { status: 'failed', error: '上游通道瞬时波动，请重试', updatedAt: Date.now() });
            continue;
          }
          updates.set(job.id, p >= 92 ? { status: 'downloading', progress: p } : { progress: p });
          continue;
        }
        if (job.status === 'downloading' && !finalizingRef.current.has(job.id)) {
          const p = Math.min(99, job.progress + 4);
          updates.set(job.id, { progress: p });
          if (p >= 99) void finalizeJob(job);
        }
      }
      if (updates.size) {
        setJobs((prev) =>
          prev.map((j) => {
            const patch = updates.get(j.id);
            if (!patch || ['completed', 'failed', 'cancelled'].includes(j.status)) return j;
            return { ...j, ...patch, updatedAt: Date.now() };
          }),
        );
      }
    }, 720);
    return () => window.clearInterval(timer);
  }, [finalizeJob]);

  const activeCount = jobs.filter((j) =>
    ['queued', 'submitting', 'polling', 'downloading'].includes(j.status),
  ).length;

  const value = useMemo<RenderQueueContextValue>(
    () => ({
      jobs,
      activeCount,
      videoStatus,
      enqueue,
      enqueueMany,
      quoteFor,
      inFlightQuoted,
      cancelJob,
      retryJob,
      retryAllFailed,
      cancelAll,
      clearFinished,
    }),
    [jobs, activeCount, videoStatus, enqueue, enqueueMany, quoteFor, inFlightQuoted, cancelJob, retryJob, retryAllFailed, cancelAll, clearFinished],
  );

  return <RenderQueueContext.Provider value={value}>{children}</RenderQueueContext.Provider>;
}

export type { JobQuote };
