import React, { useMemo, useRef, useState } from 'react';
import type { DialogueLine, EmotionPresetId, StoryNode, StoryProject } from '../../types';
import { DEFAULT_EMOTIONS, EMOTION_PRESETS } from '../../constants';
import { playDialogueSequence, speakLine, stopSpeech } from '../../lib/speech';
import { putResource, resolveMediaUrl } from '../../lib/storage';
import { uid } from '../../lib/ids';
import { Button, Icon } from '../ui/ui';

function timecode(line: DialogueLine): string | null {
  if (typeof line.startMs !== 'number' || typeof line.endMs !== 'number') return null;
  return `${(line.startMs / 1000).toFixed(1)}–${(line.endMs / 1000).toFixed(1)}s`;
}

export function DialogueEditor({
  node,
  project,
  onChange,
  onEnqueueTTS,
  compact,
}: {
  node: StoryNode;
  project: StoryProject;
  onChange: (patch: Partial<StoryNode>) => void;
  onEnqueueTTS: (lineId?: string) => void;
  compact?: boolean;
}) {
  const [playingIndex, setPlayingIndex] = useState<number | null>(null);
  const [timingError, setTimingError] = useState('');
  const voice = useRef<HTMLAudioElement | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);

  const totalSeconds = useMemo(
    () => node.dialogue.reduce((s, l) => s + (l.durationMs ? l.durationMs / 1000 : l.text.length / 4.2), 0),
    [node.dialogue],
  );

  const updateLine = (lineId: string, patch: Partial<DialogueLine>) => {
    onChange({
      dialogue: node.dialogue.map((line) => (line.id === lineId ? { ...line, ...patch } : line)),
    });
  };

  const addLine = () => {
    const line: DialogueLine = {
      id: uid('line'),
      speakerId: project.characters[0]?.id || 'narrator',
      text: '',
      emotionPreset: 'calm',
      emotionWeights: { ...DEFAULT_EMOTIONS },
    };
    onChange({ dialogue: [...node.dialogue, line] });
  };

  const removeLine = (lineId: string) => {
    onChange({ dialogue: node.dialogue.filter((l) => l.id !== lineId) });
  };

  const applyPreset = (line: DialogueLine, presetId: EmotionPresetId) => {
    const preset = EMOTION_PRESETS[presetId];
    updateLine(line.id, {
      emotionPreset: presetId,
      emotionWeights: { ...DEFAULT_EMOTIONS, ...preset.weights } as DialogueLine['emotionWeights'],
    });
  };

  const preview = async (line: DialogueLine) => {
    voice.current?.pause();
    if (line.audioUrl) {
      const url = await resolveMediaUrl(line.audioUrl).catch(() => undefined);
      if (url) {
        stopSpeech();
        voice.current = new Audio(url);
        await voice.current.play().catch(() => setTimingError('该配音文件无法播放'));
        return;
      }
      setTimingError('找不到该配音文件');
      return;
    }
    const character = project.characters.find((c) => c.id === line.speakerId);
    speakLine(line, character);
    window.setTimeout(() => setPlayingIndex(null), 200);
  };

  function setTime(line: DialogueLine, field: 'startMs' | 'endMs', input: HTMLInputElement) {
    const value = input.value === '' ? undefined : Math.round(Number(input.value) * 1000);
    const startMs = field === 'startMs' ? value : line.startMs;
    const endMs = field === 'endMs' ? value : line.endMs;
    if ((value !== undefined && (!Number.isFinite(value) || value < 0)) ||
      (startMs !== undefined && endMs !== undefined && endMs <= startMs)) {
      setTimingError('结束时间须大于开始时间');
      input.value = line[field] === undefined ? '' : String(line[field] / 1000);
      return;
    }
    setTimingError('');
    updateLine(line.id, { startMs, endMs, durationMs: startMs !== undefined && endMs !== undefined ? endMs - startMs : undefined });
  }

  async function attachVoice(line: DialogueLine, file: File | undefined) {
    if (!file) return;
    try {
      const audioUrl = await putResource(file);
      updateLine(line.id, { audioUrl, ttsReady: true });
      setTimingError('');
    } catch {
      setTimingError('配音文件保存失败');
    }
  }

  const playAll = () => {
    if (cancelRef.current) {
      cancelRef.current();
      cancelRef.current = null;
      setPlayingIndex(null);
      return;
    }
    const cancel = playDialogueSequence(node.dialogue, project.characters, setPlayingIndex, () => {
      setPlayingIndex(null);
      cancelRef.current = null;
    });
    cancelRef.current = cancel;
  };

  return (
    <div className={`dialogue-editor${compact ? ' is-compact' : ''}`}>
      <div className="dialogue-head">
        <div>
          <div className="section-label">对白配音</div>
          <div className="muted small">
            本场共 {node.dialogue.length} 句台词 · 预估总长 {totalSeconds.toFixed(1)}s
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Button size="sm" icon="plus" onClick={addLine}>
            加一句
          </Button>
          <Button size="sm" variant="ghost" icon={playingIndex !== null ? 'pause' : 'play'} onClick={playAll}>
            {playingIndex !== null ? '停止试听' : '整场试听'}
          </Button>
          <Button size="sm" variant="secondary" icon="mic" onClick={() => onEnqueueTTS()}>
            生成整场配音
          </Button>
        </div>
      </div>

      <div className="dialogue-list">
        {node.dialogue.map((line, index) => {
          const speaker = project.characters.find((c) => c.id === line.speakerId);
          const tc = timecode(line);
          return (
            <div key={line.id} className={`dialogue-row${playingIndex === index ? ' is-playing' : ''}`}>
              <div className="dialogue-index mono">{(index + 1).toString().padStart(2, '0')}</div>
              <div className="dialogue-main">
                <div className="dialogue-meta">
                  <select
                    className="select select-sm speaker-select"
                    value={line.speakerId}
                    onChange={(e) => updateLine(line.id, { speakerId: e.target.value })}
                  >
                    <option value="narrator">旁白</option>
                    {project.characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <span className="dialogue-emotions">
                    {(Object.keys(EMOTION_PRESETS) as EmotionPresetId[]).slice(0, 5).map((presetId) => (
                      <button
                        key={presetId}
                        type="button"
                        className={`emotion-chip${line.emotionPreset === presetId ? ' is-active' : ''}`}
                        onClick={() => applyPreset(line, presetId)}
                      >
                        {EMOTION_PRESETS[presetId].label}
                      </button>
                    ))}
                  </span>
                  <div className="spacer" />
                  {tc && <span className="timecode">{tc}</span>}
                  {line.audioUrl && <span className="tts-ready"><Icon name="check" size={11} /> 已挂配音</span>}
                </div>
                <textarea
                  className="textarea dialogue-text"
                  rows={1}
                  value={line.text}
                  placeholder={line.speakerId === 'narrator' ? '旁白 / 环境描写…' : `写下 ${speaker?.name || '角色'} 的台词…`}
                  onChange={(e) => updateLine(line.id, { text: e.target.value })}
                  onInput={(e) => {
                    const el = e.currentTarget;
                    el.style.height = 'auto';
                    el.style.height = `${Math.min(120, el.scrollHeight)}px`;
                  }}
                />
                {!compact && (
                  <div className="studio-cue-fields">
                    <label>起点（秒）<input key={line.startMs ?? 'start'} className="input input-sm mono" type="number" min="0" step="0.01"
                      defaultValue={line.startMs === undefined ? '' : line.startMs / 1000} onBlur={(event) => setTime(line, 'startMs', event.currentTarget)} /></label>
                    <label>终点（秒）<input key={line.endMs ?? 'end'} className="input input-sm mono" type="number" min="0" step="0.01"
                      defaultValue={line.endMs === undefined ? '' : line.endMs / 1000} onBlur={(event) => setTime(line, 'endMs', event.currentTarget)} /></label>
                    <label className="studio-voice-upload">
                      <Icon name="upload" size={12} /> {line.audioUrl ? '更换配音' : '挂载配音'}
                      <input type="file" accept="audio/*" onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        void attachVoice(line, file);
                      }} />
                    </label>
                  </div>
                )}
              </div>
              <div className="dialogue-actions">
                <Button size="sm" variant="ghost" icon="play" onClick={() => void preview(line)} title="试听本句">
                  试听
                </Button>
                <Button size="sm" variant="ghost" icon="mic" onClick={() => onEnqueueTTS(line.id)}>
                  生成此句配音
                </Button>
                <button type="button" className="icon-btn" title="删除此句" onClick={() => removeLine(line.id)}>
                  <Icon name="trash" size={13} />
                </button>
              </div>
            </div>
          );
        })}
        {node.dialogue.length === 0 && <div className="dialogue-empty">还没有台词，点击「加一句」开始写对白。</div>}
      </div>
      {timingError && <div role="alert" className="pipeline-banner is-error">{timingError}</div>}
      <div className="dialogue-foot">
        <Icon name="info" size={12} />
        手动时间码用于成片字幕。「预估时间」按台词字数计算，可再按成片调整。
        <button type="button" className="link-btn" onClick={() => { voice.current?.pause(); stopSpeech(); }}>
          停止所有声音
        </button>
      </div>
    </div>
  );
}
