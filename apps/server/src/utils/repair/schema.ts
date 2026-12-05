import { z } from "zod";

// ACT: 「接入修复小助手」的公共契约。
// 设计原则：所有修复动作都是结构化、可预览、可撤销的配置变更，不由模型直接写文件或发请求。
// 任何动作都不提交生成任务，因此不会产生媒体生成费用。

export const repairScopeSchema = z.enum(["text", "media"]);
export type RepairScope = z.infer<typeof repairScopeSchema>;

export const repairCategorySchema = z.enum(["chat", "image", "video", "audio"]);
export type RepairCategory = z.infer<typeof repairCategorySchema>;

export const repairErrorSchema = z.object({
  message: z.string().max(8000),
  status: z.number().int().min(100).max(599).optional(),
  code: z.string().max(200).optional(),
});
export type RepairError = z.infer<typeof repairErrorSchema>;

export const repairTargetSchema = z.object({
  scope: repairScopeSchema,
  providerId: z.string().max(200).optional(),
  modelId: z.string().max(300).optional(),
  category: repairCategorySchema.optional(),
  protocol: z.enum(["openai-completions", "openai-responses", "anthropic-messages"]).optional(),
  apiUrl: z.string().max(4096).optional(),
});
export type RepairTarget = z.infer<typeof repairTargetSchema>;

// ACT: 文本供应商可安全热改的字段。
const textModelSchema = z.object({
  id: z.string().min(1).max(256),
  label: z.string().min(1).max(256),
  contextWindow: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  maxOutputTokens: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
});

// ACT: 媒体模型带有 rules/imageSizes/durationResolutionMap 等扩展字段，
// 修复动作必须按 id 精准改单个字段，不能整体替换 models 数组，否则会丢能力配置。
const mediaTypeSchema = z.enum(["text", "image", "video", "audio"]);

export const repairActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text.setApiUrl"), providerId: z.string().min(1), value: z.string().max(4096) }),
  z.object({ kind: z.literal("text.setProtocol"), providerId: z.string().min(1), value: z.enum(["openai-completions", "openai-responses", "anthropic-messages"]) }),
  z.object({ kind: z.literal("text.setHeader"), providerId: z.string().min(1), name: z.string().min(1).max(256), value: z.string().max(8192) }),
  z.object({ kind: z.literal("text.removeHeader"), providerId: z.string().min(1), name: z.string().min(1).max(256) }),
  z.object({ kind: z.literal("text.renameModel"), providerId: z.string().min(1), from: z.string().min(1).max(256), to: z.string().min(1).max(256) }),
  z.object({ kind: z.literal("text.addModel"), providerId: z.string().min(1), model: textModelSchema }),
  z.object({ kind: z.literal("text.setLimits"), providerId: z.string().min(1), modelId: z.string().min(1).max(256), contextWindow: z.number().int().positive().optional(), maxOutputTokens: z.number().int().positive().optional() }),
  z.object({ kind: z.literal("media.renameModel"), fileName: z.string().min(1).max(256), revision: z.string().regex(/^[a-f0-9]{64}$/), from: z.string().min(1).max(200), to: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("media.setModelType"), fileName: z.string().min(1).max(256), revision: z.string().regex(/^[a-f0-9]{64}$/), modelId: z.string().min(1).max(200), value: mediaTypeSchema }),
  z.object({ kind: z.literal("media.setModelLabel"), fileName: z.string().min(1).max(256), revision: z.string().regex(/^[a-f0-9]{64}$/), modelId: z.string().min(1).max(200), value: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("media.addModel"), fileName: z.string().min(1).max(256), revision: z.string().regex(/^[a-f0-9]{64}$/), model: z.object({ id: z.string().min(1).max(200), label: z.string().min(1).max(200), type: mediaTypeSchema }) }),
  z.object({ kind: z.literal("media.replaceSource"), fileName: z.string().min(1).max(256), revision: z.string().regex(/^[a-f0-9]{64}$/), source: z.string().min(1).max(2 * 1024 * 1024) }),
]);
export type RepairAction = z.infer<typeof repairActionSchema>;

export const repairFindingSchema = z.object({
  id: z.string(),
  level: z.enum(["error", "warn", "info"]),
  title: z.string(),
  detail: z.string(),
  fixable: z.boolean(),
  action: repairActionSchema.optional(),
  // ACT: 无法自动执行时给用户的下一步指引，避免只报错不给出口。
  hint: z.string().optional(),
});
export type RepairFinding = z.infer<typeof repairFindingSchema>;

export const repairDocSchema = z.object({
  modelId: z.string(),
  providerId: z.string().optional(),
  category: repairCategorySchema.optional(),
  title: z.string(),
  text: z.string(),
  source: z.enum(["catalog", "builtin", "protocol"]),
  fetchedAt: z.number(),
  // ACT: 文档是否来自实时目录。false 表示上游详情拉取失败，回退到了内置说明。
  live: z.boolean(),
});
export type RepairDoc = z.infer<typeof repairDocSchema>;
