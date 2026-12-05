import { existsSync, lstat, mkdir, readFileSync, writeAtomic } from "@toonflow/file";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import conf from "@/utils/conf";
import { listCodingModelIds } from "@/utils/coding/workspace";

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
export const codexDirectory = resolveCodexDirectory();

// ACT: 直接执行平台原生二进制，不经过 bin/codex.js 启动器。
// 启动器依赖宿主 node/bun 的 process.execPath，而打包后的服务端是独立可执行文件，
// 再拿它当解释器会直接失败。
export const targetTriple = {
  "linux-x64": "x86_64-unknown-linux-musl",
  "linux-arm64": "aarch64-unknown-linux-musl",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "win32-x64": "x86_64-pc-windows-msvc",
  "win32-arm64": "aarch64-pc-windows-msvc",
} as const;

function resolveCodexBinary() {
  if (process.env.TOONFLOW_CODEX_BINARY) return process.env.TOONFLOW_CODEX_BINARY;
  const triple = targetTriple[`${process.platform}-${process.arch}` as keyof typeof targetTriple];
  if (!triple) return "";
  const name = process.platform === "win32" ? "codex.exe" : "codex";
  return resolve(codexDirectory, "vendor", triple, "bin", name);
}

export const codexBinary = resolveCodexBinary();
export const aicciBaseUrl = process.env.TOONFLOW_AICCI_BASE_URL ?? "https://api.lolol1010.icu";

function installedVersion() {
  try {
    const file = resolve(codexDirectory, "codex-package.json");
    const value = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown };
    return typeof value.version === "string" ? value.version : "";
  } catch {
    return "";
  }
}
export const codexVersion = installedVersion();

export function isCliAvailable() {
  return Boolean(codexBinary) && existsSync(codexBinary);
}

// ACT: 默认编码模型从当前已配置的供应商里动态挑选，避免写死的模型 ID 在目录变化后失效。
// 优先原生 codex 模型；网关若只提供通用 GPT/Claude 模型，再退到这些别名。
export function pickDefaultModel() {
  if (process.env.TOONFLOW_CODEX_MODEL) return process.env.TOONFLOW_CODEX_MODEL;
  const ids = listCodingModelIds();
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
export const wireApi = "responses";

function tomlString(value: string) {
  return JSON.stringify(value);
}

// ACT: 每个工作区有独立的会话记录，后续轮次共用该目录。密钥只通过环境变量传递。
export async function prepareCodexHome(workdir: string) {
  const workspaceId = createHash("sha256").update(workdir).digest("hex");
  let home = dirname(conf.path);
  for (const part of ["coding", "codex", workspaceId]) {
    home = resolve(home, part);
    await mkdir(home, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    if (!(await lstat(home)).isDirectory()) throw new Error("编码会话目录必须是普通文件夹");
  }
  const config = [
    `model_provider = "aicci"`,
    `sandbox_mode = "workspace-write"`,
    `approval_policy = "never"`,
    `[model_providers.aicci]`,
    `name = "AICCI"`,
    `base_url = ${tomlString(`${aicciBaseUrl.replace(/\/+$/, "").replace(/\/v1$/, "")}/v1`)}`,
    `wire_api = ${tomlString(wireApi)}`,
    `env_key = "AICCI_CODEX_KEY"`,
  ].join("\n") + "\n";
  await writeAtomic(resolve(home, "config.toml"), config, { mode: 0o600 });
  return home;
}
