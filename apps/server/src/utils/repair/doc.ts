import type { ModelContract, RepairAuth } from "@/utils/repair/catalog";
import { getModelContract } from "@/utils/repair/catalog";
import type { RepairCategory, RepairDoc } from "@/utils/repair/schema";

// ACT: 把模型接入契约渲染成「小助手可阅读」的 markdown 文本。
// 同一份文本既用于前端展示，也作为 LLM 的唯一事实来源，避免模型凭记忆编造字段。

const categoryLabel: Record<string, string> = { chat: "文本对话", image: "图像生成", video: "视频生成", audio: "语音/音乐生成" };

function endpointLines(contract: ModelContract) {
  const rows: string[] = [];
  const push = (name: string, value?: { method?: string; path?: string; content_type?: string }) => {
    if (!value?.path) return;
    rows.push(`| ${name} | ${value.method ?? "GET"} | \`${value.path}\` | ${value.content_type ?? "-"} |`);
  };
  push("提交", contract.endpoints?.submit);
  push("轮询", contract.endpoints?.poll);
  push("下载", contract.endpoints?.content ?? contract.response?.content);
  if (!rows.length) return "";
  return ["## 端点", "", "| 用途 | 方法 | 路径 | Content-Type |", "| --- | --- | --- | --- |", ...rows, ""].join("\n");
}

function fieldLines(contract: ModelContract) {
  const fields = contract.request?.fields ?? [];
  if (!fields.length) return "";
  const rows = fields.map(field => {
    const enumText = Array.isArray(field.enum) && field.enum.length ? field.enum.map(value => String(value)).join(" / ") : "-";
    const fallback = field.default === undefined || field.default === null ? "-" : JSON.stringify(field.default);
    return `| \`${field.name ?? "-"}\` | ${field.type ?? "-"} | ${field.required ? "是" : "否"} | ${enumText} | ${fallback} | ${field.description ?? "-"} |`;
  });
  return ["## 请求字段", "", "| 字段 | 类型 | 必填 | 可选值 | 默认值 | 说明 |", "| --- | --- | --- | --- | --- | --- |", ...rows, ""].join("\n");
}

function sampleBlock(contract: ModelContract) {
  const sample = contract.request?.sample;
  if (!sample || typeof sample !== "object") return "";
  return ["## 请求示例", "", "```json", JSON.stringify(sample, null, 2).slice(0, 4000), "```", ""].join("\n");
}

function responseLines(contract: ModelContract) {
  const response = contract.response;
  if (!response) return "";
  const rows: string[] = [];
  if (response.mode) rows.push(`- 响应模式：\`${response.mode}\``);
  if (contract.request?.model_field) rows.push(`- 模型字段：\`${contract.request.model_field}\``);
  if (response.submit?.id_path) rows.push(`- 任务 ID 路径：\`${response.submit.id_path}\``);
  if (response.result_path) rows.push(`- 结果路径：\`${response.result_path}\``);
  if (response.b64_path) rows.push(`- Base64 路径：\`${response.b64_path}\``);
  if (response.poll?.status_path) rows.push(`- 轮询状态路径：\`${response.poll.status_path}\``);
  if (response.poll?.success?.length) rows.push(`- 成功状态值：${response.poll.success.map(value => `\`${value}\``).join("、")}`);
  if (response.poll?.failure?.length) rows.push(`- 失败状态值：${response.poll.failure.map(value => `\`${value}\``).join("、")}`);
  if (response.poll?.result_path) rows.push(`- 轮询结果路径：\`${response.poll.result_path}\``);
  if (response.poll?.error_path) rows.push(`- 错误信息路径：\`${response.poll.error_path}\``);
  if (response.error_path) rows.push(`- 顶层错误路径：\`${response.error_path}\``);
  if (!rows.length) return "";
  return ["## 响应解析", "", ...rows, ""].join("\n");
}

function capabilityLines(contract: ModelContract) {
  const capabilities = contract.capabilities;
  if (!capabilities) return "";
  const rows: string[] = [];
  if (capabilities.resolutions?.length) rows.push(`- 分辨率：${capabilities.resolutions.join("、")}`);
  if (capabilities.aspect_ratios?.length) rows.push(`- 宽高比：${capabilities.aspect_ratios.join("、")}`);
  if (capabilities.durations?.length) rows.push(`- 时长（秒）：${capabilities.durations.join("、")}`);
  if (capabilities.max_images) rows.push(`- 最多参考图：${capabilities.max_images}`);
  if (capabilities.max_videos) rows.push(`- 最多参考视频：${capabilities.max_videos}`);
  if (capabilities.max_audios) rows.push(`- 最多参考音频：${capabilities.max_audios}`);
  if (!rows.length) return "";
  return ["## 能力约束", "", ...rows, "", "> 请求参数超出以上范围会被网关拒绝，属于参数错误而非网络错误。", ""].join("\n");
}

const commonErrors = [
  "## 常见错误对照",
  "",
  "| 现象 | 真实原因 | 处理 |",
  "| --- | --- | --- |",
  "| `401` / `invalid api key` | 密钥无效、被禁用或带上了 `Bearer ` 前缀重复拼接 | 重新填写密钥，只保留 `sk-…` 本体 |",
  "| `403` / `无权限` | 账号分组未开通该模型 | 在控制台确认分组与模型权限 |",
  "| `404` + `model not found` | 模型 ID 拼错或已下线 | 从模型列表重新选择，不要手输 |",
  "| `404` + `Not Found`（无 model 字样） | Base URL 少了或多了 `/v1`、协议选错 | 校正 API 地址与连接协议 |",
  "| `400` + `unsupported parameter` | 协议不匹配（如把 Anthropic 接口当 OpenAI 调用） | 切换连接协议 |",
  "| `429` | 限流或并发超限 | 降低并发，稍后重试 |",
  "| `insufficient balance` / `quota` | 余额或额度不足 | 充值或更换密钥 |",
  "| `ETIMEDOUT` / `ENOTFOUND` / `self signed certificate` | 网络不可达、DNS 或证书问题 | 检查代理与系统时间 |",
  "",
].join("\n");

function header(title: string, category?: string, live = true) {
  return [
    `# ${title}`,
    "",
    `- 分类：${categoryLabel[category ?? ""] ?? category ?? "未知"}`,
    `- 文档来源：${live ? "实时模型目录（随上游更新）" : "内置说明（目录不可用时的回退）"}`,
    "",
  ].join("\n");
}

export function renderContractDoc(contract: ModelContract, category: string | undefined, fetchedAt: number): RepairDoc {
  const text = [
    header(`模型 ${contract.id} 接入文档`, category ?? contract.category),
    "## 鉴权",
    "",
    "- 请求头：`Authorization: Bearer <API_KEY>`",
    "- 所有路径均相对于供应商 Base URL",
    "",
    endpointLines(contract),
    fieldLines(contract),
    sampleBlock(contract),
    responseLines(contract),
    capabilityLines(contract),
    commonErrors,
  ].filter(Boolean).join("\n");
  return {
    modelId: contract.id,
    category: (category ?? contract.category) as RepairCategory | undefined,
    title: `模型 ${contract.id} 接入文档`,
    text,
    source: "catalog",
    fetchedAt,
    live: true,
  };
}

// ACT: 文本模型没有逐模型的媒体契约，回退到协议级说明。
// 三类协议的差异是接入错误的主要来源，必须写清楚而不是笼统说"检查配置"。
const protocolDocs: Record<string, { title: string; body: string[] }> = {
  "openai-completions": {
    title: "OpenAI Chat Completions 协议接入说明",
    body: [
      "## 端点",
      "",
      "| 用途 | 方法 | 路径 |",
      "| --- | --- | --- |",
      "| 对话 | POST | `/v1/chat/completions` |",
      "| 模型列表 | GET | `/v1/models` |",
      "",
      "## 鉴权",
      "",
      "- 请求头：`Authorization: Bearer <API_KEY>`",
      "- Base URL 通常以 `/v1` 结尾；若供应商要求不带 `/v1`，客户端会自动补齐一次，不会重复拼接。",
      "",
      "## 请求要点",
      "",
      "- `model` 必须是供应商 `/v1/models` 返回的原始 ID，大小写和版本后缀都不能改。",
      "- 流式请求需 `stream: true`，响应为 `data: {...}` 分片，以 `data: [DONE]` 结束。",
      "- `max_tokens` 超过模型上限会被拒绝；部分供应商改用 `max_completion_tokens`。",
      "",
    ],
  },
  "openai-responses": {
    title: "OpenAI Responses 协议接入说明",
    body: [
      "## 端点",
      "",
      "| 用途 | 方法 | 路径 |",
      "| --- | --- | --- |",
      "| 响应 | POST | `/v1/responses` |",
      "| 模型列表 | GET | `/v1/models` |",
      "",
      "## 鉴权",
      "",
      "- 请求头：`Authorization: Bearer <API_KEY>`",
      "",
      "## 请求要点",
      "",
      "- 输入字段是 `input` 而不是 `messages`，请求体结构与其他协议不兼容。",
      "- 只有明确支持 Responses API 的供应商才能选这个协议；普通中转站多为 Chat Completions。",
      "- 选错协议通常表现为 `400 unsupported parameter` 或 `404`。",
      "",
    ],
  },
  "anthropic-messages": {
    title: "Anthropic Messages 协议接入说明",
    body: [
      "## 端点",
      "",
      "| 用途 | 方法 | 路径 |",
      "| --- | --- | --- |",
      "| 对话 | POST | `/v1/messages` |",
      "| 模型列表 | GET | `/v1/models` |",
      "",
      "## 鉴权",
      "",
      "- 请求头：`x-api-key: <API_KEY>`，同时需要 `anthropic-version: 2023-06-01`",
      "- 也兼容 `Authorization: Bearer <API_KEY>`（部分中转站要求）",
      "- Base URL 不要带 `/v1`，SDK 会自行追加。",
      "",
      "## 请求要点",
      "",
      "- `max_tokens` 为必填项，缺失会直接 400。",
      "- 系统提示走顶层 `system` 字段，不放在 `messages` 里。",
      "- 图片使用 `source: { type: \"base64\", media_type, data }`。",
      "",
    ],
  },
};

export function renderProtocolDoc(protocol: string | undefined, modelId: string, providerId?: string): RepairDoc {
  const entry = protocolDocs[protocol ?? ""] ?? protocolDocs["openai-completions"]!;
  const text = [
    header(`${entry.title}`, "chat", false),
    `- 目标模型：\`${modelId || "未指定"}\``,
    `- 供应商：\`${providerId || "未指定"}\``,
    "",
    ...entry.body,
    commonErrors,
  ].join("\n");
  return {
    modelId,
    providerId,
    category: "chat",
    title: entry.title,
    text,
    source: "protocol",
    fetchedAt: Date.now(),
    live: false,
  };
}

export type DocLookup = {
  modelId: string;
  providerId?: string;
  category?: RepairCategory;
  protocol?: string;
  auth?: RepairAuth;
};

// ACT: 统一入口：媒体模型优先实时契约，文本模型走协议说明，都拿不到时给最小可读回退。
export async function resolveRepairDoc(lookup: DocLookup): Promise<RepairDoc> {
  const isMedia = lookup.category === "image" || lookup.category === "video" || lookup.category === "audio";
  if (lookup.category !== "chat" && lookup.modelId) {
    const contract = await getModelContract(lookup.modelId, lookup.auth);
    if (contract) return renderContractDoc(contract, lookup.category, Date.now());
  }
  if (lookup.category === "chat" || !isMedia) {
    return renderProtocolDoc(lookup.protocol, lookup.modelId, lookup.providerId);
  }
  // ACT: 媒体模型但目录不可达：仍然返回协议级说明，避免小助手"没有资料可读"。
  return {
    modelId: lookup.modelId,
    providerId: lookup.providerId,
    category: lookup.category,
    title: `模型 ${lookup.modelId} 接入文档（目录不可用）`,
    text: [
      header(`模型 ${lookup.modelId} 接入文档`, lookup.category, false),
      "## 说明",
      "",
      "当前无法从模型目录读取该模型的实时接入契约，可能是网络不可达、模型已下线，或密钥无权访问目录。",
      "",
      "## 可确认的事实",
      "",
      "- 媒体模型请求统一走供应商 Base URL，提交后按端点轮询直到完成。",
      "- 模型 ID 必须与供应商声明的 ID 完全一致，包括大小写与版本后缀。",
      "- 请求参数（分辨率、时长、比例）必须落在模型能力范围内。",
      "",
      commonErrors,
    ].join("\n"),
    source: "builtin",
    fetchedAt: Date.now(),
    live: false,
  };
}
