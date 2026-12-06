import { studioFetch } from './serverConfig';
import { serverBase } from './serverSync';
import { readSse } from '../../shared/sse.mjs';

export interface LlmStatus {
  available: boolean;
  configured: boolean;
  model: string;
  allowedModels?: string[];
  baseHost?: string;
  timeoutMs?: number;
  defaultMaxTokens?: number;
  pricing?: string;
  offline?: boolean;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmChatResult {
  content: string;
  model: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
}

const STREAM_IDLE_MS = 60_000;

export async function fetchLlmStatus(): Promise<LlmStatus> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await studioFetch(`${serverBase()}/api/llm/status`, { signal: controller.signal });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const data = await res.json() as LlmStatus;
    return { ...data, offline: false };
  } catch {
    return { available: false, configured: false, model: '', offline: true };
  } finally {
    clearTimeout(timer);
  }
}

interface LlmChatOptions {
  temperature?: number;
  maxTokens?: number;
  model?: string;
  signal?: AbortSignal;
  onDelta?: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
}

type ChatEvent =
  | { type: 'delta' | 'reasoning'; content: string }
  | { type: 'done'; model?: string; usage?: LlmChatResult['usage'] }
  | { type: 'error'; message?: string; code?: string };

export async function llmChat(messages: LlmMessage[], options: LlmChatOptions = {}): Promise<LlmChatResult> {
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const resetIdle = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error('60 秒未收到 LLM 代理数据，连接已超时')), STREAM_IDLE_MS);
  };

  resetIdle();
  try {
    const res = await studioFetch(`${serverBase()}/api/llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
      body: JSON.stringify({
        messages,
        temperature: options.temperature,
        maxTokens: options.maxTokens,
        model: options.model,
        stream: true,
      }),
      signal,
    });
    resetIdle();
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      const message = data?.message || data?.error || `LLM 代理请求失败（HTTP ${res.status}）`;
      throw new Error(String(message));
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('text/event-stream')) {
      const data = await res.json().catch(() => null);
      if (typeof data?.content !== 'string' || !data.content.trim()) throw new Error('LLM 返回内容为空');
      return data as LlmChatResult;
    }
    if (!res.body) throw new Error('LLM 代理没有返回流式响应体');

    const chunks: string[] = [];
    for await (const frame of readSse(res.body, { signal, onBytes: resetIdle })) {
      if (!frame.trim()) continue;
      let event: ChatEvent | null;
      try {
        event = JSON.parse(frame);
      } catch {
        throw new Error('LLM 代理返回了无法解析的 SSE 数据');
      }
      if (!event) continue;

      if (event.type === 'delta' && typeof event.content === 'string') {
        chunks.push(event.content);
        options.onDelta?.(event.content);
      } else if (event.type === 'reasoning' && typeof event.content === 'string') {
        options.onReasoning?.(event.content);
      } else if (event.type === 'error') {
        throw new Error(event.message || event.code || 'LLM 流式调用失败');
      } else if (event.type === 'done') {
        const content = chunks.join('');
        if (!content.trim()) throw new Error('LLM 返回内容为空');
        return { content, model: event.model || options.model || '', usage: event.usage ?? null };
      }
    }
    throw new Error('与 LLM 代理的连接在生成完成前中断');
  } catch (err) {
    if (signal.aborted) throw signal.reason;
    if (err instanceof TypeError) throw new Error('与 LLM 代理的连接失败或中断');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
