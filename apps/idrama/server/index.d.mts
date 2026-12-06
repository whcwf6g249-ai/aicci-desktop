import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createLlmService } from './llm.mjs';

type StudioAssets = { mediaDir: string; putMedia(id: string, mime: string, size: number): void };

export function openStudio<Request, State>(options: {
  dataDir: string;
  llm: ReturnType<typeof createLlmService>;
  video: {
    enabled(): boolean;
    catalog(): Promise<unknown>;
    prepare(input: unknown): Promise<{ request: Request; modelName: string; quote: number | null }>;
    collect(snapshot: State, id: string, store: StudioAssets): Promise<unknown>;
    start(id: string, request: Request, nodeId: string): Promise<State>;
    status(id: string, resume?: boolean): Promise<State>;
    cancel(id: string): Promise<void>;
  };
}): Promise<{ handle(request: IncomingMessage, response: ServerResponse): Promise<void>; close(): Promise<void> }>;
