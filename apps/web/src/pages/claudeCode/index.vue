<template>
  <div class="claudePage">
    <header class="topbar">
      <el-button text :icon="IconArrowLeft" aria-label="返回首页" @click="router.push('/home')">返回</el-button>
      <div class="title">
        <span>Claude Code</span>
        <el-tag size="small" type="info" disable-transitions>内置 {{ status?.version ?? "" }}</el-tag>
      </div>
      <div class="actions">
        <el-select v-model="model" class="modelSelect" size="small" clearable filterable placeholder="使用默认模型" aria-label="选择模型">
          <el-option v-for="item in claudeModels" :key="item.modelId" :label="item.label" :value="item.modelId" />
        </el-select>
        <el-button size="small" :disabled="running" @click="startNew">新会话</el-button>
      </div>
    </header>

    <div v-if="!status" class="banner">正在检查内置环境…</div>
    <div v-else-if="!status.available" class="banner error">未找到内置 Claude Code，请重新安装应用。</div>
    <div v-else-if="!status.apiKeyConfigured" class="banner warn">
      <span>尚未配置 API 密钥，Claude Code 无法调用模型。</span>
      <div class="inlineKey">
        <el-input v-model="keyDraft" type="password" show-password size="small" placeholder="sk-..." aria-label="API 密钥" @keyup.enter="saveKey" />
        <el-button size="small" type="primary" :loading="savingKey" @click="saveKey">保存</el-button>
      </div>
    </div>

    <main ref="scrollEl" class="chat" aria-live="polite">
      <div v-if="!messages.length" class="empty">
        <h2>让 Claude Code 动手</h2>
        <p>它会直接在你的工作区读写文件、执行命令。所有请求通过统一密钥发往 {{ status?.baseUrl ?? "AICCI" }}。</p>
        <ul>
          <li>梳理这个项目的目录结构，说明各模块职责</li>
          <li>找出类型检查报错的原因并给出修复方案</li>
          <li>为当前画布新增一个节点插件骨架</li>
        </ul>
      </div>
      <article v-for="(item, index) in messages" :key="index" class="message" :class="item.role">
        <div class="avatar">{{ item.role === "user" ? "你" : item.role === "assistant" ? "CC" : "!" }}</div>
        <div class="body">
          <div v-if="item.tools?.length" class="tools">
            <el-tag v-for="(tool, toolIndex) in item.tools" :key="toolIndex" size="small" type="info" disable-transitions>{{ tool }}</el-tag>
          </div>
          <div v-if="item.text" class="text">{{ item.text }}</div>
          <div v-else-if="item.role === 'assistant' && running" class="thinking">思考中…</div>
          <div v-if="item.meta" class="meta">{{ item.meta }}</div>
        </div>
      </article>
    </main>

    <footer class="composer">
      <el-input
        v-model="input"
        type="textarea"
        :autosize="{ minRows: 2, maxRows: 8 }"
        resize="none"
        :disabled="running"
        placeholder="描述你想让 Claude Code 完成的任务。Enter 发送，Shift + Enter 换行。"
        aria-label="任务描述"
        @keydown="onKeydown" />
      <div class="composerActions">
        <span class="hint">工作区：{{ status?.baseUrl ? "本地项目目录" : "—" }}</span>
        <el-button v-if="running" type="danger" plain @click="stop">停止</el-button>
        <el-button v-else type="primary" :disabled="!input.trim()" @click="send">发送</el-button>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { IconArrowLeft } from "@tabler/icons-vue";
import http from "@/lib/http";
import { saveSettings } from "@/stores/settings";

type ClaudeStatus = { available: boolean; version: string; apiKeyConfigured: boolean; baseUrl: string; defaultModel: string };
type Message = { role: "user" | "assistant" | "system"; text: string; tools?: string[]; meta?: string; done?: boolean };

const router = useRouter();
const status = shallowRef<ClaudeStatus | null>(null);
const messages = ref<Message[]>([]);
const input = ref("");
const running = ref(false);
const model = ref("");
const sessionId = ref("");
const scrollEl = ref<HTMLElement>();
const claudeModels = ref<{ modelId: string; label: string }[]>([]);
const keyDraft = ref("");
const savingKey = ref(false);
let controller: AbortController | undefined;

const ready = computed(() => status.value?.available === true && status.value?.apiKeyConfigured === true);

async function saveKey() {
  const key = keyDraft.value.trim();
  if (!key || savingKey.value) return;
  savingKey.value = true;
  try {
    await saveSettings(current => ({ ...current, aicciApiKey: key }));
    keyDraft.value = "";
    ElMessage.success("密钥已保存");
    await loadStatus();
    await loadModels();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "保存失败");
  } finally {
    savingKey.value = false;
  }
}

async function loadStatus() {
  try {
    const response = await fetch("/api/claudeCode", { headers: { "x-toonflow-workspace": "1" } });
    const body = await response.json();
    status.value = body?.data ?? null;
  } catch {
    status.value = { available: false, version: "", apiKeyConfigured: false, baseUrl: "", defaultModel: "" };
  }
}

async function loadModels() {
  try {
    const models = await http<{ providerId: string; modelId: string; label: string }[]>({ method: "GET", url: "/api/ai/models" });
    claudeModels.value = models
      .filter(item => item.providerId.toLowerCase() === "aicci" && /claude|sonnet|opus|haiku/i.test(item.modelId))
      .map(item => ({ modelId: item.modelId, label: `${item.label}` }));
  } catch { claudeModels.value = []; }
}

function scrollToBottom() {
  nextTick(() => {
    const element = scrollEl.value;
    if (element) element.scrollTop = element.scrollHeight;
  });
}

function startNew() {
  if (running.value) return;
  messages.value = [];
  sessionId.value = "";
}

function stop() {
  controller?.abort();
  running.value = false;
}

function onKeydown(event: Event | KeyboardEvent) {
  if (!(event instanceof KeyboardEvent)) return;
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  void send();
}

function handleEvent(event: Record<string, unknown>) {
  const type = event.type;
  if (type === "system" && event.subtype === "init") {
    if (typeof event.session_id === "string") sessionId.value = event.session_id;
    return;
  }
  if (type === "assistant") {
    const message = event.message as { content?: { type: string; text?: string; name?: string }[]; stop_reason?: string | null } | undefined;
    let current = messages.value[messages.value.length - 1];
    if (!current || current.role !== "assistant" || current.done) {
      current = { role: "assistant", text: "", tools: [], done: false };
      messages.value.push(current);
    }
    for (const block of message?.content ?? []) {
      if (block.type === "text" && block.text) current.text += (current.text ? "\n\n" : "") + block.text;
      if (block.type === "tool_use" && block.name) (current.tools ??= []).push(block.name);
    }
    if (message?.stop_reason) current.done = true;
    scrollToBottom();
    return;
  }
  if (type === "result") {
    if (typeof event.session_id === "string") sessionId.value = event.session_id;
    const current = messages.value[messages.value.length - 1];
    if (current?.role === "assistant") {
      current.done = true;
      if (!current.text && typeof event.result === "string") current.text = event.result;
      const seconds = typeof event.duration_ms === "number" ? (event.duration_ms / 1000).toFixed(1) : undefined;
      const turns = typeof event.num_turns === "number" ? event.num_turns : undefined;
      current.meta = [seconds ? `耗时 ${seconds}s` : "", turns ? `${turns} 轮` : ""].filter(Boolean).join(" · ");
    }
    if (event.is_error) messages.value.push({ role: "system", text: typeof event.result === "string" ? event.result : "执行失败" });
    scrollToBottom();
    return;
  }
  if (type === "error") {
    messages.value.push({ role: "system", text: typeof event.message === "string" ? event.message : "执行出错" });
    scrollToBottom();
  }
}

async function send() {
  const prompt = input.value.trim();
  if (!prompt || running.value) return;
  if (!ready.value) {
    ElMessage.warning(status.value?.apiKeyConfigured ? "内置 Claude Code 不可用" : "请先填写 API 密钥");
    return;
  }
  input.value = "";
  messages.value.push({ role: "user", text: prompt });
  const assistant: Message = { role: "assistant", text: "", tools: [], done: false };
  messages.value.push(assistant);
  running.value = true;
  scrollToBottom();

  controller = new AbortController();
  try {
    const response = await fetch("/api/claudeCode/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ prompt, sessionId: sessionId.value || undefined, model: model.value || undefined }),
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      const detail = await response.json().catch(() => null) as { message?: string } | null;
      throw new Error(detail?.message ?? `请求失败（HTTP ${response.status}）`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index = buffer.indexOf("\n\n");
      while (index >= 0) {
        const chunk = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        index = buffer.indexOf("\n\n");
        const line = chunk.split("\n").find(item => item.startsWith("data: "));
        if (!line) continue;
        try { handleEvent(JSON.parse(line.slice(6))); }
        catch { /* 忽略无法解析的日志行 */ }
      }
    }
  } catch (error) {
    if ((error as Error).name !== "AbortError") {
      assistant.done = true;
      messages.value.push({ role: "system", text: error instanceof Error ? error.message : "请求失败" });
    } else {
      assistant.meta = "已停止";
      assistant.done = true;
    }
  } finally {
    running.value = false;
    if (!assistant.text && !assistant.tools?.length) {
      const index = messages.value.indexOf(assistant);
      if (index >= 0) messages.value.splice(index, 1);
    }
    scrollToBottom();
  }
}

onMounted(() => {
  void loadStatus();
  void loadModels();
});
</script>

<style lang="scss" scoped>
.claudePage {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  height: 100svh;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);

  .topbar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    .title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 15px;
      font-weight: 600;
    }

    .actions {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-inline-start: auto;

      .modelSelect { width: 240px; }
    }
  }

  .banner {
    padding: 10px 16px;
    font-size: 13px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    background: var(--el-fill-color-lighter);

    &.warn {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      color: var(--el-color-warning-dark-2);

      .inlineKey {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 280px;
        flex: 1;
        max-width: 420px;
      }
    }
    &.error { color: var(--el-color-danger); }
  }

  .chat {
    min-height: 0;
    overflow-y: auto;
    padding: 24px 16px;
    scrollbar-gutter: stable;

    .empty {
      max-width: 640px;
      margin: 8vh auto 0;
      color: var(--el-text-color-secondary);

      h2 { margin: 0 0 8px; color: var(--el-text-color-primary); font-size: 20px; }
      p { margin: 0 0 16px; font-size: 13px; line-height: 1.7; }
      ul { margin: 0; padding-inline-start: 18px; font-size: 13px; line-height: 2; }
    }

    .message {
      display: grid;
      grid-template-columns: 32px minmax(0, 1fr);
      gap: 12px;
      max-width: 820px;
      margin: 0 auto 20px;

      .avatar {
        display: grid;
        place-items: center;
        width: 32px;
        height: 32px;
        border-radius: 10px;
        font-size: 12px;
        font-weight: 600;
        color: var(--el-color-primary);
        background: var(--el-color-primary-light-9);
      }

      .body { min-width: 0; }

      .text {
        font-size: 14px;
        line-height: 1.75;
        white-space: pre-wrap;
        word-break: break-word;
      }

      .tools {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 8px;
      }

      .thinking {
        color: var(--el-text-color-secondary);
        font-size: 13px;
      }

      .meta {
        margin-top: 8px;
        color: var(--el-text-color-secondary);
        font-size: 12px;
      }

      &.user {
        .avatar { color: var(--el-color-success); background: var(--el-color-success-light-9); }
        .text { color: var(--el-text-color-regular); }
      }

      &.system {
        .avatar { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
        .text { color: var(--el-color-danger); font-size: 13px; }
      }
    }
  }

  .composer {
    padding: 12px 16px 16px;
    border-top: 1px solid var(--el-border-color-lighter);

    :deep(.el-textarea__inner) {
      max-width: 860px;
      margin: 0 auto;
    }

    .composerActions {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 12px;
      max-width: 860px;
      margin: 8px auto 0;

      .hint {
        margin-inline-end: auto;
        color: var(--el-text-color-secondary);
        font-size: 12px;
      }
    }
  }
}
</style>
