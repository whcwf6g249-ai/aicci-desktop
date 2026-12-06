import type { AspectRatio, EndingTag, VariableEffect } from '../types';

export interface SourceLine {
  line: number;
  speaker: string;
  text: string;
  /** 映射到故事圣经后的角色 ID；旁白为空 */
  speakerId?: string;
}

export interface SourceScene {
  id: string;
  title: string;
  location: string;
  text: string;
  lineStart: number;
  lineEnd: number;
  lines: SourceLine[];
  characterNames: string[];
}

export interface SourceChapter {
  id: string;
  title: string;
  scenes: SourceScene[];
}

export interface AdaptationCharacter {
  id: string;
  name: string;
  /** 主角 / 对手 / 关系角色 / 配角 */
  role: string;
  persona: string;
  /** 跨镜恒定的外貌与常服锚点，禁止临时道具 */
  visualAnchor: string;
  voiceHint: string;
  /** 角色欲望：他在追什么 */
  want?: string;
  /** 角色恐惧：他怕失去什么 */
  fear?: string;
  /** 角色秘密/谎言：不能直说的信息 */
  secret?: string;
  /** 弧光：起点状态 → 终点状态 */
  arc?: string;
  /** 与其他角色的关系张力 */
  relationship?: string;
  aliases?: string[];
  sourceRefs: string[];
  confidence: number;
  confirmed: boolean;
}

export interface AdaptationLocation {
  id: string;
  name: string;
  environmentPrompt: string;
  sourceRefs: string[];
  confidence: number;
  confirmed: boolean;
}

export interface AdaptationProp {
  id: string;
  name: string;
  description: string;
  sourceRefs: string[];
  confidence: number;
  confirmed: boolean;
}

export interface AdaptationFact {
  id: string;
  text: string;
  sourceRef: string;
  /** reveal=揭示 / conflict=冲突 / relation=关系 / rule=世界规则 */
  type?: 'reveal' | 'conflict' | 'relation' | 'rule';
  line?: number;
  confidence: number;
  confirmed: boolean;
}

export interface AdaptationVariable {
  key: string;
  label: string;
  type: 'number' | 'boolean';
  initial: number | boolean;
  /** 这个变量在故事里代表什么，防止无意义阈值 */
  purpose: string;
}

export interface AdaptationBeat {
  id: string;
  act: number;
  order: number;
  title: string;
  summary: string;
  /** setup / inciting / rising / turn / climax / resolution */
  beatFunction?: string;
  /** 本拍目标：人物想完成的具体动作 */
  goal: string;
  /** 本拍障碍：谁/什么在阻止 */
  obstacle: string;
  /** 本拍动作：可拍的肢体动作 */
  action: string;
  /** 本拍冲突：与 obstacle 对应的一句原文 */
  conflict: string;
  turn: string;
  reveal: string;
  /** 本拍代价：失败会失去什么 */
  stakes: string;
  /** 钩子：本拍结束时的未解问题 */
  hook: string;
  /** 潜台词：嘴上说 X，实际在试探/掩饰/拖延 Y */
  subtext?: string;
  /** 感官细节：听觉/嗅觉/触觉/温度 + 具体来源 */
  sensoryDetail?: string;
  emotion: string;
  locationId?: string;
  characterIds: string[];
  sourceRef: string;
  durationSec: number;
  visual: string;
  /** 本拍出现的原文道具名 */
  propNames?: string[];
  /** 本拍可搜证的原文事实（用于 investigation 玩法） */
  evidence?: string[];
  /** scene=普通剧情 / investigation=搜证玩法 */
  mode?: 'scene' | 'investigation';
  /** 0~1，字段能从原文找到依据的比例 */
  confidence: number;
  lines: SourceLine[];
}

export interface AdaptationBranch {
  title: string;
  summary: string;
  /** 支线里的旁白/关系变化，不伪造角色事实 */
  line: string;
  sourceRef: string;
}

export interface AdaptationOption {
  id: string;
  label: string;
  cost: string;
  /** probe=追问 / empathy=共情 / trade=交易 / risk=冒险 */
  archetype: 'probe' | 'empathy' | 'trade' | 'risk';
  effects: VariableEffect[];
  /** 合流 Beat；分支选项也先经过支线再合流 */
  targetBeatId: string;
  branch?: AdaptationBranch;
}

export interface AdaptationDecision {
  id: string;
  afterBeatId: string;
  /** 真两难：两个都不能要的选项 */
  dilemma?: string;
  /** 触发抉择的原文冲突/揭示，便于审查因果 */
  trigger: string;
  question: string;
  options: AdaptationOption[];
  mergeBeatId: string;
  sourceRef: string;
}

export interface AdaptationEnding {
  id: string;
  tag: EndingTag;
  title: string;
  summary: string;
  /** 这个结局回收了哪条人物弧光/意象 */
  payoff?: string;
  /** 情绪落点：观众应带着什么离开 */
  emotionalPayoff?: string;
  sourceRef?: string;
  condition?: string;
}

export interface AdaptationPlan {
  id: string;
  title: string;
  genre: string;
  logline: string;
  theme: string;
  tone: string;
  aspect: AspectRatio;
  endingCount: 2 | 3 | 4;
  /** 完成的结局路由中，兜底结局与其他结局互斥时使用此条件。 */
  endingFallbackCondition?: string;
  /** 数据契约版本；旧草稿缺省按 1 处理 */
  schemaVersion?: number;
  /** 互动变量定义，结局条件只能引用这里声明的变量 */
  variables?: AdaptationVariable[];
  /** 由 Art Director 推导的美术风格串；缺省时回退通用默认 */
  artStylePrompt?: string;
  diagnostics?: {
    parseWarnings: string[];
    skipped: string[];
    notes: string[];
  };
  source: {
    fileName: string;
    text: string;
    charCount: number;
    parsedAt: number;
  };
  chapters: SourceChapter[];
  characters: AdaptationCharacter[];
  locations: AdaptationLocation[];
  props: AdaptationProp[];
  facts: AdaptationFact[];
  beats: AdaptationBeat[];
  decisions: AdaptationDecision[];
  endings: AdaptationEnding[];
  createdAt: number;
  updatedAt: number;
  revision: number;
  step: 1 | 2 | 3;
  generatedProjectId?: string;
}

export interface AdaptationIndexItem {
  id: string;
  title: string;
  updatedAt: number;
  step: number;
  generatedProjectId?: string;
}
