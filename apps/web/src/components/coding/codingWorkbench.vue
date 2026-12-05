<template>
  <div class="codingDesk" :class="kind">
    <header class="deskHeader">
      <div class="headerLead">
        <button class="iconButton back" type="button" aria-label="返回首页" title="返回首页" @click="router.push('/home')">
          <icon-arrow-left :size="19" />
        </button>
        <div class="brand">
          <div class="brandIcon"><component :is="icon" :size="21" aria-hidden="true" /></div>
          <h1>{{ title }}<small>编码台</small></h1>
        </div>
      </div>
      <nav class="engines" aria-label="切换编码台">
        <button type="button" :aria-current="kind === 'codex' ? 'page' : undefined" :disabled="running" @click="router.push('/codex')">Codex</button>
        <button type="button" :aria-current="kind === 'claude' ? 'page' : undefined" :disabled="running" @click="router.push('/claude-code')">Claude Code</button>
      </nav>
      <div class="headerActions">
        <el-select v-model="model" class="modelSelect" filterable clearable :placeholder="status?.defaultModel || '默认模型'" :disabled="running" aria-label="选择编码模型">
          <el-option v-for="item in models" :key="item.modelId" :value="item.modelId" :label="item.label" />
        </el-select>
        <button type="button" class="textButton newSession" :disabled="running || !messages.length" @click="startNew">
          <icon-plus :size="17" /><span>新会话</span>
        </button>
        <button type="button" class="iconButton activityToggle" :aria-expanded="activityOpen" aria-controls="codingActivity" aria-label="切换运行面板" @click="activityOpen = !activityOpen">
          <icon-layout-sidebar-right :size="18" />
        </button>
      </div>
    </header>

    <div class="deskBody">
      <main class="conversation">
        <div ref="scrollEl" class="transcript" role="log" aria-label="编码对话">
          <div class="transcriptInner">
            <div v-if="!status" class="notice" role="status">正在检查 {{ title }} 运行环境…</div>
            <section v-else-if="status.missingGitBash" class="notice">
              <icon-alert-triangle :size="27" aria-hidden="true" />
              <h2>需要 Git for Windows</h2>
              <p>安装后点击「重新检查」，AICCI 会自动找到 Git Bash。</p>
              <div class="noticeActions">
                <a class="primaryButton" href="https://git-scm.com/downloads/win" target="_blank" rel="noopener noreferrer">下载 Git for Windows</a>
                <button type="button" class="textButton" :disabled="checking" @click="refresh(true)"><icon-refresh :size="16" />重新检查</button>
              </div>
            </section>
            <section v-else-if="!status.available" class="notice">
              <icon-alert-triangle :size="27" aria-hidden="true" />
              <h2>{{ title }} 暂不可用</h2>
              <p>{{ status.binaryPath || '未获取到内置运行时，请重新检查环境。' }}</p>
              <button type="button" class="textButton" :disabled="checking" @click="refresh(true)"><icon-refresh :size="16" />重新检查</button>
            </section>
            <section v-else-if="!status.apiKeyConfigured" class="notice">
              <icon-key :size="27" aria-hidden="true" />
              <h2>配置统一 API 密钥</h2>
              <p>保存后即可在 {{ title }} 中选择模型并开始会话。</p>
              <form class="keyForm" @submit.prevent="saveKey">
                <el-input v-model="keyDraft" type="password" showPassword placeholder="输入 AICCI 密钥" autocomplete="off" aria-label="统一 API 密钥" />
                <el-button type="primary" nativeType="submit" :loading="savingKey" :disabled="!keyDraft.trim()">保存</el-button>
              </form>
            </section>
            <section v-else-if="!messages.length" class="welcome">
              <div class="welcomeIcon"><component :is="icon" :size="34" stroke="1.45" aria-hidden="true" /></div>
              <h2>{{ headline }}</h2>
              <p>{{ description }}</p>
              <div class="presets" aria-label="任务示例">
                <button v-for="item in suggestions" :key="item.title" type="button" @click="applySuggestion(item.prompt)">
                  <component :is="item.icon" :size="18" aria-hidden="true" />
                  <span><strong>{{ item.title }}</strong><small>{{ item.detail }}</small></span>
                  <icon-arrow-up-right :size="15" aria-hidden="true" />
                </button>
              </div>
            </section>
            <article v-for="message in messages" :key="message.id" class="turn" :class="message.role">
              <header>
                <span v-if="message.role === 'assistant'" class="turnIcon"><component :is="icon" :size="15" /></span>
                <strong>{{ message.role === 'user' ? "你" : message.role === 'assistant' ? title : "运行消息" }}</strong>
                <button v-if="message.text" class="iconButton copy" type="button" aria-label="复制消息" title="复制消息" @click="copyText(message.text, '已复制消息')"><icon-copy :size="15" /></button>
              </header>
              <p v-if="message.role !== 'assistant'" class="plainMessage">{{ message.text }}</p>
              <template v-else>
                <details v-if="message.thinking" class="thinking"><summary>思考过程</summary><p>{{ message.thinking }}</p></details>
                <messageMarkdown v-if="message.text" :content="message.text" :streaming="message.streaming" />
                <p v-else-if="message.streaming" class="working" role="status"><span />正在处理…</p>
                <div v-if="message.error" class="turnError">
                  <icon-alert-triangle :size="16" /><span>{{ message.error }}</span>
                  <button type="button" :disabled="running" @click="retry(message)">重试</button>
                </div>
                <p v-if="message.meta" class="turnMeta">{{ message.meta }}</p>
              </template>
            </article>
          </div>
        </div>

        <footer class="compose">
          <form class="inputCard" @submit.prevent="send">
            <el-input ref="inputEl" v-model="input" type="textarea" :autosize="{ minRows: 2, maxRows: 7 }" resize="none"
              :disabled="running || !ready" :placeholder="placeholder" aria-label="任务描述" @keydown="onKeydown" />
            <div class="inputActions">
              <span><icon-folder :size="15" aria-hidden="true" />{{ workspaceLabel }}</span>
              <small v-if="ready && !running">↵ 发送 · Shift + ↵ 换行</small>
              <button v-if="running" type="button" class="primaryButton" @click="stop"><icon-player-stop :size="16" />停止</button>
              <button v-else type="submit" class="primaryButton" :disabled="!ready || !input.trim()"><icon-arrow-up :size="16" />发送</button>
            </div>
          </form>
        </footer>
      </main>

      <button v-if="activityOpen" class="activityBackdrop" type="button" aria-label="关闭运行面板" @click="activityOpen = false" />
      <aside id="codingActivity" class="activityPane" :class="{ open: activityOpen }" aria-label="运行面板">
        <section class="runtime">
          <header><h2>运行环境</h2><button type="button" class="iconButton" :disabled="checking" aria-label="重新检查环境" title="重新检查环境" @click="refresh(true)"><icon-refresh :size="17" /></button></header>
          <div class="health" :class="healthTone"><span />{{ healthTitle }}</div>
          <dl>
            <div><dt>工作区</dt><dd :title="workspacePath">{{ workspaceLabel }}<button v-if="workspacePath" class="copyPath" type="button" title="复制工作区路径" aria-label="复制工作区路径" @click="copyText(workspacePath, '已复制工作区路径')"><icon-copy :size="14" /></button></dd></div>
            <div><dt>运行时</dt><dd>{{ status?.version ? `v${status.version}` : "—" }}<span v-if="status?.platform"> · {{ status.platform }}</span></dd></div>
            <div v-if="sessionTokens"><dt>会话用量</dt><dd>{{ sessionTokens.toLocaleString() }} tokens</dd></div>
          </dl>
        </section>
        <section class="activity">
          <header><h2>工具活动</h2><span v-if="activity.length">{{ activity.length }}</span></header>
          <p v-if="!activity.length" class="activityEmpty">读取文件、执行命令和修改代码时，活动会出现在这里。</p>
          <ol v-else>
            <li v-for="tool in activity" :key="tool.key" :class="tool.status">
              <span class="toolDot" aria-hidden="true" />
              <div>
                <button v-if="tool.detail" type="button" class="toolName" :aria-expanded="expanded.has(tool.key)" @click="toggleDetail(tool.key)">
                  <span>{{ tool.label }}</span><icon-chevron-down :size="14" />
                </button>
                <strong v-else>{{ tool.label }}</strong>
                <small v-if="tool.status">{{ toolStatus[tool.status] }}</small>
                <pre v-if="tool.detail && expanded.has(tool.key)">{{ tool.detail }}</pre>
              </div>
            </li>
          </ol>
        </section>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, type Component } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import {
  IconAlertCircle, IconAlertTriangle, IconArrowUp, IconCode, IconTerminal2, IconWand,
} from "@tabler/icons-vue";
import http from "@/lib/http";
import messageMarkdown from "@/components/messageMarkdown.vue";
import { saveSettings } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import { readEventStream, type CodingEvent } from "@/lib/codingStream";

type Status = {
  available: boolean;
  missingGitBash?: boolean;
  version: string;
  apiKeyConfigured: boolean;
  baseUrl: string;
  defaultModel: string;
  binaryPath?: string;
  directory?: string;
  runtime?: string;
  permissionMode?: string;
  platform?: string;
};

type ToolTrace = { id?: string; label: string; detail?: string; status?: "running" | "done" | "error" };
type Message = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  thinking?: string;
  tools?: ToolTrace[];
  error?: string;
  meta?: string;
  streaming?: boolean;
};

const props = defineProps<{
  kind: "claude" | "codex";
  title: string;
  endpoint: string;
  headline: string;
  description: string;
  placeholder: string;
  modelPattern: RegExp;
  normalize: (event: Record<string, unknown>) => CodingEvent[];
}>();

const router = useRouter();
const workspace = useWorkspaceStore();
const status = shallowRef<Status | null>(null);
const messages = ref<Message[]>([]);
const input = ref("");
const running = ref(false);
const checking = ref(false);
const savingKey = ref(false);
const keyDraft = ref("");
const model = ref("");
const sessionId = ref("");
const sessionTokens = ref(0);
const models = ref<{ modelId: string; label: string }[]>([]);
const expanded = ref(new Set<string>());
const scrollEl = ref<HTMLElement>();
const inputEl = ref<{ focus?: () => void; textarea?: HTMLTextAreaElement }>();
const activityOpen = ref(false);
let controller: AbortController | undefined;
let sessionDirectory: string | undefined;

const icon = computed<Component>(() => (props.kind === "claude" ? IconTerminal2 : IconCode));
const ready = computed(() => status.value?.available === true && status.value?.apiKeyConfigured === true);
const workspacePath = computed(() => workspace.project?.directory || "");
const workspaceLabel = computed(() => workspacePath.value.split(/[\\/]/).filter(Boolean).at(-1) || "应用工作区");
const activity = computed(() => messages.value.flatMap(message => (message.tools ?? []).map((tool, index) => ({
  ...tool, key: `${message.id}:${tool.id ?? index}`,
}))));
const toolStatus = { running: "执行中", done: "完成", error: "失败" };
const healthTone = computed(() => {
  if (!status.value) return "pending";
  if (!status.value.available) return "error";
  if (!status.value.apiKeyConfigured) return "warn";
  return "ok";
});
const healthTitle = computed(() => {
  if (!status.value) return "正在检查";
  if (status.value.missingGitBash) return "缺少 Git Bash";
  if (!status.value.available) return "环境缺失";
  if (!status.value.apiKeyConfigured) return "等待密钥";
  return "环境就绪";
});
const suggestions = computed(() => {
  if (props.kind === "claude") {
    return [
      { icon: IconWand, title: "梳理项目结构", detail: "说明各模块职责与依赖", prompt: "梳理当前项目的目录结构，说明各模块的职责和主要依赖关系。" },
      { icon: IconAlertCircle, title: "定位类型报错", detail: "找出原因并给出修复方案", prompt: "检查当前项目的类型检查报错，找出根因并给出具体修复方案。" },
      { icon: IconCode, title: "补一个节点骨架", detail: "按现有规范生成插件目录", prompt: "参考现有节点插件的写法，为一个新节点生成最小可运行的骨架代码。" },
    ];
  }
  return [
    { icon: IconWand, title: "读懂这个项目", detail: "生成架构速览与入口说明", prompt: "阅读当前项目，给出架构速览：入口、核心模块、数据流和扩展点。" },
    { icon: IconAlertCircle, title: "修复失败构建", detail: "复现并定位构建错误", prompt: "运行构建并修复报错，说明每一处修改的原因。" },
    { icon: IconCode, title: "实现一个小功能", detail: "先给方案再动代码", prompt: "先给出实现方案，再为当前项目添加一个可验证的小功能。" },
  ];
});

function scrollToBottom(force = false) {
  nextTick(() => {
    const element = scrollEl.value;
    if (!element) return;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 160;
    if (force || nearBottom) element.scrollTop = element.scrollHeight;
  });
}

async function loadStatus() {
  try {
    const response = await fetch(props.endpoint, { headers: { "x-toonflow-workspace": "1" } });
    const body = await response.json();
    if (!response.ok || !body?.data) throw new Error(body?.message || "无法检查运行环境");
    status.value = body.data;
  } catch {
    status.value = { available: false, version: "", apiKeyConfigured: false, baseUrl: "", defaultModel: "", platform: "" };
  }
}

async function loadModels() {
  try {
    const list = await http<{ providerId: string; modelId: string; label: string }[]>({ method: "GET", url: "/api/ai/models" });
    models.value = list
      .filter(item => item.providerId.toLowerCase() === "aicci" && props.modelPattern.test(item.modelId))
      .map(item => ({ modelId: item.modelId, label: item.label }));
  } catch {
    models.value = [];
  }
}

async function refresh(notify = false) {
  if (checking.value) return;
  checking.value = true;
  try {
    await Promise.all([loadStatus(), loadModels()]);
    if (notify) {
      if (status.value?.available && status.value.apiKeyConfigured) ElMessage.success("环境正常");
      else if (status.value?.available) ElMessage.warning("环境正常，但还没有配置密钥");
      else if (status.value?.missingGitBash) ElMessage.warning("未找到 Git Bash，请安装后重新检查");
      else ElMessage.error(`未找到内置 ${props.title}`);
    }
  } finally {
    checking.value = false;
  }
}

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

function startNew() {
  if (running.value) return;
  messages.value = [];
  expanded.value.clear();
  sessionId.value = "";
  sessionTokens.value = 0;
  void nextTick(() => inputEl.value?.focus?.());
}

function stop() {
  controller?.abort();
}

function onKeydown(event: Event | KeyboardEvent) {
  if (!(event instanceof KeyboardEvent)) return;
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  void send();
}

function applySuggestion(prompt: string) {
  input.value = prompt;
  void nextTick(() => inputEl.value?.focus?.());
}

async function copyText(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success(message);
  } catch {
    ElMessage.warning("复制失败，请手动选择文本");
  }
}

function toggleDetail(key: string) {
  if (expanded.value.has(key)) expanded.value.delete(key);
  else expanded.value.add(key);
}

async function retry(message: Message) {
  if (running.value) return;
  const index = messages.value.indexOf(message);
  const previous = messages.value.slice(0, index).reverse().find(item => item.role === "user");
  if (!previous) return;
  messages.value = messages.value.slice(0, messages.value.indexOf(previous));
  input.value = previous.text;
  await send();
}

function applyEvents(target: Message, events: CodingEvent[]) {
  for (const event of events) {
    if (event.type === "text") target.text += (target.text ? "\n\n" : "") + event.text;
    else if (event.type === "thinking") target.thinking = (target.thinking ? `${target.thinking} ` : "") + event.text;
    else if (event.type === "tool") {
      const existing = event.id ? target.tools?.find(item => item.id === event.id) : undefined;
      if (existing && event.id) Object.assign(existing, { label: event.label, detail: event.detail ?? existing.detail, status: event.status });
      else (target.tools ??= []).push({ id: event.id, label: event.label, detail: event.detail, status: event.status });
    } else if (event.type === "error") {
      if (!target.error || event.fatal) target.error = event.message;
      if (event.fatal) target.streaming = false;
    } else if (event.type === "usage") {
      if (event.tokens) sessionTokens.value += event.tokens;
    } else if (event.type === "meta") {
      target.meta = event.text;
    } else if (event.type === "session") {
      sessionId.value = event.id;
    } else if (event.type === "done") {
      target.streaming = false;
    }
  }
  scrollToBottom();
}

async function send() {
  const prompt = input.value.trim();
  if (!prompt || running.value || !ready.value) return;
  input.value = "";
  const user: Message = { id: crypto.randomUUID(), role: "user", text: prompt };
  const directory = workspace.project?.directory;
  if (sessionDirectory !== directory) {
    sessionId.value = "";
    sessionDirectory = directory;
  }
  const assistant = reactive<Message>({ id: crypto.randomUUID(), role: "assistant", text: "", tools: [], streaming: true });
  messages.value.push(user, assistant);
  running.value = true;
  scrollToBottom(true);

  const request = new AbortController();
  controller = request;
  try {
    const response = await fetch(`${props.endpoint}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ prompt, sessionId: sessionId.value || undefined, model: model.value || undefined, cwd: directory }),
      signal: request.signal,
    });
    for await (const raw of readEventStream(response, request.signal)) {
      applyEvents(assistant, props.normalize(raw));
    }
    if (assistant.streaming) {
      assistant.streaming = false;
      // ACT: 已有具体错误时不要用兜底文案覆盖，否则用户看不到真正的失败原因。
      if (!assistant.error) assistant.error = "连接已中断，请重试";
    }
  } catch (error) {
    assistant.streaming = false;
    if (request.signal.aborted) assistant.meta = "已停止";
    else assistant.error = error instanceof Error ? error.message : "请求失败";
  } finally {
    controller = undefined;
    running.value = false;
    if (!assistant.text && !assistant.tools?.length && !assistant.error && !assistant.meta) {
      messages.value = messages.value.filter(item => item !== assistant);
    }
    scrollToBottom();
  }
}

onMounted(() => {
  void refresh();
});
onUnmounted(stop);
</script>

<style scoped lang="scss">
.codingDesk {
  --desk: #101520;
  --pane: #151d2c;
  --soft: #1b2637;
  --stroke: #2b384c;
  --ink: #ecf2ff;
  --muted: #a7b6ce;
  --accent: #a8ead7;
  --onAccent: #142a29;
  --danger: #ffadab;
  display: grid;
  grid-template-rows: max-content minmax(0, 1fr);
  height: 100%;
  min-height: 0;
  color: var(--ink);
  background: var(--desk);
  font: 14px/1.6 "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;

  &.claude {
    --desk: #fcf8f3;
    --pane: #f4ece3;
    --soft: #eee0d5;
    --stroke: #d9c9bd;
    --ink: #352725;
    --muted: #6c534c;
    --accent: #9a4534;
    --onAccent: #fff8f4;
    --danger: #9b352b;
  }

  :deep(.el-select), :deep(.el-input), :deep(.el-textarea) {
    --el-fill-color-blank: var(--pane);
    --el-text-color-regular: var(--ink);
    --el-text-color-placeholder: var(--muted);
    --el-border-color: var(--stroke);
    --el-border-color-hover: var(--muted);
    --el-color-primary: var(--accent);
    --el-disabled-bg-color: transparent;
    --el-disabled-text-color: var(--muted);
    --el-input-text-color: var(--ink);
  }

  button { font: inherit; cursor: pointer; }
  button:disabled { cursor: default; opacity: .48; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }

  .deskHeader {
    display: grid; grid-template-columns: 1fr auto 1fr; align-items: center;
    min-height: 65px; padding: 0 22px; gap: 20px; border-bottom: 1px solid var(--stroke);
    .headerLead, .brand, .headerActions { display: flex; align-items: center; gap: 12px; }
    .headerActions { justify-content: flex-end; min-width: 0; }
    .brandIcon, .turnIcon { display: grid; place-items: center; flex: none; color: var(--accent); background: var(--soft); border: 1px solid var(--stroke); border-radius: 10px; }
    .brandIcon { width: 36px; height: 36px; }
    h1 { display: flex; gap: 10px; align-items: baseline; margin: 0; font-size: 16px; white-space: nowrap; }
    h1 small { color: var(--muted); font-size: 11px; font-weight: 500; }
    .engines { display: flex; gap: 3px; padding: 3px; background: var(--pane); border: 1px solid var(--stroke); border-radius: 9px; }
    .engines button { border: 0; border-radius: 6px; padding: 4px 11px; background: transparent; color: var(--muted); white-space: nowrap; }
    .engines button[aria-current] { background: var(--soft); color: var(--ink); font-weight: 650; }
    .modelSelect { width: min(190px, 16vw); min-width: 105px; }
  }

  .iconButton, .textButton, .primaryButton {
    display: inline-flex; align-items: center; justify-content: center; gap: 7px; border: 1px solid var(--stroke);
    border-radius: 8px; background: transparent; color: var(--ink); white-space: nowrap;
  }
  .iconButton { width: 34px; height: 34px; padding: 0; color: var(--muted); }
  .textButton, .primaryButton { min-height: 34px; padding: 5px 11px; }
  .iconButton:hover:not(:disabled), .textButton:hover:not(:disabled) { background: var(--soft); color: var(--ink); }
  .primaryButton { border-color: transparent; background: var(--accent); color: var(--onAccent); font-weight: 700; }
  .activityToggle, .activityBackdrop { display: none; }

  .deskBody { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 304px; min-height: 0; }
  .conversation { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-height: 0; }
  .transcript { overflow: auto; scrollbar-gutter: stable; }
  .transcriptInner { display: flex; flex-direction: column; width: min(780px, 100%); min-height: 100%; margin: auto; padding: 32px clamp(16px, 4vw, 40px); box-sizing: border-box; }
  .notice, .welcome { margin: auto 0; padding: 18px 0; }
  .notice { padding: 22px; border: 1px solid var(--stroke); border-radius: 14px; background: var(--pane); }
  .notice > svg, .welcomeIcon { color: var(--accent); }
  .notice h2 { margin: 6px 0; font-size: 20px; }
  .notice p, .welcome p { color: var(--muted); overflow-wrap: anywhere; }
  .noticeActions { display: flex; flex-wrap: wrap; gap: 10px; }
  .noticeActions a { box-sizing: border-box; text-decoration: none; }
  .noticeActions a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .keyForm { display: flex; align-items: center; gap: 10px; max-width: 470px; }
  .welcomeIcon { display: grid; place-items: center; height: 63px; width: 63px; margin-bottom: 19px; background: var(--pane); border: 1px solid var(--stroke); border-radius: 15px; }
  .welcome h2 { font-size: clamp(25px, 3.4vw, 43px); line-height: 1.22; letter-spacing: -.04em; margin: 0; font-weight: 720; }
  &.claude .welcome h2 { font-family: "Songti SC", "Noto Serif CJK SC", Georgia, serif; letter-spacing: -.05em; font-weight: 700; }
  .welcome p { max-width: 46ch; margin: 12px 0 23px; }

  .presets { display: grid; gap: 8px; max-width: 550px; }
  .presets button { display: grid; grid-template-columns: 20px 1fr 16px; align-items: center; gap: 11px; text-align: left; padding: 10px 13px; color: var(--ink); border: 1px solid var(--stroke); border-radius: 9px; background: var(--pane); }
  .presets button:hover { background: var(--soft); border-color: var(--muted); }
  .presets svg { color: var(--accent); }
  .presets small { display: block; color: var(--muted); font-size: 12px; }

  .turn { min-width: 0; padding: 14px 0 23px; overflow-wrap: anywhere; }
  .turn + .turn { border-top: 1px solid var(--stroke); }
  .turn header { display: flex; align-items: center; gap: 9px; min-height: 34px; margin-bottom: 7px; }
  .turn header strong { font-size: 13px; }
  .turnIcon { height: 25px; width: 25px; border-radius: 7px; }
  .turn .copy { margin-left: auto; height: 28px; width: 28px; border-color: transparent; }
  .turn :deep(.messageMarkdown) {
    --el-bg-color: var(--desk);
    --el-text-color-primary: var(--ink);
    --el-text-color-secondary: var(--muted);
    --el-fill-color-light: var(--pane);
    --el-border-color-lighter: var(--stroke);
    --el-color-primary: var(--accent);
  }
  .plainMessage, .thinking p { margin: 0; white-space: pre-wrap; }
  .user .plainMessage { padding: 10px 13px; border-radius: 9px; background: var(--pane); border: 1px solid var(--stroke); }
  .turnMeta, .working, .thinking { color: var(--muted); font-size: 12px; }
  .thinking { padding: 6px 0; }
  .thinking summary { cursor: pointer; }
  .working span, .health > span, .toolDot { display: inline-block; width: 7px; height: 7px; flex: none; border-radius: 50%; background: currentColor; }
  .working span { margin-right: 6px; color: var(--accent); animation: blink 1.3s ease-in-out infinite; }
  .turnError { display: flex; align-items: start; gap: 8px; padding: 10px; border: 1px solid var(--stroke); border-radius: 8px; color: var(--danger); background: var(--pane); }
  .turnError > span { flex: 1; }
  .turnError button { border: 0; background: transparent; color: inherit; text-decoration: underline; flex: none; }

  .compose { padding: 8px 20px 20px; }
  .inputCard { display: grid; gap: 9px; max-width: 705px; margin: 0 auto; padding: 10px 11px 8px; border: 1px solid var(--stroke); border-radius: 12px; background: var(--pane); }
  .inputCard:focus-within { border-color: var(--accent); }
  .inputCard :deep(textarea) { padding: 4px 2px; box-shadow: none; }
  .inputActions { display: flex; align-items: center; gap: 11px; }
  .inputActions > span { display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--muted); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .inputActions small { margin-left: auto; color: var(--muted); }
  .inputActions .primaryButton { margin-left: auto; }

  .activityPane { display: grid; grid-template-rows: auto minmax(0, 1fr); min-height: 0; border-left: 1px solid var(--stroke); background: var(--pane); }
  .activityPane section { padding: 16px 16px 17px; }
  .activityPane header { display: flex; align-items: center; justify-content: space-between; height: 30px; margin-bottom: 8px; }
  .activityPane h2 { font-size: 13px; margin: 0; }
  .activityPane header > span, .activityEmpty { color: var(--muted); font-size: 12px; }
  .health { display: flex; gap: 7px; align-items: center; color: var(--muted); margin-bottom: 8px; font-size: 12px; }
  .health.ok { color: var(--accent); }
  .health.error { color: var(--danger); }
  .runtime dl { margin: 0; }
  .runtime dl > div { display: grid; grid-template-columns: 54px minmax(0, 1fr); gap: 8px; padding: 4px 0; font-size: 12px; }
  .runtime dt { color: var(--muted); }
  .runtime dd { display: flex; align-items: center; gap: 6px; margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .copyPath { border: 0; background: transparent; color: var(--muted); padding: 0; line-height: 1; }
  .activity { overflow: auto; border-top: 1px solid var(--stroke); }
  .activity ol { list-style: none; margin: 0; padding: 0; }
  .activity li { display: flex; align-items: start; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--stroke); }
  .activity li > div { flex: 1; min-width: 0; }
  .toolDot { margin-top: 7px; color: var(--muted); }
  li.done .toolDot, li.running .toolDot { color: var(--accent); }
  li.error .toolDot { color: var(--danger); }
  .activity li small { display: block; color: var(--muted); }
  .toolName { display: flex; justify-content: space-between; gap: 4px; width: 100%; padding: 0; border: 0; background: transparent; color: var(--ink); text-align: left; }
  .toolName span, .activity li strong { overflow-wrap: anywhere; }
  .toolName svg { flex: none; }
  .activity pre { margin: 5px 0; padding: 7px; max-height: 160px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--desk); border: 1px solid var(--stroke); border-radius: 6px; font-size: 11px; }
}

@keyframes blink { 50% { opacity: .38; } }

@media (max-width: 880px) {
  .codingDesk {
    .deskBody { grid-template-columns: minmax(0, 1fr); }
    .activityToggle { display: inline-flex; }
    .activityPane { display: none; position: absolute; inset: 0 0 0 auto; width: min(304px, 90vw); z-index: 3; }
    .activityPane.open { display: grid; }
    .activityBackdrop { display: block; position: absolute; inset: 0; background: #13152373; border: 0; z-index: 2; }
    .deskHeader { padding: 0 10px; gap: 6px; }
    .deskHeader .headerLead, .deskHeader .headerActions, .deskHeader .brand { gap: 6px; }
  }
}
@media (max-width: 570px) {
  .codingDesk {
    .deskHeader { grid-template-columns: minmax(0, 1fr) auto; row-gap: 0; padding: 7px 10px; }
    .deskHeader .engines { grid-column: 1 / -1; justify-self: stretch; margin-top: 5px; }
    .engines button { flex: 1; }
    .deskHeader .headerActions { grid-column: 2; grid-row: 1; }
    .deskHeader .brand small, .deskHeader .newSession span, .inputActions small { display: none; }
    .deskHeader .modelSelect { min-width: 88px; width: 110px; }
    .deskHeader .brandIcon { display: none; }
    .compose { padding: 8px 10px 10px; }
  }
}
@media (prefers-reduced-motion: reduce) { .codingDesk .working span { animation: none; } }
</style>
