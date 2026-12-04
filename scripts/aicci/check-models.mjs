/**
 * 检查 AICCI 网关模型目录与本地供应商配置的差异。
 *
 * 只读取 GET /v1/models，不发起任何生成请求，不消耗额度。
 *
 * 用法：
 *   bun scripts/aicci/check-models.mjs                # 用 data/settings.json 里的统一密钥
 *   bun scripts/aicci/check-models.mjs --key sk-xxx   # 临时指定密钥
 *   bun scripts/aicci/check-models.mjs --base https://api.lolol1010.icu
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);

function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

function settingsKey() {
  const file = resolve(root, "data/settings.json");
  if (!existsSync(file)) return "";
  try {
    const settings = JSON.parse(readFileSync(file, "utf8"));
    const key = settings?.settings?.aicciApiKey;
    return typeof key === "string" ? key.trim() : "";
  } catch {
    return "";
  }
}

const base = arg("base", "https://api.lolol1010.icu").replace(/\/+$/, "");
const key = arg("key", "") || process.env.AICCI_API_KEY || settingsKey();

if (!key) {
  console.error("缺少 API 密钥：请在 data/settings.json 的 settings.aicciApiKey 填写，或用 --key 传入。");
  process.exit(2);
}

function readSource(relative) {
  const file = resolve(root, relative);
  if (!existsSync(file)) return "";
  return readFileSync(file, "utf8");
}

function parseTextModels(source) {
  return new Set([...source.matchAll(/"id":\s*"([^"]+)"/g)].map(match => match[1]));
}

function parseMediaModels(source) {
  const models = new Map();
  for (const match of source.matchAll(/"id":\s*"([^"]+)"[\s\S]{0,800}?"type":\s*"(image|video|audio)"/g)) {
    models.set(match[1], match[2]);
  }
  return models;
}

const KIND_GROUPS = {
  text: ["k-text"],
  image: ["k-image"],
  video: ["k-video", "k-upscale"],
  audio: ["k-voice", "k-music"],
};

const response = await fetch(`${base}/v1/models`, {
  headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
});
if (!response.ok) {
  console.error(`读取模型目录失败：HTTP ${response.status} ${await response.text().catch(() => "")}`);
  process.exit(1);
}

const payload = await response.json();
const rows = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];

// 网关可能按 kind 字段分组；没有 kind 时按 ID 前缀规则兜底归入 text。
const gateway = { text: new Set(), image: new Set(), video: new Set(), audio: new Set() };
for (const row of rows) {
  const id = typeof row?.id === "string" ? row.id : "";
  if (!id) continue;
  const kind = String(row?.kind ?? row?.type ?? "");
  const group = Object.entries(KIND_GROUPS).find(([, kinds]) => kinds.includes(kind))?.[0] ?? "text";
  gateway[group].add(id);
}

const textSource = readSource("apps/server/resources/builtinProviders/language/aicci.ts");
const mediaSource = readSource("apps/server/resources/builtinProviders/media/aicci.ts");
const local = {
  text: parseTextModels(textSource),
  ...Object.fromEntries(["image", "video", "audio"].map(kind => [
    kind,
    new Set([...parseMediaModels(mediaSource)].filter(([, type]) => type === kind).map(([id]) => id)),
  ])),
};

const labels = { text: "文本", image: "图像", video: "视频", audio: "音频" };
let missing = 0;
let stale = 0;

for (const kind of Object.keys(gateway)) {
  const remote = gateway[kind];
  const mine = local[kind];
  const absent = [...remote].filter(id => !mine.has(id));
  const extra = [...mine].filter(id => !remote.has(id));
  missing += absent.length;
  stale += extra.length;

  console.log(`\n== ${labels[kind]}：网关 ${remote.size} / 本地 ${mine.size}`);
  if (absent.length) console.log(`  本地缺少（需补充）：\n    ${absent.join("\n    ")}`);
  if (extra.length) console.log(`  本地多余（网关无此模型，建议删除）：\n    ${extra.join("\n    ")}`);
  if (!absent.length && !extra.length) console.log("  一致");
}

console.log(`\n结论：缺少 ${missing} 个，多余 ${stale} 个。`);
console.log("补充模型后需同步 data/providers/aicci.ts（媒体）与 data/settings.json 的 customProviders[].models（文本）。");
process.exit(missing || stale ? 1 : 0);
