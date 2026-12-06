import type { StoryNode, StoryProject } from '../types';
import { SHOT_TYPE_META } from '../constants';
import { characterAnchor, nodeCharacters, nodeScene, sanitizeSlowMotionWords, dialogueTotalSeconds } from './promptUtils';

export function expandImagePrompt(project: StoryProject, node: StoryNode): string {
  const scene = nodeScene(project, node);
  const chars = nodeCharacters(project, node);
  const shot = SHOT_TYPE_META[node.shotType];
  const beats: string[] = [];
  if (chars.length === 0) {
    beats.push(`${shot.optics}。${scene ? scene.environmentPrompt : '空间细节清晰，主光方向明确'}。`);
  } else if (chars.length === 1) {
    const c = chars[0];
    beats.push(
      `${shot.optics}。${c.name}（${characterAnchor(c) || '常态外貌'}）位于画面${node.shotType === 'pov' ? '视线前方' : '偏左三分之一'}，${node.shotType === 'close_up' ? '面部朝向镜头，眼神落在画面外一点' : '身体朝向右前方，重心落在后脚'}，手部与${node.imagePrompt.includes('道具') ? '道具' : '身侧'}保持自然接触。`,
    );
    if (scene) beats.push(`背景为${scene.name}，${scene.environmentPrompt}`);
  } else {
    const [a, b] = chars;
    beats.push(
      `${shot.optics}。${a.name}（${characterAnchor(a) || '常态外貌'}）位于画面左侧，身体朝向右侧；${b.name}（${characterAnchor(b) || '常态外貌'}）位于画面右侧，与${a.name}形成${node.shotType === 'close_up' ? '越肩对视' : '正反打站位'}。两人视线交汇，肩线保持自然高低差。`,
    );
    if (scene) beats.push(`空间为${scene.name}，${scene.environmentPrompt}`);
  }
  beats.push('主光从画面左上方切入，冷暖对比清晰，人物五官与服装材质可辨，画面中无文字水印');
  const base = node.imagePrompt?.trim();
  if (base && !beats.join('').includes(base)) beats.unshift(base);
  return beats.join('。');
}

export function rewriteVideoPrompt(project: StoryProject, node: StoryNode): string {
  const total = Math.max(5, node.durationSec || Math.round(dialogueTotalSeconds(node) || 10));
  const shotCount = total < 11 ? 2 : total < 18 ? 3 : total < 24 ? 4 : 5;
  const chars = nodeCharacters(project, node);
  const scene = nodeScene(project, node);
  const lines = node.dialogue.filter((l) => l.text.trim());
  const segments: string[] = [];
  const segLen = total / shotCount;
  for (let i = 0; i < shotCount; i++) {
    const start = i * segLen;
    const end = Math.min(total, start + segLen);
    const line = lines[i];
    const speaker = line ? chars.find((c) => c.id === line.speakerId) : undefined;
    const shotType = i === 0 ? '中景' : i % 2 === 1 ? '近景' : '越肩特写';
    const who = speaker?.name || chars[i % Math.max(1, chars.length)]?.name || '人物';
    const action =
      i === 0
        ? `${who}进入画面，动作干脆，视线锁定对方`
        : line
          ? `${who}开口说话，口型与台词同步，正常语速，听者给出挑眉或后仰的微反应`
          : `${who}完成一个明确的动作节拍，重心自然转移`;
    segments.push(
      `${start.toFixed(2)}-${end.toFixed(2)}s：${shotType}，${action}${line ? `，台词「${line.text.slice(0, 24)}${line.text.length > 24 ? '…' : ''}」` : ''}`,
    );
  }
  const intro = `${node.videoMode === 'r2v_multishot' ? '多镜实拍锁脸 R2V' : '首尾双帧过渡 I2V'}，1.0 倍真人物理常速，24fps。${scene ? `场景：${scene.name}。` : ''}`;
  return sanitizeSlowMotionWords(`${intro}${segments.join('；')}。切镜严守 180 度戏剧轴线，动作与光影连续。`);
}

export function alignDuration(node: StoryNode): number {
  const seconds = dialogueTotalSeconds(node);
  return Math.max(3, Math.min(30, Math.ceil(seconds + 0.6)));
}
