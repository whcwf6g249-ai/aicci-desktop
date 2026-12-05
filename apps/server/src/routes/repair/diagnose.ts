import { Router } from "express";
import { assertAppRequest } from "@/utils/mcp/control";
import { z } from "zod";
import { success } from "@/lib/responseFormat";
import { validateFields } from "@/lib/middleware";
import { resolveProviderAuth } from "@/utils/repair/catalog";
import { diagnose } from "@/utils/repair/checks";
import { resolveRepairDoc } from "@/utils/repair/doc";
import { repairErrorSchema, repairTargetSchema } from "@/utils/repair/schema";

// ACT: 确定性诊断：只读配置与目录，不调用模型、不发生成请求。
// explain=true 时附带接入文档；AI 分析走 /api/repair/assist，二者分开是为了让"零成本检查"独立可用。

export default Router().post("/", validateFields({
  target: repairTargetSchema,
  error: repairErrorSchema,
  withDoc: z.boolean().optional(),
}), async (req, res) => {
  assertAppRequest(req);
  const { target, error, withDoc } = req.body as {
    target: z.infer<typeof repairTargetSchema>;
    error: z.infer<typeof repairErrorSchema>;
    withDoc?: boolean;
  };
  const result = await diagnose({ target, error });
  const doc = withDoc === false ? undefined : await resolveRepairDoc({
    modelId: target.modelId ?? "",
    providerId: target.providerId,
    category: target.category,
    protocol: target.protocol ?? (target.scope === "text" ? "openai-completions" : undefined),
    auth: resolveProviderAuth(target.providerId),
  });
  res.json(success({
    errorClass: result.errorClass,
    findings: result.findings,
    config: result.config,
    candidates: result.candidates.slice(0, 50),
    doc,
  }));
});
