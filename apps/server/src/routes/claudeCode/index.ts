import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";
import { getConfiguredProviders, providerSchema } from "@/utils/ai/provider";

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

// ACT: 版本从内置 package.json 读取，升级 CLI 时不需要再改源码常量。
function installedVersion() {
  try {
    const value = JSON.parse(readFileSync(resolve(claudeCodeDirectory, "package.json"), "utf8")) as { version?: unknown };
    return typeof value.version === "string" ? value.version : "";
  } catch {
    return "";
  }
}
const claudeCodeVersion = installedVersion();

function isCliAvailable() {
  return existsSync(cliPath);
}

// ACT: 默认沿用当前运行时（发行包自带 bun），避免依赖用户系统安装 Node。
// Electrobun 的 launcher 进程 execPath 不一定指向 bun，按 basename 校验后再回落到 app/bin。
function runtimeBinary() {
  if (process.env.TOONFLOW_CLAUDE_CODE_BINARY) return process.env.TOONFLOW_CLAUDE_CODE_BINARY;
  const exec = process.execPath;
  if (/^(bun|node)(\.exe)?$/i.test(basename(exec))) return exec;
  const name = process.platform === "win32" ? "bun.exe" : "bun";
  // 打包布局：<app>/bun/index.js → <app>/bin/bun(.exe)
  const bundled = resolve(import.meta.dirname, "../bin", name);
  if (existsSync(bundled)) return bundled;
  return exec;
}

// ACT: root/管理员下 Claude Code 会直接拒绝 bypassPermissions。
// 降级为 acceptEdits：自动批准文件编辑，命令请求会被拒绝而不是让整个会话不可用。
function permissionMode() {
  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  if (isRoot) return "acceptEdits";
  return process.env.TOONFLOW_CLAUDE_CODE_PERMISSION === "default" ? "default" : "bypassPermissions";
}

// ACT: 模型从当前已配置的供应商目录动态挑选，避免写死的模型 ID 在目录更新后失效。
function listConfiguredModelIds(): string[] {
  const ids: string[] = [];
  for (const item of getConfiguredProviders()) {
    const parsed = providerSchema.extend({ id: z.string(), label: z.string() }).safeParse(item);
    if (!parsed.success) continue;
    for (const model of parsed.data.models) ids.push(model.id);
  }
  return ids;
}

function pickClaudeModel() {
  if (process.env.TOONFLOW_CLAUDE_CODE_MODEL) return process.env.TOONFLOW_CLAUDE_CODE_MODEL;
  const ids = listConfiguredModelIds();
  const find = (pattern: RegExp) => ids.find(id => pattern.test(id));
  return find(/sonnet-?4[.-]?5/i)
    ?? find(/sonnet/i)
    ?? find(/claude/i)
    ?? "ak-claude-sonnet-4-5";
}

function pickSmallFastModel(mainModel: string) {
  if (process.env.TOONFLOW_CLAUDE_CODE_SMALL_MODEL) return process.env.TOONFLOW_CLAUDE_CODE_SMALL_MODEL;
  const ids = listConfiguredModelIds();
  const find = (pattern: RegExp) => ids.find(id => pattern.test(id));
  return find(/haiku/i) ?? find(/small|fast/i) ?? mainModel;
}

router.get("/", async (_req, res) => {
  const apiKey = getAicciApiKey();
  res.json(success({
    available: isCliAvailable(),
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

router.post("/run", validateFields({
  prompt: z.string().min(1).max(200000),
  sessionId: z.string().min(1).max(200).optional(),
  model: z.string().max(200).optional(),
  cwd: z.string().max(4096).optional(),
}), async (req, res) => {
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

  const modelId = model?.trim() || pickClaudeModel();
  const args = [cliPath, "-p", "--output-format", "stream-json", "--verbose", "--permission-mode", permissionMode()];
  if (sessionId) args.push("--resume", sessionId);
  args.push("--model", modelId);

  const child = spawn(runtimeBinary(), args, {
    cwd: workdir,
    windowsHide: true,
    env: {
      ...process.env,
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
    if (!res.writableEnded) res.write(": keep-alive\n\n");
  }, 15000);

  // ACT: 长任务描述走标准输入，避免命令行长度上限；写入后立即关闭以触发执行。
  child.stdin.on("error", () => {});
  child.stdin.end(prompt, "utf8");

  const finish = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  };

  const sendError = (message: string) => {
    if (fatalSent) return;
    fatalSent = true;
    send({ type: "error", message });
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
      try {
        const event = JSON.parse(line) as { type?: string };
        if (event.type === "result") producedResult = true;
        send(event);
      } catch {
        send({ type: "log", message: line });
      }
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
    if (buffer.trim()) {
      try { send(JSON.parse(buffer.trim())); }
      catch { send({ type: "log", message: buffer.trim() }); }
    }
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

// ACT: 运行前自检，用于「重新检查」按钮；只探测文件与配置，不发起模型请求、不计费。
router.get("/diagnostics", async (_req, res) => {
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

export default router;
