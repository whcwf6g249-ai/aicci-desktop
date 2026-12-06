/**
 * 一句话裂变 → LLM 结构化规划
 * - 让模型直接产出 AdaptationPlan 契约 JSON，再复用 composeProject 组装可玩工程
 * - 所有字段都做白名单校验与轻量修复；结构审查不通过则抛错，由调用方回退本地生成器
 */
import type { AspectRatio, EndingTag, VariableEffect } from '../../types';
import type {
  AdaptationBeat,
  AdaptationCharacter,
  AdaptationDecision,
  AdaptationEnding,
  AdaptationLocation,
  AdaptationOption,
  AdaptationPlan,
  AdaptationProp,
  AdaptationFact,
  SourceLine,
} from '../../types/adaptation';
import { uid } from '../ids';
import { llmChat, type LlmChatResult, type LlmMessage } from '../llmClient';
import { DEFAULT_VARIABLES, buildDecisions, buildEndings } from './buildPlan';
import { auditPlan } from './auditPlan';
import { extractJsonObject } from './llmEnhance';

export interface IdeaPlanInput {
  idea: string;
  aspect: AspectRatio;
  actCount: number;
  endingCount: number;
  genre: string;
  extraContext?: string;
}

export interface IdeaPlanResult {
  plan: AdaptationPlan;
  model: string;
  usage?: LlmChatResult['usage'];
}

const VARIABLE_KEYS = ['clue', 'trust', 'risk'] as const;
const ARCHETYPES: AdaptationOption['archetype'][] = ['probe', 'empathy', 'trade', 'risk'];
const ENDING_TAGS: EndingTag[] = ['true', 'good', 'normal', 'bad'];
const BANNED_PHRASES = [
  '推进当前目标',
  '局势出现新的变化',
  '关键信息尚未揭示',
  '外部压力持续升级',
  '压力继续升级',
  '待补充',
];
const SOURCE_REF = 'LLM 原创规划';

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function txt(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').replace(/^["'「『]|["'」』]$/g, '').trim().slice(0, max);
}

function int(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function hasBannedPhrase(text: string): boolean {
  return BANNED_PHRASES.some((phrase) => text.includes(phrase));
}

function safeCondition(value: unknown, keys: Set<string>): string | undefined {
  const text = txt(value, 80);
  if (!text) return undefined;
  const atom = '[A-Za-z_][A-Za-z0-9_]*\\s*(?:>=|<=|==|!=|>|<)\\s*(?:-?\\d+|true|false)';
  const re = new RegExp(`^${atom}(?:\\s*(?:&&|\\|\\|)\\s*${atom})*$`);
  if (!re.test(text)) return undefined;
  const refs = text.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
  if (refs.some((key) => !keys.has(key) && key !== 'true' && key !== 'false')) return undefined;
  return text;
}

function normalizeEffects(value: unknown): VariableEffect[] {
  const effects: VariableEffect[] = [];
  for (const item of asArray(value).slice(0, 3)) {
    const row = asRecord(item);
    const variable = txt(row.variable, 20);
    const expression = txt(row.expression, 8);
    if (!(VARIABLE_KEYS as readonly string[]).includes(variable)) continue;
    if (!/^(?:[+-]?\d+|true|false)$/.test(expression)) continue;
    if (effects.some((e) => e.variable === variable)) continue;
    effects.push({ variable, expression });
  }
  const fillers: VariableEffect[] = [
    { variable: 'clue', expression: '+1' },
    { variable: 'trust', expression: '+1' },
    { variable: 'risk', expression: '+1' },
  ];
  for (const filler of fillers) {
    if (effects.length >= 2) break;
    if (effects.some((e) => e.variable === filler.variable)) continue;
    effects.push({ ...filler });
  }
  return effects.slice(0, 3);
}

function signature(effects: VariableEffect[]): string {
  return effects.map((e) => `${e.variable}${e.expression}`).sort().join('|');
}

function bumpExpression(expression: string): string {
  const match = expression.match(/^([+-])(\d+)$/);
  if (match) return `${match[1]}${Number(match[2]) + 1}`;
  if (/^\d+$/.test(expression)) return String(Number(expression) + 1);
  return expression;
}

export function buildIdeaPlanMessages(input: IdeaPlanInput): LlmMessage[] {
  const actCount = clamp(int(input.actCount, 3), 2, 5);
  const system = [
    '你是互动剧总编剧与结构工程师。请根据用户的一句话创意，原创一套可直接拍摄、可交互分支的互动剧规划。',
    '硬约束：',
    `1. 共 ${actCount} 幕，Beat 数量 5~7；每个 Beat 必须有具体可拍的目标 goal、障碍 obstacle、动作 action、转折 turn 或揭示 reveal。`,
    '2. 角色 2~5 个，必须给出恒定、具体的外貌锚点 visualAnchor（写实常服，不含临时道具）。',
    '3. 抉择 2 个，每个 2~3 个选项；每个选项必须同时改变至少 2 个变量轴（clue / trust / risk），不同选项的效果组合不能完全相同。',
    '4. 只允许 clue、trust、risk 三个数字变量；结局条件只能引用它们，形如 "clue >= 3 && trust >= 1"。',
    '5. 结局 2~4 个，必须至少有一个不带 condition 的兜底结局。',
    '6. 最多 1 个 Beat 使用 investigation 模式，且该 Beat 必须提供 propNames 或 evidence。',
    '7. 每个 Beat 提供 1~2 行 lines，speaker 必须是已声明角色名或“旁白”。',
    '8. 字段尽量短：summary ≤ 60 字，goal / obstacle / action / turn / reveal / stakes / hook 各 ≤ 30 字，每行台词 ≤ 40 字。',
    '9. 禁止模板句：推进当前目标、局势出现新的变化、关键信息尚未揭示、外部压力持续升级、压力继续升级、待补充。',
    '10. 只输出一个 JSON 对象，不要 Markdown、不要解释、不要代码块、不要换行缩进（紧凑 JSON）。',
    '输出结构：',
    '{"title":"","genre":"","logline":"","theme":"","tone":"","characters":[{"name":"","role":"主角|对手|关系角色|配角","persona":"","visualAnchor":"","want":"","fear":"","secret":"","relationship":"","arc":""}],"locations":[{"name":"","environmentPrompt":""}],"props":[{"name":"","description":""}],"facts":[{"text":"","type":"reveal|conflict|relation|rule"}],"beats":[{"act":1,"title":"","summary":"","goal":"","obstacle":"","action":"","turn":"","reveal":"","stakes":"","hook":"","emotion":"紧张","location":"","characters":[""],"propNames":[""],"evidence":[""],"mode":"scene","lines":[{"speaker":"","text":""}]}],"decisions":[{"afterBeat":0,"question":"","options":[{"label":"","cost":"","archetype":"probe","effects":[{"variable":"clue","expression":"+1"},{"variable":"risk","expression":"+1"}],"branchTitle":"","branchSummary":""}]}],"endings":[{"tag":"true","title":"","summary":"","payoff":"","condition":"clue >= 3"}]}',
  ].join('\n');
  const context = [
    `一句话创意：${input.idea.trim()}`,
    `题材：${input.genre}`,
    `画幅：${input.aspect}`,
    `幕数：${actCount}`,
    `结局数：${clamp(int(input.endingCount, 3), 2, 4)}`,
    input.extraContext ? `附加参考：${input.extraContext.slice(0, 1500)}` : '',
  ].filter(Boolean).join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: `请为以下创意生成互动剧规划，并严格返回 JSON：\n${context}` },
  ];
}

function buildCharacters(raw: unknown, idea: string, genre: string): AdaptationCharacter[] {
  const used = new Set<string>();
  const characters: AdaptationCharacter[] = [];
  for (const item of asArray(raw).slice(0, 6)) {
    const row = asRecord(item);
    const name = txt(row.name, 16);
    if (!name || used.has(name)) continue;
    used.add(name);
    const persona = txt(row.persona, 200) || `被「${idea.slice(0, 40)}」卷入事件的人，动机与秘密待确认。`;
    const wardrobe = txt(row.wardrobe, 120);
    const feature = txt(row.distinctiveFeature, 80);
    const anchor = [
      txt(row.visualAnchor, 180),
      wardrobe ? `服装：${wardrobe}` : '',
      feature ? `辨识点：${feature}` : '',
    ].filter(Boolean).join('；');
    characters.push({
      id: uid('char'),
      name,
      role: txt(row.role, 12) || '配角',
      persona,
      visualAnchor: anchor.slice(0, 320)
        || `${name}，${persona.slice(0, 24)}；${genre || '现实'}题材常服，发型与体态有明确区分，画面无文字。`,
      voiceHint: txt(row.voiceStyle, 120),
      want: txt(row.want, 100) || undefined,
      fear: txt(row.fear, 100) || undefined,
      secret: txt(row.secret, 120) || undefined,
      relationship: txt(row.relationship, 120) || undefined,
      arc: txt(row.arc, 140) || undefined,
      aliases: [],
      sourceRefs: [SOURCE_REF],
      confidence: 0.7,
      confirmed: false,
    });
  }
  return characters;
}

function buildLocations(raw: unknown): AdaptationLocation[] {
  const used = new Set<string>();
  const locations: AdaptationLocation[] = [];
  for (const item of asArray(raw).slice(0, 5)) {
    const row = asRecord(item);
    const name = txt(row.name, 30);
    if (!name || used.has(name)) continue;
    used.add(name);
    const mood = txt(row.visualMood, 100);
    locations.push({
      id: uid('loc'),
      name,
      environmentPrompt: [
        txt(row.environmentPrompt, 200),
        mood ? `视觉气氛：${mood}` : '',
      ].filter(Boolean).join('；').slice(0, 300) || `${name}实景空间，光源方向明确，美术细节克制，画面无文字。`,
      sourceRefs: [SOURCE_REF],
      confidence: 0.7,
      confirmed: false,
    });
  }
  if (!locations.length) {
    locations.push({
      id: uid('loc'),
      name: '主场景',
      environmentPrompt: '主场景实景空间，光源方向明确，画面无文字。',
      sourceRefs: [SOURCE_REF],
      confidence: 0.6,
      confirmed: false,
    });
  }
  return locations;
}

function buildProps(raw: unknown): AdaptationProp[] {
  const used = new Set<string>();
  const props: AdaptationProp[] = [];
  for (const item of asArray(raw).slice(0, 8)) {
    const row = asRecord(item);
    const name = txt(row.name, 24);
    if (!name || used.has(name)) continue;
    used.add(name);
    props.push({
      id: uid('prop'),
      name,
      description: txt(row.description, 120) || `${name}，关键物证，细节待人工确认。`,
      sourceRefs: [SOURCE_REF],
      confidence: 0.7,
      confirmed: false,
    });
  }
  return props;
}

function buildFacts(raw: unknown): AdaptationFact[] {
  const facts: AdaptationFact[] = [];
  for (const item of asArray(raw).slice(0, 10)) {
    const row = asRecord(item);
    const text = txt(row.text, 120);
    if (!text) continue;
    const type = txt(row.type, 12);
    facts.push({
      id: uid('fact'),
      text,
      sourceRef: SOURCE_REF,
      type: (['reveal', 'conflict', 'relation', 'rule'] as const).includes(type as never)
        ? (type as AdaptationFact['type'])
        : undefined,
      confidence: 0.7,
      confirmed: false,
    });
  }
  return facts;
}

function buildBeats(
  raw: unknown,
  actCount: number,
  characters: AdaptationCharacter[],
  locations: AdaptationLocation[],
  props: AdaptationProp[],
): AdaptationBeat[] {
  const beats: AdaptationBeat[] = [];
  let lineCursor = 1;
  for (const item of asArray(raw)) {
    if (beats.length >= 10) break;
    const row = asRecord(item);
    const title = txt(row.title, 40);
    const summary = txt(row.summary, 140);
    if (!title || !summary) continue;
    const goal = txt(row.goal, 100);
    const obstacle = txt(row.obstacle, 100);
    const action = txt(row.action, 100);
    const turn = txt(row.turn, 100);
    const reveal = txt(row.reveal, 100);
    if (![goal, obstacle, action, turn, reveal].some(Boolean)) continue;

    const locationName = txt(row.location, 30);
    const locationId = locations.find((l) => l.name === locationName)?.id || locations[0]?.id;
    const characterIds = asArray(row.characters)
      .map((name) => characters.find((c) => c.name === txt(name, 16))?.id)
      .filter(Boolean) as string[];
    const propNames = asArray(row.propNames)
      .map((name) => txt(name, 24))
      .filter((name) => props.some((p) => p.name === name))
      .slice(0, 4);
    const evidence = asArray(row.evidence).map((text) => txt(text, 100)).filter(Boolean).slice(0, 3);
    const mode = txt(row.mode, 16) === 'investigation' && (propNames.length || evidence.length)
      ? 'investigation'
      : 'scene';
    const emotion = txt(row.emotion, 16) || '克制';
    const sensory = txt(row.sensoryDetail, 80);
    const beatFunction = txt(row.beatFunction, 16) || undefined;
    const subtext = txt(row.subtext, 100) || undefined;

    const lines: SourceLine[] = [];
    for (const rawLine of asArray(row.lines).slice(0, 4)) {
      const line = asRecord(rawLine);
      const text = txt(line.text, 160);
      if (!text) continue;
      const speakerName = txt(line.speaker, 16);
      const character = characters.find((c) => c.name === speakerName);
      lines.push({
        line: lineCursor++,
        speaker: character ? character.name : '旁白',
        speakerId: character?.id,
        text,
      });
    }

    beats.push({
      id: uid('beat'),
      act: clamp(int(row.act, 1), 1, actCount),
      order: beats.length,
      title,
      summary,
      beatFunction,
      goal,
      obstacle,
      action,
      conflict: obstacle,
      turn,
      reveal,
      stakes: txt(row.stakes, 100),
      hook: txt(row.hook, 100),
      subtext,
      sensoryDetail: sensory || undefined,
      emotion,
      locationId,
      characterIds,
      sourceRef: SOURCE_REF,
      durationSec: clamp(Math.ceil((summary.length + action.length) / 12) + 6, 8, 16),
      visual: [action, sensory].filter(Boolean).join('；') || summary,
      propNames,
      evidence,
      mode,
      confidence: 0.7,
      lines,
    });
  }
  return beats;
}

function buildDecisionsFromLlm(raw: unknown, beats: AdaptationBeat[]): AdaptationDecision[] {
  const decisions: AdaptationDecision[] = [];
  const seen = new Set<string>();
  for (const item of asArray(raw).slice(0, 3)) {
    const row = asRecord(item);
    const afterIndex = int(row.afterBeat, -1);
    if (afterIndex < 0 || afterIndex >= beats.length - 1) continue;
    const dilemma = txt(row.dilemma, 80);
    const questionText = txt(row.question, 80) || '此刻，你会怎么做？';
    const question = dilemma ? `两难：${dilemma}｜${questionText}` : questionText;
    const options: AdaptationOption[] = [];
    for (const rawOption of asArray(row.options).slice(0, 3)) {
      const optionRow = asRecord(rawOption);
      const label = txt(optionRow.label, 40);
      if (!label) continue;
      const effects = normalizeEffects(optionRow.effects);
      let sig = signature(effects);
      let guard = 0;
      while (seen.has(`${afterIndex}:${sig}`) && guard < 5) {
        effects[0].expression = bumpExpression(effects[0].expression);
        sig = signature(effects);
        guard++;
      }
      seen.add(`${afterIndex}:${sig}`);
      const archetypeText = txt(optionRow.archetype, 12);
      const branchTitle = txt(optionRow.branchTitle, 40);
      const branchSummary = txt(optionRow.branchSummary, 120);
      const tradeoff = txt(optionRow.tradeoff, 80);
      const baseCost = txt(optionRow.cost, 80) || '选择会带来关系或风险上的代价';
      options.push({
        id: uid('opt'),
        label,
        cost: [baseCost, tradeoff ? `取舍：${tradeoff}` : ''].filter(Boolean).join('；').slice(0, 180),
        archetype: ARCHETYPES.includes(archetypeText as AdaptationOption['archetype'])
          ? (archetypeText as AdaptationOption['archetype'])
          : 'probe',
        effects,
        targetBeatId: beats[afterIndex + 1].id,
        branch: branchTitle && branchSummary
          ? { title: branchTitle, summary: branchSummary, line: branchSummary, sourceRef: SOURCE_REF }
          : undefined,
      });
    }
    if (options.length < 2) continue;
    decisions.push({
      id: uid('decision'),
      afterBeatId: beats[afterIndex].id,
      dilemma: dilemma || undefined,
      trigger: beats[afterIndex].turn || beats[afterIndex].reveal || beats[afterIndex].obstacle || question,
      question,
      options,
      mergeBeatId: beats[afterIndex + 1].id,
      sourceRef: SOURCE_REF,
    });
  }
  return decisions;
}

function buildLLMEndings(raw: unknown, keys: Set<string>): AdaptationEnding[] {
  const endings: AdaptationEnding[] = [];
  for (const item of asArray(raw).slice(0, 4)) {
    const row = asRecord(item);
    const title = txt(row.title, 40);
    const summary = txt(row.summary, 160);
    if (!title || !summary) continue;
    const tagText = txt(row.tag, 8);
    const payoff = txt(row.payoff, 120);
    const emotional = txt(row.emotionalPayoff, 80);
    endings.push({
      id: uid('ending'),
      tag: ENDING_TAGS.includes(tagText as EndingTag) ? (tagText as EndingTag) : 'normal',
      title,
      summary,
      payoff: [payoff, emotional ? `情绪落点：${emotional}` : ''].filter(Boolean).join('；').slice(0, 200) || undefined,
      emotionalPayoff: emotional || undefined,
      sourceRef: SOURCE_REF,
      condition: safeCondition(row.condition, keys),
    });
  }
  return endings;
}

/** 把 Art Director 的结构化画风合成为可喂给生图/视频模型的风格串 */
function buildArtStylePrompt(visual: Record<string, unknown>): string {
  const artStyle = txt(visual.artStyle, 220);
  if (!artStyle) return '';
  const references = asArray(visual.references).map((item) => txt(item, 80)).filter(Boolean).slice(0, 4);
  const avoid = asArray(visual.avoid).map((item) => txt(item, 80)).filter(Boolean).slice(0, 4);
  const parts = [
    artStyle,
    txt(visual.palette, 140) ? `色彩：${txt(visual.palette, 140)}` : '',
    txt(visual.lighting, 140) ? `光线：${txt(visual.lighting, 140)}` : '',
    txt(visual.camera, 140) ? `镜头：${txt(visual.camera, 140)}` : '',
    txt(visual.texture, 100) ? `材质：${txt(visual.texture, 100)}` : '',
    references.length ? `参考：${references.join('、')}` : '',
    avoid.length ? `避雷：${avoid.map((item) => item.replace(/^不要/, '')).join('、')}` : '',
  ].filter(Boolean);
  return parts.join('；').slice(0, 800);
}

function assemblePlan(data: Record<string, unknown>, input: IdeaPlanInput, model: string): AdaptationPlan {
  const actCount = clamp(int(input.actCount, 3), 2, 5);
  const endingCount = clamp(int(input.endingCount, 3), 2, 4);
  const brief = asRecord(data.creativeBrief);
  const visual = asRecord(data.visualStyle);
  const briefText = (key: string, max: number) => txt(brief[key], max) || txt(data[key], max);

  const characters = buildCharacters(data.characters, input.idea, input.genre);
  if (!characters.length) throw new Error('LLM 未返回可用角色');
  const locations = buildLocations(data.locations);
  const props = buildProps(data.props);
  const facts = buildFacts(data.facts);
  let beats = buildBeats(data.beats, actCount, characters, locations, props);
  if (beats.length < 3) throw new Error('LLM 返回的 Beat 少于 3 个，无法形成互动结构');
  if (beats.some((beat) => hasBannedPhrase([beat.title, beat.summary, beat.goal, beat.obstacle, beat.action, beat.turn, beat.reveal].join(' ')))) {
    throw new Error('LLM 规划包含模板占位句');
  }

  // 路径预算：最多允许 2 个搜证 Beat
  let investigationUsed = 0;
  beats = beats.map((beat) => {
    if (beat.mode !== 'investigation') return beat;
    if (investigationUsed >= 2) return { ...beat, mode: 'scene' as const };
    investigationUsed++;
    return beat;
  });

  const keys = new Set(VARIABLE_KEYS as readonly string[]);
  let decisions = buildDecisionsFromLlm(data.decisions, beats);
  const expectedDecisions = beats.length >= 4 ? 2 : 1;
  if (decisions.length < expectedDecisions) {
    // 模型漏给或给了不可用的抉择时，用本地算法基于同一批 Beat 补齐
    decisions = buildDecisions(beats).slice(0, expectedDecisions);
  }
  // 给第二个选项补一条真实支线节点，避免所有选项都直连同一节点、分支感消失
  for (const decision of decisions) {
    const mergeBeat = beats.find((beat) => beat.id === decision.mergeBeatId);
    const altOption = decision.options[1];
    if (!mergeBeat || !altOption || altOption.branch) continue;
    altOption.branch = {
      title: `${mergeBeat.title} · 「${altOption.label.slice(0, 10)}」支线`,
      summary: `你选择了「${altOption.label}」。${mergeBeat.summary}`,
      line: mergeBeat.visual || mergeBeat.summary,
      sourceRef: SOURCE_REF,
    };
  }

  // 路径预算：组合数超过 24 时从末尾裁掉抉择，避免审查直接阻断
  const investigations = beats.filter((beat) => beat.mode === 'investigation').length;
  while (decisions.length > 1) {
    const product = decisions.reduce((total, decision) => total * Math.max(1, decision.options.length), 1);
    if (product * Math.pow(2, investigations) <= 24) break;
    decisions = decisions.slice(0, -1);
  }

  let endings = buildLLMEndings(data.endings, keys);
  if (!endings.length) {
    endings = buildEndings(endingCount as AdaptationPlan['endingCount'], beats, decisions.length);
  }
  if (endings.length > endingCount) endings = endings.slice(0, endingCount);
  // 兜底结局只保留一个：优先 bad/normal，其余无条件结局补上简单条件，避免多默认分支
  let fallback = endings.find((ending) => !ending.condition && (ending.tag === 'bad' || ending.tag === 'normal'))
    || endings.find((ending) => !ending.condition);
  if (!fallback) {
    fallback = endings.find((ending) => ending.tag === 'bad' || ending.tag === 'normal') || endings[endings.length - 1];
    fallback.condition = undefined;
  }
  const conditionByTag: Record<string, string> = {
    true: `clue >= ${Math.max(2, decisions.length)}`,
    good: 'trust >= 2',
    normal: 'risk >= 2',
    bad: 'clue >= 1',
  };
  for (const ending of endings) {
    if (ending !== fallback && !ending.condition) ending.condition = conditionByTag[ending.tag] || 'clue >= 2';
  }

  const chapterSource = asArray(data.chapters).length ? data.chapters : brief.chapters;
  const providedChapters = asArray(chapterSource)
    .map((item) => (typeof item === 'string' ? txt(item, 40) : txt(asRecord(item).title, 40)))
    .filter(Boolean)
    .slice(0, 5);
  const chapterTitles = providedChapters.length
    ? providedChapters
    : ['第一幕：建立', '第二幕：对抗', '第三幕：收束'];

  const title = briefText('title', 60) || input.idea.trim().slice(0, 24) || '未命名互动剧';
  const artStylePrompt = buildArtStylePrompt(visual);
  const plan: AdaptationPlan = {
    id: uid('adapt'),
    title,
    genre: briefText('genre', 40) || input.genre || '互动悬疑短剧',
    logline: briefText('logline', 160) || input.idea.trim().slice(0, 120),
    theme: briefText('theme', 80) || '真相与代价',
    tone: briefText('tone', 80) || '冷峻、克制、强冲突',
    artStylePrompt: artStylePrompt || undefined,
    aspect: input.aspect,
    endingCount: endingCount as AdaptationPlan['endingCount'],
    schemaVersion: 2,
    variables: DEFAULT_VARIABLES.map((v) => ({ ...v })),
    diagnostics: {
      parseWarnings: [],
      skipped: [],
      notes: [
        `LLM 原创规划：${model}`,
        brief.scriptStyle ? `剧本风格：${txt(brief.scriptStyle, 160)}` : '',
        brief.plotEngine ? `故事引擎：${txt(brief.plotEngine, 160)}` : '',
        brief.twist ? `反转：${txt(brief.twist, 160)}` : '',
      ].filter(Boolean),
    },
    source: {
      fileName: '一句话创意',
      text: input.idea.slice(0, 20_000),
      charCount: input.idea.length,
      parsedAt: Date.now(),
    },
    chapters: chapterTitles.map((chapterTitle) => ({
      id: uid('chapter'),
      title: chapterTitle,
      scenes: [],
    })),
    characters,
    locations,
    props,
    facts,
    beats,
    decisions,
    endings,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    revision: 1,
    step: 3,
  };

  const errors = auditPlan(plan).filter((issue) => issue.level === 'error');
  if (errors.length) {
    throw new Error(`LLM 规划未通过结构审查：${errors.slice(0, 2).map((issue) => issue.message).join('；')}`);
  }
  return plan;
}

export function buildIdeaKernelMessages(input: IdeaPlanInput): LlmMessage[] {
  const actCount = clamp(int(input.actCount, 3), 2, 5);
  const system = [
    '【身份】你是互动剧「编剧室」的六位主创：Showrunner、Art Director、Character Director、Screenwriter、Interaction Designer、Continuity Editor。一次调用内依次完成六道工序，只输出最终 JSON。',
    '【总则】',
    '1. 先拆用户创意：人物/动作/对象/异常/规则；从“异常”出发创作，禁止先选类型模板再填内容。',
    '2. 所有设定必须回指创意中的具体元素；写不出来源就换方案。',
    '3. 信息不足时用最小自洽假设补齐，写入 facts(type=rule)；禁止留空、禁止待补充/TBD。',
    '4. 只输出一个紧凑 JSON，不要 Markdown、解释、提纲、推理过程。',
    '5. 同一创意重新生成时，必须更换叙事装置与视觉方案，至少两项不同。',
    '【工序1｜Showrunner】定题、主题、基调、受众、叙事结构、反转。',
    '- title 4~10 字，含具体意象或动作；logline 40~80 字，含主角/欲望/障碍/代价或时限。',
    '- theme 是可被剧情证伪的命题「X 比 Y 更重要，但代价是 Z」，禁止只写“人性/信任/救赎/成长”。',
    '- tone 2~4 个可执行调性 + 1 个反向调性；genre 是主类型 + 一个叙事机制，不是标签堆叠。',
    '- scriptStyle 写对白密度、平均句长、叙述视角、时间处理、留白程度；plotEngine 写“每推进一次，谁付出什么”。',
    '- twist 写“反转内容 + 支撑它的前文伏笔”；反转必须改写前文意义，不能只是新增信息。',
    '- 先定各结局的逻辑差异，再倒推 chapters；禁止默认三幕，禁止用“建立/对抗/收束”当幕标题。',
    '【工序2｜Art Director】从创意推导只属于这个故事的视觉系统，必须回答三问：最反常的物件→材质与颜色；最痛的情绪→光比与色温；时间尺度→镜头运动。',
    '- visualStyle 的 artStyle/palette/lighting/camera/texture 全部写具体参数，并回指创意元素。',
    '- palette 3~5 个具体颜色+占比，含一个脏色或跳色并说明它出现在哪个物件。',
    '- lighting 写主光位/色温/光比/实用光源/暗部细节；camera 写镜头焦段/机位/运动/构图并绑定画幅。',
    '- references 2~4 条现实影像风格参考，每条注明只取光/色/构图/质感中的哪一项；avoid 2~4 条具体视觉陈词。',
    '- 禁止无条件使用“电影感/大片感/高级灰/青橙/85mm浅景深/ARRI/变形宽银幕”；禁止整串复用默认画风；禁止只写情绪形容词。',
    '【工序3｜Character Director】2~5 个功能互补、欲望相撞的角色。',
    '- visualAnchor：年龄+骨相/脸型+眉眼+发型+肤色肤质+体态，至少 4 个可拍维度，40~80 字；禁止“写实日常造型/固定常服/普通路人/气质独特”。',
    '- wardrobe 写颜色/材质/版型/磨损，含一件不合场合的单品；distinctiveFeature 写镜头能抓到的辨识点，不被服装遮住。',
    '- voiceStyle 写句长/用词层级/称谓/口癖或回避策略/沉默反应；want/fear/secret 必须具体；secret 说破会改变关系。',
    '- relationship 写谁欠谁、谁怕谁、谁在利用谁；arc 写起点→触发→终点，并与某个结局条件呼应。',
    '- 任意两角色在 visualAnchor/wardrobe/distinctiveFeature/voiceStyle 中至少 3 项明显不同。',
    '【工序4｜Screenwriter】写 5~10 个 Beat，每拍必须有不可逆变化。',
    '- beatFunction 只能是 setup/inciting/rising/turn/climax/resolution；每幕至少一个 turn，全剧至少两次 reveal 且回收伏笔。',
    '- action 动词开头，含一个物理细节；summary 不复述 action；goal/obstacle 具体到人/物/规则/时间。',
    '- turn 是事件转向，reveal 是认知改变，不得互相复述；stakes 写具体损失；hook 写带代价的未解问题。',
    '- subtext 写“嘴上说 X，实际在试探/掩饰/拖延 Y”；sensoryDetail 指定感官通道+具体来源；emotion 用复合情绪。',
    '- lines 1~3 行，不同角色的句长与用词必须不同；禁止信息播报式台词；禁止所有角色都用短句或反问。',
    '【工序5｜Interaction Designer】2~3 个真两难抉择、2~4 个结局。',
    '- dilemma 写“两个都不能要的选项”；question 第二人称、≤30 字、指向当下。',
    '- 每个选项写 label/cost/tradeoff/archetype/effects/branchTitle/branchSummary；label 动词开头；cost 是立刻可见的损失；tradeoff 是“得到 A 就失去 B”。',
    '- effects 每个选项 2~3 条，覆盖至少 2 个变量轴，表达式只能是 ±1/±2，效果唯一且与代价因果一致。',
    '- afterBeat 是 0 基整数、严格递增、小于 Beat 数减 1；抉择放在幕转折或揭示之后。',
    '- endings 的 tag 只能是 true/good/normal/bad；判定依据与人物弧光落点必须不同；至少一个不带 condition 的兜底；condition 只引用 clue/trust/risk，≤80 字，禁止括号。',
    '【工序6｜Continuity Editor】输出前自检：因果连续、角色只知道该知道的、道具来源去向闭合、光线天气与 lighting 一致、路径预算 ≤24、7 条禁句零出现、名称引用闭合、JSON 合法。不通过就重写对应字段，不输出检查过程。',
    '【硬约束】',
    '1. 幕数 2~5；Beat 5~10；抉择 2~3；结局 2~4；最多 2 个 investigation。',
    '2. 变量只有 clue/trust/risk；每个选项至少改变 2 个变量轴。',
    '3. 至少一个结局不带 condition；每个 investigation 必须有 propNames 或 evidence。',
    '4. 禁止模板句：推进当前目标、局势出现新的变化、关键信息尚未揭示、外部压力持续升级、压力继续升级、待补充、另一条路。',
    '5. 禁止复用示例中的人名、地名、桥段；禁止“未命名/某某/某地/TBD/待定”。',
    '6. 路径预算：各抉择选项数之积 × 2^investigation 数 ≤24。',
    '【JSON 契约｜原样遵守】',
    '{"creativeBrief":{"title":"","logline":"","theme":"","tone":"","genre":"","audience":"","scriptStyle":"","plotEngine":"","twist":""},"visualStyle":{"artStyle":"","palette":"","lighting":"","camera":"","texture":"","references":[""],"avoid":[""]},"chapters":[""],"characters":[{"name":"","role":"主角|对手|关系角色|配角","persona":"","visualAnchor":"","wardrobe":"","distinctiveFeature":"","voiceStyle":"","want":"","fear":"","secret":"","relationship":"","arc":""}],"locations":[{"name":"","environmentPrompt":"","visualMood":""}],"props":[{"name":"","description":""}],"facts":[{"text":"","type":"reveal|conflict|relation|rule"}],"beats":[{"act":1,"beatFunction":"setup|inciting|rising|turn|climax|resolution","title":"","summary":"","goal":"","obstacle":"","action":"","turn":"","reveal":"","stakes":"","hook":"","subtext":"","sensoryDetail":"","emotion":"","location":"","characters":[""],"propNames":[""],"evidence":[""],"mode":"scene|investigation","lines":[{"speaker":"","text":""}]}],"decisions":[{"afterBeat":0,"dilemma":"","question":"","options":[{"label":"","cost":"","tradeoff":"","archetype":"probe|empathy|trade|risk","effects":[{"variable":"clue","expression":"+1"},{"variable":"risk","expression":"+1"}],"branchTitle":"","branchSummary":""}]}],"endings":[{"tag":"true|good|normal|bad","title":"","summary":"","payoff":"","emotionalPayoff":"","condition":"clue >= 3"}]}',
    '【输出协议】按契约字段顺序生成；后写字段必须引用前写字段（beats.location ∈ locations.name，beats.characters ⊆ characters.name，beats.propNames ⊆ props.name，afterBeat 指向 0 基 Beat 索引）；输出前完成快检；只输出一个紧凑 JSON，无 Markdown、无注释、无尾逗号。',
  ].join('\n');
  const context = [
    `一句话创意：${input.idea.trim()}`,
    `题材：${input.genre}`,
    `画幅：${input.aspect}`,
    `期望幕数：约 ${actCount} 幕（可按故事调整 ±1）`,
    `期望结局数：约 ${clamp(int(input.endingCount, 3), 2, 4)} 个（可按故事调整）`,
    input.extraContext ? `附加参考：${input.extraContext.slice(0, 1200)}` : '',
  ].filter(Boolean).join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: `请为以下创意生成故事内核，并严格返回 JSON：\n${context}` },
  ];
}

/** 第一阶段：Showrunner + Art Director + Character Director，只产出世界与人物 */
export function buildStoryBibleMessages(input: IdeaPlanInput): LlmMessage[] {
  const actCount = clamp(int(input.actCount, 3), 2, 5);
  const system = [
    '【身份】你是互动剧「编剧室」的 Showrunner、Art Director、Character Director。只输出世界与人物 JSON，不要写 Beats、抉择或结局。',
    '【Showrunner】title 4~10 字含具体意象；logline 40~80 字含主角/欲望/障碍/代价或时限；theme 写可证伪命题「X 比 Y 更重要，但代价是 Z」；tone 2~4 个可执行调性 + 1 个反向调性；genre 主类型 + 一个叙事机制；scriptStyle 写对白密度/句长/视角/时间处理/留白；plotEngine 写“每推进一次谁付出什么”；twist 写反转 + 前文伏笔；chapters 数量等于幕数，禁止默认三幕与“建立/对抗/收束”。',
    '【Art Director】从创意推导视觉系统：最反常的物件→材质与颜色；最痛的情绪→光比与色温；时间尺度→镜头运动。visualStyle 六项写具体参数并回指创意：artStyle（媒介+质感+年代+画幅逻辑）；palette（3~5 色+占比+一个脏色/跳色）；lighting（光位/色温/光比/实用光源/暗部）；camera（焦段/机位/运动/构图，绑定画幅）；texture（≥2 种材质）；references（2~4 条，注明只取光/色/构图/质感）；avoid（2~4 条具体陈词）。禁止无条件用“电影感/高级灰/青橙/85mm/ARRI”，禁止整串复用默认画风。',
    '【Character Director】2~5 个角色，任意两人在 visualAnchor/wardrobe/distinctiveFeature/voiceStyle 中至少 3 项明显不同。visualAnchor 写年龄+骨相/眉眼+发型+肤色+体态（≥4 维，40~80 字）；wardrobe 写颜色/材质/版型/磨损+一件不合场合单品；distinctiveFeature 写镜头能抓到的辨识点；voiceStyle 写句长/用词/称谓/口癖/沉默反应；want/fear/secret 具体，secret 说破会改变关系；relationship 写谁欠谁/谁怕谁/谁利用谁；arc 起点→触发→终点。禁止“写实日常造型/固定常服/普通路人/气质独特”。',
    '【硬约束】只输出一个紧凑 JSON，不要 Markdown/解释/推理过程；禁止模板句：推进当前目标、局势出现新的变化、关键信息尚未揭示、外部压力持续升级、压力继续升级、待补充、另一条路；禁止复用示例人名地名桥段与“未命名/某某/某地/TBD/待定”。',
    '【JSON 契约】{"creativeBrief":{"title":"","logline":"","theme":"","tone":"","genre":"","audience":"","scriptStyle":"","plotEngine":"","twist":""},"visualStyle":{"artStyle":"","palette":"","lighting":"","camera":"","texture":"","references":[""],"avoid":[""]},"chapters":[""],"characters":[{"name":"","role":"主角|对手|关系角色|配角","persona":"","visualAnchor":"","wardrobe":"","distinctiveFeature":"","voiceStyle":"","want":"","fear":"","secret":"","relationship":"","arc":""}],"locations":[{"name":"","environmentPrompt":"","visualMood":""}],"props":[{"name":"","description":""}],"facts":[{"text":"","type":"reveal|conflict|relation|rule"}]}',
  ].join('\n');
  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: [
        `【一句话创意】${input.idea.trim()}`,
        `【题材】${input.genre}`,
        `【画幅】${input.aspect}`,
        `【期望幕数】${actCount}（2~5，可按故事调整）`,
        input.extraContext ? `【附加参考】${input.extraContext.slice(0, 1200)}` : '',
        '请生成世界与人物，并严格返回 JSON。',
      ].filter(Boolean).join('\n'),
    },
  ];
}

/** 第二阶段：Screenwriter + Interaction Designer + Continuity Editor，只产出 Beat/抉择/结局 */
export function buildBeatSheetMessages(input: IdeaPlanInput, bible: unknown): LlmMessage[] {
  const bibleRecord = asRecord(bible);
  const brief = asRecord(bibleRecord.creativeBrief);
  const pickBrief = (key: string) => brief[key] ?? bibleRecord[key] ?? '';
  const compact = {
    title: pickBrief('title'),
    logline: pickBrief('logline'),
    theme: pickBrief('theme'),
    tone: pickBrief('tone'),
    genre: pickBrief('genre'),
    scriptStyle: pickBrief('scriptStyle'),
    plotEngine: pickBrief('plotEngine'),
    twist: pickBrief('twist'),
    chapters: bibleRecord.chapters ?? [],
    characters: asArray(bibleRecord.characters).map((item) => {
      const row = asRecord(item);
      return { name: row.name, role: row.role, persona: row.persona, voiceStyle: row.voiceStyle, want: row.want, secret: row.secret };
    }),
    locations: asArray(bibleRecord.locations).map((item) => {
      const row = asRecord(item);
      return { name: row.name, environmentPrompt: row.environmentPrompt };
    }),
    props: asArray(bibleRecord.props).map((item) => {
      const row = asRecord(item);
      return { name: row.name, description: row.description };
    }),
    facts: asArray(bibleRecord.facts).map((item) => asRecord(item).text),
    artStyle: asRecord(bibleRecord.visualStyle).artStyle ?? '',
    lighting: asRecord(bibleRecord.visualStyle).lighting ?? '',
  };
  const system = [
    '【身份】你是互动剧「编剧室」的 Screenwriter、Interaction Designer、Continuity Editor。基于给定故事圣经写可拍的 Beats、真两难抉择与结局，只输出 JSON。',
    '【Screenwriter】5~10 个 Beat，每拍一个不可逆变化。beatFunction 只能 setup/inciting/rising/turn/climax/resolution，每幕至少一个 turn，全剧至少两次 reveal 且回收伏笔。action 动词开头+一个物理细节；summary 不复述 action；turn 是事件转向，reveal 是认知改变；stakes 写具体损失；hook 写带代价的未解问题；subtext 写“嘴上说 X，实际在试探/掩饰/拖延 Y”；sensoryDetail 写感官通道+具体来源；emotion 用复合情绪；lines 1~3 行，不同角色句长与用词必须不同。禁止信息播报式台词与模板句。',
    '【Interaction Designer】2~3 个真两难抉择、2~4 个结局。dilemma 写“两个都不能要的选项”；question 第二人称≤30 字；每个选项写 label/cost/tradeoff/archetype/effects/branchTitle/branchSummary；effects 2~3 条、覆盖≥2 轴、只能±1/±2、同抉择内唯一且与代价因果一致；afterBeat 是 0 基整数、递增、<Beats-1；endings 的 tag 只能 true/good/normal/bad，判定依据与弧光落点不同，至少一个无 condition 的兜底，condition 只引用 clue/trust/risk、≤80 字、禁止括号。',
    '【Continuity Editor】输出前自检：因果连续、角色只知道该知道的、道具来源去向闭合、光线天气与 lighting 一致、路径预算各抉择选项数之积×2^搜证数≤24、7 条禁句零出现、名称引用闭合、JSON 合法。不通过就重写字段，不输出检查过程。',
    '【硬约束】Beat 5~10；抉择 2~3；结局 2~4；最多 2 个 investigation；变量只有 clue/trust/risk；每个选项至少改 2 个变量轴；至少一个结局无 condition；investigation 必须有 propNames 或 evidence；禁止模板句：推进当前目标、局势出现新的变化、关键信息尚未揭示、外部压力持续升级、压力继续升级、待补充、另一条路。',
    '【JSON 契约】{"beats":[{"act":1,"beatFunction":"setup|inciting|rising|turn|climax|resolution","title":"","summary":"","goal":"","obstacle":"","action":"","turn":"","reveal":"","stakes":"","hook":"","subtext":"","sensoryDetail":"","emotion":"","location":"","characters":[""],"propNames":[""],"evidence":[""],"mode":"scene|investigation","lines":[{"speaker":"","text":""}]}],"decisions":[{"afterBeat":0,"dilemma":"","question":"","options":[{"label":"","cost":"","tradeoff":"","archetype":"probe|empathy|trade|risk","effects":[{"variable":"clue","expression":"+1"},{"variable":"risk","expression":"+1"}],"branchTitle":"","branchSummary":""}]}],"endings":[{"tag":"true|good|normal|bad","title":"","summary":"","payoff":"","emotionalPayoff":"","condition":"clue >= 3"}]}',
  ].join('\n');
  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: [
        `【一句话创意】${input.idea.trim()}`,
        `【故事圣经】${JSON.stringify(compact)}`,
        '请只生成 Beats、抉择与结局，并严格返回 JSON。location/characters/propNames 必须引用故事圣经中已声明的名称。',
      ].join('\n'),
    },
  ];
}

/** 合并两阶段 JSON 并组装规划 */
export function ideaPlanFromTwoStages(bible: unknown, sheet: unknown, input: IdeaPlanInput, model: string): AdaptationPlan {
  if (!bible || typeof bible !== 'object') throw new Error('第一阶段没有返回故事圣经');
  if (!sheet || typeof sheet !== 'object') throw new Error('第二阶段没有返回 Beat 规划');
  return assemblePlan({ ...asRecord(bible), ...asRecord(sheet) }, input, model);
}

/** 把紧凑内核补齐为完整规划：缺失的可拍字段与选项效果由本地规则补全 */
export function ideaPlanFromKernel(raw: unknown, input: IdeaPlanInput, model: string): AdaptationPlan {
  if (!raw || typeof raw !== 'object') throw new Error('LLM 返回不是 JSON 对象');
  const data = asRecord(raw);

  const beats = asArray(data.beats).map((item) => {
    const row = asRecord(item);
    const summary = txt(row.summary, 140);
    const lineText = txt(row.line, 160);
    const speaker = asArray(row.characters).map((name) => txt(name, 16)).filter(Boolean)[0] || '旁白';
    const goal = txt(row.goal, 100);
    return {
      ...row,
      action: txt(row.action, 100) || summary,
      stakes: txt(row.stakes, 100) || (goal ? `代价是失去「${goal.slice(0, 16)}」的机会` : ''),
      hook: txt(row.hook, 100) || txt(row.turn, 100) || txt(row.reveal, 100),
      mode: txt(row.mode, 16) || 'scene',
      propNames: asArray(row.propNames),
      evidence: asArray(row.evidence),
      lines: asArray(row.lines).length
        ? row.lines
        : lineText
          ? [{ speaker, text: lineText }]
          : [],
    };
  });

  const effectPresets = [
    [{ variable: 'clue', expression: '+1' }, { variable: 'risk', expression: '+1' }],
    [{ variable: 'trust', expression: '+1' }, { variable: 'risk', expression: '-1' }],
    [{ variable: 'clue', expression: '+1' }, { variable: 'trust', expression: '-1' }],
  ];
  const decisions = asArray(data.decisions).map((item) => {
    const row = asRecord(item);
    const options = asArray(row.options).map((option, index) => {
      const opt = asRecord(option);
      return {
        ...opt,
        archetype: txt(opt.archetype, 12) || (['probe', 'empathy', 'trade'][index] ?? 'probe'),
        effects: asArray(opt.effects).length ? opt.effects : effectPresets[index] || effectPresets[0],
      };
    });
    return { ...row, options };
  });

  return assemblePlan({ ...data, beats, decisions }, input, model);
}

export function ideaPlanFromLlmJson(raw: unknown, input: IdeaPlanInput, model: string): AdaptationPlan {
  if (!raw || typeof raw !== 'object') throw new Error('LLM 返回不是 JSON 对象');
  return assemblePlan(asRecord(raw), input, model);
}

export async function generateIdeaPlanWithLlm(
  input: IdeaPlanInput,
  options: {
    chat?: typeof llmChat;
    model?: string;
    onDelta?: (chunk: string) => void;
    onReasoning?: (chunk: string) => void;
  } = {},
): Promise<IdeaPlanResult> {
  const chat = options.chat || llmChat;
  const mergeUsage = (a: LlmChatResult['usage'], b: LlmChatResult['usage']): LlmChatResult['usage'] => {
    if (!a && !b) return null;
    const sum = (key: 'prompt_tokens' | 'completion_tokens' | 'total_tokens') =>
      Number(a?.[key] || 0) + Number(b?.[key] || 0);
    return { prompt_tokens: sum('prompt_tokens'), completion_tokens: sum('completion_tokens'), total_tokens: sum('total_tokens') };
  };

  const bibleResult = await chat(buildStoryBibleMessages(input), {
    temperature: 0.9,
    model: options.model,
    onDelta: options.onDelta,
    onReasoning: options.onReasoning,
  });
  const bible = extractJsonObject(bibleResult.content);

  const sheetResult = await chat(buildBeatSheetMessages(input, bible), {
    temperature: 0.9,
    model: options.model,
    onDelta: options.onDelta,
    onReasoning: options.onReasoning,
  });
  const sheet = extractJsonObject(sheetResult.content);

  const model = sheetResult.model || bibleResult.model;
  const plan = ideaPlanFromTwoStages(bible, sheet, input, model);
  return { plan, model, usage: mergeUsage(bibleResult.usage, sheetResult.usage) };
}
