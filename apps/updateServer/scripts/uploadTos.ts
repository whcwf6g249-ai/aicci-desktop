/**
 * 把 public/ 下的安装包上传到火山 TOS（对象存储），配合 DOWNLOAD_MIRROR_BASE 使用。
 *
 * 签名采用火山 TOS 的 V4 规范（TOS4-HMAC-SHA256，service=tos，头前缀 x-tos-），
 * 仅用 Node 原生 crypto，不依赖任何第三方 SDK。
 *
 * 用法：
 *   # 预演（默认，绝不产生任何网络写操作 / 费用）
 *   node --experimental-strip-types scripts/uploadTos.ts
 *   # 真正上传（必须先设置好以下环境变量）
 *   TOS_ACCESS_KEY_ID=... TOS_SECRET_ACCESS_KEY=... node --experimental-strip-types scripts/uploadTos.ts --upload
 *
 * 环境变量：
 *   TOS_ACCESS_KEY_ID      必填（上传时）—— 子账号 AK，仅需对目标桶的写权限
 *   TOS_SECRET_ACCESS_KEY  必填（上传时）—— 子账号 SK
 *   TOS_BUCKET             桶名，默认 6663
 *   TOS_REGION             地域，默认 cn-shanghai
 *   TOS_ENDPOINT           外网 Endpoint，默认 tos-cn-shanghai.volces.com（上传走外网默认域名即可）
 *   TOS_PREFIX             对象前缀，默认空（平铺存放，与下载页文件名一一对应）
 *   PUBLIC_DIR             安装包目录，默认脚本上一级/public
 *   TOS_ACL                对象 ACL，默认 public-read（下载页匿名可读）。设 private 则保持私有。
 *
 * 安全：本脚本只上传 public/ 下匹配安装包命名规则的文件；密钥只从环境变量读取，
 * 不打印、不落盘、不写日志。默认 dry-run，只有显式 --upload 才发起 PUT。
 */

import { createHash, createHmac } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);
const DO_UPLOAD = args.includes("--upload");

const BUCKET = (process.env.TOS_BUCKET ?? "6663").trim();
const REGION = (process.env.TOS_REGION ?? "cn-shanghai").trim();
const ENDPOINT = (process.env.TOS_ENDPOINT ?? "tos-cn-shanghai.volces.com").trim();
const PREFIX = (process.env.TOS_PREFIX ?? "").trim().replace(/^\/+|\/+$/g, "");
const ACL = (process.env.TOS_ACL ?? "public-read").trim();
const SERVER_DIR = resolve(dirname(new URL(import.meta.url).pathname), "..");
const PUBLIC_DIR = resolve(process.env.PUBLIC_DIR ?? join(SERVER_DIR, "public"));
const AK = (process.env.TOS_ACCESS_KEY_ID ?? "").trim();
const SK = (process.env.TOS_SECRET_ACCESS_KEY ?? "").trim();

// 与下载页 parseAsset 一致的安装包命名规则：只上传这些，避免把清单/补丁/校验文件暴露出去。
const ASSET_PATTERNS = [
  /^aicci-[0-9][0-9A-Za-z.+-]*-linux-(?:x64|arm64)\.deb$/i,
  /^aicci-[0-9][0-9A-Za-z.+-]*-macos-(?:x64|arm64)\.pkg$/i,
  /^aicci-[0-9][0-9A-Za-z.+-]*(?:-win-(?:x64|arm64))?-Setup\.exe$/i,
  /^aicci-[0-9][0-9A-Za-z.+-]*-android-arm64\.apk$/i,
];
const isAsset = (name: string) => ASSET_PATTERNS.some(re => re.test(name));

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}
function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}
function amzDate(date: Date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, ""); // 20220101T000000Z
}
function dateStamp(date: Date) {
  return amzDate(date).slice(0, 8);
}

/** 火山 TOS V4 签名（PUT 单对象）。 */
function signPut(objectKey: string, bodyHash: string, acl: string, date: Date) {
  const host = `${BUCKET}.${ENDPOINT}`;
  const short = amzDate(date);
  const day = dateStamp(date);
  const signedHeaders = "host;x-tos-acl;x-tos-content-sha256;x-tos-date";
  const canonicalHeaders =
    `host:${host}\n` +
    `x-tos-acl:${acl}\n` +
    `x-tos-content-sha256:${bodyHash}\n` +
    `x-tos-date:${short}\n`;
  const canonicalRequest = [
    "PUT",
    `/${objectKey}`,
    "", // canonical query string（本脚本无 query）
    canonicalHeaders,
    signedHeaders,
    bodyHash,
  ].join("\n");
  const scope = `${day}/${REGION}/tos/request`;
  const stringToSign = [
    "TOS4-HMAC-SHA256",
    short,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  // 火山 TOS：初始 key 为纯 SK（不加 TOS4 前缀；TOS4 仅出现在算法标识中）。已用官方示例向量核对。
  const signingKey = hmac(hmac(hmac(hmac(SK, day), REGION), "tos"), "request");
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
  const authorization =
    `TOS4-HMAC-SHA256 Credential=${AK}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { host, short, authorization };
}

async function uploadOne(name: string) {
  const filePath = join(PUBLIC_DIR, name);
  const body = readFileSync(filePath);
  const objectKey = PREFIX ? `${PREFIX}/${name}` : name;
  const bodyHash = sha256Hex(body);
  const now = new Date();
  const { host, short, authorization } = signPut(objectKey, bodyHash, ACL, now);
  const url = `https://${host}/${objectKey}`;
  const response = await fetch(url, {
    method: "PUT",
    headers: {
      Host: host,
      "x-tos-acl": ACL,
      "x-tos-content-sha256": bodyHash,
      "x-tos-date": short,
      Authorization: authorization,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(body.length),
    },
    body,
    signal: AbortSignal.timeout(15 * 60_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`HTTP ${response.status} ${text.slice(0, 300)}`);
  }
  return { name, objectKey, size: body.length };
}

async function main() {
  let files: string[] = [];
  try {
    files = readdirSync(PUBLIC_DIR).filter(isAsset).sort();
  } catch {
    console.error(`无法读取目录：${PUBLIC_DIR}`);
    process.exit(1);
  }

  if (!files.length) {
    console.log("public/ 下没有匹配的安装包，无需上传。");
    return;
  }

  const target = `https://${BUCKET}.${ENDPOINT}/${PREFIX ? PREFIX + "/" : ""}`;
  console.log(`目标桶：${BUCKET}  地域：${REGION}  Endpoint：${ENDPOINT}`);
  console.log(`前缀：${PREFIX || "(空)"}  ACL：${ACL}  模式：${DO_UPLOAD ? "上传" : "预演(dry-run)"}`);
  console.log("待处理安装包：");
  for (const name of files) {
    const size = statSync(join(PUBLIC_DIR, name)).size;
    console.log(`  - ${name}  ${(size / 1024 / 1024).toFixed(1)} MB`);
  }
  console.log(`下载基址将是：${target}`);

  if (!DO_UPLOAD) {
    console.log("\n[预演结束] 未发起任何网络写操作。确认无误后，带 --upload 重新运行。");
    return;
  }

  if (!AK || !SK) {
    console.error("\n缺少 TOS_ACCESS_KEY_ID / TOS_SECRET_ACCESS_KEY，拒绝上传。");
    process.exit(1);
  }

  for (const name of files) {
    try {
      const result = await uploadOne(name);
      console.log(`  ✓ 已上传 ${result.name} -> ${result.objectKey} (${(result.size / 1024 / 1024).toFixed(1)} MB)`);
    } catch (err) {
      console.error(`  ✗ 上传失败 ${name}: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    }
  }
  console.log("\n上传结束。记得在服务端设置 DOWNLOAD_MIRROR_BASE 并重启 updateServer 才会切换到镜像线路。");
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
