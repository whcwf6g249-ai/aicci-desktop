#!/usr/bin/env bun
/**
 * 原子发布桌面更新包：staging 上传 → 摘要校验 → 备份旧清单 → 原子切换 → 发布后自检 → 失败回滚。
 *
 * 背景：旧流程直接 scp 覆盖 public/，任务中途被杀会留下「新归档 + 旧清单」的半发布状态，
 * 客户端永远检测不到新版本。本脚本把清单切换放到最后，并在切换后用真实文件复核哈希。
 *
 * 用法：
 *   bun scripts/aicci/publish-update.ts --dir build/desktop/releases/winX64/2.0.5
 *   bun scripts/aicci/publish-update.ts --dir <产物目录> --dry-run
 *   bun scripts/aicci/publish-update.ts --dir <产物目录> --no-tos
 *
 * 环境变量：
 *   AICCI_UPDATE_HOST     必填，形如 root@your-server
 *   AICCI_UPDATE_DIR      服务器公开目录，默认 /root/aicci-update/public
 *   AICCI_SSH_KEY         默认 ~/.ssh/aicci_deploy
 *   TOS_ACCESS_KEY_ID / TOS_SECRET_ACCESS_KEY / TOS_BUCKET / TOS_REGION / TOS_ENDPOINT
 *                         TOS 双写凭据；缺省时跳过 TOS（自建源仍然发布成功）
 */

import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createTosClient } from "../../apps/updateServer/src/tosClient";

interface Args {
  dir?: string;
  host: string;
  remoteDir: string;
  key: string;
  dryRun: boolean;
  tos: boolean;
  allowTosFailure: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    host: (process.env.AICCI_UPDATE_HOST ?? "").trim(),
    remoteDir: (process.env.AICCI_UPDATE_DIR ?? "/root/aicci-update/public").trim(),
    key: (process.env.AICCI_SSH_KEY ?? join(homedir(), ".ssh", "aicci_deploy")).trim(),
    dryRun: argv.includes("--dry-run"),
    tos: !argv.includes("--no-tos"),
    allowTosFailure: argv.includes("--allow-tos-failure"),
  };
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === "--dir") args.dir = argv[++index];
    else if (argv[index] === "--host") args.host = argv[++index] ?? args.host;
    else if (argv[index] === "--remote-dir") args.remoteDir = argv[++index] ?? args.remoteDir;
    else if (argv[index] === "--key") args.key = argv[++index] ?? args.key;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.dir) {
  console.error("用法：bun scripts/aicci/publish-update.ts --dir <产物目录> [--dry-run] [--no-tos]");
  process.exit(64);
}
const rootDir = resolve(args.dir);
if (!existsSync(rootDir)) {
  console.error(`产物目录不存在：${rootDir}`);
  process.exit(66);
}

// Linux 打包会把产物放进 artifacts/linuxX64/ 子目录；这里允许下探一层，但必须唯一。
function findManifestDir(root: string): string {
  const top = readdirSync(root, { withFileTypes: true });
  if (top.some(entry => entry.isFile() && entry.name.endsWith("-update.json"))) return root;
  const hits = top
    .filter(entry => entry.isDirectory())
    .map(entry => join(root, entry.name))
    .filter(dir => readdirSync(dir, { withFileTypes: true }).some(entry => entry.isFile() && entry.name.endsWith("-update.json")));
  if (hits.length === 1) return hits[0]!;
  if (hits.length === 0) throw new Error(`产物目录中没有 *-update.json：${root}`);
  throw new Error(`产物目录中有多个候选子目录，请直接指定：${hits.join("，")}`);
}

const artifactDir = findManifestDir(rootDir);
const sshKey = resolve(args.key);
if (!args.dryRun && !existsSync(sshKey)) {
  console.error(`缺少 SSH 私钥：${sshKey}`);
  process.exit(66);
}
if (!args.dryRun && !args.host) {
  console.error("缺少 AICCI_UPDATE_HOST（形如 root@your-server）");
  process.exit(66);
}

const names = readdirSync(artifactDir, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name).sort();
const manifests = names.filter(name => name.endsWith("-update.json"));
if (manifests.length !== 1) throw new Error(`产物目录必须恰好包含一个 *-update.json，实际 ${manifests.length} 个`);
const manifestName = manifests[0]!;
const manifestParts = /^([a-zA-Z0-9][a-zA-Z0-9._-]*)-(win|macos|linux)-(x64|arm64)-update\.json$/.exec(manifestName);
if (!manifestParts) throw new Error(`更新清单文件名不符合规范：${manifestName}`);
const prefix = manifestName.slice(0, -"update.json".length);
const manifest = JSON.parse(readFileSync(join(artifactDir, manifestName), "utf8")) as {
  version?: unknown; hash?: unknown; platform?: unknown; arch?: unknown;
  artifact?: { file?: unknown }; pkg?: { file?: unknown; size?: unknown; sha256?: unknown };
  deb?: { file?: unknown; size?: unknown; sha256?: unknown };
};
if (manifest.platform !== manifestParts[2] || manifest.arch !== manifestParts[3])
  throw new Error("更新清单的平台和架构必须与文件名前缀一致");
const version = manifest.version;
if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/.test(version))
  throw new Error("更新清单缺少有效 version");
if (typeof manifest.hash !== "string" || !manifest.hash) throw new Error("更新清单缺少 hash");
const artifactName = manifest.artifact?.file;
if (typeof artifactName !== "string" || !artifactName.startsWith(prefix) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.tar\.zst$/.test(artifactName) || !names.includes(artifactName))
  throw new Error("更新清单引用的同前缀 .tar.zst 归档不存在或文件名无效");

function safeName(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value)) throw new Error(`${field} 文件名无效`);
  return value;
}

const payload: string[] = [];
const packages: { name: string; size: number; sha256: string }[] = [];
if (manifest.pkg !== undefined) {
  const pkgName = safeName(manifest.pkg?.file, "macOS 安装包");
  if (pkgName !== `aicci-${version}-macos-${manifest.arch}.pkg` || !names.includes(pkgName))
    throw new Error("macOS 更新清单引用的 PKG 安装包不存在或文件名无效");
  if (!Number.isSafeInteger(manifest.pkg.size) || typeof manifest.pkg.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(manifest.pkg.sha256))
    throw new Error("macOS 更新清单缺少有效的安装包大小或摘要");
  packages.push({ name: pkgName, size: manifest.pkg.size as number, sha256: manifest.pkg.sha256 });
  payload.push(pkgName);
}
if (manifest.deb !== undefined) {
  const debName = safeName(manifest.deb?.file, "Linux 安装包");
  if (debName !== `aicci-${version}-linux-${manifest.arch}.deb` || !names.includes(debName))
    throw new Error("Linux 更新清单引用的 DEB 安装包不存在或文件名无效");
  if (!Number.isSafeInteger(manifest.deb.size) || typeof manifest.deb.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(manifest.deb.sha256))
    throw new Error("Linux 更新清单缺少有效的安装包大小或摘要");
  packages.push({ name: debName, size: manifest.deb.size as number, sha256: manifest.deb.sha256 });
  payload.push(debName);
}

const checksumName = `${prefix}checksum.json`;
const hasChecksum = names.includes(checksumName);
if (!hasChecksum) throw new Error(`缺少归档校验清单：${checksumName}`);
const checksum = JSON.parse(readFileSync(join(artifactDir, checksumName), "utf8")) as {
  hash?: unknown; tarSha256?: unknown; tarSize?: unknown;
};
if (checksum.hash !== manifest.hash || typeof checksum.tarSha256 !== "string" || !/^[a-f0-9]{64}$/.test(checksum.tarSha256)
  || !Number.isSafeInteger(checksum.tarSize) || (checksum.tarSize as number) <= 0)
  throw new Error(`归档校验清单无效或与待发布版本不匹配：${checksumName}`);

const patches = names.filter(name => name.startsWith(prefix) && name.endsWith(".patch"));
payload.push(artifactName, checksumName, ...patches);

// Windows 的更新清单只引用 tar.zst 归档，安装包不在清单字段里，但下载页和手动安装都要用。
// 把所有本版本的安装包一并纳入发布，避免安装包只留在 Actions 产物里、TOS 上缺 exe。
const installerPattern = new RegExp(
  `^aicci-${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-[a-zA-Z0-9._-]+\\.(?:exe|pkg|deb|apk|dmg)$`,
);
for (const name of names) {
  if (installerPattern.test(name) && !payload.includes(name)) payload.push(name);
}

async function sha256File(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

console.log(`==> 产物目录：${artifactDir}`);
console.log(`    版本 ${version}  平台 ${manifest.platform}/${manifest.arch}  hash ${manifest.hash}`);

// 本地预检：清单声明的摘要必须与真实文件一致，避免把坏包推到线上。
const sizes = new Map<string, number>();
const digests = new Map<string, string>();
for (const name of payload) {
  const path = join(artifactDir, name);
  sizes.set(name, statSync(path).size);
  digests.set(name, await sha256File(path));
}
digests.set(manifestName, await sha256File(join(artifactDir, manifestName)));
if (!sizes.get(artifactName)) throw new Error("归档文件为空");
// checksum.tarSha256 是解压后 tar 的摘要，不能与 .tar.zst 压缩文件直接比较。
function hasCommand(name: string) {
  try {
    return spawnSync(name, ["--version"], { stdio: "ignore" }).status === 0;
  } catch {
    return false;
  }
}
async function sha256Decoded(path: string) {
  return await new Promise<string>((resolvePromise, reject) => {
    const child = spawn("zstd", ["-dc", path], { stdio: ["ignore", "pipe", "ignore"] });
    const hash = createHash("sha256");
    child.stdout.on("data", chunk => hash.update(chunk));
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolvePromise(hash.digest("hex")) : reject(new Error(`zstd 解压失败，退出码 ${code}`)));
  });
}
if (hasCommand("zstd")) {
  const tarDigest = await sha256Decoded(join(artifactDir, artifactName));
  if (tarDigest !== checksum.tarSha256) throw new Error("归档解压后的摘要与 checksum.json 不一致");
  console.log("    归档解压摘要校验通过");
} else {
  console.warn("    未找到 zstd，跳过解压摘要校验（客户端安装时仍会校验）");
}
for (const item of packages) {
  if (sizes.get(item.name) !== item.size || digests.get(item.name) !== item.sha256)
    throw new Error(`安装包 ${item.name} 的大小或摘要与更新清单不一致`);
}

const runId = `${version}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const remoteRoot = dirname(args.remoteDir.replace(/\/+$/, ""));
const stagingDir = `${remoteRoot}/.staging/${runId}`;
const backupDir = `${remoteRoot}/.backup/${new Date().toISOString().replace(/[:.]/g, "-")}`;

console.log(`==> 待发布 ${payload.length} 个文件（${payload.map(name => `${name} ${(sizes.get(name)! / 1048576).toFixed(1)}MB`).join("，")}）`);
console.log(`    清单：${manifestName}`);

if (args.dryRun) {
  console.log("\n[dry-run] 未上传、未修改服务器。");
  process.exit(0);
}

function run(command: string, commandArgs: string[], options: { input?: string; cwd?: string; timeoutMs?: number } = {}) {
  const result = spawnSync(command, commandArgs, {
    input: options.input,
    cwd: options.cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: options.timeoutMs,
    killSignal: "SIGTERM",
  });
  if (result.error) {
    if (result.error.message.includes("ETIMEDOUT")) throw new Error(`${command} 超过 ${Math.round((options.timeoutMs ?? 0) / 60000)} 分钟未完成，已终止`);
    throw new Error(`${command} 执行失败：${result.error.message}`);
  }
  if (result.signal) throw new Error(`${command} 超过 ${Math.round((options.timeoutMs ?? 0) / 60000)} 分钟未完成，已终止（signal ${result.signal}）`);
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    throw new Error(`${command} 退出码 ${result.status}：${detail.slice(-1500)}`);
  }
  return `${result.stdout ?? ""}`;
}

// 跨境上传曾出现 scp 无响应、静默挂起到 Actions 90 分钟上限被取消的情况。
// 服务端保活负责尽快发现死连接，命令级超时 + 重试负责把偶发卡住变成可恢复的失败。
const uploadTimeoutMs = (() => {
  const raw = Number(process.env.AICCI_UPLOAD_TIMEOUT_MS ?? "");
  return Number.isFinite(raw) && raw > 0 ? raw : 40 * 60 * 1000;
})();
const uploadAttempts = 2;
const sshOptions = [
  "-i", sshKey,
  "-o", "BatchMode=yes",
  "-o", "StrictHostKeyChecking=accept-new",
  "-o", "ConnectTimeout=20",
  "-o", "ServerAliveInterval=15",
  "-o", "ServerAliveCountMax=8",
  "-o", "TCPKeepAlive=yes",
];
const ssh = (script: string, timeoutMs = 5 * 60 * 1000) => run("ssh", [...sshOptions, args.host, "bash -s"], { input: script, timeoutMs });
// 回滚曾因瞬时 SSH 超时失败，留下「新版清单已切换、回滚未生效」的半发布状态。
// 这里对回滚本身重试，避免网络抖动放大故障。
const rollbackManifest = async () => {
  const script = [
    "set -euo pipefail",
    `if [ -f ${sshQuote(`${backupDir}/${manifestName}`)} ]; then cp -p ${sshQuote(`${backupDir}/${manifestName}`)} ${sshQuote(`${args.remoteDir}/${manifestName}`)}; else rm -f ${sshQuote(`${args.remoteDir}/${manifestName}`)}; fi`,
    "echo '已回滚更新清单'",
  ].join("\n");
  for (let attempt = 1; ; attempt++) {
    try {
      ssh(script);
      return;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (attempt >= 3) throw new Error(`回滚更新清单连续 3 次失败：${detail}`);
      console.warn(`    回滚失败（第 ${attempt}/3 次），3 秒后重试：${detail}`);
      await Bun.sleep(3000);
    }
  }
};

console.log(`==> 1/5 上传到 ${args.host}:${stagingDir}`);
ssh(`set -euo pipefail\nmkdir -p '${stagingDir}'`);
for (let attempt = 1; ; attempt++) {
  const started = Date.now();
  try {
    run("scp", ["-q", ...sshOptions, ...payload, manifestName, `${args.host}:${stagingDir}/`], { cwd: artifactDir, timeoutMs: uploadTimeoutMs });
    console.log(`    上传完成（第 ${attempt} 次尝试，用时 ${Math.round((Date.now() - started) / 1000)} 秒）`);
    break;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (attempt >= uploadAttempts) throw new Error(`上传连续 ${uploadAttempts} 次失败：${detail}`);
    console.warn(`    上传失败（第 ${attempt}/${uploadAttempts} 次，用时 ${Math.round((Date.now() - started) / 1000)} 秒），重试：${detail}`);
  }
}

// 远程复核摘要，确认落盘后与本地一致（scp 不保证内容校验）。
const expected = payload.map(name => `${digests.get(name)}  ${name}`).join("\n");
const sshQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
const remoteVerify = [
  "set -euo pipefail",
  `cd ${sshQuote(stagingDir)}`,
  `cat <<'AICCI_DIGEST' | sha256sum -c -`,
  expected,
  "AICCI_DIGEST",
].join("\n");
ssh(remoteVerify, 10 * 60 * 1000);
console.log("    摘要校验通过");

console.log(`==> 2/5 备份旧清单到 ${backupDir}`);
ssh([
  "set -euo pipefail",
  `mkdir -p ${sshQuote(backupDir)}`,
  `if [ -f ${sshQuote(`${args.remoteDir}/${manifestName}`)} ]; then cp -p ${sshQuote(`${args.remoteDir}/${manifestName}`)} ${sshQuote(`${backupDir}/${manifestName}`)}; fi`,
].join("\n"));

console.log("==> 3/5 原子切换（先产物，最后清单）");
const payloadMoves = payload.map(name => `mv -f ${sshQuote(`${stagingDir}/${name}`)} ${sshQuote(`${args.remoteDir}/${name}`)}`).join("\n");
const remoteSwitch = [
  "set -euo pipefail",
  `mkdir -p ${sshQuote(args.remoteDir)}`,
  "restore() {",
  `  if [ -f ${sshQuote(`${backupDir}/${manifestName}`)} ]; then cp -p ${sshQuote(`${backupDir}/${manifestName}`)} ${sshQuote(`${args.remoteDir}/${manifestName}`)}; else rm -f ${sshQuote(`${args.remoteDir}/${manifestName}`)}; fi`,
  "  echo '已回滚更新清单' >&2",
  "}",
  "trap restore ERR",
  payloadMoves,
  `mv -f ${sshQuote(`${stagingDir}/${manifestName}`)} ${sshQuote(`${args.remoteDir}/${manifestName}`)}`,
  `chmod 644 ${[...payload, manifestName].map(name => sshQuote(`${args.remoteDir}/${name}`)).join(" ")}`,
  "trap - ERR",
  "echo '切换完成'",
].join("\n");
ssh(remoteSwitch);

console.log("==> 4/5 发布后自检（真实文件复核）");
const checkLines = [
  "set -euo pipefail",
  `cd ${sshQuote(args.remoteDir)}`,
  `[ -f ${sshQuote(manifestName)} ]`,
  `[ "$(sha256sum ${sshQuote(manifestName)} | cut -d' ' -f1)" = "${digests.get(manifestName)}" ]`,
  `[ -f ${sshQuote(artifactName)} ]`,
  `[ "$(stat -c %s ${sshQuote(artifactName)})" = "${sizes.get(artifactName)}" ]`,
  `[ "$(sha256sum ${sshQuote(artifactName)} | cut -d' ' -f1)" = "${digests.get(artifactName)}" ]`,
];
for (const item of packages) {
  checkLines.push(
    `[ -f ${sshQuote(item.name)} ]`,
    `[ "$(stat -c %s ${sshQuote(item.name)})" = "${item.size}" ]`,
    `[ "$(sha256sum ${sshQuote(item.name)} | cut -d' ' -f1)" = "${item.sha256}" ]`,
  );
}
checkLines.push("echo '自检通过'");
try {
  ssh(checkLines.join("\n"));
} catch (error) {
  console.error("！发布后自检失败，正在回滚更新清单");
  await rollbackManifest();
  throw error;
}
ssh(`rm -rf ${sshQuote(stagingDir)}`);

// TOS 双写：新客户端优先读 TOS，自建源保留给旧客户端与兜底。
let tosOk = false;
if (args.tos) {
  const ak = (process.env.TOS_ACCESS_KEY_ID ?? "").trim();
  const sk = (process.env.TOS_SECRET_ACCESS_KEY ?? "").trim();
  if (!ak || !sk) {
    console.warn("==> 5/5 跳过 TOS：未配置 TOS_ACCESS_KEY_ID / TOS_SECRET_ACCESS_KEY");
  } else {
    console.log("==> 5/5 同步到 TOS");
    const client = createTosClient({
      accessKeyId: ak,
      secretAccessKey: sk,
      bucket: (process.env.TOS_BUCKET ?? "6663").trim(),
      region: (process.env.TOS_REGION ?? "cn-shanghai").trim(),
      // 默认走传输加速域名：实测服务器直连默认域名吞吐不稳定（曾卡住 10 分钟以上），
      // 加速域名上传/下载可跑满带宽。
      endpoint: (process.env.TOS_ENDPOINT ?? "tos-accelerate.volces.com").trim(),
    });
    const tosPrefix = (process.env.TOS_PREFIX ?? "").trim().replace(/^\/+|\/+$/g, "");
    const tosKey = (name: string) => tosPrefix ? `${tosPrefix}/${name}` : name;
    try {
      for (const name of payload) {
        await client.putObject(tosKey(name), readFileSync(join(artifactDir, name)), {
          cacheControl: "public, max-age=31536000, immutable",
        });
        console.log(`    ✓ ${name}`);
      }
      // 清单最后写，避免 TOS 上也出现新清单配旧归档。
      await client.putObject(tosKey(manifestName), readFileSync(join(artifactDir, manifestName)), {
        contentType: "application/json",
        cacheControl: "no-cache, max-age=0",
      });
      console.log(`    ✓ ${manifestName}`);
      tosOk = true;
    } catch (error) {
      // TOS 与自建必须同版本：默认回滚自建清单，避免新客户端读到 TOS 旧清单而漏更新。
      console.error(`！TOS 同步失败：${error instanceof Error ? error.message : String(error)}`);
      if (!args.allowTosFailure) {
        console.error("   已回滚自建清单；可加 --allow-tos-failure 保留自建发布。");
        await rollbackManifest();
        throw error;
      }
      console.warn("   已保留自建发布（--allow-tos-failure）");
    }
  }
}

console.log(`\n发布完成：${version} ${manifest.platform}/${manifest.arch}`);
console.log(`  自建源：${args.remoteDir}/${manifestName}`);
console.log(`  TOS：${tosOk ? "已同步" : "未同步"}`);
console.log(`  旧清单备份：${backupDir}`);
