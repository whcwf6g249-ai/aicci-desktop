import { Router } from "express";
import { assertAppRequest } from "@/utils/mcp/control";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import { assistRepair } from "@/utils/repair/assist";
import { repairErrorSchema, repairTargetSchema } from "@/utils/repair/schema";

// ACT: AI 修复小助手。只有用户主动点击"让 AI 分析"才会调用，消耗少量文本 token，不发生成请求。
// 返回的动作全部是结构化配置变更，由用户二次确认后才交给 /api/repair/apply 执行。

export default Router().post("/", validateFields({
  target: repairTargetSchema,
  error: repairErrorSchema,
  allowSourceRewrite: z.boolean().optional(),
  explain: z.boolean().optional(),
}), async (req, res) => {
  assertAppRequest(req);
  const { target, error, allowSourceRewrite, explain } = req.body as {
    target: z.infer<typeof repairTargetSchema>;
    error: z.infer<typeof repairErrorSchema>;
    allowSourceRewrite?: boolean;
    explain?: boolean;
  };
  const controller = new AbortController();
  const closed = () => controller.abort();
  res.once("close", closed);
  try {
    const result = await assistRepair({
      target,
      error,
      explain: explain !== false,
      allowSourceRewrite: allowSourceRewrite === true,
      signal: controller.signal,
    });
    res.json(success(result));
  } finally {
    res.off("close", closed);
  }
});
