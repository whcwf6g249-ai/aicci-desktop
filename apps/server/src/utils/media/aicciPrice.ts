import { createHash } from "node:crypto";
import type { ProviderPrice, ProviderPriceRequest } from "@toonflow/providers";
import { aicciVideoUpscaleModel } from "@toonflow/providers";
import { t } from "@/lib/i18n";
import { getAicciBaseUrl, getAicciMediaKey } from "@/utils/credential";
import type { ModelContract } from "@/utils/repair/catalog";

type Pricing = Record<string, unknown>;
type PriceList = { currency: unknown; models: Map<string, Pricing | undefined> };
type PriceCache = {
  identity: string;
  expires: number;
  pending: boolean;
  value: Promise<PriceList | undefined>;
};

let cached: PriceCache | undefined;

function record(value: unknown): Pricing | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Pricing : undefined;
}

function amount(value: unknown) {
  if (typeof value === "string" && !/^\d+(?:\.\d+)?$/.test(value.trim())) return;
  const parsed = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= Number.MAX_SAFE_INTEGER) return parsed;
}

async function readPrices(baseUrl: string, apiKey: string) {
  const response = await fetch(baseUrl + "/v1/model-pricing?compact=0", {
    headers: { Accept: "application/json", Authorization: "Bearer " + apiKey },
    signal: AbortSignal.timeout(8000), redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    if ([404, 405, 501].includes(response.status)) return;
    throw new Error(t`AICCI 报价接口返回 HTTP ${response.status}`);
  }
  const body = record(await response.json());
  if (!Array.isArray(body?.models)) throw new Error("AICCI 报价接口缺少模型列表");
  const models = new Map<string, Pricing | undefined>();
  for (const item of body.models) {
    const model = record(item);
    if (typeof model?.id === "string") models.set(model.id, record(model.pricing));
  }
  return { currency: body.currency, models };
}

async function getPrices(signal?: AbortSignal, fresh = false) {
  signal?.throwIfAborted();
  const apiKey = getAicciMediaKey();
  if (!apiKey) return;
  const baseUrl = getAicciBaseUrl();
  const identity = createHash("sha256").update(baseUrl).update("\0").update(apiKey).digest("hex");
  if (!cached || cached.identity !== identity || !cached.pending && (fresh || cached.expires <= Date.now())) {
    const entry: PriceCache = { identity, expires: 0, pending: true, value: Promise.resolve(undefined) };
    // ACT: 请求仅获取同一密钥对应的价目表。素材、提示词和本地路径不离开客户端服务端。
    entry.value = readPrices(baseUrl, apiKey).then(prices => {
      entry.expires = Date.now() + 30_000;
      return prices;
    }).catch(error => {
      entry.expires = Date.now() + 5000;
      throw error;
    }).finally(() => { entry.pending = false; });
    cached = entry;
  }
  const prices = await cached.value;
  signal?.throwIfAborted();
  if (getAicciMediaKey() !== apiKey || getAicciBaseUrl() !== baseUrl) throw new Error("AICCI 报价配置已变更，请重新查询");
  return prices;
}

type Fact = string | number | boolean | null;
type Tier = { label: string; total: number };
type Value = Fact | Tier | undefined;
const precedence = new Map([["??", 1], ["||", 2], ["&&", 3], ["==", 4], ["!=", 4], ["<", 5], ["<=", 5], [">", 5], [">=", 5],
  ["+", 6], ["-", 6], ["*", 7], ["/", 7]]);

function operation(operator: string, left: Value, right: Value): Value {
  if (operator === "??") return left ?? right;
  if (operator === "&&" || operator === "||") {
    if (typeof left !== "boolean" || typeof right !== "boolean") return;
    return operator === "&&" ? left && right : left || right;
  }
  if (operator === "==" || operator === "!=") {
    if (left === undefined || right === undefined || typeof left === "object" || typeof right === "object") return;
    return operator === "==" ? left === right : left !== right;
  }
  if (typeof left !== "number" || typeof right !== "number") return;
  switch (operator) {
    case "<": return left < right;
    case "<=": return left <= right;
    case ">": return left > right;
    case ">=": return left >= right;
    case "+": return left + right;
    case "-": return left - right;
    case "*": return left * right;
    case "/": return right ? left / right : undefined;
  }
}

// ACT: 只解释上游公开计费语法，不执行上游代码。未知维度和语法返回无报价，避免误选默认档位。
function evaluatePrice(source: string, facts: Map<string, Fact>) {
  const input = source.trim();
  if (!input || input.length > 24_000) return;
  const tokens: string[] = [];
  const lexer = /\s*("(?:[^"\\\r\n]|\\.)*"|(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_][a-zA-Z0-9_]*|\?\?|==|!=|<=|>=|&&|\|\||[?():,+*/<>!-])/gy;
  while (lexer.lastIndex < input.length) {
    const token = lexer.exec(input);
    if (!token || tokens.length >= 8192) return;
    tokens.push(token[1]!);
  }
  let index = 0;
  function accept(token: string) {
    if (tokens[index] !== token) return false;
    index++;
    return true;
  }
  function expect(token: string) {
    if (!accept(token)) throw new Error();
  }
  function primary(depth: number): Value {
    if (depth > 128) throw new Error();
    const token = tokens[index++];
    if (token === "(") {
      const value = expression(0, depth + 1);
      expect(")");
      return value;
    }
    if (token === "-" || token === "+" || token === "!") {
      const value = primary(depth + 1);
      return token === "!" ? typeof value === "boolean" ? !value : undefined
        : typeof value === "number" ? token === "-" ? -value : value : undefined;
    }
    if (token?.startsWith('"')) return JSON.parse(token) as string;
    if (token && /^[.\d]/.test(token)) return Number(token);
    if (token === "true" || token === "false") return token === "true";
    if (token === "null") return null;
    if (token !== "tier" && token !== "u") throw new Error();
    expect("(");
    const label = primary(depth + 1);
    if (typeof label !== "string") throw new Error();
    if (token === "u") {
      expect(")");
      if (!facts.has(label)) throw new Error();
      return facts.get(label);
    }
    expect(",");
    const total = expression(0, depth + 1);
    expect(")");
    return typeof total === "number" ? { label, total } : undefined;
  }
  function expression(minimum: number, depth: number): Value {
    let left = primary(depth);
    for (let operator = tokens[index], priority = precedence.get(operator ?? ""); priority !== undefined && priority >= minimum;
      operator = tokens[index], priority = precedence.get(operator ?? "")) {
      index++;
      left = operation(operator!, left, expression(priority + 1, depth + 1));
    }
    if (minimum === 0 && accept("?")) {
      const yes = expression(0, depth + 1);
      expect(":");
      const no = expression(0, depth + 1);
      return typeof left === "boolean" ? left ? yes : no : undefined;
    }
    return left;
  }
  try {
    const result = expression(0, 0);
    if (index !== tokens.length) return;
    return typeof result === "number" ? { label: "", total: result } : result && typeof result === "object" ? result : undefined;
  } catch { /* 未知公式、缺少报价维度。 */ }
}

function musicAction(request: ProviderPriceRequest, contract?: ModelContract) {
  const model = request.model.toLowerCase();
  const action = request.other?.action;
  if (action === "EXTEND") return "extend";
  if (action === "LYRICS" || model === "suno_lyrics") return "lyrics";
  const metadata = record(contract?.request?.sample?.metadata);
  if (model !== "suno" && typeof metadata?.action === "string") return metadata.action;
  return model.startsWith("suno_") ? model.slice(5) : request.other?.custom === true ? "music_custom" : "music";
}

function usageFacts(request: ProviderPriceRequest, contract: ModelContract | undefined, pricing: Pricing) {
  const fields = contract?.request?.fields ?? [];
  const metadata = record(request.other?.metadata);
  function field(names: string[], selected?: unknown) {
    const match = names.map(name => fields.find(candidate => candidate?.name === name)).find(Boolean)
      ?? fields.find(candidate => candidate?.aliases?.some(alias => names.includes(alias)));
    return match
      ? match.const ?? selected ?? request.other?.[match.name] ?? metadata?.[match.name] ?? match.default ?? (match.enum?.length === 1 ? match.enum[0] : undefined)
      : selected;
  }
  const videos = request.type === "image" ? [] : request.videos ?? [];
  const durations = videos.map(video => amount(video.duration) || undefined);
  const referenceSeconds = durations.every(duration => duration !== undefined)
    ? durations.reduce<number>((sum, duration) => sum + duration!, 0)
    : videos.length === 1 ? amount(field(["reference_video_seconds", "ref_seconds"])) || undefined : undefined;
  const resolutionFields = request.type === "image" ? ["resolution", "image_size", "size"] : ["resolution", "output_resolution", "target_resolution", "size"];
  const selectedResolution = request.type === "image" ? request.size : request.type === "video" ? request.resolution : undefined;
  const count = amount(field(["n", "image_count", "count"]));
  const seconds = request.model === aicciVideoUpscaleModel ? durations[0]
    : amount(field(["duration", "seconds", "duration_seconds"], request.type === "video" ? request.duration : undefined)) || undefined;
  const values = {
    resolution: field(resolutionFields, selectedResolution),
    seconds,
    image_count: request.type === "image" && count === undefined ? 1 : count,
    quality: field(["tier", "quality"]),
    fps: field(["fps", "frame_rate"]),
    ref_seconds: referenceSeconds,
    action: request.model.toLowerCase().startsWith("suno") ? musicAction(request, contract) : undefined,
  };
  const schema = record(pricing.usage_schema);
  const facts = new Map<string, Fact>();
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean" || value === "") continue;
    const choices = record(schema?.[key])?.enum;
    if (!Array.isArray(choices) || !choices.length) {
      facts.set(key, value);
      continue;
    }
    const normalized = choices.find(choice => choice === value)
      ?? choices.find(choice => typeof choice === "string" && choice.toLowerCase() === String(value).toLowerCase());
    if (typeof normalized === "string" || typeof normalized === "number" || typeof normalized === "boolean") facts.set(key, normalized);
  }
  return facts;
}

function structuredTier(pricing: Pricing, facts: Map<string, Fact>) {
  if (!Array.isArray(pricing.tiers)) return;
  const matching = pricing.tiers.map(record).filter(tier => {
    if (!tier || !["upscale", "image_size", "resolution"].includes(String(tier.tier_type))) return false;
    const dimensions = tier.tier_type === "upscale" ? ["resolution", "quality", "fps"] : [String(tier.tier_type)];
    return dimensions.every(key => {
      const expected = facts.get(key === "image_size" ? "resolution" : key);
      return expected !== undefined && tier[key] !== undefined && String(expected).toLowerCase() === String(tier[key]).toLowerCase();
    });
  });
  const tier = matching.length === 1 ? matching[0] : undefined;
  const price = amount(tier?.final_price);
  if (price === undefined) return;
  const seconds = facts.get("seconds");
  const total = tier?.billing_unit === "request" ? price : tier?.billing_unit === "second" && typeof seconds === "number" ? price * seconds : undefined;
  if (total !== undefined) return { label: typeof tier?.label === "string" ? tier.label : "", total };
}

// undefined 表示该网关没有价目表接口，保留旧版供应商报价；null 表示本次暂无可验证的预估总价。
export async function getAicciPrice(request: ProviderPriceRequest, contract?: ModelContract, signal?: AbortSignal, fresh = false): Promise<ProviderPrice | null | undefined> {
  const list = await getPrices(signal, fresh);
  if (!list) return undefined;
  const pricing = list.models.get(request.model)
    ?? (/^suno_/i.test(request.model) ? list.models.get("suno") : undefined);
  if (!pricing) return null;
  const currency = pricing.currency ?? list.currency;
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  const facts = usageFacts(request, contract, pricing);
  let quote: Tier | undefined;
  if (pricing.mode === "tiered_expr") {
    if (typeof pricing.expression === "string" && pricing.expression.trim()) {
      const parsed = evaluatePrice(pricing.expression, facts);
      const ratio = amount(pricing.group_ratio);
      if (parsed && ratio !== undefined) quote = { ...parsed, total: parsed.total * ratio };
    } else quote = structuredTier(pricing, facts);
  } else if (pricing.mode === "per_call") {
    const total = amount(pricing.final_price);
    if (total !== undefined) quote = { label: "", total };
  }
  if (!quote || amount(quote.total) === undefined) return null;
  const totalAmount = Number(quote.total.toPrecision(12));
  const label = quote.label.trim().slice(0, 120);
  return {
    price: totalAmount + " " + currency,
    tips: label && label !== "per_call" ? t`计费档位：${label}。预估费用以实际结算为准` : "预估费用以实际结算为准",
    totalAmount,
  };
}
