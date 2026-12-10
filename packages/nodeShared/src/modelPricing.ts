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
  /** 计费维度：seconds/resolution/image_count 等 */
  billingUsage: BillingUsage[];
  channelIds: number[];
  heat: number;
  tags: string[];
  /** 从描述 + 计费表达式解析出的固定参数 */
  capabilities: ModelCapabilities;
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
  billing_usage_schema?: unknown;
  channel_ids?: unknown;
  heat?: unknown;
};

/** 计费用量维度（来自 billing_usage_schema），如 seconds / resolution / image_count。 */
export type BillingUsage = { key: string; unit: string };
/** 模型支持的固定参数（合并 pricing 描述 + catalog 能力）。 */
export type ModelCapabilities = {
  durations?: number[];
  resolutions?: string[];
  ratios?: string[];
  /** 时长范围 [min,max]，从描述解析 */
  durationMin?: number;
  durationMax?: number;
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

/** 解析 billing_usage_schema 的键与单位。 */
function parseBillingUsage(value: unknown): BillingUsage[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const out: BillingUsage[] = [];
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const item = raw && typeof raw === "object" ? raw as { unit?: unknown } : {};
    out.push({ key, unit: str(item.unit) });
  }
  return out;
}

const RESOLUTION_RE = /\b(480p|720p|1080p|2k|4k)\b/gi;
const RATIO_RE = /\b(\d{1,2}:\d{1,2})\b/g;
// 描述中的时长范围："4–30 秒" / "5-30 秒" / "5 ~ 30s" / "时长 10 秒"
const DURATION_RANGE_RE = /(\d{1,3})\s*(?:[-–~至]|to)\s*(\d{1,3})\s*(?:秒|s\b)/i;

/** 从描述 + 计费表达式合并解析模型的固定参数。 */
function parseCapabilities(description: string, billingExpr: string, usage: BillingUsage[]): ModelCapabilities {
  const caps: ModelCapabilities = {};
  const resolutions = new Set<string>();
  const ratios = new Set<string>();
  for (const match of description.matchAll(RESOLUTION_RE)) resolutions.add(match[1].toUpperCase());
  for (const match of description.matchAll(RATIO_RE)) ratios.add(match[1]);
  // 计费表达式里的 tier("720p", …) / tier("480p", …) 也算可用分辨率档位
  for (const match of billingExpr.matchAll(/tier\(\s*["']([^"']+)["']/gi)) {
    const tier = match[1];
    if (/^\d{3,4}p$/i.test(tier) || /^[24]k$/i.test(tier)) resolutions.add(tier.toUpperCase());
  }
  const range = description.match(DURATION_RANGE_RE);
  if (range) {
    caps.durationMin = Number(range[1]);
    caps.durationMax = Number(range[2]);
    // 生成离散时长档位：范围 <= 60 秒时按常见 5 秒步长铺开，便于 UI 选择。
    const lo = caps.durationMin, hi = caps.durationMax;
    if (hi > lo && hi <= 60) {
      const step = hi - lo <= 12 ? 1 : 5;
      const list: number[] = [];
      for (let d = lo; d <= hi; d += step) list.push(d);
      if (list[list.length - 1] !== hi) list.push(hi);
      caps.durations = list;
    }
  }
  if (resolutions.size) caps.resolutions = [...resolutions];
  if (ratios.size) caps.ratios = [...ratios];
  return caps;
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
    const description = str(m.description);
    const billingExpr = str(m.billing_expr);
    const billingUsage = parseBillingUsage(m.billing_usage_schema);
    models.push({
      modelName,
      description,
      icon: str(m.icon),
      category: (tags[0] as PricingCategory) || "其他",
      series: tags[1] || "",
      price: num(m.model_price),
      billingMode: str(m.billing_mode),
      billingExpr,
      billingUsage,
      channelIds: ids(m.channel_ids),
      heat: num(m.heat),
      tags,
      capabilities: parseCapabilities(description, billingExpr, billingUsage),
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

export type LocalPriceInput = {
  modelId: string;
  mediaType: "image" | "video" | "audio";
  duration?: number;
  size?: string;
  count?: number;
};
export type LocalPrice = { price: string; tips: string; totalAmount: number };

/**
 * 本地估价：仅用 /api/pricing 的公开单价 + 计费维度估算，不调用任何生成接口、不消耗额度。
 * 单价取 model_price（按秒模型即为每秒单价，按次模型即为单次单价）；时长/数量来自节点参数。
 * 无法得到有效单价时返回 null，交由服务端报价流程处理。
 */
export function estimateLocalPrice(input: LocalPriceInput): LocalPrice | null {
  const model = findPricing(input.modelId);
  if (!model) return null;
  const unit = model.price;
  if (!Number.isFinite(unit) || unit < 0) return null;
  const perSecond = model.billingUsage.some(u => u.key === "seconds")
    || /u\(["']seconds["']\)/i.test(model.billingExpr);
  let total: number;
  let basis: string;
  if (perSecond && input.mediaType !== "image" && typeof input.duration === "number" && input.duration > 0) {
    total = unit * input.duration;
    basis = `¥${unit}/秒 × ${input.duration} 秒`;
  } else {
    const count = Math.max(1, Math.floor(input.count ?? 1));
    total = unit * count;
    basis = count > 1 ? `¥${unit}/次 × ${count}` : `¥${unit}/次`;
  }
  const totalAmount = Number(total.toFixed(4));
  return {
    price: `¥${totalAmount}`,
    tips: `参考价（${basis}），以实际用量结算 · API 公开定价`,
    totalAmount,
  };
}

/** 供画布读取模型的固定参数（时长档位/分辨率/比例）。 */
export function findCapabilities(modelId: string): ModelCapabilities | undefined {
  return findPricing(modelId)?.capabilities;
}
