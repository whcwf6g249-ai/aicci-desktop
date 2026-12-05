<template>
  <nodeSkeleton v-bind="nodeProps" :titleDetail="data.resolution" :processing="relayProcessing ?? running"
    :bottomVisible="node.selected" :bottomWidth="460" :mediaAspect="aspect"
    :downloadUrl="outputUrl" :downloadName="outputFile?.url.split('/').at(-1)"
    :fullscreenVisible="!!displayUrl" @fullscreen="player?.enterFullscreen()">
    <div class="upscalePreview nopan">
      <videoPlayer v-if="displayUrl" :key="displayUrl" ref="player" :src="displayUrl"
        :label="showResult ? '超分结果' : '源视频'" @loadedmetadata="readAspect" />
      <div v-else class="emptyVideo">
        <icon-zoom-scan :size="36" stroke="1.4" aria-hidden="true" />
        <span>连接一个源视频</span>
        <el-button size="small" text @click.stop="chooseAsset">从素材库选择</el-button>
      </div>
      <div v-if="inputUrl && outputUrl" class="compare nodrag" role="group" aria-label="预览版本">
        <button type="button" :aria-pressed="!showResult" @click.stop="showResult = false">原片</button>
        <button type="button" :aria-pressed="showResult" @click.stop="showResult = true">超分</button>
      </div>
    </div>
    <template #bottom>
      <div class="upscaleSettings nodrag nopan" @pointerdown.stop>
        <div class="modelRow">
          <div><strong>视频超分</strong><small>{{ selectedModel?.modelId ?? aicciVideoUpscaleModel }}</small></div>
          <el-button text size="small" :icon="IconRefresh" :loading="loading" :disabled="generating" @click="reload(true)">刷新参数</el-button>
        </div>
        <p v-if="catalogError" class="hint" role="status">{{ catalogError }}</p>
        <p v-else-if="!selectedModel?.catalogDetails" class="hint" role="status">{{ loading ? "正在读取模型参数…" : "上游超分模型详情暂不可用" }}</p>
        <template v-else>
          <label v-if="selectedModel.upscaleOptions?.acceptsResolution" class="setting">
            <span>输出分辨率</span>
            <el-select v-if="resolutionChoices.length" v-model="data.resolution" :disabled="generating" aria-label="超分输出分辨率">
              <el-option v-for="item in resolutionChoices" :key="item" :label="item" :value="item" />
            </el-select>
            <el-input v-else v-model.trim="data.resolution" :disabled="generating" :maxlength="64" placeholder="按模型参数填写" aria-label="超分输出分辨率" />
          </label>
          <p v-else-if="resolutionChoices.length" class="hint">输出分辨率由模型指定（{{ resolutionChoices.join(' / ') }}）</p>
          <modelForm v-model="data.other" :rules="selectedModel.rules" :disabled="generating" />
          <p v-if="durationLimit" class="hint">{{ durationLimit }}</p>
        </template>
        <p v-if="upstreamTaskIds.length" class="hint relayReceipt">中转站任务 ID <code>{{ upstreamTaskIds.join('、') }}</code></p>
        <div class="submitRow">
          <mediaPrice v-if="input" :quote="quote" unavailableText="暂无报价" />
          <span v-else class="hint">{{ source ? "报价随有效参数显示" : "等待源视频" }}</span>
          <el-button v-if="generating" :icon="IconPlayerStop" :loading="cancelling" @click="stop">停止</el-button>
          <el-button v-else type="primary" :icon="IconZoomScan" :disabled="!pendingRecovery && (!input || costBlocked)" @click="submit">
            {{ pendingRecovery ? "复查任务" : "开始超分" }}
          </el-button>
        </div>
      </div>
    </template>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElInput, ElOption, ElSelect } from "element-plus";
import { IconPlayerStop, IconRefresh, IconZoomScan } from "@tabler/icons-vue";
import { aicciVideoUpscaleModel, getVideoResolutions } from "@toonflow/providers";
import { getNodeModelIdentity, getNodeModelKey, nodeSkeleton, nodeTools, useNode, useNodeInputs, useNodeMediaModelSelection, z,
  type NodeHandle, type NodeMediaModel, type NodeVideoRequest } from "@toonflow/nodes-scaffold/runtime";
import { useNodeGeneration } from "@toonflow/node-shared/useNodeGeneration";
import { useNodeReferences } from "@toonflow/node-shared/useNodeReferences";
import { getModelFormValues, useModelForm } from "@toonflow/node-shared/useModelForm";
import { useMediaPrice } from "@toonflow/node-shared/useMediaPrice";
import { showNodeError } from "@toonflow/node-shared/showNodeError";
import mediaPrice from "@toonflow/node-shared/mediaPrice";
import modelForm from "@toonflow/node-shared/modelForm";
import videoPlayer from "@toonflow/node-video/videoPlayer";

defineOptions({
  inheritAttrs: false,
  icon: IconZoomScan,
  handles: [
    { id: "in", type: "target", dataType: "VIDEO", label: "源视频" },
    { id: "video", type: "source", dataType: "VIDEO", label: "超分视频" },
  ] satisfies NodeHandle[],
});

const { id, node, nodeProps, outputs, files, ai, nodeEvent } = useNode({
  label: "超分节点", onModelsChanged: () => void reload(),
});
const data = computed(() => node.data as { model: string; resolution: string; other: Record<string, unknown> });
data.value.model = getNodeModelKey({ providerId: "aicci", modelId: aicciVideoUpscaleModel });
data.value.resolution ??= "";
data.value.other ??= {};
const models = shallowRef<NodeMediaModel[]>([]);
const modelKey = computed(() => data.value.model);
const { selectedModel, hydrateModel } = useNodeMediaModelSelection(models, modelKey);
useModelForm(data, selectedModel);
const loading = ref(false);
const catalogError = ref("");
const lifetime = new AbortController();
const { refList, selectAssetReference } = useNodeReferences();
const inputs = useNodeInputs();
nodeEvent.on("canConnect", (connection, context) => inputs.getConnectionValues("in", connection, context).length <= 1);
const source = computed(() => {
  const item = refList.value[0];
  return refList.value.length === 1 && item?.dataType === "VIDEO" ? item.value : undefined;
});

const resolutionChoices = computed(() => getVideoResolutions(selectedModel.value?.durationResolutionMap));
const durationLimit = computed(() => {
  const { minInputDuration: min, maxInputDuration: max } = selectedModel.value?.upscaleOptions ?? {};
  if (min && max) return `源视频时长须为 ${min}–${max} 秒`;
  if (max) return `源视频最长 ${max} 秒`;
  return min ? `源视频至少 ${min} 秒` : "";
});
watch(selectedModel, model => {
  if (!model?.catalogDetails) return;
  if (!model.upscaleOptions?.acceptsResolution) data.value.resolution = "";
  else if (resolutionChoices.value.length && !resolutionChoices.value.includes(data.value.resolution)) data.value.resolution = resolutionChoices.value[0]!;
}, { flush: "sync" });
const input = computed<Omit<NodeVideoRequest, "directory"> | undefined>(() => {
  const model = selectedModel.value;
  const file = source.value;
  if (!model?.catalogDetails || !file) return;
  if (model.upscaleOptions?.acceptsResolution && resolutionChoices.value.length && !resolutionChoices.value.includes(data.value.resolution)) return;
  return {
    ...getNodeModelIdentity(model),
    prompt: "视频超分",
    resolution: data.value.resolution || undefined,
    other: { ...data.value.other },
    videos: [{ path: file.url, mimeType: file.mimeType }],
    outputDirectory: `assets/${id}`,
  };
});
const quote = useMediaPrice(ai, "video", () => input.value, () => !!selectedModel.value?.supportsPrice);
let controller: AbortController | undefined;
let generation: Promise<void> | undefined;
const state = useNodeGeneration(outputs, () => controller?.abort(), { ai, models, quote });
const { generating, running, pendingRecovery, cancelling, costBlocked, upstreamTaskIds, relayProcessing } = state;
const outputFile = computed(() => outputs.value.video?.dataType === "VIDEO" ? outputs.value.video.value : undefined);
const inputUrl = files.useFileUrl(source, error => showNodeError(error, "源视频读取失败"));
const outputUrl = files.useFileUrl(outputFile, error => showNodeError(error, "超分结果读取失败"));
const showResult = ref(true);
const displayUrl = computed(() => showResult.value ? outputUrl.value || inputUrl.value : inputUrl.value || outputUrl.value);
const aspect = ref(0);
const player = ref<InstanceType<typeof videoPlayer>>();
watch(outputUrl, url => { if (url) showResult.value = true; });
watch(displayUrl, () => { aspect.value = 0; });

function readAspect(event: Event) {
  const target = event.target as HTMLVideoElement | null;
  if (target?.videoWidth && target.videoHeight) aspect.value = target.videoWidth / target.videoHeight;
}

async function reload(fresh = false) {
  if (loading.value || generating.value || lifetime.signal.aborted) return;
  loading.value = true;
  try {
    const values = await ai.getMediaModels(lifetime.signal, fresh);
    if (lifetime.signal.aborted) return;
    models.value = values.filter(item => item.providerId === "aicci" && item.modelId === aicciVideoUpscaleModel && item.type === "video");
    if (selectedModel.value) await hydrateModel(selectedModel.value);
    catalogError.value = models.value.length ? "" : "当前密钥的目录中没有视频超分模型";
  } catch (error) {
    if (!lifetime.signal.aborted) catalogError.value = error instanceof Error ? error.message : "无法读取模型目录";
  } finally { loading.value = false; }
}

function start() {
  if (generating.value) throw new Error("超分正在处理");
  if (pendingRecovery.value) {
    generation = state.resume().catch(error => showNodeError(error, "复查任务失败"));
    return { status: "generating" };
  }
  const request = input.value;
  if (!request) throw new Error("请连接源视频并确认上游超分参数");
  const active = controller = new AbortController();
  generation = state.run(async directory => {
    const [result] = await state.generate("video", { ...request, directory }, active.signal);
    active.signal.throwIfAborted();
    if (!result) throw new Error("供应商没有返回超分视频");
    outputs.value.video = { dataType: "VIDEO", value: { url: result.path, mimeType: result.mimeType } };
  }).catch(error => showNodeError(error, "超分失败")).finally(() => { if (controller === active) controller = undefined; });
  return { status: "generating" };
}

function submit() {
  try { start(); } catch (error) { showNodeError(error, "超分失败"); }
}
function stop() { void state.cancel().catch(error => showNodeError(error, "停止超分失败")); }
function chooseAsset() {
  if (!source.value && !generating.value) void selectAssetReference().catch(error => showNodeError(error, "素材读取失败"));
}
nodeEvent.on("delete", async () => {
  await state.cancel(false);
  await generation;
});
onMounted(() => void reload());
onScopeDispose(() => { lifetime.abort(); controller?.abort(); });

nodeTools.register({
  name: "getConfig",
  description: "读取超分模型、输出分辨率选项、上游特有参数和源视频状态",
  parameters: z.strictObject({}),
  async execute() {
    await reload();
    return { model: selectedModel.value, resolutions: resolutionChoices.value,
      resolution: data.value.resolution, other: { ...data.value.other }, hasSource: !!source.value };
  },
});
nodeTools.register({
  name: "setConfig",
  description: "按 getConfig 的模型声明更新超分输出分辨率或自定义参数",
  parameters: z.strictObject({ resolution: z.string().trim().min(1).max(64).optional(), other: z.record(z.string(), z.json()).optional() }),
  async execute(args) {
    if (generating.value) throw new Error("请等待本次超分完成");
    await reload();
    const model = selectedModel.value;
    if (!model?.catalogDetails) throw new Error("无法读取超分模型的参数");
    if (args.resolution !== undefined && (!model.upscaleOptions?.acceptsResolution
      || resolutionChoices.value.length && !resolutionChoices.value.includes(args.resolution))) throw new Error("模型不支持该输出分辨率");
    data.value.other = getModelFormValues(model, data.value.other, args.other);
    if (args.resolution !== undefined) data.value.resolution = args.resolution;
    return { resolution: data.value.resolution, other: { ...data.value.other } };
  },
});
nodeTools.register({
  name: "upscaleVideo",
  description: "用超分模型处理已连接的源视频，保留源片时长和比例",
  parameters: z.strictObject({}),
  execute(_args, { signal }) { signal?.throwIfAborted(); return start(); },
});
</script>

<style scoped lang="scss">
.relayReceipt { overflow-wrap: anywhere; user-select: text; }
.upscalePreview {
  display: grid; position: relative; min-height: 160px; min-width: 270px; height: 100%;
  overflow: hidden; background: var(--el-fill-color-darker);
  .emptyVideo {
    display: grid; min-height: 170px; justify-items: center; align-content: center;
    gap: 8px; color: var(--el-text-color-secondary); font-size: 13px;
  }
  .compare {
    display: flex; position: absolute; top: 9px; right: 9px; gap: 2px; padding: 3px;
    border-radius: 8px; background: var(--el-bg-color-overlay);
    button { border: 0; border-radius: 5px; padding: 3px 7px; background: transparent; color: var(--el-text-color-regular); cursor: pointer; }
    button[aria-pressed="true"] { color: var(--el-color-primary); background: var(--el-fill-color-light); }
  }
}
.upscaleSettings {
  display: grid; gap: 11px; padding: 14px; color: var(--el-text-color-primary);
  background: var(--el-bg-color-overlay); border: 1px solid var(--el-border-color); border-radius: 12px;
  .modelRow, .submitRow, .setting { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .modelRow small { display: block; color: var(--el-text-color-secondary); font-size: 11px; }
  .setting span { flex: none; }
  .setting :deep(.el-select), .setting :deep(.el-input) { width: 190px; }
  .hint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
  .submitRow { border-top: 1px solid var(--el-border-color-lighter); padding-top: 9px; }
}
</style>
