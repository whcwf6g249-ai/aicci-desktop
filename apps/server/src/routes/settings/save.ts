import u from "@/utils";
import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import { maxSystemPromptLength } from "@/agent/runtime/prompt";
import { t } from "@/lib/i18n";
import { accountProviderSchema, providerSchema } from "@/utils/ai";
import { nodeToolPermissionsSchema } from "@toonflow/tool-canvas/runtime";

const router = Router();
let saveQueue = Promise.resolve();

// ACT: AICCI 统一密钥是唯一真源。供应商级 apiKey 的优先级高于统一密钥，
// 一旦历史配置里残留旧 Key（例如测试 Key），用户改「API 密钥」后实际仍在用旧 Key，
// 表现为余额/权限还是旧账号的。保存统一密钥时清空内置 AICCI 的供应商级 Key。
function clearAicciProviderKeys(settings: Record<string, unknown>, unifiedKey: string) {
  if (!unifiedKey) return;
  const isAicci = (id: unknown) => typeof id === "string" && id.toLowerCase() === "aicci";
  if (Array.isArray(settings.customProviders)) {
    settings.customProviders = settings.customProviders.map(provider => {
      const item = provider as { id?: unknown; apiKey?: unknown } | null | undefined;
      if (!item || !isAicci(item.id)) return provider;
      return typeof item.apiKey === "string" && item.apiKey.trim() ? { ...item, apiKey: "" } : provider;
    });
  }
  const configs = settings.mediaProviderConfigs;
  if (configs && typeof configs === "object" && !Array.isArray(configs)) {
    const map = configs as Record<string, unknown>;
    const current = map.aicci;
    if (current && typeof current === "object" && !Array.isArray(current)) {
      const entry = current as Record<string, unknown>;
      if (typeof entry.apiKey === "string" && entry.apiKey.trim()) map.aicci = { ...entry, apiKey: "" };
    }
  }
}

export default router.put("/", validateFields({ expectedRevision: z.number().int().min(0).max(2147483646).optional(), settings: z.record(z.string(), z.json()).and(z.object({
  agentSystemPrompt: z.string().max(maxSystemPromptLength, { error: () => t`系统提示词不能超过 ${maxSystemPromptLength} 个字符` }).optional(),
  agentNodeTools: nodeToolPermissionsSchema.optional(),
  customProviders: z.array(providerSchema.extend({
    id: z.string().min(1).refine(value => value.toLowerCase() !== "toonflow", "toonflow 为账号供应商保留 ID"), label: z.string(),
  })).optional(),
  toonflowProvider: accountProviderSchema.nullable().optional(),
  multiTenantEnabled: z.boolean().optional(),
  desktopAutoUpdate: z.boolean().optional(),
  desktopUpdateSource: z.enum(["official", "github", "custom"]).optional(),
  desktopUpdateCustomUrl: z.string().max(2048).refine(value => !value || u.desktop.isValidUpdateUrl(value),
    "自定义更新源必须是不含账号、查询参数或锚点的 HTTP(S) 地址").optional(),
  desktopUpdateToken: z.string().max(4096).optional(),
  mcp: z.object({ enabled: z.boolean().optional(), token: z.string().optional(), port: z.number().int().min(1).max(65535).optional() }).optional(),
})).refine(value => value.desktopUpdateSource !== "custom" || !!value.desktopUpdateCustomUrl, {
  path: ["desktopUpdateCustomUrl"], message: "选择自定义更新源前，请先填写有效地址",
}) }), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const { settings } = req.body;
  const user = u.multiTenant.requestIdentity(req);
  if (user?.role === "user") {
    const saved = await u.multiTenant.writeUserSettings(user.id, u.multiTenant.userSettings(settings), req.body.expectedRevision);
    res.set("X-AICCI-Settings-Revision", String(saved.revision));
    return res.json(success({ multiTenantEnabled: true, aiModels: await u.ai.listAiModels() }, "设置已保存"));
  }
  // ACT: 串行保存完整快照，避免较早的请求覆盖较晚的配置。
  const saving = saveQueue.then(async () => {
    if (res.locals.multiTenantWeb === true && user?.role === "admin") {
      const previousSettings = u.conf.get("settings", {});
      const creationSettings = { ...previousSettings };
      for (const field of Object.keys(u.multiTenant.userSettings(previousSettings, true))) delete creationSettings[field];
      Object.assign(creationSettings, u.multiTenant.userSettings(settings, true));
      u.cleanNodeMenuSettings(creationSettings);
      u.conf.set("settings", creationSettings);
      return { aiModels: await u.ai.listAiModels(), nodeMenu: u.conf.get("settings.general.nodeMenu") ?? null, multiTenantEnabled: u.multiTenant.isEnabled() };
    }
    u.removeLegacySettings(settings);
    u.cleanNodeMenuSettings(settings);
    const previousSettings = u.conf.get("settings", {});
    const previousAccount = previousSettings.toonflowAccount as { token?: unknown } | null | undefined;
    const nextAccount = settings.toonflowAccount as { token?: unknown } | null | undefined;
    if (!nextAccount?.token || nextAccount.token !== previousAccount?.token) settings.toonflowProvider = null;
    // 开关只由超管接口修改；保存时读取最新值，避免其他页面的旧快照覆盖。
    settings.multiTenantEnabled = u.multiTenant.isEnabled();
    // ACT: 统一密钥发生变更时，立即拉取网站模型目录，避免"填了 Key 但模型列表要等 6 小时才刷新"。
    // 刷新在 conf.set 之后执行，确保 getAicciApiKey() 读到新 Key；纯查询 GET，不消耗额度。
    const previousApiKey = typeof previousSettings.aicciApiKey === "string" ? previousSettings.aicciApiKey.trim() : "";
    const nextApiKey = typeof settings.aicciApiKey === "string" ? settings.aicciApiKey.trim() : "";
    const apiKeyChanged = previousApiKey !== nextApiKey;
    clearAicciProviderKeys(settings, nextApiKey);
    u.conf.set("settings", settings);
    if (apiKeyChanged && nextApiKey) {
      const { refreshAicciCatalog } = await import("@/utils/ai/aicciCatalog");
      await refreshAicciCatalog();
    }
    await u.mcpRuntime.reloadMcpRuntime();
    return { customProviders: settings.customProviders ?? [], mediaProviderConfigs: settings.mediaProviderConfigs ?? {}, toonflowProvider: settings.toonflowProvider ?? null,
      aiModels: await u.ai.listAiModels(), nodeMenu: u.conf.get("settings.general.nodeMenu") ?? null, multiTenantEnabled: u.multiTenant.isEnabled() };
  });
  saveQueue = saving.then(() => {}, () => {});
  res.json(success(await saving, "设置已保存"));
});
