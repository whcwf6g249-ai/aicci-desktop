/** 互动剧导演工坊 —— 核心数据模型
 *  全剧共享一份 StoryProject，所有视图（拓扑 / 导演台 / 台本 / 实机剧场）毫秒级联动。
 */

export type AspectRatio = '16:9' | '9:16' | '1:1';
export type NodeType = 'video_scene' | 'investigation' | 'ai_dialogue' | 'ending';
export type EndingTag = 'true' | 'good' | 'normal' | 'bad';
export type VariableType = 'number' | 'boolean' | 'string';
export type ShotType = 'close_up' | 'medium' | 'wide' | 'pov';
export type CameraMotion = 'static' | 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right';
export type VideoMode = 'r2v_multishot' | 'i2v_keyframe';
export type ActingIntensity = 'restrained' | 'natural' | 'dramatic';
export type MotionStyle = 'steady' | 'motivated' | 'dynamic';
export type Quality = '480p' | '720p' | '1080p';
export type TakeKind = 'keyframe' | 'video' | 'tts';
export type JobType =
  | 'node_keyframe'
  | 'node_video'
  | 'node_tts'
  | 'character_image'
  | 'scene_image'
  | 'scene_bgm'
  | 'project_poster_vertical'
  | 'project_poster_card';
export type JobStatus =
  | 'queued'
  | 'submitting'
  | 'polling'
  | 'downloading'
  | 'completed'
  | 'failed'
  | 'cancelled';
export type ModelModality = 'video' | 'image' | 'chat' | 'audio';

export interface EmotionWeights {
  calm: number;
  happy: number;
  angry: number;
  sad: number;
  afraid: number;
  surprised: number;
  melancholic: number;
  disgusted: number;
}

export interface VariableDef {
  key: string;
  label: string;
  type: VariableType;
  initial: number | boolean | string;
}

export interface CharacterVoice {
  presetVoiceId?: string;
  referenceAudioUrl?: string;
  referenceAudioName?: string;
  emotionWeights: EmotionWeights;
  speed: number;
  randomEmotion: boolean;
}

export interface Character {
  id: string;
  name: string;
  persona: string;
  /** 跨场恒定的生理外貌与基础常服锚点（严禁临时道具） */
  visualAnchorPrompt: string;
  avatarUrl?: string;
  referenceImageUrls: string[];
  voice: CharacterVoice;
  takeImageUrls?: string[];
}

export interface SceneAsset {
  id: string;
  name: string;
  environmentPrompt: string;
  referenceImageUrl?: string;
  bgmPrompt?: string;
  bgmUrl?: string;
  bgmStyleTags?: string;
  bgmInstrumental?: boolean;
  takeImageUrls?: string[];
}

export interface DialogueLine {
  id: string;
  /** 'narrator' 表示旁白 */
  speakerId: string;
  text: string;
  emotionWeights: EmotionWeights;
  emotionPreset?: EmotionPresetId;
  /** 声学对齐后的毫秒时间码 */
  startMs?: number;
  endMs?: number;
  durationMs?: number;
  audioUrl?: string;
  audioTakeUrls?: string[];
  /** 单句情绪参考音频（与角色音色参考解耦） */
  emotionReferenceAudioUrl?: string;
  emotionReferenceAudioName?: string;
  ttsReady?: boolean;
}

export type EmotionPresetId = 'calm' | 'happy' | 'question' | 'sad' | 'tense' | 'wavering';

export interface VariableEffect {
  /** 被修改的变量键名 */
  variable: string;
  /** 支持 +5 / -3 / true / false / 'rebel' / vars.trust + 10 等 */
  expression: string;
}

export interface StoryChoice {
  id: string;
  label: string;
  targetNodeId: string;
  condition?: string;
  effects: VariableEffect[];
  isDefaultOnTimeout?: boolean;
}

export interface Hotspot {
  id: string;
  label: string;
  inspectText: string;
  /** 百分比坐标 0~100 */
  xPct: number;
  yPct: number;
  wPct?: number;
  hPct?: number;
  requiredToProceed: boolean;
  effects: VariableEffect[];
}

export interface AiOutcome {
  id: string;
  label: string;
  rubric: string;
  targetNodeId: string;
  effects: VariableEffect[];
}

export interface Take {
  id: string;
  kind: TakeKind;
  url: string;
  thumbnailUrl?: string;
  createdAt: number;
  model?: string;
  promptSnapshot?: string;
  durationMs?: number;
  lineId?: string;
  width?: number;
  height?: number;
  hasNativeAudio?: boolean;
}

export interface StoryNode {
  id: string;
  title: string;
  type: NodeType;
  chapterId: string;
  x: number;
  y: number;

  dialogue: DialogueLine[];
  sceneId?: string;
  characterIds: string[];

  shotType: ShotType;
  cameraMotion: CameraMotion;
  imagePrompt: string;
  videoPrompt: string;
  videoResolution?: string;
  /** 分层负向提示词（全局/角色/场景/本镜） */
  negativePrompt?: string;
  videoMode: VideoMode;
  actingIntensity: ActingIntensity;
  motionStyle: MotionStyle;
  quality: Quality;
  durationSec: number;
  includeGlobalStyle: boolean;
  includeSceneAnchor: boolean;
  generateAudio: boolean;
  passDialogueAudioToVideo: boolean;

  keyframeUrl?: string;
  lastFrameUrl?: string;
  videoUrl?: string;
  idleLoopVideoUrl?: string;
  videoHasNativeAudio?: boolean;
  keyframeTakeUrls?: string[];
  appliedVideoJobIds?: string[];

  suggestions?: string[];

  choices: StoryChoice[];
  timeoutSeconds: number;
  choiceLeadMs?: number;

  nextNodeIdAfterInvestigation?: string;
  hotspots: Hotspot[];
  /** 搜证完成后弹出的二阶段推理抉择 */
  investigationChoices: StoryChoice[];

  npcCharacterId?: string;
  openingLine?: string;
  goalDescription?: string;
  maxTurns: number;
  outcomes: AiOutcome[];
  fallbackTargetNodeId?: string;

  endingTag?: EndingTag;
  summary?: string;

  takes: Take[];
  producedModel?: string;
  videoProducedModel?: string;
}

export interface Chapter {
  id: string;
  title: string;
}

export interface ModelSlots {
  videoModel: string;
  imageModel: string;
  chatModel: string;
  ttsModel: string;
  musicModel: string;
}

export interface StoryProject {
  videoModelId?: string;
  id: string;
  title: string;
  synopsis: string;
  genre: string;
  aspect: AspectRatio;
  budgetCap: number;
  spent: number;

  artStylePrompt: string;
  posterVerticalUrl?: string;
  posterCardUrl?: string;

  characters: Character[];
  scenes: SceneAsset[];
  variables: VariableDef[];
  chapters: Chapter[];
  nodes: StoryNode[];
  entryNodeId: string;

  defaults: ModelSlots;

  revision: number;
  createdAt: number;
  updatedAt: number;
  /** 生成来源：AI 原创 / 本地模板兜底 */
  generationSource?: 'llm' | 'local';
  generationModel?: string;
}

export interface ProjectSummary {
  id: string;
  title: string;
  genre: string;
  synopsis: string;
  aspect: AspectRatio;
  nodeCount: number;
  endingCount: number;
  spent: number;
  budgetCap: number;
  coverUrl?: string;
  updatedAt: number;
}

/* ------------------------------------------------------------------ */
/* 渲染任务 / 模型                                                     */
/* ------------------------------------------------------------------ */

export interface ModelInfo {
  id: string;
  name: string;
  family: string;
  modality: ModelModality;
  channel: string;
  recommended?: boolean;
  successRate: number;
  latencyMs: number;
  tps?: number;
  priceLabel: string;
  priceUnit: '秒' | '次' | '千字' | '千token';
  price: number;
  /** 12 柱 24h 健康脉冲：healthy | degraded | unhealthy | unknown */
  health: Array<'healthy' | 'degraded' | 'unhealthy' | 'unknown'>;
  capabilities: string[];
  paramsCount: number;
  /** 是否为后端网关直连的真实可用模型（不走本地演示数据） */
  live?: boolean;
  supportsReferenceImages?: boolean;
  supportsNativeAudio?: boolean;
  maxDurationSec?: number;
  durations?: number[];
  qualities?: Quality[];
}

export interface JobQuote {
  modelId: string;
  amount: number;
  breakdown?: string;
}

export interface RenderJob {
  id: string;
  projectId: string;
  type: JobType;
  status: JobStatus;
  progress: number;
  modelId: string;
  modelName: string;
  targetId: string;
  targetLabel: string;
  nodeId?: string;
  lineId?: string;
  quoted: number;
  attempts: number;
  error?: string;
  retryable?: boolean;
  createdAt: number;
  updatedAt: number;
  batchId?: string;
  waitParentNodeId?: string;
  payload?: {
    prompt?: string;
    durationSec?: number;
    quality?: Quality;
    count?: number;
    videoMode?: VideoMode;
    lineText?: string;
    speakerId?: string;
    sceneId?: string;
    characterIds?: string[];
  };
}

/* ------------------------------------------------------------------ */
/* 运行时                                                              */
/* ------------------------------------------------------------------ */

export type RuntimeVariables = Record<string, number | boolean | string>;

export interface HistoryStep {
  nodeId: string;
  nodeTitle: string;
  action: string;
  variables: RuntimeVariables;
  at: number;
}

export interface EndingUnlock {
  nodeId: string;
  tag: EndingTag;
  title: string;
  summary?: string;
  at: number;
}

export interface RunSave {
  projectId: string;
  currentNodeId: string;
  variables: RuntimeVariables;
  visited: string[];
  inspected: Record<string, string[]>;
  history: HistoryStep[];
  endings: EndingUnlock[];
  updatedAt: number;
}

export interface LintIssue {
  code:
    | 'MISSING_ENTRY'
    | 'DEAD_END_NODE'
    | 'BROKEN_TARGET'
    | 'INVALID_EXPRESSION'
    | 'UNSATISFIABLE_CONDITION'
    | 'UNREACHABLE_NODE'
    | 'NO_UNCONDITIONAL_FALLBACK'
    | 'UNKNOWN_VARIABLE'
    | 'MISSING_ASSET_REF';
  level: 'error' | 'warning';
  nodeId?: string;
  message: string;
  detail?: string;
}

export interface SimNodeRange {
  nodeId: string;
  visits: number;
  reachable: boolean;
  numeric: Record<string, { min: number; max: number }>;
  booleans: Record<string, boolean[]>;
  strings: Record<string, string[]>;
}

export interface EndingStat {
  nodeId: string;
  title: string;
  tag: EndingTag;
  paths: number;
  percent: number;
  shortest: number;
  samplePath: string[];
}

export interface BalanceReport {
  totalPaths: number;
  minSteps: number;
  maxSteps: number;
  reachableEndings: number;
  totalEndings: number;
  deadlocks: Array<{
    nodeId: string;
    nodeTitle: string;
    choiceLabel: string;
    condition: string;
    range: string;
  }>;
  endingStats: EndingStat[];
  nodeRanges: SimNodeRange[];
}

export interface LintReport {
  issues: LintIssue[];
  errorCount: number;
  warningCount: number;
  reachableEndings: number;
  totalEndings: number;
  balance: BalanceReport;
}

export interface ModelQuoteInput {
  type: JobType;
  model: ModelInfo;
  durationSec?: number;
  count?: number;
  quality?: Quality;
}
