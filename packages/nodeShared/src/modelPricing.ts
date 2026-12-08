// API 站公开价格目录数据源（画布节点/对话框共享）。
// 只做 GET 查询，不提交任何生成任务、不消耗额度。
// 6 小时缓存 + localStorage 兜底；网络失败时优雅降级（价格显示占位）。

import { ref } from "vue";

const PRICING_URL = "https://api.lolol1010.icu/api/pricing";
const CACHE_KEY = "toonflow:model-pricing:v1";
const TTL = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT = 12_000;

export type PricingCategory = "文本" | "图片" | "视频" | "音乐" | "音频" | "其他";

export interface PricingModel {
  modelName: string;
  description: string;
  icon: string;
  category: PricingCategory;
  /** 系列，如 Seedance 2.5 / QN 2.5 / MiniMax */
  series: string;
  /** 基准价格（展示用，单位由计费表达式决定） */
  price: number;
  billingMode: string;
  billingExpr: string;
  channelIds: number[];
  heat: number;
  tags: string[];
}

export interface PricingFile {
  fetchedAt: number;
  pricingVersion: string;
  models: PricingModel[];
}

type RawModel = {
  model_name?: unknown;
  description?: unknown;
  icon?: unknown;
  tags?: unknown;
  model_price?: unknown;
  billing_mode?: unknown;
  billing_expr?: unknown;
  channel_ids?: unknown;
  heat?: unknown;
};

let memory: PricingFile | null = null;
let pending: Promise<PricingFile> | null = null;
const listeners = new Set<() => void>();
/** 响应式版本号：价格目录更新后递增，供 computed 重新计算模型名/价格。 */
export const pricingRevision = ref(0);

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function ids(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
}

function parse(raw: unknown): PricingFile {
  const root = (raw && typeof raw === "object" ? raw : {}) as { data?: unknown; pricing_version?: unknown };
  const list = Array.isArray(root.data) ? root.data : [];
  const models: PricingModel[] = [];
  for (const item of list) {
    const m = item as RawModel;
    const modelName = str(m.model_name);
    if (!modelName) continue;
    const tags = str(m.tags).split(",").map(t => t.trim()).filter(Boolean);
    models.push({
      modelName,
      description: str(m.description),
      icon: str(m.icon),
      category: (tags[0] as PricingCategory) || "其他",
      series: tags[1] || "",
      price: num(m.model_price),
      billingMode: str(m.billing_mode),
      billingExpr: str(m.billing_expr),
      channelIds: ids(m.channel_ids),
      heat: num(m.heat),
      tags,
    });
  }
  return { fetchedAt: Date.now(), pricingVersion: str(root.pricing_version), models };
}

function readCache(): PricingFile | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const text = localStorage.getItem(CACHE_KEY);
    if (!text) return null;
    const parsed = JSON.parse(text) as PricingFile;
    if (!parsed || !Array.isArray(parsed.models) || typeof parsed.fetchedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(file: PricingFile): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(CACHE_KEY, JSON.stringify(file));
  } catch {
    // 存储配额不足忽略，内存缓存仍有效
  }
}

function notify(): void {
  pricingRevision.value++;
  for (const listener of listeners) {
    try { listener(); } catch { /* 单个监听异常不影响其它 */ }
  }
}

/** 读取价格目录：内存 → 未过期 localStorage → 网络刷新（失败回退旧缓存）。 */
export async function getModelPricing(force = false): Promise<PricingFile> {
  const now = Date.now();
  if (!force && memory && now - memory.fetchedAt < TTL) return memory;
  if (pending) return pending;

  pending = (async () => {
    const fallback = memory ?? readCache();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
      let response: Response;
      try {
        response = await fetch(PRICING_URL, { signal: controller.signal, cache: "no-store" });
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const file = parse(await response.json());
      if (!file.models.length) throw new Error("空价格目录");
      memory = file;
      writeCache(file);
      notify();
      return file;
    } catch {
      memory = fallback ?? { fetchedAt: 0, pricingVersion: "", models: [] };
      notify();
      return memory;
    } finally {
      pending = null;
    }
  })();

  return pending;
}

/** 同步读取当前已缓存的价格索引（组件渲染用，未加载完成时返回上次缓存/空）。 */
export function currentPricing(): PricingFile {
  return memory ?? readCache() ?? { fetchedAt: 0, pricingVersion: "", models: [] };
}

/** 订阅价格目录更新，返回取消订阅函数。 */
export function onPricingUpdated(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 按 model_name 查单模型价格信息。 */
export function findPricing(modelName: string): PricingModel | undefined {
  return currentPricing().models.find(m => m.modelName === modelName);
}

/** 格式化价格用于展示。 */
export function formatModelPrice(model: PricingModel | undefined): string {
  if (!model) return "—";
  if (model.price <= 0) return "免费";
  return `¥${Number.isInteger(model.price) ? model.price : Number(model.price.toFixed(4))}`;
}

/** 从计费表达式推断简短计费标签。 */
export function billingLabel(model: PricingModel | undefined): string {
  if (!model) return "";
  const expr = model.billingExpr.toLowerCase();
  if (expr.includes("seconds") || expr.includes("duration")) return "按时长";
  if (expr.includes("per_call")) return "按次";
  if (model.billingMode === "tiered_expr") return "阶梯计费";
  return model.billingMode || "";
}
