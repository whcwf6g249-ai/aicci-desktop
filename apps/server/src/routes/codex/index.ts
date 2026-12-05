import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";

const router = Router();

// ACT: Codex CLI 随发行包内置。源码运行时资源在 apps/server/resources/codex，
// 打包后由环境变量指向应用根目录下的 codex 资源。
function resolveCodexDirectory() {
  if (process.env.TOONFLOW_CODEX_DIR) return process.env.TOONFLOW_CODEX_DIR;
  const candidates = [
    resolve(import.meta.dirname, "../codex"),                  // 打包布局
    resolve(import.meta.dirname, "../../../resources/codex"),  // 源码布局
  ];
  return candidates.find(dir => existsSync(resolve(dir, "bin", "codex.js"))) ?? candidates[0]!;
}
const codexDirectory = resolveCodexDirectory();
const launcherPath = resolve(codexDirectory, "bin", "codex.js");
const aicciBaseUrl = process.env.TOONFLOW_AICCI_BASE_URL ?? "https://api.lolol1010.icu";
const codexVersion = "0.174.0";
// ACT: 默认模型取 AICCI 网关上的编码模型，可用环境变量覆盖。
const defaultCodexModel = process.env.TOONFLOW_CODEX_MODEL ?? "ak-gpt-5-codex";

function isCliAvailable() {
  return existsSync(launcherPath) && existsSync(resolve(codexDirectory, "codex-package.json"));
}

function runtimeBinary() {
  return process.env.TOONFLOW_CODEX_BINARY || process.execPath;
}

// ACT: 为每次请求创建独立 CODEX_HOME，写入指向 AICCI 网关的 provider 配置。
// 密钥只通过环境变量/env_key 传递，不写入磁盘；请求结束即删除临时目录。
function prepareCodexHome(apiKey: string) {
  const home = mkdtempSync(resolve(tmpdir(), "aicci-codex-home-"));
  const config = [
    `model_provider = "aicci"`,
    `model = "${defaultCodexModel}"`,
    `sandbox_mode = "workspace-write"`,
    `approval_policy = "never"`,
    `[model_providers.aicci]`,
    `name = "AICCI"`,
    `base_url = "${aicciBaseUrl}/v1"`,
    `wire_api = "responses"`,
    `env_key = "AICCI_CODEX_KEY"`,
  ].join("\n") + "\n";
  writeFileSync(resolve(home, "config.toml"), config, { mode: 0o600 });
  return { home, envKey: apiKey };
}

router.get("/", async (req, res) => {
  const apiKey = getAicciApiKey();
  res.json(success({
    available: isCliAvailable(),
    version: codexVersion,
    apiKeyConfigured: Boolean(apiKey),
    baseUrl: aicciBaseUrl,
    defaultModel: defaultCodexModel,
  }));
});

router.post("/run", validateFields({
  prompt: z.string().min(1).max(200000),
  sessionId: z.string().max(200).optional(),
  model: z.string().max(200).optional(),
  cwd: z.string().max(4096).optional(),
}), async (req, res) => {
  const { prompt, sessionId, model, cwd } = req.body as { prompt: string; sessionId?: string; model?: string; cwd?: string };
  const apiKey = getAicciApiKey();
  if (!apiKey) return res.status(400).json(error("请先在设置中填写统一 API 密钥", null, 400));
  if (!isCliAvailable()) return res.status(503).json(error("内置 Codex 未找到，请重新安装应用", null, 503));

  const root = process.env.TOONFLOW_CODEX_ROOT ? resolve(process.env.TOONFLOW_CODEX_ROOT) : await u.workspace.getWorkspaceRoot(req);
  const workdir = cwd ? resolve(root, cwd) : root;
  if (!u.workspaceFile.isWithin(root, workdir)) return res.status(403).json(error("只能在服务器工作区内运行", null, 403));

  const { home, envKey } = prepareCodexHome(apiKey);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const send = (payload: unknown) => {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const modelId = model?.trim() || defaultCodexModel;
  // ACT: 会话恢复用 `exec resume <thread_id>`，否则以 stdin 提交新任务。
  const args = [launcherPath, "exec", "--json", "--skip-git-repo-check", "--cd", workdir];
  if (sessionId) args.push("resume", sessionId, "-");
  else args.push("--model", modelId, "-");

  const child = spawn(runtimeBinary(), args, {
    cwd: workdir,
    env: {
      ...process.env,
      CODEX_HOME: home,
      AICCI_CODEX_KEY: envKey,
      OPENAI_API_KEY: envKey,
      // 关闭遥测与更新检查，避免本地使用产生额外流量。
      CODEX_DISABLE_TELEMETRY: "1",
      CI: "1",
      FORCE_COLOR: "0",
      NO_COLOR: "1",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  child.stdin.on("error", () => {});
  child.stdin.end(prompt, "utf8");

  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    rmSync(home, { recursive: true, force: true });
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
    send({ type: "error", message: `启动 Codex 失败：${cause.message}` });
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
      rmSync(home, { recursive: true, force: true });
    }
  });
});

export default router;
