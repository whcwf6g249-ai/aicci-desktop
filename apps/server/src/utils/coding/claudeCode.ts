import { existsSync, readFileSync, statSync } from "@toonflow/file";
import { execFile } from "node:child_process";
import { basename, resolve, win32 } from "node:path";
import { promisify } from "node:util";
import { listCodingModelIds } from "@/utils/coding/workspace";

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
export const claudeCodeDirectory = resolveClaudeCodeDirectory();
export const cliPath = resolve(claudeCodeDirectory, "cli.js");
export const aicciBaseUrl = process.env.TOONFLOW_AICCI_BASE_URL ?? "https://api.lolol1010.icu";

// ACT: 版本从内置 package.json 读取，升级 CLI 时不需要再改源码常量。
function installedVersion() {
  try {
    const value = JSON.parse(readFileSync(resolve(claudeCodeDirectory, "package.json"), "utf8")) as { version?: unknown };
    return typeof value.version === "string" ? value.version : "";
  } catch {
    return "";
  }
}
export const claudeCodeVersion = installedVersion();
// ACT: 内置的 1.x 在 Windows 上启动时要求 Git Bash。新版可自行选择可用的终端。
export const requiresGitBash = process.platform === "win32" && /^1\./.test(claudeCodeVersion);

export function isCliAvailable() {
  return existsSync(cliPath);
}

const execFileAsync = promisify(execFile);

function windowsPath(value?: string) {
  const path = value?.trim().replace(/^"(.*)"$/, "$1");
  return path && /^[a-z]:[\\/]/i.test(path) ? win32.normalize(path) : undefined;
}

function isFile(path: string) {
  try { return statSync(path).isFile(); }
  catch { return false; }
}

export async function findGitBash() {
  if (process.platform !== "win32") return;
  const env = process.env;
  const configured = windowsPath(env.CLAUDE_CODE_GIT_BASH_PATH);
  if (configured && win32.basename(configured).toLowerCase() === "bash.exe" && isFile(configured)) return configured;

  const inGit = (root: string) => win32.join(root, "bin", "bash.exe");
  const programDirs = [env.ProgramW6432, env.ProgramFiles, env["ProgramFiles(x86)"]];
  const localAppData = windowsPath(env.LOCALAPPDATA);
  const roots = programDirs.flatMap(value => {
    const directory = windowsPath(value);
    return directory ? [win32.join(directory, "Git")] : [];
  });
  if (localAppData) roots.push(win32.join(localAppData, "Programs", "Git"));
  for (const directory of (env.Path ?? env.PATH ?? "").split(";")) {
    const path = windowsPath(directory);
    if (path && isFile(win32.join(path, "git.exe"))) {
      roots.push(win32.dirname(path));
    }
  }
  const installed = roots.map(inGit).find(isFile);
  if (installed) return installed;

  const systemRoot = windowsPath(env.SystemRoot);
  if (!systemRoot) return;
  const registry = win32.join(systemRoot, "System32", "reg.exe");
  const registryKeys = [
    ["HKCU\\Software\\GitForWindows"],
    ["HKLM\\Software\\GitForWindows", "/reg:64"],
    ["HKLM\\Software\\GitForWindows", "/reg:32"],
  ] as const;
  const locations = await Promise.all(registryKeys.map(async ([key, ...view]) => {
    try {
      const { stdout } = await execFileAsync(registry, ["query", key, "/v", "InstallPath", ...view], { windowsHide: true, timeout: 1200 });
      return windowsPath(/^\s*InstallPath[ \t]+REG_SZ[ \t]+(.+)$/im.exec(stdout)?.[1]);
    } catch { return undefined; }
  }));
  return locations.flatMap(root => root ? [inGit(root)] : []).find(isFile);
}

// ACT: 默认沿用当前运行时（发行包自带 bun），避免依赖用户系统安装 Node。
// Electrobun 的 launcher 进程 execPath 不一定指向 bun，按 basename 校验后再回落到 app/bin。
export function runtimeBinary() {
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
export function permissionMode() {
  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  if (isRoot) return "acceptEdits";
  return process.env.TOONFLOW_CLAUDE_CODE_PERMISSION === "default" ? "default" : "bypassPermissions";
}

// ACT: 模型从当前已配置的供应商目录动态挑选，避免写死的模型 ID 在目录更新后失效。
export function pickClaudeModel() {
  if (process.env.TOONFLOW_CLAUDE_CODE_MODEL) return process.env.TOONFLOW_CLAUDE_CODE_MODEL;
  const ids = listCodingModelIds();
  const find = (pattern: RegExp) => ids.find(id => pattern.test(id));
  return find(/sonnet-?4[.-]?5/i)
    ?? find(/sonnet/i)
    ?? find(/claude/i)
    ?? "ak-claude-sonnet-4-5";
}

export function pickSmallFastModel(mainModel: string) {
  if (process.env.TOONFLOW_CLAUDE_CODE_SMALL_MODEL) return process.env.TOONFLOW_CLAUDE_CODE_SMALL_MODEL;
  const ids = listCodingModelIds();
  const find = (pattern: RegExp) => ids.find(id => pattern.test(id));
  return find(/haiku/i) ?? find(/small|fast/i) ?? mainModel;
}
