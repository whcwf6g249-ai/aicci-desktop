export type { RepairAction, RepairCategory, RepairDoc, RepairError, RepairFinding, RepairScope, RepairTarget } from "@/utils/repair/schema";
export { repairActionSchema, repairErrorSchema, repairTargetSchema } from "@/utils/repair/schema";
export { clearModelContractCache, getModelContract, resolveProviderAuth } from "@/utils/repair/catalog";
export type { ModelContract, RepairAuth } from "@/utils/repair/catalog";
export { renderContractDoc, renderProtocolDoc, resolveRepairDoc } from "@/utils/repair/doc";
export { classifyError, diagnose, nearestModelId, repairCategories } from "@/utils/repair/checks";
export { applyActions, preflight } from "@/utils/repair/apply";
export { assistRepair } from "@/utils/repair/assist";
