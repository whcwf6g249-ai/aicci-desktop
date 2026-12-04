import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";

const router = Router();

// ACT: Claude Code 随发行包内置，不依赖全局安装。
// 源码运行时 server 在 apps/server/src/routes/claudeCode，资源在 apps/server/resources/claude-code；
// 桌面/移动打包后 server 代码在 <app>/bun/，资源被拷到 <app>/claudeCode。
// 按 cli.js 实际存在位置探测，兼容两种布局，避免打包后 fallback 指向不存在的路径。
function resolveClaudeCodeDirectory() {
  if (process.env.TOONFLOW_CLAUDE_CODE_DIR) return process.env.TOONFLOW_CLAUDE_CODE_DIR;
  const candidates = [
    resolve(import.meta.dirname, "../claudeCode"),                  // 打包布局：bun 旁的 app/claudeCode
    resolve(import.meta.dirname, "../../../resources/claude-code"), // 源码布局：apps/server/resources/claude-code
  ];
  return candidates.find(dir => existsSync(resolve(dir, "cli.js"))) ?? candidates[0]!;
}
const claudeCodeDirectory = resolveClaudeCodeDirectory();
const cliPath = resolve(claudeCodeDirectory, "cli.js");
const aicciBaseUrl = process.env.TOONFLOW_AICCI_BASE_URL ?? "https://api.lolol1010.icu";
const claudeCodeVersion = "1.0.128";
// ACT: Claude Code 默认模型名不带 ak- 前缀，网关只认 AICCI 模型 ID，因此显式指定默认模型。
const defaultClaudeModel = process.env.TOONFLOW_CLAUDE_CODE_MODEL ?? "ak-claude-sonnet-4-5";
const defaultSmallFastModel = process.env.TOONFLOW_CLAUDE_CODE_SMALL_MODEL ?? "ak-claude-haiku-4-5";

function isCliAvailable() {
  return existsSync(cliPath);
}

function runtimeBinary() {
  // ACT: 默认沿用当前运行时（发行包自带 bun），避免依赖用户系统安装 Node。
  return process.env.TOONFLOW_CLAUDE_CODE_BINARY || process.execPath;
}

router.get("/", async (req, res) => {
  const apiKey = getAicciApiKey();
  res.json(success({
    available: isCliAvailable(),
    version: claudeCodeVersion,
    apiKeyConfigured: Boolean(apiKey),
    baseUrl: aicciBaseUrl,
    defaultModel: defaultClaudeModel,
  }));
});

router.post("/run", validateFields({
  prompt: z.string().min(1).max(200000),
  sessionId: z.uuid().optional(),
  model: z.string().max(200).optional(),
  cwd: z.string().max(4096).optional(),
}), async (req, res) => {
  const { prompt, sessionId, model, cwd } = req.body as { prompt: string; sessionId?: string; model?: string; cwd?: string };
  const apiKey = getAicciApiKey();
  if (!apiKey) return res.status(400).json(error("请先在设置中填写统一 API 密钥", null, 400));
  if (!isCliAvailable()) return res.status(503).json(error("内置 Claude Code 未找到，请重新安装应用", null, 503));

  // ACT: 默认只允许在应用工作区内操作；需要让它修改项目源码时显式设置 TOONFLOW_CLAUDE_CODE_ROOT。
  const root = process.env.TOONFLOW_CLAUDE_CODE_ROOT ? resolve(process.env.TOONFLOW_CLAUDE_CODE_ROOT) : await u.workspace.getWorkspaceRoot(req);
  const workdir = cwd ? resolve(root, cwd) : root;
  if (!u.workspaceFile.isWithin(root, workdir)) return res.status(403).json(error("只能在服务器工作区内运行", null, 403));

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const send = (payload: unknown) => {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const args = [cliPath, "-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions"];
  if (sessionId) args.push("--resume", sessionId);
  // ACT: 未选择模型时回落到 AICCI 默认模型，避免 Claude Code 发送网关不认的裸模型名。
  const modelId = model?.trim() || defaultClaudeModel;
  args.push("--model", modelId);

  const child = spawn(runtimeBinary(), args, {
    cwd: workdir,
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: aicciBaseUrl,
      ANTHROPIC_AUTH_TOKEN: apiKey,
      ANTHROPIC_API_KEY: apiKey,
      ANTHROPIC_MODEL: modelId,
      ANTHROPIC_SMALL_FAST_MODEL: defaultSmallFastModel,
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

  // ACT: 长任务描述走标准输入，避免命令行长度上限；写入后立即关闭以触发执行。
  child.stdin.on("error", () => {});
  child.stdin.end(prompt, "utf8");

  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    if (!res.writableEnded) res.end();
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
      if (!line) continue;
      try { send(JSON.parse(line)); }
      catch { send({ type: "log", message: line }); }
    }
  });

  let stderrText = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderrText = (stderrText + chunk).slice(-4000);
  });

  child.on("error", (cause: Error) => {
    send({ type: "error", message: `启动 Claude Code 失败：${cause.message}` });
    finish();
  });

  child.on("close", (code: number | null) => {
    if (buffer.trim()) {
      try { send(JSON.parse(buffer.trim())); }
      catch { send({ type: "log", message: buffer.trim() }); }
    }
    if (code !== 0 && stderrText.trim()) send({ type: "error", message: stderrText.trim() });
    send({ type: "exit", code });
    finish();
  });

  // ACT: 客户端断开或点击停止时立即终止子进程，避免后台继续执行与计费。
  res.on("close", () => {
    if (!closed) {
      closed = true;
      child.kill("SIGTERM");
    }
  });
});

export default router;
