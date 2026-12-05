import { spawn } from "node:child_process";
import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { error } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";

import { aicciBaseUrl, isCliAvailable, pickClaudeModel, cliPath, runtimeBinary, permissionMode, pickSmallFastModel, requiresGitBash, findGitBash } from "@/utils/coding/claudeCode";
import { assertCodingRequest, resolveCodingWorkspace } from "@/utils/coding/workspace";

export default Router().post("/", validateFields({
  prompt: z.string().min(1).max(200000),
  sessionId: z.uuid().optional(),
  model: z.string().max(200).optional(),
  cwd: z.string().max(4096).optional(),
}), async (req, res) => {
  assertCodingRequest(req);
  const { prompt, sessionId, model, cwd } = req.body as { prompt: string; sessionId?: string; model?: string; cwd?: string };
  const apiKey = getAicciApiKey();
  if (!apiKey) return res.status(400).json(error("请先在设置中填写统一 API 密钥", null, 400));
  if (!isCliAvailable()) {
    return res.status(503).json(error(
      `内置 Claude Code 未找到（${cliPath}），请重新安装应用`,
      { binaryPath: cliPath, platform: `${process.platform}-${process.arch}` },
      503,
    ));
  }

  const gitBashPath = await findGitBash();
  if (requiresGitBash && !gitBashPath) {
    return res.status(503).json(error("未找到 Git Bash，请安装 Git for Windows 后重新检查", null, 503));
  }

  const workdir = await resolveCodingWorkspace(req, cwd, process.env.TOONFLOW_CLAUDE_CODE_ROOT);

  if (req.aborted || res.destroyed) return;
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const send = (payload: unknown) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const modelId = model?.trim() || pickClaudeModel();
  const args = [cliPath, "-p", "--output-format", "stream-json", "--verbose", "--permission-mode", permissionMode()];
  if (sessionId) args.push("--resume", sessionId);
  args.push("--model", modelId);

  const child = spawn(runtimeBinary(), args, {
    cwd: workdir,
    windowsHide: true,
    env: {
      ...process.env,
      ...(gitBashPath ? { CLAUDE_CODE_GIT_BASH_PATH: gitBashPath } : {}),
      ANTHROPIC_BASE_URL: aicciBaseUrl,
      ANTHROPIC_AUTH_TOKEN: apiKey,
      ANTHROPIC_API_KEY: apiKey,
      ANTHROPIC_MODEL: modelId,
      ANTHROPIC_SMALL_FAST_MODEL: pickSmallFastModel(modelId),
      // ACT: 关闭非必要流量，避免本地使用时向官方端点发送遥测或检查更新。
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      DISABLE_TELEMETRY: "1",
      DISABLE_ERROR_REPORTING: "1",
      DISABLE_AUTOUPDATER: "1",
      DISABLE_BUG_COMMAND: "1",
      DISABLE_MIGRATE_INSTALLER: "1",
      CI: "1",
      FORCE_COLOR: "0",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let closed = false;
  let producedResult = false;
  let fatalSent = false;

  // ACT: 长时间执行时持续保活，避免反向代理或 WebView 把静默连接判定为断开。
  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed && !res.writableNeedDrain) res.write(": keep-alive\n\n");
  }, 15000);

  // ACT: 长任务描述走标准输入，避免命令行长度上限；写入后立即关闭以触发执行。
  child.stdin.on("error", () => {});
  child.stdin.end(prompt, "utf8");

  const finish = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    if (!res.writableEnded && !res.destroyed) res.end();
  };

  const sendError = (message: string) => {
    if (fatalSent) return;
    fatalSent = true;
    send({ type: "error", message });
  };

  const sendLine = (line: string) => {
    if (!line) return;
    try {
      const event = JSON.parse(line) as { type?: string };
      if (event.type === "result") producedResult = true;
      if (event.type === "error") fatalSent = true;
      send(event);
    } catch {
      send({ type: "log", message: line });
    }
  };

  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf("\n");
    while (index >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf("\n");
      sendLine(line);
    }
  });

  let stderrText = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderrText = (stderrText + chunk).slice(-8000);
  });

  child.on("error", (cause: Error) => {
    sendError(`启动 Claude Code 失败：${cause.message}`);
    finish();
  });

  child.on("close", (code: number | null) => {
    if (closed) return;
    sendLine(buffer.trim());
    // ACT: Claude Code 在鉴权失败等场景可能以 0 退出且不产出 result，必须显式提示，
    // 否则前端只会看到「思考中」突然消失，表现为对话中断。
    const detail = stderrText.trim();
    if (code !== 0 && !producedResult) sendError(detail ? `Claude Code 退出（${code}）：${detail}` : `Claude Code 退出（代码 ${code}），未返回可用结果`);
    else if (!producedResult && detail) sendError(detail);
    else if (!producedResult && !fatalSent) sendError("Claude Code 没有返回结果，请检查所选模型与统一密钥");
    send({ type: "exit", code });
    finish();
  });

  // ACT: 客户端断开或点击停止时立即终止子进程，避免后台继续执行与计费。
  res.on("close", () => {
    if (!closed) {
      closed = true;
      clearInterval(heartbeat);
      child.kill("SIGTERM");
    }
  });
});
