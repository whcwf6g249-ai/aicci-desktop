import type { AspectRatio } from '../../types';
import type {
  AdaptationBeat,
  AdaptationCharacter,
  AdaptationDecision,
  AdaptationEnding,
  AdaptationLocation,
  AdaptationPlan,
  AdaptationVariable,
  SourceLine,
  SourceScene,
} from '../../types/adaptation';
import { uid } from '../ids';
import { parseSource, type ParsedSource } from './parseSource';

const DEFAULT_ART_STYLE =
  'Arri Alexa 35 实拍电影质感，35mm 变形宽银幕浅景深，青橙冷暖高反差悬疑布光，真实皮肤毛孔纹理，柔和胶片颗粒';

const TURN_RE = /(突然|忽然|这时|然而|没想到|反转|敲门|电话|灯灭|停电|脚步声|门开|枪响)/;
const REVEAL_RE = /(发现|原来|真相|秘密|证据|意识到|竟然|揭示|供出|承认|这不是|多了一行)/;
const GOAL_RE = /(想|要|必须|决定|只想|一定要|等着|寻找|救|逃|查|确认|证明|回去|找到|问)/;
const CONFLICT_RE = /(但|却|阻止|冲突|争执|拒绝|威胁|质问|逼问|拦|抢|逃|追|警告|警察|别走|后退)/;
const ACTION_RE = /(站|走|转身|抬头|低头|攥|握|推|拉|拿|放|看|望|停|退|按|敲|打开|合上|递|接)/;
const STAKES_RE = /(失去|代价|来不及|不能|必须|危险|警察|死|逃|锁|威胁|错过|后悔)/;

export const DEFAULT_VARIABLES: AdaptationVariable[] = [
  { key: 'clue', label: '线索数', type: 'number', initial: 0, purpose: '你掌握并愿意使用的信息量' },
  { key: 'trust', label: '信任度', type: 'number', initial: 0, purpose: '对方是否愿意向你开口' },
  { key: 'risk', label: '风险值', type: 'number', initial: 0, purpose: '追查动作带来的暴露与代价' },
];

interface BeatDraft {
  lines: SourceLine[];
  chapterTitle: string;
  scene: SourceScene;
}

function trim(text: string, max: number): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

function findCharacter(characters: AdaptationCharacter[], name: string): AdaptationCharacter | undefined {
  return characters.find((c) => c.name === name || c.aliases?.includes(name));
}

function pickLine(lines: SourceLine[], pattern: RegExp, narrationOnly = false): string {
  const hit = lines.find((l) => (!narrationOnly || l.speaker === '旁白') && pattern.test(l.text));
  return hit ? trim(hit.text, 90) : '';
}

function splitSceneIntoGroups(scene: SourceScene): SourceLine[][] {
  const groups: SourceLine[][] = [];
  let current: SourceLine[] = [];
  let chars = 0;
  const flush = () => {
    if (!current.length) return;
    groups.push(current);
    current = [];
    chars = 0;
  };
  for (const line of scene.lines) {
    const isTurn = TURN_RE.test(line.text) || REVEAL_RE.test(line.text);
    if (isTurn && current.length >= 2) flush();
    current.push(line);
    chars += line.text.length;
    if (current.length >= 4 || chars >= 110) flush();
  }
  flush();
  return groups;
}

function primaryCharacter(lines: SourceLine[], characters: AdaptationCharacter[]): string {
  const counts = new Map<string, number>();
  for (const line of lines) {
    if (line.speaker !== '旁白') counts.set(line.speaker, (counts.get(line.speaker) || 0) + 1);
  }
  const bySpeaker = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (bySpeaker) return bySpeaker;
  const joined = lines.map((l) => l.text).join(' ');
  return characters.find((c) => joined.includes(c.name))?.name || '';
}

function makeBeat(
  draft: BeatDraft,
  index: number,
  characters: AdaptationCharacter[],
  locations: AdaptationLocation[],
  parsed: ParsedSource,
): AdaptationBeat {
  const { lines, scene, chapterTitle } = draft;
  const joined = lines.map((l) => l.text).join(' ');
  const start = lines[0]?.line || scene.lineStart;
  const end = lines[lines.length - 1]?.line || scene.lineEnd;
  const primary = primaryCharacter(lines, characters);
  const goal = pickLine(lines, GOAL_RE) || pickLine(lines, ACTION_RE, true);
  const obstacle = pickLine(lines, CONFLICT_RE);
  const action = pickLine(lines, ACTION_RE, true);
  const turn = pickLine(lines, TURN_RE);
  const reveal = pickLine(lines, REVEAL_RE);
  const stakes = pickLine(lines, STAKES_RE);
  const hook = turn || reveal || obstacle;
  const narrations = lines.filter((l) => l.speaker === '旁白').map((l) => l.text).join(' ');
  const summary = trim(narrations || joined, 80);
  const visual = trim(narrations || action || summary, 100);

  const names = [...new Set([
    ...lines.filter((l) => l.speaker !== '旁白').map((l) => l.speaker),
    ...characters.map((c) => c.name).filter((name) => joined.includes(name)),
  ])];
  const characterIds = names
    .map((name) => findCharacter(characters, name)?.id)
    .filter(Boolean) as string[];

  const propNames = parsed.props.filter((p) => joined.includes(p.name)).map((p) => p.name).slice(0, 4);
  const evidence = parsed.facts
    .filter((f) => (typeof f.line === 'number' && f.line >= start && f.line <= end) || joined.includes(f.text.slice(0, 12)))
    .map((f) => trim(f.text, 100))
    .slice(0, 3);

  const found = [goal, obstacle, action, turn, reveal].filter(Boolean).length;
  const confidence = Math.max(0.25, Math.min(0.9, found / 5 + (summary ? 0.1 : 0)));
  const emotion = /(争|逃|追|血|死|危险|警告|威胁|停电|灯灭)/.test(joined)
    ? '紧张'
    : /(怕|不敢|后退|沉默|低头)/.test(joined)
      ? '不安'
      : /(哭|眼泪|失去|后悔)/.test(joined)
        ? '压抑'
        : '克制';

  const titleSource = summary || goal || action;
  const titleBody = trim(titleSource.replace(/^[^：:]{1,8}[：:]\s*/, ''), 18);
  const title = titleBody
    ? `${summary ? '' : primary ? `${primary}：` : ''}${titleBody}${titleSource.length > 18 ? '…' : ''}`
    : `${scene.location} · 节拍${index + 1}`;

  return {
    id: uid('beat'),
    act: 1,
    order: index,
    title,
    summary,
    goal,
    obstacle,
    action,
    conflict: obstacle,
    turn,
    reveal,
    stakes,
    hook,
    emotion,
    locationId: locations.find((l) => l.name === scene.location)?.id || locations[0]?.id,
    characterIds,
    sourceRef: `${chapterTitle} · ${scene.title} · L${start}-L${end}`,
    durationSec: Math.max(6, Math.min(18, Math.ceil(joined.length / 4.5))),
    visual,
    propNames,
    evidence,
    confidence,
    lines: lines.map((line) => ({
      ...line,
      speakerId: line.speaker === '旁白'
        ? undefined
        : findCharacter(characters, line.speaker)?.id,
    })),
  };
}

export function buildBeats(
  parsed: ParsedSource,
  characters: AdaptationCharacter[],
  locations: AdaptationLocation[],
): AdaptationBeat[] {
  const drafts: BeatDraft[] = [];
  for (const chapter of parsed.chapters) {
    for (const scene of chapter.scenes) {
      for (const lines of splitSceneIntoGroups(scene)) {
        if (lines.length) drafts.push({ lines, chapterTitle: chapter.title, scene });
      }
    }
  }

  // 原文过短时拆分最长戏剧单元，而不是复制模板 Beat
  while (drafts.length > 0 && drafts.length < 6) {
    let bestIndex = -1;
    let bestLength = 1;
    drafts.forEach((draft, i) => {
      if (draft.lines.length > bestLength) {
        bestIndex = i;
        bestLength = draft.lines.length;
      }
    });
    if (bestIndex < 0) break;
    const draft = drafts[bestIndex];
    const mid = Math.ceil(draft.lines.length / 2);
    drafts.splice(
      bestIndex,
      1,
      { ...draft, lines: draft.lines.slice(0, mid) },
      { ...draft, lines: draft.lines.slice(mid) },
    );
  }

  const beats = drafts.map((draft, index) => makeBeat(draft, index, characters, locations, parsed));
  const total = beats.length;
  if (total) {
    const act1End = Math.max(1, Math.round(total * 0.25));
    const act2End = Math.max(act1End + 1, Math.round(total * 0.75));
    beats.forEach((beat, index) => {
      beat.order = index;
      beat.act = index < act1End ? 1 : index < act2End ? 2 : 3;
    });
  }
  return beats;
}

function decisionIndices(beats: AdaptationBeat[]): number[] {
  const picks: number[] = [];
  for (let i = 0; i < beats.length - 1 && picks.length < 2; i++) {
    if (beats[i].act !== beats[i + 1].act) picks.push(i);
  }
  const fallback = [
    Math.floor((beats.length - 1) / 3),
    Math.floor(((beats.length - 1) * 2) / 3),
  ];
  for (const index of fallback) {
    if (picks.length >= 2) break;
    if (index >= 0 && index < beats.length - 1 && !picks.includes(index)) picks.push(index);
  }
  return picks.slice(0, 2).sort((a, b) => a - b);
}

export function buildDecisions(beats: AdaptationBeat[]): AdaptationDecision[] {
  return decisionIndices(beats).map((index) => {
    const beat = beats[index];
    const next = beats[index + 1];
    const trigger = beat.turn || beat.reveal || beat.conflict || beat.obstacle;
    const hint = trim(beat.reveal || beat.obstacle || beat.turn || '眼前的破绽', 18);
    const speakerCounts = new Map<string, number>();
    for (const line of beat.lines) {
      if (line.speaker !== '旁白') speakerCounts.set(line.speaker, (speakerCounts.get(line.speaker) || 0) + 1);
    }
    const who = [...speakerCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '对方';
    return {
      id: uid('decision'),
      afterBeatId: beat.id,
      trigger,
      question: trigger ? `「${trim(trigger, 26)}」之后，你会怎么做？` : '此刻，你会怎么做？',
      options: [
        {
          id: uid('opt'),
          label: `先查清「${hint}」`,
          cost: '追查会暴露意图，时间也被拖长',
          archetype: 'probe',
          effects: [
            { variable: 'clue', expression: '+1' },
            { variable: 'risk', expression: '+1' },
          ],
          targetBeatId: next.id,
        },
        {
          id: uid('opt'),
          label: `先稳住${who === '对方' ? '对方' : `「${who}」`}`,
          cost: '把主动权交给对方，但换来一次开口',
          archetype: 'empathy',
          effects: [
            { variable: 'trust', expression: '+1' },
            { variable: 'risk', expression: '+1' },
          ],
          targetBeatId: next.id,
          branch: {
            title: `${next.title} · 关系支线`,
            summary: `你选择了先稳住对方，关系先于真相发生变化。${next.summary}`,
            line: next.visual || next.summary,
            sourceRef: next.sourceRef,
          },
        },
        {
          id: uid('opt'),
          label: `用一个筹码换「${hint}」`,
          cost: '关系受损，之后更难开口',
          archetype: 'trade',
          effects: [
            { variable: 'clue', expression: '+1' },
            { variable: 'trust', expression: '-1' },
          ],
          targetBeatId: next.id,
        },
      ],
      mergeBeatId: next.id,
      sourceRef: beat.sourceRef,
    };
  });
}

export function buildEndings(endingCount: AdaptationPlan['endingCount'], beats: AdaptationBeat[], decisionCount?: number): AdaptationEnding[] {
  const last = beats[beats.length - 1];
  const core = trim(last?.reveal || last?.turn || last?.obstacle || '核心秘密', 28);
  const count = decisionCount ?? Math.max(1, Math.floor(beats.length / 3));
  if (!beats.length) {
    return [{ id: uid('ending'), tag: 'normal', title: '普通结局', summary: '原文信息不足，尚未形成可玩的结局。' }];
  }
  if (count === 0) {
    return [{ id: uid('ending'), tag: 'normal', title: '普通结局', summary: '你走出了当前场景，但故事还没有形成真正的抉择。' }];
  }
  const endings: AdaptationEnding[] = [
    {
      id: uid('ending'),
      tag: 'true',
      title: '真相结局',
      summary: `你拼出了关键线索，也承担了追查的代价，正面回应「${core}」。`,
      payoff: `回收：${core}`,
      sourceRef: last?.sourceRef,
      condition: `clue >= ${count} && risk >= ${count} && trust >= 0`,
    },
  ];
  if (endingCount >= 3) {
    endings.push({
      id: uid('ending'),
      tag: 'good',
      title: '情感结局',
      summary: '你保住了与对方的关系，但真相只揭开了一部分。',
      payoff: '回收：关系优先于真相的那次选择',
      sourceRef: last?.sourceRef,
      condition: `trust >= ${count}`,
    });
    if (endingCount === 4) {
      endings.push({
        id: uid('ending'),
        tag: 'normal',
        title: '未竟结局',
        summary: '你保住了一条线索，决定让它留到下一次追查。',
        payoff: '回收：仍有一处线索有待验证',
        sourceRef: last?.sourceRef,
        condition: 'clue >= 1',
      });
    }
    endings.push({
      id: uid('ending'),
      tag: 'bad',
      title: '代价结局',
      summary: '你暂时走出了困境，但代价被留到了下一次。',
      payoff: '回收：回避核心秘密的后果',
      sourceRef: last?.sourceRef,
    });
  } else {
    endings.push({
      id: uid('ending'),
      tag: 'normal',
      title: '普通结局',
      summary: '你走出了当前困境，却没有真正解决它。',
      payoff: '回收：未完成的选择',
      sourceRef: last?.sourceRef,
    });
  }
  return endings;
}

function markInvestigation(beats: AdaptationBeat[], decisions: AdaptationDecision[]): void {
  const reserved = new Set(decisions.map((d) => d.afterBeatId));
  let best: AdaptationBeat | undefined;
  let bestScore = 0;
  for (const beat of beats) {
    if (beat.act !== 2 || reserved.has(beat.id)) continue;
    const score = (beat.propNames?.length || 0) * 2 + (beat.evidence?.length || 0) + (beat.reveal ? 1 : 0);
    if (score > bestScore) {
      best = beat;
      bestScore = score;
    }
  }
  if (best && bestScore >= 2) {
    best.mode = 'investigation';
  }
}

function assemble(
  parsed: ParsedSource,
  options: { endingCount: AdaptationPlan['endingCount'] },
  base: { id?: string; createdAt?: number; revision?: number; title?: string; genre?: string; theme?: string; tone?: string; aspect?: AspectRatio; step?: 1 | 2 | 3 },
): AdaptationPlan {
  const beats = buildBeats(parsed, parsed.characters, parsed.locations);
  const decisions = buildDecisions(beats);
  markInvestigation(beats, decisions);
  const firstFact = parsed.facts[0]?.text || '';
  const firstNarration = beats.find((b) => b.summary)?.summary || '';
  return {
    id: base.id || uid('adapt'),
    title: base.title || '未命名改编',
    genre: base.genre || '互动悬疑短剧',
    logline: trim(firstFact || firstNarration || '一句话梗概待补充', 120),
    theme: base.theme || '真相与代价',
    tone: base.tone || '冷峻、克制、强冲突',
    aspect: base.aspect || '9:16',
    endingCount: options.endingCount,
    schemaVersion: 2,
    variables: DEFAULT_VARIABLES.map((v) => ({ ...v })),
    diagnostics: {
      parseWarnings: parsed.warnings,
      skipped: [],
      notes: [
        '所有角色、场景与事实均来自原文解析，低置信项需人工确认。',
        '生成前会执行结构审查与 Story Linter，阻断项不可生成。',
      ],
    },
    source: {
      fileName: '未命名原文',
      text: '',
      charCount: 0,
      parsedAt: Date.now(),
    },
    chapters: parsed.chapters,
    characters: parsed.characters,
    locations: parsed.locations,
    props: parsed.props,
    facts: parsed.facts,
    beats,
    decisions,
    endings: buildEndings(options.endingCount, beats, decisions.length),
    createdAt: base.createdAt || Date.now(),
    updatedAt: Date.now(),
    revision: base.revision || 1,
    step: base.step || 1,
  };
}

export function buildPlan(parsed: ParsedSource, options: {
  title?: string;
  fileName?: string;
  text: string;
  aspect?: AspectRatio;
  endingCount?: AdaptationPlan['endingCount'];
}): AdaptationPlan {
  const plan = assemble(parsed, { endingCount: options.endingCount || 3 }, {
    title: options.title?.trim() || options.fileName?.replace(/\.(txt|md|markdown)$/i, '') || '未命名改编',
    aspect: options.aspect || '9:16',
  });
  plan.source = {
    fileName: options.fileName || '未命名原文',
    text: options.text.slice(0, 120_000),
    charCount: options.text.length,
    parsedAt: Date.now(),
  };
  return plan;
}

export function createDraftFromText(text: string, fileName: string, options?: {
  title?: string;
  aspect?: AspectRatio;
  endingCount?: AdaptationPlan['endingCount'];
}): AdaptationPlan {
  const parsed = parseSource(text, fileName);
  return buildPlan(parsed, {
    text,
    fileName,
    title: options?.title,
    aspect: options?.aspect,
    endingCount: options?.endingCount,
  });
}

export function regeneratePlan(plan: AdaptationPlan): AdaptationPlan {
  const parsed: ParsedSource = {
    chapters: plan.chapters,
    characters: plan.characters,
    locations: plan.locations,
    props: plan.props,
    facts: plan.facts,
    warnings: plan.diagnostics?.parseWarnings || [],
    stats: {
      lines: 0,
      scenes: plan.chapters.reduce((n, c) => n + c.scenes.length, 0),
      chapters: plan.chapters.length,
      characters: plan.characters.length,
      locations: plan.locations.length,
    },
  };
  const beats = buildBeats(parsed, parsed.characters, parsed.locations);
  const decisions = buildDecisions(beats);
  markInvestigation(beats, decisions);
  return {
    ...plan,
    schemaVersion: 2,
    variables: plan.variables || DEFAULT_VARIABLES.map((v) => ({ ...v })),
    beats,
    decisions,
    endings: buildEndings(plan.endingCount, beats, decisions.length),
    endingFallbackCondition: undefined,
    updatedAt: Date.now(),
    revision: plan.revision + 1,
  };
}

export function updateEndingCount(plan: AdaptationPlan, endingCount: AdaptationPlan['endingCount']): AdaptationPlan {
  return {
    ...plan,
    endingCount,
    endings: buildEndings(endingCount, plan.beats, plan.decisions.length),
    endingFallbackCondition: undefined,
    updatedAt: Date.now(),
    revision: plan.revision + 1,
  };
}

export function countUnconfirmed(plan: AdaptationPlan): number {
  const bible = [...plan.characters, ...plan.locations, ...plan.props, ...plan.facts].filter((x) => !x.confirmed).length;
  const thinBeats = plan.beats.filter((b) => !b.title.trim() || !b.summary.trim() || b.confidence < 0.4).length;
  return bible + thinBeats;
}

/** 重新解析时保留用户已确认的圣经条目，避免 canon 被静默覆盖 */
export function mergeConfirmedPlan(previous: AdaptationPlan, next: AdaptationPlan): AdaptationPlan {
  const usedCharacters = new Set<string>();
  const takeCharacter = (predicate: (c: AdaptationCharacter) => boolean): AdaptationCharacter | undefined => {
    const found = previous.characters.find((c) => c.confirmed && !usedCharacters.has(c.id) && predicate(c));
    if (found) usedCharacters.add(found.id);
    return found;
  };
  const mergeCharacters = next.characters.map((item, index) => {
    const old =
      takeCharacter((c) => c.name === item.name) ||
      takeCharacter((c) => c.role === item.role) ||
      (index === 0 ? takeCharacter((c) => c.role === '主角') : undefined);
    if (!old) return item;
    return {
      ...item,
      persona: old.persona || item.persona,
      visualAnchor: old.visualAnchor || item.visualAnchor,
      voiceHint: old.voiceHint || item.voiceHint,
      want: old.want ?? item.want,
      fear: old.fear ?? item.fear,
      secret: old.secret ?? item.secret,
      arc: old.arc ?? item.arc,
      relationship: old.relationship ?? item.relationship,
      aliases: [...new Set([...(old.aliases || []), ...(item.aliases || []), old.name])].filter((name) => name !== item.name),
      confirmed: true,
    };
  });

  const usedLocations = new Set<string>();
  const mergeLocations = next.locations.map((item) => {
    const old = previous.locations.find((l) => l.confirmed && !usedLocations.has(l.id) && l.name === item.name)
      || previous.locations.find((l) => l.confirmed && !usedLocations.has(l.id));
    if (!old) return item;
    usedLocations.add(old.id);
    return { ...item, environmentPrompt: old.environmentPrompt || item.environmentPrompt, confirmed: true };
  });

  const usedProps = new Set<string>();
  const mergeProps = next.props.map((item) => {
    const old = previous.props.find((p) => p.confirmed && !usedProps.has(p.id) && p.name === item.name)
      || previous.props.find((p) => p.confirmed && !usedProps.has(p.id));
    if (!old) return item;
    usedProps.add(old.id);
    return { ...item, description: old.description || item.description, confirmed: true };
  });

  const usedFacts = new Set<string>();
  const mergeFacts = next.facts.map((item) => {
    const old = previous.facts.find((f) => f.confirmed && !usedFacts.has(f.id) && f.text === item.text)
      || previous.facts.find((f) => f.confirmed && !usedFacts.has(f.id));
    if (!old) return item;
    usedFacts.add(old.id);
    return { ...item, confirmed: true };
  });

  return {
    ...next,
    id: previous.id,
    createdAt: previous.createdAt,
    revision: previous.revision + 1,
    generatedProjectId: previous.generatedProjectId,
    characters: mergeCharacters,
    locations: mergeLocations,
    props: mergeProps,
    facts: mergeFacts,
  };
}

export { DEFAULT_ART_STYLE };
