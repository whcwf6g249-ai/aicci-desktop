import type { EndingTag, VariableEffect } from '../../types';
import type { AdaptationPlan } from '../../types/adaptation';
import type { LlmMessage } from '../llmClient';
import { composeProject } from './composeProject';
import { lintStoryProject } from '../linter';
import { hasBannedPhrase, ideaPlanFromTwoStages, type IdeaPlanInput } from './llmPlan';
import { extractJsonObject } from './llmEnhance';
import * as legacy from './legacyStoryWorkflow';

type Data = Record<string, unknown>;
type Checkpoints = Data[];

const BRIEF_FIELDS = ['title', 'logline', 'theme', 'tone', 'genre', 'scriptStyle', 'plotEngine', 'twist'] as const;
const ART_FIELDS = ['artStyle', 'palette', 'lighting', 'camera', 'texture'] as const;
const CAST_FIELDS = ['role', 'persona', 'want', 'secret', 'relationship', 'arc'] as const;
const VISUAL_FIELDS = ['visualAnchor', 'wardrobe', 'distinctiveFeature', 'voiceStyle'] as const;
const BEAT_FIELDS = ['title', 'summary', 'goal', 'obstacle', 'action', 'turn', 'reveal', 'stakes', 'hook', 'emotion', 'sensoryDetail'] as const;
const OPTION_FIELDS = ['label', 'cost', 'tradeoff', 'archetype', 'branchTitle', 'branchSummary'] as const;

function record(value: unknown): Data {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function rows(value: unknown): Data[] {
  return list(value).map(record);
}

function text(value: unknown, max = 64): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').replace(/^["'「『]|["'」』]$/g, '').slice(0, max) : '';
}

function required(value: unknown, label: string, max?: number): string {
  const result = text(value, max);
  if (!result || hasBannedPhrase(result)) throw new Error(`${label}缺少可用内容`);
  return result;
}

function pick<T extends string>(data: Data, keys: readonly T[], max = 64) {
  return Object.fromEntries(keys.map((key) => [key, text(data[key], max)])) as Record<T, string>;
}

function prompt(task: string, instructions: string[], data: Data): LlmMessage[] {
  return [
    { role: 'system', content: `${instructions.join('\n')}\n仅输出一份紧凑 JSON。写具体动作与后果，避免占位句、Markdown 和解释。` },
    { role: 'user', content: JSON.stringify({ task, ...data }) },
  ];
}

function actSlots(actCount: number): string[][] {
  return Array.from({ length: actCount }, (_, index) =>
    Array.from({ length: actCount === 2 && index === 0 ? 3 : 2 }, (_, beat) => `A${index + 1}S${beat + 1}`));
}

function endingRoutes(count: number): { tag: EndingTag; scores: number[] }[] {
  if (count === 2) return [{ tag: 'true', scores: [-3] }, { tag: 'bad', scores: [-1, 1, 3] }];
  if (count === 3) return [{ tag: 'true', scores: [-3] }, { tag: 'good', scores: [-1, 1] }, { tag: 'bad', scores: [3] }];
  return [{ tag: 'true', scores: [-3] }, { tag: 'good', scores: [-1] }, { tag: 'normal', scores: [1] }, { tag: 'bad', scores: [3] }];
}

function beatContext(beat: Data | undefined) {
  return beat ? pick(beat, ['slot', 'title', 'summary', 'turn', 'reveal']) : undefined;
}

function storyBeats(checkpoints: Checkpoints, actCount: number): Data[] {
  return checkpoints.slice(2, 2 + actCount).flatMap((value) => rows(value.beats));
}

function assertNames(actual: string[], expected: string[], label: string) {
  if (actual.length !== expected.length || new Set(actual).size !== actual.length || !actual.every((name) => expected.includes(name))) {
    throw new Error(`${label}必须与全剧总纲中的名称一致`);
  }
}

function outlineMessages(input: IdeaPlanInput) {
  return prompt('outline', [
    '你是总编剧。只规划全剧骨架，先锁定角色、地点、伏笔、每幕场次和两处抉择位置。不要写台词、镜头提示词、具体选项或结局正文。',
    '根据 slotMap 的顺序逐一填写每幕场次。每个意图只写 1 句，说明该场发生的不可逆事件。每幕 entry/exit 写一处明确的承接变化。',
    '2~4 个角色、1~3 个地点、最多 4 件道具。reveal/twist 必须能回收。choiceSlots 必须是两个不同的已声明 slot，均不可为最后一场。investigationSlot 可留空，或指定一个既非抉择也非最后一场的场次。',
    '依照 endingTags 给各结局一个 15~35 字的不同收束方向。true 对应最低暴露，bad 对应最高暴露，其他对应中间暴露。各字段均写简短中文。',
    '结构：{"creativeBrief":{"title":"","logline":"","genre":"","theme":"","tone":"","scriptStyle":"","plotEngine":"","twist":""},"characters":[{"name":"","role":"","persona":"","want":"","secret":"","relationship":"","arc":""}],"locations":[{"name":"","note":""}],"props":[{"name":"","description":""}],"facts":[{"text":"","type":"rule"}],"acts":[{"title":"","entry":"","exit":"","scenes":[{"slot":"A1S1","intent":"","location":""}]}],"choiceSlots":["A1S2","A2S1"],"investigationSlot":"","endingDirections":[""]}',
  ], {
    idea: input.idea, genre: input.genre, aspect: input.aspect, reference: input.extraContext,
    slotMap: actSlots(input.actCount), endingTags: endingRoutes(input.endingCount).map(({ tag }) => tag),
  });
}

export function storyMessages(stage: number, input: IdeaPlanInput, checkpoints: Checkpoints, version = 2): LlmMessage[] {
  if (version === 1) return legacy.storyMessages(stage, input, checkpoints);
  if (stage === 0) return outlineMessages(input);
  const outline = checkpoints[0];
  const acts = rows(outline.acts);
  const cast = rows(outline.characters);
  const locations = rows(outline.locations);
  if (stage === 1) {
    return prompt('art', [
      '你是互动剧美术指导。只为总纲中的人物和地点锁定视觉与声音。所有 name 原样照抄，不改名，不新增角色或场景。',
      '每人外貌、服装、辨识物和用语各写一句。为画幅匹配媒介、色彩、光源、机位。为每处场景给一个可拍的物理空间，保持能用于各幕连续生成。',
      '结构：{"visualStyle":{"artStyle":"","palette":"","lighting":"","camera":"","texture":""},"characters":[{"name":"","visualAnchor":"","wardrobe":"","distinctiveFeature":"","voiceStyle":""}],"locations":[{"name":"","environmentPrompt":"","visualMood":""}]}',
    ], { aspect: input.aspect, brief: outline.creativeBrief, characters: cast, locations });
  }
  if (stage < 2 + acts.length) {
    const actIndex = stage - 2;
    const { title, entry, exit, scenes } = acts[actIndex];
    const previous = rows(checkpoints[stage - 1]?.beats).slice(-1)[0];
    const reference = checkpoints[1];
    return prompt(`act-${actIndex + 1}`, [
      '你只负责当前这一幕。按 scenes 的 slot 顺序写，每个 slot 恰好一场。严格遵照 entry 和 exit，以及上一幕真实落点。地点沿用该 slot 约定的名称。',
      '每场的摘要、物理动作和转折各写一句，每句不超过 45 字。给 1~2 句台词，speaker 只能用出场角色名或旁白。只在 investigationSlot 写具体可搜证据。',
      '若场次列在 choiceSlots，用具体两难悬念收住，只写主线。不可提前决定玩家选了什么，也不输出抉择或结局正文。',
      '结构：{"beats":[{"slot":"","title":"","summary":"","goal":"","obstacle":"","action":"","turn":"","reveal":"","stakes":"","emotion":"","sensoryDetail":"","characters":[""],"propNames":[],"evidence":[],"lines":[{"speaker":"","text":""}]}]}',
    ], {
      brief: pick(record(outline.creativeBrief), ['logline', 'plotEngine', 'twist', 'scriptStyle']),
      cast: cast.map(({ name, role, want, secret }, index) => ({ name, role, want, secret, voice: rows(reference.characters)[index].voiceStyle })),
      props: outline.props, facts: outline.facts,
      currentAct: { title, entry, exit, scenes },
      previousLastScene: beatContext(previous),
      nextActEntry: acts[actIndex + 1]?.entry,
      choiceSlots: outline.choiceSlots, investigationSlot: outline.investigationSlot,
    });
  }

  const index = stage - 2 - acts.length;
  const beats = storyBeats(checkpoints, acts.length);
  if (index < 2) {
    const position = beats.findIndex((beat) => beat.slot === list(outline.choiceSlots)[index]);
    return prompt(`choice-${index + 1}`, [
      '只写这一处抉择。输出恰好两个选项，按低暴露、高暴露的顺序。低暴露不是无代价，高暴露换来真收益。后果各写一小场，随后都能接入 nextScene。',
      '为每个选项给 clue 或 trust 的一项加减效果，expression 只能 +1/+2/-1/-2。risk 将由工坊根据选项顺序写入。',
      '结构：{"dilemma":"","question":"","options":[{"label":"","cost":"","tradeoff":"","archetype":"probe","effects":[{"variable":"clue","expression":"+1"}],"branchTitle":"","branchSummary":""}]}',
    ], {
      brief: pick(record(outline.creativeBrief), ['logline', 'plotEngine', 'twist']),
      currentScene: beatContext(beats[position]), nextScene: beatContext(beats[position + 1]),
      earlierChoice: index === 1 ? checkpoints[stage - 1] : undefined,
    });
  }

  const endingIndex = index - 2;
  const route = endingRoutes(input.endingCount)[endingIndex];
  const [first, second] = checkpoints.slice(2 + acts.length, 4 + acts.length);
  const paths = rows(first.options).flatMap((a, i) => rows(second.options).flatMap((b, j) => {
    const score = (i ? 1 : -1) + (j ? 2 : -2);
    return route.scores.includes(score) ? [[pick(a, ['label', 'branchSummary']), pick(b, ['label', 'branchSummary'])]] : [];
  }));
  return prompt(`ending-${endingIndex + 1}`, [
    '只写这个结局场。兑现最后一场建立的冲突与此结局的方向。出口有多条路径时，只使用这些路径共有的后果，让每条均能自然接入。',
    '写 1~2 句可拍画面或行动，并留一个清楚的情感落点。不输出判定条件或别的结局。',
    '结构：{"title":"","summary":"","payoff":"","emotionalPayoff":""}',
  ], {
    tag: route.tag, direction: list(outline.endingDirections)[endingIndex],
    finalScene: beatContext(beats[beats.length - 1]), actualPaths: paths,
    brief: pick(record(outline.creativeBrief), ['logline', 'theme', 'twist']),
  });
}

function readOutline(data: Data, input: IdeaPlanInput) {
  const rawActs = rows(data.acts);
  const slotMap = actSlots(input.actCount);
  const slots = slotMap.flat();
  const brief = pick(record(data.creativeBrief), BRIEF_FIELDS, 160);
  required(brief.title, '剧名');
  required(brief.logline, '故事梗概');
  const characters = rows(data.characters).map((row) => ({
    ...pick(row, CAST_FIELDS), name: required(row.name, '角色名', 16),
  }));
  if (characters.length < 2 || characters.length > 4 || new Set(characters.map((row) => row.name)).size !== characters.length) {
    throw new Error('总纲需要 2–4 个名字不同的角色');
  }
  const locations = rows(data.locations).map((row) => ({ name: required(row.name, '地点名', 30), note: text(row.note) }));
  const locationNames = new Set(locations.map(({ name }) => name));
  if (!locations.length || locations.length > 3 || locationNames.size !== locations.length) throw new Error('总纲需要 1–3 个名字不同的地点');
  const props = rows(data.props).slice(0, 4).map((row) => ({ name: required(row.name, '道具名', 24), description: text(row.description) }));
  const facts = rows(data.facts).slice(0, 4).map((row) => pick(row, ['text', 'type']));
  if (rawActs.length !== slotMap.length) throw new Error('总纲幕数与所选幕数不一致');
  const acts = rawActs.map((act, index) => {
    const scenes = rows(act.scenes);
    if (scenes.length !== slotMap[index].length || scenes.some((scene, si) => scene.slot !== slotMap[index][si])) {
      throw new Error(`第 ${index + 1} 幕缺少安排好的场次编号`);
    }
    return {
      ...pick(act, ['entry', 'exit']),
      title: required(act.title, '幕名', 40),
      scenes: scenes.map((scene) => {
        const location = text(scene.location, 30);
        if (!locationNames.has(location)) throw new Error(`场次 ${scene.slot} 使用了未声明的地点`);
        return { slot: scene.slot, intent: required(scene.intent, '场次意图'), location };
      }),
    };
  });
  const choiceSlots = list(data.choiceSlots).map((slot) => text(slot, 12));
  const actionable = slots.slice(0, -1);
  if (choiceSlots.length !== 2 || new Set(choiceSlots).size !== 2 || choiceSlots.some((slot) => !actionable.includes(slot))) {
    throw new Error('总纲需要两个不同的抉择位置，且均须早于最后一场');
  }
  choiceSlots.sort((a, b) => slots.indexOf(a) - slots.indexOf(b));
  const investigationSlot = text(data.investigationSlot, 12);
  if (investigationSlot && (!actionable.includes(investigationSlot) || choiceSlots.includes(investigationSlot))) {
    throw new Error('搜证与抉择需要位于不同场次，且搜证须早于最后一场');
  }
  const endingDirections = list(data.endingDirections).map((direction) => required(direction, '结局方向'));
  if (endingDirections.length !== input.endingCount) throw new Error('结局方向数量与所选结局数量不一致');
  return { creativeBrief: brief, characters, locations, props, facts, acts, choiceSlots, investigationSlot, endingDirections };
}

function readArt(data: Data, outline: Data) {
  const visualStyle = pick(record(data.visualStyle), ART_FIELDS, 120);
  required(visualStyle.artStyle, '总体画风');
  const cast = rows(data.characters).map((row) => ({ name: text(row.name, 16), ...pick(row, VISUAL_FIELDS, 100) }));
  const places = rows(data.locations).map((row) => ({ name: text(row.name, 30), ...pick(row, ['environmentPrompt', 'visualMood'], 120) }));
  const names = rows(outline.characters).map((row) => String(row.name));
  const placeNames = rows(outline.locations).map((row) => String(row.name));
  assertNames(cast.map((row) => row.name), names, '人物设定');
  assertNames(places.map((row) => row.name), placeNames, '场景设定');
  cast.forEach((row) => required(row.visualAnchor, `「${row.name}」外貌`));
  places.forEach((row) => required(row.environmentPrompt, `「${row.name}」环境`));
  return { visualStyle, characters: names.map((name) => cast.find((row) => row.name === name)!), locations: places };
}

function readAct(data: Data, outline: Data, actIndex: number) {
  const planned = rows(rows(outline.acts)[actIndex].scenes);
  const cast = new Set(rows(outline.characters).map((row) => row.name));
  const props = new Set(rows(outline.props).map((row) => row.name));
  const beats = rows(data.beats);
  if (beats.length !== planned.length || beats.some((beat, index) => beat.slot !== planned[index].slot)) {
    throw new Error('分镜场次编号或顺序与本幕任务不一致');
  }
  return { beats: beats.map((beat, index) => {
    const names = list(beat.characters).map((name) => text(name, 16));
    if (names.some((name) => !cast.has(name))) throw new Error('分镜出现了总纲中未声明的角色');
    const lines = rows(beat.lines).map((line) => {
      const speaker = text(line.speaker, 16);
      if (speaker !== '旁白' && !names.includes(speaker)) throw new Error('台词必须由本场出场角色或旁白说出');
      return { speaker, text: required(line.text, '台词', 75) };
    });
    if (lines.length < 1 || lines.length > 2) throw new Error('每个分镜需要 1–2 句台词');
    const propNames = list(beat.propNames).slice(0, 3).map((name) => text(name, 24));
    if (propNames.some((name) => !props.has(name))) throw new Error('分镜使用了总纲中未声明的道具');
    const evidence = list(beat.evidence).slice(0, 2).map((item) => text(item)).filter(Boolean);
    const investigation = beat.slot === outline.investigationSlot;
    if (investigation && !propNames.length && !evidence.length) throw new Error('搜证场缺少可检查的证据');
    const fields = pick(beat, BEAT_FIELDS);
    required(fields.title, '分镜标题');
    required(fields.summary, '分镜摘要');
    required(fields.action, '可拍动作');
    if (hasBannedPhrase(Object.values(fields).join(' '))) throw new Error('分镜包含占位句');
    return {
      ...fields, slot: planned[index].slot, act: actIndex + 1, location: planned[index].location, characters: names,
      propNames, evidence, mode: investigation ? 'investigation' : 'scene', lines,
    };
  }) };
}

function readChoice(data: Data, ordinal: number) {
  const options = rows(data.options);
  if (options.length !== 2) throw new Error('每处抉择需要两个选项');
  const normalized = options.map((option, index) => {
    const fields = pick(option, OPTION_FIELDS);
    required(fields.label, '选项');
    required(fields.cost, '选择代价');
    required(fields.branchTitle, '支线标题');
    required(fields.branchSummary, '支线正文');
    const effect = rows(option.effects).find((row) =>
      (row.variable === 'clue' || row.variable === 'trust') && typeof row.expression === 'string' && /^[+-][12]$/.test(row.expression));
    if (!effect) throw new Error('选项缺少线索或信任的有效加减效果');
    const risk: VariableEffect = { variable: 'risk', expression: `${index ? '+' : '-'}${ordinal + 1}` };
    return { ...fields, effects: [{ variable: effect.variable, expression: effect.expression }, risk] };
  });
  if (normalized[0].label === normalized[1].label || normalized[0].branchSummary === normalized[1].branchSummary) {
    throw new Error('两个选项需要不同的动作与支线后果');
  }
  return { question: required(data.question, '抉择问题'), dilemma: text(data.dilemma), options: normalized };
}

export function parseStoryStage(stage: number, content: string, input: IdeaPlanInput, checkpoints: Checkpoints, version = 2): Data {
  if (version === 1) return legacy.parseStoryStage(stage, content, input, checkpoints);
  const parsed = record(extractJsonObject(content));
  if (stage === 0) return readOutline(parsed, input);
  if (stage === 1) return readArt(parsed, checkpoints[0]);
  const index = stage - 2;
  if (index < input.actCount) return readAct(parsed, checkpoints[0], index);
  if (index < input.actCount + 2) return readChoice(parsed, index - input.actCount);
  const ending = pick(parsed, ['title', 'summary', 'payoff', 'emotionalPayoff'], 110);
  required(ending.title, '结局标题');
  required(ending.summary, '结局正文');
  if (checkpoints.slice(4 + input.actCount).some((previous) => previous.title === ending.title || previous.summary === ending.summary)) {
    throw new Error('本结局与已生成的结局重复');
  }
  return ending;
}

export function assembleStory(input: IdeaPlanInput, checkpoints: Checkpoints, model: string, version = 2): AdaptationPlan {
  if (version === 1) return legacy.assembleStory(input, checkpoints, model);
  const [outline, art] = checkpoints;
  const beats = storyBeats(checkpoints, input.actCount);
  const choices = checkpoints.slice(2 + input.actCount, 4 + input.actCount);
  const routes = endingRoutes(input.endingCount);
  const endings = checkpoints.slice(4 + input.actCount).map((ending, index) => ({
    ...ending, tag: routes[index].tag,
    condition: routes[index].tag !== 'bad' ? routes[index].scores.map((score) => `risk == ${score}`).join(' || ') : '',
  }));
  const plan = ideaPlanFromTwoStages({
    ...outline,
    visualStyle: art.visualStyle,
    characters: rows(outline.characters).map((person, index) => ({ ...person, ...rows(art.characters)[index] })),
    locations: art.locations,
    chapters: rows(outline.acts).map((act) => act.title),
  }, {
    beats, endings,
    decisions: choices.map((choice, index) => ({
      ...choice, afterBeat: beats.findIndex((beat) => beat.slot === list(outline.choiceSlots)[index]),
    })),
  }, input, model);
  const gates = endings.map((ending) => ending.condition).filter(Boolean);
  plan.endingFallbackCondition = `!(${gates.join(' || ')})`;
  const lint = lintStoryProject(composeProject(plan));
  if (lint.errorCount > 0 || lint.reachableEndings !== input.endingCount || lint.balance.totalPaths < 4) {
    throw new Error('合成后存在不可达结局或断开的互动路径');
  }
  return plan;
}
