import { EventSourceParserStream } from "eventsource-parser/stream";

// ACT: 编码台（Claude Code / Codex）共用的流式事件归一化。
// 两个 CLI 的 JSONL 结构完全不同，但界面只关心「文本 / 思考 / 工具 / 错误 / 元信息」五类。

export type CodingEvent =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool"; id?: string; label: string; detail?: string; status?: "running" | "done" | "error" }
  | { type: "error"; message: string; fatal?: boolean }
  | { type: "usage"; tokens?: number }
  | { type: "meta"; text: string }
  | { type: "session"; id: string }
  | { type: "done" };

type RawEvent = Record<string, unknown>;

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// ACT: SSE 读取独立于事件语义：容忍注释心跳、空行和半包，读到 EOF 时把残留交给调用方处理。
export async function* readEventStream(response: Response, signal: AbortSignal): AsyncGenerator<RawEvent> {
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as { message?: string } | null;
    throw Object.assign(new Error(detail?.message ?? `请求失败（HTTP ${response.status}）`), { status: response.status });
  }
  if (!response.body) throw new Error("未收到响应流");
  const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) return;
      let event: unknown;
      try { event = JSON.parse(value.data); } catch { continue; }
      if (event && typeof event === "object" && !Array.isArray(event)) yield event as RawEvent;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

function codexToolLabel(item: Record<string, unknown>) {
  const command = stringValue(item.command);
  if (command) return { label: `$ ${command.split("\n")[0]!.slice(0, 120)}`, detail: command };
  const changes = Array.isArray(item.changes) ? item.changes : [];
  if (changes.length) {
    const paths = changes
      .map(change => (change && typeof change === "object" ? stringValue((change as Record<string, unknown>).path) : ""))
      .filter(Boolean);
    return { label: paths.length ? `修改 ${paths.join("、").slice(0, 120)}` : "修改文件", detail: paths.join("\n") };
  }
  const server = stringValue(item.server);
  const tool = stringValue(item.tool);
  if (tool) return { label: `MCP ${[server, tool].filter(Boolean).join(" / ")}`, detail: JSON.stringify(item.arguments ?? {}, null, 2) };
  return { label: "执行工具" };
}

// ACT: Codex 0.174 的 JSONL 事件。
export function normalizeCodex(event: RawEvent): CodingEvent[] {
  const type = stringValue(event.type);
  if (type === "thread.started") {
    const id = stringValue(event.thread_id);
    return id ? [{ type: "session", id }] : [];
  }
  if (type === "turn.started") return [];
  if (type === "item.started" || type === "item.completed" || type === "item.updated") {
    const item = event.item as Record<string, unknown> | undefined;
    if (!item) return [];
    const itemType = stringValue(item.type);
    if (itemType === "agent_message" || itemType === "assistant_message") {
      const text = stringValue(item.text);
      return type === "item.completed" && text ? [{ type: "text", text }] : [];
    }
    if (itemType === "reasoning") {
      const text = stringValue(item.text) || stringValue(item.summary);
      return type === "item.completed" && text ? [{ type: "thinking", text }] : [];
    }
    if (itemType === "command_execution" || itemType === "file_change" || itemType === "mcp_tool_call") {
      const label = codexToolLabel(item);
      const status = type !== "item.completed" ? "running" : item.status === "failed" || (typeof item.exit_code === "number" && item.exit_code !== 0) ? "error" : "done";
      return [{ type: "tool", id: stringValue(item.id) || undefined, label: label.label, detail: label.detail, status }];
    }
    if (itemType === "error") {
      const message = stringValue(item.message) || "Codex 返回错误";
      return [{ type: "error", message, fatal: false }];
    }
    return [];
  }
  if (type === "turn.completed") {
    const usage = event.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    const tokens = (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0);
    return [{ type: "usage", tokens: tokens || undefined }, { type: "done" }];
  }
  if (type === "turn.failed") {
    const detail = event.error as { message?: unknown } | undefined;
    const message = stringValue(detail?.message) || stringValue(event.message) || "Codex 执行失败";
    return [{ type: "error", message, fatal: true }];
  }
  if (type === "error") {
    const message = stringValue(event.message) || "Codex 执行出错";
    // ACT: 「Reconnecting 2/5」属于重试提示，不应盖掉后续正常输出。
    const retrying = /^Reconnecting/i.test(message);
    return retrying ? [{ type: "meta", text: message }] : [{ type: "error", message, fatal: true }];
  }
  if (type === "exit") {
    const code = typeof event.code === "number" ? event.code : 0;
    return code ? [{ type: "error", message: `Codex 进程退出（代码 ${code}）`, fatal: false }] : [{ type: "done" }];
  }
  return [];
}

// ACT: Claude Code 1.x 的 stream-json 事件。
export function normalizeClaude(event: RawEvent): CodingEvent[] {
  const type = stringValue(event.type);
  if (type === "system") {
    if (stringValue(event.subtype) !== "init") return [];
    const id = stringValue(event.session_id);
    const model = stringValue(event.model);
    return [
      ...(id ? [{ type: "session" as const, id }] : []),
      ...(model ? [{ type: "meta" as const, text: model }] : []),
    ];
  }
  if (type === "assistant") {
    const message = event.message as { content?: Record<string, unknown>[] } | undefined;
    const events: CodingEvent[] = [];
    for (const block of message?.content ?? []) {
      const blockType = stringValue(block.type);
      if (blockType === "text") {
        const text = stringValue(block.text);
        if (text) events.push({ type: "text", text });
      } else if (blockType === "thinking") {
        const text = stringValue(block.thinking);
        if (text) events.push({ type: "thinking", text });
      } else if (blockType === "tool_use") {
        const name = stringValue(block.name) || "工具";
        const input = block.input && typeof block.input === "object" ? JSON.stringify(block.input, null, 2) : "";
        events.push({ type: "tool", id: stringValue(block.id) || undefined, label: name, detail: input.slice(0, 4000), status: "done" });
      }
    }
    return events;
  }
  if (type === "result") {
    const events: CodingEvent[] = [];
    if (event.is_error) {
      events.push({ type: "error", message: stringValue(event.result) || "Claude Code 执行失败", fatal: true });
    }
    const seconds = typeof event.duration_ms === "number" ? (event.duration_ms / 1000).toFixed(1) : "";
    const turns = typeof event.num_turns === "number" ? event.num_turns : undefined;
    const meta = [seconds ? `耗时 ${seconds}s` : "", turns ? `${turns} 轮` : ""].filter(Boolean).join(" · ");
    if (meta) events.push({ type: "meta", text: meta });
    events.push({ type: "done" });
    return events;
  }
  if (type === "error") {
    return [{ type: "error", message: stringValue(event.message) || "Claude Code 执行出错", fatal: true }];
  }
  if (type === "exit") {
    const code = typeof event.code === "number" ? event.code : 0;
    return code ? [{ type: "error", message: `Claude Code 进程退出（代码 ${code}）`, fatal: false }] : [{ type: "done" }];
  }
  return [];
}
