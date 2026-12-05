import { Router } from "express";
import { existsSync } from "@toonflow/file";
import { resolve } from "node:path";
import { success } from "@/lib/responseFormat";
import { isCliAvailable, codexVersion, aicciBaseUrl, codexBinary, codexDirectory, targetTriple, wireApi } from "@/utils/coding/codex";

import { assertCodingRequest } from "@/utils/coding/workspace";

export default Router().get("/", async (req, res) => {
  assertCodingRequest(req);
  const versionFile = resolve(codexDirectory, "codex-package.json");
  res.json(success({
    available: isCliAvailable(),
    binaryPath: codexBinary,
    binaryExists: Boolean(codexBinary) && existsSync(codexBinary),
    directory: codexDirectory,
    versionFileExists: existsSync(versionFile),
    version: codexVersion,
    platform: `${process.platform}-${process.arch}`,
    expectedTriple: targetTriple[`${process.platform}-${process.arch}` as keyof typeof targetTriple] ?? null,
    wireApi: wireApi,
    baseUrl: aicciBaseUrl,
  }));
});
