import { videoOptions } from '../lib/videoClient';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Hotspot, StoryNode } from '../types';
import { QUALITY_META, SHOT_PRESETS, SHOT_TYPE_META, VIDEO_MODE_META } from '../constants';
import { useStudio } from '../state/studioContext';
import { useRenderQueue } from '../state/renderQueueStore';
import { useStudioModels } from '../state/studioModels';
import { selectStudioModel } from '../data/models';
import { llmChat } from '../lib/llmClient';
import { composeImagePrompt, composeVideoPrompt, dialogueTotalSeconds, nodeCharacters, nodeScene } from '../lib/promptUtils';
import { alignDuration, expandImagePrompt, rewriteVideoPrompt } from '../lib/promptAI';
import { compressImageFile } from '../lib/media';
import { putResource } from '../lib/storage';
import { getOutgoing } from '../lib/graph';
import { uid } from '../lib/ids';
import { Badge, Button, Icon, IconButton, MediaImg, Segmented, Toggle, useMediaSrc } from './ui/ui';
import { ModelSelect } from './modelMarketplace';
import { PromptEditor } from './editors/promptEditor';
import { DialogueEditor } from './editors/dialogueEditor';
import { BranchEditor } from './editors/branchEditor';
import StoryPlayer from './storyPlayer';
import RefineStudioModal from './refineStudioModal';

type Panel = 'keyframe' | 'video' | 'voice' | 'branch';

export default function DirectorStage({ node, onSelect }: { node: StoryNode; onSelect: (id: string) => void }) {
  const { project, updateNode, setNodeType, mutate, toast, addNode } = useStudio();
  const { enqueue, videoStatus } = useRenderQueue();
  const { models } = useStudioModels();
  const [promptBusy, setPromptBusy] = useState(false);
  const promptCall = useRef<AbortController>();
  const [panel, setPanel] = useState<Panel>('keyframe');
  const [safeFrames, setSafeFrames] = useState(false);
  const [addHotspot, setAddHotspot] = useState(false);
  const [preview, setPreview] = useState(false);
  const [selectedLine, setSelectedLine] = useState(0);
  const [count, setCount] = useState(1);
  const [imageModelId, setImageModelId] = useState<string | undefined>(undefined);
  const [composedOpen, setComposedOpen] = useState(false);
  const [editingSubtitle, setEditingSubtitle] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [refineTab, setRefineTab] = useState<'image' | 'video' | 'voice' | 'assets'>('image');
  const monitorRef = useRef<HTMLDivElement | null>(null);
  const dragHotspotRef = useRef<string | null>(null);

  if (!project) return null;
  const scene = nodeScene(project, node);
  const chars = nodeCharacters(project, node);
  const videoSrc = useMediaSrc(node.videoUrl);
  const videoQuote = videoStatus?.quote;
  const activeVideoOptions = videoOptions(videoStatus?.available ? videoStatus : null, project.aspect, node.durationSec);
  const minDuration = activeVideoOptions.durations[0] ?? 3;
  const maxDuration = activeVideoOptions.durations[activeVideoOptions.durations.length - 1] ?? 30;
  const resolution = activeVideoOptions.resolutions.find(value => value === node.videoResolution)
    || activeVideoOptions.resolutions.find(value => value === node.quality) || activeVideoOptions.resolutions[0] || '';
  const lines = node.dialogue;
  const line = lines[Math.min(selectedLine, Math.max(0, lines.length - 1))];
  const parentEdge = useMemo(() => {
    for (const n of project.nodes) {
      for (const edge of getOutgoing(n)) if (edge.targetNodeId === node.id) return { node: n, edge };
    }
    return null;
  }, [project.nodes, node.id]);
  const outgoing = getOutgoing(node);
  const nextNode = project.nodes.find((n) => outgoing.some((e) => e.targetNodeId === n.id));

  useEffect(() => {
    setSelectedLine(0);
    setEditingSubtitle(false);
    setPromptBusy(false);
    return () => promptCall.current?.abort();
  }, [node.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input,textarea,select,[contenteditable="true"]')) return;
      if (e.code === 'Space' && !e.defaultPrevented && !target.closest('button,summary,a')) {
        e.preventDefault();
        setPreview((p) => !p);
      }
      if (e.key === 'Escape' && preview) {
        e.preventDefault();
        setPreview(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragHotspotRef.current || !monitorRef.current) return;
      const rect = monitorRef.current.getBoundingClientRect();
      const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
      const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
      mutate((draft) => {
        const target = draft.nodes.find((n) => n.id === node.id);
        const hs = target?.hotspots.find((h) => h.id === dragHotspotRef.current);
        if (hs) {
          hs.xPct = Math.round(x);
          hs.yPct = Math.round(y);
        }
      }, { coalesceKey: `hotspot-drag:${dragHotspotRef.current}` });
    };
    const onUp = () => {
      dragHotspotRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [node.id, mutate]);

  const runJob = (input: Parameters<typeof enqueue>[0]) => {
    const res = enqueue(input);
    if (!res.ok) toast(res.error || '任务提交失败', 'error');
    else toast('正在向 AICCI 提交生成任务', 'info');
  };

  const refinePrompt = async (kind: 'image' | 'video') => {
    if (promptCall.current && !promptCall.current.signal.aborted) return;
    const model = selectStudioModel(models, 'chatModel', project.defaults.chatModel);
    if (!model) {
      toast('请先在模型广场选择可用的编剧模型', 'error');
      return;
    }
    const controller = new AbortController();
    promptCall.current = controller;
    setPromptBusy(true);
    try {
      const key = kind === 'image' ? 'imagePrompt' : 'videoPrompt';
      const original = node[key];
      const draft = kind === 'image' ? expandImagePrompt(project, node) : rewriteVideoPrompt(project, node);
      const response = await llmChat([
        { role: 'system', content: '你是互动剧分镜导演。根据构图与镜头参考改写提示词，保留人物、台词和剧情事实。只输出中文提示词正文。' },
        { role: 'user', content: ('场次：' + node.title + '\n原提示词：' + original + '\n分镜参考：' + draft).slice(0, 12000) },
      ], { model: model.id, maxTokens: 1800, signal: controller.signal });
      if (controller.signal.aborted) return;
      updateNode(node.id, current => current[key] === original ? { [key]: response.content.trim() } : {});
    } catch (error) {
      if (!controller.signal.aborted) toast(error instanceof Error ? error.message : '提示词生成失败', 'error');
    } finally {
      if (promptCall.current === controller) {
        promptCall.current = undefined;
        if (!controller.signal.aborted) setPromptBusy(false);
      }
    }
  };

  const generateKeyframe = () => {
    runJob({
      type: 'node_keyframe',
      targetId: node.id,
      targetLabel: `已提交「${node.title}」首帧${count > 1 ? ` ${count} 连抽` : ''}`,
      nodeId: node.id,
      modelId: imageModelId,
      payload: { count, quality: node.quality, prompt: node.imagePrompt },
    });
  };

  const generateVideo = () => {
    runJob({
      type: 'node_video',
      targetId: node.id,
      targetLabel: `已提交「${node.title}」视频冲印`,
      nodeId: node.id,
      payload: { durationSec: node.durationSec, quality: node.quality, videoMode: node.videoMode },
    });
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (file.type.startsWith('image/')) {
      const res = await compressImageFile(file, 1400);
      updateNode(node.id, { keyframeUrl: res.dataUrl });
      toast('已挂载本地图片为首帧', 'success');
    } else if (file.type.startsWith('video/')) {
      const ref = await putResource(file);
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.src = url;
      video.onloadedmetadata = () => {
        updateNode(node.id, {
          videoUrl: ref,
          durationSec: Math.max(3, Math.min(30, Math.round(video.duration))),
          videoHasNativeAudio: node.generateAudio,
        });
        URL.revokeObjectURL(url);
      };
      toast('已挂载本地视频为成片', 'success');
    }
  };

  const addHotspotAt = (e: React.MouseEvent) => {
    if (!addHotspot || !monitorRef.current) return;
    const rect = monitorRef.current.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    const hotspot: Hotspot = {
      id: uid('hs'),
      label: `物证光点 ${node.hotspots.length + 1}`,
      inspectText: '在这里写下点击光点后弹出的放大搜证档案文案。',
      xPct: x,
      yPct: y,
      requiredToProceed: false,
      effects: [],
    };
    updateNode(node.id, { hotspots: [...node.hotspots, hotspot] });
    setAddHotspot(false);
    toast('已放置搜证光点，可在下方面板编辑档案文案', 'success');
  };

  const extractPrevTail = () => {
    const parent = parentEdge?.node;
    if (!parent) return;
    if (!parent.videoUrl && !parent.keyframeUrl && !parent.lastFrameUrl) {
      toast('上游父场次尚未生成画面', 'warning');
      return;
    }
    updateNode(node.id, { keyframeUrl: parent.lastFrameUrl || parent.keyframeUrl });
    toast('已抽取上场尾帧作为本场首帧', 'success');
  };

  const captureNextHead = () => {
    if (!nextNode) return;
    if (!nextNode.keyframeUrl) {
      toast('下游场次尚未生成首帧', 'warning');
      return;
    }
    updateNode(node.id, { lastFrameUrl: nextNode.keyframeUrl });
    toast('已锁定下场首帧为目标尾帧', 'success');
  };

  return (
    <div className="director-stage">
      <section className="studio-preview-column" aria-label="场次预览">
        <div className="viewfinder-bar">
          <span className={`media-state-dot${node.videoUrl ? ' is-video' : node.keyframeUrl ? ' is-keyframe' : ''}`} />
          <input className="scene-title-edit" aria-label="场次名称" value={node.title}
            onChange={(e) => updateNode(node.id, { title: e.target.value }, `node:${node.id}:title`)} />
          <Button size="sm" variant="outline" icon={preview ? 'stop' : 'play'} title="空格键切换预演" onClick={() => setPreview((v) => !v)}>
            {preview ? '退出预演' : '预演'}
          </Button>
        </div>

        <div className="monitor-area">
          <div className="studio-monitor-bay">
            <div
              className={`monitor-frame aspect-${project.aspect.replace(':', '-')}${preview ? ' is-previewing' : ''}${videoSrc ? ' has-video' : ''}`}
              ref={monitorRef}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => void onDrop(e)}
              onClick={addHotspotAt}
            >
              {preview ? (
                <StoryPlayer project={project} startNodeId={node.id} embedded onExit={() => setPreview(false)} />
              ) : (
                <>
                  {videoSrc ? (
                    <video
                      key={videoSrc}
                      src={videoSrc}
                      className="monitor-video"
                      controls
                      preload="metadata"
                      muted={node.videoHasNativeAudio === false}
                      playsInline
                    />
                  ) : node.keyframeUrl ? (
                    <div className={`monitor-keyframe kb-${node.cameraMotion}`} style={{ animationDuration: `${Math.max(6, node.durationSec)}s` }}>
                      <MediaImg src={node.keyframeUrl} alt={node.title} />
                    </div>
                  ) : scene?.referenceImageUrl ? (
                    <MediaImg src={scene.referenceImageUrl} alt={scene.name} />
                  ) : (
                    <div className="monitor-empty">
                      <Icon name="image" size={26} />
                      <span>尚未生成首帧 —— 可将本地图片 / 视频拖入画框直接挂载</span>
                    </div>
                  )}

                  <div className="monitor-top-badges">
                    <Badge tone={node.type === 'ending' ? 'green' : node.type === 'ai_dialogue' ? 'violet' : node.type === 'investigation' ? 'amber' : 'blue'}>
                      {node.type === 'video_scene' ? '剧情抉择' : node.type === 'investigation' ? '搜证勘查' : node.type === 'ai_dialogue' ? 'AI 交锋' : '结局结算'}
                    </Badge>
                    <Badge tone="neutral">{SHOT_TYPE_META[node.shotType].label}</Badge>
                    <Badge tone="neutral">{node.durationSec}s</Badge>
                    {project.aspect !== '9:16' && <Badge tone="neutral">{VIDEO_MODE_META[node.videoMode].label}</Badge>}
                  </div>

                  {safeFrames && project.aspect === '9:16' && (
                    <>
                      <div className="safe-zone safe-top">顶部状态栏遮挡区 (160px)</div>
                      <div className="safe-zone safe-bottom">底部剧名与进度条区 (310px)</div>
                      <div className="safe-zone safe-right">右侧互动图标区</div>
                    </>
                  )}
                  {safeFrames && project.aspect === '16:9' && (
                    <>
                      <div className="safe-frame safe-5" />
                      <div className="safe-frame safe-10" />
                    </>
                  )}

                  {node.type === 'investigation' &&
                    node.hotspots.map((hs, idx) => (
                      <button
                        key={hs.id}
                        type="button"
                        className="monitor-hotspot"
                        style={{ left: `${hs.xPct}%`, top: `${hs.yPct}%` }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          dragHotspotRef.current = hs.id;
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="monitor-hotspot-ring" />
                        <span className="monitor-hotspot-label">{hs.requiredToProceed && '★ '}{hs.label}</span>
                        <em className="mono">{String(idx + 1).padStart(2, '0')}</em>
                      </button>
                    ))}

                  {addHotspot && <div className="hotspot-crosshair">点击画面放置搜证光点</div>}

                  <div className="monitor-subtitle" onClick={(e) => { e.stopPropagation(); setEditingSubtitle(true); }}>
                    {line ? (
                      <>
                        <div className="monitor-subtitle-meta">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setSelectedLine((i) => Math.max(0, i - 1)); }}
                            disabled={selectedLine === 0}
                          >
                            <Icon name="chevronLeft" size={11} />
                          </button>
                          <select
                            value={line.speakerId}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateNode(node.id, { dialogue: node.dialogue.map((l) => (l.id === line.id ? { ...l, speakerId: e.target.value } : l)) })}
                          >
                            <option value="narrator">旁白</option>
                            {project.characters.map((c) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setSelectedLine((i) => Math.min(lines.length - 1, i + 1)); }}
                            disabled={selectedLine >= lines.length - 1}
                          >
                            <Icon name="chevronRight" size={11} />
                          </button>
                          <span className="muted tiny">{selectedLine + 1}/{lines.length}</span>
                        </div>
                        {editingSubtitle ? (
                          <input
                            autoFocus
                            className="subtitle-edit-input"
                            value={line.text}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateNode(node.id, { dialogue: node.dialogue.map((l) => (l.id === line.id ? { ...l, text: e.target.value } : l)) }, `node:${node.id}:line:${line.id}`)}
                            onBlur={() => setEditingSubtitle(false)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === 'Escape') setEditingSubtitle(false);
                            }}
                          />
                        ) : (
                          <div className="monitor-subtitle-text">{line.text}</div>
                        )}
                      </>
                    ) : (
                      <div className="monitor-subtitle-empty">本场还没有台词 · 点击开始编辑</div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="studio-preview-tools">
          <div className="studio-preview-info">
            <span className={`studio-shot-state${node.videoUrl ? ' is-ready' : ''}`}>{node.videoUrl ? '已成片' : node.keyframeUrl ? '已有分镜' : '待制作'}</span>
            <span>{project.aspect} · {Number(node.durationSec.toFixed(1))} 秒 · {node.dialogue.length} 句台词</span>
          </div>
          <div className="studio-preview-disclosures">
            <details className="studio-disclosure">
              <summary>预演设置</summary>
              <div className="studio-preview-settings">
                <label className="field">
                  <span className="field-label">场次类型</span>
                  <select className="select" value={node.type} onChange={(e) => setNodeType(node.id, e.target.value as StoryNode['type'])}>
                    <option value="video_scene">剧情抉择场</option>
                    <option value="investigation">搜证勘查场</option>
                    <option value="ai_dialogue">AI 交锋场</option>
                    <option value="ending">结局结算场</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">场景</span>
                  <select className="select" value={node.sceneId || ''} onChange={(e) => updateNode(node.id, { sceneId: e.target.value || undefined })}>
                    <option value="">未绑定场景</option>
                    {project.scenes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
                <div className="row wrap studio-preview-buttons">
                  <Button size="sm" icon="grid" aria-pressed={safeFrames} active={safeFrames} onClick={() => setSafeFrames((v) => !v)}>安全框</Button>
                  <Button size="sm" icon="film" onClick={() => { setRefineTab('image'); setRefineOpen(true); }}>
                    历史镜次 ({node.takes.length})
                  </Button>
                  {node.videoUrl && (
                    <Button size="sm" icon={node.videoHasNativeAudio ? 'volume' : 'mute'} onClick={() => updateNode(node.id, { videoHasNativeAudio: !node.videoHasNativeAudio })}>
                      {node.videoHasNativeAudio ? '原声' : '视频静音'}
                    </Button>
                  )}
                  {node.type === 'investigation' && (
                    <Button size="sm" variant={addHotspot ? 'primary' : 'outline'} icon="hotspot" onClick={() => setAddHotspot((v) => !v)}>
                      {addHotspot ? '取消放置光点' : '画面放光点'}
                    </Button>
                  )}
                </div>
              </div>
            </details>
            {outgoing.length > 0 && (
              <details className="studio-disclosure">
                <summary>接续场次 <span>{outgoing.length}</span></summary>
                <div className="studio-shot-exits">
                  {outgoing.map((edge) => {
                    const target = project.nodes.find((item) => item.id === edge.targetNodeId);
                    return target ? (
                      <button key={edge.id} type="button" onClick={() => onSelect(target.id)} title={edge.label}>
                        <span>{target.title}</span><Icon name="arrowRight" size={14} />
                      </button>
                    ) : null;
                  })}
                </div>
              </details>
            )}
          </div>
        </div>
      </section>

      <section className="stage-panels" aria-labelledby="production-title">
        <header className="studio-production-head">
          <h2 id="production-title">镜头制作</h2>
          <Button size="sm" variant="outline" icon="sparkles" onClick={() => {
            setRefineTab(panel === 'video' ? 'video' : panel === 'voice' ? 'voice' : 'image');
            setRefineOpen(true);
          }}>精修工作台</Button>
        </header>
        <div className="stage-panel-tabs" aria-label="制作内容">
          {[
            { id: 'keyframe', label: '首帧生图', icon: 'image' },
            { id: 'video', label: '视频生成', icon: 'video' },
            { id: 'voice', label: '对白配音', icon: 'mic' },
            { id: 'branch', label: '交互分支', icon: 'branch' },
          ].map((tab) => (
            <button key={tab.id} type="button" aria-pressed={panel === tab.id}
              className={`stage-tab${panel === tab.id ? ' is-active' : ''}`} onClick={() => setPanel(tab.id as Panel)}>
              <Icon name={tab.icon} size={16} />{tab.label}
            </button>
          ))}
        </div>

        <div className="stage-panel-body">
          {panel === 'keyframe' && (
            <div className="keyframe-panel">
              <div className="kp-col kp-mid">
                <div className="field">
                  <span className="field-label">首帧构图词</span>
                  <PromptEditor
                    value={node.imagePrompt}
                    onChange={(v) => updateNode(node.id, { imagePrompt: v }, `node:${node.id}:imagePrompt`)}
                    project={project}
                    node={node}
                    rows={4}
                  />
                </div>
                <div className="kp-mid-actions">
                  <Button size="sm" variant="ghost" icon="wand" loading={promptBusy} onClick={() => void refinePrompt('image')}>
                    AI 扩写构图词
                  </Button>
                  <Button size="sm" variant="ghost" icon="eye" onClick={() => setComposedOpen((v) => !v)}>
                    预览完整合成词
                  </Button>
                </div>
                {composedOpen && (
                  <pre className="composed-prompt">{composeImagePrompt(project, node)}</pre>
                )}
                <div className="toggle-grid">
                  <Toggle checked={node.includeGlobalStyle} onChange={(v) => updateNode(node.id, { includeGlobalStyle: v })} label="全局画风" />
                  <Toggle checked={node.includeSceneAnchor} onChange={(v) => updateNode(node.id, { includeSceneAnchor: v })} label="场景基准" />
                </div>
              </div>
              <div className="kp-col kp-right">
                <div className="section-label">景别焦段</div>
                <div className="shot-type-grid">
                  {(Object.keys(SHOT_TYPE_META) as Array<keyof typeof SHOT_TYPE_META>).map((shot) => (
                    <button
                      key={shot}
                      type="button"
                      className={`shot-type-btn${node.shotType === shot ? ' is-active' : ''}`}
                      title={SHOT_TYPE_META[shot].full}
                      aria-pressed={node.shotType === shot}
                      onClick={() => updateNode(node.id, { shotType: shot })}
                    >
                      <b>{SHOT_TYPE_META[shot].label}</b>
                    </button>
                  ))}
                </div>
                <div className="field">
                  <span className="field-label">画质规格</span>
                  <Segmented
                    size="sm"
                    value={node.quality}
                    onChange={(v) => updateNode(node.id, { quality: v as StoryNode['quality'] })}
                    options={[
                      { value: '480p', label: '标准' },
                      { value: '720p', label: '720P' },
                      { value: '1080p', label: '1080P' },
                    ]}
                  />
                </div>
                <div className="field">
                  <span className="field-label">连抽张数</span>
                  <Segmented
                    size="sm"
                    value={String(count)}
                    onChange={(v) => setCount(Number(v))}
                    options={[
                      { value: '1', label: '1 张' },
                      { value: '2', label: '2 张' },
                      { value: '4', label: '4 张' },
                    ]}
                  />
                </div>
                <div className="field">
                  <span className="field-label">生图模型</span>
                  <ModelSelect modality="image" value={imageModelId} defaultModelId={project.defaults.imageModel} onChange={setImageModelId} />
                </div>
              </div>
              <details className="studio-disclosure studio-panel-references">
                <summary>首帧素材与参考图</summary>
                <div className="studio-reference-body">
                  <div className="kp-thumb">
                    {node.keyframeUrl ? <MediaImg src={node.keyframeUrl} alt="首帧" /> : <div className="kp-thumb-empty"><Icon name="image" size={18} /> 暂无首帧</div>}
                    <label className="kp-upload">
                      <Icon name="upload" size={12} /> 上传
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const res = await compressImageFile(file, 1400);
                          updateNode(node.id, { keyframeUrl: res.dataUrl });
                        }}
                      />
                    </label>
                  </div>
                  <div className="kp-refs">
                    <div className="kp-refs-head">参考图</div>
                    <div className="kp-ref-grid">
                      {chars.map((c, i) => (
                        <div key={c.id} className="kp-ref">
                          <MediaImg src={c.avatarUrl || c.referenceImageUrls[0]} alt={c.name} />
                          <span>参考图{i + 1}</span>
                        </div>
                      ))}
                      {scene && (
                        <div className="kp-ref">
                          <MediaImg src={scene.referenceImageUrl} alt={scene.name} />
                          <span>参考图{chars.length + 1}</span>
                        </div>
                      )}
                    </div>
                    {parentEdge && (
                      <Button size="sm" variant="ghost" icon="link" onClick={extractPrevTail}>
                        上场尾帧
                      </Button>
                    )}
                  </div>
                </div>
              </details>
            </div>
          )}

          {panel === 'video' && (
            <div className="video-panel">
              <div className="vp-top">
                <Segmented
                  value={node.videoMode}
                  onChange={(v) => updateNode(node.id, { videoMode: v as StoryNode['videoMode'] })}
                  options={[
                    { value: 'r2v_multishot', label: '多镜实拍 R2V' },
                    { value: 'i2v_keyframe', label: '首帧过渡 I2V' },
                  ]}
                />
                <span className="muted tiny">{VIDEO_MODE_META[node.videoMode].full}</span>
                <div className="spacer" />
                <Button size="sm" variant="ghost" icon="link" onClick={extractPrevTail} disabled={!parentEdge}>上场尾帧</Button>
                <Button size="sm" variant="ghost" icon="link" onClick={captureNextHead} disabled={!nextNode}>抓下场首帧</Button>
              </div>
              <div className="vp-grid">
                <div className="vp-col vp-mid">
                  <div className="field">
                    <span className="field-label">视频调度词</span>
                    <PromptEditor
                      value={node.videoPrompt}
                      onChange={(v) => updateNode(node.id, { videoPrompt: v }, `node:${node.id}:videoPrompt`)}
                      project={project}
                      node={node}
                      rows={5}
                    />
                  </div>
                  <div className="vp-actions">
                    <Button size="sm" variant="ghost" icon="spark" loading={promptBusy} onClick={() => void refinePrompt('video')}>
                      AI 重写调度词
                    </Button>
                    <select
                      className="select select-sm"
                      value={node.actingIntensity}
                      onChange={(e) => updateNode(node.id, { actingIntensity: e.target.value as StoryNode['actingIntensity'] })}
                    >
                      <option value="restrained">内敛克制</option>
                      <option value="natural">自然电影感</option>
                      <option value="dramatic">短剧高张力</option>
                    </select>
                    <select
                      className="select select-sm"
                      value={node.motionStyle}
                      onChange={(e) => updateNode(node.id, { motionStyle: e.target.value as StoryNode['motionStyle'] })}
                    >
                      <option value="steady">稳定硬切</option>
                      <option value="motivated">动机推进</option>
                      <option value="dynamic">手持高动感</option>
                    </select>
                    <select
                      className="select select-sm"
                      value=""
                      onChange={(e) => {
                        if (!e.target.value) return;
                        updateNode(node.id, { videoPrompt: `${node.videoPrompt}。${e.target.value}` });
                        e.target.value = '';
                      }}
                    >
                      <option value="">+ 运镜调度…</option>
                      {SHOT_PRESETS.map((p) => (
                        <option key={p.label} value={p.text}>{p.label}</option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="wand"
                      onClick={() => {
                        mutate((draft) => {
                          for (const n of draft.nodes) {
                            if (n.type !== 'ending') n.videoPrompt = rewriteVideoPrompt(draft, n);
                          }
                        });
                        toast('已为非结局场次应用调度词模板', 'success');
                      }}
                    >
                      套用全剧模板
                    </Button>
                  </div>
                  <details className="vp-live-prompt studio-disclosure">
                    <summary>预览完整合成词</summary>
                    <pre>{composeVideoPrompt(project, node)}</pre>
                  </details>
                </div>
                <div className="vp-col vp-right">
                  <div className="field">
                    <label className="field-label" htmlFor="directorVideoResolution">视频分辨率</label>
                    <select id="directorVideoResolution" className="input input-sm" value={resolution}
                      onChange={event => updateNode(node.id, { videoResolution: event.target.value || undefined })}>
                      <option value="">按模型选择</option>
                      {resolution && !activeVideoOptions.resolutions.includes(resolution) && <option value={resolution}>{resolution}（当前不可用）</option>}
                      {activeVideoOptions.resolutions.map(value => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <span className="field-label">时长</span>
                    <div className="duration-row">
                      <input
                        className="input input-sm mono"
                        type="number"
                        min={minDuration}
                        max={maxDuration}
                        value={node.durationSec}
                        onChange={(e) => updateNode(node.id, { durationSec: Math.max(minDuration, Math.min(maxDuration, Number(e.target.value) || minDuration)) })}
                      />
                      <Button size="sm" variant="ghost" icon="clock" onClick={() => updateNode(node.id, { durationSec: alignDuration(node) })}>对齐</Button>
                      <span className="muted tiny">台词约 {dialogueTotalSeconds(node).toFixed(1)}s</span>
                    </div>
                    <div className="duration-pills">
                      {activeVideoOptions.durations.map((d) => (
                        <button key={d} type="button" className={`duration-pill${node.durationSec === d ? ' is-active' : ''}`} onClick={() => updateNode(node.id, { durationSec: d })}>
                          {d}s
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="directorVideoModel">AICCI 视频模型</label>
                    <select id="directorVideoModel" className="input input-sm" value={project.videoModelId || ''}
                      onChange={event => mutate(draft => { draft.videoModelId = event.target.value || undefined; })}>
                      <option value="">跟随剧目默认{!project.videoModelId && videoStatus?.modelName ? ` · ${videoStatus.modelName}` : ''}</option>
                      {project.videoModelId && !videoStatus?.choices.some(choice => choice.modelId === project.videoModelId) &&
                        <option value={project.videoModelId}>上次选择的模型（当前不可用）</option>}
                      {videoStatus?.choices.map(choice => <option key={choice.modelId} value={choice.modelId}>{choice.modelName}</option>)}
                    </select>
                    {videoStatus?.maxImages !== undefined && <span className="muted tiny">参考图最多 {videoStatus.maxImages} 张</span>}
                    {!videoStatus?.available && <span className="muted tiny">{videoStatus?.message || '等待连接视频后端'}</span>}
                  </div>
                </div>
                <details className="studio-disclosure studio-panel-references">
                  <summary>视频参考素材</summary>
                  <div className="studio-video-references">
                    <div className="section-label">{node.videoMode === 'r2v_multishot' ? '多模态主体锁定槽' : '首尾双帧锚定槽'}</div>
                    <div className="kp-ref-grid">
                      {chars.map((c, i) => (
                        <div key={c.id} className="kp-ref">
                          <MediaImg src={c.avatarUrl || c.referenceImageUrls[0]} alt={c.name} />
                          <span>{c.name} · 图{i + 1}</span>
                        </div>
                      ))}
                      {scene && (
                        <div className="kp-ref">
                          <MediaImg src={scene.referenceImageUrl} alt={scene.name} />
                          <span>{scene.name}</span>
                        </div>
                      )}
                      <div className="kp-ref">
                        <MediaImg src={node.keyframeUrl} alt="起始首帧" />
                        <span>起始首帧</span>
                      </div>
                      <div className="kp-ref">
                        <MediaImg src={node.lastFrameUrl} alt="目标尾帧" />
                        <span>目标尾帧</span>
                      </div>
                    </div>
                    <label className="kp-upload" style={{ marginTop: 8 }}>
                      <Icon name="upload" size={12} /> 上传本地成片
                      <input
                        type="file"
                        accept="video/*"
                        hidden
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const ref = await putResource(file);
                          updateNode(node.id, { videoUrl: ref });
                          toast('已上传并挂载本地剪辑成片', 'success');
                        }}
                      />
                    </label>
                  </div>
                </details>
              </div>
            </div>
          )}

          {panel === 'voice' && (
            <div className="voice-panel">
              <DialogueEditor
                node={node}
                project={project}
                onChange={(patch) => updateNode(node.id, patch)}
                onEnqueueTTS={(lineId) => {
                  const res = enqueue({
                    type: 'node_tts',
                    targetId: node.id,
                    targetLabel: `${node.title}${lineId ? ' · 单句配音' : ' · 整场配音'}`,
                    nodeId: node.id,
                    lineId,
                    modelId: project.defaults.ttsModel,
                  });
                  if (!res.ok) toast(res.error || '提交失败', 'error');
                }}
              />
            </div>
          )}

          {panel === 'branch' && (
            <div className="branch-panel">
              {node.type === 'video_scene' && <label className="studio-timecode">
                <span><b>选项出场</b><small>有成片时按视频时间轴触发。</small></span>
                <select className="select select-sm" value={node.choiceLeadMs || 0}
                  onChange={(event) => updateNode(node.id, { choiceLeadMs: Number(event.target.value) })}>
                  <option value={0}>视频结束后</option>
                  <option value={1000}>片尾前 1 秒</option>
                  <option value={2000}>片尾前 2 秒</option>
                  <option value={3000}>片尾前 3 秒</option>
                </select>
              </label>}
              <BranchEditor
                node={node}
                project={project}
                onChange={(patch) => updateNode(node.id, patch)}
                onCreateDownstream={(sourceId, type) => {
                  const source = project.nodes.find((n) => n.id === sourceId);
                  if (!source) return;
                  const child = {
                    ...source,
                    id: uid('node'),
                    title: `新${type === 'ending' ? '结局' : '场次'}`,
                    type,
                    x: source.x + 360,
                    y: source.y,
                    choices: [],
                    hotspots: [],
                    investigationChoices: [],
                    outcomes: [],
                    fallbackTargetNodeId: undefined,
                    nextNodeIdAfterInvestigation: undefined,
                    takes: [],
                    keyframeUrl: undefined,
                    videoUrl: undefined,
                    dialogue: [],
                    ...(type === 'ending' ? { endingTag: 'normal' as const, summary: '在这里写下这个结局的复盘寄语。' } : {}),
                  };
                  addNode(child);
                  updateNode(sourceId, {
                    choices: [
                      ...source.choices,
                      { id: uid('choice'), label: `前往「${child.title}」`, targetNodeId: child.id, effects: [], isDefaultOnTimeout: source.choices.length === 0 },
                    ],
                  });
                  onSelect(child.id);
                }}
              />
            </div>
          )}
        </div>
        {(panel === 'keyframe' || panel === 'video') && (
          <footer className="studio-production-foot">
            {panel === 'keyframe' ? (
              <Button variant="primary" icon="wand" onClick={generateKeyframe}>生成首帧</Button>
            ) : (
              <Button variant="primary" icon="video" onClick={generateVideo}>
                开拍视频{videoQuote != null && ` · 预估 ¥${videoQuote.toFixed(2)}`}
              </Button>
            )}
          </footer>
        )}
      </section>

      <RefineStudioModal
        open={refineOpen}
        onClose={() => setRefineOpen(false)}
        nodeId={node.id}
        initialTab={refineTab}
      />
    </div>
  );
}
