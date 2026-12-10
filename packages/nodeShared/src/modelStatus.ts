// API 站公开模型运行状态数据源（画布节点共享）。
// 只做 GET 查询，不提交任何生成任务、不消耗额度。
// 3 分钟自动刷新 + localStorage 兜底；网络失败时优雅降级（状态显示占位）。

import { ref } from "vue";

const STATUS_URL = "https://api.lolol1010.icu/api/model-status";
const CACHE_KEY = "toonflow:model-status:v1";
const TTL = 3 * 60 * 1000;
const REQUEST_TIMEOUT = 12_000;

export type ModelHealth = "healthy" | "degraded" | "unhealthy" | "unknown";

export interface ModelStatus {
  model: string;
  tags: string;
  icon: string;
  status: ModelHealth;
  successRate: number | null;
  avgLatencyMs: number | null;
  avgTps: number | null;
  samples: number;
  recentStatuses: ModelHealth[];
  latestLatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  updatedAt: number;
}

export interface StatusFile {
  fetchedAt: number;
  updatedAt: number;
  windowHours: number;
  models: ModelStatus[];
}

type RawModel = {
  model?: unknown;
  tags?: unknown;
  icon?: unknown;
  status?: unknown;
  success_rate?: unknown;
  avg_latency_ms?: unknown;
  avg_tps?: unknown;
  samples?: unknown;
  recent_statuses?: unknown;
  latest_latency_ms?: unknown;
  min_latency_ms?: unknown;
  max_latency_ms?: unknown;
  updated_at?: unknown;
};

const HEALTH_VALUES = new Set<ModelHealth>(["healthy", "degraded", "unhealthy", "unknown"]);

let memory: StatusFile | null = null;
let pending: Promise<StatusFile> | null = null;
const listeners = new Set<() => void>();
/** 响应式版本号：状态数据更新后递增，供 computed 重新计算模型状态。 */
export const statusRevision = ref(0);

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function numOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function health(value: unknown): ModelHealth {
  return HEALTH_VALUES.has(value as ModelHealth) ? (value as ModelHealth) : "unknown";
}

function parse(raw: unknown): StatusFile {
  const root = (raw && typeof raw === "object" ? raw : {}) as { data?: unknown };
  const data = (root.data && typeof root.data === "object" ? root.data : {}) as {
    updated_at?: unknown;
    window_hours?: unknown;
    models?: unknown;
  };
  const list = Array.isArray(data.models) ? data.models : [];
  const models: ModelStatus[] = [];
  for (const item of list) {
    const m = item as RawModel;
    const model = str(m.model);
    if (!model) continue;
    const recent = Array.isArray(m.recent_statuses)
      ? m.recent_statuses.map(health)
      : [];
    models.push({
      model,
      tags: str(m.tags),
      icon: str(m.icon),
      status: health(m.status),
      successRate: numOrNull(m.success_rate),
      avgLatencyMs: numOrNull(m.avg_latency_ms),
      avgTps: numOrNull(m.avg_tps),
      samples: typeof m.samples === "number" && Number.isFinite(m.samples) ? m.samples : 0,
      recentStatuses: recent,
      latestLatencyMs: numOrNull(m.latest_latency_ms),
      minLatencyMs: numOrNull(m.min_latency_ms),
      maxLatencyMs: numOrNull(m.max_latency_ms),
      updatedAt: typeof m.updated_at === "number" && Number.isFinite(m.updated_at) ? m.updated_at : 0,
    });
  }
  return {
    fetchedAt: Date.now(),
    updatedAt: typeof data.updated_at === "number" && Number.isFinite(data.updated_at) ? data.updated_at : 0,
    windowHours: typeof data.window_hours === "number" && Number.isFinite(data.window_hours) ? data.window_hours : 0,
    models,
  };
}

function readCache(): StatusFile | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const text = localStorage.getItem(CACHE_KEY);
    if (!text) return null;
    const parsed = JSON.parse(text) as StatusFile;
    if (!parsed || !Array.isArray(parsed.models) || typeof parsed.fetchedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(file: StatusFile): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(CACHE_KEY, JSON.stringify(file));
  } catch {
    // 存储配额不足忽略，内存缓存仍有效
  }
}

function notify(): void {
  statusRevision.value++;
  for (const listener of listeners) {
    try { listener(); } catch { /* 单个监听异常不影响其它 */ }
  }
}

/** 读取模型状态：内存 → 未过期 localStorage → 网络刷新（失败回退旧缓存）。 */
export async function getModelStatus(force = false): Promise<StatusFile> {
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
        response = await fetch(STATUS_URL, { signal: controller.signal, cache: "no-store" });
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const file = parse(await response.json());
      if (!file.models.length) throw new Error("空模型状态目录");
      memory = file;
      writeCache(file);
      notify();
      return file;
    } catch {
      memory = fallback ?? { fetchedAt: 0, updatedAt: 0, windowHours: 0, models: [] };
      notify();
      return memory;
    } finally {
      pending = null;
    }
  })();

  return pending;
}

/** 同步读取当前已缓存的状态索引（组件渲染用，未加载完成时返回上次缓存/空）。 */
export function currentStatus(): StatusFile {
  return memory ?? readCache() ?? { fetchedAt: 0, updatedAt: 0, windowHours: 0, models: [] };
}

/** 订阅状态更新，返回取消订阅函数。 */
export function onStatusUpdated(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 按 model 名查单模型状态。 */
export function findStatus(modelName: string): ModelStatus | undefined {
  return currentStatus().models.find(m => m.model === modelName);
}

/** 延迟人性化：毫秒/秒。 */
export function formatLatency(ms: number | null): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

/** 状态中文标签。 */
export const HEALTH_LABEL: Record<ModelHealth, string> = {
  healthy: "正常", degraded: "波动", unhealthy: "异常", unknown: "未知",
};
