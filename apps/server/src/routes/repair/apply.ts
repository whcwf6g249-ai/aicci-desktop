import { Router } from "express";
import { assertAppRequest } from "@/utils/mcp/control";
import { z } from "zod";
import { success } from "@/lib/responseFormat";
import { validateFields } from "@/lib/middleware";
import { applyActions, preflight } from "@/utils/repair/apply";
import { repairActionSchema } from "@/utils/repair/schema";

// ACT: 应用修复动作。写操作，必须来自应用页面；不改工作区文件，只改供应商配置。
// dryRun=true 只做预检，返回每条动作是否可执行，供前端在用户确认前展示。

const actionsSchema = z.array(repairActionSchema).min(1).max(20);

export default Router().post("/", validateFields({
  actions: actionsSchema,
  dryRun: z.boolean().optional(),
  confirmSourceRewrite: z.boolean().optional(),
}), async (req, res) => {
  assertAppRequest(req);
  const { dryRun, confirmSourceRewrite } = req.body;
  const actions = actionsSchema.parse(req.body.actions);
  if (dryRun) {
    return res.json(success({ dryRun: true, results: await preflight(actions) }));
  }
  const result = await applyActions(actions, confirmSourceRewrite === true);
  const message = result.failed.length
    ? `已应用 ${result.applied.length} 项，${result.failed.length} 项失败`
    : `已应用 ${result.applied.length} 项修复`;
  res.json(success(result, message));
});
