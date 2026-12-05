import { Router } from "express";
import { z } from "zod";
import { error, success } from "@/lib/responseFormat";
import { validateFields } from "@/lib/middleware";
import { applyActions, preflight } from "@/utils/repair/apply";
import { repairActionSchema } from "@/utils/repair/schema";

// ACT: 应用修复动作。写操作，必须来自应用页面；不改工作区文件，只改供应商配置。
// dryRun=true 只做预检，返回每条动作是否可执行，供前端在用户确认前展示。

export default Router().post("/", validateFields({
  actions: z.array(repairActionSchema).min(1).max(20),
  dryRun: z.boolean().optional(),
}), async (req, res) => {
  if (req.get("x-toonflow-workspace") !== "1") {
    return res.status(403).json(error("只允许应用页面执行修复动作", null, 403));
  }
  const { actions, dryRun } = req.body as { actions: z.infer<typeof repairActionSchema>[]; dryRun?: boolean };
  if (dryRun) {
    return res.json(success({ dryRun: true, results: await preflight(actions) }));
  }
  const result = await applyActions(actions);
  const message = result.failed.length
    ? `已应用 ${result.applied.length} 项，${result.failed.length} 项失败`
    : `已应用 ${result.applied.length} 项修复`;
  res.json(success(result, message));
});
