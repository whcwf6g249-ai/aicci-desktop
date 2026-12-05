import { basename } from "node:path";
import { Router } from "express";
import { existsSync } from "@toonflow/file";
import { success } from "@/lib/responseFormat";
import { isCliAvailable, claudeCodeVersion, aicciBaseUrl, cliPath, claudeCodeDirectory, runtimeBinary, permissionMode } from "@/utils/coding/claudeCode";

import { assertCodingRequest } from "@/utils/coding/workspace";

export default Router().get("/", async (req, res) => {
  assertCodingRequest(req);
  const runtime = runtimeBinary();
  res.json(success({
    available: isCliAvailable(),
    binaryPath: cliPath,
    binaryExists: existsSync(cliPath),
    directory: claudeCodeDirectory,
    version: claudeCodeVersion,
    runtime,
    runtimeExists: existsSync(runtime),
    runtimeName: basename(runtime),
    permissionMode: permissionMode(),
    platform: `${process.platform}-${process.arch}`,
    baseUrl: aicciBaseUrl,
  }));
});
