<template>
  <el-drawer
    v-model="visible"
    :size="drawerSize"
    :withHeader="false"
    appendToBody
    class="repairDrawer"
    @open="onOpen">
    <div class="workPanel">
      <header class="hero">
        <div class="heroTop">
          <span class="heroBadge"><icon-tool :size="19" aria-hidden="true" /></span>
          <div class="heroText">
            <h2>接入修复小助手</h2>
            <p>基础诊断免费，AI 分析按文本用量计费</p>
          </div>
          <button class="closeButton" type="button" aria-label="关闭" @click="visible = false">
            <icon-x :size="16" aria-hidden="true" />
          </button>
        </div>

        <div class="scoreRow">
          <div class="scoreRing" :class="scoreTone" :style="ringStyle">
            <div class="scoreInner">
              <b>{{ score ?? "—" }}</b>
              <small>健康分</small>
            </div>
          </div>
          <div class="scoreMeta">
            <div class="targetLine">
              <span class="scopePill">{{ scopeText }}</span>
              <b>{{ target?.providerId || "未指定供应商" }}</b>
              <icon-chevron-right :size="12" aria-hidden="true" />
              <b>{{ target?.modelId || "未指定模型" }}</b>
            </div>
            <p>{{ scoreComment }}</p>
          </div>
        </div>
      </header>

      <div class="panelBody">
        <section class="card errorCard">
          <header class="cardHead">
            <span class="headIcon danger"><icon-alert-circle :size="15" aria-hidden="true" /></span>
            <h3>报错上下文</h3>
            <span v-if="errorStatus" class="statusPill">HTTP {{ errorStatus }}</span>
            <button class="linkButton" type="button" @click="copyError">复制</button>
          </header>
          <pre class="errorText">{{ errorMessage || "未提供报错信息" }}</pre>
        </section>

        <section v-loading="loading" class="card">
          <header class="cardHead">
            <span class="headIcon"><icon-stethoscope :size="15" aria-hidden="true" /></span>
            <h3>检查结果</h3>
            <span v-if="diag" class="counter">{{ diag.findings.length }} 项</span>
            <button class="linkButton" type="button" :disabled="loading" @click="runDiagnose">重新检查</button>
          </header>

          <div v-if="!diag && !loading" class="emptyState">
            <icon-stethoscope :size="20" aria-hidden="true" />
            <p>尚未诊断。点击「重新检查」读取模型目录和本地配置。</p>
          </div>
          <div v-else-if="diag && !diag.findings.length" class="emptyState ok">
            <icon-circle-check :size="20" aria-hidden="true" />
            <p>本地配置没有发现明确的不一致。建议查看接入文档，或交给 AI 进一步判断。</p>
          </div>
          <ul v-else-if="diag" class="findings">
            <li v-for="item in diag.findings" :key="item.id" class="finding" :class="item.level">
              <span class="rail" aria-hidden="true" />
              <div class="findingBody">
                <div class="findingTitle">
                  <span class="levelDot" aria-hidden="true" />
                  <b>{{ item.title }}</b>
                  <span v-if="item.fixable" class="fixable">可自动修</span>
                </div>
                <p class="detail">{{ item.detail }}</p>
                <p v-if="item.hint" class="hint">{{ item.hint }}</p>
              </div>
            </li>
          </ul>
        </section>

        <section v-if="actions.length" class="card">
          <header class="cardHead">
            <span class="headIcon"><icon-wand :size="15" aria-hidden="true" /></span>
            <h3>可执行的修复</h3>
            <span class="counter">{{ selected.length }}/{{ actions.length }} 已选</span>
          </header>
          <div class="actionList">
            <details v-for="action in actions.filter(item => item.kind === 'media.replaceSource')" :key="action.fileName">
              <summary>查看 {{ action.fileName }} 的替换源码</summary>
              <pre class="errorText">{{ action.source }}</pre>
            </details>
            <label v-for="(action, index) in actions" :key="index" class="actionItem" :class="{ picked: selected.includes(index), risky: action.kind === 'media.replaceSource' }">
              <input class="actionCheck" type="checkbox" :checked="selected.includes(index)" @change="toggleAction(index)" />
              <span class="actionText">{{ describeAction(action) }}</span>
              <span v-if="action.kind === 'media.replaceSource'" class="riskTag">高风险</span>
            </label>
          </div>
        </section>

        <section v-if="assist" class="card analysis">
          <header class="cardHead">
            <span class="headIcon accent"><icon-sparkles :size="15" aria-hidden="true" /></span>
            <h3>AI 分析</h3>
            <span v-if="assist.confidence" class="confidence" :class="assist.confidence">置信度 {{ confidenceText(assist.confidence) }}</span>
          </header>
          <p v-if="assist.diagnosis" class="diagnosis">{{ assist.diagnosis }}</p>
          <p v-if="assist.explanation" class="explanation">{{ assist.explanation }}</p>
          <p v-if="assist.notice" class="notice">{{ assist.notice }}</p>
          <div v-if="assist.needsUserInput.length" class="needs">
            <span>还需要你确认</span>
            <ul><li v-for="(item, index) in assist.needsUserInput" :key="index">{{ item }}</li></ul>
          </div>
          <p v-if="assist.usedModel" class="usedModel">分析模型 {{ assist.usedModel.providerId }} / {{ assist.usedModel.modelId }}</p>
        </section>

        <section class="card docCard">
          <header class="cardHead">
            <span class="headIcon"><icon-book :size="15" aria-hidden="true" /></span>
            <h3>接入文档</h3>
            <span v-if="doc" class="sourceTag" :class="{ live: doc.live }">{{ doc.live ? "实时目录" : "内置说明" }}</span>
            <button class="linkButton" type="button" @click="showDoc = !showDoc">{{ showDoc ? "收起" : "展开" }}</button>
          </header>
          <pre v-if="showDoc && doc" class="docText">{{ doc.text }}</pre>
          <div v-else-if="!doc" class="emptyState small">暂无文档</div>
        </section>

        <section class="card capsCard">
          <header class="cardHead">
            <span class="headIcon"><icon-shield-check :size="15" aria-hidden="true" /></span>
            <h3>小助手能修什么</h3>
            <button class="linkButton" type="button" @click="toggleCapabilities">{{ showCaps ? "收起" : "查看" }}</button>
          </header>
          <div v-if="showCaps && caps" class="caps">
            <div class="capColumn ok">
              <span class="capTitle">可直接修复</span>
              <ul><li v-for="item in caps.autoFixable" :key="item.id"><b>{{ item.title }}</b><small>{{ item.detail }}</small></li></ul>
            </div>
            <div class="capColumn warn">
              <span class="capTitle">只能定位</span>
              <ul><li v-for="item in caps.guidedOnly" :key="item.id"><b>{{ item.title }}</b><small>{{ item.detail }}</small></li></ul>
            </div>
            <div class="capColumn stop">
              <span class="capTitle">修不了</span>
              <ul><li v-for="item in caps.notFixable" :key="item.id"><b>{{ item.title }}</b><small>{{ item.detail }}</small></li></ul>
            </div>
            <p class="capNote">{{ caps.guarantee }}</p>
          </div>
        </section>

        <el-alert v-if="applyResult" :type="applyResult.failed ? 'warning' : 'success'" :closable="false" showIcon class="result">
          {{ applyResult.message }}
          <div v-if="applyResult.failed" class="failedList">
            <div v-for="(item, index) in applyResult.failed" :key="index">{{ describeAction(item.action) }}：{{ item.reason }}</div>
          </div>
        </el-alert>
      </div>

      <footer class="dock">
        <label v-if="target?.scope === 'media'">
          <input v-model="allowSourceRewrite" type="checkbox" :disabled="assisting || applying" />
          允许 AI 建议重写适配器
        </label>
        <div class="dockHint">
          <icon-info-circle :size="13" aria-hidden="true" />
          <span>{{ selected.length ? `已选 ${selected.length} 项，应用后立即生效` : "勾选要应用的修复，或先让 AI 分析" }}</span>
        </div>
        <div class="dockActions">
          <el-button :loading="loading" @click="runDiagnose">重新检查</el-button>
          <el-button type="primary" plain :loading="assisting" @click="runAssist">
            <icon-sparkles :size="14" aria-hidden="true" />
            让 AI 分析
          </el-button>
          <el-button type="primary" :disabled="!selected.length" :loading="applying" @click="applySelected">
            应用修复<span v-if="selected.length">（{{ selected.length }}）</span>
          </el-button>
        </div>
      </footer>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import {
  IconAlertCircle, IconBook, IconChevronRight, IconCircleCheck, IconInfoCircle, IconShieldCheck,
  IconSparkles, IconStethoscope, IconTool, IconWand, IconX,
} from "@tabler/icons-vue";
import {
  applyRepair, assistRepair, describeAction, diagnoseRepair, fetchRepairCapabilities,
  type AssistResult, type DiagnoseResult, type RepairAction, type RepairDoc, type RepairTarget,
} from "@/lib/repair";
import { reloadCustomProviders } from "@/stores/settings";
import { invalidateNodeModels } from "@toonflow/nodes-scaffold/nodeAi";

const props = defineProps<{
  modelValue: boolean;
  target?: RepairTarget;
  errorMessage?: string;
  errorStatus?: number;
}>();
const emit = defineEmits<{ "update:modelValue": [value: boolean]; applied: [] }>();

const visible = computed({
  get: () => props.modelValue,
  set: value => emit("update:modelValue", value),
});
const drawerSize = computed(() => (window.innerWidth < 720 ? "100%" : "680px"));
const loading = ref(false);
const assisting = ref(false);
const allowSourceRewrite = ref(false);
const applying = ref(false);
const showDoc = ref(false);
const diag = ref<DiagnoseResult>();
const assist = ref<AssistResult>();
const doc = ref<RepairDoc>();
const selected = ref<number[]>([]);
const applyResult = ref<{ message: string; failed?: { action: RepairAction; reason: string }[] }>();
const caps = ref<Awaited<ReturnType<typeof fetchRepairCapabilities>>>();
const showCaps = ref(false);

const actions = computed<RepairAction[]>(() => assist.value?.actions ?? diag.value?.findings.flatMap(item => item.action ? [item.action] : []) ?? []);

const scopeText = computed(() => (props.target?.scope === "media" ? "媒体模型" : "文本模型"));

// ACT: 健康分把诊断结论压缩成一个可扫读的信号；没有结果时显示破折号，避免伪造满分。
const score = computed(() => {
  if (!diag.value) return null;
  let value = 100;
  for (const item of diag.value.findings) value -= item.level === "error" ? 30 : item.level === "warn" ? 12 : 4;
  return Math.max(8, Math.min(100, value));
});
const scoreTone = computed(() => {
  if (score.value === null) return "idle";
  return score.value >= 85 ? "good" : score.value >= 55 ? "warn" : "bad";
});
const ringStyle = computed(() => ({
  "--score": `${score.value ?? 0}`,
  "--score-color": score.value === null ? "var(--el-border-color)" : score.value >= 85 ? "var(--el-color-success)" : score.value >= 55 ? "var(--el-color-warning)" : "var(--el-color-danger)",
}));
const scoreComment = computed(() => {
  if (!diag.value) return "读取模型目录与本地配置，给出可执行的修复建议。";
  const errors = diag.value.findings.filter(item => item.level === "error").length;
  const warns = diag.value.findings.filter(item => item.level === "warn").length;
  if (!errors && !warns) return "未发现阻塞性问题，可以直接重试生成。";
  return `发现 ${errors} 个阻塞项、${warns} 个风险项；勾选下方修复后应用即可。`;
});

function confidenceText(value: string) {
  return value === "high" ? "高" : value === "medium" ? "中" : "低";
}

// ACT: 能力清单懒加载并缓存，避免每次打开面板都请求一次静态数据。
async function toggleCapabilities() {
  showCaps.value = !showCaps.value;
  if (!showCaps.value || caps.value) return;
  try { caps.value = await fetchRepairCapabilities(); }
  catch { ElMessage.warning("能力清单加载失败"); }
}

async function runDiagnose() {
  if (loading.value || assisting.value) return;
  if (!props.target?.modelId && !props.target?.providerId) {
    ElMessage.warning("缺少要诊断的模型信息");
    return;
  }
  loading.value = true;
  // ACT: 重新检查时丢弃上一轮 AI 建议，否则动作列表会停留在旧快照上导致索引错位。
  assist.value = undefined;
  try {
    const result = await diagnoseRepair(props.target, props.errorMessage ?? "", props.errorStatus);
    diag.value = result;
    doc.value = result.doc;
    // ACT: 只默认勾选可自动执行且低风险的动作，源码重写必须用户主动勾。
    selected.value = actions.value.map((action, index) => ({ action, index }))
      .filter(item => item.action.kind !== "media.replaceSource").map(item => item.index);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "诊断失败");
  } finally {
    loading.value = false;
  }
}

async function runAssist() {
  if (!props.target || loading.value || assisting.value || applying.value) return;
  assisting.value = true;
  applyResult.value = undefined;
  try {
    const result = await assistRepair(props.target, props.errorMessage ?? "", props.errorStatus, allowSourceRewrite.value);
    assist.value = result;
    doc.value = result.doc;
    selected.value = result.actions.map((action, index) => ({ action, index }))
      .filter(item => item.action.kind !== "media.replaceSource").map(item => item.index);
    if (result.notice) ElMessage.warning(result.notice);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "AI 分析失败");
  } finally {
    assisting.value = false;
  }
}

function toggleAction(index: number) {
  const position = selected.value.indexOf(index);
  if (position >= 0) selected.value.splice(position, 1);
  else selected.value.push(index);
}

async function applySelected() {
  const picked = selected.value.map(index => actions.value[index]).filter((item): item is RepairAction => Boolean(item));
  if (!picked.length || loading.value || assisting.value || applying.value) return;
  // ACT: 源码重写会整体替换适配器，必须二次确认。
  const confirmSourceRewrite = picked.some(item => item.kind === "media.replaceSource");
  if (confirmSourceRewrite) {
    const confirmed = window.confirm("将重写供应商适配器源码，可能影响该供应商的所有模型。确认继续？");
    if (!confirmed) return;
  }
  applying.value = true;
  applyResult.value = undefined;
  try {
    const result = await applyRepair(picked, confirmSourceRewrite);
    const okCount = result.applied?.length ?? 0;
    const failed = result.failed ?? [];
    applyResult.value = {
      message: failed.length ? `已应用 ${okCount} 项，${failed.length} 项失败` : `已应用 ${okCount} 项修复，可关闭后重试生成`,
      failed: failed.length ? failed : undefined,
    };
    const applied = result.applied ?? [];
    if (applied.some(action => action.kind.startsWith("text."))) {
      await reloadCustomProviders().catch(() => ElMessage.warning("修复已写入，设置列表刷新失败"));
    }
    if (applied.some(action => action.kind.startsWith("media."))) invalidateNodeModels("media");
    if (applied.length) emit("applied");
    if (!failed.length) {
      ElMessage.success("修复已应用");
      selected.value = [];
      await runDiagnose();
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "应用失败");
  } finally {
    applying.value = false;
  }
}

async function copyError() {
  try {
    await navigator.clipboard.writeText(props.errorMessage ?? "");
    ElMessage.success("已复制");
  } catch {
    ElMessage.warning("复制失败，请手动选择文本");
  }
}

function onOpen() {
  allowSourceRewrite.value = false;
  diag.value = undefined;
  assist.value = undefined;
  doc.value = undefined;
  applyResult.value = undefined;
  selected.value = [];
  void runDiagnose();
}

watch(() => props.modelValue, value => {
  if (!value) {
    assist.value = undefined;
    applyResult.value = undefined;
  }
});
</script>

<style scoped lang="scss">
:global(.repairDrawer .el-drawer__body) { padding: 0; }

.workPanel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--el-bg-color);
}

.hero {
  flex: 0 0 auto;
  padding: 20px 22px 18px;
  color: #fff;
  background:
    radial-gradient(120% 160% at 0% 0%, color-mix(in srgb, var(--el-color-primary) 58%, #0b1020) 0%, transparent 62%),
    linear-gradient(135deg, #101728 0%, #1a2438 55%, #182236 100%);

  .heroTop {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .heroBadge {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 12px;
    color: #fff;
    background: linear-gradient(135deg, color-mix(in srgb, var(--el-color-primary) 82%, #fff), color-mix(in srgb, var(--el-color-primary) 40%, #0b1020));
    box-shadow: 0 10px 24px color-mix(in srgb, var(--el-color-primary) 34%, transparent);
  }

  .heroText {
    flex: 1;
    min-width: 0;

    h2 { margin: 0; font-size: 16px; letter-spacing: 0.01em; }
    p { margin: 3px 0 0; font-size: 10px; letter-spacing: 0.06em; color: rgba(255, 255, 255, 0.55); }
  }

  .closeButton {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border: 0;
    border-radius: 9px;
    background: rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.8);
    cursor: pointer;

    &:hover { background: rgba(255, 255, 255, 0.16); }
  }

  .scoreRow {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-top: 18px;
    padding: 14px;
    border-radius: 14px;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.08);
    backdrop-filter: blur(10px);
  }

  .scoreRing {
    --score: 0;
    --score-color: var(--el-border-color);
    position: relative;
    flex: 0 0 64px;
    width: 64px;
    height: 64px;
    border-radius: 50%;
    background: conic-gradient(var(--score-color) calc(var(--score) * 1%), rgba(255, 255, 255, 0.12) 0);
    display: grid;
    place-items: center;

    /* ACT: 内圈用底色盖住圆心，形成环形进度；不用 SVG 是为了跟随主题变量。 */
    &::before {
      content: "";
      position: absolute;
      inset: 6px;
      border-radius: 50%;
      background: #182236;
    }

    .scoreInner {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      line-height: 1;

      b { font-size: 19px; font-variant-numeric: tabular-nums; }
      small { margin-top: 3px; font-size: 8px; letter-spacing: 0.1em; color: rgba(255, 255, 255, 0.55); }
    }
  }

  .scoreMeta {
    flex: 1;
    min-width: 0;

    .targetLine {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
      font-size: 12px;

      b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 180px; }
    }

    .scopePill {
      padding: 2px 7px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.14);
      font-size: 9px;
      letter-spacing: 0.06em;
    }

    p { margin: 6px 0 0; font-size: 11px; line-height: 1.6; color: rgba(255, 255, 255, 0.62); }
  }
}

.panelBody {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px 20px;
  background: var(--el-bg-color-page);
}

.card {
  padding: 14px;
  border-radius: 14px;
  border: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
  box-shadow: 0 1px 2px color-mix(in srgb, #000 3%, transparent);
}

.cardHead {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;

  h3 { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: 0.01em; }
  .headIcon {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 8px;
    color: var(--el-text-color-regular);
    background: var(--el-fill-color-lighter);

    &.danger { color: var(--el-color-danger); background: color-mix(in srgb, var(--el-color-danger) 10%, transparent); }
    &.accent { color: var(--el-color-primary); background: color-mix(in srgb, var(--el-color-primary) 10%, transparent); }
  }

  .counter { margin-inline-start: auto; font-size: 10px; color: var(--el-text-color-secondary); }
  .statusPill {
    margin-inline-start: auto;
    padding: 1px 7px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--el-color-danger) 10%, transparent);
    color: var(--el-color-danger);
    font-size: 9px;
  }
  .linkButton {
    margin-inline-start: auto;
    border: 0;
    background: none;
    color: var(--el-color-primary);
    font-size: 11px;
    cursor: pointer;
    padding: 2px 4px;

    &:disabled { color: var(--el-text-color-placeholder); cursor: default; }
  }
  .counter + .linkButton, .statusPill + .linkButton { margin-inline-start: 0; }
}

.errorCard {
  border-color: color-mix(in srgb, var(--el-color-danger) 22%, var(--el-border-color-lighter));
  background: color-mix(in srgb, var(--el-color-danger) 3%, var(--el-bg-color));

  .errorText {
    margin: 0;
    max-height: 150px;
    overflow: auto;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--el-fill-color-lighter);
    color: var(--el-color-danger);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    line-height: 1.65;
    white-space: pre-wrap;
    word-break: break-word;
  }
}

.findings {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;

  .finding {
    display: flex;
    gap: 10px;
    padding: 10px 12px 10px 10px;
    border-radius: 10px;
    background: var(--el-fill-color-lighter);
    border: 1px solid transparent;

    .rail {
      flex: 0 0 3px;
      width: 3px;
      border-radius: 2px;
      background: var(--el-color-info);
    }

    &.error { background: color-mix(in srgb, var(--el-color-danger) 6%, var(--el-bg-color)); border-color: color-mix(in srgb, var(--el-color-danger) 18%, transparent); .rail { background: var(--el-color-danger); } }
    &.warn { background: color-mix(in srgb, var(--el-color-warning) 7%, var(--el-bg-color)); border-color: color-mix(in srgb, var(--el-color-warning) 20%, transparent); .rail { background: var(--el-color-warning); } }

    .findingBody { flex: 1; min-width: 0; }

    .findingTitle {
      display: flex;
      align-items: center;
      gap: 7px;
      font-size: 12px;

      .levelDot { width: 6px; height: 6px; border-radius: 50%; background: var(--el-color-info); flex: 0 0 6px; }
      b { font-weight: 600; }
    }

    &.error .levelDot { background: var(--el-color-danger); }
    &.warn .levelDot { background: var(--el-color-warning); }

    .fixable {
      padding: 1px 6px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--el-color-success) 14%, transparent);
      color: var(--el-color-success);
      font-size: 9px;
      font-weight: 500;
    }

    .detail { margin: 5px 0 0; font-size: 11px; line-height: 1.7; color: var(--el-text-color-regular); word-break: break-word; }
    .hint { margin: 4px 0 0; font-size: 10px; line-height: 1.6; color: var(--el-color-primary); }
  }
}

.emptyState {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 24px 12px;
  color: var(--el-text-color-secondary);
  text-align: center;

  p { margin: 0; max-width: 420px; font-size: 11px; line-height: 1.7; }
  &.ok { color: var(--el-color-success); p { color: var(--el-text-color-secondary); } }
  &.small { padding: 12px; }
}

.actionList {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.actionCheck {
  flex: 0 0 15px;
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--el-color-primary);
  cursor: pointer;
}

.actionItem {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 10px;
  border: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
  cursor: pointer;
  transition: border-color 0.16s ease, background 0.16s ease;

  .actionText { flex: 1; font-size: 11px; line-height: 1.6; }

  .riskTag {
    padding: 1px 6px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--el-color-danger) 12%, transparent);
    color: var(--el-color-danger);
    font-size: 9px;
  }

  &.picked { border-color: color-mix(in srgb, var(--el-color-primary) 45%, var(--el-border-color)); background: color-mix(in srgb, var(--el-color-primary) 5%, var(--el-bg-color)); }
  &.risky.picked { border-color: color-mix(in srgb, var(--el-color-danger) 40%, var(--el-border-color)); background: color-mix(in srgb, var(--el-color-danger) 4%, var(--el-bg-color)); }
}

.analysis {
  .diagnosis { margin: 0 0 6px; font-size: 12px; font-weight: 600; line-height: 1.7; }
  .explanation { margin: 0; font-size: 11px; line-height: 1.8; color: var(--el-text-color-regular); white-space: pre-wrap; }
  .notice { margin: 8px 0 0; font-size: 10px; color: var(--el-color-warning-dark-2); }
  .usedModel { margin: 8px 0 0; font-size: 10px; color: var(--el-text-color-secondary); }

  .confidence {
    margin-inline-start: auto;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 9px;
    background: var(--el-fill-color);
    color: var(--el-text-color-secondary);

    &.high { background: color-mix(in srgb, var(--el-color-success) 12%, transparent); color: var(--el-color-success); }
    &.medium { background: color-mix(in srgb, var(--el-color-warning) 14%, transparent); color: var(--el-color-warning-dark-2); }
    &.low { background: color-mix(in srgb, var(--el-color-danger) 10%, transparent); color: var(--el-color-danger); }
  }
}

.needs {
  margin-top: 10px;
  padding: 9px 11px;
  border-radius: 10px;
  background: var(--el-fill-color-lighter);
  font-size: 11px;

  > span { font-weight: 600; }
  ul { margin: 4px 0 0; padding-inline-start: 16px; line-height: 1.8; color: var(--el-text-color-regular); }
}

.docCard {
  .sourceTag {
    margin-inline-start: auto;
    padding: 1px 7px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--el-color-warning) 12%, transparent);
    color: var(--el-color-warning-dark-2);
    font-size: 9px;

    &.live { background: color-mix(in srgb, var(--el-color-success) 12%, transparent); color: var(--el-color-success); }
  }

  .sourceTag + .linkButton { margin-inline-start: 0; }

  .docText {
    margin: 0;
    max-height: 320px;
    overflow: auto;
    padding: 12px;
    border-radius: 10px;
    background: var(--el-fill-color-lighter);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    line-height: 1.7;
    white-space: pre-wrap;
    word-break: break-word;
  }
}

.caps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;

  .capColumn {
    padding: 9px 10px;
    border-radius: 10px;
    background: var(--el-fill-color-lighter);

    .capTitle { display: block; margin-bottom: 6px; font-size: 10px; font-weight: 600; }
    ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
    li { display: flex; flex-direction: column; gap: 2px; }
    b { font-size: 10px; font-weight: 500; }
    small { font-size: 9px; line-height: 1.5; color: var(--el-text-color-secondary); }

    &.ok .capTitle { color: var(--el-color-success); }
    &.warn .capTitle { color: var(--el-color-warning-dark-2); }
    &.stop .capTitle { color: var(--el-color-danger); }
  }

  .capNote { grid-column: 1 / -1; margin: 2px 0 0; font-size: 9px; color: var(--el-text-color-secondary); line-height: 1.6; }
}

.result {
  :deep(.el-alert__content) { font-size: 11px; }
  .failedList { margin-top: 6px; display: flex; flex-direction: column; gap: 3px; color: var(--el-color-danger); }
}

.dock {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px;
  border-top: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
  backdrop-filter: blur(10px);

  .dockHint {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--el-text-color-secondary);
    font-size: 10px;

    span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  }

  .dockActions {
    display: flex;
    gap: 8px;
    flex: 0 0 auto;

    :deep(.el-button) { margin: 0; }
  }
}

@media (max-width: 640px) {
  .panelBody { padding: 12px 12px 16px; }
  .hero { padding: 16px; }
  .hero .scoreRow { gap: 12px; }
  .hero .scoreRing { flex-basis: 56px; width: 56px; height: 56px; }
  .caps { grid-template-columns: minmax(0, 1fr); }
  .dock { flex-direction: column; align-items: stretch; padding: 10px 12px; }
  .dockHint { justify-content: center; }
  .dockActions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
</style>
