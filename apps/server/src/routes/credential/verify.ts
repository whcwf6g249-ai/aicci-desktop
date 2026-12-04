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
    const response = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return res.status(400).json(error(`密钥校验失败（HTTP ${response.status}）${detail ? `：${detail.slice(0, 200)}` : ""}`, null, 400));
    }
    const body = await response.json().catch(() => null) as { data?: unknown[] } | null;
    res.json(success({ count: Array.isArray(body?.data) ? body.data.length : 0 }, "密钥可用"));
  } catch (cause) {
    res.status(502).json(error(`无法连接 ${baseUrl}：${(cause as Error).message}`, null, 502));
  }
});

export default router;
