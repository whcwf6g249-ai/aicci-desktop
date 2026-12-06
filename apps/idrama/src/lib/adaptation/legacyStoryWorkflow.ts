import type { AdaptationPlan } from '../../types/adaptation';
import type { LlmMessage } from '../llmClient';
import { hasBannedPhrase, ideaPlanFromTwoStages, type IdeaPlanInput } from './llmPlan';
import { extractJsonObject } from './llmEnhance';

type StoryRecord = Record<string, unknown>;

function record(value: unknown): StoryRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as StoryRecord : {};
}

function rows(value: unknown): StoryRecord[] {
  return Array.isArray(value) ? value.map(record) : [];
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function prompt(system: string, payload: unknown): LlmMessage[] {
  return [
    { role: 'system', content: `${system}\n使用简洁中文，仅输出一个合法 JSON 对象。不要写解释、Markdown 或占位符。` },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

export function storyMessages(stage: number, input: IdeaPlanInput, checkpoints: StoryRecord[]): LlmMessage[] {
  if (stage === 0) {
    return prompt(
      [
        '你是互动剧的编剧、选角和美术导演。只写故事设定。把用户给出的异常物件、角色欲望和时限做成故事矛盾，先埋一处可回收的伏笔。',
        '幕名数严格等于 actCount。写 2~4 个可辨别的角色、1~3 处地点、最多 4 件关键道具。外貌锚点、服装和说话习惯必须适合反复使用，镜头与光线需适合所选画幅。每个字段尽量只写一句。',
        '结构：{"creativeBrief":{"title":"","logline":"","theme":"","tone":"","genre":"","scriptStyle":"","plotEngine":"","twist":""},"visualStyle":{"artStyle":"","palette":"","lighting":"","camera":"","texture":"","references":[],"avoid":[]},"chapters":[""],"characters":[{"name":"","role":"","persona":"","visualAnchor":"","wardrobe":"","distinctiveFeature":"","voiceStyle":"","want":"","fear":"","secret":"","relationship":"","arc":""}],"locations":[{"name":"","environmentPrompt":"","visualMood":""}],"props":[{"name":"","description":""}],"facts":[{"text":"","type":"rule"}]}。事实类型可选 rule/reveal/conflict/relation。',
      ].join('\n'),
      { idea: input.idea, genre: input.genre, aspect: input.aspect, actCount: input.actCount, extraContext: input.extraContext },
    );
  }

  const bible = checkpoints[0];
  const beats = rows(checkpoints[1]?.beats);
  if (stage === 1) {
    return prompt(
      [
        '你是互动剧编剧。根据故事设定，只写主线分镜，互动选项和结局随后编写。按幕顺序写 5~8 拍，每一幕至少一拍，最后一拍为决战或余波。每拍有一个可见的行动和一个真实的代价或转折。',
        '角色、地点、道具引用设定里的原名。台词是角色说的原句，角色用词有区分。每拍 1~2 句。最多 1 拍搜证，搜证须写道具或证据。',
        '结构：{"beats":[{"act":1,"title":"","summary":"","goal":"","obstacle":"","action":"","turn":"","reveal":"","stakes":"","hook":"","emotion":"","sensoryDetail":"","location":"","characters":[""],"propNames":[],"mode":"scene","evidence":[],"lines":[{"speaker":"","text":""}]}]}。不要把 action、summary、turn 写成同一句。模式用 scene 或 investigation，每段控制在 40 字以内。',
      ].join('\n'),
      { idea: input.idea, extraContext: input.extraContext, actCount: input.actCount, bible },
    );
  }

  return prompt(
    [
      '你是互动剧分支编剧。沿主线插入恰好 2 次真两难，每次恰好两个选项，分别通往情节不同的支线。afterBeat 是主线编号（从 0 起），不得放在最后一拍。每个选项修改至少两个不同的 clue/trust/risk，动作和数值有因果。效果 expression 仅 +1/+2/-1/-2。',
      `写恰好 ${input.endingCount} 个身临其境且可触发的结局，标签从 true/good/normal/bad 取且不重复。正好一个 condition 留空兜底，其他条件只用 clue/trust/risk 的整数比较，可用 && 或 ||，不加括号。所有变量初始值为 0，按两次抉择的组合检查结局可达性。`,
      '结构：{"decisions":[{"afterBeat":0,"dilemma":"","question":"","options":[{"label":"","cost":"","tradeoff":"","archetype":"probe","effects":[{"variable":"clue","expression":"+1"},{"variable":"risk","expression":"+1"}],"branchTitle":"","branchSummary":""}]}],"endings":[{"tag":"","title":"","summary":"","payoff":"","emotionalPayoff":"","condition":""}]}。不得重复输出主线。每项写一个具体后果，控制在 40 字以内。',
    ].join('\n'),
    {
      creativeBrief: bible.creativeBrief,
      facts: bible.facts,
      beats: beats.map(({ act, title, summary, action, turn, stakes, propNames }, index) =>
        ({ index, act, title, summary, action, turn, stakes, propNames })),
    },
  );
}

export function parseStoryStage(stage: number, content: string, input: IdeaPlanInput, checkpoints: StoryRecord[]) {
  const data = record(extractJsonObject(content));
  if (stage === 0) {
    const characters = rows(data.characters);
    const locations = rows(data.locations);
    if (!hasText(record(data.creativeBrief).title) || characters.length < 2 || !characters.every((row) => hasText(row.name))
      || !locations.length || !locations.every((row) => hasText(row.name))) {
      throw new Error('故事设定缺少标题、角色或地点');
    }
  } else if (stage === 1) {
    const beats = rows(data.beats);
    const locations = new Set(rows(checkpoints[0].locations).map((item) => item.name));
    const acts = new Set(beats.map((beat) => beat.act));
    const hasAllActs = Array.from({ length: input.actCount }, (_, index) => index + 1).every((act) => acts.has(act));
    if (beats.length < 5 || beats.length > 8 || !hasAllActs || !beats.every((row) =>
      hasText(row.title) && hasText(row.summary) && hasText(row.action) && locations.has(row.location))) {
      throw new Error('主线分镜缺少幕次、行动或有效场景');
    }
    if (beats.some((row) => hasBannedPhrase([row.title, row.summary, row.goal, row.obstacle, row.action, row.turn, row.reveal].join(' ')))) {
      throw new Error('主线分镜中包含占位句');
    }
  } else {
    const decisions = rows(data.decisions);
    const endings = rows(data.endings);
    const beatCount = rows(checkpoints[1].beats).length;
    const validOptions = decisions.every((item) => {
      const afterBeat = Number(item.afterBeat);
      const options = rows(item.options);
      return Number.isInteger(afterBeat) && afterBeat >= 0 && afterBeat < beatCount - 1
        && options.length === 2 && options.every((row) => hasText(row.label) && hasText(row.branchTitle) && hasText(row.branchSummary));
    });
    if (decisions.length !== 2 || new Set(decisions.map((item) => Number(item.afterBeat))).size !== 2 || !validOptions
      || endings.length !== input.endingCount || !endings.every((row) => hasText(row.title) && hasText(row.summary))) {
      throw new Error('分支或结局数量不足，或抉择未关联到有效主线');
    }
  }
  return data;
}

export function assembleStory(input: IdeaPlanInput, checkpoints: StoryRecord[], model: string): AdaptationPlan {
  return ideaPlanFromTwoStages(checkpoints[0], {
    beats: checkpoints[1].beats,
    decisions: checkpoints[2].decisions,
    endings: checkpoints[2].endings,
  }, input, model);
}
