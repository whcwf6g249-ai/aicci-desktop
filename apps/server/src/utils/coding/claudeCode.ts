import { readFileSync, statSync } from "@toonflow/file";
import { basename, resolve } from "node:path";
import { listCodingModelIds } from "@/utils/coding/workspace";

const isWindows = process.platform === "win32";
const nativeName = isWindows ? "claude.exe" : "claude";

function isFile(path: string) {
  try { return statSync(path).isFile(); }
  catch { return false; }
}

// ACT: Windows 发行包直接启动原生 Claude Code。另两个候选目录对应桌面打包和源码运行。
function resolveClaudeCodeDirectory() {
  if (process.env.TOONFLOW_CLAUDE_CODE_DIR) return process.env.TOONFLOW_CLAUDE_CODE_DIR;
  const candidates = [
    resolve(import.meta.dirname, "../claudeCode"),
    resolve(import.meta.dirname, "../../../resources/claude-code"),
  ];
  return candidates.find(dir => isFile(resolve(dir, nativeName)) || (!isWindows && isFile(resolve(dir, "cli.js")))) ?? candidates[0]!;
}

export const claudeCodeDirectory = resolveClaudeCodeDirectory();
const nativePath = resolve(claudeCodeDirectory, nativeName);
export const usesNativeClaudeCode = isWindows || isFile(nativePath);
export const cliPath = usesNativeClaudeCode ? nativePath : resolve(claudeCodeDirectory, "cli.js");
export const aicciBaseUrl = process.env.TOONFLOW_AICCI_BASE_URL ?? "https://api.lolol1010.icu";

function installedVersion() {
  try {
    const value = JSON.parse(readFileSync(resolve(claudeCodeDirectory, "package.json"), "utf8")) as { version?: unknown };
    return typeof value.version === "string" ? value.version : "";
  } catch {
    return "";
  }
}

export const claudeCodeVersion = installedVersion();

export function isCliAvailable() {
  return isFile(cliPath);
}

// ACT: 原生 CLI 直接执行。旧版 JS CLI 使用随包 Bun，也支持为 JS CLI 指定运行时。
export function runtimeBinary() {
  if (usesNativeClaudeCode) return cliPath;
  if (process.env.TOONFLOW_CLAUDE_CODE_BINARY) return process.env.TOONFLOW_CLAUDE_CODE_BINARY;
  const exec = process.execPath;
  if (/^(bun|node)(\.exe)?$/i.test(basename(exec))) return exec;
  const bundled = resolve(import.meta.dirname, "../bin/bun");
  return isFile(bundled) ? bundled : exec;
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
