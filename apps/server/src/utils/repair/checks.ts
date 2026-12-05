import { getConfiguredProviders } from "@/utils/ai/provider";
import { listMediaProviders } from "@/utils/media/provider";
import type { RepairAction, RepairCategory, RepairError, RepairFinding, RepairTarget } from "@/utils/repair/schema";

// ACT: 确定性诊断。不调用任何模型、不发送生成请求、不消耗额度。
// 目标是把"用户看得见的报错"翻译成"用户点得动的修复动作"。

type ErrorClass =
  | "auth" | "permission" | "model_missing" | "path" | "protocol" | "quota" | "rate"
  | "network" | "context" | "source_parse" | "capability" | "unknown";

export function classifyError(input: RepairError): ErrorClass {
  const message = input.message || "";
  const lower = message.toLowerCase();
  const status = input.status;
  if (/所选媒体模型不存在|模型不存在|model.*not.*(?:exist|found)|no such model|unknown model/.test(lower)) return "model_missing";
  if (/无效.*(?:密钥|令牌)|invalid.*(?:api.?key|token)|unauthorized|authentication/.test(lower) || status === 401) return "auth";
  if (/无权限|未开通|forbidden|permission/.test(lower) || status === 403) return "permission";
  if (/insufficient|balance|quota|额度|余额|欠费/.test(lower)) return "quota";
  if (/rate.?limit|too many requests|并发/.test(lower) || status === 429) return "rate";
  if (/context.{0,20}(?:length|window)|token.{0,20}limit|上下文.{0,6}(?:超|长)/.test(lower)) return "context";
  if (/enotfound|econnrefused|etimedout|econnreset|certificate|fetch failed|network|网络|超时/.test(lower) || status === 502 || status === 503) return "network";
  if (/syntaxerror|unexpected token|parse .*error|解析.*失败|供应商代码/.test(lower)) return "source_parse";
  if (/分辨率|时长|比例|resolution|duration|aspect|unsupported (?:size|value)/.test(lower)) return "capability";
  if (/unsupported (?:parameter|field)|invalid (?:request|parameter)|参数/.test(lower)) return "protocol";
  if (status === 404) return /model/i.test(message) ? "model_missing" : "path";
  return "unknown";
}

// ACT: 模型 ID 拼错是最常见的接入错误，用轻量相似度给出候选，避免用户回到文档里逐字比对。
function editDistance(left: string, right: string) {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a === b) return 0;
  const prev = new Array<number>(b.length + 1).fill(0).map((_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = temp;
    }
  }
  return prev[b.length]!;
}

export function nearestModelId(input: string, candidates: string[]) {
  const target = input.trim();
  if (!target) return undefined;
  let best: { id: string; score: number } | undefined;
  for (const id of candidates) {
    if (!id || id === target) continue;
    const distance = editDistance(target, id);
    const score = 1 - distance / Math.max(target.length, id.length);
    if (!best || score > best.score) best = { id, score };
  }
  // ACT: 阈值取 0.6；再低就成了乱猜，反而误导用户。
  return best && best.score >= 0.6 ? best : undefined;
}

function redact(value: string | undefined) {
  if (!value) return "";
  if (value.length <= 8) return "****";
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

function headerNames(headers: Record<string, string> | undefined) {
  return Object.keys(headers ?? {});
}

export type DiagnosisConfig = {
  providerId?: string;
  providerLabel?: string;
  apiUrl?: string;
  protocol?: string;
  apiKeyMasked?: string;
  headers: string[];
  models: { id: string; label: string; type?: string }[];
  revision?: string;
  fileName?: string;
  sourceError?: string;
};

export type DiagnoseInput = {
  target: RepairTarget;
  error: RepairError;
};

export type DiagnoseResult = {
  findings: RepairFinding[];
  config?: DiagnosisConfig;
  errorClass: ErrorClass;
  candidates: string[];
};

async function textProviderConfig(providerId: string | undefined): Promise<DiagnosisConfig | undefined> {
  const providers = getConfiguredProviders();
  const wanted = providerId?.trim().toLowerCase();
  const provider = wanted
    ? providers.find(item => typeof item?.id === "string" && item.id.toLowerCase() === wanted)
    : providers[0];
  if (!provider || typeof provider.id !== "string") return undefined;
  const rawModels: { id?: unknown; label?: unknown }[] = Array.isArray(provider.models)
    ? provider.models as { id?: unknown; label?: unknown }[]
    : [];
  return {
    providerId: provider.id,
    providerLabel: typeof provider.label === "string" ? provider.label : provider.id,
    apiUrl: typeof provider.apiUrl === "string" ? provider.apiUrl : undefined,
    protocol: typeof provider.protocol === "string" ? provider.protocol : undefined,
    apiKeyMasked: redact(typeof provider.apiKey === "string" ? provider.apiKey : ""),
    headers: headerNames(provider.headers as Record<string, string> | undefined),
    models: rawModels
      .filter((model): model is { id: string; label?: unknown } => typeof model?.id === "string")
      .map(model => ({ id: model.id, label: typeof model.label === "string" ? model.label : model.id })),
  };
}

async function mediaProviderConfig(providerId: string | undefined): Promise<DiagnosisConfig | undefined> {
  const providers = await listMediaProviders().catch(() => []);
  const wanted = providerId?.trim().toLowerCase();
  const provider = wanted
    ? providers.find(item => {
      const record = item as { id?: string; fileName?: string };
      return record.id?.toLowerCase() === wanted || record.fileName?.toLowerCase() === `${wanted}.ts`;
    })
    : providers.find(item => !(item as { loadError?: string }).loadError) ?? providers[0];
  if (!provider) return undefined;
  const record = provider as unknown as {
    fileName?: string; id?: string; label?: string; revision?: string; loadError?: string;
    models?: { id?: string; label?: string; type?: string }[];
  };
  return {
    providerId: record.id,
    providerLabel: record.label,
    fileName: record.fileName,
    revision: record.revision,
    sourceError: record.loadError || undefined,
    headers: [],
    models: (record.models ?? []).filter(model => typeof model.id === "string")
      .map(model => ({ id: model.id as string, label: model.label ?? String(model.id), type: model.type })),
  };
}

function finding(input: RepairFinding): RepairFinding {
  return input;
}

// ACT: 按错误类别给出「能直接执行的动作」；无法自动执行时，必须给出明确的人工下一步。
export async function diagnose({ target, error }: DiagnoseInput): Promise<DiagnoseResult> {
  const errorClass = classifyError(error);
  const isMedia = target.scope === "media";
  const config = isMedia ? await mediaProviderConfig(target.providerId) : await textProviderConfig(target.providerId);
  const findings: RepairFinding[] = [];
  const candidates = (config?.models ?? []).map(model => model.id);

  if (!config) {
    findings.push(finding({
      id: "provider.missing",
      level: "error",
      title: isMedia ? "没有找到可用的媒体供应商" : "没有找到可用的文本供应商",
      detail: isMedia
        ? "当前工作区没有安装任何媒体供应商适配器，或供应商文件全部加载失败。"
        : "尚未配置任何文本模型供应商，或供应商配置已损坏。",
      fixable: false,
      hint: isMedia ? "打开「设置 → 媒体模型」，安装或恢复一个供应商后再重试。" : "打开「设置 → 语言模型」，添加供应商并填写 API 地址与密钥。",
    }));
    return { findings, config, errorClass, candidates };
  }

  // ACT: 供应商源码本身解析失败时，后续所有检查都没有意义，直接返回。
  if (config.sourceError) {
    findings.push(finding({
      id: "provider.source_invalid",
      level: "error",
      title: "供应商适配器加载失败",
      detail: config.sourceError.slice(0, 1200),
      fixable: false,
      hint: "这是供应商代码本身的问题。可以在「设置 → 媒体模型」中重新安装该供应商，或让 AI 助手根据报错修复源码。",
    }));
    return { findings, config, errorClass, candidates };
  }

  if (!config.models.length) {
    findings.push(finding({
      id: "provider.no_models",
      level: "error",
      title: "供应商没有声明任何模型",
      detail: `供应商「${config.providerLabel ?? config.providerId}」的模型列表为空，无法匹配请求的模型。`,
      fixable: false,
      hint: isMedia ? "重新安装该供应商，或在供应商编辑里补充模型定义。" : "在供应商配置里添加至少一个模型 ID。",
    }));
  }

  // ACT: 模型 ID 不存在 → 给出最相近的可执行替换。
  const requested = target.modelId?.trim();
  if (requested && config.models.length) {
    const exists = config.models.some(model => model.id === requested);
    if (!exists) {
      const near = nearestModelId(requested, candidates);
      const action: RepairAction | undefined = near && config.revision && config.fileName
        ? { kind: "media.renameModel", fileName: config.fileName, revision: config.revision, from: requested, to: near.id }
        : near && !isMedia && config.providerId
          ? { kind: "text.renameModel", providerId: config.providerId, from: requested, to: near.id }
          : undefined;
      findings.push(finding({
        id: "model.not_declared",
        level: "error",
        title: `供应商里没有模型 ${requested}`,
        detail: near
          ? `最接近的已声明模型是 ${near.id}（相似度 ${Math.round(near.score * 100)}%）。`
          : "该模型不在当前供应商的模型列表里，也没有找到足够接近的候选。",
        fixable: Boolean(action),
        ...(action ? { action } : {}),
        hint: near ? `如果确认是同一个模型，改为 ${near.id}。` : "请在供应商模型列表里重新选择，不要手工输入。",
      }));
    } else if (target.category && target.category !== "chat") {
      const model = config.models.find(item => item.id === requested);
      if (model?.type && model.type !== target.category) {
        const action: RepairAction | undefined = config.revision && config.fileName
          ? { kind: "media.setModelType", fileName: config.fileName, revision: config.revision, modelId: requested, value: target.category }
          : undefined;
        findings.push(finding({
          id: "model.type_mismatch",
          level: "error",
          title: `模型 ${requested} 被登记为 ${model.type}，但请求按 ${target.category} 提交`,
          detail: "模型分类决定它出现在哪个生成页签；分类不符时客户端会在提交前就拒绝请求。",
          fixable: Boolean(action),
          ...(action ? { action } : {}),
          hint: `把该模型的类型改为 ${target.category}，或在${target.category === "image" ? "图像" : target.category === "video" ? "视频" : "语音"}页签里选择其他模型。`,
        }));
      }
    }
  }

  // ACT: 媒体供应商的 revision 变化意味着用户可能刚改过文件，动作需重取，不能沿用旧快照。
  if (isMedia && !config.revision && target.modelId) {
    findings.push(finding({
      id: "provider.revision_missing",
      level: "warn",
      title: "无法锁定供应商版本",
      detail: "读取供应商时没有拿到 revision，自动修复可能与其他修改冲突。",
      fixable: false,
      hint: "刷新设置页后重试；或手动确认供应商文件未被同时编辑。",
    }));
  }

  // ACT: 文本供应商的地址与协议是接入错误的高发区。
  if (!isMedia) {
    if (!config.apiUrl) {
      findings.push(finding({
        id: "text.api_url_missing", level: "error", title: "没有配置 API 地址",
        detail: "供应商缺少 Base URL，请求无法发出。", fixable: false,
        hint: "在供应商设置里填写以 https:// 开头的接口地址。",
      }));
    } else {
      try {
        const url = new URL(config.apiUrl);
        if (!/^https?:$/.test(url.protocol)) throw new Error("protocol");
        if (url.search || url.hash) {
          findings.push(finding({
            id: "text.api_url_query", level: "warn", title: "API 地址带有查询参数或锚点",
            detail: config.apiUrl, fixable: false,
            hint: "Base URL 只保留协议、域名和路径，查询参数应由客户端拼接。",
          }));
        }
      } catch {
        findings.push(finding({
          id: "text.api_url_invalid", level: "error", title: "API 地址格式无效",
          detail: config.apiUrl, fixable: false, hint: "填写完整的 http(s):// 地址，例如 https://api.example.com/v1。",
        }));
      }
    }
    if (!config.headers.some(name => /^(authorization|x-api-key)$/i.test(name)) && !config.apiKeyMasked) {
      findings.push(finding({
        id: "text.auth_missing", level: "error", title: "没有可用的认证信息",
        detail: "既没有 API 密钥，也没有 Authorization / x-api-key 请求头。", fixable: false,
        hint: "补充 API 密钥，或在自定义请求头里添加认证头。",
      }));
    }
  }

  // ACT: 按错误类别补充定位结论。即使配置看起来正确，也要告诉用户"错在哪一层"。
  // 没有报错文本时（设置页的"接入体检"）跳过这一层，只报配置层面的问题。
  if (!error.message.trim()) return { findings, config, errorClass, candidates };
  const push = (item: RepairFinding) => findings.push(item);
  switch (errorClass) {
    case "auth":
      push(finding({
        id: "error.auth", level: "error", title: "密钥无效或已被禁用", detail: error.message.slice(0, 600),
        fixable: false, hint: "重新生成密钥后再填入；注意不要把 `Bearer ` 一起粘贴进密钥框。",
      }));
      break;
    case "permission":
      push(finding({
        id: "error.permission", level: "error", title: "账号无权访问该模型", detail: error.message.slice(0, 600),
        fixable: false, hint: "确认账号分组已开通该模型；分组权限在服务商控制台调整，客户端无法代改。",
      }));
      break;
    case "quota":
      push(finding({
        id: "error.quota", level: "error", title: "额度或余额不足", detail: error.message.slice(0, 600),
        fixable: false, hint: "充值或更换密钥。这不是配置错误，改配置不会恢复。",
      }));
      break;
    case "rate":
      push(finding({
        id: "error.rate", level: "warn", title: "被限流", detail: error.message.slice(0, 600),
        fixable: false, hint: "降低并发或稍后重试；持续出现时检查账号的 RPM/TPM 限额。",
      }));
      break;
    case "network":
      push(finding({
        id: "error.network", level: "error", title: "网络不可达", detail: error.message.slice(0, 600),
        fixable: false, hint: "检查代理、DNS 与系统时间；自签名证书需要把证书加入系统信任。",
      }));
      break;
    case "context":
      push(finding({
        id: "error.context", level: "warn", title: "上下文超出模型上限", detail: error.message.slice(0, 600),
        fixable: false, hint: "减少附件或历史消息，或换用上下文更大的模型。",
      }));
      break;
    case "protocol":
      push(finding({
        id: "error.protocol", level: "error", title: "请求协议或参数不被接受", detail: error.message.slice(0, 600),
        fixable: false, hint: "确认连接协议与供应商一致：普通中转站多为 OpenAI Chat Completions，Claude 官方为 Anthropic Messages。",
      }));
      break;
    case "capability":
      push(finding({
        id: "error.capability", level: "error", title: "请求参数超出模型能力范围", detail: error.message.slice(0, 600),
        fixable: false, hint: "对照接入文档里的「能力约束」，把分辨率、时长、比例调到支持的值。",
      }));
      break;
    case "path":
      push(finding({
        id: "error.path", level: "error", title: "接口路径不存在",
        detail: error.message.slice(0, 600), fixable: false,
        hint: "Base URL 可能多了或少了 /v1。OpenAI 兼容一般填到 /v1，Anthropic 协议不要带 /v1。",
      }));
      break;
    case "model_missing":
      if (!findings.some(item => item.id === "model.not_declared")) {
        push(finding({
          id: "error.model_missing", level: "error", title: "上游不认识这个模型 ID", detail: error.message.slice(0, 600),
          fixable: false, hint: "从供应商模型列表重新选择；模型可能已下线或改名。",
        }));
      }
      break;
    case "source_parse":
      push(finding({
        id: "error.source_parse", level: "error", title: "供应商代码解析失败", detail: error.message.slice(0, 1200),
        fixable: false, hint: "这属于适配器代码问题，需要修复 .ts 源码，而不是改配置。",
      }));
      break;
    default:
      if (!findings.length) {
        push(finding({
          id: "error.unknown", level: "info", title: "未能自动归类",
          detail: error.message.slice(0, 800), fixable: false,
          hint: "可以把这条报错连同接入文档交给 AI 助手进一步判断。",
        }));
      }
  }

  return { findings, config, errorClass, candidates };
}

export const repairCategories: { value: RepairCategory; label: string }[] = [
  { value: "chat", label: "文本对话" },
  { value: "image", label: "图像生成" },
  { value: "video", label: "视频生成" },
  { value: "audio", label: "语音/音乐" },
];
