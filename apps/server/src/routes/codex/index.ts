import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";
import { isCliAvailable, codexVersion, aicciBaseUrl, pickDefaultModel, codexBinary, codexDirectory } from "@/utils/coding/codex";

import { assertCodingRequest } from "@/utils/coding/workspace";

export default Router().get("/", async (req, res) => {
  assertCodingRequest(req);
  const apiKey = getAicciApiKey();
  res.json(success({
    available: isCliAvailable(),
    version: codexVersion,
    apiKeyConfigured: Boolean(apiKey),
    baseUrl: aicciBaseUrl,
    defaultModel: pickDefaultModel(),
    // ACT: 前端在不可用时直接展示探测路径，省去让用户翻安装目录。
    binaryPath: codexBinary,
    directory: codexDirectory,
    platform: `${process.platform}-${process.arch}`,
  }));
});
