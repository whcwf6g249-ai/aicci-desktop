<template>
  <div class="codexPage">
    <header class="topbar">
      <el-button text :icon="IconArrowLeft" aria-label="返回首页" @click="router.push('/home')">返回</el-button>
      <div class="title">
        <span>Codex 编码台</span>
        <el-tag size="small" type="info" disable-transitions>内置 {{ status?.version ?? "" }}</el-tag>
      </div>
      <div class="actions">
        <el-select v-model="model" class="modelSelect" size="small" clearable filterable placeholder="使用默认模型" aria-label="选择模型">
          <el-option v-for="item in codexModels" :key="item.modelId" :label="item.label" :value="item.modelId" />
        </el-select>
        <el-button size="small" :disabled="running" @click="startNew">新会话</el-button>
      </div>
    </header>

    <div v-if="!status" class="banner">正在检查内置环境…</div>
    <div v-else-if="!status.available" class="banner error">
      {{ publicWeb ? "Codex 编码台需要本地执行环境，请在桌面客户端中使用。" : "未找到内置 Codex，请重新安装应用。" }}
    </div>
    <div v-else-if="!status.apiKeyConfigured" class="banner warn">
      <span>尚未配置 API 密钥，Codex 无法调用模型。</span>
      <div class="inlineKey">
        <el-input v-model="keyDraft" type="password" show-password size="small" placeholder="sk-..." aria-label="API 密钥" @keyup.enter="saveKey" />
        <el-button size="small" type="primary" :loading="savingKey" @click="saveKey">保存</el-button>
      </div>
    </div>

    <main ref="scrollEl" class="chat" aria-live="polite">
      <div v-if="!messages.length" class="empty">
        <h2>让 Codex 动手</h2>
        <p>它会在你的工作区读写文件、执行命令。所有请求通过统一密钥发往 {{ status?.baseUrl ?? "AICCI" }}。</p>
        <ul>
          <li>梳理这个项目的目录结构，说明各模块职责</li>
          <li>找出类型检查报错的原因并给出修复方案</li>
          <li>为当前画布新增一个节点插件骨架</li>
        </ul>
      </div>
      <article v-for="(item, index) in messages" :key="index" class="message" :class="item.role">
        <div class="avatar">{{ item.role === "user" ? "你" : item.role === "assistant" ? "CX" : "!" }}</div>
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
        placeholder="描述你想让 Codex 完成的任务。Enter 发送，Shift + Enter 换行。"
        aria-label="任务描述"
        @keydown="onKeydown" />
      <div class="composerActions">
        <span class="hint">工作区：本地项目目录 · 沙箱可写</span>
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
import { publicWeb } from "@/stores/multiTenant";

type CodexStatus = { available: boolean; version: string; apiKeyConfigured: boolean; baseUrl: string; defaultModel: string };
type Message = { role: "user" | "assistant" | "system"; text: string; tools?: string[]; meta?: string; done?: boolean };

const router = useRouter();
const status = shallowRef<CodexStatus | null>(null);
const messages = ref<Message[]>([]);
const input = ref("");
const running = ref(false);
const model = ref("");
const sessionId = ref("");
const scrollEl = ref<HTMLElement>();
const codexModels = ref<{ modelId: string; label: string }[]>([]);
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
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "保存失败");
  } finally {
    savingKey.value = false;
  }
}

async function loadStatus() {
  try {
    const response = await fetch("/api/codex", { headers: { "x-toonflow-workspace": "1" } });
    const body = await response.json();
    status.value = body?.data ?? null;
  } catch {
    status.value = { available: false, version: "", apiKeyConfigured: false, baseUrl: "", defaultModel: "" };
  }
}

async function loadModels() {
  try {
    const models = await http<{ providerId: string; modelId: string; label: string }[]>({ method: "GET", url: "/api/ai/models" });
    codexModels.value = models
      .filter(item => item.providerId.toLowerCase() === "aicci" && /codex|gpt|o[34]|sonnet/i.test(item.modelId))
      .map(item => ({ modelId: item.modelId, label: item.label }));
  } catch { codexModels.value = []; }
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

// ACT: 解析 Codex exec --json 的 JSONL 事件流。
function handleEvent(event: Record<string, unknown>) {
  const type = event.type;
  if (type === "thread.started") {
    if (typeof event.thread_id === "string") sessionId.value = event.thread_id;
    return;
  }
  if (type === "item.completed" || type === "item.updated") {
    const item = event.item as { type?: string; text?: string; command?: string; status?: string } | undefined;
    if (!item) return;
    let current = messages.value[messages.value.length - 1];
    if (!current || current.role !== "assistant" || current.done) {
      current = { role: "assistant", text: "", tools: [], done: false };
      messages.value.push(current);
    }
    if (item.type === "agent_message" || item.type === "assistant_message") {
      if (item.text) current.text += (current.text ? "\n\n" : "") + item.text;
    } else if (item.type === "command_execution") {
      (current.tools ??= []).push(`$ ${(item.command ?? "").slice(0, 80)}`);
    } else if (item.type === "file_change") {
      (current.tools ??= []).push("修改文件");
    } else if (item.type === "reasoning" && item.text) {
      (current.tools ??= []).push("推理");
    }
    scrollToBottom();
    return;
  }
  if (type === "turn.completed") {
    const current = messages.value[messages.value.length - 1];
    if (current?.role === "assistant") current.done = true;
    const usage = event.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    if (current && usage) {
      const tokens = (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0);
      current.meta = tokens ? `${tokens.toLocaleString()} tokens` : "";
    }
    scrollToBottom();
    return;
  }
  if (type === "turn.failed" || type === "error") {
    const message = typeof event.message === "string" ? event.message : typeof event.error === "string" ? event.error : "执行出错";
    messages.value.push({ role: "system", text: message });
    scrollToBottom();
  }
}

async function send() {
  const prompt = input.value.trim();
  if (!prompt || running.value) return;
  if (!ready.value) {
    ElMessage.warning(status.value?.apiKeyConfigured ? "内置 Codex 不可用" : "请先填写 API 密钥");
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
    const response = await fetch("/api/codex/run", {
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

<style scoped lang="scss">
.codexPage { display: flex; flex-direction: column; height: 100%; min-height: 0; padding: 0 20px 20px; box-sizing: border-box; }
.topbar { display: flex; align-items: center; gap: 12px; padding: 16px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.title { display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 600; }
.actions { margin-left: auto; display: flex; gap: 8px; }
.modelSelect { width: 200px; }
.banner { margin-top: 12px; padding: 12px 16px; border-radius: 8px; font-size: 13px; &.error { background: var(--el-color-error-light-9); color: var(--el-color-error-dark-2); } &.warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); } }
.inlineKey { display: flex; gap: 8px; margin-top: 8px; max-width: 420px; }
.chat { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 4px; }
.empty { max-width: 560px; margin: 48px auto; color: var(--el-text-color-secondary); h2 { color: var(--el-text-color-primary); font-size: 20px; margin-bottom: 12px; } ul { line-height: 1.9; } }
.message { display: flex; gap: 12px; margin-bottom: 16px; .avatar { flex: 0 0 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 600; background: var(--el-fill-color); } &.user .avatar { background: var(--el-color-primary-light-8); } .body { flex: 1; min-width: 0; } }
.tools { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
.text { white-space: pre-wrap; word-break: break-word; line-height: 1.7; }
.thinking { color: var(--el-text-color-secondary); font-style: italic; }
.meta { margin-top: 6px; font-size: 12px; color: var(--el-text-color-secondary); }
.composer { border-top: 1px solid var(--el-border-color-lighter); padding-top: 12px; }
.composerActions { display: flex; align-items: center; gap: 12px; margin-top: 8px; .hint { flex: 1; font-size: 12px; color: var(--el-text-color-secondary); } }
</style>
