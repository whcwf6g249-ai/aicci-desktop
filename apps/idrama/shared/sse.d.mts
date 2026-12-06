export function readSse(
  body: ReadableStream<Uint8Array>,
  options?: { signal?: AbortSignal; onBytes?: () => void },
): AsyncGenerator<string>;
