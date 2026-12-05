import { lstat, mkdir, readFile, writeFile } from "@toonflow/file";
import { resolve } from "node:path";
import conf from "@/utils/conf";
import { validateTextProviderSource } from "@/utils/media/provider";

// ACT: 首次启动把发行包内置的供应商铺到数据目录；已存在的文件保持用户修改，不覆盖。
export default async function initializeProviders(dataDirectory: string, bundledRoot: string) {
  const providerDirectory = resolve(dataDirectory, "providers");
  await mkdir(providerDirectory, { recursive: true });
  const marker = resolve(providerDirectory, ".bundled");
  const seeded = await lstat(marker).then(() => true).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return false;
    throw error;
  });
  if (!seeded) {
    // ACT: 只铺 manifest 登记的供应商，避免资源目录里的历史文件混入发行版。
    const manifest = await readFile(resolve(bundledRoot, "manifest.json"), "utf8")
      .then(source => JSON.parse(source) as { media?: { id?: unknown }[] })
      .catch(() => ({ media: [] }));
    const ids = (manifest.media ?? [])
      .map(item => item?.id)
      .filter((id): id is string => typeof id === "string" && /^[a-z][a-zA-Z0-9]*$/.test(id));
    for (const id of ids) {
      const name = `${id}.ts`;
      const source = await readFile(resolve(bundledRoot, "media", name)).catch(() => undefined);
      if (!source) continue;
      try {
        await writeFile(resolve(providerDirectory, name), source, { flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    // ACT: 只铺一次；用户删除内置供应商后不再自动恢复。
    await writeFile(marker, "", { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  }

  // 文本供应商保存在设置中；只补缺失的条目，不覆盖用户已有配置。
  const bundled = await readFile(resolve(bundledRoot, "language", "aicci.ts"), "utf8").catch(() => undefined);
  if (!bundled) return;
  const parsed = validateTextProviderSource(bundled);
  const settings = { ...conf.get("settings", {}) } as Record<string, unknown>;
  const current = Array.isArray(settings.customProviders) ? settings.customProviders as Record<string, unknown>[] : [];
  const existing = current.find(provider => typeof provider?.id === "string" && provider.id.toLowerCase() === "aicci");
  if (existing) {
    // ACT: 早期版本可能留下 models 为空或地址缺失的 AICCI 条目，导致用户填了密钥却拉不到任何模型。
    // 仅在字段缺失时用发行包内置配置补齐，用户已填的密钥与自定义模型一律保留。
    const models = Array.isArray(existing.models) ? existing.models : [];
    const needsModels = models.length === 0;
    const needsUrl = typeof existing.apiUrl !== "string" || !existing.apiUrl.trim();
    const needsProtocol = typeof existing.protocol !== "string" || !existing.protocol.trim();
    if (!needsModels && !needsUrl && !needsProtocol) return;
    settings.customProviders = current.map(provider => provider === existing ? {
      ...existing,
      apiKey: typeof existing.apiKey === "string" ? existing.apiKey : "",
      ...(needsModels ? { models: parsed.configuration.models } : {}),
      ...(needsUrl ? { apiUrl: parsed.configuration.apiUrl } : {}),
      ...(needsProtocol ? { protocol: parsed.configuration.protocol } : {}),
      ...(existing.headers === undefined && parsed.configuration.headers ? { headers: parsed.configuration.headers } : {}),
    } : provider);
    conf.set("settings", settings);
    return;
  }
  settings.customProviders = [...current, {
    id: parsed.id,
    label: parsed.label,
    icon: parsed.icon,
    version: parsed.version,
    apiUrl: parsed.configuration.apiUrl,
    apiKey: "",
    headers: parsed.configuration.headers,
    protocol: parsed.configuration.protocol,
    models: parsed.configuration.models,
  }];
  conf.set("settings", settings);
}
