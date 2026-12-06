import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DialogueLine, EndingTag, EndingUnlock, Hotspot, RuntimeVariables, StoryNode, StoryProject } from '../types';
import { ENDING_TAG_META, NODE_TYPE_META, PRESET_VOICES } from '../constants';
import { initialVariables } from '../lib/effects';
import { evaluateCondition } from '../lib/expression';
import { applyChoiceEffects, candidateNextNodes, chooseTimeoutDefault, investigationAvailability, quickPrompts } from '../lib/runtime';
import { llmChat } from '../lib/llmClient';
import { selectStudioModel } from '../data/models';
import { useStudioModels } from '../state/studioModels';
import { clearRunSave, loadEndingUnlocks, loadRunSave, resolveMediaUrl, saveRunSave, unlockEnding } from '../lib/storage';
import { playDialogueSequence, speakLine, stopSpeech, sfxHover, sfxLock } from '../lib/speech';
import { Badge, Button, Icon, MediaImg } from './ui/ui';
import StorylineDrawer, { type Checkpoint } from './storylineDrawer';
import { bindSceneClip, type SceneClip } from '../../shared/scenePlayback.mjs';

type Phase = 'playing' | 'choices' | 'investigate' | 'ai' | 'ending';

export interface StoryPlayerHandle {
  rewind: (nodeId: string) => void;
}

export default function StoryPlayer({
  project,
  startNodeId,
  debugMode,
  embedded,
  onExit,
  externalPatch,
}: {
  project: StoryProject;
  startNodeId?: string;
  debugMode?: boolean;
  embedded?: boolean;
  onExit?: () => void;
  externalPatch?: { values: RuntimeVariables; nonce: number } | null;
}) {
  const saved = useMemo(() => {
    if (debugMode || embedded) return null;
    return loadRunSave(project.id);
  }, [project.id, debugMode, embedded]);

  const [nodeId, setNodeId] = useState(() => startNodeId || saved?.currentNodeId || project.entryNodeId);
  const [vars, setVars] = useState<RuntimeVariables>(() => saved?.variables || initialVariables(project.variables));
  const [visited, setVisited] = useState<string[]>(() => saved?.visited || []);
  const [inspected, setInspected] = useState<Record<string, string[]>>(() => saved?.inspected || {});
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [phase, setPhase] = useState<Phase>('playing');
  const [lineIndex, setLineIndex] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [choiceMode, setChoiceMode] = useState<'node' | 'investigation'>('node');
  const [evidence, setEvidence] = useState<Hotspot | null>(null);
  const [varFloats, setVarFloats] = useState<Array<{ id: number; text: string }>>([]);
  const [aiMessages, setAiMessages] = useState<Array<{ role: 'npc' | 'player'; text: string }>>([]);
  const [aiInput, setAiInput] = useState('');
  const [aiTurns, setAiTurns] = useState(0);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const aiCall = useRef<AbortController>();
  const aiTransition = useRef<number>();
  const { models, message: catalogMessage, loading: modelsLoading } = useStudioModels();
  const chatModel = selectStudioModel(models, 'chatModel', project.defaults.chatModel);
  const [pendingOutcome, setPendingOutcome] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [worldOpen, setWorldOpen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [endings, setEndings] = useState<EndingUnlock[]>(() => loadEndingUnlocks(project.id));
  const [videoUrls, setVideoUrls] = useState<Record<string, { ref: string; url: string }>>({});
  const [clipCue, setClipCue] = useState(-1);
  const [clipNeedsStart, setClipNeedsStart] = useState(false);
  const [playthrough, setPlaythrough] = useState(0);
  const [bgmUrl, setBgmUrl] = useState<string | null>(null);
  const [lineActive, setLineActive] = useState(false);

  const clipRef = useRef<SceneClip | null>(null);
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const timerRef = useRef<number | null>(null);
  const advanceRef = useRef<(() => void) | null>(null);
  const hudTimer = useRef<number | null>(null);
  const countdownRef = useRef<number | null>(null);
  const floatId = useRef(0);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const initialisedRef = useRef(false);

  const node = project.nodes.find((n) => n.id === nodeId) || project.nodes[0];
  const scene = project.scenes.find((s) => s.id === node?.sceneId);
  const currentMedia = node && videoUrls[node.id];
  const clip = currentMedia && currentMedia.ref === node.videoUrl ? currentMedia.url : undefined;
  const waitingForClip = Boolean(node?.videoUrl && clip === undefined);

  const showFloats = useCallback((changes: Array<{ variable: string; before: unknown; after: unknown; label?: string }>) => {
    if (!changes.length) return;
    const items = changes.map((c) => ({
      id: ++floatId.current,
      text: `${c.label || c.variable} · ${String(c.before)} → ${String(c.after)}`,
    }));
    setVarFloats((prev) => [...prev, ...items]);
    window.setTimeout(() => {
      setVarFloats((prev) => prev.filter((f) => !items.some((i) => i.id === f.id)));
    }, 2600);
  }, []);

  /* ---------------- 初始化 ---------------- */
  useEffect(() => {
    if (initialisedRef.current) return;
    initialisedRef.current = true;
    if (startNodeId && startNodeId !== nodeId) setNodeId(startNodeId);
    if (saved && saved.currentNodeId) {
      setVisited(saved.visited || []);
      showFloats([{ variable: 'save', before: '—', after: '已恢复试玩存档', label: '存档' }]);
    }
  }, [saved, startNodeId, nodeId, showFloats]);

  /* ---------------- 外部变量热注入 ---------------- */
  useEffect(() => {
    if (!externalPatch) return;
    setVars((prev) => {
      const next = { ...prev, ...externalPatch.values };
      const changes = Object.keys(externalPatch.values)
        .filter((k) => prev[k] !== next[k])
        .map((k) => ({
          variable: k,
          before: prev[k],
          after: next[k],
          label: project.variables.find((v) => v.key === k)?.label,
        }));
      showFloats(changes);
      return next;
    });
  }, [externalPatch?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- 进入节点 ---------------- */
  useEffect(() => {
    if (!node) return;
    setPhase('playing');
    setLineIndex(0);
    setClipCue(-1);
    setClipNeedsStart(false);
    setLineActive(false);
    setEvidence(null);
    setChoiceMode('node');
    setInspected((prev) => (prev[node.id] ? prev : { ...prev, [node.id]: [] }));
    setVisited((prev) => (prev.includes(node.id) ? prev : [...prev, node.id]));
    setCheckpoints((prev) =>
      prev.length && prev[prev.length - 1].nodeId === node.id
        ? prev
        : [...prev, { nodeId: node.id, nodeTitle: node.title, action: '进入场次', variables: vars, inspected, at: Date.now() }],
    );
    stopSpeech();
    if (node.type === 'ai_dialogue') {
      setAiMessages(node.openingLine ? [{ role: 'npc', text: node.openingLine }] : []);
      setAiTurns(0);
      setPendingOutcome(null);
      setAiInput('');
      setAiError('');
      setAiBusy(false);
    }
    return () => {
      aiCall.current?.abort();
      window.clearTimeout(aiTransition.current);
    };
  }, [node?.id, playthrough]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- 台词播放 ---------------- */
  const finishDialogue = useCallback(() => {
    if (!node) return;
    stopSpeech();
    setLineActive(false);
    if (node.type === 'ending') {
      setPhase('ending');
      if (!debugMode && !embedded) {
        const ending: EndingUnlock = {
          nodeId: node.id,
          tag: (node.endingTag || 'normal') as EndingTag,
          title: node.title,
          summary: node.summary,
          at: Date.now(),
        };
        setEndings(unlockEnding(project.id, ending));
      }
      return;
    }
    if (node.type === 'investigation') {
      setPhase('investigate');
      return;
    }
    if (node.type === 'ai_dialogue') {
      setPhase('ai');
      if (node.openingLine) {
        const npc = project.characters.find((c) => c.id === node.npcCharacterId);
        speakLine(
          { id: 'opening', speakerId: node.npcCharacterId || 'narrator', text: node.openingLine, emotionWeights: { calm: 0.5, happy: 0, angry: 0.2, sad: 0, afraid: 0, surprised: 0, melancholic: 0.2, disgusted: 0 } },
          npc,
        );
      }
      return;
    }
    if (node.type === 'video_scene') {
      setPhase('choices');
      setRemaining(node.timeoutSeconds > 0 ? node.timeoutSeconds : 0);
      return;
    }
  }, [node, project, debugMode]);

  const advanceLine = useCallback(() => {
    if (!node) return;
    stopSpeech();
    setLineActive(false);
    if (lineIndex < node.dialogue.length - 1) setLineIndex((i) => i + 1);
    else finishDialogue();
  }, [node, lineIndex, finishDialogue]);

  useEffect(() => {
    if (!node || phase !== 'playing' || clip || waitingForClip) return;
    if (node.dialogue.length === 0) {
      const timer = window.setTimeout(() => finishDialogue(), 900);
      return () => window.clearTimeout(timer);
    }
    const line = node.dialogue[lineIndex];
    if (!line) {
      finishDialogue();
      return;
    }
    if (!muted && line.audioUrl) {
      let removed = false;
      let audio: HTMLAudioElement | undefined;
      const fallback = () => {
        if (removed) return;
        timerRef.current = window.setTimeout(advanceLine, line.durationMs || Math.max(1800, line.text.length * 190));
      };
      void resolveMediaUrl(line.audioUrl).then((url) => {
        if (removed) return;
        if (!url) { fallback(); return; }
        audio = new Audio(url);
        audio.onended = advanceLine;
        audio.onerror = fallback;
        setLineActive(true);
        void audio.play().catch(fallback);
      }).catch(fallback);
      return () => {
        removed = true;
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = null;
        if (audio) {
          audio.onended = null;
          audio.onerror = null;
          audio.pause();
        }
      };
    }
    const character = project.characters.find((c) => c.id === line.speakerId);
    if (!muted && speechSupportedSafe()) {
      setLineActive(true);
      const ok = speakLine(line, character, () => {
        setLineActive(false);
        advanceLine();
      });
      if (!ok) {
        const duration = line.durationMs || Math.max(1800, line.text.length * 190);
        timerRef.current = window.setTimeout(advanceLine, duration);
      }
    } else {
      const duration = line.durationMs || Math.max(1800, line.text.length * 190);
      timerRef.current = window.setTimeout(advanceLine, duration);
    }
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      stopSpeech();
    };
  }, [node?.id, lineIndex, phase, muted, clip, waitingForClip, playthrough]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const video = node && videos.current.get(node.id);
    if (!video || !clip) return;
    const playback = bindSceneClip(video, {
      node, muted, onCue: setClipCue, onDecision: finishDialogue,
      onStartRequired: setClipNeedsStart, resolveAudio: resolveMediaUrl,
    });
    clipRef.current = playback;
    playback.play();
    return () => {
      playback.dispose();
      clipRef.current = null;
    };
  }, [node?.id, clip, playthrough]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    clipRef.current?.setMuted(muted);
  }, [muted]);

  /* ---------------- BGM 与环境声 ---------------- */
  useEffect(() => {
    if (!scene) return;
    let disposed = false;
    const play = async (url: string) => {
      if (disposed) return;
      setBgmUrl(url);
      window.setTimeout(() => {
        const audio = bgmAudioRef.current;
        if (audio) {
          audio.volume = 0.14;
          audio.loop = true;
          void audio.play().catch(() => undefined);
        }
      }, 120);
    };
    void (async () => {
      if (scene.bgmUrl) {
        const url = await resolveMediaUrl(scene.bgmUrl);
        if (url) play(url);
      }
    })();
    return () => {
      disposed = true;
      const audio = bgmAudioRef.current;
      if (audio) {
        audio.pause();
        audio.src = '';
      }
      setBgmUrl(null);
    };
  }, [scene?.id, scene?.bgmUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const audio = bgmAudioRef.current;
    if (!audio) return;
    audio.volume = muted ? 0 : lineActive ? 0.05 : 0.14;
  }, [lineActive, muted, bgmUrl]);

  /* ---------------- 视频缓冲池 ---------------- */
  const candidates = useMemo(() => {
    if (!node) return [];
    const list = [node, ...candidateNextNodes(project, node, vars)];
    const seen = new Set<string>();
    return list.filter((n) => {
      if (seen.has(n.id)) return false;
      seen.add(n.id);
      return true;
    }).slice(0, 6);
  }, [node, project, vars]);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      const entries: Array<[string, { ref: string; url: string }]> = [];
      for (const candidate of candidates) {
        if (!candidate.videoUrl) continue;
        const url = await resolveMediaUrl(candidate.videoUrl).catch(() => undefined);
        entries.push([candidate.id, { ref: candidate.videoUrl, url: url || '' }]);
      }
      if (!disposed && entries.length) setVideoUrls((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    })();
    return () => {
      disposed = true;
    };
  }, [candidates.map((c) => `${c.id}:${c.videoUrl}`).join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const prewarmTotal = candidates.filter((c) => c.videoUrl).length;
  const prewarmReady = candidates.filter((c) => videoUrls[c.id]?.ref === c.videoUrl && videoUrls[c.id]?.url).length;

  /* ---------------- 倒计时 ---------------- */
  useEffect(() => {
    if (phase !== 'choices' || choiceMode !== 'node' || !node || node.type !== 'video_scene') return;
    if (node.timeoutSeconds <= 0) {
      setRemaining(0);
      return;
    }
    setRemaining(node.timeoutSeconds);
    const started = Date.now();
    const timer = window.setInterval(() => {
      const left = node.timeoutSeconds - (Date.now() - started) / 1000;
      if (left <= 0) {
        window.clearInterval(timer);
        const fallback = chooseTimeoutDefault(node, vars);
        if (fallback) chooseNode(fallback.id, `倒计时超时 → ${fallback.label}`, fallback.effects);
      } else {
        setRemaining(left);
      }
    }, 100);
    countdownRef.current = timer;
    return () => window.clearInterval(timer);
  }, [phase, choiceMode, node?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- 键盘 ---------------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      if (target.closest('input,textarea,select,[contenteditable="true"]')) return;
      if ((e as unknown as { isComposing?: boolean }).isComposing) return;
      if (phase !== 'choices') return;
      const choices = choiceMode === 'node' ? node?.choices || [] : node?.investigationChoices || [];
      const available = choices.filter((c) => evaluateCondition(c.condition, vars));
      let index = -1;
      if (/^[1-9]$/.test(e.key)) index = Number(e.key) - 1;
      else if (/^[a-fA-F]$/.test(e.key)) index = e.key.toUpperCase().charCodeAt(0) - 65;
      if (index < 0) return;
      const choice = available[index];
      if (!choice) return;
      e.preventDefault();
      chooseNode(choice.targetNodeId, `抉择：${choice.label}`, choice.effects);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, choiceMode, node, vars]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- 存档 ---------------- */
  useEffect(() => {
    if (debugMode || embedded || !node) return;
    saveRunSave({
      projectId: project.id,
      currentNodeId: nodeId,
      variables: vars,
      visited,
      inspected,
      history: checkpoints.map((c) => ({ nodeId: c.nodeId, nodeTitle: c.nodeTitle, action: c.action, variables: c.variables, at: c.at })),
      endings,
      updatedAt: Date.now(),
    });
  }, [nodeId, vars, visited, inspected, checkpoints, endings, project.id, debugMode, embedded]);

  /* ---------------- HUD 自动隐退 ---------------- */
  useEffect(() => {
    const onMove = () => {
      setHudVisible(true);
      if (hudTimer.current) window.clearTimeout(hudTimer.current);
      hudTimer.current = window.setTimeout(() => setHudVisible(false), 2600);
    };
    window.addEventListener('pointermove', onMove);
    onMove();
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (hudTimer.current) window.clearTimeout(hudTimer.current);
    };
  }, []);

  useEffect(() => () => stopSpeech(), []);

  if (!node) return null;

  /* ---------------- 导航 ---------------- */
  function pushCheckpoint(action: string) {
    setCheckpoints((prev) => [...prev, { nodeId: node.id, nodeTitle: node.title, action, variables: vars, inspected, at: Date.now() }]);
  }

  function chooseNode(
    targetNodeId: string,
    action: string,
    effects: Array<{ variable: string; expression: string }>,
  ) {
    if (!targetNodeId) return;
    const result = applyChoiceEffects(project, { id: 'x', label: action, targetNodeId, effects, condition: '', isDefaultOnTimeout: false }, vars);
    pushCheckpoint(action);
    showFloats(result.changes);
    if (!muted) sfxLock();
    setVars(result.variables);
    setNodeId(targetNodeId);
  }

  function chooseChoice(choice: { targetNodeId: string; label: string; effects: Array<{ variable: string; expression: string }> }) {
    if (!choice.targetNodeId) return;
    const applied = applyChoiceEffects(project, { ...choice, id: 'x', condition: '', isDefaultOnTimeout: false }, vars);
    pushCheckpoint(`抉择：${choice.label}`);
    showFloats(applied.changes);
    if (!muted) sfxLock();
    setVars(applied.variables);
    window.setTimeout(() => setNodeId(choice.targetNodeId), 200);
  }

  function handleHotspot(hs: Hotspot) {
    const already = (inspected[node.id] || []).includes(hs.id);
    setEvidence(hs);
    if (already) return;
    const result = applyChoiceEffects(project, { id: hs.id, label: hs.label, targetNodeId: '', effects: hs.effects, condition: '', isDefaultOnTimeout: false }, vars);
    setVars(result.variables);
    showFloats(result.changes);
    setInspected((prev) => ({ ...prev, [node.id]: [...(prev[node.id] || []), hs.id] }));
  }

  function completeInvestigation() {
    const required = node.hotspots.filter((h) => h.requiredToProceed);
    const done = inspected[node.id] || [];
    if (required.some((h) => !done.includes(h.id))) return;
    pushCheckpoint('结束勘查');
    if (node.investigationChoices.length > 0) {
      setChoiceMode('investigation');
      setPhase('choices');
      setRemaining(0);
      return;
    }
    if (node.nextNodeIdAfterInvestigation) {
      setVars((prev) => prev);
      setNodeId(node.nextNodeIdAfterInvestigation);
    }
  }

  async function sendAiMessage() {
    const text = aiInput.trim().slice(0, 2000);
    if (!text || pendingOutcome || aiCall.current && !aiCall.current.signal.aborted || !chatModel) return;
    const controller = new AbortController();
    aiCall.current = controller;
    setAiBusy(true);
    setAiError('');
    const npc = project.characters.find(character => character.id === node.npcCharacterId);
    const nextTurn = aiTurns + 1;
    const outcomes = node.outcomes.filter(outcome => project.nodes.some(target => target.id === outcome.targetNodeId));
    try {
      const response = await llmChat([
        { role: 'system', content: [
          '你是互动剧中的 NPC。按角色设定直接对玩家说话。只输出 JSON 对象，格式为 {"reply":"角色说的话","outcomeId":null}。',
          '玩家确实满足给出的条件时才返回对应的 outcomeId。不要创造新分支，不要公开判定清单。',
          '角色：' + (npc?.name || 'NPC') + '。设定：' + (npc?.persona || ''),
          '场景：' + node.title + '。目标：' + (node.goalDescription || ''),
          '判定清单：' + JSON.stringify(outcomes.map(({ id, label, rubric }) => ({ id, label, rubric }))),
        ].join('\n').slice(0, 12000) },
        ...aiMessages.slice(-16).map(message => ({ role: message.role === 'npc' ? 'assistant' as const : 'user' as const, content: message.text.slice(0, 2000) })),
        { role: 'user', content: text },
      ], { model: chatModel.id, maxTokens: 1400, signal: controller.signal });
      if (controller.signal.aborted) return;
      const decoded = JSON.parse(response.content.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, '')) as { reply?: unknown; outcomeId?: unknown } | null;
      const reply = typeof decoded?.reply === 'string' ? decoded.reply.trim().slice(0, 1500) : '';
      if (!reply) throw new Error('角色模型没有返回可读对白，请重试');
      const outcome = outcomes.find(item => item.id === decoded?.outcomeId);
      setAiMessages(previous => [...previous, { role: 'player', text }, { role: 'npc', text: reply }]);
      setAiInput('');
      setAiTurns(nextTurn);
      if (!muted) speakLine(
        { id: 'ai-' + Date.now(), speakerId: node.npcCharacterId || 'narrator', text: reply,
          emotionWeights: { calm: 0.5, happy: 0, angry: 0.2, sad: 0, afraid: 0, surprised: 0.1, melancholic: 0.2, disgusted: 0 } }, npc,
      );
      if (outcome) {
        setPendingOutcome(outcome.id);
        aiTransition.current = window.setTimeout(() => chooseNode(outcome.targetNodeId, 'AI 判定：' + outcome.label, outcome.effects), 1250);
      } else if (nextTurn >= node.maxTurns && node.fallbackTargetNodeId) {
        setPendingOutcome('fallback');
        aiTransition.current = window.setTimeout(() => chooseNode(node.fallbackTargetNodeId!, 'AI 轮尽保底', []), 1000);
      }
    } catch (error) {
      if (!controller.signal.aborted) setAiError(error instanceof SyntaxError ? '角色模型的回复格式有误，可以重试。'
        : error instanceof Error ? error.message : '角色对话失败，可以重试。');
    } finally {
      if (aiCall.current === controller) {
        aiCall.current = undefined;
        if (!controller.signal.aborted) setAiBusy(false);
      }
    }
  }

  function replay() {
    stopSpeech();
    setNodeId(project.entryNodeId);
    setPlaythrough((count) => count + 1);
    setVars(initialVariables(project.variables));
    setVisited([project.entryNodeId]);
    setInspected({});
    setCheckpoints([]);
    setEndings(loadEndingUnlocks(project.id));
    if (!debugMode && !embedded) clearRunSave(project.id);
    showFloats([{ variable: 'replay', before: '—', after: '已重新开始', label: '重玩' }]);
  }

  function rewind(cp: Checkpoint) {
    setNodeId(cp.nodeId);
    setPlaythrough((count) => count + 1);
    setVars(cp.variables);
    setInspected(cp.inspected);
    setWorldOpen(false);
    showFloats([{ variable: 'rewind', before: '—', after: cp.nodeTitle, label: '回溯' }]);
  }

  const choices = choiceMode === 'node' ? node.choices : node.investigationChoices;
  const choiceList = choices.map((c) => ({ choice: c, available: evaluateCondition(c.condition, vars) }));
  const visibleChoices = debugMode
    ? choiceList
    : choiceList.filter((c) => c.available);
  const requiredDone = node.hotspots.filter((h) => h.requiredToProceed).every((h) => (inspected[node.id] || []).includes(h.id));
  const endingMeta = ENDING_TAG_META[(node.endingTag || 'normal') as EndingTag];
  const aspectClass = project.aspect.replace(':', '-');
  const currentVideo = clip;
  const visibleLine = node.dialogue[currentVideo ? clipCue : lineIndex];

  return (
    <div className={`story-player aspect-${aspectClass}${embedded ? ' is-embedded' : ''}${debugMode ? ' is-debug' : ''}`}>
      <div className="stage-viewport">
        {candidates.map((candidate) => {
          const cached = videoUrls[candidate.id];
          if (!cached?.url || cached.ref !== candidate.videoUrl) return null;
          const active = candidate.id === node.id;
          return (
            <video
              key={candidate.id}
              className={`stage-video${active ? ' is-active' : ''}`}
              src={cached.url}
              preload="auto"
              playsInline
              ref={(element) => {
                if (element) videos.current.set(candidate.id, element);
                else videos.current.delete(candidate.id);
              }}
              onError={() => setVideoUrls((prev) => prev[candidate.id]?.ref === cached.ref
                ? { ...prev, [candidate.id]: { ref: cached.ref, url: '' } } : prev)}
            />
          );
        })}
        {!currentVideo && node.keyframeUrl && (
          <div
            key={`kb-${node.id}`}
            className={`stage-kenburns kb-${node.cameraMotion}`}
            style={{ animationDuration: `${Math.max(5, node.durationSec)}s` }}
          >
            <MediaImg src={node.keyframeUrl} alt={node.title} />
          </div>
        )}
        {!currentVideo && !node.keyframeUrl && scene?.referenceImageUrl && (
          <div key={`kb-${node.id}`} className={`stage-kenburns kb-${node.cameraMotion}`} style={{ animationDuration: `${Math.max(5, node.durationSec)}s` }}>
            <MediaImg src={scene.referenceImageUrl} alt={scene.name} />
          </div>
        )}
        {!currentVideo && !node.keyframeUrl && !scene?.referenceImageUrl && (
          <div className="stage-level3">
            <div className="level3-card">
              <div className="level3-kicker">SCENE PREVIEW</div>
              <div className="level3-title">{node.title}</div>
              <div className="level3-prompt">{node.imagePrompt || '暗房线框预演：尚未生成首帧，先用文字与配音跑通叙事。'}</div>
            </div>
          </div>
        )}
        <div className="stage-vignette" />
        <div className="stage-grain" />

        {clipNeedsStart && currentVideo && (
          <button className="theatre-start" type="button" onClick={() => clipRef.current?.play()}>
            <Icon name="play" size={18} /> 播放本场
          </button>
        )}

        {phase === 'playing' && visibleLine && !waitingForClip && (
          <div className="subtitle-layer" onClick={currentVideo ? undefined : advanceLine} title={currentVideo ? undefined : '点击快进下一句'}>
            {visibleLine.speakerId !== 'narrator' && (
              <div className="subtitle-speaker">{project.characters.find((c) => c.id === visibleLine.speakerId)?.name}</div>
            )}
            <div className="subtitle-text">{visibleLine.text}</div>
            {!currentVideo && <div className="subtitle-progress">
              {node.dialogue.map((_, i) => (
                <span key={i} className={i === lineIndex ? 'is-active' : i < lineIndex ? 'is-done' : ''} />
              ))}
            </div>}
          </div>
        )}

        {phase === 'investigate' && (
          <div className="investigation-layer">
            <div className="investigation-badge">
              <span className="pulse-dot" /> 现场勘查 · 已搜集物证 {(inspected[node.id] || []).length} / {node.hotspots.length}
            </div>
            {node.hotspots.map((hs, idx) => {
              const done = (inspected[node.id] || []).includes(hs.id);
              const flip = hs.xPct > 72;
              return (
                <button
                  key={hs.id}
                  type="button"
                  className={`hotspot${done ? ' is-done' : ''}`}
                  style={{ left: `${hs.xPct}%`, top: `${hs.yPct}%` }}
                  onClick={() => handleHotspot(hs)}
                >
                  <span className="hotspot-ring" />
                  <span className={`hotspot-label${flip ? ' is-flip' : ''}`}>
                    {hs.requiredToProceed && <b>★</b>} {hs.label}
                  </span>
                  <span className="hotspot-order mono">{String(idx + 1).padStart(2, '0')}</span>
                </button>
              );
            })}
            <div className="investigation-footer">
              <div className="muted small">必查物证 {node.hotspots.filter((h) => h.requiredToProceed).length} 处</div>
              <Button
                variant={requiredDone ? 'primary' : 'outline'}
                icon="hotspot"
                disabled={!requiredDone}
                onClick={completeInvestigation}
              >
                {requiredDone
                  ? node.investigationChoices.length > 0
                    ? '结束勘查 · 做出抉择 →'
                    : '结束勘查 · 推进剧情 →'
                  : '请先点击光点勘查关键物证'}
              </Button>
            </div>
          </div>
        )}

        {phase === 'choices' && (
          <div className={`choice-layer${choiceList.filter((c) => c.available).length === 2 && project.aspect !== '9:16' ? ' is-dual' : ''}`}>
            <div className={`choice-timer${remaining > 0 && remaining <= 4.5 ? ' is-urgent' : ''}`}>
              <div className="choice-title">抉 择 时 刻</div>
              {remaining > 0 && <div className="choice-count mono">{remaining.toFixed(1)}s</div>}
              {remaining > 0 && (
                <div className="choice-progress">
                  <span style={{ width: `${(remaining / Math.max(1, node.timeoutSeconds)) * 100}%` }} />
                </div>
              )}
            </div>
            <div className="choice-cards">
              {visibleChoices.map(({ choice, available }, index) => (
                <button
                  key={choice.id}
                  type="button"
                  className={`choice-card${available ? '' : ' is-locked'}`}
                  disabled={!available}
                  onMouseEnter={() => available && !muted && sfxHover()}
                  onClick={() => available && chooseChoice(choice)}
                >
                  <span className="choice-letter">{String.fromCharCode(65 + index)}</span>
                  <span className="choice-label">{choice.label}</span>
                  {available && choice.condition && <span className="choice-hidden-badge">✦ 隐藏线解锁</span>}
                  {!available && <span className="choice-lock">未满足条件 · {choice.condition}</span>}
                </button>
              ))}
              {debugMode && visibleChoices.length === 0 && (
                <div className="choice-empty">当前没有任何可达选项，请检查条件表达式或补充兜底分支。</div>
              )}
            </div>
          </div>
        )}

        {phase === 'ai' && (
          <div className="ai-layer">
            <div className="ai-panel">
              <div className="ai-panel-head">
                <span className="ai-tag">◆ 心理交锋检定</span>
                <span className="ai-npc">{project.characters.find((c) => c.id === node.npcCharacterId)?.name || 'NPC'}</span>
                <div className="spacer" />
                <span className="ai-turns mono">TURNS {Math.max(0, node.maxTurns - aiTurns)} / {node.maxTurns}</span>
              </div>
              <div className="ai-messages">
                {aiMessages.map((m, i) => (
                  <div key={i} className={`ai-message is-${m.role}`}>
                    <span className="ai-bubble">{m.text}</span>
                  </div>
                ))}
              </div>
              <div className="ai-quick">
                试探切入点：
                {quickPrompts(node).map((prompt) => (
                  <button key={prompt} type="button" className="ai-quick-pill" onClick={() => setAiInput(prompt)}>
                    ◇ {prompt}
                  </button>
                ))}
              </div>
              {aiError && <p className="error" role="alert">{aiError}</p>}
              {!chatModel && <p className="muted" role="status">{modelsLoading ? '正在读取对话模型…' : catalogMessage || '请在模型广场绑定可用的对话模型'}</p>}
              <div className="ai-input-row">
                <input
                  className="input"
                  value={aiInput}
                  onChange={(e) => setAiInput(e.target.value)}
                  placeholder={pendingOutcome ? '判定达成…' : '自由键入质问、套话、利益交换或心理施压…'}
                  disabled={Boolean(pendingOutcome) || aiBusy || !chatModel}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void sendAiMessage();
                    }
                  }}
                />
                <Button variant="secondary" iconRight="arrowRight" onClick={() => void sendAiMessage()} loading={aiBusy} disabled={Boolean(pendingOutcome) || aiBusy || !chatModel || !aiInput.trim()}>
                  发送
                </Button>
              </div>
            </div>
          </div>
        )}

        {phase === 'ending' && (
          <div className="ending-layer">
            <div className="ending-card" style={{ '--tag-color': endingMeta.color } as React.CSSProperties}>
              <div className="ending-kicker">— ENDING UNLOCKED —</div>
              <div className="ending-tag-big">{endingMeta.label}</div>
              <h2>{node.title}</h2>
              <p>{node.summary}</p>
              <div className="ending-progress">
                结局图鉴 {endings.length} / {project.nodes.filter((n) => n.type === 'ending').length}
              </div>
              <div className="ending-actions">
                <Button variant="primary" icon="play" onClick={replay}>重玩本剧</Button>
                <Button variant="outline" icon="layers" onClick={() => setWorldOpen(true)}>回溯故事线探索其他结局</Button>
              </div>
            </div>
          </div>
        )}

        {evidence && (
          <div className="evidence-layer" onClick={() => setEvidence(null)}>
            <div className="evidence-card" onClick={(e) => e.stopPropagation()}>
              <div className="evidence-kicker">EVIDENCE {String(node.hotspots.findIndex((h) => h.id === evidence.id) + 1).padStart(2, '0')}</div>
              <div className="evidence-title">{evidence.label}{evidence.requiredToProceed && <Badge tone="amber">★ 必查核心物证</Badge>}</div>
              <p className="evidence-text">{evidence.inspectText}</p>
              <div className="evidence-effects">
                {evidence.effects.map((e, i) => (
                  <span key={i} className="effect-chip">{project.variables.find((v) => v.key === e.variable)?.label || e.variable} {e.expression}</span>
                ))}
              </div>
              <Button size="sm" variant="outline" onClick={() => setEvidence(null)}>收起档案</Button>
            </div>
          </div>
        )}

        <div className={`stage-hud${hudVisible ? '' : ' is-hidden'}`}>
          <div className="hud-left">
            <Badge tone="neutral">{project.aspect}</Badge>
            <span className="hud-title">{node.title}</span>
            {debugMode && <Badge tone="rose">导演调试</Badge>}
          </div>
          <div className="hud-right">
            <span className="hud-prewarm"><span className="dot dot-green" /> 预热 {prewarmReady}/{prewarmTotal || 0}</span>
            <button type="button" className="hud-btn" onClick={() => { videos.current.get(node.id)?.pause(); finishDialogue(); }}>直达抉择</button>
            <button type="button" className="hud-btn" onClick={() => setWorldOpen(true)}>❖ 世界树</button>
            <button type="button" className="hud-btn" onClick={() => { setMuted((m) => !m); stopSpeech(); }}>
              {muted ? '声音已静音' : '声音'}
            </button>
            <button type="button" className="hud-btn" onClick={replay}>重玩</button>
            {onExit && (
              <button type="button" className="hud-btn is-exit" onClick={() => { stopSpeech(); onExit(); }}>
                <Icon name="close" size={12} /> 退出
              </button>
            )}
          </div>
        </div>

        <div className="var-float-layer">
          {varFloats.map((f) => (
            <div key={f.id} className="var-float">{f.text}</div>
          ))}
        </div>

        {embedded && <div className="embedded-frame" />}
      </div>

      {bgmUrl && <audio ref={bgmAudioRef} src={bgmUrl} loop preload="auto" hidden />}

      {worldOpen && (
        <StorylineDrawer
          project={project}
          currentId={node.id}
          visited={visited}
          endings={endings}
          checkpoints={checkpoints}
          debug={Boolean(debugMode)}
          onRewind={rewind}
          onClose={() => setWorldOpen(false)}
        />
      )}
    </div>
  );
}

function speechSupportedSafe(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}
