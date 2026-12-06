<template>
  <nodeSkeleton v-bind="nodeProps" :titleDetail="previewResolution" :processing="relayProcessing ?? running"
    v-model:bottomVisible="node.selected" :bottomWidth="460" :mediaAspect="displayUrl ? aspect : 0"
    :topVisible="node.selected && !!outputUrl" topWidth="max-content"
    :downloadUrl="outputUrl" :downloadName="outputFile?.url.split(/[\\/]/).at(-1)"
    :fullscreenVisible="!!displayUrl" @fullscreen="player?.enterFullscreen()">
    <mediaNodePreview v-model:resolution="previewResolution" :src="displayUrl" class="upscalePreview nopan">
      <videoPlayer v-if="displayUrl" :key="displayUrl" ref="player" :src="displayUrl"
        :label="showOutput ? '超分结果' : '原片'" @loadedmetadata="readAspect" />
      <div v-else class="emptyVideo">
        <span class="emptyIcon"><icon-zoom-scan :size="28" stroke="1.5" aria-hidden="true" /></span>
        <strong>{{ source ? (sourceLoadFailed ? "源视频读取失败" : "正在读取源视频") : "连接一段源视频" }}</strong>
        <el-button v-if="!source" class="assetButton nodrag" size="small" text :icon="IconFolderOpen" :loading="choosingAsset"
          @click.stop="chooseAsset">从素材库选择</el-button>
      </div>
      <div v-if="displayUrl" class="previewSwitch nodrag" role="group" aria-label="视频预览">
        <template v-if="inputUrl && outputUrl">
          <button type="button" :aria-pressed="!showOutput" @click.stop="showResult = false">原片</button>
          <button type="button" :aria-pressed="showOutput" @click.stop="showResult = true">超分结果</button>
        </template>
        <span v-else>{{ showOutput ? "超分结果" : "原片" }}</span>
      </div>
    </mediaNodePreview>
    <template #bottom>
      <el-card class="upscaleSettings" shadow="never" :bodyStyle="{ padding: '14px 16px 12px' }">
        <header class="modelRow">
          <span class="modelIcon"><icon-zoom-scan :size="19" stroke="1.7" aria-hidden="true" /></span>
          <div class="modelIdentity">
            <strong>视频超分</strong>
            <span>{{ selectedModel?.modelId ?? aicciVideoUpscaleModel }}</span>
          </div>
          <el-button text size="small" :icon="IconRefresh" :loading="loading" :disabled="generating" title="刷新模型参数" @click="reload(true)">刷新</el-button>
        </header>
        <div class="sourceRow">
          <span class="sourceIcon"><icon-movie :size="16" stroke="1.7" aria-hidden="true" /></span>
          <div class="sourceInfo">
            <span class="fieldLabel">源视频</span>
            <strong :title="sourceName">{{ sourceName || "未连接" }}</strong>
          </div>
          <span v-if="sourceMeta" class="sourceMeta">{{ sourceMeta }}</span>
          <el-button v-if="sourceReference" text size="small" :icon="IconUnlink" :disabled="generating"
            title="断开源视频" aria-label="断开源视频" @click="removeReference(sourceReference)" />
        </div>
        <p v-if="catalogError" class="feedback error" role="status">{{ catalogError }}</p>
        <p v-else-if="!selectedModel?.catalogDetails" class="feedback" role="status">{{ loading ? "正在读取模型参数…" : "上游暂未提供模型参数" }}</p>
        <div v-else class="outputSettings">
          <div class="outputResolution">
            <span class="fieldLabel">输出分辨率</span>
            <template v-if="selectedModel.upscaleOptions?.acceptsResolution">
              <el-select v-if="resolutionChoices.length" v-model="data.resolution" :disabled="generating" size="small" aria-label="超分输出分辨率">
                <el-option v-for="item in resolutionChoices" :key="item" :label="item" :value="item" />
              </el-select>
              <el-input v-else v-model.trim="data.resolution" size="small" :disabled="generating" :maxlength="64" placeholder="按模型要求填写" aria-label="超分输出分辨率" />
            </template>
            <strong v-else>{{ selectedModel.upscaleOptions?.fixedResolution || "模型决定" }}</strong>
          </div>
          <modelForm class="modelParameters" v-model="data.other" :rules="parameterRules" :disabled="generating" />
        </div>
        <p v-if="sourceError || generationError" class="feedback error" role="status">{{ sourceError || generationError }}</p>
        <p v-if="upstreamTaskIds.length" class="feedback relayReceipt">中转站任务 ID <code>{{ upstreamTaskIds.join("、") }}</code></p>
        <footer class="submitRow">
          <span class="outputHint">{{ durationLimit || "时长与画幅跟随原片" }}</span>
          <div class="actions">
            <mediaPrice v-if="input" :quote="quote" unavailableText="暂无报价" />
            <el-button v-if="generating" :icon="IconPlayerStop" :loading="cancelling" @click="stop">停止</el-button>
            <el-button v-else class="sendButton" :icon="pendingRecovery ? IconRefresh : IconArrowUp"
              :disabled="!pendingRecovery && (!input || costBlocked)" @click="submit">
              {{ pendingRecovery ? "复查任务" : "开始超分" }}
            </el-button>
          </div>
        </footer>
      </el-card>
    </template>
  </nodeSkeleton>
  <video v-if="inputUrl" :key="inputUrl" hidden preload="metadata" :src="inputUrl" @loadedmetadata="readSourceMetadata" />
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElCard, ElInput, ElOption, ElSelect } from "element-plus";
import { IconArrowUp, IconFolderOpen, IconMovie, IconPlayerStop, IconRefresh, IconUnlink, IconZoomScan } from "@tabler/icons-vue";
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
import mediaNodePreview from "@toonflow/node-shared/mediaNodePreview";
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
const { refList, selectAssetReference, removeReference } = useNodeReferences();
const inputs = useNodeInputs();
nodeEvent.on("canConnect", (connection, context) => inputs.getConnectionValues("in", connection, context).length <= 1);
const sourceReference = computed(() => {
  const item = refList.value[0];
  return refList.value.length === 1 && item?.dataType === "VIDEO" ? item : undefined;
});
const source = computed(() => sourceReference.value?.value);
const sourceName = computed(() => source.value?.url.split(/[\\/]/).at(-1) ?? "");
const sourceInfo = shallowRef<{ duration?: number; resolution?: string }>();
const sourceLoadFailed = ref(false);
const sourceMeta = computed(() => [
  sourceInfo.value?.resolution,
  sourceInfo.value?.duration !== undefined ? `${Number(sourceInfo.value.duration.toFixed(1))} 秒` : "",
].filter(Boolean).join(" · "));
const sourceError = computed(() => {
  if (refList.value.length > 1) return "仅支持连接一个源视频";
  if (sourceLoadFailed.value) return "无法读取源视频，请重新连接素材";
  const duration = sourceInfo.value?.duration;
  const { minInputDuration: min, maxInputDuration: max } = selectedModel.value?.upscaleOptions ?? {};
  if (duration !== undefined && (min !== undefined && duration < min || max !== undefined && duration > max)) return "源视频时长超出当前模型允许的范围";
  return "";
});

const resolutionChoices = computed(() => {
  const options = selectedModel.value?.upscaleOptions;
  const tier = typeof data.value.other.tier === "string" ? data.value.other.tier : options?.defaultTier;
  const choices = tier && options?.resolutionByTier?.[tier];
  return Array.isArray(choices) ? choices : getVideoResolutions(selectedModel.value?.durationResolutionMap);
});
const parameterLabels: Record<string, string> = { quality: "算法档", tier: "算法档", fps: "输出帧率", seed: "随机种子" };
const parameterRules = computed(() => selectedModel.value?.rules?.map(rule => {
  const title = typeof rule.field === "string" ? parameterLabels[rule.field] : undefined;
  return title ? { ...rule, title } : rule;
}));
const durationLimit = computed(() => {
  const { minInputDuration: min, maxInputDuration: max } = selectedModel.value?.upscaleOptions ?? {};
  if (min && max) return `源视频时长须为 ${min}–${max} 秒`;
  if (max) return `源视频最长 ${max} 秒`;
  return min ? `源视频至少 ${min} 秒` : "";
});
watch([selectedModel, resolutionChoices], ([model, choices]) => {
  if (!model?.catalogDetails) return;
  const options = model.upscaleOptions;
  if (!options?.acceptsResolution) {
    data.value.resolution = "";
    return;
  }
  if (data.value.resolution && (!choices.length || choices.includes(data.value.resolution))) return;
  const preferred = options.defaultResolution;
  data.value.resolution = preferred && (!choices.length || choices.includes(preferred)) ? preferred : choices[0] ?? "";
}, { flush: "sync" });
const input = computed<Omit<NodeVideoRequest, "directory"> | undefined>(() => {
  const model = selectedModel.value;
  const file = source.value;
  if (!model?.catalogDetails || !file || sourceError.value) return;
  if (model.upscaleOptions?.acceptsResolution && (model.upscaleOptions.resolutionRequired && !data.value.resolution
    || resolutionChoices.value.length && !resolutionChoices.value.includes(data.value.resolution))) return;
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
const { generating, running, pendingRecovery, cancelling, costBlocked, upstreamTaskIds, relayProcessing, error: generationError } = state;
const outputFile = computed(() => outputs.value.video?.dataType === "VIDEO" ? outputs.value.video.value : undefined);
watch(source, () => { sourceLoadFailed.value = false; }, { flush: "sync" });
const inputUrl = files.useFileUrl(source, error => {
  sourceLoadFailed.value = true;
  showNodeError(error, "源视频读取失败");
});
const outputUrl = files.useFileUrl(outputFile, error => showNodeError(error, "超分结果读取失败"));
const showResult = ref(true);
const showOutput = computed(() => !!outputUrl.value && (showResult.value || !inputUrl.value));
const displayUrl = computed(() => showOutput.value ? outputUrl.value : inputUrl.value);
const aspect = ref(0);
const previewResolution = ref("");
const choosingAsset = ref(false);
const player = ref<InstanceType<typeof videoPlayer>>();
watch(outputUrl, url => { if (url) showResult.value = true; });
watch(displayUrl, () => { aspect.value = 0; });
watch(inputUrl, url => {
  sourceInfo.value = undefined;
  if (url) sourceLoadFailed.value = false;
}, { flush: "sync" });

function readAspect(event: Event) {
  const target = event.target as HTMLVideoElement | null;
  if (target?.videoWidth && target.videoHeight) aspect.value = target.videoWidth / target.videoHeight;
}

function readSourceMetadata(event: Event) {
  const video = event.currentTarget as HTMLVideoElement;
  if (video.getAttribute("src") !== inputUrl.value) return;
  sourceInfo.value = {
    resolution: video.videoWidth && video.videoHeight ? `${video.videoWidth}×${video.videoHeight}` : undefined,
    duration: Number.isFinite(video.duration) ? video.duration : undefined,
  };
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
  if (!request) throw new Error(sourceError.value || "请连接源视频并确认上游超分参数");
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
async function chooseAsset() {
  if (source.value || generating.value || choosingAsset.value) return;
  choosingAsset.value = true;
  try { await selectAssetReference(); }
  catch (error) { showNodeError(error, "素材读取失败"); }
  finally { choosingAsset.value = false; }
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
.upscalePreview {
  position: relative;
  display: grid;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  background: var(--el-fill-color-darker);

  .emptyVideo {
    display: grid;
    width: 100%;
    min-height: 164px;
    align-content: center;
    justify-items: center;
    gap: 9px;
    color: var(--el-text-color-regular);
    font-size: 13px;

    strong { font-weight: 550; }

    .emptyIcon {
      display: grid;
      width: 52px;
      height: 52px;
      margin-bottom: 2px;
      place-items: center;
      border: 1px solid var(--el-border-color);
      border-radius: var(--ui-radius, 10px);
      background: var(--el-fill-color-light);
      color: var(--el-text-color-secondary);
    }

    .assetButton { margin: 0; color: var(--el-text-color-secondary); }
    .assetButton:hover { color: var(--el-text-color-primary); }
  }

  .previewSwitch {
    position: absolute;
    inset: 8px 8px auto auto;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border: 1px solid #ffffff35;
    border-radius: 8px;
    background: #17191de6;
    color: #eceef2;
    font-size: 11px;
    line-height: 1.4;

    button, span { padding: 4px 8px; }
    button {
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: inherit;
      font: inherit;
      cursor: pointer;
    }

    button:hover { background: #ffffff26; }
    button[aria-pressed="true"] { background: #f0f2f6; color: #17191d; }
  }
}

.upscaleSettings {
  .modelRow, .sourceRow, .submitRow, .actions {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .modelRow, .sourceRow {
    .el-button { margin-left: auto; }
  }

  .modelIcon, .sourceIcon {
    display: grid;
    flex: none;
    place-items: center;
    border-radius: var(--ui-radius, 8px);
    background: var(--el-fill-color);
    color: var(--el-text-color-regular);
  }

  .modelRow {
    .modelIcon { width: 34px; height: 34px; }
    .modelIdentity {
      display: grid;
      gap: 2px;
      color: var(--el-text-color-primary);

      strong { font-size: 13px; }
      span { color: var(--el-text-color-secondary); font-size: 11px; }
    }
  }

  .sourceRow {
    margin-top: 12px;
    padding: 8px 9px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius, 8px);
    background: var(--el-fill-color-extra-light);

    .sourceIcon { width: 28px; height: 28px; }
    .sourceInfo {
      display: grid;
      flex: 1;
      min-width: 0;
      gap: 2px;

      strong {
        overflow: hidden;
        color: var(--el-text-color-regular);
        font-size: 12px;
        font-weight: 600;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }

    .sourceMeta { color: var(--el-text-color-secondary); font-size: 11px; white-space: nowrap; }
    .el-button { flex: none; padding-inline: 5px; }
  }

  .fieldLabel, .outputHint { color: var(--el-text-color-secondary); font-size: 12px; }
  .sourceInfo .fieldLabel { font-size: 11px; }

  .outputSettings {
    display: grid;
    grid-template-columns: minmax(100px, 1fr) minmax(0, 2fr);
    align-items: start;
    gap: 10px;
    margin-top: 12px;

    .outputResolution {
      display: grid;
      gap: 6px;
      font-size: 12px;
      strong { padding: 4px 0; font-weight: 550; }
    }

    .modelParameters {
      margin: 0;
      padding: 0;
      border: 0;

      :deep(.el-form > .el-row) {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
        margin: 0 !important;

        > .el-col {
          width: auto;
          max-width: 100%;
          padding: 0 !important;
        }
      }

      :deep(.el-form-item) {
        margin: 0;

        .el-form-item__label {
          height: auto;
          margin-bottom: 6px;
          line-height: 1.4;
        }
      }
    }
  }

  .feedback {
    margin: 10px 0 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.5;
    overflow-wrap: anywhere;

    &.error { color: var(--el-color-danger); white-space: pre-wrap; }
    &.relayReceipt { user-select: text; }
  }

  .submitRow {
    justify-content: space-between;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--el-border-color-lighter);

    .actions { flex: none; gap: 8px; }

    .sendButton {
      margin: 0;
      --el-button-bg-color: var(--el-text-color-primary);
      --el-button-border-color: transparent;
      --el-button-text-color: var(--el-bg-color);
      --el-button-hover-bg-color: var(--el-text-color-regular);
      --el-button-hover-border-color: transparent;
      --el-button-hover-text-color: var(--el-bg-color);
    }
  }
}
</style>
