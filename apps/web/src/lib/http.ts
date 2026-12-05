import axios from "axios";
import type { AxiosRequestConfig } from "axios";

type HttpRequestConfig = Pick<AxiosRequestConfig, "data" | "headers" | "params" | "signal" | "timeout"> & {
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: string;
};
type HttpResponse<T> = { code: number; data: T; message?: string };

// ACT: 生成与供应商接口失败时广播一次，由全局修复助手提供"一键体检/修复"入口。
// 只在浏览器内派发，且只针对模型调用相关路径，避免普通接口报错也弹提示。
const repairablePath = /^\/api\/(?:ai|providers|agent|singleAgent)\//;
let lastSuggestAt = 0;

function suggestRepair(config: HttpRequestConfig, message: string, status?: number) {
  if (typeof window === "undefined" || !repairablePath.test(config.url)) return;
  const now = Date.now();
  // ACT: 30 秒内只提示一次，防止批量生成时连续弹条。
  if (now - lastSuggestAt < 30_000) return;
  const body = config.data && typeof config.data === "object" ? config.data as Record<string, unknown> : {};
  const modelId = typeof body.modelId === "string" ? body.modelId : undefined;
  const providerId = typeof body.providerId === "string" ? body.providerId : undefined;
  if (!modelId && !providerId) return;
  const mediaType = typeof body.mediaType === "string" ? body.mediaType : undefined;
  lastSuggestAt = now;
  window.dispatchEvent(new CustomEvent("toonflow:repair-suggest", {
    detail: {
      message,
      status,
      target: {
        scope: mediaType ? "media" : "text",
        providerId,
        modelId,
        ...(mediaType === "image" || mediaType === "video" || mediaType === "audio" ? { category: mediaType } : { category: "chat" }),
      },
    },
  }));
}

export default async function http<T>(config: HttpRequestConfig): Promise<T> {
  if (!/^\/api\/[a-zA-Z0-9]+(?:\/[a-zA-Z0-9]+)*$/.test(config.url)) throw new Error("请求必须使用本地接口路径");
  try {
    const { data } = await axios.request<HttpResponse<T>>({
      timeout: 25000,
      ...config,
      headers: { ...config.headers, "x-toonflow-workspace": "1" },
    });
    if (!data || typeof data.code !== "number") throw new Error("接口响应格式不正确");
    if (data.code !== 200) {
      const message = data.message || "请求失败";
      suggestRepair(config, message, data.code);
      throw Object.assign(new Error(message), { status: data.code });
    }
    return data.data;
  } catch (error) {
    if (axios.isCancel(error) || !axios.isAxiosError<{ message?: unknown }>(error)) throw error;
    const message = error.response?.data?.message;
    const text = typeof message === "string" && message ? message : error.code === "ECONNABORTED"
      ? "请求超时，请重试" : "请求失败，请检查网络连接";
    suggestRepair(config, text, error.response?.status);
    throw Object.assign(new Error(text), { status: error.response?.status });
  }
}
