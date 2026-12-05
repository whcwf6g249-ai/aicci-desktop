/**
 * 火山 TOS 最小上传客户端（V4 签名，service=tos，头前缀 x-tos-）。
 *
 * 只依赖 Node 原生 crypto / fetch，不引入官方 SDK；供 uploadTos 脚本与发布脚本共用。
 * 安全：密钥只从调用方传入，不打印、不落盘。
 */

import { createHash, createHmac } from "node:crypto";

export interface TosConfig {
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  region: string;
  /** 外网 Endpoint，例如 tos-cn-shanghai.volces.com */
  endpoint: string;
  /** 对象 ACL，默认 public-read（更新清单需匿名可读） */
  acl?: string;
}

export interface TosPutOptions {
  contentType?: string;
  cacheControl?: string;
  timeoutMs?: number;
}

export interface TosPutResult {
  key: string;
  size: number;
  status: number;
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function amzDate(date: Date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

function dateStamp(date: Date) {
  return amzDate(date).slice(0, 8);
}

export function createTosClient(config: TosConfig) {
  const acl = (config.acl ?? "public-read").trim();
  const host = `${config.bucket}.${config.endpoint}`;

  /** 火山 TOS V4 签名（PUT 单对象）。 */
  function signPut(objectKey: string, bodyHash: string, date: Date) {
    const short = amzDate(date);
    const day = dateStamp(date);
    const signedHeaders = "host;x-tos-acl;x-tos-content-sha256;x-tos-date";
    const canonicalHeaders =
      `host:${host}\n` +
      `x-tos-acl:${acl}\n` +
      `x-tos-content-sha256:${bodyHash}\n` +
      `x-tos-date:${short}\n`;
    const canonicalRequest = ["PUT", `/${objectKey}`, "", canonicalHeaders, signedHeaders, bodyHash].join("\n");
    const scope = `${day}/${config.region}/tos/request`;
    const stringToSign = ["TOS4-HMAC-SHA256", short, scope, sha256Hex(canonicalRequest)].join("\n");
    // 火山 TOS：初始 key 为纯 SK（不加 TOS4 前缀；TOS4 仅出现在算法标识中）。
    const signingKey = hmac(hmac(hmac(hmac(config.secretAccessKey, day), config.region), "tos"), "request");
    const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
    const authorization = `TOS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    return { short, authorization };
  }

  async function putObject(objectKey: string, body: Uint8Array, options: TosPutOptions = {}): Promise<TosPutResult> {
    const bodyHash = sha256Hex(Buffer.from(body));
    let lastError: unknown;
    // 大文件在慢速链路上偶发 ECONNRESET；重试三次，仍失败才向上抛。
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const { short, authorization } = signPut(objectKey, bodyHash, new Date());
        const headers: Record<string, string> = {
          Host: host,
          "x-tos-acl": acl,
          "x-tos-content-sha256": bodyHash,
          "x-tos-date": short,
          Authorization: authorization,
          "Content-Type": options.contentType ?? "application/octet-stream",
          "Content-Length": String(body.length),
        };
        if (options.cacheControl) headers["Cache-Control"] = options.cacheControl;
        const response = await fetch(`https://${host}/${objectKey}`, {
          method: "PUT",
          headers,
          body,
          signal: AbortSignal.timeout(options.timeoutMs ?? 30 * 60_000),
        });
        if (!response.ok) {
          const text = await response.text().catch(() => "");
          throw new Error(`TOS PUT ${objectKey} 失败：HTTP ${response.status} ${text.slice(0, 300)}`);
        }
        return { key: objectKey, size: body.length, status: response.status };
      } catch (error) {
        lastError = error;
        const cause = (error as { cause?: unknown }).cause;
        console.warn(`  ! 上传失败（第 ${attempt}/3 次）：${objectKey} ${error instanceof Error ? error.message : String(error)}${cause ? ` / ${String(cause)}` : ""}`);
        if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 2000 * attempt));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  return { host, acl, putObject };
}
