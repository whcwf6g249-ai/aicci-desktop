import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
// 优先原生 codex 模型；网关若只提供通用 GPT/Claude 模型，再退到这些别名。
function listConfiguredModelIds(): string[] {
  const ids: string[] = [];
  for (const item of getConfiguredProviders()) {
    const parsed = providerSchema.extend({ id: z.string(), label: z.string() }).safeParse(item);
    if (!parsed.success) continue;
    for (const model of parsed.data.models) ids.push(model.id);
  }
  return ids;
}

function pickDefaultModel() {
  if (process.env.TOONFLOW_CODEX_MODEL) return process.env.TOONFLOW_CODEX_MODEL;
  const ids = listConfiguredModelIds();
  const find = (pattern: RegExp) => ids.find(id => pattern.test(id));
  return find(/codex(?!-auto-review)/i)
    ?? find(/gpt-5\.[0-9].*(sol|terra)/i)
    ?? find(/gpt-6/i)
    ?? find(/^gpt-/i)
    ?? find(/claude/i)
    ?? ids[0]
    ?? "gpt-5.6";
}

// ACT: Codex 0.174 起移除了 wire_api = "chat"，只接受 Responses 协议。
// 写死 responses，避免旧的 TOONFLOW_CODEX_WIRE_API=chat 让整个 config.toml 加载失败、进程秒退。
const WIRE_API = "responses";

function tomlString(value: string) {
  return JSON.stringify(value);
}

// ACT: 为每次请求创建独立 CODEX_HOME，写入指向 AICCI 网关的 provider 配置。
// 密钥只通过环境变量/env_key 传递，不写入磁盘；请求结束即删除临时目录。
function prepareCodexHome(apiKey: string, model: string) {
  const home = mkdtempSync(resolve(tmpdir(), "aicci-codex-home-"));
  const config = [
    `model_provider = "aicci"`,
    `model = ${tomlString(model)}`,
    `sandbox_mode = "workspace-write"`,
    `approval_policy = "never"`,
    `[model_providers.aicci]`,
    `name = "AICCI"`,
    `base_url = ${tomlString(`${aicciBaseUrl}/v1`)}`,
    `wire_api = ${tomlString(WIRE_API)}`,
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
    // ACT: 前端在不可用时直接展示探测路径，省去让用户翻安装目录。
    binaryPath: codexBinary,
    directory: codexDirectory,
    platform: `${process.platform}-${process.arch}`,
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
  if (!isCliAvailable()) {
    return res.status(503).json(error(
      `内置 Codex 未找到（${codexBinary || "当前平台不受支持"}），请重新安装应用`,
      { binaryPath: codexBinary, platform: `${process.platform}-${process.arch}` },
      503,
    ));
  }

  const root = process.env.TOONFLOW_CODEX_ROOT ? resolve(process.env.TOONFLOW_CODEX_ROOT) : await u.workspace.getWorkspaceRoot(req);
  const workdir = cwd ? resolve(root, cwd) : root;
  if (!u.workspaceFile.isWithin(root, workdir)) return res.status(403).json(error("只能在服务器工作区内运行", null, 403));

  const modelId = model?.trim() || pickDefaultModel();
  const { home, envKey } = prepareCodexHome(apiKey, modelId);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const send = (payload: unknown) => {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  // ACT: 会话恢复用 `exec resume <thread_id>`，否则以 stdin 提交新任务。
  const args = ["exec", "--json", "--skip-git-repo-check", "--cd", workdir];
  if (sessionId) args.push("resume", sessionId, "-m", modelId, "-");
  else args.push("--model", modelId, "-");

  const child = spawn(codexBinary, args, {
    cwd: workdir,
    windowsHide: true,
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

  let closed = false;
  let producedText = false;
  let fatalSent = false;

  // ACT: 长时间执行时持续保活，避免反向代理或 WebView 把静默连接判定为断开。
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(": keep-alive\n\n");
  }, 15000);

  child.stdin.on("error", () => {});
  child.stdin.end(prompt, "utf8");

  const finish = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    rmSync(home, { recursive: true, force: true });
    if (!res.writableEnded) res.end();
  };

  const sendError = (message: string) => {
    if (fatalSent) return;
    fatalSent = true;
    send({ type: "turn.failed", error: { message } });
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
        const event = JSON.parse(line) as { type?: string; item?: { type?: string } };
        if (event.type === "item.completed" && event.item?.type === "agent_message") producedText = true;
        if (event.type === "turn.failed") fatalSent = true;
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
    sendError(`启动 Codex 失败：${cause.message}`);
    finish();
  });

  child.on("close", (code: number | null) => {
    if (buffer.trim()) {
      try { send(JSON.parse(buffer.trim())); }
      catch { send({ type: "log", message: buffer.trim() }); }
    }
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
      rmSync(home, { recursive: true, force: true });
    }
  });
});

// ACT: 运行前自检，用于「重新检查」按钮；只探测文件与配置，不发起模型请求、不计费。
router.get("/diagnostics", async (_req, res) => {
  const versionFile = resolve(codexDirectory, "codex-package.json");
  res.json(success({
    available: isCliAvailable(),
    binaryPath: codexBinary,
    binaryExists: Boolean(codexBinary) && existsSync(codexBinary),
    directory: codexDirectory,
    versionFileExists: existsSync(versionFile),
    version: codexVersion,
    platform: `${process.platform}-${process.arch}`,
    expectedTriple: TARGET_TRIPLE[`${process.platform}-${process.arch}` as keyof typeof TARGET_TRIPLE] ?? null,
    wireApi: WIRE_API,
    baseUrl: aicciBaseUrl,
  }));
});

export default router;
