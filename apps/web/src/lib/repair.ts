import http from "@/lib/http";

// ACT: 接入修复小助手的接口封装。
// 所有调用都不提交生成任务：diagnose/doc 只读，assist 只产生文本 token，apply 只改配置。

export type RepairAction =
  | { kind: "text.setApiUrl"; providerId: string; value: string }
  | { kind: "text.setProtocol"; providerId: string; value: "openai-completions" | "openai-responses" | "anthropic-messages" }
  | { kind: "text.setHeader"; providerId: string; name: string; value: string }
  | { kind: "text.removeHeader"; providerId: string; name: string }
  | { kind: "text.renameModel"; providerId: string; from: string; to: string }
  | { kind: "text.addModel"; providerId: string; model: { id: string; label: string } }
  | { kind: "text.setLimits"; providerId: string; modelId: string; contextWindow?: number; maxOutputTokens?: number }
  | { kind: "media.renameModel"; fileName: string; revision: string; from: string; to: string }
  | { kind: "media.setModelType"; fileName: string; revision: string; modelId: string; value: "text" | "image" | "video" | "audio" }
  | { kind: "media.setModelLabel"; fileName: string; revision: string; modelId: string; value: string }
  | { kind: "media.addModel"; fileName: string; revision: string; model: { id: string; label: string; type: "text" | "image" | "video" | "audio" } }
  | { kind: "media.replaceSource"; fileName: string; revision: string; source: string };

export type RepairFinding = {
  id: string;
  level: "error" | "warn" | "info";
  title: string;
  detail: string;
  fixable: boolean;
  action?: RepairAction;
  hint?: string;
};

export type RepairDoc = {
  modelId: string;
  providerId?: string;
  category?: "chat" | "image" | "video" | "audio";
  title: string;
  text: string;
  source: "catalog" | "builtin" | "protocol";
  fetchedAt: number;
  live: boolean;
};

export type RepairTarget = {
  scope: "text" | "media";
  providerId?: string;
  modelId?: string;
  category?: "chat" | "image" | "video" | "audio";
  protocol?: "openai-completions" | "openai-responses" | "anthropic-messages";
  apiUrl?: string;
};

export type DiagnoseResult = {
  errorClass: string;
  findings: RepairFinding[];
  config?: {
    providerId?: string; providerLabel?: string; apiUrl?: string; protocol?: string;
    apiKeyMasked?: string; headers: string[]; models: { id: string; label: string; type?: string }[];
    revision?: string; fileName?: string; sourceError?: string;
  };
  candidates: string[];
  doc?: RepairDoc;
};

export type AssistResult = DiagnoseResult & {
  doc: RepairDoc;
  actions: RepairAction[];
  diagnosis?: string;
  explanation?: string;
  confidence?: "high" | "medium" | "low";
  needsUserInput: string[];
  usedModel?: { providerId: string; modelId: string };
  notice?: string;
};

export function diagnoseRepair(target: RepairTarget, message: string, status?: number) {
  return http<DiagnoseResult>({
    method: "POST",
    url: "/api/repair/diagnose",
    data: { target, error: { message: message.slice(0, 8000), status }, withDoc: true },
  });
}

export function assistRepair(target: RepairTarget, message: string, status?: number, allowSourceRewrite = false) {
  return http<AssistResult>({
    method: "POST",
    url: "/api/repair/assist",
    data: { target, error: { message: message.slice(0, 8000), status }, allowSourceRewrite, explain: true },
    timeout: 110_000,
  });
}

export function applyRepair(actions: RepairAction[], confirmSourceRewrite: boolean) {
  return http<{ applied?: RepairAction[]; failed?: { action: RepairAction; reason: string }[]; dryRun?: boolean; results?: { action: RepairAction; ok: boolean; reason: string }[] }>({
    method: "POST",
    url: "/api/repair/apply",
    data: { actions, confirmSourceRewrite },
  });
}

export function fetchRepairCapabilities() {
  return http<{
    autoFixable: { id: string; title: string; detail: string; scope: string[] }[];
    guidedOnly: { id: string; title: string; detail: string; scope: string[] }[];
    notFixable: { id: string; title: string; detail: string; scope: string[] }[];
    sourceRewrite: { available: boolean; risk: string; detail: string };
    guarantee: string;
  }>({ method: "GET", url: "/api/repair/capabilities" });
}

export function fetchRepairDoc(params: { modelId: string; providerId?: string; category?: string; protocol?: string }) {
  return http<RepairDoc>({ method: "GET", url: "/api/repair/doc", params });
}

// ACT: 把动作渲染成一句人话，用于在确认前展示 diff。
export function describeAction(action: RepairAction) {
  switch (action.kind) {
    case "text.setApiUrl": return `API 地址改为 ${action.value}`;
    case "text.setProtocol": return `连接协议改为 ${action.value}`;
    case "text.setHeader": return `补充请求头 ${action.name}`;
    case "text.removeHeader": return `删除请求头 ${action.name}`;
    case "text.renameModel": return `模型 ID 从 ${action.from} 改为 ${action.to}`;
    case "text.addModel": return `新增模型 ${action.model.id}`;
    case "text.setLimits": return `修正 ${action.modelId} 的上下文/输出上限`;
    case "media.renameModel": return `模型 ID 从 ${action.from} 改为 ${action.to}`;
    case "media.setModelType": return `把 ${action.modelId} 的类型改为 ${action.value}`;
    case "media.setModelLabel": return `把 ${action.modelId} 的名称改为 ${action.value}`;
    case "media.addModel": return `新增模型 ${action.model.id}（${action.model.type}）`;
    case "media.replaceSource": return `重写供应商适配器源码（${action.fileName}）`;
    default: return "配置变更";
  }
}
