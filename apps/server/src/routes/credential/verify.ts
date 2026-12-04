import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";

const router = Router();

// ACT: 只读取模型列表校验密钥，不发起任何生成请求，不消耗额度。
router.post("/", validateFields({ apiKey: z.string().max(500).optional() }), async (req, res) => {
  const apiKey = (req.body.apiKey as string | undefined)?.trim().replace(/^Bearer(?:\s+|$)/i, "").trim() || getAicciApiKey();
  if (!apiKey) return res.status(400).json(error("请先填写 API 密钥", null, 400));
  const baseUrl = process.env.TOONFLOW_AICCI_BASE_URL ?? "https://api.lolol1010.icu";
  try {
    // ACT: AICCI 统一密钥是网关 Key，须用 /v1/model-catalog 校验；/v1/models 属于上游 new-api，
    // 二者凭据体系不同——用 /v1/models 会得到 Invalid token，导致用户填对 Key 也验证失败。
    // 这是纯查询 GET，不提交任何生成任务、不消耗额度。
    const response = await fetch(`${baseUrl}/v1/model-catalog?compact=1`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
      redirect: "error",
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return res.status(400).json(error(`密钥校验失败（HTTP ${response.status}）${detail ? `：${detail.slice(0, 200)}` : ""}`, null, 400));
    }
    const body = await response.json().catch(() => null) as { models?: unknown[] } | null;
    const count = Array.isArray(body?.models) ? body.models.length : 0;
    if (!count) return res.status(400).json(error("密钥有效，但模型目录为空，请稍后重试", null, 400));
    res.json(success({ count }, "密钥可用"));
  } catch (cause) {
    res.status(502).json(error(`无法连接 ${baseUrl}：${(cause as Error).message}`, null, 502));
  }
});

export default router;
