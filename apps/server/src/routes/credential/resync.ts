import { Router } from "express";
import { error, success } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";
import { getAicciCatalogModels, getAicciMediaModels, refreshAicciCatalog } from "@/utils/ai/aicciCatalog";

const router = Router();

// ACT: 手动重新拉取网站模型目录。纯查询 GET，不提交生成任务、不消耗额度。
// 用于用户填完密钥后模型仍为空、或上游新增模型需要立刻可见的场景。
router.post("/", async (_req, res) => {
  if (!getAicciApiKey()) return res.status(400).json(error("还没有配置 API 密钥", null, 400));
  await refreshAicciCatalog();
  const text = getAicciCatalogModels().length;
  const media = getAicciMediaModels().length;
  if (!text && !media) {
    return res.status(400).json(error("同步失败：上游目录为空。请确认密钥所属分组已开通模型权限。", null, 400));
  }
  res.json(success({ text, media, total: text + media }, "模型目录已同步"));
});

export default router;
