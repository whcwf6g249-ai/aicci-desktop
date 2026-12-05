import conf from "@/utils/conf";
import { providerSchema } from "@/utils/ai/provider";
import { listMediaProviders, saveMediaProvider } from "@/utils/media/provider";
import type { mediaModelsSchema } from "@/utils/media/provider";
import type { z } from "zod";
import type { RepairAction } from "@/utils/repair/schema";

// ACT: 媒体模型带有 rules/imageSizes 等扩展字段，按 id 精准改字段后原样写回。
type MediaModels = z.infer<typeof mediaModelsSchema>;
type TextAction = Extract<RepairAction, { providerId: string }>;
type MediaAction = Extract<RepairAction, { fileName: string }>;

// ACT: 修复动作执行器。
// 只改配置文件与供应商声明，不发任何生成请求；所有修改都可从设置页复原。
// 每个动作先校验前置条件（供应商存在、revision 未漂移），校验通过才落盘，避免改一半。

export type ApplyResult = { applied: RepairAction[]; failed: { action: RepairAction; reason: string }[] };

type TextProvider = {
  id?: string; label?: string; apiUrl?: string; apiKey?: string;
  protocol?: string; headers?: Record<string, string>;
  models?: { id: string; label: string; contextWindow?: number; maxOutputTokens?: number }[];
};

// ACT: AICCI 内置供应商由账号体系托管，不允许通过修复动作改写，否则会和目录同步互相覆盖。
function isManagedProvider(id: string) {
  return ["aicci", "toonflow"].includes(id.toLowerCase());
}

function rewriteTextProvider(actions: TextAction[]) {
  const settings = conf.get("settings", {}) as Record<string, unknown>;
  const providers = Array.isArray(settings.customProviders) ? [...settings.customProviders] as TextProvider[] : [];
  const { providerId } = actions[0]!;
  if (isManagedProvider(providerId)) throw new Error("内置 AICCI 供应商由账号托管，不能直接修改；请改用账号页刷新模型目录");
  const index = providers.findIndex(item => typeof item?.id === "string" && item.id.toLowerCase() === providerId.toLowerCase());
  if (index < 0) throw new Error(`供应商 ${providerId} 不存在或已被删除`);

  const provider: TextProvider = { ...providers[index]! };
  // ACT: 深拷贝 models 与 headers，避免修改时污染 conf 里正在被读取的对象。
  provider.models = (provider.models ?? []).map(item => ({ ...item }));
  provider.headers = { ...(provider.headers ?? {}) };
  for (const action of actions) switch (action.kind) {
    case "text.setApiUrl": provider.apiUrl = action.value; break;
    case "text.setProtocol": provider.protocol = action.value; break;
    case "text.setHeader":
    case "text.removeHeader": {
      const headers: Record<string, string> = { ...provider.headers };
      for (const name of Object.keys(headers)) if (name.toLowerCase() === action.name.toLowerCase()) delete headers[name];
      provider.headers = action.kind === "text.setHeader" ? { ...headers, [action.name]: action.value } : headers;
      break;
    }
    case "text.renameModel": {
      const models: NonNullable<TextProvider["models"]> = provider.models ?? [];
      const target = models.find(item => item.id === action.from);
      if (!target) throw new Error(`供应商里没有模型 ${action.from}`);
      if (models.some(item => item.id === action.to)) throw new Error(`模型 ${action.to} 已存在，无需重命名`);
      target.id = action.to;
      break;
    }
    case "text.addModel": {
      const models: NonNullable<TextProvider["models"]> = provider.models ?? [];
      if (models.some(item => item.id === action.model.id)) throw new Error(`模型 ${action.model.id} 已存在`);
      provider.models = [...models, { ...action.model }];
      break;
    }
    case "text.setLimits": {
      const target = (provider.models ?? []).find(item => item.id === action.modelId);
      if (!target) throw new Error(`供应商里没有模型 ${action.modelId}`);
      if (action.contextWindow) target.contextWindow = action.contextWindow;
      if (action.maxOutputTokens) target.maxOutputTokens = action.maxOutputTokens;
      break;
    }
  }

  const validation = providerSchema.safeParse(provider);
  if (!validation.success) throw new Error(validation.error.issues.map(issue => issue.message).join("；"));
  providers[index] = provider;
  conf.set("settings", { ...settings, customProviders: providers });
}

async function rewriteMediaProvider(actions: MediaAction[], confirmSourceRewrite: boolean) {
  const { fileName, revision } = actions[0]!;
  if (actions.some(action => action.revision !== revision)) throw new Error("修复动作基于不同的供应商版本，请重新诊断");
  const source = actions.find(action => action.kind === "media.replaceSource");
  if (source) {
    if (actions.length !== 1) throw new Error("源码替换和同一供应商的模型修复需要分开执行");
    if (!confirmSourceRewrite) throw new Error("请先确认供应商源码替换");
    await saveMediaProvider(fileName, source.source, revision);
    return;
  }
  const record = (await listMediaProviders()).find(item => item.fileName === fileName);
  if (!record) throw new Error(`供应商文件 ${fileName} 不存在`);
  if (record.revision !== revision) throw new Error("供应商文件已被修改，请重新诊断后再应用");

  const models = structuredClone("models" in record ? record.models : []) as MediaModels;
  for (const action of actions) switch (action.kind) {
    case "media.renameModel": {
      const target = models.find(item => item.id === action.from);
      if (!target) throw new Error(`供应商里没有模型 ${action.from}`);
      if (models.some(item => item.id === action.to)) throw new Error(`模型 ${action.to} 已存在`);
      target.id = action.to;
      break;
    }
    case "media.setModelType": {
      const target = models.find(item => item.id === action.modelId);
      if (!target) throw new Error(`供应商里没有模型 ${action.modelId}`);
      target.type = action.value;
      break;
    }
    case "media.setModelLabel": {
      const target = models.find(item => item.id === action.modelId);
      if (!target) throw new Error(`供应商里没有模型 ${action.modelId}`);
      target.label = action.value;
      break;
    }
    case "media.addModel": {
      if (models.some(item => item.id === action.model.id)) throw new Error(`模型 ${action.model.id} 已存在`);
      models.push({ ...action.model });
      break;
    }

  }
  if (!models.length) throw new Error("修复后供应商将没有任何模型，已阻止写入");
  await saveMediaProvider(fileName, models, revision);
}

export async function applyActions(actions: RepairAction[], confirmSourceRewrite = false): Promise<ApplyResult> {
  const groups = Map.groupBy(actions, action => "providerId" in action
    ? `text:${action.providerId.toLowerCase()}` : `media:${action.fileName}`);
  const result: ApplyResult = { applied: [], failed: [] };
  for (const group of groups.values()) {
    try {
      // ACT: 同一供应商的一批动作只写一次，全部使用同一 revision，避免第二项因第一项的写入失效。
      if ("providerId" in group[0]!) rewriteTextProvider(group as TextAction[]);
      else await rewriteMediaProvider(group as MediaAction[], confirmSourceRewrite);
      result.applied.push(...group);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : "未知错误";
      for (const action of group) result.failed.push({ action, reason });
    }
  }
  return result;
}

// ACT: 应用前先做只读预检，让前端能提前标出"这条动作现在做不了"，而不是点了才失败。
export async function preflight(actions: RepairAction[]) {
  const providers = await listMediaProviders().catch(() => []);
  const { customProviders } = conf.get("settings", {});
  const textProviders = Array.isArray(customProviders) ? customProviders : [];
  return actions.map(action => {
    const key = "providerId" in action ? action.providerId : ("fileName" in action ? action.fileName : "");
    if (action.kind.startsWith("text.")) {
      if (isManagedProvider(key)) return { action, ok: false, reason: "内置供应商不可修改" };
      const exists = textProviders.some(item => typeof item?.id === "string" && item.id.toLowerCase() === key.toLowerCase());
      return { action, ok: exists, reason: exists ? "" : "供应商不存在" };
    }
    if (key.toLowerCase() === "toonflow.ts") return { action, ok: false, reason: "账号供应商不可修改" };
    const record = providers.find(item => item.fileName === key);
    if (!record) return { action, ok: false, reason: "供应商文件不存在" };
    if (record.revision !== ("revision" in action ? action.revision : "")) return { action, ok: false, reason: "供应商文件已变更，需重新诊断" };
    return { action, ok: true, reason: "" };
  });
}
