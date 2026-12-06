import { SHOT_TYPE_META, ACTING_META, MOTION_STYLE_META, CAMERA_MOTION_META, VIDEO_MODE_META } from '../constants';
import type { Character, SceneAsset, StoryNode, StoryProject } from '../types';

const TRANSIENT_PATTERNS: RegExp[] = [
  /(?:手中|手里)?(?:手持|手握|手拿|撑着|打着|举着|端着|捏着|提着|抱着)[^，。；,;]*/g,
  /(?:黑|红|透明)?(?:雨伞|手电筒|酒杯|枪支|底片|怀表|录音笔|匕首|钥匙)(?:[^，。；,;]*)/g,
];

/** 防穿帮：从角色外貌锚点中剥离单场临时道具 */
export function stripTransientPropsFromAppearance(text: string): string {
  let out = text || '';
  for (const pattern of TRANSIENT_PATTERNS) out = out.replace(pattern, '');
  return out
    .replace(/[，,]{2,}/g, '，')
    .replace(/^[，,。；;]+|[，,。；;]+$/g, '')
    .trim();
}

/** 画风词中的硬编码画幅必须剥离，避免构图指令打架 */
export function stripHardcodedAspectWords(text: string): string {
  return (text || '')
    .replace(/16\s*[:：]\s*9/gi, '')
    .replace(/9\s*[:：]\s*16/gi, '')
    .replace(/1\s*[:：]\s*1/gi, '')
    .replace(/横屏|竖屏|宽银幕/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[，,。；;]+|[，,。；;]+$/g, '')
    .trim();
}

const SLOW_MOTION_RULES: Array<[RegExp, string]> = [
  [/缓慢前推|缓缓推近|慢推/g, '果断推近'],
  [/缓慢后拉|缓缓拉远|慢拉/g, '利落拉远'],
  [/缓慢转身|缓缓转身|缓慢回头|缓缓回头/g, '干脆转身'],
  [/缓慢抬眼|缓缓抬头/g, '果断抬眼'],
  [/维持原位不动|维持原位|保持原位不动/g, '伴随自然重心转移'],
  [/不跳切/g, '切镜严守180度戏剧轴线'],
  [/缓慢/g, '果断'],
  [/缓缓/g, '利落'],
];

/** 慢动作毒词清洗：强制 1.0 倍真人物理常速 */
export function sanitizeSlowMotionWords(text: string): string {
  let out = text || '';
  for (const [pattern, replacement] of SLOW_MOTION_RULES) out = out.replace(pattern, replacement);
  return out;
}

export function characterAnchor(character: Character | undefined): string {
  if (!character) return '';
  return stripTransientPropsFromAppearance(character.visualAnchorPrompt || '');
}

export function sceneAnchor(scene: SceneAsset | undefined): string {
  if (!scene) return '';
  return scene.environmentPrompt || '';
}

export function nodeCharacters(project: StoryProject, node: StoryNode): Character[] {
  return node.characterIds
    .map((id) => project.characters.find((c) => c.id === id))
    .filter((c): c is Character => Boolean(c));
}

export function nodeScene(project: StoryProject, node: StoryNode): SceneAsset | undefined {
  return project.scenes.find((s) => s.id === node.sceneId);
}

/** 组装首帧生图完整合成词 */
export function composeImagePrompt(project: StoryProject, node: StoryNode): string {
  const parts: string[] = [];
  if (node.includeGlobalStyle && project.artStylePrompt) {
    parts.push(stripHardcodedAspectWords(project.artStylePrompt));
  }
  parts.push(SHOT_TYPE_META[node.shotType].optics);
  const chars = nodeCharacters(project, node);
  if (chars.length) {
    parts.push(
      chars
        .map((c) => `【${c.name}】${characterAnchor(c) || '常态外貌'}`)
        .join('；') + '。参考图仅为定妆照，只沿用其五官脸型、发型与服装材质，严禁复制定妆照的纯色背景或正面摆拍站姿，人物姿态与朝向严格服从本镜起幅动作',
    );
  }
  const scene = nodeScene(project, node);
  if (node.includeSceneAnchor && scene) {
    parts.push(`【场景】${sceneAnchor(scene)}`);
  }
  if (node.imagePrompt) parts.push(node.imagePrompt);
  parts.push('电影级实拍质感，真实皮肤毛孔纹理，自然光影，画面中不出现文字水印');
  return parts.filter(Boolean).join('。');
}

/** 组装视频生成完整合成词 */
export function composeVideoPrompt(project: StoryProject, node: StoryNode): string {
  const parts: string[] = [];
  if (node.includeGlobalStyle && project.artStylePrompt) {
    parts.push(stripHardcodedAspectWords(project.artStylePrompt));
  }
  parts.push(VIDEO_MODE_META[node.videoMode].full);
  parts.push(ACTING_META[node.actingIntensity].desc);
  parts.push(MOTION_STYLE_META[node.motionStyle].desc);
  parts.push(`运镜：${CAMERA_MOTION_META[node.cameraMotion]}`);
  const chars = nodeCharacters(project, node);
  if (chars.length) {
    parts.push(
      chars
        .map((c, i) => `${c.name}（参考图${i + 1}）${characterAnchor(c) || '常态外貌'}`)
        .join('；'),
    );
  }
  const scene = nodeScene(project, node);
  if (node.includeSceneAnchor && scene) {
    parts.push(`场景（参考图${chars.length + 1}）：${sceneAnchor(scene)}`);
  }
  if (node.videoPrompt) parts.push(node.videoPrompt);
  parts.push('1.0 倍真人物理常速，24fps，动作干脆利落，口型与对白同步');
  return sanitizeSlowMotionWords(parts.filter(Boolean).join('。'));
}

export function dialogueTotalSeconds(node: StoryNode, charsPerSecond = 4.2): number {
  const text = node.dialogue.map((d) => d.text).join('');
  if (!text.trim()) return 0;
  return Math.max(1.2, Math.round((text.length / charsPerSecond) * 10) / 10);
}

/** 预估时长：已配音取时间码，否则按字数 */
export function estimateNodeDuration(node: StoryNode): number {
  const lines = node.dialogue || [];
  const timed = lines.filter((l) => typeof l.endMs === 'number' && typeof l.startMs === 'number');
  if (timed.length === lines.length && lines.length > 0) {
    return Math.max(2, Math.round(((timed[timed.length - 1].endMs! - timed[0].startMs!) / 1000) * 10) / 10);
  }
  const total = lines.reduce((sum, l) => sum + (l.durationMs ? l.durationMs / 1000 : l.text.length / 4.2), 0);
  return Math.max(3, Math.round((total || node.durationSec || 5) * 10) / 10);
}

export function referenceList(project: StoryProject, node: StoryNode): Array<{
  index: number;
  kind: 'character' | 'scene' | 'prop';
  name: string;
  url?: string;
}> {
  const list: Array<{ index: number; kind: 'character' | 'scene' | 'prop'; name: string; url?: string }> = [];
  let idx = 1;
  for (const c of nodeCharacters(project, node)) {
    list.push({ index: idx++, kind: 'character', name: c.name, url: c.avatarUrl || c.referenceImageUrls[0] });
  }
  const scene = nodeScene(project, node);
  if (scene) list.push({ index: idx++, kind: 'scene', name: scene.name, url: scene.referenceImageUrl });
  return list;
}
