import { Router } from "express";
import { assertAppRequest } from "@/utils/mcp/control";
import { error, success } from "@/lib/responseFormat";
import { resolveProviderAuth } from "@/utils/repair/catalog";
import { resolveRepairDoc } from "@/utils/repair/doc";
import { repairCategorySchema } from "@/utils/repair/schema";

// ACT: 按模型返回接入文档文本。
// 纯 GET 查询：只读模型目录，不提交任何生成任务、不消耗额度。
// 小助手把这段文本作为唯一事实来源，避免模型凭记忆编造上游字段。

export default Router().get("/", async (req, res) => {
  assertAppRequest(req);
  const modelId = String(req.query.modelId ?? "").trim();
  if (!modelId || modelId.length > 300) return res.status(400).json(error("请提供有效的 modelId", null, 400));
  const providerId = String(req.query.providerId ?? "").trim() || undefined;
  const protocol = String(req.query.protocol ?? "").trim() || undefined;
  const categoryRaw = String(req.query.category ?? "").trim();
  const category = repairCategorySchema.safeParse(categoryRaw);

  const doc = await resolveRepairDoc({
    modelId,
    providerId,
    protocol,
    ...(category.success ? { category: category.data } : {}),
    auth: resolveProviderAuth(providerId),
  });
  res.json(success(doc));
});
