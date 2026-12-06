import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createLlmService } from './llm.mjs';
import type { StoryProject } from '../src/types';

type StudioAssets = { mediaDir: string; getMedia(id: string): { mime: string; bytes: number } | undefined; putMedia(id: string, mime: string, size: number): void };

export function openStudio<Request, State>(options: {
  dataDir: string;
  llm: Omit<ReturnType<typeof createLlmService>, "status"> & {
    status(): Promise<ReturnType<ReturnType<typeof createLlmService>["status"]>>;
  };
  catalog(fresh: boolean): Promise<unknown>;
  video: {
    enabled(): boolean;
    catalog(): Promise<unknown>;
    prepare(input: { type?: unknown }, project: StoryProject, store: StudioAssets): Promise<{ request: Request; modelName: string; quote: number | null }>;
    collect(snapshot: State, id: string, store: StudioAssets, request: Request): Promise<unknown>;
    start(id: string, request: Request, nodeId: string): Promise<State>;
    status(id: string, resume?: boolean): Promise<State>;
    cancel(id: string): Promise<void>;
  };
}): Promise<{ handle(request: IncomingMessage, response: ServerResponse): Promise<void>; close(): Promise<void> }>;
