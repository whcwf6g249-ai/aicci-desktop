import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";
import conf from "@/utils/conf";

const router = Router();

type SelfBody = {
  success?: boolean;
  message?: string;
  data?: {
    quota?: unknown;
    used_quota?: unknown;
    group?: unknown;
    username?: unknown;
  };
};

// New API 系网关的额度单位：quota_per_unit 个 quota = 1 元。站点的真实值来自 /api/status（quota_per_unit=500000、货币 ¥）。
// 允许用环境变量覆盖，避免站点调整换算比例时写死。
function quotaPerUnit() {
  const raw = Number(process.env.TOONFLOW_QUOTA_PER_UNIT ?? 500000);
  return Number.isFinite(raw) && raw > 0 ? raw : 500000;
}
function currencySymbol() {
  return process.env.TOONFLOW_CURRENCY_SYMBOL ?? "¥";
}

function readSavedToken() {
  const value: unknown = conf.get("settings.aicciBalanceToken");
  return typeof value === "string" ? value.trim() : "";
}

// ACT: 独立「余额查询令牌」走 /api/user/self（New API 网关标准余额接口），与 sk- 生成密钥体系不同。
// 这是纯 GET 查询，不提交任何生成任务、不消耗额度。令牌仅来自本机设置或本次请求体，不落日志。
router.post("/", validateFields({ accessToken: z.string().max(1000).optional() }), async (req, res) => {
  const token = ((req.body.accessToken as string | undefined) ?? "").trim().replace(/^Bearer(?:\s+|$)/i, "").trim() || readSavedToken();
  if (!token) return res.status(400).json(error("请先在「API 密钥」面板填写余额查询令牌", null, 400));
  const baseUrl = process.env.TOONFLOW_AICCI_BASE_URL ?? "https://api.lolol1010.icu";
  try {
    const response = await fetch(`${baseUrl}/api/user/self`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    const text = await response.text().catch(() => "");
    let body: SelfBody | null = null;
    try { body = text ? JSON.parse(text) as SelfBody : null; } catch { /* 非 JSON 响应走下方错误分支 */ }
    if (!response.ok) {
      const msg = body?.message || text.slice(0, 160);
      const hint = response.status === 401 || response.status === 403
        ? "令牌无效或已退役，请在网站控制台「安全设置」重新创建 access token 后填入。"
        : "";
      return res.status(400).json(error(`余额查询失败（HTTP ${response.status}）${msg ? `：${msg}` : ""}${hint ? ` ${hint}` : ""}`, null, 400));
    }
    const data = body?.data;
    const quotaRaw = Number(data?.quota);
    if (!Number.isFinite(quotaRaw)) {
      return res.status(400).json(error("余额接口返回数据异常，无法解析额度", null, 400));
    }
    const unit = quotaPerUnit();
    const usedRaw = Number(data?.used_quota);
    const balance = quotaRaw / unit;
    const used = Number.isFinite(usedRaw) ? usedRaw / unit : 0;
    res.json(success({
      balance,
      used,
      quota: quotaRaw,
      usedQuota: Number.isFinite(usedRaw) ? usedRaw : 0,
      currency: currencySymbol(),
      group: typeof data?.group === "string" ? data.group : "",
      username: typeof data?.username === "string" ? data.username : "",
    }, "余额查询成功"));
  } catch (cause) {
    res.status(502).json(error(`无法连接 ${baseUrl}：${(cause as Error).message}`, null, 502));
  }
});

export default router;
