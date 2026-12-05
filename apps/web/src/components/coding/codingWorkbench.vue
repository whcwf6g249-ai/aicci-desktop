<template>
  <div class="workbench" :style="{ '--coding-accent': accent }">
    <div class="atmosphere" aria-hidden="true">
      <span class="glow glowA" />
      <span class="glow glowB" />
      <span class="grid" />
    </div>

    <aside class="rail" aria-label="编码台信息">
      <div class="brand">
        <div class="brandMark">
          <component :is="icon" :size="20" aria-hidden="true" />
        </div>
        <div class="brandText">
          <strong>{{ title }}</strong>
          <span>LOCAL CODING AGENT</span>
        </div>
      </div>

      <div class="health" :class="healthTone">
        <span class="pulse" aria-hidden="true" />
        <div>
          <b>{{ healthTitle }}</b>
          <small>{{ healthDetail }}</small>
        </div>
      </div>

      <section class="railBlock">
        <h3>工作区</h3>
        <div class="workspace" :title="workspaceHint">
          <icon-folder :size="15" aria-hidden="true" />
          <span>{{ workspaceLabel }}</span>
          <em>自动定位</em>
        </div>
      </section>

      <section class="railBlock">
        <h3>它能做什么</h3>
        <ul class="abilities">
          <li v-for="item in abilities" :key="item.label">
            <span class="abilityIcon"><component :is="item.icon" :size="14" aria-hidden="true" /></span>
            <div><b>{{ item.label }}</b><small>{{ item.detail }}</small></div>
          </li>
        </ul>
      </section>

      <section class="railBlock facts">
        <h3>本次会话</h3>
        <div class="fact"><span>模型</span><b>{{ model || status?.defaultModel || "默认" }}</b></div>
        <div class="fact"><span>密钥</span><b :class="{ ok: status?.apiKeyConfigured }">{{ status?.apiKeyConfigured ? "已配置" : "未配置" }}</b></div>
        <div class="fact"><span>Tokens</span><b>{{ sessionTokens ? sessionTokens.toLocaleString() : "—" }}</b></div>
      </section>

      <footer class="railFoot">
        <button type="button" class="ghostButton" :disabled="checking" @click="refresh(true)">
          <icon-refresh :size="14" aria-hidden="true" />
          {{ checking ? "检查中…" : "重新检查环境" }}
        </button>
        <button v-if="!status?.apiKeyConfigured" type="button" class="ghostButton accent" @click="focusKey">
          <icon-key :size="14" aria-hidden="true" />
          配置统一密钥
        </button>
      </footer>
    </aside>

    <main class="stage">
      <header class="topbar">
        <div class="crumbs">
          <span class="crumbMuted">编码台</span>
          <icon-chevron-right :size="13" aria-hidden="true" />
          <span>{{ title }}</span>
          <em v-if="status?.version">v{{ status.version }}</em>
        </div>
        <div class="topActions">
          <el-select v-model="model" class="modelSelect" size="small" clearable filterable :placeholder="'默认模型'" aria-label="选择模型">
            <el-option v-for="item in models" :key="item.modelId" :label="item.label" :value="item.modelId">
              <span class="modelOption">{{ item.label }}</span>
              <small>{{ item.modelId }}</small>
            </el-option>
          </el-select>
          <el-button size="small" :disabled="running" @click="startNew">
            <icon-plus :size="14" aria-hidden="true" />
            <span class="btnText">新会话</span>
          </el-button>
        </div>
      </header>

      <div ref="scrollEl" class="stream" role="log" aria-live="polite" aria-label="编码对话">
        <div v-if="!status" class="centerState">
          <span class="spinner" aria-hidden="true" />
          <p>正在探测内置环境…</p>
        </div>

        <div v-else-if="!status.available" class="faultCard">
          <div class="faultIcon"><icon-alert-triangle :size="22" aria-hidden="true" /></div>
          <div class="faultBody">
            <h2>内置 {{ title }} 未就绪</h2>
            <p>发行包内没有找到可执行的 {{ title }}。通常是安装包不完整，或当前平台不在支持列表。</p>
            <dl>
              <div><dt>探测路径</dt><dd>{{ status.binaryPath || "—" }}</dd></div>
              <div><dt>运行平台</dt><dd>{{ status.platform || "—" }}</dd></div>
            </dl>
            <div class="faultActions">
              <el-button size="small" :loading="checking" @click="refresh(true)">重新检查</el-button>
              <el-button size="small" type="primary" @click="router.push('/home')">返回首页</el-button>
            </div>
          </div>
        </div>

        <div v-else-if="!status.apiKeyConfigured" class="keyCard">
          <div class="keyBadge"><icon-key :size="20" aria-hidden="true" /></div>
          <div class="keyBody">
            <h2>先填入统一密钥</h2>
            <p>{{ title }} 通过 AICCI 网关调用模型，只需要一次密钥，全站模型通用。</p>
            <div class="keyForm">
              <el-input ref="keyInput" v-model="keyDraft" type="password" showPassword size="large" placeholder="sk-..." aria-label="统一 API 密钥" @keyup.enter="saveKey" />
              <el-button type="primary" size="large" :loading="savingKey" :disabled="!keyDraft.trim()" @click="saveKey">保存并开始</el-button>
            </div>
            <small class="keyHint">密钥只保存在本机设置中，不会写入对话记录。</small>
          </div>
        </div>

        <template v-else>
          <div v-if="!messages.length" class="hero">
            <div class="heroEyebrow">{{ kicker }}</div>
            <h1>{{ headline }}</h1>
            <p>{{ description }}</p>
            <div class="suggestions">
              <button v-for="item in suggestions" :key="item.title" type="button" class="suggestion" @click="applySuggestion(item.prompt)">
                <span class="suggestionIcon"><component :is="item.icon" :size="16" aria-hidden="true" /></span>
                <b>{{ item.title }}</b>
                <small>{{ item.detail }}</small>
                <icon-arrow-up-right :size="14" class="suggestionArrow" aria-hidden="true" />
              </button>
            </div>
            <div class="heroMeta">
              <span><icon-shield-check :size="13" aria-hidden="true" /> 只在本机工作区执行</span>
              <span><icon-coin :size="13" aria-hidden="true" /> 按实际模型用量计费</span>
            </div>
          </div>

          <div v-for="message in messages" :key="message.id" class="turn" :class="message.role">
            <div v-if="message.role === 'user'" class="userRow">
              <div class="userBubble">{{ message.text }}</div>
            </div>

            <div v-else-if="message.role === 'system'" class="systemRow">
              <div class="systemCard">
                <icon-alert-circle :size="15" aria-hidden="true" />
                <pre>{{ message.text }}</pre>
                <button type="button" aria-label="复制错误" @click="copyText(message.text, '已复制')"><icon-copy :size="13" /></button>
              </div>
            </div>

            <div v-else class="agentRow">
              <div class="agentMark">{{ mark }}</div>
              <div class="agentBody">
                <div v-if="message.tools?.length || message.thinking" class="trace">
                  <div v-if="message.thinking" class="traceLine thinking">
                    <span class="traceDot" aria-hidden="true" />
                    <span>{{ message.thinking }}</span>
                  </div>
                  <div v-for="(tool, index) in message.tools" :key="index" class="traceLine" :class="tool.status">
                    <span class="traceDot" aria-hidden="true" />
                    <div class="traceText">
                      <b>{{ tool.label }}</b>
                      <button v-if="tool.detail" type="button" class="traceToggle" @click="toggleDetail(message.id, index)">
                        {{ expanded.has(`${message.id}:${index}`) ? "收起" : "详情" }}
                      </button>
                      <pre v-if="tool.detail && expanded.has(`${message.id}:${index}`)" class="traceDetail">{{ tool.detail }}</pre>
                    </div>
                  </div>
                </div>

                <messageMarkdown v-if="message.text" :content="message.text" :streaming="message.streaming" />
                <div v-else-if="message.streaming" class="typing" aria-label="正在生成">
                  <span /><span /><span />
                </div>

                <div v-if="message.error" class="inlineError">
                  <icon-alert-triangle :size="14" aria-hidden="true" />
                  <span>{{ message.error }}</span>
                  <button type="button" @click="retry(message)">重试</button>
                </div>

                <div v-if="message.meta || message.error" class="turnMeta">
                  <span v-if="message.meta">{{ message.meta }}</span>
                  <span v-if="message.error">已中断</span>
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>

      <footer class="composer" :class="{ disabled: !ready }">
        <div class="composerBox">
          <div class="composerTop">
            <span class="composerLabel"><icon-command :size="13" aria-hidden="true" /> 描述任务</span>
            <span class="composerHint">Enter 发送 · Shift + Enter 换行</span>
          </div>
          <el-input
            ref="inputEl"
            v-model="input"
            type="textarea"
            :autosize="{ minRows: 2, maxRows: 10 }"
            resize="none"
            :disabled="running || !ready"
            :placeholder="placeholder"
            aria-label="任务描述"
            @keydown="onKeydown" />
          <div class="composerBottom">
            <div class="chips">
              <span class="chip"><icon-folder :size="12" aria-hidden="true" /> {{ workspaceLabel }}</span>
              <span v-if="status?.permissionMode && status.permissionMode !== 'default'" class="chip"><icon-lock-open :size="12" aria-hidden="true" /> 自动批准编辑</span>
            </div>
            <el-button v-if="running" class="sendButton stop" circle :aria-label="'停止'" @click="stop">
              <span class="stopSquare" aria-hidden="true" />
            </el-button>
            <el-button v-else class="sendButton" type="primary" circle :disabled="!input.trim() || !ready" aria-label="发送" @click="send">
              <icon-arrow-up :size="18" aria-hidden="true" />
            </el-button>
          </div>
        </div>
        <p class="disclaimer">{{ disclaimer }}</p>
      </footer>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, type Component } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import {
  IconAlertCircle, IconAlertTriangle, IconArrowUp, IconArrowUpRight, IconChevronRight, IconCode,
  IconCoin, IconCommand, IconCopy, IconFolder, IconKey, IconLockOpen, IconPlus, IconRefresh,
  IconShieldCheck, IconSparkles, IconTerminal2, IconWand, IconWorld,
} from "@tabler/icons-vue";
import http from "@/lib/http";
import messageMarkdown from "@/components/messageMarkdown.vue";
import { saveSettings } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import { readEventStream, type CodingEvent } from "@/lib/codingStream";

type Status = {
  available: boolean;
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
  mark: string;
  accent: string;
  endpoint: string;
  kicker: string;
  headline: string;
  description: string;
  placeholder: string;
  disclaimer: string;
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
const keyInput = ref<{ focus?: () => void }>();
let controller: AbortController | undefined;
let sessionDirectory: string | undefined;

const icon = computed<Component>(() => (props.kind === "claude" ? IconTerminal2 : IconCode));
const ready = computed(() => status.value?.available === true && status.value?.apiKeyConfigured === true);
const workspaceHint = computed(() => workspace.project?.directory || "使用应用默认工作区");
const workspaceLabel = computed(() => workspace.project ? "当前项目" : "默认工作区");
const healthTone = computed(() => {
  if (!status.value) return "pending";
  if (!status.value.available) return "error";
  if (!status.value.apiKeyConfigured) return "warn";
  return "ok";
});
const healthTitle = computed(() => {
  if (!status.value) return "正在检查";
  if (!status.value.available) return "环境缺失";
  if (!status.value.apiKeyConfigured) return "等待密钥";
  return "环境就绪";
});
const healthDetail = computed(() => {
  if (!status.value) return "读取内置运行时";
  if (!status.value.available) return "未找到可执行文件";
  return `${props.title} ${status.value.version || ""}${status.value.platform ? ` · ${status.value.platform}` : ""}`;
});

const abilities = computed(() => {
  const shared = [
    { icon: IconFolder, label: "读写工作区", detail: "直接修改项目文件" },
    { icon: IconCommand, label: "执行命令", detail: "构建、测试、排查" },
    { icon: IconWorld, label: "检索与联网", detail: "搜索代码和资料" },
  ];
  return props.kind === "claude" ? shared : [...shared, { icon: IconSparkles, label: "多步推理", detail: "拆解复杂任务" }];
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
    status.value = body?.data ?? null;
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
  checking.value = true;
  try {
    await loadStatus();
    await loadModels();
    if (notify) {
      if (status.value?.available && status.value.apiKeyConfigured) ElMessage.success("环境正常");
      else if (status.value?.available) ElMessage.warning("环境正常，但还没有配置密钥");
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

function focusKey() {
  if (!status.value?.apiKeyConfigured) {
    keyInput.value?.focus?.();
    return;
  }
  void refresh(true);
}

function startNew() {
  if (running.value) return;
  messages.value = [];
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

function toggleDetail(messageId: string, index: number) {
  const key = `${messageId}:${index}`;
  if (expanded.value.has(key)) expanded.value.delete(key);
  else expanded.value.add(key);
}

async function retry(message: Message) {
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
.workbench {
  position: relative;
  display: grid;
  grid-template-columns: 268px minmax(0, 1fr);
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--el-bg-color-page);
  color: var(--el-text-color-primary);
}

.atmosphere {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;

  .glow {
    position: absolute;
    width: 520px;
    height: 520px;
    border-radius: 50%;
    filter: blur(120px);
    opacity: 0.14;
  }

  .glowA { top: -220px; left: 12%; background: var(--coding-accent); }
  .glowB { right: -180px; bottom: -260px; background: var(--el-color-primary); opacity: 0.1; }

  .grid {
    position: absolute;
    inset: 0;
    background-image: linear-gradient(to right, color-mix(in srgb, var(--el-text-color-primary) 3.5%, transparent) 1px, transparent 1px),
      linear-gradient(to bottom, color-mix(in srgb, var(--el-text-color-primary) 3.5%, transparent) 1px, transparent 1px);
    background-size: 44px 44px;
    mask-image: radial-gradient(circle at 50% 0%, #000 0%, transparent 72%);
  }
}

.rail {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 22px;
  padding: 22px 18px;
  border-inline-end: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
  overflow-y: auto;

  .brand {
    display: flex;
    align-items: center;
    gap: 11px;

    .brandMark {
      display: grid;
      place-items: center;
      width: 38px;
      height: 38px;
      border-radius: 12px;
      color: #fff;
      background: linear-gradient(135deg, var(--coding-accent), color-mix(in srgb, var(--coding-accent) 55%, var(--el-color-primary)));
      box-shadow: 0 8px 22px color-mix(in srgb, var(--coding-accent) 30%, transparent);
    }

    .brandText {
      display: flex;
      flex-direction: column;
      min-width: 0;

      strong { font-size: 14px; letter-spacing: 0.01em; }
      span { font-size: 9px; letter-spacing: 0.16em; color: var(--el-text-color-secondary); }
    }
  }

  .health {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid var(--el-border-color-lighter);
    background: var(--el-fill-color-lighter);

    .pulse {
      flex: 0 0 8px;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--el-text-color-placeholder);
    }

    div { display: flex; flex-direction: column; min-width: 0; }
    b { font-size: 12px; }
    small { font-size: 10px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    &.ok {
      border-color: color-mix(in srgb, var(--el-color-success) 30%, var(--el-border-color-lighter));
      .pulse { background: var(--el-color-success); box-shadow: 0 0 0 4px color-mix(in srgb, var(--el-color-success) 18%, transparent); animation: breathe 2.4s ease-in-out infinite; }
    }
    &.warn {
      border-color: color-mix(in srgb, var(--el-color-warning) 34%, var(--el-border-color-lighter));
      .pulse { background: var(--el-color-warning); }
    }
    &.error {
      border-color: color-mix(in srgb, var(--el-color-danger) 34%, var(--el-border-color-lighter));
      .pulse { background: var(--el-color-danger); }
    }
  }

  .railBlock {
    display: flex;
    flex-direction: column;
    gap: 8px;

    h3 {
      margin: 0;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--el-text-color-secondary);
    }
  }

  .workspace {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 9px 10px;
    border-radius: 10px;
    border: 1px solid var(--el-border-color-lighter);
    background: var(--el-bg-color);
    color: var(--el-text-color-regular);
    font-size: 12px;
    text-align: start;

    span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    em { font-size: 9px; font-style: normal; color: var(--coding-accent); }
  }

  .abilities {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;

    li { display: flex; align-items: flex-start; gap: 9px; }

    .abilityIcon {
      display: grid;
      place-items: center;
      width: 26px;
      height: 26px;
      border-radius: 8px;
      color: var(--coding-accent);
      background: color-mix(in srgb, var(--coding-accent) 10%, transparent);
    }

    div { display: flex; flex-direction: column; }
    b { font-size: 12px; font-weight: 500; }
    small { font-size: 10px; color: var(--el-text-color-secondary); }
  }

  .facts {
    gap: 6px;

    .fact {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;

      span { color: var(--el-text-color-secondary); }
      b { font-weight: 500; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      b.ok { color: var(--el-color-success); }
    }
  }

  .railFoot {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: auto;
    padding-top: 12px;
    border-top: 1px solid var(--el-border-color-lighter);

    .ghostButton {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 8px 9px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: var(--el-text-color-secondary);
      font-size: 11px;
      cursor: pointer;

      &:hover { background: var(--el-fill-color-lighter); color: var(--el-text-color-primary); }
      &.accent { color: var(--coding-accent); }
    }
  }
}

.stage {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 22px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background: color-mix(in srgb, var(--el-bg-color) 82%, transparent);
  backdrop-filter: blur(12px);

  .crumbs {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 500;
    min-width: 0;

    .crumbMuted { color: var(--el-text-color-secondary); }
    em {
      margin-inline-start: 6px;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--el-fill-color);
      color: var(--el-text-color-secondary);
      font-size: 10px;
      font-style: normal;
    }
  }

  .topActions {
    display: flex;
    align-items: center;
    gap: 8px;

    .modelSelect { width: 220px; }
  }
}

:deep(.el-select-dropdown__item) {
  .modelOption { margin-inline-end: 6px; }
  small { color: var(--el-text-color-secondary); font-size: 10px; }
}

.stream {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 28px 22px 12px;
  scrollbar-gutter: stable;
}

.centerState {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  margin: auto;
  color: var(--el-text-color-secondary);
  font-size: 13px;

  .spinner {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 2px solid var(--el-border-color);
    border-top-color: var(--coding-accent);
    animation: spin 0.9s linear infinite;
  }
}

.faultCard, .keyCard {
  display: flex;
  gap: 16px;
  max-width: 680px;
  margin: auto;
  padding: 24px;
  border-radius: 18px;
  border: 1px solid var(--el-border-color-lighter);
  background: color-mix(in srgb, var(--el-bg-color) 88%, transparent);
  box-shadow: 0 18px 50px color-mix(in srgb, #000 8%, transparent);

  h2 { margin: 0 0 6px; font-size: 17px; }
  p { margin: 0 0 14px; font-size: 13px; line-height: 1.75; color: var(--el-text-color-regular); }
}

.faultIcon, .keyBadge {
  display: grid;
  place-items: center;
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  color: var(--el-color-danger);
  background: color-mix(in srgb, var(--el-color-danger) 12%, transparent);
}

.keyBadge { color: var(--coding-accent); background: color-mix(in srgb, var(--coding-accent) 12%, transparent); }

.faultBody, .keyBody { min-width: 0; flex: 1; }

.faultCard dl {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0 0 16px;
  padding: 12px;
  border-radius: 10px;
  background: var(--el-fill-color-lighter);

  div { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 8px; }
  dt { color: var(--el-text-color-secondary); font-size: 11px; }
  dd { margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; word-break: break-all; }
}

.faultActions, .keyForm { display: flex; gap: 8px; }
.keyForm { max-width: 460px; }

.keyHint { display: block; margin-top: 10px; font-size: 11px; color: var(--el-text-color-secondary); }

.hero {
  max-width: 780px;
  margin: auto;
  padding: 4vh 0 2vh;
  text-align: center;

  .heroEyebrow {
    display: inline-block;
    margin-bottom: 14px;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--coding-accent) 32%, var(--el-border-color-lighter));
    color: var(--coding-accent);
    font-size: 10px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    background: color-mix(in srgb, var(--coding-accent) 7%, transparent);
  }

  h1 { margin: 0 0 10px; font-size: clamp(24px, 3.4vw, 34px); letter-spacing: -0.02em; }
  p { margin: 0 auto; max-width: 560px; font-size: 13px; line-height: 1.8; color: var(--el-text-color-secondary); }
}

.suggestions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-top: 26px;
  text-align: start;

  .suggestion {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 15px 14px 13px;
    border-radius: 14px;
    border: 1px solid var(--el-border-color-lighter);
    background: color-mix(in srgb, var(--el-bg-color) 85%, transparent);
    cursor: pointer;
    transition: transform 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;

    .suggestionIcon {
      display: grid;
      place-items: center;
      width: 30px;
      height: 30px;
      margin-bottom: 4px;
      border-radius: 9px;
      color: var(--coding-accent);
      background: color-mix(in srgb, var(--coding-accent) 10%, transparent);
    }

    b { font-size: 12px; }
    small { font-size: 10px; line-height: 1.5; color: var(--el-text-color-secondary); }
    .suggestionArrow { position: absolute; top: 13px; right: 12px; color: var(--el-text-color-placeholder); }

    &:hover {
      transform: translateY(-2px);
      border-color: color-mix(in srgb, var(--coding-accent) 40%, var(--el-border-color));
      box-shadow: 0 10px 26px color-mix(in srgb, #000 7%, transparent);
    }
  }
}

.heroMeta {
  display: flex;
  justify-content: center;
  gap: 18px;
  margin-top: 26px;
  color: var(--el-text-color-secondary);
  font-size: 10px;

  span { display: inline-flex; align-items: center; gap: 5px; }
}

.turn { margin: 0 auto 22px; max-width: 840px; }

.userRow { display: flex; justify-content: flex-end; }

.userBubble {
  max-width: min(78%, 620px);
  padding: 11px 15px;
  border-radius: 14px 14px 4px 14px;
  background: color-mix(in srgb, var(--coding-accent) 12%, var(--el-fill-color));
  border: 1px solid color-mix(in srgb, var(--coding-accent) 22%, var(--el-border-color-lighter));
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.systemRow { display: flex; justify-content: center; }

.systemCard {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: 100%;
  padding: 9px 12px;
  border-radius: 10px;
  color: var(--el-color-danger);
  background: color-mix(in srgb, var(--el-color-danger) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--el-color-danger) 24%, transparent);
  font-size: 12px;

  pre { margin: 0; flex: 1; white-space: pre-wrap; word-break: break-word; font-family: inherit; }
  button { border: 0; background: none; color: inherit; cursor: pointer; opacity: 0.7; &:hover { opacity: 1; } }
}

.agentRow {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr);
  gap: 12px;

  .agentMark {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 10px;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: #fff;
    background: linear-gradient(135deg, var(--coding-accent), color-mix(in srgb, var(--coding-accent) 50%, var(--el-color-primary)));
  }

  .agentBody { min-width: 0; font-size: 13px; line-height: 1.75; }
}

.trace {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--el-border-color-lighter);
  background: color-mix(in srgb, var(--el-fill-color-lighter) 70%, transparent);

  .traceLine {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 11px;
    color: var(--el-text-color-regular);

    .traceDot {
      flex: 0 0 6px;
      width: 6px;
      height: 6px;
      margin-top: 5px;
      border-radius: 50%;
      background: var(--el-color-success);
    }

    &.thinking { color: var(--el-text-color-secondary); font-style: italic; }
    &.thinking .traceDot { background: var(--coding-accent); animation: breathe 1.6s ease-in-out infinite; }
    &.error .traceDot { background: var(--el-color-danger); }

    .traceText { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
    b { font-weight: 500; word-break: break-all; }

    .traceToggle {
      border: 0;
      padding: 0;
      background: none;
      color: var(--coding-accent);
      font-size: 10px;
      cursor: pointer;
    }

    .traceDetail {
      flex: 1 0 100%;
      margin: 4px 0 0;
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--el-bg-color);
      border: 1px solid var(--el-border-color-lighter);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10px;
      line-height: 1.6;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 220px;
      overflow: auto;
    }
  }
}

.typing {
  display: inline-flex;
  gap: 4px;
  padding: 5px 0;

  span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--coding-accent);
    animation: bounce 1.2s ease-in-out infinite;
    &:nth-child(2) { animation-delay: 0.15s; }
    &:nth-child(3) { animation-delay: 0.3s; }
  }
}

.inlineError {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: 10px;
  padding: 9px 11px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--el-color-danger) 26%, transparent);
  background: color-mix(in srgb, var(--el-color-danger) 7%, transparent);
  color: var(--el-color-danger);
  font-size: 12px;
  line-height: 1.6;

  span { flex: 1; word-break: break-word; }
  button {
    border: 0;
    background: none;
    color: inherit;
    font-size: 11px;
    text-decoration: underline;
    cursor: pointer;
  }
}

.turnMeta {
  display: flex;
  gap: 10px;
  margin-top: 8px;
  font-size: 10px;
  color: var(--el-text-color-secondary);
}

.composer {
  padding: 8px 22px 18px;

  &.disabled .composerBox { opacity: 0.62; }
}

.composerBox {
  max-width: 840px;
  margin: 0 auto;
  padding: 10px 12px 10px;
  border-radius: 16px;
  border: 1px solid var(--el-border-color);
  background: var(--el-bg-color);
  box-shadow: 0 12px 34px color-mix(in srgb, #000 8%, transparent);
  transition: border-color 0.18s ease, box-shadow 0.18s ease;

  &:focus-within {
    border-color: color-mix(in srgb, var(--coding-accent) 55%, var(--el-border-color));
    box-shadow: 0 12px 34px color-mix(in srgb, var(--coding-accent) 12%, transparent);
  }

  :deep(.el-textarea__inner) {
    padding: 6px 2px;
    box-shadow: none;
    background: transparent;
    font-size: 13px;
    line-height: 1.65;
  }
}

.composerTop, .composerBottom {
  display: flex;
  align-items: center;
  gap: 8px;
}

.composerTop {
  justify-content: space-between;
  padding: 0 2px 4px;

  .composerLabel { display: inline-flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--el-text-color-secondary); }
  .composerHint { font-size: 10px; color: var(--el-text-color-placeholder); }
}

.composerBottom {
  justify-content: space-between;
  margin-top: 6px;

  .chips { display: flex; gap: 6px; flex-wrap: wrap; }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 7px;
    border-radius: 6px;
    background: var(--el-fill-color-lighter);
    color: var(--el-text-color-secondary);
    font-size: 10px;
  }

  .sendButton {
    flex: 0 0 34px;
    width: 34px;
    height: 34px;
    border-radius: 11px;
    padding: 0;
    background: linear-gradient(135deg, var(--coding-accent), color-mix(in srgb, var(--coding-accent) 60%, var(--el-color-primary)));
    border: 0;
    box-shadow: 0 6px 16px color-mix(in srgb, var(--coding-accent) 28%, transparent);

    &.stop { background: var(--el-fill-color); box-shadow: none; }
    .stopSquare { width: 10px; height: 10px; border-radius: 2px; background: var(--el-color-danger); }
  }
}

.disclaimer {
  max-width: 840px;
  margin: 8px auto 0;
  text-align: center;
  font-size: 10px;
  color: var(--el-text-color-placeholder);
}

@keyframes breathe {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.82); }
}

@keyframes bounce {
  0%, 60%, 100% { transform: translateY(0); opacity: 0.45; }
  30% { transform: translateY(-4px); opacity: 1; }
}

@keyframes spin { to { transform: rotate(360deg); } }

@media (max-width: 900px) {
  .workbench { grid-template-columns: minmax(0, 1fr); }
  .rail { display: none; }
  .topbar { padding: 12px 14px; }
  .topbar .topActions .modelSelect { width: 140px; }
  .stream { padding: 20px 14px 8px; }
  .composer { padding: 8px 14px 14px; }
  .suggestions { grid-template-columns: minmax(0, 1fr); }
  .hero { margin-top: 4vh; }
  .btnText { display: none; }
}
</style>
