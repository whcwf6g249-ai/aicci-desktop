import type { AiOutcome, RuntimeVariables, StoryChoice, StoryNode, StoryProject } from '../types';
import { applyEffects } from './effects';
import { evaluateCondition } from './expression';
import { getOutgoing } from './graph';

export function choiceAvailability(node: StoryNode, vars: RuntimeVariables): Array<{ choice: StoryChoice; available: boolean }> {
  return node.choices.map((choice) => ({
    choice,
    available: evaluateCondition(choice.condition, vars),
  }));
}

export function investigationAvailability(node: StoryNode, vars: RuntimeVariables) {
  return (node.investigationChoices || []).map((choice) => ({
    choice,
    available: evaluateCondition(choice.condition, vars),
  }));
}

export function chooseTimeoutDefault(node: StoryNode, vars: RuntimeVariables): StoryChoice | undefined {
  const available = node.choices.filter((c) => evaluateCondition(c.condition, vars));
  if (!available.length) return undefined;
  return available.find((c) => c.isDefaultOnTimeout) || available[0];
}

export function applyChoiceEffects(
  project: StoryProject,
  choice: StoryChoice,
  vars: RuntimeVariables,
): { variables: RuntimeVariables; changes: ReturnType<typeof applyEffects>['changes'] } {
  const { variables, changes } = applyEffects(choice.effects, vars, project.variables);
  return { variables, changes };
}

export function candidateNextNodes(project: StoryProject, node: StoryNode, vars: RuntimeVariables): StoryNode[] {
  const ids: string[] = [];
  if (node.type === 'video_scene') {
    for (const c of node.choices) if (evaluateCondition(c.condition, vars) && c.targetNodeId) ids.push(c.targetNodeId);
  } else if (node.type === 'investigation') {
    if (node.nextNodeIdAfterInvestigation) ids.push(node.nextNodeIdAfterInvestigation);
    for (const c of node.investigationChoices || []) {
      if (evaluateCondition(c.condition, vars) && c.targetNodeId) ids.push(c.targetNodeId);
    }
  } else if (node.type === 'ai_dialogue') {
    for (const o of node.outcomes || []) if (o.targetNodeId) ids.push(o.targetNodeId);
    if (node.fallbackTargetNodeId) ids.push(node.fallbackTargetNodeId);
  }
  return ids
    .map((id) => project.nodes.find((n) => n.id === id))
    .filter((n): n is StoryNode => Boolean(n));
}

/** 本地规则意图裁判：离线 H5 包与无网关时使用 */
export interface JudgeResult {
  outcome?: AiOutcome;
  reply: string;
  matched: boolean;
  score: number;
}

const STOP_WORDS = /[，。！？、；：""''（）()【】\s]/g;

const STOP_TOKENS = /^(玩家|提到|使用|或者|以及|进行|表示|对方|角色|触发|标准|明确|指出|等|的|了|和|与|或|在|被|把|让|条件|表述)$/;

function keywords(text: string): string[] {
  const segments = (text || '')
    .replace(STOP_WORDS, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const set = new Set<string>();
  for (const segment of segments) {
    if (segment.length > 1 && !STOP_TOKENS.test(segment)) set.add(segment);
    // 中文 2 字滑窗，提升同义复合词的召回（如「物证或证据」→ 物证 / 证据）
    for (let i = 0; i < segment.length - 1; i++) {
      const bigram = segment.slice(i, i + 2);
      if (STOP_TOKENS.test(bigram)) continue;
      if (/^[的了和与或在被把让或]/.test(bigram)) continue;
      set.add(bigram);
    }
  }
  return [...set];
}

export function judgeAiDialogue(
  project: StoryProject,
  node: StoryNode,
  playerText: string,
  historyCount: number,
): JudgeResult {
  const text = playerText.trim();
  let best: { outcome?: AiOutcome; score: number } = { score: 0 };
  for (const outcome of node.outcomes || []) {
    const words = [...keywords(outcome.rubric), ...keywords(outcome.label)];
    let score = 0;
    const hit = new Set<string>();
    for (const word of words) {
      if (word.length < 2 || hit.has(word)) continue;
      if (text.includes(word)) {
        hit.add(word);
        score += word.length >= 4 ? 3 : word.length === 3 ? 2 : 1;
      }
    }
    if (score > best.score) best = { outcome, score };
  }
  const matched = Boolean(best.outcome) && best.score >= 2;
  const npc = project.characters.find((c) => c.id === node.npcCharacterId);
  const name = npc?.name || '对方';
  const repliesMatched = [
    `……你是有备而来。${name}的手指在桌面上停了一下。`,
    `好。既然你把话说到这个份上，我也不必再装。`,
    `你知道自己在赌什么吗？一旦说出口，就没有退路了。`,
  ];
  const repliesNeutral = [
    `说下去。我在听。`,
    `这不算回答。换一个说法。`,
    `你还有 ${Math.max(1, node.maxTurns - historyCount)} 句话的机会。`,
    `如果这就是你的底牌，那我们可以结束了。`,
  ];
  const reply = matched
    ? repliesMatched[(historyCount + text.length) % repliesMatched.length]
    : repliesNeutral[(historyCount + text.length) % repliesNeutral.length];
  return { outcome: matched ? best.outcome : undefined, reply, matched, score: best.score };
}

export function quickPrompts(node: StoryNode): string[] {
  return (node.outcomes || [])
    .slice(0, 3)
    .map((o) => {
      const rubric = o.rubric.replace(/[，。；]/g, ' ').trim();
      return rubric.slice(0, 18) || o.label;
    });
}

export function proportionalProgress(current: number, total: number): number {
  if (!total) return 0;
  return Math.max(0, Math.min(1, current / total));
}

export function nextLinearTarget(project: StoryProject, node: StoryNode, vars: RuntimeVariables): string | undefined {
  const edges = getOutgoing(node).filter((e) => e.targetNodeId);
  const available = edges.filter((e) => evaluateCondition(e.condition, vars));
  return (available[0] || edges[0])?.targetNodeId;
}
