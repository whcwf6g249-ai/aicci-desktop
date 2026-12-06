import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ModelSlots, RenderJob, StoryProject } from '../types';
import { selectStudioModel } from '../data/models';
import { uid } from '../lib/ids';
import { cancelVideoJob, listVideoJobs, resumeVideoJob, submitMediaJobs, videoOptions, videoPromptSnapshot, type VideoJob, type VideoStatus } from '../lib/videoClient';
import { useStudio } from './studioContext';
import { useStudioModels } from './studioModels';
import { RenderQueueContext, type EnqueueInput, type EnqueueResult, type RenderQueueContextValue } from './renderQueueStore';

const activeStates = ['queued', 'submitting', 'polling', 'downloading'];
const emptyVideo = { modelId: '', modelName: '', matrix: [], modes: [], durations: [], resolutions: [] };
const slotFor = (type: RenderJob['type']): keyof ModelSlots => type === 'node_video' ? 'videoModel'
  : type === 'node_tts' ? 'ttsModel' : type === 'scene_bgm' ? 'musicModel' : 'imageModel';

function applyMedia(project: StoryProject, job: VideoJob) {
  const result = job.result;
  if (!result) return;
  const url = result.mediaRef;
  const node = project.nodes.find(item => item.id === job.nodeId);
  if (job.type === 'node_video' && node) {
    if (node.appliedVideoJobIds?.includes(job.id) || node.takes.some(take => take.id === job.id)) return;
    node.appliedVideoJobIds = [...(node.appliedVideoJobIds || []), job.id];
    node.takes.unshift({ id: job.id, kind: 'video', url, thumbnailUrl: node.keyframeUrl, model: job.modelId,
      createdAt: job.updatedAt, durationMs: result.durationMs, promptSnapshot: job.promptSnapshot, hasNativeAudio: result.hasAudio });
    if (!node.videoUrl && videoPromptSnapshot(project, node) === job.promptSnapshot) {
      node.videoUrl = url;
      node.videoProducedModel = job.modelId;
      node.videoHasNativeAudio = result.hasAudio;
      if (result.durationMs) node.durationSec = result.durationMs / 1000;
    }
  } else if (job.type === 'node_keyframe' && node) {
    node.keyframeUrl = url;
    node.producedModel = job.modelId;
    node.takes = [{ id: job.id, kind: 'keyframe' as const, url, createdAt: job.updatedAt, model: job.modelId, promptSnapshot: job.promptSnapshot }, ...node.takes].slice(0, 24);
  } else if (job.type === 'node_tts' && node) {
    const line = node.dialogue.find(item => item.id === job.lineId);
    if (!line) return;
    node.takes = [{ id: job.id, kind: 'tts' as const, url, createdAt: job.updatedAt, model: job.modelId, lineId: line.id,
      promptSnapshot: job.promptSnapshot, durationMs: result.durationMs }, ...node.takes].slice(0, 30);
    line.audioTakeUrls = [...new Set([url, ...(line.audioTakeUrls || [])])].slice(0, 12);
    if (line.text.trim() !== job.promptSnapshot) return;
    line.audioUrl = url;
    line.ttsReady = true;
    line.durationMs = result.durationMs;
    let cursor: number | undefined = 300;
    for (const item of node.dialogue) {
      item.startMs = cursor;
      item.endMs = cursor !== undefined && item.durationMs ? cursor + item.durationMs : undefined;
      cursor = item.endMs === undefined ? undefined : item.endMs + 180;
    }
  } else if (job.type === 'character_image') {
    const character = project.characters.find(item => item.id === job.targetId);
    if (!character) return;
    character.avatarUrl = url;
    character.referenceImageUrls = [...new Set([url, ...character.referenceImageUrls])].slice(0, 4);
    character.takeImageUrls = [...new Set([url, ...(character.takeImageUrls || [])])].slice(0, 12);
  } else if (job.type === 'scene_image' || job.type === 'scene_bgm') {
    const scene = project.scenes.find(item => item.id === job.targetId);
    if (!scene) return;
    if (job.type === 'scene_bgm') scene.bgmUrl = url;
    else {
      scene.referenceImageUrl = url;
      scene.takeImageUrls = [...new Set([url, ...(scene.takeImageUrls || [])])].slice(0, 12);
    }
  } else if (job.type === 'project_poster_vertical') project.posterVerticalUrl = url;
  else if (job.type === 'project_poster_card') project.posterCardUrl = url;
}

export function RenderQueueProvider({ children }: { children: React.ReactNode }) {
  const { project, mutate, toast, projectId } = useStudio();
  const { models, message, loading } = useStudioModels();
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [reservedQuote, setReservedQuote] = useState(0);
  const hidden = useRef(new Set<string>());
  const applied = useRef(new Set<string>());
  const jobsRef = useRef<RenderJob[]>([]);
  const projectRef = useRef(project);
  projectRef.current = project;
  jobsRef.current = jobs;

  const videoChoices = useMemo(() => models.flatMap(model => model.video ?? []), [models]);
  const videoStatus = useMemo<VideoStatus>(() => {
    const selected = selectStudioModel(models, 'videoModel', project?.videoModelId || project?.defaults.videoModel)?.video;
    return {
      ...(selected || emptyVideo), choices: videoChoices, available: !!selected, quote: null,
      message: selected ? '' : message || (loading ? '正在读取上游视频模型目录' : '请在模型广场选择可用的视频模型'),
    };
  }, [models, videoChoices, project?.videoModelId, project?.defaults.videoModel, loading, message]);

  useEffect(() => {
    setJobs([]);
    setReservedQuote(0);
    jobsRef.current = [];
    hidden.current.clear();
    applied.current.clear();
  }, [projectId]);

  const mergeJobs = useCallback((id: string, remote: VideoJob[]) => {
    const current = projectRef.current;
    if (current?.id !== id) return;
    setJobs(previous => {
      const next = new Map(previous.map(job => [job.id, job]));
      for (const job of remote) {
        const old = next.get(job.id);
        if (hidden.current.has(job.id) || old && 'uncertain' in old && old.updatedAt > job.updatedAt) continue;
        next.set(job.id, { ...old, ...job, payload: old?.payload });
      }
      return [...next.values()].sort((left, right) => left.createdAt - right.createdAt);
    });
    const completed = remote.filter(job => job.status === 'completed' && job.result && !applied.current.has(job.id) &&
      !current.appliedMediaJobIds?.includes(job.id) && !current.nodes.some(node => node.appliedVideoJobIds?.includes(job.id)));
    if (!completed.length) return;
    for (const job of completed) applied.current.add(job.id);
    mutate(draft => {
      if (draft.id !== id) return;
      for (const job of completed) {
        if (draft.appliedMediaJobIds?.includes(job.id)) continue;
        applyMedia(draft, job);
        (draft.appliedMediaJobIds ??= []).push(job.id);
      }
    }, { history: false });
  }, [mutate]);

  useEffect(() => {
    if (!projectId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const remote = await listVideoJobs(projectId!);
        if (!stopped) {
          setReservedQuote(remote.filter(job => job.quoteKnown && !['failed', 'cancelled'].includes(job.status)).reduce((sum, job) => sum + job.quoted, 0));
          mergeJobs(projectId!, remote);
        }
      } catch { /* 下次轮询仍查询原任务。 */ }
      if (!stopped) timer = setTimeout(poll, 2500);
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [projectId, mergeJobs]);

  const enqueueMany = useCallback((inputs: EnqueueInput[]): EnqueueResult => {
    const current = projectRef.current;
    const fail = (error: string) => ({ ok: false, jobs: [], error });
    if (!current) return fail('工程未加载');
    if (!inputs.length) return fail('没有待提交的生成任务');
    const expanded = inputs.flatMap(input => {
      if (input.type === 'node_tts' && !input.lineId) {
        return (current.nodes.find(node => node.id === input.nodeId)?.dialogue || [])
          .filter(line => line.text.trim()).map(line => ({ ...input, lineId: line.id }));
      }
      const count = input.type === 'node_keyframe' ? Math.max(1, Math.min(4, input.payload?.count || 1)) : 1;
      return Array.from({ length: count }, () => input);
    });
    if (!expanded.length) return fail('没有可生成的素材或台词');
    if (expanded.length > 50) return fail('单批最多提交 50 个任务，请分幕或分段提交');
    const now = Date.now();
    const batchId = expanded.length > 1 ? uid('batch') : undefined;
    const created: RenderJob[] = [];
    for (const input of expanded) {
      const slot = slotFor(input.type);
      const selected = input.modelId || (slot === 'videoModel' ? current.videoModelId : undefined) || current.defaults[slot];
      const model = selectStudioModel(models, slot, selected);
      if (!model) return fail(message || '「' + input.targetLabel + '」没有可用模型，请在模型广场重新选择');
      if (input.type === 'node_tts' && model.requiresVoiceReference) {
        const line = current.nodes.find(node => node.id === input.nodeId)?.dialogue.find(line => line.id === input.lineId);
        const speaker = current.characters.find(character => character.id === line?.speakerId);
        if (!speaker?.voice.referenceAudioUrl) return fail('请先为「' + (speaker?.name || '旁白') + '」挂载音色参考，或换用无需参考音色的模型');
      }
      if (model.video && !videoOptions(model.video, current.aspect).durations.length) return fail('所选视频模型不支持当前剧目画幅');
      created.push({
        id: uid('job'), projectId: current.id, type: input.type, status: 'submitting', progress: 0,
        modelId: model.id, modelName: model.name, targetId: input.targetId, targetLabel: input.targetLabel,
        nodeId: input.nodeId, lineId: input.lineId, quoted: 0, quoteKnown: false, attempts: 1,
        createdAt: now, updatedAt: now, batchId, payload: input.payload,
      });
    }
    setJobs(previous => [...previous, ...created]);
    void submitMediaJobs(current, created, videoChoices).then(remote => mergeJobs(current.id, remote)).catch(error => {
      if (projectRef.current?.id !== current.id) return;
      const ids = new Set(created.map(job => job.id));
      const reason = error instanceof Error ? error.message : '导演台媒体任务提交失败';
      setJobs(previous => previous.map(job => ids.has(job.id) && job.status === 'submitting'
        ? { ...job, status: 'failed', error: reason, retryable: false, updatedAt: Date.now() } : job));
      toast(reason, 'error');
    });
    return { ok: true, jobs: created };
  }, [models, message, mergeJobs, videoChoices, toast]);

  const enqueue = useCallback((input: EnqueueInput) => enqueueMany([input]), [enqueueMany]);
  const cancelJob = useCallback((id: string) => {
    const job = jobsRef.current.find(item => item.id === id);
    if (!job || !['queued', 'polling'].includes(job.status)) return;
    void cancelVideoJob(job).then(next => mergeJobs(job.projectId, [next])).catch(error => toast(error.message, 'warning'));
  }, [mergeJobs, toast]);

  const retryJob = useCallback((id: string) => {
    const job = jobsRef.current.find(item => item.id === id) as VideoJob | undefined;
    if (!job) return;
    if (job.canResume) {
      void resumeVideoJob(job).then(next => mergeJobs(job.projectId, [next])).catch(error => toast(error.message, 'warning'));
    } else if (job.retryable !== false) {
      const { type, targetId, targetLabel, nodeId, lineId, modelId, payload } = job;
      const result = enqueueMany([{ type, targetId, targetLabel, nodeId, lineId, modelId, payload }]);
      if (!result.ok) toast(result.error || '重试失败', 'error');
      else {
        hidden.current.add(id);
        setJobs(previous => previous.filter(item => item.id !== id));
      }
    }
  }, [enqueueMany, mergeJobs, toast]);

  const retryAllFailed = useCallback(() => {
    jobsRef.current.filter(job => job.status === 'failed' && job.retryable !== false).slice(0, 8).forEach(job => retryJob(job.id));
  }, [retryJob]);

  const cancelAll = useCallback(() => { jobsRef.current.forEach(job => cancelJob(job.id)); }, [cancelJob]);
  const clearFinished = useCallback(() => {
    for (const job of jobsRef.current) if (job.status === 'completed' || job.status === 'cancelled') hidden.current.add(job.id);
    setJobs(previous => previous.filter(job => !hidden.current.has(job.id)));
  }, []);

  const active = jobs.filter(job => activeStates.includes(job.status));
  const value: RenderQueueContextValue = {
    jobs, activeCount: active.length, videoStatus, reservedQuote, enqueue, enqueueMany,
    cancelJob, retryJob, retryAllFailed, cancelAll, clearFinished,
  };
  return <RenderQueueContext.Provider value={value}>{children}</RenderQueueContext.Provider>;
}
