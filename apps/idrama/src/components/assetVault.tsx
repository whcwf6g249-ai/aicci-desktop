import React, { useRef, useState } from 'react';
import type { Character, EmotionWeights, SceneAsset, VariableDef, VariableType } from '../types';
import { ASPECT_OPTIONS, EMOTION_DIMENSIONS, PRESET_VOICES } from '../constants';
import { useStudio } from '../state/studioContext';
import { useRenderQueue } from '../state/renderQueueStore';
import { compressImageFile } from '../lib/media';
import { putResource } from '../lib/storage';
import { speakLine } from '../lib/speech';
import { Badge, Button, Icon, IconButton, MediaImg, Segmented, useMediaSrc } from './ui/ui';

type Tab = 'characters' | 'scenes' | 'variables' | 'global';

function AudioPlayer({ src, className }: { src?: string; className?: string }) {
  const resolved = useMediaSrc(src);
  if (!resolved) return null;
  return <audio className={className} controls src={resolved} preload="metadata" />;
}

export default function AssetVault({ onOpenMarket, onClose }: { onOpenMarket: () => void; onClose: () => void }) {
  const {
    project,
    updateMeta,
    updateCharacter,
    removeCharacter,
    addCharacter,
    updateScene,
    removeScene,
    addScene,
    addVariable,
    updateVariable,
    removeVariable,
    toast,
  } = useStudio();
  const { enqueue } = useRenderQueue();
  const [tab, setTab] = useState<Tab>('characters');
  const [newVar, setNewVar] = useState<{ key: string; label: string; type: VariableType; initial: string }>({
    key: '',
    label: '',
    type: 'number',
    initial: '0',
  });
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  if (!project) return null;

  const runJob = (input: Parameters<typeof enqueue>[0]) => {
    const res = enqueue(input);
    if (!res.ok) toast(res.error || '任务提交失败', 'error');
    else toast(`已提交 ${input.targetLabel} 生成任务`, 'success');
  };

  const generateCharacter = (character: Character) => {
    runJob({
      type: 'character_image',
      targetId: character.id,
      targetLabel: `${character.name} 定妆照`,
      modelId: project.defaults.imageModel,
      payload: { prompt: character.visualAnchorPrompt },
    });
  };

  const uploadCharacterImage = async (character: Character, files: FileList | null) => {
    if (!files?.length) return;
    const urls: string[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      const res = await compressImageFile(file, 900);
      urls.push(res.dataUrl);
    }
    if (!urls.length) return;
    const next = [...urls, ...character.referenceImageUrls].slice(0, 4);
    updateCharacter(character.id, {
      referenceImageUrls: next,
      avatarUrl: character.avatarUrl || next[0],
    });
    toast(`已绑定 ${urls.length} 张一致性参考图`, 'success');
  };

  const startRecord = async (character: Character) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const ref = await putResource(blob);
        updateCharacter(character.id, {
          voice: { ...character.voice, referenceAudioUrl: ref, referenceAudioName: '麦克风干音' },
        });
        setRecordingId(null);
        toast('干音已录制并挂载为克隆参考', 'success');
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecordingId(character.id);
      toast('正在录音，再次点击「停止」完成', 'info');
    } catch {
      toast('无法访问麦克风，请检查浏览器权限', 'error');
    }
  };

  const stopRecord = () => {
    recorderRef.current?.stop();
    recorderRef.current = null;
  };

  const uploadAudio = async (character: Character, file: File | undefined) => {
    if (!file) return;
    const ref = await putResource(file);
    updateCharacter(character.id, {
      voice: { ...character.voice, referenceAudioUrl: ref, referenceAudioName: file.name },
    });
    toast('参考音频已上传', 'success');
  };

  return (
    <aside className="asset-drawer" aria-label="资产库">
      <header className="asset-drawer-head">
        <strong>资产库</strong>
        <IconButton icon="close" label="关闭资产库" onClick={onClose} />
      </header>
      <div className="asset-tabs">
        {[
          { id: 'characters', label: `角色`, icon: 'users' },
          { id: 'scenes', label: '场景', icon: 'scene' },
          { id: 'variables', label: `变量`, icon: 'variable' },
          { id: 'global', label: '全局', icon: 'globe' },
        ].map((t) => (
          <button key={t.id} type="button" className={`asset-tab${tab === t.id ? ' is-active' : ''}`} onClick={() => setTab(t.id as Tab)}>
            <Icon name={t.icon} size={13} />
            {t.label}
          </button>
        ))}
      </div>

      <div className="asset-body scroll-y">
        {tab === 'characters' && (
          <div className="asset-section">
            <div className="asset-section-head">
              <span>角色档案 · 跨场锁卡</span>
              <Button size="sm" icon="plus" onClick={() => addCharacter()}>
                角色
              </Button>
            </div>
            {project.characters.map((c) => (
              <div key={c.id} className="character-card">
                <div className="character-head">
                  <div className="character-avatar">
                    <MediaImg src={c.avatarUrl || c.referenceImageUrls[0]} alt={c.name} />
                    <label className="avatar-upload" title="上传参考图">
                      <Icon name="upload" size={11} />
                      <input type="file" accept="image/*" multiple hidden onChange={(e) => void uploadCharacterImage(c, e.target.files)} />
                    </label>
                  </div>
                  <div className="character-head-main">
                    <input
                      className="input input-sm"
                      value={c.name}
                      onChange={(e) => updateCharacter(c.id, { name: e.target.value })}
                    />
                    <div className="character-actions">
                      <Button size="sm" variant="ghost" icon="wand" onClick={() => generateCharacter(c)}>
                        定妆
                      </Button>
                      <Button size="sm" variant="ghost" icon="mic" onClick={() => (recordingId === c.id ? stopRecord() : void startRecord(c))}>
                        {recordingId === c.id ? '停止' : '录干音'}
                      </Button>
                      <IconButton icon="trash" label="删除角色" onClick={() => removeCharacter(c.id)} />
                    </div>
                  </div>
                </div>
                <textarea
                  className="textarea"
                  rows={2}
                  value={c.persona}
                  placeholder="性格与台词口吻（20~35 字）"
                  onChange={(e) => updateCharacter(c.id, { persona: e.target.value })}
                />
                <textarea
                  className="textarea"
                  rows={2}
                  value={c.visualAnchorPrompt}
                  placeholder="外貌与常服锚点（只写跨场恒定特征，严禁临时道具）"
                  onChange={(e) => updateCharacter(c.id, { visualAnchorPrompt: e.target.value })}
                />
                <div className="ref-thumbs">
                  {c.referenceImageUrls.map((url, i) => (
                    <div key={i} className="ref-thumb">
                      <img src={url} alt={`参考 ${i + 1}`} />
                      <button type="button" onClick={() => updateCharacter(c.id, { referenceImageUrls: c.referenceImageUrls.filter((_, idx) => idx !== i) })}>
                        <Icon name="close" size={10} />
                      </button>
                    </div>
                  ))}
                  <span className="muted tiny">参考图 {c.referenceImageUrls.length}/4</span>
                </div>
                <div className="voice-row">
                  <select
                    className="select select-sm"
                    value={c.voice.presetVoiceId || ''}
                    onChange={(e) => updateCharacter(c.id, { voice: { ...c.voice, presetVoiceId: e.target.value } })}
                  >
                    <option value="">选择内置中文声线…</option>
                    {PRESET_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} · {v.tags}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="icon-btn"
                    title="试听声线"
                    onClick={() => speakLine({ id: 'p', speakerId: c.id, text: `我是${c.name}，这段声线可以吗？`, emotionWeights: c.voice.emotionWeights }, c)}
                  >
                    <Icon name="play" size={13} />
                  </button>
                  <label className="icon-btn" title="上传参考音频">
                    <Icon name="upload" size={13} />
                    <input type="file" accept=".wav,.mp3,.m4a,audio/*" hidden onChange={(e) => void uploadAudio(c, e.target.files?.[0])} />
                  </label>
                </div>
                {c.voice.referenceAudioUrl && (
                  <div className="voice-ref">
                    <Badge tone="cyan">IndexTTS-2 克隆参考</Badge>
                    <span className="muted tiny ellipsis">{c.voice.referenceAudioName || '已挂载'}</span>
                  </div>
                )}
                {c.voice.referenceAudioUrl && <AudioPlayer src={c.voice.referenceAudioUrl} className="bgm-player" />}
                <details className="emotion-details">
                  <summary>
                    八维情绪向量 · {c.voice.emotionWeights.calm.toFixed(1)} 平静 / {c.voice.emotionWeights.sad.toFixed(1)} 悲伤
                  </summary>
                  <div className="emotion-sliders">
                    {EMOTION_DIMENSIONS.map((dim) => (
                      <label key={dim.key} className="emotion-slider">
                        <span>{dim.label}</span>
                        <input
                          type="range"
                          className="slider"
                          min={0}
                          max={1}
                          step={0.1}
                          value={c.voice.emotionWeights[dim.key]}
                          onChange={(e) =>
                            updateCharacter(c.id, {
                              voice: {
                                ...c.voice,
                                emotionWeights: { ...c.voice.emotionWeights, [dim.key]: Number(e.target.value) },
                              },
                            })
                          }
                        />
                        <em className="mono">{c.voice.emotionWeights[dim.key].toFixed(1)}</em>
                      </label>
                    ))}
                    <label className="emotion-slider">
                      <span>语速</span>
                      <input
                        type="range"
                        className="slider"
                        min={0.75}
                        max={1.5}
                        step={0.05}
                        value={c.voice.speed}
                        onChange={(e) => updateCharacter(c.id, { voice: { ...c.voice, speed: Number(e.target.value) } })}
                      />
                      <em className="mono">{c.voice.speed.toFixed(2)}x</em>
                    </label>
                    <label className="check-line">
                      <input
                        type="checkbox"
                        checked={c.voice.randomEmotion}
                        onChange={(e) => updateCharacter(c.id, { voice: { ...c.voice, randomEmotion: e.target.checked } })}
                      />
                      随机情绪采样
                    </label>
                  </div>
                </details>
              </div>
            ))}
            {project.characters.length === 0 && <div className="asset-empty">还没有角色，点击右上角「+ 角色」创建第一张档案卡。</div>}
          </div>
        )}

        {tab === 'scenes' && (
          <div className="asset-section">
            <div className="asset-section-head">
              <span>实景空间 · 空镜锁卡</span>
              <Button size="sm" icon="plus" onClick={() => addScene()}>
                场景
              </Button>
            </div>
            {project.scenes.map((s) => (
              <div key={s.id} className="scene-card">
                <div className="scene-cover">
                  <MediaImg src={s.referenceImageUrl} alt={s.name} />
                  <div className="scene-actions">
                    <label className="scene-upload" title="上传基准图">
                      <Icon name="upload" size={11} />
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const res = await compressImageFile(file, 1000);
                          updateScene(s.id, { referenceImageUrl: res.dataUrl });
                        }}
                      />
                    </label>
                  </div>
                </div>
                <input className="input input-sm" value={s.name} onChange={(e) => updateScene(s.id, { name: e.target.value })} />
                <textarea
                  className="textarea"
                  rows={3}
                  value={s.environmentPrompt}
                  placeholder="纯物理空间结构、陈设与主光源，不写人物动作"
                  onChange={(e) => updateScene(s.id, { environmentPrompt: e.target.value })}
                />
                <div className="row" style={{ gap: 6 }}>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="image"
                    onClick={() =>
                      runJob({ type: 'scene_image', targetId: s.id, targetLabel: `${s.name} 空镜`, modelId: project.defaults.imageModel })
                    }
                  >
                    基准图
                  </Button>
                  <Button size="sm" variant="ghost" icon="trash" onClick={() => removeScene(s.id)}>
                    删除
                  </Button>
                </div>
                <div className="bgm-row">
                  <input
                    className="input input-sm"
                    value={s.bgmPrompt || ''}
                    placeholder="Suno 章节纯音乐提示词…"
                    onChange={(e) => updateScene(s.id, { bgmPrompt: e.target.value })}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="music"
                    onClick={() =>
                      runJob({ type: 'scene_bgm', targetId: s.id, targetLabel: `${s.name} 配乐`, modelId: project.defaults.musicModel })
                    }
                  >
                    配乐
                  </Button>
                </div>
                <div className="bgm-style-row">
                  <input
                    className="input input-sm"
                    value={s.bgmStyleTags || ''}
                    placeholder="曲风标签，如 dark suspense cello"
                    onChange={(e) => updateScene(s.id, { bgmStyleTags: e.target.value })}
                  />
                  <label className="check-line">
                    <input type="checkbox" checked={s.bgmInstrumental !== false} onChange={(e) => updateScene(s.id, { bgmInstrumental: e.target.checked })} />
                    纯音乐
                  </label>
                </div>
                {s.bgmUrl && <AudioPlayer src={s.bgmUrl} className="bgm-player" />}
              </div>
            ))}
            {project.scenes.length === 0 && <div className="asset-empty">还没有场景，点击「+ 场景」建立空间基准卡。</div>}
          </div>
        )}

        {tab === 'variables' && (
          <div className="asset-section">
            <div className="asset-section-head">
              <span>全局状态变量表</span>
              <Badge tone="neutral">{project.variables.length} 个</Badge>
            </div>
            {project.variables.map((v) => (
              <div key={v.key} className="variable-card">
                <div className="variable-head">
                  <code className="variable-key">vars.{v.key}</code>
                  <button type="button" className="icon-btn" onClick={() => removeVariable(v.key)}>
                    <Icon name="trash" size={12} />
                  </button>
                </div>
                <input className="input input-sm" value={v.label} onChange={(e) => updateVariable(v.key, { label: e.target.value })} />
                <div className="variable-row">
                  <select className="select select-sm" value={v.type} onChange={(e) => updateVariable(v.key, { type: e.target.value as VariableType })}>
                    <option value="number">数值</option>
                    <option value="boolean">布尔</option>
                    <option value="string">文本</option>
                  </select>
                  {v.type === 'boolean' ? (
                    <select className="select select-sm" value={String(v.initial)} onChange={(e) => updateVariable(v.key, { initial: e.target.value === 'true' })}>
                      <option value="false">false</option>
                      <option value="true">true</option>
                    </select>
                  ) : (
                    <input
                      className="input input-sm"
                      value={String(v.initial)}
                      onChange={(e) => updateVariable(v.key, { initial: v.type === 'number' ? Number(e.target.value) || 0 : e.target.value })}
                      placeholder="初始值"
                    />
                  )}
                </div>
              </div>
            ))}
            <div className="new-variable">
              <div className="section-label">添加新变量</div>
              <input
                className="input input-sm"
                placeholder="键名，如 trust"
                value={newVar.key}
                onChange={(e) => setNewVar({ ...newVar, key: e.target.value.replace(/[^A-Za-z0-9_]/g, '') })}
              />
              <div className="row" style={{ gap: 6 }}>
                <input className="input input-sm" placeholder="显示名称" value={newVar.label} onChange={(e) => setNewVar({ ...newVar, label: e.target.value })} />
                <select className="select select-sm" value={newVar.type} onChange={(e) => setNewVar({ ...newVar, type: e.target.value as VariableType, initial: e.target.value === 'boolean' ? 'false' : e.target.value === 'number' ? '0' : '' })}>
                  <option value="number">数值</option>
                  <option value="boolean">布尔</option>
                  <option value="string">文本</option>
                </select>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <input className="input input-sm" placeholder="初始值" value={newVar.initial} onChange={(e) => setNewVar({ ...newVar, initial: e.target.value })} />
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    if (!newVar.key) {
                      toast('请填写变量键名', 'warning');
                      return;
                    }
                    if (project.variables.some((v) => v.key === newVar.key)) {
                      toast('变量键名已存在', 'warning');
                      return;
                    }
                    addVariable({
                      key: newVar.key,
                      label: newVar.label || newVar.key,
                      type: newVar.type,
                      initial:
                        newVar.type === 'number'
                          ? Number(newVar.initial) || 0
                          : newVar.type === 'boolean'
                            ? newVar.initial === 'true'
                            : newVar.initial,
                    });
                    setNewVar({ key: '', label: '', type: 'number', initial: '0' });
                  }}
                >
                  添加
                </Button>
              </div>
            </div>
          </div>
        )}

        {tab === 'global' && (
          <div className="asset-section">
            <div className="asset-section-head">
              <span>全局制式与宣发物料</span>
              <Button size="sm" variant="ghost" icon="cube" onClick={onOpenMarket}>
                模型广场
              </Button>
            </div>
            <label className="field">
              <span className="field-label">剧集画幅比例</span>
              <select className="select" value={project.aspect} onChange={(e) => updateMeta({ aspect: e.target.value as typeof project.aspect })}>
                {ASPECT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">全局美术画风（artStylePrompt）</span>
              <textarea
                className="textarea"
                rows={4}
                value={project.artStylePrompt}
                onChange={(e) => updateMeta({ artStylePrompt: e.target.value }, 'global:artStyle')}
              />
            </label>
            <div className="poster-grid">
              <div className="poster-card">
                <MediaImg src={project.posterVerticalUrl} alt="竖版主海报" className="poster-vertical" />
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="small">9:16 竖版封面</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="wand"
                    onClick={() =>
                      runJob({ type: 'project_poster_vertical', targetId: project.id, targetLabel: '9:16 主海报', modelId: project.defaults.imageModel })
                    }
                  >
                    AI 生成
                  </Button>
                </div>
              </div>
              <div className="poster-card">
                <MediaImg src={project.posterCardUrl} alt="3:4 详情封面" className="poster-card-img" />
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="small">3:4 详情封面</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="wand"
                    onClick={() =>
                      runJob({ type: 'project_poster_card', targetId: project.id, targetLabel: '3:4 封面', modelId: project.defaults.imageModel })
                    }
                  >
                    AI 生成
                  </Button>
                </div>
              </div>
            </div>
            <div className="model-slot-summary">
              <div className="section-label">全剧默认模型槽位</div>
              {[
                ['视频', project.defaults.videoModel],
                ['生图', project.defaults.imageModel],
                ['编剧', project.defaults.chatModel],
                ['配音', project.defaults.ttsModel],
                ['配乐', project.defaults.musicModel],
              ].map(([label, id]) => (
                <div key={label} className="slot-line">
                  <span className="muted">{label}</span>
                  <code>{id}</code>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
