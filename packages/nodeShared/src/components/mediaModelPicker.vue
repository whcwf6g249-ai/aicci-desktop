<template>
  <!-- 触发按钮：保留 #reference slot，四个画布节点无需改动接入方式 -->
  <slot name="reference" :open="open">
    <el-button class="mmpTrigger" text :disabled="disabled" aria-label="选择模型" @click="open">
      <modelIcon v-if="selectedModel" :model="selectedModel.modelId" :size="15" />
      <modelLabel class="mmpTriggerLabel" :label="selectedLabel" :providerId="selectedModel?.providerId" :modelId="selectedModel?.modelId" />
      <icon-chevron-down :size="14" aria-hidden="true" />
    </el-button>
  </slot>

  <!-- 全屏居中选择框：对齐网页版画布 ModelPicker（createPortal → Teleport） -->
  <Teleport to="body">
    <Transition name="mmpFade">
      <div
        v-if="visible"
        class="gmp-backdrop"
        data-canvas-no-zoom
        nodrag
        nopan
        nowheel
        @pointerdown.self="close"
        @wheel.stop
        @mousedown.stop>
        <div
          ref="panel"
          class="gmp"
          role="dialog"
          aria-modal="true"
          :aria-label="title || '选择模型'"
          data-canvas-no-zoom
          nodrag
          nopan
          nowheel
          @pointerdown.stop
          @wheel.stop
          @mousedown.stop
          @keydown.stop>
          <header class="gmp-h">
            <div class="gmp-search">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 21 21" /></svg>
              <input ref="searchInput" v-model="search" type="text" autocomplete="off" placeholder="搜索模型名称、代号或系列…" aria-label="搜索模型" />
            </div>
            <span class="gmp-count">{{ filteredModels.length }} 个</span>
            <div class="gmp-mode" role="tablist" aria-label="分组方式">
              <button type="button" role="tab" :aria-selected="mode === 'series'" @click="mode = 'series'; group = '__all'">按系列</button>
              <button type="button" role="tab" :aria-selected="mode === 'channel'" @click="mode = 'channel'; group = '__all'">按渠道</button>
            </div>
            <button class="gmp-x" type="button" aria-label="关闭" @click="close">×</button>
          </header>

          <div class="gmp-body">
            <aside class="gmp-side" aria-label="模型分组">
              <button class="gmp-group" :class="{ 'is-on': group === '__all' }" type="button" @click="group = '__all'">
                <i class="gmp-ico" aria-hidden="true">◎</i>
                <span><b>全部模型</b><small>{{ allRows.length }} 个模型</small></span>
                <span class="gmp-dots" aria-hidden="true"><i v-for="(h, n) in dotsOf(allRows)" :key="n" :class="h" /></span>
              </button>
              <button
                v-for="([name, list], i) in groups"
                :key="name"
                class="gmp-group"
                :class="{ 'is-on': group === name }"
                type="button"
                @click="group = name">
                <i class="gmp-ico" :class="'c' + (i % 5)" aria-hidden="true">{{ name.slice(0, 1).toUpperCase() }}</i>
                <span><b :title="name">{{ name }}</b><small>{{ list.length }} 个模型</small></span>
                <span class="gmp-dots" aria-hidden="true"><i v-for="(h, n) in dotsOf(list)" :key="n" :class="h" /></span>
              </button>
            </aside>

            <main class="gmp-main">
              <div class="gmp-chips" role="toolbar" aria-label="筛选">
                <button type="button" :aria-pressed="filter === 'all' && group === '__all'" @click="filter = 'all'; group = '__all'">全部</button>
                <button type="button" :aria-pressed="filter === 'fav'" @click="filter = 'fav'">☆ 收藏 <small>{{ favorites.size }}</small></button>
                <button
                  v-for="[name, list] in groups.slice(0, 10)"
                  :key="name"
                  type="button"
                  :aria-pressed="group === name"
                  @click="group = name">
                  {{ name }} <small>{{ list.length }}</small>
                </button>
              </div>

              <div class="gmp-list">
                <article
                  v-for="item in filteredModels"
                  :key="item.key"
                  class="gmp-row"
                  :class="{ 'is-on': item.key === modelValue }">
                  <button class="gmp-pick" type="button" @click="choose(item)">
                    <div class="gmp-title">
                      <span class="gmp-vicon" aria-hidden="true"><modelIcon :model="item.model.modelId" :size="18" /></span>
                      <b>{{ item.displayName }}</b>
                      <span v-if="item.channel" class="gmp-tag">{{ item.channel }}</span>
                      <span v-if="item.hasPrice" class="gmp-price">≈{{ item.priceText }}</span>
                    </div>
                    <div class="gmp-sub">
                      <code>{{ item.model.modelId }}</code>
                      <span v-if="item.description">{{ item.description }}</span>
                    </div>
                    <div v-if="item.caps.length" class="gmp-caps">
                      <i v-for="cap in item.caps" :key="cap">{{ cap }}</i>
                    </div>
                  </button>
                  <div class="gmp-right">
                    <span
                      class="gmp-health"
                      :class="'is-' + (item.status?.status || 'none')"
                      :title="healthTitle(item.status)">
                      <i v-for="(h, n) in healthDots(item.status)" :key="n" :class="h" />
                      <b>{{ healthText(item.status) }}</b>
                      <small v-if="healthMetrics(item.status)" class="gmp-health-metrics">{{ healthMetrics(item.status) }}</small>
                    </span>
                    <button
                      class="gmp-fav"
                      :class="{ 'is-on': favorites.has(item.key) }"
                      type="button"
                      :aria-label="favorites.has(item.key) ? '取消收藏' : '收藏'"
                      :aria-pressed="favorites.has(item.key)"
                      @click.stop="toggleFav(item.key)">{{ favorites.has(item.key) ? '★' : '☆' }}</button>
                    <span v-if="item.key === modelValue" class="gmp-check" aria-hidden="true">✓</span>
                  </div>
                </article>
                <p v-if="!filteredModels.length" class="gmp-empty">没有匹配的模型</p>
              </div>
            </main>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { IconChevronDown } from "@tabler/icons-vue";
import { modelIcon } from "@toonflow/model-icons";
import modelLabel from "./modelLabel.vue";
import { getNodeModelKey } from "@toonflow/nodes-scaffold/runtime";
import {
  findPricing,
  formatModelPrice,
  getModelPricing,
  onPricingUpdated,
  type PricingModel,
} from "../modelPricing";
import {
  findStatus,
  formatLatency,
  getModelStatus,
  HEALTH_LABEL,
  onStatusUpdated,
  type ModelHealth,
  type ModelStatus,
} from "../modelStatus";

type MediaType = "image" | "video" | "audio";

// 只约束选择框实际用到的字段，避免各节点 MediaModel 上 rules 等类型的严格冲突。
type PickerModel = {
  providerId: string;
  providerLabel: string;
  modelId: string;
  label: string;
  type: MediaType;
  routeId?: string;
  imageSizes?: string[];
  imageRatios?: string[];
  durationResolutionMap?: { duration: number[]; resolution: string[]; ratio?: string[] }[];
};

const props = withDefaults(defineProps<{
  models: PickerModel[];
  modelValue: string;
  /** 只展示这些类型；不传则全部 */
  types?: MediaType[];
  disabled?: boolean;
  width?: number;
  visibleRows?: number;
  title?: string;
}>(), {
  types: () => ["image", "video", "audio"],
  disabled: false,
  width: 940,
  visibleRows: 6,
});
const emit = defineEmits<{ "update:modelValue": [value: string]; open: [] }>();

const visible = ref(false);
const search = ref("");
// 轻量防抖：输入时延迟过滤，避免每个按键都重排 100+ 行（关闭弹窗时清理定时器）。
const debouncedSearch = ref("");
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(search, value => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { debouncedSearch.value = value; }, 80);
});
const mode = ref<"series" | "channel">("series");
const group = ref("__all");
const filter = ref<"all" | "fav">("all");
const panel = ref<HTMLElement | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);
const pricingRev = ref(0);
const favorites = ref<Set<string>>(loadFavorites());

const FAV_KEY = "studio.model-favs";
function loadFavorites(): Set<string> {
  try {
    if (typeof localStorage === "undefined") return new Set();
    const raw = localStorage.getItem(FAV_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
function saveFavorites(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(FAV_KEY, JSON.stringify([...favorites.value]));
  } catch { /* 隐私模式忽略 */ }
}
function toggleFav(key: string): void {
  if (favorites.value.has(key)) favorites.value.delete(key);
  else favorites.value.add(key);
  favorites.value = new Set(favorites.value);
  saveFavorites();
}

// 模型名与 API 站价格目录一致，不做改写。
function displayNameOf(p: PricingModel | undefined, m: PickerModel): string {
  return p?.modelName || m.label || m.modelId;
}
function seriesOf(p: PricingModel | undefined, m: PickerModel): string {
  return p?.series || m.providerLabel || "其他";
}
function channelOf(p: PricingModel | undefined, m: PickerModel): string {
  const tag = p?.tags?.find(t => /^[A-Z0-9]{2,4}$/.test(t));
  if (tag) return `${tag} 渠道`;
  const prefix = m.modelId.split(/[-_]/)[0]?.toUpperCase() || "";
  if (prefix && prefix.length <= 6 && !/^LEC$/.test(prefix)) return `${prefix} 渠道`;
  return "";
}

type Row = {
  key: string;
  model: PickerModel;
  displayName: string;
  description: string;
  channel: string;
  series: string;
  channelKey: string;
  seriesKey: string;
  caps: string[];
  priceText: string;
  hasPrice: boolean;
  status: ModelStatus | undefined;
};

const allRows = computed<Row[]>(() => {
  void pricingRev.value;
  void statusRev.value;
  const allowed = new Set(props.types);
  return props.models.filter(m => allowed.has(m.type)).map(m => {
    const p = findPricing(m.modelId);
    const caps: string[] = [];
    if (m.type === "image") {
      const sizes = (m.imageSizes ?? []).slice(0, 3);
      const ratios = (m.imageRatios ?? []).slice(0, 3);
      if (sizes.length) caps.push(sizes.join(" / "));
      if (ratios.length) caps.push(ratios.join(" / "));
    } else if (m.type === "video") {
      const map = m.durationResolutionMap ?? [];
      const durs = [...new Set(map.flatMap(x => x.duration ?? []))];
      const res = [...new Set(map.flatMap(x => x.resolution ?? []))].slice(0, 3);
      if (durs.length) caps.push(`${Math.min(...durs)}–${Math.max(...durs)}s`);
      if (res.length) caps.push(res.join(" / "));
    }
    const priceText = formatModelPrice(p);
    return {
      key: getNodeModelKey(m),
      model: m,
      displayName: displayNameOf(p, m),
      description: p?.description || "",
      channel: channelOf(p, m),
      series: seriesOf(p, m),
      seriesKey: seriesOf(p, m),
      channelKey: channelOf(p, m),
      caps: caps.slice(0, 6),
      priceText,
      hasPrice: !!p && p.price > 0,
      status: findStatus(m.modelId),
    };
  });
});

// ── 运行状态展示（数据来自 /api/model-status，3 分钟刷新） ──
const statusRev = ref(0);

/** 分组侧栏的小点：取组内前 8 个模型的当前状态色。 */
function dotsOf(rows: Row[]): ModelHealth[] {
  return rows.slice(0, 8).map(r => r.status?.status || "unknown");
}

/** 单行的最近状态点：取 recent_statuses 末尾最多 12 个，无数据显示 5 个灰色点。 */
function healthDots(status: ModelStatus | undefined): ModelHealth[] {
  const recent = status?.recentStatuses ?? [];
  if (!recent.length) return Array.from({ length: 5 }, () => "unknown" as ModelHealth);
  return recent.slice(-12);
}

/** 单行状态文字：有样本显示成功率，否则显示状态中文。 */
function healthText(status: ModelStatus | undefined): string {
  if (!status || status.samples === 0) return "—";
  if (typeof status.successRate === "number") return `${Math.round(status.successRate)}%`;
  return status.status === "healthy" ? "正常" : status.status === "degraded" ? "波动" : status.status === "unhealthy" ? "异常" : "—";
}

/** hover 提示：把接口返回的状态字段完整列出。 */
function healthTitle(status: ModelStatus | undefined): string {
  if (!status) return "该模型暂无运行状态数据（API /api/model-status）";
  const parts: string[] = [
    `状态：${HEALTH_LABEL[status.status]}`,
    `成功率：${typeof status.successRate === "number" ? status.successRate.toFixed(2) + "%" : "—"}`,
    `样本数：${status.samples}`,
  ];
  parts.push(`平均延迟：${formatLatency(status.avgLatencyMs)}`);
  if (typeof status.latestLatencyMs === "number" && status.latestLatencyMs > 0) parts.push(`最近延迟：${formatLatency(status.latestLatencyMs)}`);
  if (typeof status.minLatencyMs === "number" && status.minLatencyMs > 0) parts.push(`最快：${formatLatency(status.minLatencyMs)}`);
  if (typeof status.maxLatencyMs === "number" && status.maxLatencyMs > 0) parts.push(`最慢：${formatLatency(status.maxLatencyMs)}`);
  if (typeof status.avgTps === "number" && status.avgTps > 0) parts.push(`平均 TPS：${status.avgTps.toFixed(2)}`);
  if (status.recentStatuses?.length) {
    const ok = status.recentStatuses.filter(h => h === "healthy").length;
    parts.push(`近期：${ok}/${status.recentStatuses.length} 次正常`);
  }
  if (status.updatedAt) {
    const d = new Date(status.updatedAt * 1000);
    if (!Number.isNaN(d.getTime())) parts.push(`更新：${d.toLocaleString()}`);
  }
  return parts.join("\n");
}

/** 行内副指标：延迟 · TPS · 样本数。 */
function healthMetrics(status: ModelStatus | undefined): string {
  if (!status || status.samples === 0 || status.status === "unknown") return "";
  const parts: string[] = [];
  const lat = formatLatency(status.avgLatencyMs);
  if (lat !== "—") parts.push(`延迟 ${lat}`);
  if (typeof status.avgTps === "number" && status.avgTps > 0) parts.push(`TPS ${status.avgTps.toFixed(1)}`);
  parts.push(`样本 ${status.samples}`);
  return parts.join(" · ");
}

const groups = computed<[string, Row[]][]>(() => {
  const map = new Map<string, Row[]>();
  for (const row of allRows.value) {
    const key = mode.value === "series" ? row.seriesKey : (row.channelKey || "其他");
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
});

// 分组切换后若当前组已不存在则回退到全部。
watch([groups, mode], () => {
  if (group.value !== "__all" && !groups.value.some(([name]) => name === group.value)) group.value = "__all";
});

const filteredModels = computed<Row[]>(() => {
  const needle = debouncedSearch.value.trim().toLowerCase();
  let list = allRows.value.filter(row => {
    if (filter.value === "fav" && !favorites.value.has(row.key)) return false;
    if (group.value !== "__all") {
      const key = mode.value === "series" ? row.seriesKey : (row.channelKey || "其他");
      if (key !== group.value) return false;
    }
    if (!needle) return true;
    const hay = `${row.displayName} ${row.model.modelId} ${row.series} ${row.channel} ${row.description}`.toLowerCase();
    return hay.includes(needle);
  });
  if (mode.value === "channel") {
    list = [...list].sort((a, b) => a.channelKey.localeCompare(b.channelKey) || a.displayName.localeCompare(b.displayName));
  }
  return list;
});

const selectedModel = computed(() => props.models.find(m => getNodeModelKey(m) === props.modelValue));
const selectedLabel = computed(() => {
  if (!selectedModel.value) return "选择模型";
  const p = findPricing(selectedModel.value.modelId);
  return displayNameOf(p, selectedModel.value);
});

function open(): void {
  visible.value = true;
  emit("open");
  void nextTick(() => searchInput.value?.focus());
}
function close(): void {
  visible.value = false;
}
function choose(item: Row): void {
  emit("update:modelValue", item.key);
  close();
}

function onKeydown(e: KeyboardEvent): void {
  if (visible.value && e.key === "Escape") {
    e.stopPropagation();
    close();
  }
}

let unsub: (() => void) | undefined;
let unsubStatus: (() => void) | undefined;
let statusTimer: ReturnType<typeof setInterval> | undefined;
const STATUS_REFRESH_MS = 3 * 60 * 1000;
watch(visible, v => {
  if (v) {
    unsub = onPricingUpdated(() => { pricingRev.value++; });
    void getModelPricing().then(() => { pricingRev.value++; });
    // 运行状态：订阅更新 + 3 分钟自动刷新（打开弹窗时才启动，关闭即停）
    unsubStatus = onStatusUpdated(() => { statusRev.value++; });
    const refresh = () => { void getModelStatus(true).then(() => { statusRev.value++; }); };
    refresh();
    statusTimer = setInterval(refresh, STATUS_REFRESH_MS);
    window.addEventListener("keydown", onKeydown, true);
  } else {
    unsub?.();
    unsub = undefined;
    unsubStatus?.();
    unsubStatus = undefined;
    if (statusTimer) { clearInterval(statusTimer); statusTimer = undefined; }
    window.removeEventListener("keydown", onKeydown, true);
  }
});
onBeforeUnmount(() => {
  unsub?.();
  unsubStatus?.();
  if (statusTimer) clearInterval(statusTimer);
  if (searchTimer) clearTimeout(searchTimer);
  window.removeEventListener("keydown", onKeydown, true);
});
</script>

<style lang="scss">
.mmpTrigger {
  max-width: 100%;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  color: var(--el-text-color-regular);
  > span { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .mmpTriggerLabel { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  svg { flex-shrink: 0; }
}

.mmpFade-enter-active, .mmpFade-leave-active { transition: opacity .16s ease; }
.mmpFade-enter-active .gmp, .mmpFade-leave-active .gmp { transition: transform .16s ease; }
.mmpFade-enter-from, .mmpFade-leave-to { opacity: 0; }
.mmpFade-enter-from .gmp, .mmpFade-leave-to .gmp { transform: translateY(8px) scale(.98); }

/* ───────── 模型目录选择器（对齐网页版画布 ModelPicker） ─────────
   主题：全部颜色使用本地回退的 Element Plus CSS 变量，自动跟随系统明暗主题。
   流畅度：列表用 content-visibility + contain 做按需渲染，滚动用 GPU 合成。 */
.gmp-backdrop {
  position: fixed; inset: 0; z-index: 90;
  display: grid; place-items: center; padding: 24px;
  background: var(--el-overlay-color-lighter, rgb(0 0 0 / .48));
  backdrop-filter: blur(4px);
  font-family: 'Manrope', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif;
  // 本地主题令牌：Element Plus 未注入时使用浅色回退，注入后随明暗主题自动切换。
  --gmp-bg: var(--el-bg-color, #fff);
  --gmp-bg-soft: var(--el-fill-color-lighter, #f7f7f8);
  --gmp-bg-hover: var(--el-fill-color-light, #f3f3f5);
  --gmp-border: var(--el-border-color-lighter, #e9e9eb);
  --gmp-text: var(--el-text-color-primary, #1a1a1e);
  --gmp-text-2: var(--el-text-color-regular, #46464c);
  --gmp-muted: var(--el-text-color-secondary, #8b8b95);
  --gmp-faint: var(--el-text-color-placeholder, #b6b6bf);
  --gmp-primary: var(--el-color-primary, #2563eb);
  --gmp-primary-soft: var(--el-color-primary-light-9, #eff6ff);
  --gmp-shadow: var(--el-box-shadow-light, 0 12px 40px rgb(0 0 0 / .22));
}
.gmp {
  width: min(940px, calc(100vw - 32px));
  height: min(650px, calc(100vh - 64px));
  display: flex; flex-direction: column;
  background: var(--gmp-bg); color: var(--gmp-text);
  border: 1px solid var(--gmp-border); border-radius: 16px;
  box-shadow: var(--gmp-shadow);
  overflow: hidden;
  will-change: transform;
}
.gmp-h { display: flex; align-items: center; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--gmp-border); flex: none; }
.gmp-search {
  flex: 1; display: flex; align-items: center; gap: 8px;
  padding: 0 12px; height: 38px; border-radius: 10px;
  background: var(--gmp-bg-soft); border: 1px solid transparent;
  transition: background .16s ease, border-color .16s ease, box-shadow .16s ease;
}
.gmp-search:focus-within { background: var(--gmp-bg); border-color: var(--gmp-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--gmp-primary) 18%, transparent); }
.gmp-search svg { width: 16px; height: 16px; fill: none; stroke: var(--gmp-muted); stroke-width: 2; stroke-linecap: round; }
.gmp-search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--gmp-text); font-family: inherit; font-size: 13px; font-weight: 500; }
.gmp-search input::placeholder { color: var(--gmp-faint); }
.gmp-count { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12px; font-weight: 600; color: var(--gmp-muted); white-space: nowrap; }
.gmp-mode { display: flex; padding: 3px; border-radius: 9px; background: var(--gmp-bg-soft); flex: none; }
.gmp-mode button { height: 28px; padding: 0 10px; border: 0; border-radius: 7px; background: transparent; color: var(--gmp-muted); font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; transition: background .14s ease, color .14s ease; }
.gmp-mode button[aria-selected=true] { background: var(--gmp-bg); color: var(--gmp-text); box-shadow: 0 1px 3px rgb(0 0 0 / .12); }
.gmp-x { width: 30px; height: 30px; border: 0; border-radius: 8px; background: transparent; color: var(--gmp-muted); font-family: inherit; font-size: 20px; line-height: 1; cursor: pointer; flex: none; transition: background .14s ease, color .14s ease; }
.gmp-x:hover { background: var(--gmp-bg-hover); color: var(--gmp-text); }
.gmp-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 232px 1fr; grid-template-rows: minmax(0, 1fr); }
.gmp-side {
  min-height: 0; border-right: 1px solid var(--gmp-border); padding: 10px;
  overflow-y: auto; background: var(--gmp-bg-soft);
  overscroll-behavior: contain; touch-action: pan-y; -webkit-overflow-scrolling: touch;
  scrollbar-width: thin;
}
.gmp-group { width: 100%; display: flex; align-items: center; gap: 9px; padding: 9px 10px; border: 0; border-radius: 10px; background: transparent; color: var(--gmp-text); text-align: left; cursor: pointer; transition: background .14s ease; }
.gmp-group:hover { background: var(--gmp-bg-hover); }
.gmp-group.is-on { background: var(--gmp-primary-soft); box-shadow: inset 2px 0 0 var(--gmp-primary); }
.gmp-ico { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; background: linear-gradient(135deg,#dbeafe,#bfdbfe); color: #1d4ed8; font-family: inherit; font-size: 11px; font-weight: 800; flex: none; }
.gmp-ico.c1 { background: linear-gradient(135deg,#fce7f3,#fbcfe8); color: #be185d; }
.gmp-ico.c2 { background: linear-gradient(135deg,#dcfce7,#bbf7d0); color: #15803d; }
.gmp-ico.c3 { background: linear-gradient(135deg,#fef3c7,#fde68a); color: #b45309; }
.gmp-ico.c4 { background: linear-gradient(135deg,#ede9fe,#ddd6fe); color: #6d28d9; }
.gmp-ico img { width: 18px; height: 18px; object-fit: contain; display: block; }
.gmp-vicon { width: 22px; height: 22px; border-radius: 6px; background: var(--gmp-bg-soft); display: inline-grid; place-items: center; flex: none; padding: 3px; line-height: 1; }
.gmp-vicon img { width: 100%; height: 100%; object-fit: contain; display: block; }
.gmp-group > span:not(.gmp-dots) { flex: 1; min-width: 0; display: grid; gap: 1px; }
.gmp-group b { font-family: inherit; font-size: 12.5px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gmp-group small { font-family: inherit; font-size: 10.5px; font-weight: 500; color: var(--gmp-muted); }
.gmp-dots { display: flex; flex-direction: row; align-items: center; gap: 2px; flex: none; min-width: auto; }
.gmp-dots i, .gmp-health i { display: block; flex: none; width: 4px; height: 4px; border-radius: 50%; background: var(--gmp-faint); }
/* 运行状态色：正常绿 / 波动黄 / 异常红 / 未知灰（明暗通用） */
.gmp-dots i.healthy, .gmp-health i.healthy { background: #22c55e; }
.gmp-dots i.degraded, .gmp-health i.degraded { background: #f59e0b; }
.gmp-dots i.unhealthy, .gmp-health i.unhealthy { background: #ef4444; }
.gmp-dots i.unknown, .gmp-health i.unknown, .gmp-health i { background: var(--gmp-faint); }
.gmp-main { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.gmp-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 14px; border-bottom: 1px solid var(--gmp-border); flex: none; }
.gmp-chips button { height: 26px; padding: 0 10px; border: 1px solid var(--gmp-border); border-radius: 999px; background: var(--gmp-bg); color: var(--gmp-text-2); font-family: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer; transition: border-color .14s ease, background .14s ease, color .14s ease; }
.gmp-chips button:hover { border-color: var(--gmp-muted); background: var(--gmp-bg-hover); }
.gmp-chips button[aria-pressed=true] { background: var(--gmp-text); border-color: var(--gmp-text); color: var(--gmp-bg); }
.gmp-chips small { opacity: .6; margin-left: 3px; }
.gmp-list { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 0; overscroll-behavior: contain; touch-action: pan-y; -webkit-overflow-scrolling: touch; scrollbar-width: thin; contain: layout style; }
.gmp-row { display: flex; align-items: flex-start; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--gmp-border); content-visibility: auto; contain-intrinsic-size: auto 74px; transition: background .12s ease; }
.gmp-row:hover { background: var(--gmp-bg-hover); }
.gmp-row.is-on { background: var(--gmp-primary-soft); box-shadow: inset 2px 0 0 var(--gmp-primary); }
.gmp-pick { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--gmp-text); text-align: left; cursor: pointer; }
.gmp-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.gmp-title b { font-size: 13px; font-weight: 700; }
.gmp-tag { padding: 1px 6px; border-radius: 6px; background: var(--gmp-bg-soft); color: var(--gmp-muted); font-size: 10px; font-weight: 600; }
.gmp-price { margin-left: auto; color: var(--gmp-primary); font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 11.5px; font-weight: 700; }
.gmp-sub { display: flex; align-items: center; gap: 8px; margin-top: 4px; min-width: 0; color: var(--gmp-muted); font-size: 11px; }
.gmp-sub code { font-family: 'JetBrains Mono', ui-monospace, monospace; color: var(--gmp-text-2); }
.gmp-sub span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gmp-caps { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
.gmp-caps i { padding: 1px 5px; border: 1px solid var(--gmp-border); border-radius: 5px; background: var(--gmp-bg-soft); color: var(--gmp-text-2); font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 10px; font-style: normal; font-weight: 500; }
.gmp-right { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; flex: none; }
.gmp-health {
  display: grid; grid-template-columns: repeat(auto-fill, 5px); gap: 2px; justify-content: end;
  max-width: 96px; padding: 4px 6px; border-radius: 6px; background: var(--gmp-bg-soft);
  line-height: 1; cursor: help; position: relative;
}
.gmp-health > b { grid-column: 1 / -1; font-size: 11px; font-weight: 700; text-align: right; color: var(--gmp-text-2); }
.gmp-health-metrics { grid-column: 1 / -1; font-size: 9.5px; font-weight: 500; white-space: nowrap; color: var(--gmp-muted); }
.gmp-health.is-healthy > b { color: #22c55e; }
.gmp-health.is-degraded > b { color: #f59e0b; }
.gmp-health.is-unhealthy > b { color: #ef4444; }
.gmp-health.is-none > b, .gmp-health.is-unknown > b { color: var(--gmp-faint); }
.gmp-fav { width: 26px; height: 26px; border: 0; border-radius: 7px; background: transparent; color: var(--gmp-faint); font-size: 17px; line-height: 1; cursor: pointer; transition: background .14s ease, color .14s ease; }
.gmp-fav:hover { background: var(--gmp-bg-hover); color: var(--gmp-muted); }
.gmp-fav.is-on { color: #f59e0b; }
.gmp-check { color: var(--gmp-primary); font-size: 15px; font-weight: 800; }
.gmp-empty { padding: 40px 16px; text-align: center; color: var(--gmp-muted); font-size: 13px; }
@media (max-width: 860px) {
  .gmp-h { flex-wrap: wrap; }
  .gmp-search { flex-basis: 100%; }
  .gmp-body { grid-template-columns: 1fr; }
  .gmp-side { display: flex; gap: 6px; overflow-x: auto; overflow-y: hidden; border-right: 0; border-bottom: 1px solid var(--gmp-border); padding: 8px; }
  .gmp-group { min-width: 170px; }
}
@media (prefers-reduced-motion: reduce) {
  .gmp-search, .gmp-row, .gmp-chips button, .gmp-mode button, .gmp-x, .gmp-fav { transition: none; }
  .gmp-row { content-visibility: visible; }
}
</style>