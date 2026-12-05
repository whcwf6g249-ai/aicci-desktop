import conf from "@/utils/conf";
import { getConfiguredProviders } from "@/utils/ai/provider";
import { listMediaProviders, saveMediaProvider } from "@/utils/media/provider";
import type { mediaModelsSchema } from "@/utils/media/provider";
import type { z } from "zod";
import type { RepairAction } from "@/utils/repair/schema";

// ACT: 媒体模型带有 rules/imageSizes 等扩展字段，按 id 精准改字段后原样写回。
type MediaModels = z.infer<typeof mediaModelsSchema>;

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

function rewriteTextProvider(action: RepairAction) {
  const settings = conf.get("settings", {}) as Record<string, unknown>;
  const providers = Array.isArray(settings.customProviders) ? settings.customProviders as TextProvider[] : [];
  const providerId = "providerId" in action ? action.providerId : "";
  if (isManagedProvider(providerId)) throw new Error("内置 AICCI 供应商由账号托管，不能直接修改；请改用账号页刷新模型目录");
  const index = providers.findIndex(item => typeof item?.id === "string" && item.id.toLowerCase() === providerId.toLowerCase());
  if (index < 0) throw new Error(`供应商 ${providerId} 不存在或已被删除`);

  const provider = { ...providers[index]! };
  // ACT: 深拷贝 models 与 headers，避免修改时污染 conf 里正在被读取的对象。
  provider.models = (provider.models ?? []).map(item => ({ ...item }));
  provider.headers = { ...(provider.headers ?? {}) };
  switch (action.kind) {
    case "text.setApiUrl": provider.apiUrl = action.value; break;
    case "text.setProtocol": provider.protocol = action.value; break;
    case "text.setHeader": provider.headers = { ...(provider.headers ?? {}), [action.name]: action.value }; break;
    case "text.removeHeader": {
      const headers = { ...(provider.headers ?? {}) };
      for (const name of Object.keys(headers)) if (name.toLowerCase() === action.name.toLowerCase()) delete headers[name];
      provider.headers = headers;
      break;
    }
    case "text.renameModel": {
      const models = provider.models ?? [];
      const target = models.find(item => item.id === action.from);
      if (!target) throw new Error(`供应商里没有模型 ${action.from}`);
      if (models.some(item => item.id === action.to)) throw new Error(`模型 ${action.to} 已存在，无需重命名`);
      target.id = action.to;
      break;
    }
    case "text.addModel": {
      const models = provider.models ?? [];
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
    default: throw new Error(`动作 ${action.kind} 不属于文本供应商`);
  }

  providers[index] = provider;
  conf.set("settings", { ...settings, customProviders: providers });
}

async function rewriteMediaProvider(action: RepairAction) {
  if (!("fileName" in action)) throw new Error(`动作 ${action.kind} 缺少供应商文件名`);
  const providers = await listMediaProviders();
  const record = providers.find(item => (item as { fileName?: string }).fileName === action.fileName) as unknown as {
    models?: MediaModels; revision?: string;
  } | undefined;
  if (!record) throw new Error(`供应商文件 ${action.fileName} 不存在`);
  // ACT: revision 漂移说明文件已被其他窗口改过，沿用旧快照会覆盖别人的修改。
  if (record.revision !== action.revision) throw new Error("供应商文件已被修改，请重新诊断后再应用");

  const models = structuredClone(record.models ?? []);
  switch (action.kind) {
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
    case "media.replaceSource": {
      // ACT: 源码替换会重写整个适配器，必须由用户在界面上二次确认后才允许落盘。
      await saveMediaProvider(action.fileName, action.source, action.revision, undefined, true);
      return;
    }
    default: throw new Error("不支持的媒体修复动作");
  }
  if (!models.length) throw new Error("修复后供应商将没有任何模型，已阻止写入");
  await saveMediaProvider(action.fileName, models as MediaModels, action.revision);
}

export async function applyActions(actions: RepairAction[]): Promise<ApplyResult> {
  const result: ApplyResult = { applied: [], failed: [] };
  for (const action of actions) {
    try {
      if (action.kind.startsWith("text.")) rewriteTextProvider(action);
      else await rewriteMediaProvider(action);
      result.applied.push(action);
    } catch (cause) {
      result.failed.push({ action, reason: cause instanceof Error ? cause.message : "未知错误" });
    }
  }
  return result;
}

// ACT: 应用前先做只读预检，让前端能提前标出"这条动作现在做不了"，而不是点了才失败。
export async function preflight(actions: RepairAction[]) {
  const providers = await listMediaProviders().catch(() => []);
  const textProviders = getConfiguredProviders();
  return actions.map(action => {
    const key = "providerId" in action ? action.providerId : ("fileName" in action ? action.fileName : "");
    if (action.kind.startsWith("text.")) {
      if (isManagedProvider(key)) return { action, ok: false, reason: "内置供应商不可修改" };
      const exists = textProviders.some(item => typeof item?.id === "string" && item.id.toLowerCase() === key.toLowerCase());
      return { action, ok: exists, reason: exists ? "" : "供应商不存在" };
    }
    const record = providers.find(item => (item as { fileName?: string }).fileName === key) as unknown as { revision?: string } | undefined;
    if (!record) return { action, ok: false, reason: "供应商文件不存在" };
    if (record.revision !== ("revision" in action ? action.revision : "")) return { action, ok: false, reason: "供应商文件已变更，需重新诊断" };
    return { action, ok: true, reason: "" };
  });
}
