/**
 * 把发行包内置的 AICCI 供应商同步到运行时数据目录。
 *
 * 修改 resources/builtinProviders 下的 aicci.ts 后执行，避免「资源已更新、界面还是旧模型」。
 *
 * 用法：
 *   bun scripts/aicci/sync-provider.mjs
 *   bun scripts/aicci/sync-provider.mjs --dry-run
 *
 * 同步完成后重启后端（或等待 bun --watch 重载）再刷新界面。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dryRun = process.argv.includes("--dry-run");

const mediaSource = resolve(root, "apps/server/resources/builtinProviders/media/aicci.ts");
const languageSource = resolve(root, "apps/server/resources/builtinProviders/language/aicci.ts");
const mediaTarget = resolve(root, "data/providers/aicci.ts");
const settingsFile = resolve(root, "data/settings.json");

if (!existsSync(mediaSource) || !existsSync(languageSource)) {
  console.error("缺少内置供应源码：请检查 apps/server/resources/builtinProviders。");
  process.exit(2);
}

function report(action, path) {
  console.log(`${dryRun ? "[预演] " : ""}${action} ${path.replace(`${root}/`, "")}`);
}

// 1. 媒体适配器：整体覆盖，保留用户目录中的其他供应商不动。
if (!dryRun) {
  mkdirSync(dirname(mediaTarget), { recursive: true });
  copyFileSync(mediaSource, mediaTarget);
}
report("覆盖", mediaTarget);

// 2. 文本供应商：只替换 customProviders 里的 aicci.models，保留 apiKey 与其他字段。
const language = (await import(`${languageSource}?t=${Date.now()}`)).default;
const models = language.models.map(model => ({ id: model.id, label: model.label, ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}), ...(model.maxOutputTokens ? { maxOutputTokens: model.maxOutputTokens } : {}) }));

if (!existsSync(settingsFile)) {
  console.error("缺少 data/settings.json：请先启动一次应用生成配置。");
  process.exit(2);
}

const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
const providers = Array.isArray(settings?.settings?.customProviders) ? settings.settings.customProviders : [];
const index = providers.findIndex(provider => String(provider?.id).toLowerCase() === "aicci");

if (index < 0) {
  console.error("settings.customProviders 中没有 aicci 条目：请先在界面里添加 AICCI 供应商。");
  process.exit(2);
}

const previous = providers[index].models?.length ?? 0;
providers[index] = { ...providers[index], models };
settings.settings.customProviders = providers;

if (!dryRun) writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
console.log(`${dryRun ? "[预演] " : ""}文本模型 ${previous} → ${models.length}（apiKey 保持不变）`);
console.log("已完成。重启后端后生效。");
