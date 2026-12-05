/**
 * 把 public/ 下的产物上传到火山 TOS（对象存储），配合 DOWNLOAD_MIRROR_BASE / 更新源使用。
 *
 * 用法：
 *   # 预演（默认，绝不产生任何网络写操作 / 费用）
 *   node --experimental-strip-types scripts/uploadTos.ts
 *   # 只上传安装包
 *   TOS_ACCESS_KEY_ID=... TOS_SECRET_ACCESS_KEY=... node --experimental-strip-types scripts/uploadTos.ts --upload
 *   # 上传安装包 + 更新清单 + 归档 + 校验 + 补丁（客户端走 TOS 更新时需要）
 *   ... node --experimental-strip-types scripts/uploadTos.ts --upload --all
 *   # 只同步某个清单引用的文件（清单最后上传，适合发布后补同步）
 *   ... node --experimental-strip-types scripts/uploadTos.ts --upload --all --only stable-win-x64-update.json
 *
 * 环境变量：
 *   TOS_ACCESS_KEY_ID      必填（上传时）—— 子账号 AK，仅需对目标桶的写权限
 *   TOS_SECRET_ACCESS_KEY  必填（上传时）—— 子账号 SK
 *   TOS_BUCKET             桶名，默认 6663
 *   TOS_REGION             地域，默认 cn-shanghai
 *   TOS_ENDPOINT           外网 Endpoint，默认 tos-cn-shanghai.volces.com
 *   TOS_PREFIX             对象前缀，默认空（平铺存放，与下载页文件名一一对应）
 *   PUBLIC_DIR             产物目录，默认脚本上一级/public
 *   TOS_ACL                对象 ACL，默认 public-read（更新清单需匿名可读）
 *
 * 安全：本脚本只上传 public/ 下匹配命名规则的文件；密钥只从环境变量读取，
 * 不打印、不落盘、不写日志。默认 dry-run，只有显式 --upload 才发起 PUT。
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createTosClient } from "../src/tosClient";

const args = process.argv.slice(2);
const DO_UPLOAD = args.includes("--upload");
const ALL = args.includes("--all");
const ONLY_INDEX = args.indexOf("--only");
const ONLY = ONLY_INDEX >= 0 ? (args[ONLY_INDEX + 1] ?? "").trim() : "";

const BUCKET = (process.env.TOS_BUCKET ?? "6663").trim();
const REGION = (process.env.TOS_REGION ?? "cn-shanghai").trim();
const ENDPOINT = (process.env.TOS_ENDPOINT ?? "tos-cn-shanghai.volces.com").trim();
const PREFIX = (process.env.TOS_PREFIX ?? "").trim().replace(/^\/+|\/+$/g, "");
const ACL = (process.env.TOS_ACL ?? "public-read").trim();
const SERVER_DIR = resolve(dirname(new URL(import.meta.url).pathname), "..");
const PUBLIC_DIR = resolve(process.env.PUBLIC_DIR ?? join(SERVER_DIR, "public"));
const AK = (process.env.TOS_ACCESS_KEY_ID ?? "").trim();
const SK = (process.env.TOS_SECRET_ACCESS_KEY ?? "").trim();

// 与下载页 parseAsset 一致的安装包命名规则。
const ASSET_PATTERNS = [
  /^aicci-[0-9][0-9A-Za-z.+-]*-linux-(?:x64|arm64)\.deb$/i,
  /^aicci-[0-9][0-9A-Za-z.+-]*-macos-(?:x64|arm64)\.pkg$/i,
  /^aicci-[0-9][0-9A-Za-z.+-]*(?:-win-(?:x64|arm64))?-Setup\.exe$/i,
  /^aicci-[0-9][0-9A-Za-z.+-]*-android-arm64\.apk$/i,
];
// 客户端应用内更新需要：清单、归档、校验、增量补丁。
const UPDATE_PATTERNS = [
  /^[a-zA-Z0-9][a-zA-Z0-9._-]*-update\.json$/,
  /^[a-zA-Z0-9][a-zA-Z0-9._-]*checksum\.json$/,
  /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.tar\.zst$/,
  /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.patch$/,
];
const isAsset = (name: string) => ASSET_PATTERNS.some(re => re.test(name));
const isUpdateFile = (name: string) => UPDATE_PATTERNS.some(re => re.test(name));
const isManifest = (name: string) => name.endsWith("-update.json");
const isUploadable = (name: string) => isAsset(name) || (ALL && isUpdateFile(name));

async function main() {
  let files: string[] = [];
  try {
    const entries = readdirSync(PUBLIC_DIR);
    if (ONLY) {
      // 只同步某个清单引用的文件：避免把历史版本安装包整批推到 TOS。
      if (!entries.includes(ONLY) || !isManifest(ONLY)) throw new Error(`清单不存在：${ONLY}`);
      const manifest = JSON.parse(readFileSync(join(PUBLIC_DIR, ONLY), "utf8")) as {
        artifact?: { file?: unknown }; pkg?: { file?: unknown }; deb?: { file?: unknown };
      };
      const prefix = ONLY.slice(0, -"update.json".length);
      const referenced = [manifest.artifact?.file, manifest.pkg?.file, manifest.deb?.file]
        .filter((name): name is string => typeof name === "string" && entries.includes(name));
      const checksum = `${prefix}checksum.json`;
      const patches = entries.filter(name => name.startsWith(prefix) && name.endsWith(".patch"));
      files = [...referenced, ...(entries.includes(checksum) ? [checksum] : []), ...patches, ONLY];
    } else {
      files = entries.filter(isUploadable);
    }
    // 清单最后传：避免 TOS 上先出现新清单、归档还没到。
    files = [...new Set(files)].sort((left, right) => Number(isManifest(left)) - Number(isManifest(right)) || left.localeCompare(right));
  } catch (error) {
    console.error(`无法读取目录 ${PUBLIC_DIR}：${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }

  if (!files.length) {
    console.log("public/ 下没有匹配的产物，无需上传。");
    return;
  }

  const target = `https://${BUCKET}.${ENDPOINT}/${PREFIX ? PREFIX + "/" : ""}`;
  console.log(`目标桶：${BUCKET}  地域：${REGION}  Endpoint：${ENDPOINT}`);
  console.log(`前缀：${PREFIX || "(空)"}  ACL：${ACL}  模式：${DO_UPLOAD ? (ALL ? "上传（含更新清单）" : "上传（仅安装包）") : "预演(dry-run)"}`);
  console.log("待处理文件：");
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

  const client = createTosClient({ accessKeyId: AK, secretAccessKey: SK, bucket: BUCKET, region: REGION, endpoint: ENDPOINT, acl: ACL });
  let payloadFailed = false;
  for (const name of files) {
    // 清单是客户端的开关：前序文件失败时绝不能上传新清单，否则会出现「新清单 + 缺归档」。
    if (isManifest(name) && payloadFailed) {
      console.error(`  ✗ 跳过 ${name}：前序文件未全部上传成功`);
      process.exitCode = 1;
      continue;
    }
    const objectKey = PREFIX ? `${PREFIX}/${name}` : name;
    try {
      const result = await client.putObject(objectKey, readFileSync(join(PUBLIC_DIR, name)), {
        // 清单必须短缓存，否则客户端长时间读到旧版本。
        cacheControl: isManifest(name) ? "no-cache, max-age=0" : "public, max-age=31536000, immutable",
        contentType: name.endsWith(".json") ? "application/json" : "application/octet-stream",
      });
      console.log(`  ✓ 已上传 ${name} -> ${objectKey} (${(result.size / 1024 / 1024).toFixed(1)} MB)`);
    } catch (err) {
      console.error(`  ✗ 上传失败 ${name}: ${err instanceof Error ? err.message : String(err)}`);
      payloadFailed = true;
      process.exitCode = 1;
    }
  }
  console.log("\n上传结束。");
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
