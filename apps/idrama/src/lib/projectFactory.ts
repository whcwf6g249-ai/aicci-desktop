import { DEFAULT_EMOTIONS } from '../constants';
import type {
  AspectRatio,
  Chapter,
  Character,
  DialogueLine,
  SceneAsset,
  StoryChoice,
  StoryNode,
  StoryProject,
  VariableDef,
  VariableEffect,
} from '../types';
import { uid } from './ids';
import { generateCharacterDataUrl, generateKeyframeDataUrl, generatePosterDataUrl, generateSceneDataUrl } from './media';

export const DEFAULT_MODELS = {
  videoModel: 'seedance-2.5-fast',
  imageModel: 'seedream-4',
  chatModel: 'ak-gpt-6.2-sol',
  ttsModel: 'indextts-2',
  musicModel: 'suno-v5',
};

export interface TemplateOption {
  id: string;
  name: string;
  aspect: AspectRatio;
  genre: string;
  description: string;
  nodeCount: number;
  endingCount: number;
  chapterCount: number;
  tags: string[];
}

export const TEMPLATE_OPTIONS: TemplateOption[] = [
  {
    id: 'train-704',
    name: '停摆的第七节车厢',
    aspect: '16:9',
    genre: '暴雪夜车悬疑智斗',
    description: '双主角调查员与 704 女医生；搜证拿黑匣子 + 刷够信任度解锁隐藏真结局。',
    nodeCount: 6,
    endingCount: 2,
    chapterCount: 2,
    tags: ['横屏悬疑', '搜证', '好感门槛'],
  },
  {
    id: 'mist-47',
    name: '迷雾档案：第47分钟',
    aspect: '16:9',
    genre: '悬疑推理 / 真人影游',
    description: '囊括全部 4 大节点类型，珍珠链收束 + 双热点搜证 + 3 回合 AI 实时审讯。',
    nodeCount: 8,
    endingCount: 3,
    chapterCount: 3,
    tags: ['全功能旗舰', 'AI 审讯', '珍珠链'],
  },
  {
    id: 'elevator-zero',
    name: '心跳回响：零点电梯',
    aspect: '9:16',
    genre: '都市奇幻 / 竖屏互动短剧',
    description: '单女主强冲突开局，10 秒倒计时抉择联动时空同步率，直通真结局与循环坏结局。',
    nodeCount: 4,
    endingCount: 2,
    chapterCount: 1,
    tags: ['竖屏短剧', '倒计时', '双结局'],
  },
  {
    id: 'blank',
    name: '空白互动剧工程',
    aspect: '9:16',
    genre: '悬疑推理 / 分支叙事',
    description: '预填主角林默、雨夜档案室与基础变量，三节点最小闭环骨架，自由增删。',
    nodeCount: 3,
    endingCount: 2,
    chapterCount: 1,
    tags: ['自由搭建', '最小闭环'],
  },
];

/* ------------------------------------------------------------------ */
/* 基础构造器                                                          */
/* ------------------------------------------------------------------ */

export function makeDialogue(speakerId: string, text: string): DialogueLine {
  return {
    id: uid('line'),
    speakerId,
    text,
    emotionPreset: 'calm',
    emotionWeights: { ...DEFAULT_EMOTIONS },
  };
}

export function makeChoice(
  label: string,
  targetNodeId: string,
  opts?: { condition?: string; effects?: VariableEffect[]; isDefault?: boolean },
): StoryChoice {
  return {
    id: uid('choice'),
    label,
    targetNodeId,
    condition: opts?.condition,
    effects: opts?.effects || [],
    isDefaultOnTimeout: opts?.isDefault,
  };
}

export function makeNode(partial: Partial<StoryNode> & { title: string; type: StoryNode['type'] }): StoryNode {
  return {
    id: partial.id || uid('node'),
    title: partial.title,
    type: partial.type,
    chapterId: partial.chapterId || '',
    x: partial.x ?? 0,
    y: partial.y ?? 0,
    dialogue: partial.dialogue || [],
    sceneId: partial.sceneId,
    characterIds: partial.characterIds || [],
    shotType: partial.shotType || 'medium',
    cameraMotion: partial.cameraMotion || 'static',
    imagePrompt: partial.imagePrompt || '',
    videoPrompt: partial.videoPrompt || '',
    negativePrompt: partial.negativePrompt || '',
    videoMode: partial.videoMode || 'r2v_multishot',
    actingIntensity: partial.actingIntensity || 'natural',
    motionStyle: partial.motionStyle || 'motivated',
    quality: partial.quality || '720p',
    durationSec: partial.durationSec || 10,
    includeGlobalStyle: partial.includeGlobalStyle ?? true,
    includeSceneAnchor: partial.includeSceneAnchor ?? true,
    generateAudio: partial.generateAudio ?? true,
    passDialogueAudioToVideo: partial.passDialogueAudioToVideo ?? false,
    keyframeUrl: partial.keyframeUrl,
    lastFrameUrl: partial.lastFrameUrl,
    videoUrl: partial.videoUrl,
    idleLoopVideoUrl: partial.idleLoopVideoUrl,
    videoHasNativeAudio: partial.videoHasNativeAudio,
    choices: partial.choices || [],
    timeoutSeconds: partial.timeoutSeconds ?? 15,
    choiceLeadMs: partial.choiceLeadMs,
    nextNodeIdAfterInvestigation: partial.nextNodeIdAfterInvestigation,
    hotspots: partial.hotspots || [],
    investigationChoices: partial.investigationChoices || [],
    npcCharacterId: partial.npcCharacterId,
    openingLine: partial.openingLine,
    goalDescription: partial.goalDescription,
    maxTurns: partial.maxTurns ?? 3,
    outcomes: partial.outcomes || [],
    fallbackTargetNodeId: partial.fallbackTargetNodeId,
    endingTag: partial.endingTag,
    summary: partial.summary,
    takes: partial.takes || [],
    producedModel: partial.producedModel,
    videoProducedModel: partial.videoProducedModel,
  } as StoryNode;
}

function makeCharacter(
  name: string,
  persona: string,
  anchor: string,
  presetVoiceId: string,
  seed: string,
): Character {
  const avatar = generateCharacterDataUrl(name, seed);
  return {
    id: uid('char'),
    name,
    persona,
    visualAnchorPrompt: anchor,
    avatarUrl: avatar,
    referenceImageUrls: [avatar],
    voice: {
      presetVoiceId,
      emotionWeights: { ...DEFAULT_EMOTIONS },
      speed: 1,
      randomEmotion: false,
    },
    takeImageUrls: [],
  };
}

function makeScene(name: string, env: string, bgm: string, aspect: AspectRatio, seed: string): SceneAsset {
  const ref = generateSceneDataUrl(name, seed, aspect);
  return {
    id: uid('scene'),
    name,
    environmentPrompt: env,
    referenceImageUrl: ref,
    bgmPrompt: bgm,
    bgmStyleTags: '',
    bgmInstrumental: true,
    takeImageUrls: [],
  };
}

function makeChapter(title: string): Chapter {
  return { id: uid('chapter'), title };
}

function baseProject(meta: {
  title: string;
  synopsis: string;
  genre: string;
  aspect: AspectRatio;
  artStyle: string;
  budgetCap?: number;
}): StoryProject {
  return {
    id: uid('proj'),
    title: meta.title,
    synopsis: meta.synopsis,
    genre: meta.genre,
    aspect: meta.aspect,
    budgetCap: meta.budgetCap ?? 0,
    spent: 0,
    artStylePrompt: meta.artStyle,
    characters: [],
    scenes: [],
    variables: [],
    chapters: [],
    nodes: [],
    entryNodeId: '',
    defaults: { ...DEFAULT_MODELS },
    revision: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

const CINEMATIC_STYLE =
  'Arri Alexa 35 实拍电影质感，35mm 变形宽银幕浅景深，青橙冷暖高反差悬疑布光，真实皮肤毛孔纹理，柔和胶片颗粒';

function attachGeneratedImages(project: StoryProject): void {
  for (const node of project.nodes) {
    if (!node.keyframeUrl) {
      const chars = node.characterIds
        .map((id) => project.characters.find((c) => c.id === id)?.name)
        .filter(Boolean) as string[];
      node.keyframeUrl = generateKeyframeDataUrl({
        seed: `${project.title}-${node.title}`,
        aspect: project.aspect,
        title: node.title,
        sceneName: project.scenes.find((s) => s.id === node.sceneId)?.name,
        characters: chars,
        shotType: node.shotType,
      });
    }
  }
  project.posterVerticalUrl = generatePosterDataUrl(project.title, project.genre, `${project.id}-v`, 'vertical');
  project.posterCardUrl = generatePosterDataUrl(project.title, project.genre, `${project.id}-c`, 'card');
}

/* ------------------------------------------------------------------ */
/* 模板 1：停摆的第七节车厢                                            */
/* ------------------------------------------------------------------ */

function buildTrain704(aspect: AspectRatio, budgetCap: number, titleOverride?: string): StoryProject {
  const project = baseProject({
    title: titleOverride || '停摆的第七节车厢',
    synopsis:
      '暴雪封锁的夜车上，列车长离奇失踪，制动系统被人为破坏。调查员陆沉与 704 号房女医生温以宁被迫联手，在停摆的第七节车厢里寻找那只不该存在的黑匣子。',
    genre: '暴雪夜车悬疑智斗',
    aspect,
    artStyle: CINEMATIC_STYLE,
    budgetCap,
  });
  const ch1 = makeChapter('第一幕：停摆的 23:47');
  const ch2 = makeChapter('第二幕：海渊之下');
  project.chapters = [ch1, ch2];
  const lu = makeCharacter(
    '陆沉',
    '寡言冷峻的铁路调查员，习惯用克制的问题逼出真相，对细节有近乎偏执的敏锐。',
    '32 岁东亚男性，冷白皮，骨相锋利单眼皮，微湿黑碎发，深灰立领羊毛风衣内搭黑色高领衫',
    'male_calm_lead',
    '陆沉',
  );
  const wen = makeCharacter(
    '温以宁',
    '704 号房的女医生，外表冷静克制，说话轻而锋利，似乎早就知道列车会停。',
    '29 岁东亚女性，冷调杏眼，齐肩黑发别在耳后，米白高领针织衫外披深色长风衣',
    'female_cool_lead',
    '温以宁',
  );
  project.characters = [lu, wen];
  const carriage = makeScene(
    '第七节车厢',
    '暴雪夜的旧式列车车厢，暖黄壁灯与窗外冷蓝雪光交织，金属扶手反光，座椅皮革磨损，空间狭窄压抑',
    '低频弦乐脉冲与金属摩擦音，暴雪呼啸，紧张克制',
    aspect,
    '第七节车厢',
  );
  const clinic = makeScene(
    '704 号房',
    '列车尽头临时改造的医务室，白炽灯管轻微频闪，药柜玻璃反光，窄床上摊着未收起的急救箱',
    '心跳监测仪底噪与冷峻钢琴单音',
    aspect,
    '704 号房',
  );
  const archive = makeScene(
    '列车档案室',
    '狭窄的列车档案室，铁皮柜纵深排列，百叶窗斜射冷青色雪光，桌面一盏暖黄鹅颈台灯',
    '低音大提琴持续音与雨雪环境底噪',
    aspect,
    '列车档案室',
  );
  project.scenes = [carriage, clinic, archive];
  project.variables = [
    { key: 'trust_wen', label: '温以宁信任度', type: 'number', initial: 0 },
    { key: 'clue', label: '核心线索数', type: 'number', initial: 0 },
    { key: 'has_blackbox', label: '持有原始黑匣子', type: 'boolean', initial: false },
  ];

  const eTrue = makeNode({
    title: '结局：海渊破晓',
    type: 'ending',
    endingTag: 'true',
    summary: '你把母带交给温以宁，也把自己交还给了真相。暴雪停息时，海面第一次亮起。',
    dialogue: [makeDialogue('narrator', '暴雪在清晨停下。母带里最后一段录音，是列车长留给温以宁的道歉。')],
    chapterId: ch2.id,
    x: 1080,
    y: -120,
    sceneId: archive.id,
    characterIds: [lu.id, wen.id],
  });
  const eBad = makeNode({
    title: '结局：永夜停摆',
    type: 'ending',
    endingTag: 'bad',
    summary: '你带着未解封的母带走进风雪。23:47 的钟声，从此再没有响起。',
    dialogue: [makeDialogue('narrator', '你独自走进风雪。身后的列车灯一盏一盏熄灭。')],
    chapterId: ch2.id,
    x: 1080,
    y: 180,
    sceneId: carriage.id,
    characterIds: [lu.id],
  });

  const n1 = makeNode({
    title: '第一场：停摆的 23:47',
    type: 'video_scene',
    chapterId: ch1.id,
    x: 0,
    y: 40,
    sceneId: carriage.id,
    characterIds: [lu.id, wen.id],
    shotType: 'medium',
    durationSec: 15,
    timeoutSeconds: 15,
    imagePrompt: '陆沉推开第七节车厢门，温以宁站在过道尽头，两人隔着一排空座椅对视，顶灯忽明忽暗',
    videoPrompt:
      '00.00 陆沉推门进入车厢，冷风灌入；00.04 温以宁回头，手仍按在急救箱上；00.09 两人越肩正反打，列车骤然一震，灯灭又亮',
    dialogue: [
      makeDialogue(lu.id, '列车长呢？'),
      makeDialogue(wen.id, '二十三分钟前，他从这节车厢走出去，再没回来。'),
      makeDialogue(lu.id, '制动系统是人为破坏的。你手上那个箱子，装的是什么？'),
      makeDialogue(wen.id, '你最好先看看，再决定要不要问。'),
    ],
  });
  const n2 = makeNode({
    title: '第二场：急救箱暗格',
    type: 'investigation',
    chapterId: ch1.id,
    x: 380,
    y: -160,
    sceneId: clinic.id,
    characterIds: [lu.id, wen.id],
    durationSec: 12,
    imagePrompt: '急救箱摊开在窄床上，暗格半开，黑匣子母带露出一角，旁边是带血的手术剪与一页手术记录',
    hotspots: [
      {
        id: uid('hs'),
        label: '原始黑匣子母带',
        inspectText:
          '母带外壳刻着列车编号与 23:47。录音指示灯仍有微弱余温——有人在二十分钟前播放过它。',
        xPct: 58,
        yPct: 52,
        requiredToProceed: true,
        effects: [{ variable: 'has_blackbox', expression: 'true' }, { variable: 'clue', expression: '+1' }],
      },
      {
        id: uid('hs'),
        label: '带血的手术剪',
        inspectText: '剪刀内侧的血迹已经干涸，但握柄上缠着一段医用胶布，与温以宁袖口的胶布同款。',
        xPct: 32,
        yPct: 66,
        requiredToProceed: false,
        effects: [{ variable: 'trust_wen', expression: '+5' }, { variable: 'clue', expression: '+1' }],
      },
      {
        id: uid('hs'),
        label: '手术记录残页',
        inspectText: '记录上的患者姓名被撕去，只剩一行：23:47，第七节车厢，非自愿。签署人姓氏是「温」。',
        xPct: 74,
        yPct: 30,
        requiredToProceed: true,
        effects: [{ variable: 'trust_wen', expression: '+5' }, { variable: 'clue', expression: '+1' }],
      },
    ],
    nextNodeIdAfterInvestigation: '',
  });
  const n3 = makeNode({
    title: '第三场：704 号房对峙',
    type: 'video_scene',
    chapterId: ch1.id,
    x: 380,
    y: 230,
    sceneId: clinic.id,
    characterIds: [lu.id, wen.id],
    shotType: 'close_up',
    durationSec: 12,
    timeoutSeconds: 15,
    imagePrompt: '温以宁背对药柜，陆沉逼近半步，两人距离压迫，冷白顶灯在瞳孔里留下两点高光',
    videoPrompt: '00.00 温以宁把急救箱往身后推；00.04 陆沉逼近，视线落在她袖口；00.08 她抬眼反问，呼吸一顿',
    dialogue: [
      makeDialogue(wen.id, '你在怀疑我。'),
      makeDialogue(lu.id, '我在怀疑这趟车上所有人，包括我自己。'),
    ],
  });
  const n4 = makeNode({
    title: '第四场：暴雪中的抉择',
    type: 'video_scene',
    chapterId: ch2.id,
    x: 740,
    y: 40,
    sceneId: carriage.id,
    characterIds: [lu.id, wen.id],
    shotType: 'medium',
    durationSec: 15,
    timeoutSeconds: 15,
    imagePrompt: '车厢门被风雪撞开，陆沉一手握着黑匣子母带，温以宁站在他身后，风雪将两人的影子拉长',
    videoPrompt:
      '00.00 车门被风撞开；00.04 陆沉举起母带，镜头推近手指；00.09 温以宁伸手按住他的手腕，风雪声骤起',
    dialogue: [
      makeDialogue(wen.id, '你把它交出去，就再也没人知道这趟车发生过什么。'),
      makeDialogue(lu.id, '那要看，我还信不信你。'),
    ],
  });
  n1.choices = [
    makeChoice('先检查急救箱暗格，物证不会说谎', n2.id, { isDefault: true }),
    makeChoice('直接质问 704 号房的女医生', n3.id, {
      effects: [{ variable: 'trust_wen', expression: '-5' }],
    }),
  ];
  n2.nextNodeIdAfterInvestigation = n4.id;
  n3.choices = [
    makeChoice('替她挡下乘警的盘问', n4.id, { effects: [{ variable: 'trust_wen', expression: '+15' }] }),
    makeChoice('把怀疑直接说出口', n4.id, {
      effects: [{ variable: 'trust_wen', expression: '-10' }],
      isDefault: true,
    }),
  ];
  n4.choices = [
    makeChoice('亮出原始黑匣子母带，与温以宁当面对质', eTrue.id, {
      condition: 'vars.has_blackbox == true && vars.trust_wen >= 5',
    }),
    makeChoice('独自带走母带，消失在暴雪里', eBad.id, { isDefault: true }),
  ];
  project.nodes = [n1, n2, n3, n4, eTrue, eBad];
  project.entryNodeId = n1.id;
  // 第二幕收束：珍珠链两路汇入第四场
  attachGeneratedImages(project);
  return project;
}

/* ------------------------------------------------------------------ */
/* 模板 2：迷雾档案：第 47 分钟                                        */
/* ------------------------------------------------------------------ */

function buildMist47(aspect: AspectRatio, budgetCap: number, titleOverride?: string): StoryProject {
  const project = baseProject({
    title: titleOverride || '迷雾档案：第47分钟',
    synopsis:
      '钟表修复师林夏报警称，她的店里每天都会在 00:47 多出一只停摆的怀表。当调查官沈默赶到时，怀表上的时间与三年前一桩悬案完全重合。',
    genre: '悬疑推理 / 真人影游',
    aspect,
    artStyle: CINEMATIC_STYLE,
    budgetCap,
  });
  const ch1 = makeChapter('第一幕：停摆的怀表');
  const ch2 = makeChapter('第二幕：钟表铺搜证');
  const ch3 = makeChapter('第三幕：第 47 分钟');
  project.chapters = [ch1, ch2, ch3];
  const shen = makeCharacter(
    '沈默',
    '调查官，语速慢，问题少而准，擅长在对方停顿的半秒里捕捉破绽。',
    '35 岁东亚男性，偏冷肤色，深眼窝，短寸黑发，深藏青高领毛衣外搭黑色长风衣',
    'male_calm_lead',
    '沈默',
  );
  const lin = makeCharacter(
    '林夏',
    '钟表修复师，手指有薄茧，答话总是先笑一下，再给出滴水不漏的答案。',
    '27 岁东亚女性，浅杏眼，黑色长卷发松挽，酒红针织开衫内搭黑色高领',
    'female_cool_lead',
    '林夏',
  );
  project.characters = [shen, lin];
  const shop = makeScene(
    '林夏钟表铺',
    '老城钟表铺，木质工作台摆满拆解的机芯与放大镜，墙上挂着数十只不同步的挂钟，午后斜光穿过灰尘',
    '稀疏钢琴单音与无数钟表滴答声，克制悬疑',
    aspect,
    '钟表铺',
  );
  const archive = makeScene(
    '旧档案室',
    '1998 年旧式刑警档案室，铁皮卷宗柜纵深排列，百叶窗斜射冷青色霓虹，桌面一盏暖黄鹅颈台灯',
    '低音大提琴持续音与冷峻合成器脉冲',
    aspect,
    '旧档案室',
  );
  project.scenes = [shop, archive];
  project.variables = [
    { key: 'trust_linxia', label: '林夏信任值', type: 'number', initial: 0 },
    { key: 'clue_pocket_watch', label: '停摆怀表物证', type: 'boolean', initial: false },
    { key: 'clue_cipher_note', label: '密码便签物证', type: 'boolean', initial: false },
    { key: 'suspicion_alert', label: '林夏警觉度', type: 'number', initial: 0 },
    { key: 'convinced', label: '林夏选择合作', type: 'boolean', initial: false },
  ];

  const eTrue = makeNode({
    title: '结局：第 47 分钟的真相',
    type: 'ending',
    endingTag: 'true',
    summary: '三年前的悬案被重新翻开。林夏交出了父亲留下的最后一页维修记录，第 47 分钟终于有了名字。',
    dialogue: [makeDialogue('narrator', '挂钟同时敲响。第 47 分钟，第一次有人听懂了它。')],
    chapterId: ch3.id,
    x: 1460,
    y: -160,
    sceneId: archive.id,
    characterIds: [shen.id, lin.id],
  });
  const eNormal = makeNode({
    title: '结局：封存的档案',
    type: 'ending',
    endingTag: 'normal',
    summary: '你把能交的证据交了上去。档案被封存，钟表铺照常开门，只有你知道少了什么。',
    dialogue: [makeDialogue('narrator', '档案袋被封口。钟表铺的灯，第二天照常亮起。')],
    chapterId: ch3.id,
    x: 1460,
    y: 60,
    sceneId: shop.id,
    characterIds: [shen.id],
  });
  const eBad = makeNode({
    title: '结局：碎裂的机芯',
    type: 'ending',
    endingTag: 'bad',
    summary: '审讯破裂，林夏摔碎了那只怀表。线索随齿轮一起散落，再没人能拼回第 47 分钟。',
    dialogue: [makeDialogue('narrator', '怀表砸在地上，齿轮滚进阴影里。她再没有抬头。')],
    chapterId: ch3.id,
    x: 1460,
    y: 280,
    sceneId: shop.id,
    characterIds: [lin.id],
  });

  const n1 = makeNode({
    title: '第一场：第 47 分钟的停摆',
    type: 'video_scene',
    chapterId: ch1.id,
    x: 0,
    y: 40,
    sceneId: shop.id,
    characterIds: [shen.id, lin.id],
    shotType: 'medium',
    durationSec: 15,
    timeoutSeconds: 15,
    imagePrompt: '沈默站在钟表铺门口，林夏在工作台后抬头，满墙挂钟指向不同时间，只有一只停在 00:47',
    videoPrompt:
      '00.00 沈默推门，门铃响；00.04 林夏抬头笑了一下，手却把怀表扣进掌心；00.09 镜头横摇扫过满墙挂钟，最终停在 00:47',
    dialogue: [
      makeDialogue(lin.id, '沈警官，你比约定的时间早了七分钟。'),
      makeDialogue(shen.id, '因为你的表，每天都早四十七分钟。'),
      makeDialogue(lin.id, '那你要先看表，还是先看我？'),
    ],
  });
  const n2 = makeNode({
    title: '第二场：钟表工作台搜证',
    type: 'investigation',
    chapterId: ch2.id,
    x: 380,
    y: -170,
    sceneId: shop.id,
    characterIds: [shen.id, lin.id],
    durationSec: 12,
    imagePrompt: '钟表工作台特写，拆解到一半的怀表、压着密码便签的放大镜、边缘有咖啡渍的维修登记簿',
    hotspots: [
      {
        id: uid('hs'),
        label: '停摆的怀表',
        inspectText:
          '怀表后盖内侧刻着一串警号，属于三年前失踪的证物管理员。表针停在 00:47，机芯却被人为换过。',
        xPct: 46,
        yPct: 48,
        requiredToProceed: true,
        effects: [{ variable: 'clue_pocket_watch', expression: 'true' }],
      },
      {
        id: uid('hs'),
        label: '密码便签',
        inspectText: '便签写着四组数字，被放大镜压住。按怀表停摆时间排列，恰好是旧档案室储物柜的密码。',
        xPct: 68,
        yPct: 64,
        requiredToProceed: true,
        effects: [
          { variable: 'clue_cipher_note', expression: 'true' },
          { variable: 'trust_linxia', expression: '+5' },
        ],
      },
      {
        id: uid('hs'),
        label: '咖啡渍登记簿',
        inspectText: '登记簿最后一页被撕走，咖啡渍边缘留有半枚指纹。林夏说，那天她父亲来过。',
        xPct: 28,
        yPct: 70,
        requiredToProceed: false,
        effects: [{ variable: 'trust_linxia', expression: '+10' }],
      },
    ],
    nextNodeIdAfterInvestigation: '',
  });
  const n3 = makeNode({
    title: '第三场：林夏的口供',
    type: 'video_scene',
    chapterId: ch2.id,
    x: 380,
    y: 240,
    sceneId: shop.id,
    characterIds: [shen.id, lin.id],
    shotType: 'close_up',
    durationSec: 12,
    timeoutSeconds: 15,
    imagePrompt: '林夏坐在工作台后，沈默把警徽放在台面上，两人之间隔着一只拆开的怀表',
    videoPrompt: '00.00 警徽落在木台上；00.04 林夏的笑收住；00.08 沈默俯身，压低声音问出关键一句',
    dialogue: [
      makeDialogue(shen.id, '三年前，你父亲最后修的那只表，是谁送来的？'),
      makeDialogue(lin.id, '如果我说了，你能保证他没事吗？'),
    ],
  });
  const n4 = makeNode({
    title: '第五场：珍珠链·档案室汇合',
    type: 'video_scene',
    chapterId: ch3.id,
    x: 1060,
    y: 40,
    sceneId: archive.id,
    characterIds: [shen.id, lin.id],
    shotType: 'medium',
    durationSec: 15,
    timeoutSeconds: 15,
    imagePrompt: '沈默与林夏在档案室长桌前汇合，桌上摊开怀表、便签与三年前的卷宗，冷青光线从百叶窗切进来',
    videoPrompt:
      '00.00 档案室门被推开；00.04 两双手同时把证据放上桌；00.09 镜头拉远，两人的影子在卷宗上重叠',
    dialogue: [
      makeDialogue(lin.id, '你找到的不是凶手，是替凶手保管时间的人。'),
      makeDialogue(shen.id, '那就把时间还回去。'),
    ],
  });
  const n5 = makeNode({
    title: '第四场：AI 审讯林夏',
    type: 'ai_dialogue',
    chapterId: ch2.id,
    x: 720,
    y: 300,
    sceneId: shop.id,
    characterIds: [lin.id],
    npcCharacterId: lin.id,
    openingLine: '沈警官，你只有三句话的时间。问完，我就要关门了。',
    goalDescription: '在 3 轮内让林夏主动交出父亲留下的维修记录，或说服她以证人身份合作。',
    maxTurns: 3,
    imagePrompt: '审讯室冷白顶灯下，林夏坐在桌对面，双手交叠，眼神平静而防备',
    dialogue: [makeDialogue(lin.id, '你只有三句话的时间。')],
    outcomes: [
      {
        id: uid('out'),
        label: '亮出怀表物证攻破防线',
        rubric: '玩家明确提到怀表、表盖警号、物证或证据，指出林夏隐瞒',
        targetNodeId: n4.id,
        effects: [
          { variable: 'convinced', expression: 'true' },
          { variable: 'trust_linxia', expression: '+15' },
        ],
      },
      {
        id: uid('out'),
        label: '以证人保护条件换取合作',
        rubric: '玩家提出保护、合作、交换条件，或承诺不追究林夏',
        targetNodeId: n4.id,
        effects: [{ variable: 'trust_linxia', expression: '+10' }],
      },
      {
        id: uid('out'),
        label: '言语威胁激怒对方',
        rubric: '玩家使用威胁、逮捕、坐牢、后果自负等压迫性表述',
        targetNodeId: eBad.id,
        effects: [{ variable: 'suspicion_alert', expression: '+20' }],
      },
    ],
    fallbackTargetNodeId: eBad.id,
  });
  n1.choices = [
    makeChoice('先观察工作台，物证比口供可靠', n2.id, { isDefault: true }),
    makeChoice('直接亮出警徽，审问林夏', n3.id, {
      effects: [{ variable: 'suspicion_alert', expression: '+10' }],
    }),
  ];
  n2.nextNodeIdAfterInvestigation = n4.id;
  n3.choices = [
    makeChoice('放缓语气，听她把话说完', n5.id, {
      effects: [{ variable: 'trust_linxia', expression: '+10' }],
    }),
    makeChoice('拍桌施压，逼她立刻交代', n5.id, {
      effects: [
        { variable: 'trust_linxia', expression: '-10' },
        { variable: 'suspicion_alert', expression: '+10' },
      ],
      isDefault: true,
    }),
  ];
  n4.choices = [
    makeChoice('把拼图完整摊在桌上，请她指认', eTrue.id, {
      condition:
        'vars.clue_pocket_watch == true && vars.clue_cipher_note == true && vars.trust_linxia >= 15',
    }),
    makeChoice('只交出部分证据，保留底牌', eNormal.id, { isDefault: true }),
  ];

  project.nodes = [n1, n2, n3, n5, n4, eTrue, eNormal, eBad];
  project.entryNodeId = n1.id;
  attachGeneratedImages(project);
  return project;
}

/* ------------------------------------------------------------------ */
/* 模板 3：心跳回响：零点电梯                                          */
/* ------------------------------------------------------------------ */

function buildElevator(aspect: AspectRatio, budgetCap: number, titleOverride?: string): StoryProject {
  const project = baseProject({
    title: titleOverride || '心跳回响：零点电梯',
    synopsis:
      '加班到零点的苏晚走进电梯，楼层显示屏却停在并不存在的 -13 层。门开时，她看见另一个自己站在镜面尽头。',
    genre: '都市奇幻 / 竖屏互动短剧',
    aspect,
    artStyle:
      '都市夜景电影质感，冷蓝与霓虹品红对撞，浅景深，真实皮肤质感，轻微胶片颗粒，竖屏近景强冲突构图',
    budgetCap,
  });
  const ch = makeChapter('第一幕：零点整');
  project.chapters = [ch];
  const su = makeCharacter(
    '苏晚',
    '加班到麻木的都市白领，疲惫之下仍保留着倔强，面对异常时第一反应是确认自己是否清醒。',
    '26 岁东亚女性，清瘦，眼下有淡淡青影，黑色长发半扎，米色风衣内搭白衬衫',
    'female_cool_lead',
    '苏晚',
  );
  project.characters = [su];
  const elevator = makeScene(
    '零点电梯',
    '深夜写字楼电梯轿厢，冷白顶灯轻微频闪，镜面不锈钢壁映出多重倒影，楼层显示屏停在不存在的 -13 层',
    '合成器低频 drone 与心跳脉冲，冷调都市悬疑',
    aspect,
    '零点电梯',
  );
  const corridor = makeScene(
    '镜像回廊',
    '电梯门外的无尽回廊，两侧镜面无限反射，地面湿润反光，尽头悬着一块停在 00:01 的电子钟',
    '空旷混响与反向钢琴，梦境般不安',
    aspect,
    '镜像回廊',
  );
  project.scenes = [elevator, corridor];
  project.variables = [{ key: 'sync_rate', label: '时空同步率', type: 'number', initial: 50 }];

  const eTrue = makeNode({
    title: '结局：破局·重返零点零一分',
    type: 'ending',
    endingTag: 'true',
    summary: '你看清了镜中自己的选择。电梯重新启动，时间回到零点零一分，这一次门开在正确的楼层。',
    dialogue: [makeDialogue('narrator', '电子钟跳到 00:01。电梯门开，走廊尽头有人在等你。')],
    chapterId: ch.id,
    x: 760,
    y: -120,
    sceneId: corridor.id,
    characterIds: [su.id],
  });
  const eBad = makeNode({
    title: '结局：第14次重置',
    type: 'ending',
    endingTag: 'bad',
    summary: '你退后了一步。电梯门合上，楼层数字重新归零。第 14 次，你依然没能走出去。',
    dialogue: [makeDialogue('narrator', '门合上。显示屏数字归零。你听见自己叹了口气。')],
    chapterId: ch.id,
    x: 760,
    y: 160,
    sceneId: elevator.id,
    characterIds: [su.id],
  });
  const n1 = makeNode({
    title: '第一场：不存在的 -13 层',
    type: 'video_scene',
    chapterId: ch.id,
    x: 0,
    y: 20,
    sceneId: elevator.id,
    characterIds: [su.id],
    shotType: 'medium',
    durationSec: 10,
    timeoutSeconds: 10,
    imagePrompt: '苏晚站在电梯中央，镜面壁映出三个不同角度的她，楼层显示屏红字停在 -13',
    videoPrompt:
      '00.00 电梯轻微下坠；00.03 苏晚抬头看显示屏，眉头收紧；00.07 门缝打开一条黑线，冷风灌入',
    dialogue: [
      makeDialogue('narrator', '凌晨零点，写字楼的电梯停在了并不存在的 -13 层。'),
      makeDialogue(su.id, '……我记得，这栋楼没有负十三层。'),
    ],
  });
  const n2 = makeNode({
    title: '第二场：镜像回廊',
    type: 'video_scene',
    chapterId: ch.id,
    x: 380,
    y: 20,
    sceneId: corridor.id,
    characterIds: [su.id],
    shotType: 'pov',
    durationSec: 10,
    timeoutSeconds: 10,
    imagePrompt: '苏晚站在镜面回廊中央，无数个倒影向纵深延伸，尽头电子钟停在 00:01',
    videoPrompt: '00.00 主观视角迈出电梯；00.04 两侧镜面同时转头；00.08 镜头推向镜中的另一个自己',
    dialogue: [
      makeDialogue(su.id, '如果我碰它，会发生什么？'),
      makeDialogue('narrator', '镜中的她也张了张嘴，却没有声音。'),
    ],
  });
  n1.choices = [
    makeChoice('冲进电梯，按下关门键', n2.id, {
      effects: [{ variable: 'sync_rate', expression: '+15' }],
      isDefault: true,
    }),
    makeChoice('退后一步，等下一班', eBad.id, {
      effects: [{ variable: 'sync_rate', expression: '-20' }],
    }),
  ];
  n2.choices = [
    makeChoice('伸手触碰镜中的倒影', eTrue.id, {
      condition: 'vars.sync_rate >= 60',
      effects: [{ variable: 'sync_rate', expression: '+10' }],
    }),
    makeChoice('转身寻找楼梯', eBad.id, { isDefault: true }),
  ];

  project.nodes = [n1, n2, eTrue, eBad];
  project.entryNodeId = n1.id;
  attachGeneratedImages(project);
  return project;
}

/* ------------------------------------------------------------------ */
/* 空白工程                                                            */
/* ------------------------------------------------------------------ */

function buildBlank(aspect: AspectRatio, budgetCap: number, titleOverride?: string): StoryProject {
  const project = baseProject({
    title: titleOverride || '新互动剧企划',
    synopsis: '一个雨夜，一份不该存在的档案，把一个普通人推进了两条截然不同的命运岔路。',
    genre: '悬疑推理 / 分支叙事',
    aspect,
    artStyle: CINEMATIC_STYLE,
    budgetCap,
  });
  const ch = makeChapter('第一幕：雨夜来客');
  project.chapters = [ch];
  const lin = makeCharacter(
    '林默',
    '谨慎、克制，习惯先观察再开口，对旧物有近乎本能的熟悉。',
    '29 岁东亚男性，清瘦，冷白皮，黑发略长，深灰风衣内搭黑色圆领衫',
    'male_warm_clear',
    '林默',
  );
  project.characters = [lin];
  const room = makeScene(
    '雨夜档案室',
    '老城区档案馆地下库房，铁皮卷宗柜纵深排列，百叶窗斜射冷青色雨夜霓虹，桌面一盏暖黄鹅颈台灯',
    '雨声环境底噪与低音钢琴，悬疑克制',
    aspect,
    '雨夜档案室',
  );
  project.scenes = [room];
  project.variables = [
    { key: 'trust', label: '信任值', type: 'number', initial: 0 },
    { key: 'clue', label: '关键线索', type: 'number', initial: 0 },
  ];
  const eA = makeNode({
    title: '结局 A：雨巷迷踪',
    type: 'ending',
    endingTag: 'normal',
    summary: '你带着档案走进雨巷，身后的脚步声始终没有停下。',
    dialogue: [makeDialogue('narrator', '雨没有停。你也没有回头。')],
    chapterId: ch.id,
    x: 740,
    y: -100,
    sceneId: room.id,
    characterIds: [lin.id],
  });
  const eB = makeNode({
    title: '结局 B：磁带暗语',
    type: 'ending',
    endingTag: 'true',
    summary: '你按下播放键，磁带里传来自己的声音，念出了明天才会发生的新闻。',
    dialogue: [makeDialogue('narrator', '磁带转动。你听见了自己的声音。')],
    chapterId: ch.id,
    x: 740,
    y: 140,
    sceneId: room.id,
    characterIds: [lin.id],
  });
  const n1 = makeNode({
    title: '第一场：不速之客',
    type: 'video_scene',
    chapterId: ch.id,
    x: 0,
    y: 20,
    sceneId: room.id,
    characterIds: [lin.id],
    shotType: 'medium',
    durationSec: 12,
    timeoutSeconds: 15,
    imagePrompt: '林默在台灯下拆开一只没有寄件人的牛皮纸档案袋，窗外雨声密集',
    videoPrompt: '00.00 手指挑开档案袋封口；00.04 抽出旧磁带与一张黑白照片；00.08 台灯闪了一下',
    dialogue: [
      makeDialogue('narrator', '零点四十七分，档案室的门被风吹开。'),
      makeDialogue(lin.id, '这个档案袋……今天早上还没有。'),
    ],
  });
  n1.choices = [
    makeChoice('先看那张黑白照片', eA.id, { effects: [{ variable: 'clue', expression: '+1' }], isDefault: true }),
    makeChoice('把磁带塞进旧录音机', eB.id, {
      effects: [{ variable: 'trust', expression: '+5' }],
    }),
  ];

  project.nodes = [n1, eA, eB];
  project.entryNodeId = n1.id;
  attachGeneratedImages(project);
  return project;
}

/* ------------------------------------------------------------------ */
/* 对外入口                                                            */
/* ------------------------------------------------------------------ */

export function createProject(options: {
  templateId: string;
  aspect?: AspectRatio;
  budgetCap?: number;
  title?: string;
}): StoryProject {
  const aspect = options.aspect || TEMPLATE_OPTIONS.find((t) => t.id === options.templateId)?.aspect || '9:16';
  const budget = Number(options.budgetCap) || 0;
  let project: StoryProject;
  switch (options.templateId) {
    case 'train-704':
      project = buildTrain704(aspect, budget, options.title);
      break;
    case 'mist-47':
      project = buildMist47(aspect, budget, options.title);
      break;
    case 'elevator-zero':
      project = buildElevator(aspect, budget, options.title);
      break;
    default:
      project = buildBlank(aspect, budget, options.title);
      break;
  }
  return project;
}
