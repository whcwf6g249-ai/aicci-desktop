import type { ModelModality, ModelSlots } from '../types';
import type { VideoChoice } from '../lib/videoClient';

export interface StudioModel {
  id: string;
  name: string;
  slot: keyof ModelSlots;
  supportsPrice?: boolean;
  requiresVoiceReference?: boolean;
  video?: VideoChoice;
}

export const modelSlots: Array<{ key: keyof ModelSlots; title: string; modality: ModelModality; description: string }> = [
  { key: 'videoModel', title: '视频', modality: 'video', description: '场次、首尾帧与参考图生成' },
  { key: 'imageModel', title: '图片', modality: 'image', description: '首帧、角色、场景与海报' },
  { key: 'chatModel', title: '编剧与对话', modality: 'chat', description: '剧本改编与交互式角色对话' },
  { key: 'ttsModel', title: '角色配音', modality: 'audio', description: '逐句台词与全场配音' },
  { key: 'musicModel', title: '场景配乐', modality: 'audio', description: '生成场景背景音乐' },
];

const legacySlots: Partial<Record<keyof ModelSlots, string[]>> = {
  videoModel: ['seedance-2.5-fast', 'seedance-2.0-pro', 'kling-2.6', 'hailuo-02', 'wan-2.5-fast'],
  imageModel: ['seedream-4', 'image-2.5-plus', 'flux-1.1-pro', 'gpt-image-1'],
  chatModel: ['ak-gpt-6.2-sol'],
  ttsModel: ['indextts-2', 'openai-tts'],
  musicModel: ['suno-v5', 'udio-music'],
};

export function selectStudioModel(models: StudioModel[], slot: keyof ModelSlots, selected?: string) {
  const choices = models.filter(model => model.slot === slot);
  const exact = choices.find(model => model.id === selected);
  if (exact) return exact;
  if (selected && !legacySlots[slot]?.includes(selected)) return;
  return (slot === 'ttsModel' ? choices.find(model => !model.requiresVoiceReference) : undefined) || choices[0];
}
