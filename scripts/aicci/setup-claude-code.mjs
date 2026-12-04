/**
 * 安装或升级内置 Claude Code。
 *
 * 内置运行时体积较大（约 63 MB），不纳入 git 版本库；换机器或升级时运行本脚本恢复。
 *
 * 用法：
 *   bun scripts/aicci/setup-claude-code.mjs                 # 按现有版本重新安装
 *   bun scripts/aicci/setup-claude-code.mjs --version 1.0.128
 *   bun scripts/aicci/setup-claude-code.mjs --clean         # 先清空再安装
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const target = resolve(root, "apps/server/resources/claude-code");
const args = process.argv.slice(2);

function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

function currentVersion() {
  const file = join(target, "package.json");
  if (!existsSync(file)) return "";
  try {
    return JSON.parse(readFileSync(file, "utf8")).version ?? "";
  } catch {
    return "";
  }
}

const version = arg("version", currentVersion());
if (!version) {
  console.error("无法确定版本：请用 --version 指定，例如 --version 1.0.128");
  process.exit(2);
}

const tarball = `https://registry.npmjs.org/@anthropic-ai/claude-code/-/claude-code-${version}.tgz`;
const work = mkdtempSync(join(tmpdir(), "aicci-claude-code-"));

try {
  console.log(`下载 ${tarball}`);
  const response = await fetch(tarball);
  if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`);
  const archive = join(work, "package.tgz");
  writeFileSync(archive, Buffer.from(await response.arrayBuffer()));

  const unpacked = join(work, "unpacked");
  execFileSync("mkdir", ["-p", unpacked]);
  execFileSync("tar", ["-xzf", archive, "-C", unpacked]);

  const source = join(unpacked, "package");
  if (!existsSync(join(source, "cli.js"))) throw new Error("安装包内未找到 cli.js");

  if (args.includes("--clean")) rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true, force: true });

  const installed = currentVersion();
  console.log(`已安装 Claude Code ${installed || version} → apps/server/resources/claude-code`);
  console.log("提示：apps/server/src/routes/claudeCode/index.ts 中的 claudeCodeVersion 常量需要同步更新。");
} finally {
  rmSync(work, { recursive: true, force: true });
}
