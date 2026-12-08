<template>
  <el-popover
    v-model:visible="visible"
    trigger="click"
    placement="bottom-start"
    :width="pickerWidth"
    :show-arrow="false"
    popper-class="mediaModelPickerPopover"
    :popper-style="{ padding: 0 }">
    <template #reference>
      <slot name="reference" :open="() => (visible = true)">
        <el-button class="mmpTrigger" text :disabled="disabled" aria-label="选择模型">
          <modelIcon v-if="selectedModel" :model="selectedModel.modelId" :size="15" />
          <modelLabel class="mmpTriggerLabel" :label="selectedLabel" :providerId="selectedModel?.providerId" :modelId="selectedModel?.modelId" />
          <icon-chevron-down :size="14" aria-hidden="true" />
        </el-button>
      </slot>
    </template>

    <div class="mmp" :style="{ '--mmp-rows': visibleRows }">
      <!-- 顶部工具条：搜索 + 视图切换 + 关闭 -->
      <div class="mmpToolbar">
        <el-input v-model="search" class="mmpSearch" :prefix-icon="IconSearch" placeholder="搜索模型名称、代号或系列..." clearable />
        <span class="mmpCount">{{ filteredModels.length }} ↑</span>
        <el-segmented v-model="viewMode" class="mmpViewSwitch" :options="viewOptions" size="small" />
        <button class="mmpClose" type="button" aria-label="关闭" @click="visible = false"><icon-x :size="16" /></button>
      </div>

      <div class="mmpBody">
        <!-- 左侧分类导航 -->
        <aside class="mmpSidebar">
          <div
            v-for="cat in sidebarItems"
            :key="cat.key"
            class="mmpSideItem"
            :class="{ active: activeSide === cat.key }"
            role="button"
            @click="activeSide = cat.key">
            <span class="mmpSideIcon" v-html="cat.iconHtml"></span>
            <span class="mmpSideText">
              <span class="mmpSideLabel">{{ cat.label }}</span>
              <span class="mmpSideCount">{{ cat.count }} 个模型</span>
            </span>
            <span class="mmpSideDots">••••</span>
          </div>
        </aside>

        <!-- 右侧主区 -->
        <section class="mmpMain">
          <div class="mmpChips">
            <button class="mmpChip" :class="{ active: seriesFilter === '__all' }" type="button" @click="seriesFilter = '__all'">全部</button>
            <button class="mmpChip" :class="{ active: seriesFilter === '__fav' }" type="button" @click="seriesFilter = '__fav'">☆ 收藏 {{ favorites.size }}</button>
            <button
              v-for="s in seriesList"
              :key="s.name"
              class="mmpChip"
              :class="{ active: seriesFilter === s.name }"
              type="button"
              @click="seriesFilter = s.name">
              {{ s.name }} <em>{{ s.count }}</em>
            </button>
          </div>

          <div class="mmpList" v-loading="loading">
            <article
              v-for="item in filteredModels"
              :key="item.key"
              class="mmpCard"
              :class="{ selected: item.key === modelValue }"
              @click="choose(item)">
              <div class="mmpCardIcon"><modelIcon :model="item.model.modelId" :size="20" /></div>
              <div class="mmpCardBody">
                <div class="mmpCardHead">
                  <span class="mmpCardName">{{ item.displayName }}</span>
                  <span v-if="item.channel" class="mmpTag channel">{{ item.channel }}</span>
                  <span v-if="item.billing" class="mmpTag billing">{{ item.billing }}</span>
                </div>
                <p class="mmpCardDesc">{{ item.description }}</p>
                <div class="mmpCardParams">
                  <span v-for="tag in item.paramTags" :key="tag" class="mmpParam">{{ tag }}</span>
                  <span class="mmpPrice">{{ item.priceText }}</span>
                </div>
              </div>
              <div class="mmpCardActions">
                <button class="mmpFav" type="button" :aria-label="item.favorite ? '取消收藏' : '收藏'" @click.stop="toggleFav(item.key)">
                  <icon-star-filled v-if="item.favorite" :size="16" />
                  <icon-star v-else :size="16" />
                </button>
                <span class="mmpCheck"><icon-check :size="16" v-if="item.key === modelValue" /></span>
              </div>
            </article>
            <div v-if="!filteredModels.length && !loading" class="mmpEmpty">没有匹配的模型</div>
          </div>
        </section>
      </div>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { IconCheck, IconChevronDown, IconSearch, IconStar, IconStarFilled, IconX } from "@tabler/icons-vue";
import { modelIcon } from "@toonflow/model-icons";
import modelLabel from "./modelLabel.vue";
import { getNodeModelKey } from "@toonflow/nodes-scaffold/runtime";
import {
  billingLabel,
  findPricing,
  formatModelPrice,
  getModelPricing,
  onPricingUpdated,
  type PricingModel,
} from "../modelPricing";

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
}>(), {
  types: () => ["image", "video", "audio"],
  disabled: false,
  width: 960,
  visibleRows: 6,
});
const emit = defineEmits<{ "update:modelValue": [value: string]; open: [] }>();

const visible = ref(false);
const search = ref("");
const viewMode = ref<"series" | "channel">("series");
const seriesFilter = ref("__all");
const activeSide = ref("__all");
const loading = ref(false);
const pricingRev = ref(0);
const favorites = ref<Set<string>>(loadFavorites());

const pickerWidth = computed(() => `min(${props.width}px, calc(100vw - 32px))`);
const viewOptions = [{ label: "按系列", value: "series" }, { label: "按渠道", value: "channel" }];

// 稳定的系列图标（用彩色圆点区分，风格贴近截图）
const SERIES_COLORS = ["#6366f1", "#0ea5e9", "#f59e0b", "#10b981", "#ec4899", "#8b5cf6", "#14b8a6", "#ef4444"];
const dot = (color: string) => `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color}"></span>`;

function loadFavorites(): Set<string> {
  try {
    if (typeof localStorage === "undefined") return new Set();
    const raw = localStorage.getItem("toonflow:media-model-favorites");
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
function saveFavorites(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem("toonflow:media-model-favorites", JSON.stringify([...favorites.value]));
  } catch { /* 忽略存储异常 */ }
}
function toggleFav(key: string): void {
  if (favorites.value.has(key)) favorites.value.delete(key);
  else favorites.value.add(key);
  saveFavorites();
  favorites.value = new Set(favorites.value);
}

// 分类：把 pricing 的 category 归一到左侧导航项
function normCategory(p: PricingModel | undefined): string {
  if (!p) return "其他";
  const category: string = p.category;
  if (category === "图片" || category === "图像") return "image";
  if (category === "视频" || category === "视频超分") return "video";
  if (p.category === "音乐" || p.category === "音频") return "audio";
  if (p.category === "文本") return "text";
  return "其他";
}

type Row = {
  key: string;
  model: PickerModel;
  displayName: string;
  description: string;
  channel: string;
  billing: string;
  paramTags: string[];
  priceText: string;
  series: string;
  category: string;
  favorite: boolean;
};

const rows = computed<Row[]>(() => {
  // 触发 pricingRev 依赖
  void pricingRev.value;
  const allowed = new Set(props.types);
  return props.models
    .filter(m => allowed.has(m.type))
    .map(m => {
      const p = findPricing(m.modelId);
      const key = getNodeModelKey(m);
      const cat = normCategory(p);
      const series = p?.series || (m.providerLabel || "其他");
      // 渠道：modelId 前缀（如 MAX-/MMX-/ac-）作为渠道标识
      const channel = channelOf(m.modelId);
      const paramTags: string[] = [];
      if (m.type === "image") {
        const sizes = m.imageSizes ?? [];
        const ratios = m.imageRatios ?? [];
        if (sizes.length) paramTags.push(`尺寸 ${sizes.slice(0, 3).join("/")}`);
        if (ratios.length) paramTags.push(`比例 ${ratios.slice(0, 3).join("/")}`);
      } else if (m.type === "video") {
        const map = m.durationResolutionMap ?? [];
        const durs = [...new Set(map.flatMap(x => x.duration ?? []))].slice(0, 3);
        const res = [...new Set(map.flatMap(x => x.resolution ?? []))].slice(0, 3);
        if (durs.length) paramTags.push(`${durs.join("/")}s`);
        if (res.length) paramTags.push(res.join("/"));
      }
      return {
        key,
        model: m,
        displayName: p ? prettyName(p.modelName) : (m.label || m.modelId),
        description: p?.description || "",
        channel,
        billing: billingLabel(p),
        paramTags,
        priceText: formatModelPrice(p),
        series,
        category: cat,
        favorite: favorites.value.has(key),
      };
    });
});

// 左侧分类项：全部 + 类型 + 系列（带数量）
type SideItem = { key: string; label: string; count: number; iconHtml: string };
const sidebarItems = computed<SideItem[]>(() => {
  const all = rows.value;
  const items: SideItem[] = [{ key: "__all", label: "全部模型", count: all.length, iconHtml: dot("#6366f1") }];
  const typeMeta: Record<string, { label: string; icon: string }> = {
    video: { label: "video", icon: "#0ea5e9" },
    image: { label: "image", icon: "#f59e0b" },
    audio: { label: "audio", icon: "#10b981" },
  };
  for (const [type, meta] of Object.entries(typeMeta)) {
    const count = all.filter(r => r.category === type).length;
    if (count) items.push({ key: `type:${type}`, label: meta.label, count, iconHtml: dot(meta.icon) });
  }
  for (const s of seriesList.value) {
    items.push({ key: `series:${s.name}`, label: s.name, count: s.count, iconHtml: dot(seriesColor(s.name)) });
  }
  return items;
});

const seriesList = computed(() => {
  const map = new Map<string, number>();
  for (const r of rows.value) {
    if (!r.series) continue;
    map.set(r.series, (map.get(r.series) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
});

const filteredModels = computed(() => {
  let list = rows.value;
  // 左侧分类过滤
  if (activeSide.value.startsWith("type:")) {
    const t = activeSide.value.slice(5);
    list = list.filter(r => r.category === t);
  } else if (activeSide.value.startsWith("series:")) {
    const s = activeSide.value.slice(7);
    list = list.filter(r => r.series === s);
  }
  // chips 系列过滤
  if (seriesFilter.value === "__fav") list = list.filter(r => r.favorite);
  else if (seriesFilter.value !== "__all") list = list.filter(r => r.series === seriesFilter.value);
  // 搜索
  const q = search.value.trim().toLowerCase();
  if (q) {
    list = list.filter(r =>
      r.displayName.toLowerCase().includes(q) ||
      r.model.modelId.toLowerCase().includes(q) ||
      r.series.toLowerCase().includes(q) ||
      r.description.toLowerCase().includes(q));
  }
  // 按渠道视图排序：按渠道聚合
  if (viewMode.value === "channel") {
    list = [...list].sort((a, b) => a.channel.localeCompare(b.channel) || a.displayName.localeCompare(b.displayName));
  }
  return list;
});

const selectedModel = computed(() => props.models.find(m => getNodeModelKey(m) === props.modelValue));
const selectedLabel = computed(() => {
  if (!selectedModel.value) return "选择模型";
  const p = findPricing(selectedModel.value.modelId);
  return p ? prettyName(p.modelName) : (selectedModel.value.label || selectedModel.value.modelId);
});

function prettyName(name: string): string {
  // 与 API 站 model_name 保持一致，不做改写。
  return name;
}
function channelOf(modelId: string): string {
  const m = modelId.match(/^([A-Za-z]+)[-_]/);
  if (!m) return "";
  const p = m[1].toUpperCase();
  return p && p.length <= 6 ? `${p} 渠道` : "";
}
function seriesColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return SERIES_COLORS[Math.abs(h) % SERIES_COLORS.length]!;
}
function choose(item: Row): void {
  emit("update:modelValue", item.key);
  visible.value = false;
}

let unsub: (() => void) | undefined;
watch(visible, v => {
  if (v) {
    emit("open");
    unsub = onPricingUpdated(() => { pricingRev.value++; });
    void getModelPricing().then(() => { pricingRev.value++; });
  } else if (unsub) {
    unsub();
    unsub = undefined;
  }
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

.mediaModelPickerPopover.el-popover.el-popper {
  padding: 0 !important;
  border-radius: 12px;
  overflow: hidden;
}

.mmp {
  width: 100%;
  color: var(--el-text-color-primary);
  font-size: 13px;

  .mmpToolbar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    .mmpSearch { flex: 1; }
    .mmpCount { color: var(--el-text-color-secondary); font-size: 12px; white-space: nowrap; }
    .mmpViewSwitch { flex-shrink: 0; }
    .mmpClose {
      display: inline-flex; align-items: center; justify-content: center;
      width: 26px; height: 26px; border: 0; border-radius: 6px;
      background: transparent; color: var(--el-text-color-secondary); cursor: pointer;
      &:hover { background: var(--el-fill-color-light); }
    }
  }

  .mmpBody { display: flex; min-height: 240px; max-height: calc(200px + var(--mmp-row-h, 72px) * var(--mmp-rows, 6)); }

  .mmpSidebar {
    width: 168px; flex-shrink: 0; overflow-y: auto;
    padding: 8px 6px; border-right: 1px solid var(--el-border-color-lighter);
    background: var(--el-fill-color-lighter);

    .mmpSideItem {
      display: flex; align-items: center; gap: 8px;
      padding: 8px 10px; margin-bottom: 2px; border-radius: 8px; cursor: pointer;
      &:hover { background: var(--el-fill-color); }
      &.active { background: var(--el-color-primary-light-9); }
      &.active .mmpSideLabel { color: var(--el-color-primary); font-weight: 600; }

      .mmpSideIcon { flex-shrink: 0; display: inline-flex; }
      .mmpSideText { display: flex; flex-direction: column; min-width: 0; flex: 1; }
      .mmpSideLabel { font-size: 13px; line-height: 18px; }
      .mmpSideCount { font-size: 11px; color: var(--el-text-color-secondary); }
      .mmpSideDots { color: var(--el-text-color-placeholder); font-size: 10px; letter-spacing: 1px; }
    }
  }

  .mmpMain { flex: 1; min-width: 0; display: flex; flex-direction: column; }

  .mmpChips {
    display: flex; flex-wrap: wrap; gap: 6px;
    padding: 10px 14px; border-bottom: 1px solid var(--el-border-color-lighter);

    .mmpChip {
      padding: 4px 12px; border: 1px solid var(--el-border-color-lighter);
      border-radius: 16px; background: var(--el-fill-color-blank);
      color: var(--el-text-color-regular); font-size: 12px; cursor: pointer; white-space: nowrap;
      em { font-style: normal; color: var(--el-text-color-secondary); margin-left: 2px; }
      &:hover { border-color: var(--el-color-primary-light-5); }
      &.active {
        background: var(--el-color-primary-light-9);
        border-color: var(--el-color-primary);
        color: var(--el-color-primary); font-weight: 600;
      }
    }
  }

  .mmpList { flex: 1; overflow-y: auto; padding: 6px 10px 10px; }

  .mmpCard {
    display: flex; align-items: flex-start; gap: 12px;
    padding: 12px; margin: 4px 0; border: 1px solid transparent;
    border-radius: 10px; cursor: pointer;
    &:hover { background: var(--el-fill-color-light); }
    &.selected {
      background: var(--el-color-primary-light-9);
      border-color: var(--el-color-primary-light-5);
    }

    .mmpCardIcon {
      flex-shrink: 0; width: 34px; height: 34px; border-radius: 8px;
      display: inline-flex; align-items: center; justify-content: center;
      background: var(--el-fill-color); color: var(--el-color-primary);
    }

    .mmpCardBody { flex: 1; min-width: 0; }

    .mmpCardHead { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .mmpCardName { font-size: 14px; font-weight: 600; }

    .mmpTag {
      padding: 1px 7px; border-radius: 4px; font-size: 11px; line-height: 18px;
      &.channel { background: #eef2ff; color: #4f46e5; }
      &.billing { background: #ecfdf5; color: #059669; }
    }

    .mmpCardDesc {
      margin: 6px 0 8px; color: var(--el-text-color-secondary);
      font-size: 12px; line-height: 1.5;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
    }

    .mmpCardParams { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .mmpParam {
      padding: 1px 6px; border: 1px solid var(--el-border-color-lighter);
      border-radius: 4px; color: var(--el-text-color-secondary); font-size: 11px;
    }
    .mmpPrice { margin-left: auto; color: #e11d48; font-weight: 600; font-size: 13px; }

    .mmpCardActions { display: flex; flex-direction: column; align-items: center; gap: 10px; flex-shrink: 0; }
    .mmpFav {
      border: 0; background: transparent; cursor: pointer; padding: 2px;
      color: var(--el-text-color-placeholder);
      &:hover { color: #f59e0b; }
    }
    .mmpCheck {
      width: 18px; height: 18px; border-radius: 50%;
      display: inline-flex; align-items: center; justify-content: center;
      color: var(--el-color-primary);
    }
  }

  .mmpEmpty { padding: 40px 0; text-align: center; color: var(--el-text-color-secondary); }
}
</style>
