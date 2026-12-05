import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";
import { isCliAvailable, claudeCodeVersion, aicciBaseUrl, pickClaudeModel, cliPath, claudeCodeDirectory, runtimeBinary, permissionMode, requiresGitBash, findGitBash } from "@/utils/coding/claudeCode";

import { assertCodingRequest } from "@/utils/coding/workspace";

export default Router().get("/", async (req, res) => {
  assertCodingRequest(req);
  const apiKey = getAicciApiKey();
  const cliAvailable = isCliAvailable();
  const missingGitBash = cliAvailable && requiresGitBash && !await findGitBash();
  res.json(success({
    available: cliAvailable && !missingGitBash,
    missingGitBash,
    version: claudeCodeVersion,
    apiKeyConfigured: Boolean(apiKey),
    baseUrl: aicciBaseUrl,
    defaultModel: pickClaudeModel(),
    // ACT: 前端在不可用时直接展示探测路径，省去让用户翻安装目录。
    binaryPath: cliPath,
    directory: claudeCodeDirectory,
    runtime: runtimeBinary(),
    permissionMode: permissionMode(),
    platform: `${process.platform}-${process.arch}`,
  }));
});
