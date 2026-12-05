import { spawn } from "node:child_process";
import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { error } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";
import { isCliAvailable, pickDefaultModel, codexBinary, prepareCodexHome } from "@/utils/coding/codex";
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
      `内置 Codex 未找到（${codexBinary || "当前平台不受支持"}），请重新安装应用`,
      { binaryPath: codexBinary, platform: `${process.platform}-${process.arch}` },
      503,
    ));
  }

  const workdir = await resolveCodingWorkspace(req, cwd, process.env.TOONFLOW_CODEX_ROOT);

  const modelId = model?.trim() || pickDefaultModel();
  const home = await prepareCodexHome(workdir);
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

  // ACT: 会话恢复用 `exec resume <thread_id>`，否则以 stdin 提交新任务。
  const args = ["exec", "--json", "--skip-git-repo-check", "--cd", workdir];
  if (sessionId) args.push("--model", modelId, "resume", sessionId, "-");
  else args.push("--model", modelId, "-");

  const child = spawn(codexBinary, args, {
    cwd: workdir,
    windowsHide: true,
    env: {
      ...process.env,
      CODEX_HOME: home,
      AICCI_CODEX_KEY: apiKey,
      OPENAI_API_KEY: apiKey,
      // 关闭遥测与更新检查，避免本地使用产生额外流量。
      CODEX_DISABLE_TELEMETRY: "1",
      CI: "1",
      FORCE_COLOR: "0",
      NO_COLOR: "1",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let closed = false;
  let producedText = false;
  let fatalSent = false;

  // ACT: 长时间执行时持续保活，避免反向代理或 WebView 把静默连接判定为断开。
  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed && !res.writableNeedDrain) res.write(": keep-alive\n\n");
  }, 15000);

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
    send({ type: "turn.failed", error: { message } });
  };

  const sendLine = (line: string) => {
    if (!line) return;
    try {
      const event = JSON.parse(line) as { type?: string; item?: { type?: string } };
      if (event.type === "item.completed" && ["agent_message", "assistant_message"].includes(event.item?.type ?? "")) producedText = true;
      if (event.type === "turn.failed") fatalSent = true;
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
    sendError(`启动 Codex 失败：${cause.message}`);
    finish();
  });

  child.on("close", (code: number | null) => {
    if (closed) return;
    sendLine(buffer.trim());
    // ACT: Codex 的 stderr 是配置错误的唯一出口（例如 config.toml 不合法），必须回传给界面。
    const detail = stderrText.trim();
    if (code !== 0) sendError(detail ? `Codex 退出（${code}）：${detail}` : `Codex 退出（代码 ${code}），未返回可用结果`);
    else if (detail && !producedText) sendError(detail);
    else if (!producedText && !fatalSent) sendError("Codex 没有返回内容，请检查所选模型与统一密钥");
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
