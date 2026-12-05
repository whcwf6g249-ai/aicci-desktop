import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";
import { getAicciApiKey } from "@/utils/credential";
import { getConfiguredProviders, providerSchema } from "@/utils/ai/provider";

const router = Router();

// ACT: Codex CLI 随发行包内置。源码运行时资源在 apps/server/resources/codex，
// 打包后由环境变量指向应用根目录下的 codex 资源。
function resolveCodexDirectory() {
  if (process.env.TOONFLOW_CODEX_DIR) return process.env.TOONFLOW_CODEX_DIR;
  const candidates = [
    resolve(import.meta.dirname, "../codex"),                  // 打包布局
    resolve(import.meta.dirname, "../../../resources/codex"),  // 源码布局
  ];
  return candidates.find(dir => existsSync(resolve(dir, "vendor"))) ?? candidates[0]!;
}
const codexDirectory = resolveCodexDirectory();

// ACT: 直接执行平台原生二进制，不经过 bin/codex.js 启动器。
// 启动器依赖宿主 node/bun 的 process.execPath，而打包后的服务端是独立可执行文件，
// 再拿它当解释器会直接失败。
const TARGET_TRIPLE = {
  "linux-x64": "x86_64-unknown-linux-musl",
  "linux-arm64": "aarch64-unknown-linux-musl",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "win32-x64": "x86_64-pc-windows-msvc",
  "win32-arm64": "aarch64-pc-windows-msvc",
} as const;

function resolveCodexBinary() {
  if (process.env.TOONFLOW_CODEX_BINARY) return process.env.TOONFLOW_CODEX_BINARY;
  const triple = TARGET_TRIPLE[`${process.platform}-${process.arch}` as keyof typeof TARGET_TRIPLE];
  if (!triple) return "";
  const name = process.platform === "win32" ? "codex.exe" : "codex";
  return resolve(codexDirectory, "vendor", triple, "bin", name);
}

const codexBinary = resolveCodexBinary();
const aicciBaseUrl = process.env.TOONFLOW_AICCI_BASE_URL ?? "https://api.lolol1010.icu";

function installedVersion() {
  try {
    const file = resolve(codexDirectory, "codex-package.json");
    const value = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown };
    return typeof value.version === "string" ? value.version : "";
  } catch {
    return "";
  }
}
const codexVersion = installedVersion();

function isCliAvailable() {
  return Boolean(codexBinary) && existsSync(codexBinary);
}

// ACT: 默认编码模型从当前已配置的供应商里动态挑选，避免写死的模型 ID 在目录变化后失效。
function pickDefaultModel() {
  if (process.env.TOONFLOW_CODEX_MODEL) return process.env.TOONFLOW_CODEX_MODEL;
  const ids: string[] = [];
  for (const item of getConfiguredProviders()) {
    const parsed = providerSchema.extend({ id: z.string(), label: z.string() }).safeParse(item);
    if (!parsed.success) continue;
    for (const model of parsed.data.models) ids.push(model.id);
  }
  const find = (pattern: RegExp) => ids.find(id => pattern.test(id));
  return find(/codex(?!-auto-review)/i) ?? find(/gpt-5\.[0-9].*(sol|terra)/i) ?? find(/gpt-6/i) ?? find(/claude/i) ?? ids[0] ?? "gpt-5.6";
}

// ACT: 为每次请求创建独立 CODEX_HOME，写入指向 AICCI 网关的 provider 配置。
// 密钥只通过环境变量/env_key 传递，不写入磁盘；请求结束即删除临时目录。
function prepareCodexHome(apiKey: string, model: string) {
  const home = mkdtempSync(resolve(tmpdir(), "aicci-codex-home-"));
  const config = [
    `model_provider = "aicci"`,
    `model = "${model}"`,
    `sandbox_mode = "workspace-write"`,
    `approval_policy = "never"`,
    `[model_providers.aicci]`,
    `name = "AICCI"`,
    `base_url = "${aicciBaseUrl}/v1"`,
    // ACT: 网关是 OpenAI 兼容的 new-api，chat/completions 兼容面最广；
    // 需要 Responses 语义时可用 TOONFLOW_CODEX_WIRE_API=responses 覆盖。
    `wire_api = "${process.env.TOONFLOW_CODEX_WIRE_API === "responses" ? "responses" : "chat"}"`,
    `env_key = "AICCI_CODEX_KEY"`,
  ].join("\n") + "\n";
  writeFileSync(resolve(home, "config.toml"), config, { mode: 0o600 });
  return { home, envKey: apiKey };
}

router.get("/", async (_req, res) => {
  const apiKey = getAicciApiKey();
  res.json(success({
    available: isCliAvailable(),
    version: codexVersion,
    apiKeyConfigured: Boolean(apiKey),
    baseUrl: aicciBaseUrl,
    defaultModel: pickDefaultModel(),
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

  const { home, envKey } = prepareCodexHome(apiKey, model?.trim() || pickDefaultModel());
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const send = (payload: unknown) => {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const modelId = model?.trim() || pickDefaultModel();
  // ACT: 会话恢复用 `exec resume <thread_id>`，否则以 stdin 提交新任务。
  const args = ["exec", "--json", "--skip-git-repo-check", "--cd", workdir];
  if (sessionId) args.push("resume", sessionId, "-");
  else args.push("--model", modelId, "-");

  const child = spawn(codexBinary, args, {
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
