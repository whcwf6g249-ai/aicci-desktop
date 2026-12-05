import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";
import { applyAicciCatalog } from "@/utils/ai/aicciCatalog";

const router = Router();

type CatalogModel = { category?: unknown };
type CatalogBody = {
  models?: unknown;
  summary?: { total?: unknown; chat?: unknown; image?: unknown; video?: unknown; music?: unknown };
};

// ACT: 只读取模型目录校验密钥，不发起任何生成请求，不消耗额度。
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
      const hint = response.status === 401 || response.status === 403
        ? "密钥无效或已被禁用，请在网站控制台重新生成。"
        : "";
      return res.status(400).json(error(`密钥校验失败（HTTP ${response.status}）${detail ? `：${detail.slice(0, 200)}` : ""}${hint ? ` ${hint}` : ""}`, null, 400));
    }
    const body = await response.json().catch(() => null) as CatalogBody | null;
    const models = Array.isArray(body?.models) ? body.models as CatalogModel[] : [];
    // ACT: 校验通过就顺手刷新本地目录缓存，让用户不必重启或等待定时同步。
    const applied = applyAicciCatalog(body);
    if (!models.length) {
      // ACT: 密钥本身有效但目录为空，几乎都是网关侧分组/权限配置问题。
      // 必须把原因说清楚，否则用户只会看到“模型为空”，误以为是客户端要登录。
      return res.status(400).json(error(
        "密钥有效，但该密钥所属分组没有任何可用模型。请在网站控制台确认账号分组为 default（或已开通模型权限），再回到这里点“验证”。",
        null, 400,
      ));
    }
    const byCategory = (category: string) => models.filter(item => item?.category === category).length;
    const pick = (value: unknown, category: string) => typeof value === "number" ? value : byCategory(category);
    const summary = {
      total: models.length,
      chat: pick(body?.summary?.chat, "chat"),
      image: pick(body?.summary?.image, "image"),
      video: pick(body?.summary?.video, "video"),
      music: pick(body?.summary?.music, "music"),
    };
    res.json(success({ count: summary.total, summary, applied, synced: applied > 0 }, "密钥可用，模型目录已同步"));
  } catch (cause) {
    res.status(502).json(error(`无法连接 ${baseUrl}：${(cause as Error).message}`, null, 502));
  }
});

export default router;
