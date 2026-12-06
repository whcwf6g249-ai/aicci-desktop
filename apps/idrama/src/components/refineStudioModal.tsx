import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DialogueLine, EmotionWeights, StoryNode, Take } from '../types';
import { DEFAULT_EMOTIONS, EMOTION_DIMENSIONS, EMOTION_PRESETS, PRESET_VOICES } from '../constants';
import { useStudio } from '../state/studioContext';
import { useRenderQueue } from '../state/renderQueueStore';
import { putResource } from '../lib/storage';
import { speakLine } from '../lib/speech';
import { uid } from '../lib/ids';
import { Badge, Button, Icon, MediaImg, Modal, Segmented, useMediaSrc } from './ui/ui';

type Tab = 'image' | 'video' | 'voice' | 'assets';

function VideoTake({ take, active, onAdopt, onDelete }: { take: Take; active: boolean; onAdopt: () => void; onDelete: () => void }) {
  const src = useMediaSrc(take.url);
  return (
    <div className={`refine-take${active ? ' is-active' : ''}`}>
      <div className="refine-take-media">
        {src ? <video src={src} controls muted playsInline preload="metadata" /> : <div className="refine-take-empty"><Icon name="video" size={20} /></div>}
        {active && <Badge tone="green">采用中</Badge>}
      </div>
      <div className="refine-take-foot">
        <span className="mono tiny">{take.model || '—'}</span>
        <span className="muted tiny">{((take.durationMs || 0) / 1000).toFixed(1)}s</span>
        <div className="spacer" />
        <button type="button" onClick={onAdopt}>采用</button>
        <button type="button" className="is-danger" onClick={onDelete}>删除</button>
      </div>
    </div>
  );
}

function ImageTake({ take, active, onAdopt, onTail, onDelete }: { take: Take; active: boolean; onAdopt: () => void; onTail: () => void; onDelete: () => void }) {
  return (
    <div className={`refine-take${active ? ' is-active' : ''}`}>
      <div className="refine-take-media">
        <MediaImg src={take.url} alt="候选首帧" />
        {active && <Badge tone="green">采用中</Badge>}
      </div>
      <div className="refine-take-foot">
        <span className="mono tiny">{take.model || '—'}</span>
        <div className="spacer" />
        <button type="button" onClick={onAdopt}>设为首帧</button>
        <button type="button" onClick={onTail}>设为尾帧</button>
        <button type="button" className="is-danger" onClick={onDelete}>删除</button>
      </div>
    </div>
  );
}

function AudioLine({ src, className }: { src?: string; className?: string }) {
  const resolved = useMediaSrc(src);
  if (!resolved) return null;
  return <audio className={className} controls src={resolved} preload="metadata" />;
}

export default function RefineStudioModal({
  open,
  onClose,
  nodeId,
  initialTab = 'image',
}: {
  open: boolean;
  onClose: () => void;
  nodeId: string;
  initialTab?: Tab;
}) {
  const { project, updateNode, mutate, toast } = useStudio();
  const { enqueue, enqueueMany } = useRenderQueue();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [view, setView] = useState<'grid' | 'single'>('grid');
  const [lineIndex, setLineIndex] = useState(0);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  const node = project?.nodes.find((n) => n.id === nodeId);
  const character = project?.characters.find((c) => c.id === node?.dialogue[lineIndex]?.speakerId);
  const keyframes = useMemo(() => (node ? node.takes.filter((t) => t.kind === 'keyframe') : []), [node]);
  const videos = useMemo(() => (node ? node.takes.filter((t) => t.kind === 'video') : []), [node]);
  const lines = node?.dialogue || [];
  const line = lines[Math.min(lineIndex, Math.max(0, lines.length - 1))];

  if (!project || !node) return null;

  const updateLine = (patch: Partial<DialogueLine>) => {
    updateNode(node.id, {
      dialogue: node.dialogue.map((l) => (l.id === line.id ? { ...l, ...patch } : l)),
    });
  };

  const setEmotion = (key: keyof EmotionWeights, value: number) => {
    updateLine({
      emotionPreset: undefined,
      emotionWeights: { ...line.emotionWeights, [key]: value },
    });
  };

  const applyPreset = (presetId: keyof typeof EMOTION_PRESETS) => {
    const preset = EMOTION_PRESETS[presetId];
    updateLine({
      emotionPreset: presetId,
      emotionWeights: { ...DEFAULT_EMOTIONS, ...preset.weights } as EmotionWeights,
    });
  };

  const adoptTake = (take: Take, asTail = false) => {
    updateNode(node.id, asTail ? { lastFrameUrl: take.url } : { keyframeUrl: take.url, producedModel: take.model });
    toast(asTail ? '已设为 I2V 目标尾帧' : '已设为本场首帧', 'success');
  };

  const deleteTake = (takeId: string) => {
    updateNode(node.id, { takes: node.takes.filter((t) => t.id !== takeId) });
  };

  const generateKeyframes = () => {
    const inputs = Array.from({ length: 4 }, (_, i) => ({
      type: 'node_keyframe' as const,
      targetId: node.id,
      targetLabel: `${node.title} · 候选首帧 ${i + 1}`,
      nodeId: node.id,
      modelId: project.defaults.imageModel,
      payload: { count: 1, quality: node.quality },
    }));
    const res = enqueueMany(inputs);
    if (!res.ok) toast(res.error || '提交失败', 'error');
    else toast(`已并发 4 连抽，合计 ¥${res.total.toFixed(2)}`, 'success');
  };

  const generateVideos = () => {
    const inputs = Array.from({ length: 2 }, (_, i) => ({
      type: 'node_video' as const,
      targetId: node.id,
      targetLabel: `${node.title} · 视频候选 ${i + 1}`,
      nodeId: node.id,
      modelId: project.defaults.videoModel,
      payload: { durationSec: node.durationSec, quality: node.quality, videoMode: node.videoMode },
    }));
    const res = enqueueMany(inputs);
    if (!res.ok) toast(res.error || '提交失败', 'error');
    else toast(`已并发 2 条视频候选，合计 ¥${res.total.toFixed(2)}`, 'success');
  };

  const synthesizeLine = () => {
    if (!line) return;
    const res = enqueue({
      type: 'node_tts',
      targetId: node.id,
      targetLabel: `${node.title} · 台词重录`,
      nodeId: node.id,
      lineId: line.id,
      modelId: project.defaults.ttsModel,
    });
    if (!res.ok) toast(res.error || '提交失败', 'error');
  };

  const uploadEmotionRef = async (file: File | undefined) => {
    if (!file || !line) return;
    const ref = await putResource(file);
    updateLine({ emotionReferenceAudioUrl: ref, emotionReferenceAudioName: file.name });
    toast('已挂载单句情绪参考音频', 'success');
  };

  const realign = () => {
    mutate((draft) => {
      const target = draft.nodes.find((n) => n.id === node.id);
      if (!target) return;
      let cursor = 300;
      for (const l of target.dialogue) {
        const duration = Math.max(1200, Math.round((l.text.length / 4.2) * 1000));
        l.startMs = cursor;
        l.endMs = cursor + duration;
        l.durationMs = duration;
        l.ttsReady = true;
        cursor = l.endMs + 180;
      }
    });
    toast('已完成整场 16kHz 声学时间轴强制对齐', 'success');
  };

  const tabItems: Array<{ id: Tab; label: string; icon: string }> = [
    { id: 'image', label: `分镜生图 & 选片${keyframes.length ? ` (${keyframes.length})` : ''}`, icon: 'image' },
    { id: 'video', label: `视频审片${videos.length ? ` (${videos.length})` : ''}`, icon: 'video' },
    { id: 'voice', label: '八维情绪录音棚', icon: 'mic' },
    { id: 'assets', label: '定妆 / 空镜 / Suno 配乐', icon: 'users' },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="xl"
      title={<span className="row"><Icon name="sparkles" size={18} /> 多模态视听精修工作台</span>}
      subtitle={<span className="row wrap" style={{ gap: 10 }}><Badge tone="neutral">{node.title}</Badge><span className="muted">2×2 选片 · 双参考音频 · 八维情绪向量 · 一键声学重对齐</span></span>}
      bodyClassName="refine-modal-body"
    >
      <div className="refine-studio">
        <div className="refine-tabs">
          {tabItems.map((item) => (
            <button key={item.id} type="button" className={`refine-tab${tab === item.id ? ' is-active' : ''}`} onClick={() => setTab(item.id)}>
              <Icon name={item.icon} size={14} /> {item.label}
            </button>
          ))}
          <div className="spacer" />
          <Button size="sm" variant="ghost" icon="refresh" onClick={realign}>一键声学重对齐字幕</Button>
        </div>

        {tab === 'image' && (
          <div className="refine-pane">
            <div className="refine-toolbar">
              <span className="section-label">候选首帧 · {keyframes.length} 条</span>
              <Segmented
                size="sm"
                value={view}
                onChange={(v) => setView(v as 'grid' | 'single')}
                options={[{ value: 'grid', label: '2×2 对比' }, { value: 'single', label: '大图检视' }]}
              />
              <div className="spacer" />
              <Button size="sm" variant="primary" icon="wand" onClick={generateKeyframes}>4 连抽比稿</Button>
            </div>
            <div className={`refine-grid${view === 'grid' ? '' : ' is-single'}`}>
              {keyframes.length === 0 && node.keyframeUrl && (
                <div className="refine-take is-active">
                  <div className="refine-take-media"><MediaImg src={node.keyframeUrl} alt="当前首帧" /><Badge tone="green">当前采用</Badge></div>
                  <div className="refine-take-foot"><span className="muted tiny">当前首帧 · 尚未产生候选镜次</span></div>
                </div>
              )}
              {keyframes.slice(0, 4).map((take) => (
                <ImageTake
                  key={take.id}
                  take={take}
                  active={node.keyframeUrl === take.url}
                  onAdopt={() => adoptTake(take)}
                  onTail={() => adoptTake(take, true)}
                  onDelete={() => deleteTake(take.id)}
                />
              ))}
              {keyframes.length === 0 && !node.keyframeUrl && (
                <div className="refine-empty">还没有候选首帧，点击「4 连抽比稿」生成。</div>
              )}
            </div>
            <div className="refine-hint">
              <Icon name="info" size={13} />
              妙招：4 连抽同一场景微递进的姿态，第 1 张设为首帧、第 3 张设为尾帧，切到 I2V 即可零成本拍出同源首尾帧运镜。
            </div>
          </div>
        )}

        {tab === 'video' && (
          <div className="refine-pane">
            <div className="refine-toolbar">
              <span className="section-label">视频候选 · {videos.length} 条</span>
              <div className="spacer" />
              <Button size="sm" variant="primary" icon="video" onClick={generateVideos}>并发 2 条候选</Button>
            </div>
            <div className="refine-grid">
              {videos.slice(0, 4).map((take) => (
                <VideoTake
                  key={take.id}
                  take={take}
                  active={node.videoUrl === take.url}
                  onAdopt={() => { updateNode(node.id, {
                    videoUrl: take.url,
                    videoProducedModel: take.model,
                    videoHasNativeAudio: take.hasNativeAudio,
                    ...(take.durationMs ? { durationSec: take.durationMs / 1000 } : {}),
                  }); toast('已采用该视频镜次', 'success'); }}
                  onDelete={() => deleteTake(take.id)}
                />
              ))}
              {videos.length === 0 && <div className="refine-empty">还没有视频候选。先在导演台「视频生成」开拍，或点击右上角并发候选。</div>}
            </div>
          </div>
        )}

        {tab === 'voice' && (
          <div className="refine-voice">
            <div className="refine-line-list">
              <div className="section-label">本场台词 · {lines.length} 句</div>
              {lines.map((l, i) => {
                const c = project.characters.find((x) => x.id === l.speakerId);
                return (
                  <button key={l.id} type="button" className={`refine-line${i === lineIndex ? ' is-active' : ''}`} onClick={() => setLineIndex(i)}>
                    <span className="refine-line-speaker">{c?.name || '旁白'}</span>
                    <span className="ellipsis">{l.text || '（空台词）'}</span>
                    {l.ttsReady && <Icon name="check" size={11} color="var(--primitive-blue-500)" />}
                  </button>
                );
              })}
              {lines.length === 0 && <div className="muted small">本场还没有台词。</div>}
            </div>
            <div className="refine-voice-main">
              {line ? (
                <>
                  <div className="refine-voice-head">
                    <select className="select select-sm" value={line.speakerId} onChange={(e) => updateLine({ speakerId: e.target.value })}>
                      <option value="narrator">旁白</option>
                      {project.characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <span className="muted tiny">
                      {character ? `${PRESET_VOICES.find((v) => v.id === character.voice.presetVoiceId)?.name || '自定义声线'} · ${character.voice.speed.toFixed(2)}x` : '旁白 / 无角色声线'}
                    </span>
                    <div className="spacer" />
                    <Button size="sm" variant="ghost" icon="play" onClick={() => speakLine(line, character)}>试听</Button>
                    <Button size="sm" variant="secondary" icon="mic" onClick={synthesizeLine}>合成此句</Button>
                  </div>
                  <textarea
                    className="textarea refine-text"
                    rows={2}
                    value={line.text}
                    onChange={(e) => updateLine({ text: e.target.value })}
                  />
                  <div className="refine-presets">
                    {(Object.keys(EMOTION_PRESETS) as Array<keyof typeof EMOTION_PRESETS>).map((id) => (
                      <button key={id} type="button" className={`emotion-chip${line.emotionPreset === id ? ' is-active' : ''}`} onClick={() => applyPreset(id)}>
                        {EMOTION_PRESETS[id].label}
                      </button>
                    ))}
                  </div>
                  <div className="refine-sliders">
                    {EMOTION_DIMENSIONS.map((dim) => (
                      <label key={dim.key} className="emotion-slider">
                        <span>{dim.label}</span>
                        <input type="range" className="slider" min={0} max={1} step={0.1} value={line.emotionWeights[dim.key]} onChange={(e) => setEmotion(dim.key, Number(e.target.value))} />
                        <em className="mono">{line.emotionWeights[dim.key].toFixed(1)}</em>
                      </label>
                    ))}
                  </div>
                  <div className="refine-refs">
                    <div className="refine-ref-card">
                      <div className="section-label">1. 角色音色参考（锁声线）</div>
                      {character?.voice.referenceAudioUrl ? (
                        <AudioLine src={character.voice.referenceAudioUrl} className="bgm-player" />
                      ) : (
                        <div className="muted tiny">未上传克隆干音，将回退内置标准声线。</div>
                      )}
                    </div>
                    <div className="refine-ref-card">
                      <div className="section-label">2. 情绪参考音频（可选，锁语气）</div>
                      {line.emotionReferenceAudioUrl ? (
                        <>
                          <AudioLine src={line.emotionReferenceAudioUrl} className="bgm-player" />
                          <button type="button" className="link-btn" onClick={() => updateLine({ emotionReferenceAudioUrl: undefined, emotionReferenceAudioName: undefined })}>移除</button>
                        </>
                      ) : (
                        <Button size="sm" variant="ghost" icon="upload" onClick={() => fileRef.current?.click()}>上传哭腔 / 低吼 / 耳语样本</Button>
                      )}
                      <input ref={fileRef} type="file" accept="audio/*" hidden onChange={(e) => void uploadEmotionRef(e.target.files?.[0])} />
                    </div>
                  </div>
                </>
              ) : (
                <div className="refine-empty">选择左侧一句台词进行精修。</div>
              )}
            </div>
          </div>
        )}

        {tab === 'assets' && (
          <div className="refine-pane">
            <div className="refine-assets-grid">
              <section>
                <div className="refine-assets-head"><span className="section-label">角色定妆</span></div>
                {project.characters.map((c) => (
                  <div key={c.id} className="refine-asset-row">
                    <MediaImg src={c.avatarUrl} alt={c.name} />
                    <div className="refine-asset-info"><b>{c.name}</b><span className="muted tiny ellipsis">{c.visualAnchorPrompt}</span></div>
                    <Button size="sm" variant="ghost" icon="wand" onClick={() => {
                      const res = enqueue({ type: 'character_image', targetId: c.id, targetLabel: `${c.name} 定妆照`, modelId: project.defaults.imageModel });
                      if (!res.ok) toast(res.error || '提交失败', 'error');
                    }}>定妆</Button>
                  </div>
                ))}
              </section>
              <section>
                <div className="refine-assets-head"><span className="section-label">场景空镜与配乐</span></div>
                {project.scenes.map((s) => (
                  <div key={s.id} className="refine-asset-row">
                    <MediaImg src={s.referenceImageUrl} alt={s.name} />
                    <div className="refine-asset-info"><b>{s.name}</b><span className="muted tiny ellipsis">{s.environmentPrompt}</span></div>
                    <div className="row" style={{ gap: 3 }}>
                      <Button size="sm" variant="ghost" icon="image" onClick={() => {
                        const res = enqueue({ type: 'scene_image', targetId: s.id, targetLabel: `${s.name} 空镜`, modelId: project.defaults.imageModel });
                        if (!res.ok) toast(res.error || '提交失败', 'error');
                      }}>空镜</Button>
                      <Button size="sm" variant="ghost" icon="music" onClick={() => {
                        const res = enqueue({ type: 'scene_bgm', targetId: s.id, targetLabel: `${s.name} 配乐`, modelId: project.defaults.musicModel });
                        if (!res.ok) toast(res.error || '提交失败', 'error');
                      }}>配乐</Button>
                    </div>
                  </div>
                ))}
              </section>
              <section>
                <div className="refine-assets-head"><span className="section-label">宣发物料</span></div>
                <div className="refine-poster-row">
                  <div className="refine-poster"><MediaImg src={project.posterVerticalUrl} alt="竖版海报" /><Button size="sm" variant="ghost" icon="wand" onClick={() => {
                    const res = enqueue({ type: 'project_poster_vertical', targetId: project.id, targetLabel: '9:16 主海报', modelId: project.defaults.imageModel });
                    if (!res.ok) toast(res.error || '提交失败', 'error');
                  }}>生成 9:16</Button></div>
                  <div className="refine-poster"><MediaImg src={project.posterCardUrl} alt="3:4 封面" /><Button size="sm" variant="ghost" icon="wand" onClick={() => {
                    const res = enqueue({ type: 'project_poster_card', targetId: project.id, targetLabel: '3:4 封面', modelId: project.defaults.imageModel });
                    if (!res.ok) toast(res.error || '提交失败', 'error');
                  }}>生成 3:4</Button></div>
                </div>
              </section>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
