import type {
  ActingIntensity,
  CameraMotion,
  EmotionPresetId,
  EmotionWeights,
  NodeType,
  Quality,
  SceneAsset,
  ShotType,
  VideoMode,
} from './types';

export const NODE_TYPE_META: Record<
  NodeType,
  { label: string; short: string; color: string; inspector: string; stage: string; script: string; icon: string }
> = {
  video_scene: {
    label: '剧情',
    short: '剧情',
    color: '#38bdf8',
    inspector: '视听剧情场次',
    stage: '剧情抉择场',
    script: '剧情抉择',
    icon: 'branch',
  },
  investigation: {
    label: '搜证',
    short: '搜证',
    color: '#fbbf24',
    inspector: '现场搜证场次',
    stage: '搜证勘查场',
    script: '搜证勘查',
    icon: 'search',
  },
  ai_dialogue: {
    label: 'AI 交锋',
    short: 'AI',
    color: '#c084fc',
    inspector: 'AI 实时交锋',
    stage: 'AI 交锋场',
    script: 'AI 交锋',
    icon: 'spark',
  },
  ending: {
    label: '结局',
    short: '结局',
    color: '#34d399',
    inspector: '结局结算场次',
    stage: '结局结算场',
    script: '结局结算',
    icon: 'flag',
  },
};

export const ENDING_TAG_META = {
  true: { label: 'TRUE ENDING · 隐藏真结局', short: 'TRUE · 隐藏真结局', color: '#f0c674' },
  good: { label: 'GOOD ENDING · 圆满结局', short: 'GOOD · 圆满结局', color: '#34d399' },
  normal: { label: 'NORMAL ENDING · 普通结局', short: 'NORMAL · 普通结局', color: '#38bdf8' },
  bad: { label: 'BAD ENDING · 失败结局', short: 'BAD · 失败结局', color: '#fb7185' },
} as const;

export const SHOT_TYPE_META: Record<ShotType, { label: string; full: string; optics: string }> = {
  close_up: { label: '特写景别', full: '面部特写 (Close-up)', optics: '85mm 近摄特写，浅景深柔化背景，刻画眼神逼视与面部肌肉牵动' },
  medium: { label: '中近景', full: '半身中景 (Medium)', optics: '50mm 越肩正反打中近景，清晰呈现上半身肢体调度与对手反应' },
  wide: { label: '全景构图', full: '空间全景 (Wide)', optics: '24mm 广角全景，完整呈现空间纵深与人物走位调度' },
  pov: { label: '主观视角', full: '主观视角 (POV)', optics: '35mm 第一人称主观视角，贴合角色视线扫视与伸手交互' },
};

export const CAMERA_MOTION_META: Record<CameraMotion, string> = {
  static: '固定 (Static)',
  zoom_in: '推近 (Zoom In)',
  zoom_out: '拉远 (Zoom Out)',
  pan_left: '左摇 (Pan Left)',
  pan_right: '右摇 (Pan Right)',
};

export const VIDEO_MODE_META: Record<VideoMode, { label: string; full: string }> = {
  r2v_multishot: { label: '多镜实拍', full: '多镜实拍锁脸 (R2V)' },
  i2v_keyframe: { label: '首帧过渡', full: '首尾双帧过渡 (I2V)' },
};

export const ACTING_META: Record<ActingIntensity, { label: string; desc: string }> = {
  restrained: { label: '内敛克制', desc: '冷峻悬疑实拍：动作干脆，情绪克制，呼吸气口清晰' },
  natural: { label: '自然电影感', desc: '院线真人快节奏实拍：1.0 倍步速，口型与神态自然同步' },
  dramatic: { label: '短剧高张力', desc: '冲突饱满凌厉：猛然抬头、拍桌亮底牌、冷笑反问' },
};

export const MOTION_STYLE_META = {
  steady: { label: '稳定硬切', desc: '2~3 秒一镜干脆硬切，固定机位与果断推近交替' },
  motivated: { label: '动机推进', desc: '快节奏多镜头蒙太奇，运镜紧随人物走位与情绪升级' },
  dynamic: { label: '手持高动感', desc: '手持跟拍呼吸感结合短镜快切，冲突处快速推近特写' },
} as const;

export const QUALITY_META: Record<Quality, { label: string; size: string; factor: number }> = {
  '480p': { label: '480P', size: '854×480', factor: 0.5 },
  '720p': { label: '720P', size: '1280×720', factor: 1 },
  '1080p': { label: '1080P', size: '1920×1080', factor: 1.8 },
};

export const EMOTION_PRESETS: Record<
  EmotionPresetId,
  { label: string; weights: Partial<EmotionWeights> }
> = {
  calm: { label: '冷静', weights: { calm: 0.85, melancholic: 0.1 } },
  happy: { label: '喜悦', weights: { happy: 0.8, calm: 0.2 } },
  question: { label: '质问', weights: { angry: 0.55, calm: 0.25, surprised: 0.2 } },
  sad: { label: '悲伤', weights: { sad: 0.7, melancholic: 0.25 } },
  tense: { label: '紧绷', weights: { afraid: 0.55, angry: 0.25, calm: 0.2 } },
  wavering: { label: '动摇', weights: { afraid: 0.35, melancholic: 0.35, calm: 0.2, sad: 0.1 } },
};

export const EMOTION_DIMENSIONS: Array<{ key: keyof EmotionWeights; label: string; en: string }> = [
  { key: 'calm', label: '平静', en: 'Calm' },
  { key: 'happy', label: '喜悦', en: 'Happy' },
  { key: 'angry', label: '愤怒', en: 'Angry' },
  { key: 'sad', label: '悲伤', en: 'Sad' },
  { key: 'afraid', label: '恐惧', en: 'Afraid' },
  { key: 'surprised', label: '惊讶', en: 'Surprised' },
  { key: 'melancholic', label: '忧郁', en: 'Melancholic' },
  { key: 'disgusted', label: '厌恶', en: 'Disgusted' },
];

export const DEFAULT_EMOTIONS: EmotionWeights = {
  calm: 0.7,
  happy: 0,
  angry: 0,
  sad: 0,
  afraid: 0,
  surprised: 0,
  melancholic: 0,
  disgusted: 0,
};

export const PRESET_VOICES: Array<{
  id: string;
  name: string;
  tags: string;
  gender: 'male' | 'female' | 'neutral';
  pitch: number;
  rate: number;
}> = [
  { id: 'male_calm_lead', name: '深沉内敛男主', tags: '低沉 · 悬疑克制', gender: 'male', pitch: 0.86, rate: 0.94 },
  { id: 'female_cool_lead', name: '清冷知性女主', tags: '冷静 · 审视张力', gender: 'female', pitch: 1.06, rate: 1.0 },
  { id: 'male_warm_clear', name: '清朗青年男声', tags: '干净 · 清晰自然', gender: 'male', pitch: 1.02, rate: 1.04 },
  { id: 'female_soft_warm', name: '温婉细腻女声', tags: '柔和 · 情感共鸣', gender: 'female', pitch: 1.12, rate: 0.98 },
  { id: 'narrator_cinematic', name: '沉稳电影旁白', tags: '纪实 · 空间感叙述', gender: 'neutral', pitch: 0.92, rate: 0.9 },
  { id: 'dramatic_expressive', name: '高张力戏剧声线', tags: '鲜活 · 情绪起伏', gender: 'neutral', pitch: 1.05, rate: 1.06 },
];

export const SHOT_PRESETS: Array<{ label: string; text: string }> = [
  { label: '缓推眼神特写', text: '镜头缓推至眼神特写，浅景深压缩，呼吸可闻' },
  { label: '手持临场呼吸', text: '手持跟拍临场呼吸感，轻微晃动，贴近人物肩线' },
  { label: '希区柯克变焦', text: '希区柯克变焦，背景纵深骤缩，人物面部保持恒定' },
  { label: '横摇视线追踪', text: '镜头横摇追踪人物视线落点，揭示空间关系' },
  { label: '拉远揭示全局', text: '利落拉远揭示全局空间，人物在环境中逐渐变小' },
];

export const TRANSITION_PRESETS = ['硬切', '叠化', '黑场', '闪白'];

export const DEFAULT_ASPECT: Record<'16:9' | '9:16' | '1:1', { w: number; h: number; label: string }> = {
  '16:9': { w: 1920, h: 1080, label: '16:9 横屏影游' },
  '9:16': { w: 1080, h: 1920, label: '9:16 竖屏短剧' },
  '1:1': { w: 1080, h: 1080, label: '1:1 方形互动漫剧' },
};

export const STARTER_SCENES: Omit<SceneAsset, 'id'>[] = [
  {
    name: '雨夜档案室',
    environmentPrompt:
      '1998 年旧式刑警档案室，铁皮卷宗柜纵深排列，百叶窗斜射冷青色雨夜霓虹，桌面一盏暖黄鹅颈台灯形成冷暖强反差',
    bgmPrompt: '低音大提琴持续音与冷峻钢琴单音，雨声环境底噪，悬疑压抑',
  },
  {
    name: '停摆车厢',
    environmentPrompt:
      '暴雪夜的旧式列车车厢，暖黄壁灯与窗外冷蓝雪光交织，金属扶手反光，座椅皮革磨损，空间狭窄压抑',
    bgmPrompt: '低频弦乐脉冲与金属摩擦音，暴雪呼啸，紧张克制',
  },
  {
    name: '零点电梯',
    environmentPrompt:
      '深夜写字楼电梯轿厢，冷白顶灯轻微频闪，镜面不锈钢壁映出多重倒影，楼层显示屏停在不存在的 -13 层',
    bgmPrompt: '合成器低频 drone 与心跳脉冲，冷调都市悬疑',
  },
  {
    name: '天台',
    environmentPrompt:
      '城市高层天台，凌晨蓝调时刻，湿冷混凝土与霓虹反光，远处楼宇灯火虚化成散景，风声穿堂',
    bgmPrompt: '氛围合成器铺底与稀疏钢琴，孤独而辽阔',
  },
];

export const GENRE_PRESETS = [
  '悬疑智斗 / 强冲突互动剧',
  '豪门继承 / 竖屏反杀',
  '赛博朋克黑色推理',
  '民国谍战 / 双面潜伏',
  '都市情感修罗场',
  '规则怪谈 / 密室逃生',
];

export const EXAMPLE_IDEAS = [
  '午夜末班高铁驶入无信号隧道，列车长神秘失踪，你必须在三位各怀鬼胎的乘客中找出破坏制动系统的真凶。',
  '赛博都市记忆当铺：女客户要求典当昨晚零点的全部记忆，而你在读取芯片时看到了自己的脸。',
  '豪门继承人之夜竖屏短剧：订婚宴前十分钟收到匿名录音，你手握底牌在众目睽睽下反制设局。',
];

export const ASPECT_OPTIONS = [
  { value: '9:16', label: '9:16 竖屏短剧（番茄 / 红果 / 抖音）' },
  { value: '16:9', label: '16:9 横屏影院级互动剧' },
  { value: '1:1', label: '1:1 方形互动漫剧卡片' },
] as const;

export const FANQIE_RES = { width: 1080, height: 1920 };
