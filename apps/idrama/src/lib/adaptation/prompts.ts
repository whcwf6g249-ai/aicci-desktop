import type { Character, SceneAsset, StoryNode, StoryProject } from '../../types';
import type { AdaptationBeat } from '../../types/adaptation';
import { SHOT_TYPE_META } from '../../constants';

const GLOBAL_NEGATIVE = [
  '文字', '水印', 'logo', '畸形手', '多指', '多余肢体', '塑料皮肤', '过度磨皮',
  'AI感', 'HDR', '卡通', '插画', '低清', '模糊', '重复人脸', '换脸', '五官漂移',
];
const CHARACTER_NEGATIVE = ['发型变化', '服装变色', '年龄变化', '临时道具', '夸张表情'];
const SCENE_NEGATIVE = ['人群', '人影', '剪影', '错误招牌文字'];
const VIDEO_NEGATIVE = ['慢动作', '升格', '延时', '定格', '镜头抖动', '字幕'];

function unique(items: string[]): string[] {
  return [...new Set(items.filter(Boolean))];
}

export function buildNegativePrompt(mode: 'image' | 'video'): string {
  return unique([
    ...GLOBAL_NEGATIVE,
    ...CHARACTER_NEGATIVE,
    ...SCENE_NEGATIVE,
    ...(mode === 'video' ? VIDEO_NEGATIVE : []),
  ]).join(',');
}

export function buildCharacterAnchor(character: Character): string {
  const base = character.visualAnchorPrompt.trim() || '年龄段、骨相、眉眼、发型与常服待确认';
  return `${base}。身份锁定：骨相、眉眼、发型、常服跨镜不变；仅允许光位与机位变化；禁止临时道具与持物`;
}

export function buildSceneAnchor(scene: SceneAsset): string {
  const base = scene.environmentPrompt.trim() || '空间细节、时间天气与主光方向待确认';
  return `${base}。无人空镜，只保留环境与静置物；材质、光位与纵深跨镜一致`;
}

const EMOTION_EXTERNAL: Record<string, string> = {
  紧张: '眉心收紧、下颌绷紧、肩线抬高、呼吸变浅',
  不安: '视线回避、手指收紧、重心后移',
  压抑: '眼神下垂、嘴唇抿紧、肩背微塌',
  克制: '面部克制、下颌微收、目光稳定',
};

function aspectText(project: StoryProject): string {
  return project.aspect === '9:16' ? '9:16 竖屏' : project.aspect === '1:1' ? '1:1 方形' : '16:9 横屏';
}

function safeArea(project: StoryProject): string {
  return project.aspect === '9:16'
    ? '头顶留白 8%，底部 18% 为字幕安全区'
    : '左右各留 5% 安全区，底部 12% 为字幕安全区';
}

function stripQuotes(text: string): string {
  return text.replace(/[「」“”"']/g, '').trim();
}

export function buildImagePrompt(
  project: StoryProject,
  node: StoryNode,
  beat: AdaptationBeat,
  scene: SceneAsset | undefined,
  characters: Character[],
  propNames: string[],
): string {
  const shot = SHOT_TYPE_META[node.shotType];
  const parts: string[] = [`【首帧】${aspectText(project)}，${shot.label}，${shot.optics}`];

  if (characters.length === 1) {
    const c = characters[0];
    const gaze = propNames[0] ? `画面中的${propNames[0]}` : '画面内的对手';
    parts.push(
      `${c.name}（${buildCharacterAnchor(c)}）位于画面${node.shotType === 'pov' ? '视线前方' : '右侧三分线'}，身体朝向左前方，视线落向${gaze}，手部动作${stripQuotes(beat.action) || '自然垂在身侧'}`,
    );
  } else if (characters.length >= 2) {
    const [a, b] = characters;
    parts.push(
      `${a.name}（${buildCharacterAnchor(a)}）常居画面左侧，身体朝右；${b.name}（${buildCharacterAnchor(b)}）常居画面右侧，身体朝左；两人视线交汇，肩线保持自然高低差`,
    );
    if (characters[2]) parts.push(`${characters[2].name}位于后景虚焦位置，不参与本次正反打`);
  } else {
    parts.push('画面无人物，只保留环境与静置物');
  }

  if (scene) parts.push(`空间为${scene.name}：${buildSceneAnchor(scene)}`);
  if (propNames.length) parts.push(`关键道具：${unique(propNames).slice(0, 3).join('、')}，位置与持握状态服从本拍动作，不进入角色外貌锚点`);

  parts.push(`本拍可见动作：${stripQuotes(beat.action) || '人物完成一个明确动作'}`);
  parts.push(`情绪外化：${EMOTION_EXTERNAL[beat.emotion] || EMOTION_EXTERNAL.克制}`);
  parts.push(`主光方向与场景锚点一致，冷暖对比清晰，人物五官与服装材质可辨，${safeArea(project)}`);
  parts.push('画面中无文字、无水印');
  return parts.join('。');
}

export function buildVideoPrompt(
  project: StoryProject,
  node: StoryNode,
  beat: AdaptationBeat,
  scene: SceneAsset | undefined,
  characters: Character[],
): string {
  const total = Math.max(5, node.durationSec || 10);
  const lines = node.dialogue.filter((line) => line.text.trim());
  const shotCount = Math.max(2, Math.min(8, Math.max(lines.length + 1, Math.ceil(total / 4))));
  const segLen = total / shotCount;
  const segments: string[] = [];

  for (let i = 0; i < shotCount; i++) {
    const start = i * segLen;
    const end = Math.min(total, start + segLen);
    const line = i === 0 ? undefined : lines[i - 1];
    const speaker = line ? characters.find((c) => c.id === line.speakerId) : undefined;
    const shotType = i === 0 ? '中景建立' : i % 3 === 1 ? '近景' : i % 3 === 2 ? '越肩反应' : '特写';
    const action = i === 0
      ? `起幅，${stripQuotes(beat.action) || '人物保持当前姿态'}，镜头稳住`
      : line
        ? speaker
          ? `${speaker.name}开口，口型对齐「${line.text.slice(0, 30)}」`
          : `旁白画外，不出现在画面中，不参与口型：「${line.text.slice(0, 30)}」`
        : '人物给出明确反应，重心自然转移';
    segments.push(`${start.toFixed(1)}-${end.toFixed(1)}s：${shotType}，${action}`);
  }

  const axis = characters.length >= 2
    ? `轴线：${characters[0].name}常居画面左，${characters[1].name}常居画面右，切镜不越轴`
    : '轴线：单人物镜头保持视线方向稳定，切镜不越轴';
  const intro = `共${total.toFixed(1)}s，24fps，1.0 倍真人物理常速，${node.videoMode === 'r2v_multishot' ? '多镜实拍锁脸 R2V' : '首帧接力 I2V'}；起幅@首帧${scene ? `；场景：${scene.name}` : ''}`;
  return `${intro}。${segments.join('；')}。${axis}；禁慢动作、升格、延时、定格；负向词见 negativePrompt`;
}
