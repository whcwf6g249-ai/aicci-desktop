/**
 * 安装内置 Codex CLI（仅当前构建平台）。
 *
 * Codex 由两部分组成：轻量启动器 bin/codex.js + 平台原生二进制（约 140 MB）。
 * 打包机只需安装自己平台的二进制；换平台/换版本时运行本脚本。
 * 体积较大，不纳入 git；构建工作流在打包前调用本脚本恢复。
 *
 * 用法：
 *   bun scripts/aicci/setup-codex.mjs                    # 安装当前版本
 *   bun scripts/aicci/setup-codex.mjs --version 0.174.0  # 指定版本
 *   bun scripts/aicci/setup-codex.mjs --clean            # 先清空
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const target = resolve(root, "apps/server/resources/codex");
const args = process.argv.slice(2);

function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

function currentVersion() {
  const file = join(target, "codex-package.json");
  if (!existsSync(file)) return "";
  try {
    return JSON.parse(readFileSync(file, "utf8")).version ?? "";
  } catch {
    return "";
  }
}

const TARGET_TRIPLE = {
  "linux-x64": "x86_64-unknown-linux-musl",
  "linux-arm64": "aarch64-unknown-linux-musl",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "win32-x64": "x86_64-pc-windows-msvc",
  "win32-arm64": "aarch64-pc-windows-msvc",
};

const key = `${process.platform}-${process.arch}`;
const triple = TARGET_TRIPLE[key];
if (!triple) {
  console.error(`不支持的平台：${key}`);
  process.exit(2);
}

const version = arg("version", currentVersion()) || "0.174.0";
const launcherTarball = `https://registry.npmjs.org/@openai/codex/-/codex-${version}.tgz`;
const platformTarball = `https://registry.npmjs.org/@openai/codex/-/codex-${version}-${key}.tgz`;
const work = mkdtempSync(join(tmpdir(), "aicci-codex-"));

async function download(url, file) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`下载失败：HTTP ${response.status} ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 1024) throw new Error(`下载内容异常（${bytes.length} 字节）：${url}`);
  writeFileSync(file, bytes);
  console.log(`已下载 ${url}（${(bytes.length / 1024 / 1024).toFixed(1)} MB）`);
}

function unpack(archive, dir) {
  mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-xzf", archive, "-C", dir], { stdio: "inherit" });
}

try {
  if (args.includes("--clean")) rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });

  // 启动器（bin/codex.js）—— 只需要这一份，平台无关。
  console.log(`下载 Codex 启动器 ${version}`);
  const launcherArchive = join(work, "launcher.tgz");
  const launcherDir = join(work, "launcher");
  download(launcherTarball, launcherArchive);
  unpack(launcherArchive, launcherDir);
  const launcherSource = join(launcherDir, "package", "bin", "codex.js");
  if (!existsSync(launcherSource)) throw new Error("启动器安装包内未找到 bin/codex.js");
  mkdirSync(join(target, "bin"), { recursive: true });
  cpSync(launcherSource, join(target, "bin", "codex.js"));

  // 平台原生二进制。
  console.log(`下载 Codex 平台二进制 ${version} (${triple})`);
  const platformArchive = join(work, "platform.tgz");
  const platformDir = join(work, "platform");
  download(platformTarball, platformArchive);
  unpack(platformArchive, platformDir);
  const vendorSource = join(platformDir, "package", "vendor");
  if (!existsSync(vendorSource)) throw new Error("平台安装包内未找到 vendor 目录");
  cpSync(vendorSource, join(target, "vendor"), { recursive: true, force: true });

  const binaryName = process.platform === "win32" ? "codex.exe" : "codex";
  const binary = join(target, "vendor", triple, "bin", binaryName);
  if (!existsSync(binary)) throw new Error(`平台二进制缺失：${binary}`);

  // 记录版本，供后端与运行时探测。
  writeFileSync(join(target, "codex-package.json"), JSON.stringify({ name: "@openai/codex", version }, null, 2));
  console.log(`已安装 Codex ${version} → apps/server/resources/codex（${triple}）`);
  console.log("提示：apps/server/src/routes/codex/index.ts 中的 codexVersion 常量需要同步更新。");
} finally {
  rmSync(work, { recursive: true, force: true });
}
