import type { StoryNode } from '../src/types';

export interface SceneClip {
  play(): void;
  setMuted(value: boolean): void;
  dispose(): void;
}

export function bindSceneClip(
  video: HTMLVideoElement,
  options: {
    node: StoryNode;
    onCue: (index: number) => void;
    onDecision: () => void;
    onStartRequired: (required: boolean) => void;
    resolveAudio?: (ref: string) => string | undefined | Promise<string | undefined>;
    muted?: boolean;
  },
): SceneClip;
