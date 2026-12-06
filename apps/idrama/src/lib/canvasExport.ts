import type { StoryProject } from '../types';
import { getOutgoing } from './graph';

export interface CanvasSnapshot {
  protocol: 'idrama-canvas-snapshot/v1';
  name: string;
  aspect: string;
  nodes: Array<{
    id: string;
    type: 'Video' | 'Image' | 'Text';
    x: number;
    y: number;
    width: number;
    height: number;
    data: Record<string, unknown>;
  }>;
  connections: Array<{ id: string; from: string; to: string; label?: string; condition?: string }>;
}

export function buildCanvasSnapshot(project: StoryProject): CanvasSnapshot {
  const nodes = project.nodes.map((node) => {
    const kind: 'Video' | 'Image' | 'Text' = node.videoUrl ? 'Video' : node.keyframeUrl ? 'Image' : 'Text';
    return {
      id: node.id,
      type: kind,
      x: Math.round(node.x * 1.55),
      y: Math.round(node.y * 1.65),
      width: kind === 'Text' ? 300 : project.aspect === '9:16' ? 220 : 360,
      height: kind === 'Text' ? 220 : project.aspect === '9:16' ? 391 : 203,
      data: {
        title: node.title,
        nodeType: node.type,
        videoUrl: node.videoUrl,
        keyframeUrl: node.keyframeUrl,
        imagePrompt: node.imagePrompt,
        videoPrompt: node.videoPrompt,
        aspect: project.aspect,
        durationSec: node.durationSec,
        producedModel: node.producedModel,
        videoHasNativeAudio: node.videoHasNativeAudio,
        endingTag: node.endingTag,
        dialogue: node.dialogue,
        markdown:
          kind === 'Text'
            ? `# ${node.title}\n\n> 交互类型：${node.type}${node.endingTag ? ` · 结局 ${node.endingTag.toUpperCase()}` : ''}\n\n## 台词\n${node.dialogue.map((l) => `- ${project.characters.find((c) => c.id === l.speakerId)?.name || '旁白'}：${l.text}`).join('\n')}\n\n## 镜头提示词\n${node.imagePrompt}\n\n${node.videoPrompt}`
            : undefined,
      },
    };
  });
  const connections = project.nodes.flatMap((node) =>
    getOutgoing(node).map((edge) => ({
      id: edge.id,
      from: node.id,
      to: edge.targetNodeId,
      label: edge.label,
      condition: edge.condition,
    })),
  );
  return {
    protocol: 'idrama-canvas-snapshot/v1',
    name: `互动剧 · ${project.title}`,
    aspect: project.aspect,
    nodes,
    connections,
  };
}
