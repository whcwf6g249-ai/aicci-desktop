export function createLlmService(options: {
  baseUrl: string;
  apiKey: string;
  model: string;
  allowedModels: string[];
}): {
  status(): { configured: boolean; available: boolean; model: string; allowedModels: string[] };
  chat(input: unknown): Promise<unknown>;
  chatStream(input: unknown, event: (event: unknown) => void, options?: {
    signal?: AbortSignal;
    onStart?: () => void;
  }): Promise<unknown>;
};
