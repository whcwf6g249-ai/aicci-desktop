import type { JobType, RenderJob, StoryNode, Take } from '../types';

export function jobTypeLabel(type: JobType): string {
  const map: Record<JobType, string> = {
    node_keyframe: '分镜首帧',
    node_video: '动态视频',
    node_tts: '角色配音',
    character_image: '角色定妆',
    scene_image: '场景基准',
    scene_bgm: '场景配乐',
    project_poster_vertical: '9:16 主海报',
    project_poster_card: '3:4 封面',
  };
  return map[type];
}

export const JOB_STATUS_LABEL: Record<RenderJob['status'], string> = {
  queued: '排队等待',
  submitting: '提交网关',
  polling: '远端渲染',
  downloading: '拉取落盘',
  completed: '已完成',
  failed: '生成失败',
  cancelled: '已取消',
};

/** 计算单场镜次统计，供卡片/检查器展示 */
export function takeStats(node: StoryNode): { keyframes: number; videos: number; tts: number } {
  const byKind = (kind: Take['kind']) => node.takes.filter((t) => t.kind === kind).length;
  return { keyframes: byKind('keyframe'), videos: byKind('video'), tts: byKind('tts') };
}
