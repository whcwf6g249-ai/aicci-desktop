/**
 * 恢复发行包内置的 Claude Code。
 * Windows 默认下载对应架构的原生程序。其他平台可用 --version 固定 JS 版。
 */
import { createWriteStream, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from "@toonflow/file";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const target = resolve(root, "apps/server/resources/claude-code");
const isWindows = process.platform === "win32";
const windowsVersion = "2.1.337";
const args = process.argv.slice(2);
const versionIndex = args.indexOf("--version");

function currentVersion() {
  try {
    return JSON.parse(readFileSync(join(target, "package.json"), "utf8")).version ?? "";
  } catch {
    return "";
  }
}

const version = versionIndex >= 0 ? args[versionIndex + 1] : isWindows ? windowsVersion : currentVersion();
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error("请通过 --version 指定 Claude Code 版本，例如 --version 1.0.128。");
}
if (isWindows && !["x64", "arm64"].includes(process.arch)) {
  throw new Error(`Claude Code 暂不支持 Windows ${process.arch}。`);
}

const packageName = isWindows ? `claude-code-win32-${process.arch}` : "claude-code";
const registry = "https://registry.npmjs.org";
const metadataUrl = `${registry}/@anthropic-ai%2f${packageName}/${version}`;
const tarball = `${registry}/@anthropic-ai/${packageName}/-/${packageName}-${version}.tgz`;
const metadataResponse = await fetch(metadataUrl, { signal: AbortSignal.timeout(20000), redirect: "error" });
if (!metadataResponse.ok) throw new Error(`无法获取 Claude Code ${version} 安装信息（HTTP ${metadataResponse.status}）。`);
const metadata = await metadataResponse.json();
if (metadata.name !== `@anthropic-ai/${packageName}` || metadata.version !== version ||
    metadata.dist?.tarball !== tarball || !metadata.dist.integrity?.startsWith("sha512-")) {
  throw new Error("Claude Code 安装包元数据无效。");
}

const staging = join(dirname(target), ".tmp");
mkdirSync(staging, { recursive: true });
const work = mkdtempSync(join(staging, "claudeCodeSetup"));
let preserveBackup = false;

try {
  console.log(`下载 ${tarball}`);
  const signal = AbortSignal.timeout(180000);
  const response = await fetch(tarball, { signal, redirect: "error" });
  if (!response.ok || !response.body) throw new Error(`Claude Code 下载失败（HTTP ${response.status}）。`);
  const archive = join(work, "package.tgz");
  const hash = createHash("sha512");
  const checksum = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(response.body, checksum, createWriteStream(archive), { signal });
  if (`sha512-${hash.digest("base64")}` !== metadata.dist.integrity) throw new Error("Claude Code 安装包完整性校验失败。");

  const unpacked = join(work, "unpacked");
  mkdirSync(unpacked);
  const tar = isWindows && process.env.SystemRoot ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
  execFileSync(tar, ["-xzf", archive, "-C", unpacked], { windowsHide: true });

  const source = join(unpacked, "package");
  const executable = isWindows ? "claude.exe" : "cli.js";
  if (!existsSync(join(source, executable)) || !statSync(join(source, executable)).isFile()) {
    throw new Error(`安装包内未找到 ${executable}。`);
  }

  // ACT: 保留旧工具链的覆盖安装行为。Windows 一次性切换资源目录，移除旧 JS 运行时。
  if (!isWindows && !args.includes("--clean")) {
    cpSync(source, target, { recursive: true, force: true });
  } else {
    const backup = join(work, "previous");
    const hadRuntime = existsSync(target);
    if (hadRuntime) renameSync(target, backup);
    try {
      renameSync(source, target);
    } catch (installError) {
      if (hadRuntime) {
        try {
          renameSync(backup, target);
        } catch (restoreError) {
          preserveBackup = true;
          throw new AggregateError([installError, restoreError], `安装失败，旧运行时保存在 ${backup}。`);
        }
      }
      throw installError;
    }
  }

  console.log(`已安装 Claude Code ${version} → apps/server/resources/claude-code`);
} finally {
  if (!preserveBackup) rmSync(work, { recursive: true, force: true });
}
