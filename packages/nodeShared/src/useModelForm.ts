import { computed, watch, type Ref } from "vue";
import formCreate, { type Rule } from "@form-create/element-ui";
import { findNodeModel, type NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";

export function useModelForm(data: Ref<{ model: string; other: Record<string, unknown> }>, model: Ref<NodeMediaModel | undefined>) {
  let previousModel = data.value.model;

  watch([() => data.value.model, model], ([modelKey, selectedModel]) => {
    const sameModel = selectedModel && findNodeModel([selectedModel], previousModel);
    const values = modelKey === previousModel || sameModel ? data.value.other : {};
    previousModel = modelKey;
    if (!selectedModel || selectedModel.catalogManaged && !selectedModel.catalogDetails && !selectedModel.rules) {
      if (values !== data.value.other) data.value.other = values;
      return;
    }
    data.value.other = getModelFormValues(selectedModel, values);
  }, { immediate: true, flush: "sync" });
}

export function getModelFormValues(model: NodeMediaModel, values: Record<string, unknown>, updates: Record<string, unknown> = {}) {
  const fields = new Map<string, unknown>();
  collectFields(formCreate.copyRules(model.rules ?? []), fields);
  for (const field of Object.keys(updates)) {
    if (!fields.has(field)) throw new Error(`当前模型不支持自定义配置 ${field}，请查看 getConfig 返回的模型 rules`);
  }
  const nextValues = { ...values, ...updates };
  return Object.fromEntries([...fields].map(([field, value]) => {
    const choice = Object.hasOwn(nextValues, field) ? nextValues[field] : value;
    const options = model.catalogManaged ? model.rules?.find(rule => rule.field === field)?.options : undefined;
    if (Array.isArray(options) && !options.some(option => option && typeof option === "object" && "value" in option && option.value === choice)) {
      if (Object.hasOwn(updates, field)) throw new Error(`当前模型不支持 ${field} 的值 ${String(choice)}`);
      return [field, value];
    }
    return [field, choice];
  }));
}

export function getImageModelOptions(model: NodeMediaModel | undefined) {
  return {
    sizes: model?.imageSizes?.length ? model.imageSizes : model?.catalogManaged ? [] : ["2K"],
    ratios: model?.imageRatios?.length ? model.imageRatios : model?.catalogManaged ? [] : ["16:9"],
  };
}

export function useImageModelForm(data: Ref<{ model: string; other: Record<string, unknown>; size: string; ratio: string }>, model: Ref<NodeMediaModel | undefined>) {
  useModelForm(data, model);
  const sizeOptions = computed(() => getImageModelOptions(model.value).sizes);
  const ratioOptions = computed(() => getImageModelOptions(model.value).ratios);
  watch(model, choice => {
    if (!choice) return;
    if (!sizeOptions.value.includes(data.value.size) && (sizeOptions.value.length || choice.catalogDetails)) {
      data.value.size = sizeOptions.value[0] ?? "";
    }
    if (!ratioOptions.value.includes(data.value.ratio) && (ratioOptions.value.length || choice.catalogDetails)) {
      data.value.ratio = ratioOptions.value.includes("16:9") ? "16:9" : ratioOptions.value[0] ?? "";
    }
  }, { immediate: true, flush: "sync" });
  return { sizeOptions, ratioOptions };
}

function collectFields(rules: unknown, fields: Map<string, unknown>) {
  if (!Array.isArray(rules)) return;
  for (const rule of rules) {
    if (!rule || typeof rule !== "object") continue;
    const item = rule as Rule;
    if (typeof item.field === "string") fields.set(item.field, item.value);
    collectFields(item.children, fields);
    if (Array.isArray(item.control)) {
      for (const control of item.control) collectFields(control?.rule, fields);
    }
  }
}
