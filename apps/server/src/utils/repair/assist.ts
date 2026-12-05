import type { Context } from "@earendil-works/pi-ai";
import { getConfiguredModel, getConfiguredProviders, streamAi } from "@/utils/ai";
import { diagnose } from "@/utils/repair/checks";
import { resolveProviderAuth } from "@/utils/repair/catalog";
import { resolveRepairDoc } from "@/utils/repair/doc";
import type { RepairAction, RepairDoc, RepairError, RepairFinding, RepairTarget } from "@/utils/repair/schema";
import { repairActionSchema } from "@/utils/repair/schema";

type TextAction = Extract<RepairAction, { providerId: string }>;
type MediaAction = Extract<RepairAction, { fileName: string }>;

// ACT: 修复小助手。
// 全部事实来自两处：实时模型目录渲染出的接入文档，以及本地确定性检查结果。
// 模型只负责"读文档 + 比对配置 + 产出结构化动作"，不直接写文件、不发生成请求。

const ACTION_CATALOG = `
可用动作（严格按此 schema，不要发明新字段）：
1. {"kind":"text.setApiUrl","providerId":"...","value":"https://..."}
2. {"kind":"text.setProtocol","providerId":"...","value":"openai-completions|openai-responses|anthropic-messages"}
3. {"kind":"text.setHeader","providerId":"...","name":"...","value":"..."}
4. {"kind":"text.removeHeader","providerId":"...","name":"..."}
5. {"kind":"text.renameModel","providerId":"...","from":"旧ID","to":"新ID"}
6. {"kind":"text.addModel","providerId":"...","model":{"id":"...","label":"..."}}
7. {"kind":"text.setLimits","providerId":"...","modelId":"...","contextWindow":123,"maxOutputTokens":456}
8. {"kind":"media.renameModel","fileName":"xxx.ts","revision":"<当前revision 原样复制>","from":"旧ID","to":"新ID"}
9. {"kind":"media.setModelType","fileName":"xxx.ts","revision":"...","modelId":"...","value":"text|image|video|audio"}
10. {"kind":"media.setModelLabel","fileName":"xxx.ts","revision":"...","modelId":"...","value":"..."}
11. {"kind":"media.addModel","fileName":"xxx.ts","revision":"...","model":{"id":"...","label":"...","type":"image|video|audio"}}
`;

const SYSTEM_PROMPT = `你是一个模型接入排障专家，服务于一个只做 API 接入的创作平台。
用户配置了第三方或网关模型，调用时报错。你的任务是：阅读接入文档，比对用户当前配置，指出不一致之处，并给出最小改动的修复动作。

规则：
- 只依据提供的《接入文档》和《当前配置》判断，不要凭记忆猜测上游字段。
- 每条动作必须是"改配置就能立刻生效"的，不要建议用户改代码或重装应用。
- 如果不确定，把结论写进 diagnosis 并降低 confidence，不要编造动作。
- 密钥、余额、账号权限、网络、上游宕机不属于配置错误，不要给动作，只在 explanation 里说明。
- 不要输出任何生成请求、脚本或命令。
${ACTION_CATALOG}
输出必须是单个 JSON 对象，不要包 markdown 代码块，结构：
{"diagnosis":"一句话结论","explanation":"面向普通用户的中文解释，说明依据","confidence":"high|medium|low","actions":[...],"needsUserInput":["需要用户补充的信息"]}`;

export type AssistInput = {
  target: RepairTarget;
  error: RepairError;
  // ACT: 是否调用模型。false 时只返回确定性诊断，零 token 消耗。
  explain?: boolean;
  // ACT: 是否允许模型建议重写供应商源码。默认关闭，属于高风险动作。
  allowSourceRewrite?: boolean;
  signal?: AbortSignal;
};

export type AssistResult = {
  doc: RepairDoc;
  findings: RepairFinding[];
  actions: RepairAction[];
  diagnosis?: string;
  explanation?: string;
  confidence?: "high" | "medium" | "low";
  needsUserInput: string[];
  usedModel?: { providerId: string; modelId: string };
  notice?: string;
};

function pickAssistantModel(target: RepairTarget) {
  const providers = getConfiguredProviders();
  const usable = providers.filter(provider => typeof provider?.id === "string"
    && Array.isArray(provider.models) && provider.models.length > 0
    && typeof provider.apiKey === "string" && provider.apiKey.trim());
  // ACT: 优先用 AICCI 统一密钥；正在修的供应商可能本身就是坏的，不能拿它当裁判。
  const preferred = usable.find(provider => provider.id!.toLowerCase() === "aicci") ?? usable[0];
  if (!preferred) return undefined;
  const models = preferred.models as { id?: string; label?: string }[];
  const avoidMedia = target.scope === "media" && preferred.id === target.providerId;
  const model = avoidMedia ? undefined : models.find(item => typeof item.id === "string" && item.id.trim());
  return model?.id ? { providerId: preferred.id!, modelId: model.id } : undefined;
}

function trimDoc(text: string, limit = 14000) {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n\n…（文档过长已截断，仅保留前 ${limit} 字符）`;
}

function extractJson(raw: string) {
  const text = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try { return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>; }
  catch { return undefined; }
}

// ACT: 模型可能返回不属于当前供应商的动作。必须按目标白名单过滤，防止改错对象。
function sanitizeActions(raw: unknown, target: RepairTarget, known: { providerId?: string; fileName?: string; revision?: string }) {
  if (!Array.isArray(raw)) return [];
  const actions: RepairAction[] = [];
  for (const item of raw.slice(0, 8)) {
    const parsed = repairActionSchema.safeParse(item);
    if (!parsed.success) continue;
    const action = parsed.data;
    if (action.kind.startsWith("text.")) {
      const textAction = action as TextAction;
      if (target.scope !== "text") continue;
      if (known.providerId && textAction.providerId.toLowerCase() !== known.providerId.toLowerCase()) continue;
      actions.push(textAction);
    } else {
      const mediaAction = action as MediaAction;
      if (target.scope !== "media") continue;
      if (!known.fileName || mediaAction.fileName !== known.fileName) continue;
      if (!known.revision) continue;
      // revision 由服务端回填，不信任模型给出的值。
      mediaAction.revision = known.revision;
      actions.push(mediaAction);
    }
  }
  return actions;
}

export async function assistRepair(input: AssistInput): Promise<AssistResult> {
  const { target, error } = input;
  const auth = resolveProviderAuth(target.providerId);
  const [{ findings, config }, doc] = await Promise.all([
    diagnose({ target, error }),
    resolveRepairDoc({
      modelId: target.modelId ?? "",
      providerId: target.providerId,
      category: target.category,
      protocol: target.protocol ?? (target.scope === "text" ? "openai-completions" : undefined),
      auth,
    }),
  ]);

  const base: AssistResult = {
    doc,
    findings,
    actions: findings.flatMap(item => item.action ? [item.action] : []),
    needsUserInput: [],
  };

  if (input.explain === false) return base;

  const picked = pickAssistantModel(target);
  if (!picked) {
    return { ...base, notice: "没有可用于分析的文本模型，已返回确定性诊断结果。" };
  }

  const configText = config ? [
    `供应商 ID：${config.providerId ?? "未知"}`,
    `供应商名称：${config.providerLabel ?? "未知"}`,
    config.apiUrl ? `API 地址：${config.apiUrl}` : "",
    config.protocol ? `连接协议：${config.protocol}` : "",
    config.apiKeyMasked ? `密钥：${config.apiKeyMasked}（已脱敏）` : "密钥：未配置",
    config.headers.length ? `自定义请求头：${config.headers.join("、")}` : "自定义请求头：无",
    config.fileName ? `供应商文件：${config.fileName}` : "",
    `已声明模型（共 ${config.models.length} 个）：\n${config.models.slice(0, 200).map(model => `- ${model.id}（${model.label}${model.type ? ` / ${model.type}` : ""}）`).join("\n")}`,
  ].filter(Boolean).join("\n") : "未能读取到当前供应商配置。";

  const context: Context = {
    systemPrompt: SYSTEM_PROMPT,
    messages: [{
      role: "user",
      content: [
        `# 报错\n${error.message.slice(0, 4000)}`,
        error.status ? `HTTP 状态码：${error.status}` : "",
        `\n# 用户请求的目标\n范围：${target.scope === "text" ? "文本模型" : "媒体模型"}\n模型 ID：${target.modelId ?? "未指定"}\n分类：${target.category ?? "未指定"}`,
        `\n# 当前配置\n${configText}`,
        `\n# 本地确定性检查结果\n${findings.length ? findings.map(item => `- [${item.level}] ${item.title}：${item.detail}`).join("\n") : "- 未发现明确的配置不一致"}`,
        `\n# 接入文档\n${trimDoc(doc.text)}`,
        input.allowSourceRewrite
          ? "\n允许建议 media.replaceSource 重写供应商源码，但只有在你确信是适配器字段解析错误时才使用。"
          : "\n禁止建议重写供应商源码（media.replaceSource）。",
        "\n请只输出 JSON。",
      ].filter(Boolean).join("\n"),
      timestamp: Date.now(),
    }],
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal;
  let raw = "";
  try {
    const configured = await getConfiguredModel(picked.providerId, picked.modelId);
    const stream = streamAi(configured, context, signal);
    for await (const event of stream) {
      if (event.type === "text_delta" && event.delta) raw += event.delta;
    }
    const message = await stream.result();
    if (!raw.trim()) raw = message.content.map(part => part.type === "text" ? part.text : "").join("");
  } catch (cause) {
    return {
      ...base,
      notice: `AI 分析失败（${cause instanceof Error ? cause.message : "未知错误"}），已返回本地检查结果。`,
    };
  } finally {
    clearTimeout(timeout);
  }

  const parsed = extractJson(raw);
  if (!parsed) {
    return { ...base, notice: "AI 返回内容无法解析为结构化结果，已保留本地检查结果。" };
  }

  const actions = sanitizeActions(parsed.actions, target, {
    providerId: config?.providerId,
    fileName: config?.fileName,
    revision: config?.revision,
  });
  // ACT: 确定性动作优先，AI 动作去重补位；同一目标只保留一条，避免互相覆盖。
  const merged = [...base.actions];
  const seen = new Set(merged.map(item => `${item.kind}:${"from" in item ? item.from : "modelId" in item ? item.modelId : ""}`));
  for (const action of actions) {
    const key = `${action.kind}:${"from" in action ? action.from : "modelId" in action ? action.modelId : ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(action);
  }

  return {
    ...base,
    actions: merged.slice(0, 10),
    diagnosis: typeof parsed.diagnosis === "string" ? parsed.diagnosis.slice(0, 500) : undefined,
    explanation: typeof parsed.explanation === "string" ? parsed.explanation.slice(0, 4000) : undefined,
    confidence: parsed.confidence === "high" || parsed.confidence === "medium" || parsed.confidence === "low" ? parsed.confidence : undefined,
    needsUserInput: Array.isArray(parsed.needsUserInput)
      ? parsed.needsUserInput.filter((item): item is string => typeof item === "string").slice(0, 5).map(item => item.slice(0, 300))
      : [],
    usedModel: picked,
  };
}
