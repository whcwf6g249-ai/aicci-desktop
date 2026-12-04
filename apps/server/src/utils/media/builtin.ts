import { z } from "zod";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getChannel } from "@/utils/channel";
import type { Vendor, VendorKind } from "@/utils/channel/types";
import { validateMediaProviderSource, validateTextProviderSource } from "@/utils/media/provider";

export const listSchema = z.strictObject({ kind: z.enum(["language", "media"]) });
export const sourceSchema = listSchema.extend({ id: z.string().max(96).regex(/^[a-z][a-zA-Z0-9]*$/) });

// ACT: 发行包内置一份公开供应商源码，渠道不可用时回退到本地，保证内置供应商列表与安装流程可用。
const bundledRoot = process.env.TOONFLOW_BUILTIN_PROVIDERS_DIR
  ?? resolve(import.meta.dirname, "../../../resources/builtinProviders");

function parseSource(id: string, kind: VendorKind, source: string) {
  // ACT: 在线源码只做 AST 校验，用户安装后才沿已有供应商运行入口加载。
  const parsed = kind === "language" ? validateTextProviderSource(source) : validateMediaProviderSource(source);
  if (parsed.id !== id || id.toLowerCase() === "toonflow") {
    throw Object.assign(new Error("供应商源码 ID 与所选供应商不一致或使用了账号保留 ID"), { status: 502 });
  }
  if ("configuration" in parsed) {
    const { configuration, ...metadata } = parsed;
    return { source, provider: { ...metadata, ...configuration } };
  }
  return { source, provider: parsed };
}

async function readBundledManifest(): Promise<Record<VendorKind, Vendor[]>> {
  const source = await readFile(resolve(bundledRoot, "manifest.json"), "utf8");
  const manifest = JSON.parse(source) as Partial<Record<VendorKind, Vendor[]>>;
  return { language: Array.isArray(manifest.language) ? manifest.language : [], media: Array.isArray(manifest.media) ? manifest.media : [] };
}

async function readBundledSource(id: string, kind: VendorKind) {
  const source = await readFile(resolve(bundledRoot, kind, `${id}.ts`), "utf8");
  return parseSource(id, kind, source);
}

export async function list(kind: VendorKind, signal?: AbortSignal): Promise<Vendor[]> {
  try {
    const vendors = await getChannel().getVendors(kind, { signal });
    if (vendors.length) return vendors;
  } catch (error) {
    if (signal?.aborted) throw error;
  }
  const manifest = await readBundledManifest().catch(() => undefined);
  return manifest?.[kind] ?? [];
}

export async function getSource(id: string, kind: VendorKind, signal?: AbortSignal) {
  try {
    const { source } = await getChannel().getVendorSource(id, kind, { signal });
    return parseSource(id, kind, source);
  } catch (error) {
    if (signal?.aborted) throw error;
    return readBundledSource(id, kind).catch(() => { throw error; });
  }
}
