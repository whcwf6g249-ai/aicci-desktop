import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";
import { getAicciApiKey, normalizeAicciApiKey } from "@/utils/credential";
import { aicciMediaType, applyAicciCatalog, readAicciCatalog } from "@/utils/ai/aicciCatalog";
import { assertAppRequest } from "@/utils/mcp/control";

export default Router().post("/", validateFields({ apiKey: z.string().max(500).optional() }), async (req, res) => {
  assertAppRequest(req);
  const currentKey = getAicciApiKey();
  const apiKey = normalizeAicciApiKey(req.body.apiKey) || currentKey;
  if (!apiKey) return res.status(400).json(error("请先填写 API 密钥", null, 400));
  try {
    const catalog = await readAicciCatalog(apiKey);
    applyAicciCatalog(catalog, apiKey);
    const models = [...catalog.models.values()];
    if (!models.length) return res.status(400).json(error("密钥已验证，但所在分组没有可用模型", null, 400));
    const audioVideoImage = models.map(model => aicciMediaType(model.category, model.endpoints?.submit?.path, model.id));
    const summary = {
      total: models.length,
      chat: models.filter((model, index) => model.category === "chat" && !audioVideoImage[index]).length,
      image: audioVideoImage.filter(type => type === "image").length,
      video: audioVideoImage.filter(type => type === "video").length,
      music: audioVideoImage.filter(type => type === "audio").length,
    };
    const synced = apiKey === currentKey;
    res.json(success({ count: summary.total, summary, applied: synced ? summary.total : 0, synced }, synced ? "密钥可用，模型目录已同步" : "密钥可用"));
  } catch (cause) {
    const status = (cause as { status?: number }).status;
    if (status === 401 || status === 403) return res.status(400).json(error(`上游拒绝读取模型目录（HTTP ${status}），请检查密钥与账号权限`, null, 400));
    res.status(502).json(error(cause instanceof Error ? cause.message : "无法读取上游模型目录", null, 502));
  }
});
