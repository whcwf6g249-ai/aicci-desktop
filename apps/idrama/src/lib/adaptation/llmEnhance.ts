import type { AdaptationBeat, AdaptationPlan } from '../../types/adaptation';
import { auditPlan } from './auditPlan';
import { llmChat, type LlmChatResult, type LlmMessage } from '../llmClient';

const PLACEHOLDERS = [
  '推进当前目标',
  '局势出现新的变化',
  '关键信息尚未揭示',
  '外部压力持续升级',
  '压力继续升级',
  '待确认',
];

interface LlmEnhancement {
  logline?: string;
  theme?: string;
  tone?: string;
  characters?: Array<{
    name?: string;
    want?: string;
    fear?: string;
    secret?: string;
    relationship?: string;
    arc?: string;
  }>;
  beats?: Array<{
    id?: string;
    title?: string;
    summary?: string;
    goal?: string;
    obstacle?: string;
    action?: string;
    turn?: string;
    reveal?: string;
    stakes?: string;
    hook?: string;
    emotion?: string;
  }>;
  endings?: Array<{
    id?: string;
    tag?: string;
    summary?: string;
    payoff?: string;
  }>;
}

export interface EnhanceResult {
  plan: AdaptationPlan;
  applied: number;
  model: string;
  usage?: LlmChatResult['usage'];
}

function usable(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').replace(/^["'「『]|["'」』]$/g, '').trim();
  if (!text || text.length < 2) return '';
  if (PLACEHOLDERS.some((word) => text.includes(word))) return '';
  return text.slice(0, max);
}

/** 首帧/视频动作必须是纯视觉，不允许夹带台词或引号对白 */
function usableAction(value: unknown, max: number): string {
  const text = usable(value, max);
  if (!text) return '';
  if (/[：:「」“”"]/.test(text)) return '';
  return text;
}

export function extractJsonObject(text: string): unknown {
  const cleaned = text
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('LLM 未返回 JSON 对象');
  return JSON.parse(cleaned.slice(start, end + 1));
}

export function buildEnhancementMessages(plan: AdaptationPlan): LlmMessage[] {
  const context = {
    title: plan.title,
    genre: plan.genre,
    logline: plan.logline,
    theme: plan.theme,
    tone: plan.tone,
    characters: plan.characters.slice(0, 8).map((character) => ({
      name: character.name,
      role: character.role,
      persona: character.persona,
      want: character.want || '',
      secret: character.secret || '',
      sourceRefs: character.sourceRefs.slice(0, 2),
    })),
    beats: plan.beats.slice(0, 12).map((beat) => ({
      id: beat.id,
      title: beat.title,
      summary: beat.summary,
      goal: beat.goal,
      obstacle: beat.obstacle,
      action: beat.action,
      turn: beat.turn,
      reveal: beat.reveal,
      sourceRef: beat.sourceRef,
      lines: beat.lines.slice(0, 5).map((line) => ({
        speaker: line.speaker,
        text: line.text.slice(0, 80),
      })),
    })),
    endings: plan.endings.map((ending) => ({
      id: ending.id,
      tag: ending.tag,
      summary: ending.summary,
      condition: ending.condition || '',
    })),
  };

  return [
    {
      role: 'system',
      content: [
        '你是互动剧编剧与分镜检查工程师。你的任务是基于给定原文片段，补全并锐化故事圣经与 Beat。',
        '硬约束：',
        '1. 只能使用给定的角色名与 Beat id，不得新增角色、Beat 或结局；不得修改 sourceRef。',
        '2. 不得编造原文没有的关键事实、秘密、关系或道具；不确定就返回空字符串。',
        '3. 每个 Beat 至少补全 goal / obstacle / action 中的一项，必须是具体、可拍的中文动作。',
        '4. 禁止模板句：推进当前目标、局势出现新的变化、关键信息尚未揭示、外部压力持续升级、压力继续升级、待确认。',
        '5. 只输出一个 JSON 对象，不要 Markdown，不要解释，不要代码块。',
        '输出结构：',
        '{"logline":"","theme":"","tone":"","characters":[{"name":"","want":"","fear":"","secret":"","relationship":"","arc":""}],"beats":[{"id":"","title":"","summary":"","goal":"","obstacle":"","action":"","turn":"","reveal":"","stakes":"","hook":"","emotion":"克制|不安|紧张|压抑"}],"endings":[{"tag":"true|good|bad|normal","summary":"","payoff":""}]}',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `请增强以下互动剧规划，并严格返回 JSON：\n${JSON.stringify(context)}`,
    },
  ];
}

export function mergeLlmEnhancement(plan: AdaptationPlan, raw: unknown, model: string): { plan: AdaptationPlan; applied: number } {
  if (!raw || typeof raw !== 'object') throw new Error('LLM 返回不是对象');
  const data = raw as LlmEnhancement;
  const next = structuredClone(plan);
  let applied = 0;

  const logline = usable(data.logline, 160);
  if (logline) { next.logline = logline; applied++; }
  const theme = usable(data.theme, 60);
  if (theme) { next.theme = theme; applied++; }
  const tone = usable(data.tone, 60);
  if (tone) { next.tone = tone; applied++; }

  for (const item of data.characters || []) {
    const target = next.characters.find((character) => character.name === item.name);
    if (!target || target.confirmed) continue;
    const patch: Array<[keyof typeof target, string]> = [
      ['want', usable(item.want, 100)],
      ['fear', usable(item.fear, 100)],
      ['secret', usable(item.secret, 120)],
      ['relationship', usable(item.relationship, 100)],
      ['arc', usable(item.arc, 140)],
    ];
    for (const [key, value] of patch) {
      if (!value) continue;
      if (String(target[key] || '') === value) continue;
      (target as unknown as Record<string, unknown>)[key] = value;
      applied++;
    }
  }

  const emotions = new Set(['克制', '不安', '紧张', '压抑', '质问']);
  for (const item of data.beats || []) {
    const target = next.beats.find((beat) => beat.id === item.id);
    if (!target) continue;
    let beatApplied = 0;
    const fields: Array<keyof AdaptationBeat> = ['title', 'summary', 'goal', 'obstacle', 'action', 'turn', 'reveal', 'stakes', 'hook'];
    const limits: Record<string, number> = { title: 40, summary: 120, goal: 90, obstacle: 90, action: 90, turn: 90, reveal: 90, stakes: 90, hook: 90 };
    for (const key of fields) {
      const rawValue = (item as Record<string, unknown>)[key];
      const value = key === 'action' ? usableAction(rawValue, limits[key] || 90) : usable(rawValue, limits[key] || 90);
      if (!value) continue;
      if (String(target[key] || '') === value) continue;
      (target as unknown as Record<string, unknown>)[key] = value;
      applied++;
      beatApplied++;
    }
    if (item.emotion && emotions.has(item.emotion) && item.emotion !== target.emotion) {
      target.emotion = item.emotion;
      applied++;
      beatApplied++;
    }
    if (beatApplied > 0) target.confidence = Math.max(target.confidence, 0.6);
  }

  for (const item of data.endings || []) {
    const target = item.id
      ? next.endings.find((ending) => ending.id === item.id)
      : next.endings.find((ending) => ending.tag === item.tag);
    if (!target) continue;
    const summary = usable(item.summary, 160);
    if (summary && summary !== target.summary) { target.summary = summary; applied++; }
    const payoff = usable(item.payoff, 120);
    if (payoff && payoff !== target.payoff) { target.payoff = payoff; applied++; }
  }

  if (!applied) throw new Error('LLM 没有返回可用的增强内容');
  next.revision = plan.revision + 1;
  next.updatedAt = Date.now();
  next.schemaVersion = 2;
  next.diagnostics = {
    parseWarnings: next.diagnostics?.parseWarnings || [],
    skipped: next.diagnostics?.skipped || [],
    notes: [...(next.diagnostics?.notes || []), `LLM 增强：${model}`],
  };

  const before = auditPlan(plan).filter((issue) => issue.level === 'error').length;
  const after = auditPlan(next).filter((issue) => issue.level === 'error').length;
  if (after > before) {
    throw new Error('LLM 增强引入了新的结构错误，已保留原规划');
  }
  return { plan: next, applied };
}

export async function enhancePlanWithLlm(
  plan: AdaptationPlan,
  options: {
    chat?: typeof llmChat;
    model?: string;
    onDelta?: (chunk: string) => void;
    onReasoning?: (chunk: string) => void;
  } = {},
): Promise<EnhanceResult> {
  const chat = options.chat || llmChat;
  const messages = buildEnhancementMessages(plan);
  const result = await chat(messages, {
    temperature: 0.35,
    model: options.model,
    onDelta: options.onDelta,
    onReasoning: options.onReasoning,
  });
  const parsed = extractJsonObject(result.content);
  const merged = mergeLlmEnhancement(plan, parsed, result.model);
  return { ...merged, model: result.model, usage: result.usage };
}
