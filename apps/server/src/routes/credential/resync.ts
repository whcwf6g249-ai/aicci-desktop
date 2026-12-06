import { Router } from "express";
import { error, success } from "@/lib/responseFormat";
import { getAicciMediaKey } from "@/utils/credential";
import { aicciMediaType, refreshAicciCatalog } from "@/utils/ai/aicciCatalog";
import { assertAppRequest } from "@/utils/mcp/control";

export default Router().post("/", async (req, res) => {
  assertAppRequest(req);
  if (!getAicciMediaKey()) return res.status(400).json(error("还没有配置 AICCI API 密钥", null, 400));
  try {
    const catalog = await refreshAicciCatalog();
    const models = [...catalog.models.values()];
    const classified = models.map(model => ({ category: model.category, media: aicciMediaType(model.category, model.endpoints?.submit?.path, model.id) }));
    const text = classified.filter(model => model.category === "chat" && !model.media).length;
    const media = classified.filter(model => model.media).length;
    if (!text && !media) return res.status(400).json(error("密钥当前没有已开通的模型，请检查账号分组权限", null, 400));
    res.json(success({ text, media, total: text + media }, "模型目录已同步"));
  } catch (cause) {
    res.status(502).json(error(cause instanceof Error ? cause.message : "模型目录刷新失败", null, 502));
  }
});
