import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  Chapter,
  Character,
  SceneAsset,
  StoryChoice,
  StoryNode,
  StoryProject,
  VariableDef,
  VariableEffect,
} from '../types';
import { uid } from '../lib/ids';
import {
  clearRunSave,
  getActiveUserScope,
  loadProject,
  saveProject,
  subscribeProjectStorage,
} from '../lib/storage';
import { autoLayout } from '../lib/graph';
import { DEFAULT_EMOTIONS } from '../constants';

export interface Toast {
  id: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
}

interface CommitOptions {
  label?: string;
  coalesceKey?: string;
  history?: boolean;
  silent?: boolean;
}

interface StudioContextValue {
  project: StoryProject | null;
  projectId: string | null;
  loading: boolean;
  pastCount: number;
  futureCount: number;
  toasts: Toast[];
  toast: (message: string, type?: Toast['type']) => void;
  dismissToast: (id: string) => void;
  load: (id: string) => void;
  replaceProject: (project: StoryProject, options?: { resetHistory?: boolean; label?: string }) => void;
  mutate: (updater: (draft: StoryProject) => void, options?: CommitOptions) => void;
  undo: () => void;
  redo: () => void;
  flushSave: () => void;

  updateMeta: (patch: Partial<Pick<StoryProject, 'title' | 'synopsis' | 'genre' | 'aspect' | 'budgetCap' | 'artStylePrompt' | 'posterVerticalUrl' | 'posterCardUrl'>>, coalesceKey?: string) => void;
  updateNode: (nodeId: string, patch: Partial<StoryNode> | ((node: StoryNode) => Partial<StoryNode>), coalesceKey?: string) => void;
  setNodeType: (nodeId: string, type: StoryNode['type']) => void;
  addNode: (node: StoryNode) => void;
  removeNode: (nodeId: string) => void;
  duplicateNode: (nodeId: string) => void;
  connectNodes: (sourceId: string, targetId: string) => void;
  updateEdge: (edgeId: string, patch: { label?: string; targetNodeId?: string; condition?: string; effects?: VariableEffect[]; isDefault?: boolean }) => void;
  disconnectEdge: (edgeId: string) => void;
  setEntryNode: (nodeId: string) => void;
  runAutoLayout: () => void;

  addChapter: () => void;
  renameChapter: (id: string, title: string) => void;
  removeChapter: (id: string) => void;
  setNodeChapter: (nodeId: string, chapterId: string) => void;

  addCharacter: (partial?: Partial<Character>) => Character;
  updateCharacter: (id: string, patch: Partial<Character>, coalesceKey?: string) => void;
  removeCharacter: (id: string) => void;
  addScene: (partial?: Partial<SceneAsset>) => SceneAsset;
  updateScene: (id: string, patch: Partial<SceneAsset>, coalesceKey?: string) => void;
  removeScene: (id: string) => void;
  addVariable: (def: Omit<VariableDef, 'initial'> & { initial?: VariableDef['initial'] }) => void;
  updateVariable: (key: string, patch: Partial<VariableDef>) => void;
  removeVariable: (key: string) => void;
  addCost: (amount: number) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

const HISTORY_LIMIT = 50;

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const [project, setProject] = useState<StoryProject | null>(null);
  const [loading, setLoading] = useState(false);
  const [past, setPast] = useState<StoryProject[]>([]);
  const [future, setFuture] = useState<StoryProject[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const projectRef = useRef<StoryProject | null>(null);
  const pastRef = useRef<StoryProject[]>([]);
  const futureRef = useRef<StoryProject[]>([]);
  const lastCommitRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const saveTimerRef = useRef<number | null>(null);
  const savedRevisionRef = useRef<number>(-1);
  const applyingRemoteRef = useRef(false);

  useEffect(() => {
    projectRef.current = project;
  }, [project]);
  useEffect(() => {
    pastRef.current = past;
  }, [past]);
  useEffect(() => {
    futureRef.current = future;
  }, [future]);

  const toast = useCallback((message: string, type: Toast['type'] = 'info') => {
    const id = uid('toast');
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const load = useCallback((id: string) => {
    setLoading(true);
    const loaded = loadProject(id);
    if (loaded) {
      setProject(loaded);
      projectRef.current = loaded;
      savedRevisionRef.current = loaded.revision;
      setPast([]);
      setFuture([]);
      pastRef.current = [];
      futureRef.current = [];
    } else {
      setProject(null);
      projectRef.current = null;
    }
    setLoading(false);
  }, []);

  const replaceProject = useCallback(
    (next: StoryProject, options?: { resetHistory?: boolean; label?: string }) => {
      const current = projectRef.current;
      if (options?.resetHistory || !current) {
        setPast([]);
        setFuture([]);
        pastRef.current = [];
        futureRef.current = [];
      } else if (current.id === next.id) {
        const nextPast = [...pastRef.current, current].slice(-HISTORY_LIMIT);
        setPast(nextPast);
        pastRef.current = nextPast;
        setFuture([]);
        futureRef.current = [];
      }
      const stamped = {
        ...next,
        revision: (current && current.id === next.id ? current.revision : next.revision) + 1,
        updatedAt: Date.now(),
      };
      setProject(stamped);
      projectRef.current = stamped;
      if (options?.label) toast(`已更新：${options.label}`, 'success');
    },
    [toast],
  );

  const mutate = useCallback(
    (updater: (draft: StoryProject) => void, options?: CommitOptions) => {
      const current = projectRef.current;
      if (!current) return;
      const draft: StoryProject = typeof structuredClone === 'function'
        ? structuredClone(current)
        : JSON.parse(JSON.stringify(current));
      updater(draft);
      draft.updatedAt = Date.now();
      draft.revision = current.revision + 1;

      const doHistory = options?.history !== false;
      if (doHistory) {
        const key = options?.coalesceKey || '';
        const now = Date.now();
        const shouldCoalesce =
          key && lastCommitRef.current.key === key && now - lastCommitRef.current.at < 600;
        if (!shouldCoalesce) {
          const nextPast = [...pastRef.current, current].slice(-HISTORY_LIMIT);
          setPast(nextPast);
          pastRef.current = nextPast;
          setFuture([]);
          futureRef.current = [];
        }
        lastCommitRef.current = { key, at: now };
      }
      setProject(draft);
      projectRef.current = draft;
    },
    [],
  );

  const undo = useCallback(() => {
    const current = projectRef.current;
    const prev = pastRef.current[pastRef.current.length - 1];
    if (!current || !prev) {
      toast('已没有可撤销的修改', 'warning');
      return;
    }
    const nextPast = pastRef.current.slice(0, -1);
    const nextFuture = [current, ...futureRef.current].slice(0, HISTORY_LIMIT);
    setPast(nextPast);
    pastRef.current = nextPast;
    setFuture(nextFuture);
    futureRef.current = nextFuture;
    setProject(prev);
    projectRef.current = prev;
    lastCommitRef.current = { key: '', at: 0 };
    toast('已撤销上一步修改');
  }, [toast]);

  const redo = useCallback(() => {
    const current = projectRef.current;
    const next = futureRef.current[0];
    if (!current || !next) {
      toast('已没有可重做的修改', 'warning');
      return;
    }
    const nextFuture = futureRef.current.slice(1);
    const nextPast = [...pastRef.current, current].slice(-HISTORY_LIMIT);
    setPast(nextPast);
    pastRef.current = nextPast;
    setFuture(nextFuture);
    futureRef.current = nextFuture;
    setProject(next);
    projectRef.current = next;
    toast('已重做修改');
  }, [toast]);

  const flushSave = useCallback(() => {
    const current = projectRef.current;
    if (!current) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (savedRevisionRef.current === current.revision) return;
    const ok = saveProject(current);
    if (ok) savedRevisionRef.current = current.revision;
    else toast('本地工程保存失败：存储空间可能已满，请导出工程备份', 'error');
  }, [toast]);

  // 450ms 防抖自动保存
  useEffect(() => {
    if (!project) return;
    if (savedRevisionRef.current === project.revision) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      const latest = projectRef.current;
      if (!latest) return;
      if (saveProject(latest)) savedRevisionRef.current = latest.revision;
    }, 450);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [project]);

  useEffect(() => {
    const onBeforeUnload = () => flushSave();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [flushSave]);

  // 多端 CAS：其他标签页写入更新版本时无损同步
  useEffect(() => {
    if (!project?.id) return;
    const unsubscribe = subscribeProjectStorage(project.id, (remote) => {
      const local = projectRef.current;
      if (!local || applyingRemoteRef.current) return;
      if (remote.revision > local.revision) {
        applyingRemoteRef.current = true;
        const nextPast = [...pastRef.current, local].slice(-HISTORY_LIMIT);
        setPast(nextPast);
        pastRef.current = nextPast;
        setProject(remote);
        projectRef.current = remote;
        savedRevisionRef.current = remote.revision;
        toast('检测到远程版本已更新，正在拉取最新工程状态...', 'warning');
        window.setTimeout(() => {
          applyingRemoteRef.current = false;
        }, 400);
      }
    });
    return unsubscribe;
  }, [project?.id, toast]);

  const updateMeta = useCallback<StudioContextValue['updateMeta']>(
    (patch, coalesceKey) => {
      mutate((draft) => {
        Object.assign(draft, patch);
      }, { coalesceKey: coalesceKey || `meta:${Object.keys(patch).join(',')}` });
    },
    [mutate],
  );

  const updateNode = useCallback<StudioContextValue['updateNode']>(
    (nodeId, patch, coalesceKey) => {
      mutate(
        (draft) => {
          const node = draft.nodes.find((n) => n.id === nodeId);
          if (!node) return;
          const resolved = typeof patch === 'function' ? patch(node) : patch;
          Object.assign(node, resolved);
        },
        { coalesceKey: coalesceKey || `node:${nodeId}:${Object.keys(typeof patch === 'function' ? {} : patch).join(',')}` },
      );
    },
    [mutate],
  );

  const setNodeType = useCallback<StudioContextValue['setNodeType']>(
    (nodeId, type) => {
      mutate((draft) => {
        const node = draft.nodes.find((n) => n.id === nodeId);
        if (!node) return;
        node.type = type;
        if (type === 'ending') {
          node.endingTag = node.endingTag || 'normal';
          node.summary = node.summary || '在这里写下这个结局的复盘寄语。';
          node.choices = [];
          node.nextNodeIdAfterInvestigation = undefined;
          node.investigationChoices = [];
          node.outcomes = [];
          node.fallbackTargetNodeId = undefined;
        } else {
          node.endingTag = undefined;
          node.summary = undefined;
          if (type === 'video_scene' && node.choices.length === 0) {
            node.choices = [];
          }
          if (type === 'ai_dialogue') {
            node.maxTurns = node.maxTurns || 3;
          }
        }
      });
    },
    [mutate],
  );

  const addNode = useCallback(
    (node: StoryNode) => {
      mutate((draft) => {
        draft.nodes.push(node);
      });
      toast(`已新建场次「${node.title}」`, 'success');
    },
    [mutate, toast],
  );

  const removeNode = useCallback(
    (nodeId: string) => {
      mutate((draft) => {
        draft.nodes = draft.nodes.filter((n) => n.id !== nodeId);
        for (const node of draft.nodes) {
          node.choices = node.choices.filter((c) => c.targetNodeId !== nodeId);
          node.investigationChoices = node.investigationChoices.filter((c) => c.targetNodeId !== nodeId);
          node.outcomes = node.outcomes.filter((o) => o.targetNodeId !== nodeId);
          if (node.nextNodeIdAfterInvestigation === nodeId) node.nextNodeIdAfterInvestigation = undefined;
          if (node.fallbackTargetNodeId === nodeId) node.fallbackTargetNodeId = undefined;
        }
        if (draft.entryNodeId === nodeId) {
          draft.entryNodeId = draft.nodes.find((n) => n.type !== 'ending')?.id || draft.nodes[0]?.id || '';
        }
      });
      toast('已删除场次并清理残留死链');
    },
    [mutate, toast],
  );

  const duplicateNode = useCallback(
    (nodeId: string) => {
      mutate((draft) => {
        const source = draft.nodes.find((n) => n.id === nodeId);
        if (!source) return;
        const clone: StoryNode = {
          ...(typeof structuredClone === 'function' ? structuredClone(source) : JSON.parse(JSON.stringify(source))),
          id: uid('node'),
          title: `${source.title} (副本)`,
          x: source.x + 64,
          y: source.y + 64,
          takes: [],
          videoUrl: undefined,
          idleLoopVideoUrl: undefined,
          videoHasNativeAudio: undefined,
        };
        clone.choices = clone.choices.map((c) => ({ ...c, id: uid('choice') }));
        clone.investigationChoices = clone.investigationChoices.map((c) => ({ ...c, id: uid('choice') }));
        clone.outcomes = clone.outcomes.map((o) => ({ ...o, id: uid('out') }));
        clone.hotspots = clone.hotspots.map((h) => ({ ...h, id: uid('hs') }));
        clone.dialogue = clone.dialogue.map((l) => ({ ...l, id: uid('line'), startMs: undefined, endMs: undefined, audioUrl: undefined, audioTakeUrls: [] }));
        draft.nodes.push(clone);
      });
    },
    [mutate],
  );

  const addChoiceRaw = (node: StoryNode, targetNodeId: string) => {
    const choice: StoryChoice = {
      id: uid('choice'),
      label: `前往「${targetNodeId ? '下一场' : '未绑定'}」`,
      targetNodeId,
      effects: [],
      isDefaultOnTimeout: node.choices.length === 0 && node.type === 'video_scene',
    };
    if (node.type === 'investigation') {
      if (node.investigationChoices.length === 0 && node.nextNodeIdAfterInvestigation) {
        node.investigationChoices.push({
          id: uid('choice'),
          label: '结束勘查 · 推进剧情',
          targetNodeId: node.nextNodeIdAfterInvestigation,
          effects: [],
          isDefaultOnTimeout: true,
        });
        node.nextNodeIdAfterInvestigation = undefined;
      }
      node.investigationChoices.push(choice);
    } else {
      node.choices.push(choice);
    }
  };

  const connectNodes = useCallback(
    (sourceId: string, targetId: string) => {
      if (sourceId === targetId) return;
      mutate((draft) => {
        const source = draft.nodes.find((n) => n.id === sourceId);
        if (!source) return;
        if (source.type === 'ending') {
          source.type = 'video_scene';
          source.endingTag = undefined;
          source.summary = undefined;
          source.choices = [];
        }
        if (source.type === 'ai_dialogue') {
          if (source.outcomes.length === 0 && !source.fallbackTargetNodeId) {
            source.outcomes.push({
              id: uid('out'),
              label: '判定走向 1',
              rubric: '',
              targetNodeId: targetId,
              effects: [],
            });
          } else {
            source.fallbackTargetNodeId = targetId;
          }
          return;
        }
        addChoiceRaw(source, targetId);
      });
    },
    [mutate],
  );

  const updateEdge = useCallback<StudioContextValue['updateEdge']>(
    (edgeId, patch) => {
      mutate((draft) => {
        for (const node of draft.nodes) {
          const choice = node.choices.find((c) => c.id === edgeId);
          if (choice) {
            Object.assign(choice, patch);
            if (patch.isDefault) node.choices.forEach((c) => (c.isDefaultOnTimeout = c.id === edgeId));
            return;
          }
          const inv = node.investigationChoices.find((c) => c.id === edgeId);
          if (inv) {
            Object.assign(inv, patch);
            return;
          }
          const outcome = node.outcomes.find((o) => o.id === edgeId);
          if (outcome) {
            if (patch.label !== undefined) outcome.label = patch.label;
            if (patch.targetNodeId !== undefined) outcome.targetNodeId = patch.targetNodeId;
            if (patch.effects !== undefined) outcome.effects = patch.effects;
            return;
          }
          if (edgeId === `${node.id}-next`) {
            if (patch.targetNodeId !== undefined) node.nextNodeIdAfterInvestigation = patch.targetNodeId;
            if (patch.label !== undefined) node.title = node.title;
            return;
          }
          if (edgeId === `${node.id}-fallback`) {
            if (patch.targetNodeId !== undefined) node.fallbackTargetNodeId = patch.targetNodeId;
            return;
          }
        }
      }, { coalesceKey: `edge:${edgeId}:${Object.keys(patch).join(',')}` });
    },
    [mutate],
  );

  const disconnectEdge = useCallback(
    (edgeId: string) => {
      mutate((draft) => {
        for (const node of draft.nodes) {
          const before = node.choices.length;
          node.choices = node.choices.filter((c) => c.id !== edgeId);
          if (node.choices.length !== before) {
            if (!node.choices.some((c) => c.isDefaultOnTimeout) && node.choices[0]) node.choices[0].isDefaultOnTimeout = true;
            return;
          }
          const invBefore = node.investigationChoices.length;
          node.investigationChoices = node.investigationChoices.filter((c) => c.id !== edgeId);
          if (node.investigationChoices.length !== invBefore) return;
          const outBefore = node.outcomes.length;
          node.outcomes = node.outcomes.filter((o) => o.id !== edgeId);
          if (node.outcomes.length !== outBefore) return;
          if (edgeId === `${node.id}-next`) node.nextNodeIdAfterInvestigation = undefined;
          if (edgeId === `${node.id}-fallback`) node.fallbackTargetNodeId = undefined;
        }
      });
      toast('已断开连线');
    },
    [mutate, toast],
  );

  const setEntryNode = useCallback(
    (nodeId: string) => {
      mutate((draft) => {
        const node = draft.nodes.find((n) => n.id === nodeId);
        if (!node) return;
        if (node.type === 'ending') {
          node.type = 'video_scene';
          node.endingTag = undefined;
          node.summary = undefined;
        }
        draft.entryNodeId = nodeId;
      });
      toast('已设为全剧起点', 'success');
    },
    [mutate, toast],
  );

  const runAutoLayout = useCallback(() => {
    mutate((draft) => {
      const positions = autoLayout(draft);
      for (const node of draft.nodes) {
        const p = positions[node.id];
        if (p) {
          node.x = p.x;
          node.y = p.y;
        }
      }
    });
    toast('已执行 DAG 珍珠链自动排版', 'success');
  }, [mutate, toast]);

  const addChapter = useCallback(() => {
    mutate((draft) => {
      const chapter: Chapter = { id: uid('chapter'), title: `第 ${draft.chapters.length + 1} 幕` };
      draft.chapters.push(chapter);
    });
  }, [mutate]);

  const renameChapter = useCallback(
    (id: string, title: string) => {
      mutate((draft) => {
        const chapter = draft.chapters.find((c) => c.id === id);
        if (chapter) chapter.title = title;
      }, { coalesceKey: `chapter:${id}` });
    },
    [mutate],
  );

  const removeChapter = useCallback(
    (id: string) => {
      mutate((draft) => {
        if (draft.chapters.length <= 1) return;
        draft.chapters = draft.chapters.filter((c) => c.id !== id);
        const fallback = draft.chapters[0].id;
        for (const node of draft.nodes) if (node.chapterId === id) node.chapterId = fallback;
      });
    },
    [mutate],
  );

  const setNodeChapter = useCallback(
    (nodeId: string, chapterId: string) => {
      updateNode(nodeId, { chapterId });
    },
    [updateNode],
  );

  const addCharacter = useCallback<StudioContextValue['addCharacter']>(
    (partial) => {
      const character: Character = {
        id: uid('char'),
        name: partial?.name || `新角色 ${(projectRef.current?.characters.length || 0) + 1}`,
        persona: partial?.persona || '在这里写下 20~35 字的性格反差与说话习惯。',
        visualAnchorPrompt: partial?.visualAnchorPrompt || '在这里写下跨场恒定的五官骨相、发型与基础常服锚点。',
        avatarUrl: partial?.avatarUrl,
        referenceImageUrls: partial?.referenceImageUrls || [],
        voice: partial?.voice || {
          presetVoiceId: 'male_warm_clear',
          emotionWeights: { ...DEFAULT_EMOTIONS },
          speed: 1,
          randomEmotion: false,
        },
        takeImageUrls: [],
      };
      mutate((draft) => {
        draft.characters.push(character);
      });
      return character;
    },
    [mutate],
  );

  const updateCharacter = useCallback<StudioContextValue['updateCharacter']>(
    (id, patch, coalesceKey) => {
      mutate((draft) => {
        const character = draft.characters.find((c) => c.id === id);
        if (character) Object.assign(character, patch);
      }, { coalesceKey: coalesceKey || `char:${id}` });
    },
    [mutate],
  );

  const removeCharacter = useCallback(
    (id: string) => {
      mutate((draft) => {
        draft.characters = draft.characters.filter((c) => c.id !== id);
        for (const node of draft.nodes) {
          node.characterIds = node.characterIds.filter((cid) => cid !== id);
          if (node.npcCharacterId === id) node.npcCharacterId = draft.characters[0]?.id;
          node.dialogue = node.dialogue.map((line) =>
            line.speakerId === id ? { ...line, speakerId: 'narrator' } : line,
          );
        }
      });
      toast('已删除角色并安全级联清理全剧引用');
    },
    [mutate, toast],
  );

  const addScene = useCallback<StudioContextValue['addScene']>(
    (partial) => {
      const scene: SceneAsset = {
        id: uid('scene'),
        name: partial?.name || `新场景 ${(projectRef.current?.scenes.length || 0) + 1}`,
        environmentPrompt: partial?.environmentPrompt || '纯物理空间结构、时代陈设细节与主光源方向/色温，不写具体人物。',
        referenceImageUrl: partial?.referenceImageUrl,
        bgmPrompt: partial?.bgmPrompt || '',
        bgmStyleTags: '',
        bgmInstrumental: true,
        takeImageUrls: [],
      };
      mutate((draft) => {
        draft.scenes.push(scene);
      });
      return scene;
    },
    [mutate],
  );

  const updateScene = useCallback<StudioContextValue['updateScene']>(
    (id, patch, coalesceKey) => {
      mutate((draft) => {
        const scene = draft.scenes.find((s) => s.id === id);
        if (scene) Object.assign(scene, patch);
      }, { coalesceKey: coalesceKey || `scene:${id}` });
    },
    [mutate],
  );

  const removeScene = useCallback(
    (id: string) => {
      mutate((draft) => {
        draft.scenes = draft.scenes.filter((s) => s.id !== id);
        for (const node of draft.nodes) if (node.sceneId === id) node.sceneId = undefined;
      });
      toast('已删除场景并解绑分镜引用');
    },
    [mutate, toast],
  );

  const addVariable = useCallback<StudioContextValue['addVariable']>(
    (def) => {
      mutate((draft) => {
        if (draft.variables.some((v) => v.key === def.key)) return;
        draft.variables.push({
          key: def.key,
          label: def.label,
          type: def.type,
          initial: def.initial ?? (def.type === 'number' ? 0 : def.type === 'boolean' ? false : ''),
        });
      });
    },
    [mutate],
  );

  const updateVariable = useCallback(
    (key: string, patch: Partial<VariableDef>) => {
      mutate((draft) => {
        const variable = draft.variables.find((v) => v.key === key);
        if (variable) Object.assign(variable, patch);
      }, { coalesceKey: `var:${key}` });
    },
    [mutate],
  );

  const removeVariable = useCallback(
    (key: string) => {
      mutate((draft) => {
        draft.variables = draft.variables.filter((v) => v.key !== key);
        const strip = (effects: VariableEffect[]) => effects.filter((e) => e.variable !== key);
        for (const node of draft.nodes) {
          node.choices.forEach((c) => (c.effects = strip(c.effects)));
          node.investigationChoices.forEach((c) => (c.effects = strip(c.effects)));
          node.hotspots.forEach((h) => (h.effects = strip(h.effects)));
          node.outcomes.forEach((o) => (o.effects = strip(o.effects)));
        }
      });
      toast('已删除变量并清理状态变更引用');
    },
    [mutate, toast],
  );

  const addCost = useCallback(
    (amount: number) => {
      mutate((draft) => {
        draft.spent = Math.round((draft.spent + amount) * 100) / 100;
      }, { history: false });
    },
    [mutate],
  );

  // 清理正式试玩存档（用户可手动重置）
  useEffect(() => {
    void getActiveUserScope();
  }, []);

  const value = useMemo<StudioContextValue>(
    () => ({
      project,
      projectId: project?.id || null,
      loading,
      pastCount: past.length,
      futureCount: future.length,
      toasts,
      toast,
      dismissToast,
      load,
      replaceProject,
      mutate,
      undo,
      redo,
      flushSave,
      updateMeta,
      updateNode,
      setNodeType,
      addNode,
      removeNode,
      duplicateNode,
      connectNodes,
      updateEdge,
      disconnectEdge,
      setEntryNode,
      runAutoLayout,
      addChapter,
      renameChapter,
      removeChapter,
      setNodeChapter,
      addCharacter,
      updateCharacter,
      removeCharacter,
      addScene,
      updateScene,
      removeScene,
      addVariable,
      updateVariable,
      removeVariable,
      addCost,
    }),
    [
      project,
      loading,
      past.length,
      future.length,
      toasts,
      toast,
      dismissToast,
      load,
      replaceProject,
      mutate,
      undo,
      redo,
      flushSave,
      updateMeta,
      updateNode,
      setNodeType,
      addNode,
      removeNode,
      duplicateNode,
      connectNodes,
      updateEdge,
      disconnectEdge,
      setEntryNode,
      runAutoLayout,
      addChapter,
      renameChapter,
      removeChapter,
      setNodeChapter,
      addCharacter,
      updateCharacter,
      removeCharacter,
      addScene,
      updateScene,
      removeScene,
      addVariable,
      updateVariable,
      removeVariable,
      addCost,
    ],
  );

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error('useStudio 必须在 StudioProvider 内使用');
  return ctx;
}

export { clearRunSave };
