/**
 * LLM 文本模型代理（仅服务端持有密钥）
 * - 仅允许配置中的文本模型，默认使用最低价模型
 * - 简单的消息长度、max_tokens 与调用频率限制
 * - 不向客户端暴露 API Key
 */
import { setTimeout as delay } from 'node:timers/promises';
import { readSse } from '../shared/sse.mjs';

export class LlmError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
    this.status = status;
  }
}

function assertHttps(baseUrl) {
  const url = new URL(baseUrl);
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !local) {
    throw new LlmError('LLM_BAD_BASE_URL', 500, 'LLM_BASE_URL 必须是 HTTPS 地址');
  }
  return url;
}

function textContent(value) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value.map((part) => typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '').join('');
}

export function createLlmService(options = {}) {
  const baseUrl = String(options.baseUrl || process.env.LLM_BASE_URL || 'https://api.lolol1010.icu/v1').replace(/\/+$/, '');
  const base = assertHttps(baseUrl);
  const apiKey = String(options.apiKey ?? process.env.LLM_API_KEY ?? '').trim();
  const defaultModel = String(options.model ?? '').trim();
  const allowedModels = new Set(
    (options.allowedModels ?? [defaultModel])
      .map((item) => item.trim())
      .filter(Boolean),
  );
  if (defaultModel) allowedModels.add(defaultModel);
  const timeoutMs = Math.max(5_000, Math.min(240_000, Number(process.env.LLM_TIMEOUT_MS) || 180_000));
  const configuredMaxTokens = Number(process.env.LLM_MAX_TOKENS);
  // 0 或未配置 = 不限制输出，由模型自然停止
  const defaultMaxTokens = Number.isFinite(configuredMaxTokens) && configuredMaxTokens > 0
    ? Math.min(65536, configuredMaxTokens)
    : null;
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now || (() => Date.now());
  const callTimestamps = [];
  const maxCallsPerMinute = Math.max(1, Math.min(60, Math.floor(Number(options.maxCallsPerMinute ?? process.env.LLM_REQUESTS_PER_MINUTE) || 12)));

  function status() {
    return {
      configured: Boolean(apiKey),
      available: Boolean(apiKey && defaultModel),
      model: defaultModel,
      allowedModels: [...allowedModels],
      baseHost: base.host,
      timeoutMs,
      defaultMaxTokens: defaultMaxTokens ?? 'unlimited',
      pricing: '按上游实际用量计费；默认不限制输出上限',
    };
  }

  function validateMessages(messages) {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new LlmError('LLM_BAD_MESSAGES', 400, 'messages 必须是非空数组');
    }
    if (messages.length > 20) {
      throw new LlmError('LLM_BAD_MESSAGES', 400, 'messages 数量过多');
    }
    let total = 0;
    return messages.map((message) => {
      const role = String(message?.role || '');
      const content = String(message?.content || '');
      if (!['system', 'user', 'assistant'].includes(role)) {
        throw new LlmError('LLM_BAD_MESSAGES', 400, `不支持的 role：${role}`);
      }
      if (!content.trim()) throw new LlmError('LLM_BAD_MESSAGES', 400, 'message.content 不能为空');
      total += content.length;
      return { role, content };
    }).map((message) => {
      if (total > 60_000) throw new LlmError('LLM_TOO_LONG', 400, '上下文超过 60000 字符');
      return message;
    });
  }

  function reserveRateSlot() {
    const current = now();
    while (callTimestamps.length && current - callTimestamps[0] >= 60_000) callTimestamps.shift();
    if (callTimestamps.length >= maxCallsPerMinute) return callTimestamps[0] + 60_000 - current;
    callTimestamps.push(current);
    return 0;
  }

  function checkRateLimit() {
    if (reserveRateSlot()) throw new LlmError('LLM_RATE_LIMIT', 429, 'LLM 调用过于频繁，请稍后再试');
  }

  async function waitForRateSlot(signal, onRateLimit) {
    signal?.throwIfAborted();
    for (let milliseconds = reserveRateSlot(); milliseconds > 0; milliseconds = reserveRateSlot()) {
      onRateLimit(milliseconds);
      await delay(milliseconds, undefined, { signal });
      signal?.throwIfAborted();
    }
  }

  function buildRequest(input, stream) {
    if (!apiKey) {
      throw new LlmError('LLM_NOT_CONFIGURED', 503, '请先在 AICCI 设置中配置统一 API 密钥');
    }
    const model = input.model ? String(input.model) : defaultModel;
    if (!allowedModels.has(model)) {
      throw new LlmError('LLM_MODEL_NOT_ALLOWED', 400, `模型 ${model} 不在允许列表`);
    }
    const messages = validateMessages(input.messages);
    const temperature = Math.max(0, Math.min(1.5, Number(input.temperature) || 0.4));
    const requestedMaxTokens = Number(input.maxTokens);
    const maxTokens = Number.isFinite(requestedMaxTokens) && requestedMaxTokens > 0
      ? requestedMaxTokens
      : defaultMaxTokens;
    const body = { model, messages, temperature, stream };
    if (maxTokens) body.max_tokens = maxTokens;
    return body;
  }

  function upstreamMessage(message) {
    return String(message).replaceAll(apiKey, '[已隐藏]').slice(0, 300);
  }

  function gatewayTimedOut(status) {
    return [408, 504, 522, 524].includes(status);
  }

  function upstreamTimeout(status) {
    return new LlmError('LLM_UPSTREAM_TIMEOUT', 504, `模型网关返回 HTTP ${status}，上游请求已超时`);
  }

  async function checkResponse(response) {
    if (response.ok) return;
    const { status } = response;
    if (gatewayTimedOut(status)) throw upstreamTimeout(status);
    const data = await readJsonResponse(response);
    const code = status === 401 || status === 403
      ? 'LLM_AUTH'
      : status === 429
        ? 'LLM_UPSTREAM_RATE_LIMIT'
        : 'LLM_UPSTREAM_ERROR';
    throw new LlmError(code, 502, upstreamMessage(data?.error?.message || `上游返回 HTTP ${status}`));
  }

  async function readJsonResponse(response) {
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async function requestUpstream(body, clientSignal, consume, { retry = true, onHeaders } = {}) {
    const request = JSON.stringify(body);
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const signal = clientSignal ? AbortSignal.any([clientSignal, controller.signal]) : controller.signal;
      let timer;
      let deadlineMs;
      let deadlineReason;
      let receivedHeaders = false;
      const setDeadline = (ms, reason) => {
        deadlineReason = reason;
        if (timer && ms === deadlineMs) {
          timer.refresh();
          return;
        }
        clearTimeout(timer);
        deadlineMs = ms;
        timer = setTimeout(() => {
          controller.abort(typeof deadlineReason === 'string'
            ? new LlmError('LLM_TIMEOUT', 504, `${deadlineReason}（${ms / 1000} 秒）`)
            : deadlineReason);
        }, ms);
      };
      const setTimeoutFor = (phase) => setDeadline(timeoutMs, phase);

      try {
        signal.throwIfAborted();
        setTimeoutFor('等待模型网关响应头超时');
        const response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: body.stream ? 'text/event-stream' : 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'User-Agent': 'idrama-studio-llm-proxy/1.0',
          },
          body: request,
          redirect: 'error',
          signal,
        });
        receivedHeaders = true;
        signal.throwIfAborted();
        onHeaders?.(response.status);
        setTimeoutFor('读取模型网关响应超时');
        await checkResponse(response);
        return await consume(response, { signal, setTimeoutFor, setDeadline });
      } catch (err) {
        clientSignal?.throwIfAborted();
        if (!retry || receivedHeaders || attempt > 0) {
          if (signal.aborted) throw signal.reason;
          if (err instanceof LlmError) throw err;
          const interrupted = body.stream && receivedHeaders;
          const phase = interrupted ? '读取上游流时连接中断' : '连接模型网关失败';
          throw new LlmError(
            interrupted ? 'LLM_STREAM_INTERRUPTED' : 'LLM_NETWORK',
            502,
            `${phase}：${upstreamMessage(err?.message || err)}`,
          );
        }
      } finally {
        clearTimeout(timer);
        controller.abort();
      }

      // 保留非流式兼容调用的重试行为。
      await delay(1200, undefined, { signal: clientSignal });
    }
  }

  function assertContent(content, hasReasoning, finishReason) {
    if (typeof content === 'string' && content.trim()) return;
    if (hasReasoning) {
      throw new LlmError(
        'LLM_REASONING_ONLY',
        502,
        `模型仅返回思考过程（finish_reason=${finishReason || 'unknown'}），请换用非推理模型或提高 max_tokens`,
      );
    }
    throw new LlmError('LLM_EMPTY_RESPONSE', 502, '上游没有返回文本内容');
  }

  async function chat(input = {}) {
    const body = buildRequest(input, false);
    checkRateLimit();
    return requestUpstream(body, undefined, async (response) => {
      const data = await readJsonResponse(response);
      const choice = data?.choices?.[0];
      const message = choice?.message;
      assertContent(message?.content, typeof message?.reasoning_content === 'string' && Boolean(message.reasoning_content.trim()), choice?.finish_reason);
      return { content: message.content, model: data.model || body.model, usage: data.usage || null };
    });
  }

  async function chatStream(input = {}, onEvent = () => {}, { signal, onStart, onHeaders, onRateLimit } = {}) {
    const body = buildRequest(input, true);
    signal?.throwIfAborted();
    if (onRateLimit) await waitForRateSlot(signal, onRateLimit);
    else checkRateLimit();
    onStart?.();

    return requestUpstream(body, signal, async (response, stream) => {
      if (/\bapplication\/(?:[a-z0-9.+-]+\+)?json\b/i.test(response.headers.get('content-type') || '')) {
        const data = await readJsonResponse(response);
        if (data?.error) throw new LlmError('LLM_UPSTREAM_ERROR', 502, upstreamMessage(data.error.message || data.error));
        if (!data) throw new LlmError('LLM_BAD_STREAM', 502, '模型网关返回了无法解析的 JSON 响应');
        const choice = data.choices?.[0];
        const content = textContent(choice?.message?.content);
        const reasoning = textContent(choice?.message?.reasoning_content || choice?.message?.reasoning);
        const model = data.model || body.model;
        const usage = data.usage || null;
        const finishReason = choice?.finish_reason;
        assertContent(content, Boolean(reasoning.trim()), finishReason);
        if (reasoning) await onEvent({ type: 'reasoning', content: reasoning });
        await onEvent({ type: 'delta', content });
        await onEvent({ type: 'done', model, finishReason, usage });
        return { content, model, usage, finishReason };
      }
      if (!response.body) {
        throw new LlmError('LLM_EMPTY_RESPONSE', 502, '模型网关没有返回 SSE 响应体');
      }

      const chunks = [];
      let receivedChars = 0;
      let hasReasoning = false;
      let model = body.model;
      let usage = null;
      let finishReason = null;
      let sawDone = false;
      const trailerDeadline = new Error('等待流式用量和结束标记的时间已到');
      stream.setTimeoutFor('等待上游首段模型输出超时');

      try {
        for await (const frame of readSse(response.body, { signal: stream.signal })) {
          if (frame.trim() === '[DONE]') {
            sawDone = true;
            break;
          }
          if (!frame.trim()) continue;

          let data;
          try {
            data = JSON.parse(frame);
          } catch {
            throw new LlmError('LLM_BAD_STREAM', 502, '模型网关返回了无法解析的 SSE 数据');
          }
          if (data?.error) {
            const upstreamStatus = Number(data.error.status ?? data.error.code);
            if (gatewayTimedOut(upstreamStatus)) throw upstreamTimeout(upstreamStatus);
            throw new LlmError('LLM_UPSTREAM_ERROR', 502, upstreamMessage(data.error.message || data.error));
          }
          if (data?.model) model = data.model;
          if (data?.usage) usage = data.usage;
          const choice = data?.choices?.[0];
          if (!choice) continue;

          const delta = choice.delta || choice.message;
          const reasoning = textContent(delta?.reasoning_content || delta?.reasoning);
          const content = textContent(delta?.content);
          const hasReasoningDelta = typeof reasoning === 'string' && reasoning.length > 0;
          const hasContentDelta = typeof content === 'string' && content.length > 0;
          if (hasReasoningDelta || hasContentDelta) {
            receivedChars += (hasReasoningDelta ? reasoning.length : 0) + (hasContentDelta ? content.length : 0);
            if (!finishReason) stream.setTimeoutFor(`上游模型输出空闲超时，已收到 ${receivedChars} 字符`);
          }
          if (!finishReason && typeof choice.finish_reason === 'string' && choice.finish_reason) {
            finishReason = choice.finish_reason;
            // 兼容在 finish_reason 后另发用量的网关，同时为结束尾包设置短暂等待。
            stream.setDeadline(1500, trailerDeadline);
          }
          if (hasReasoningDelta) {
            hasReasoning ||= Boolean(reasoning.trim());
            await onEvent({ type: 'reasoning', content: reasoning });
          }
          if (hasContentDelta) {
            chunks.push(content);
            await onEvent({ type: 'delta', content });
          }
        }
      } catch (err) {
        // An explicit terminal frame is sufficient if only the optional trailer was interrupted.
        if (err !== trailerDeadline && !(finishReason && err instanceof TypeError && !stream.signal.aborted)) throw err;
      }

      if (!sawDone && !finishReason) {
        const contentType = response.headers.get('content-type') || '';
        if (!receivedChars && /application\/json|text\/html/i.test(contentType)) {
          throw new LlmError('LLM_BAD_STREAM', 502, '模型网关未返回 SSE 流');
        }
        throw new LlmError('LLM_STREAM_INTERRUPTED', 502, `上游流在结束标记前断开，已收到 ${receivedChars} 字符`);
      }
      const content = chunks.join('');
      assertContent(content, hasReasoning, finishReason);
      await onEvent({ type: 'done', model, finishReason, usage });
      return { content, model, usage, finishReason };
    }, { retry: false, onHeaders });
  }

  return { status, chat, chatStream };
}
