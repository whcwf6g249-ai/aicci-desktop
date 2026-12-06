<template>
  <nodeSkeleton
    v-bind="nodeProps"
    :processing="relayProcessing ?? (running || uploading)"
    :topVisible="node.selected"
    :bottomVisible="node.selected"
    :bottomWidth="590"
    topWidth="max-content"
    :downloadUrl="previewUrl"
    :downloadName="outputFile?.url.split(/[\\/]/).at(-1)"
    :fullscreenVisible="false"
    style="width: 360px">
    <template #topActions>
      <el-button :icon="IconTextRecognition" :loading="transcribing" :disabled="busy || !outputFile" text title="语音转文字" aria-label="语音转文字" @click.stop="transcribe">语音转文字</el-button>
      <el-button v-if="transcribing" :icon="IconPlayerStop" text title="取消转文字" aria-label="取消转文字" @click.stop="cancelTranscription">取消</el-button>
      <el-button :icon="IconScissors" :disabled="busy || !previewUrl" text title="剪辑音频" aria-label="剪辑音频" @click.stop="actions?.open('audioClip', $event)">剪辑音频</el-button>
      <el-button :icon="IconGauge" :disabled="busy || !previewUrl" text title="调整播放速度" aria-label="调整播放速度" @click.stop="actions?.open('audioSpeed', $event)">调整播放速度</el-button>
      <el-button :icon="IconTransfer" :loading="uploading" :disabled="busy" text title="替换音频" aria-label="替换音频" @click.stop="toolMenu?.replaceSource('替换音频')">替换音频</el-button>
      <mediaToolMenu ref="toolMenu" :tools="actions?.audioSourceTools ?? []" :source="outputFile" sourceKind="audio" :importSource="setAudioFile" :disabled="busy" @select="actions?.openTool($event)" />
    </template>
    <div class="audioContent nopan">
      <audioPlayer v-if="previewUrl" ref="player" v-model:pcmOptions="pcmOptions" class="audioPreview" :src="previewUrl" :mimeType="outputFile?.mimeType" @loadedmetadata="updateNodeInternals" />
      <div v-else class="audioEmpty" role="img" aria-label="暂无生成音频"><icon-music-bolt :size="48" stroke="1.25" aria-hidden="true" /></div>
    </div>
    <template #bottom>
      <el-card class="promptCard" shadow="never" :bodyStyle="{ padding: '14px 16px 12px' }">
        <header class="panelHeader">
          <span class="panelIcon"><icon-wave-sine :size="20" stroke="1.65" aria-hidden="true" /></span>
          <div class="panelTitle">
            <strong>{{ seedAudio ? "声音场景" : speech ? "语音合成" : "音频生成" }}</strong>
            <span v-if="seedAudio">立体声 MP3 · 44.1 kHz</span>
          </div>
          <modelSelect
            :empty="!models.length"
            :modelValue="selectedModel ? data.model : ''"
            class="modelSelect"
            size="small"
            filterable
            :loading="modelsLoading"
            :disabled="busy || !!pickingReference"
            placeholder="选择模型"
            aria-label="音频生成模型"
            noDataText="当前目录暂无可用的 TTS 或 Seed Audio"
            placement="top-end"
            @update:modelValue="selectModel"
            @visibleChange="(visible: boolean) => visible && loadModels().catch(error => showNodeError(error, '模型读取失败'))">
            <template #label="{ label }"><modelLabel :label="label" :providerId="selectedModel?.providerId" :modelId="selectedModel?.modelId" /></template>
            <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
              <el-option v-for="item in provider.models" :key="item.modelId" :label="item.label" :value="getNodeModelKey(item)">
                <modelLabel :label="item.label" :providerId="item.providerId" :modelId="item.modelId" />
              </el-option>
            </el-option-group>
          </modelSelect>
        </header>

        <section v-if="selectedModel" class="scriptSection" :aria-label="speech ? '朗读文本' : '场景与台词'">
          <div class="sectionHeader">
            <strong>{{ speech ? "朗读文本" : "场景与台词" }}</strong>
            <span v-if="speech" class="muted">{{ generationPrompt.length }} / 5000</span>
          </div>
          <el-input v-if="speech" :modelValue="data.prompt" type="textarea" :autosize="{ minRows: 3, maxRows: 7 }" :maxlength="5000" resize="none"
            aria-label="朗读文本" placeholder="输入需要朗读的文字" :disabled="busy" @update:modelValue="setPrompt" />
          <promptInput v-else v-model="data.promptModel" v-model:text="data.prompt" :references="referenceMentions" :materials="materialMentions"
            :selectMaterial="selectMaterialReference" :selectAsset="selectAssetReference" placeholder="描述场景、人物台词、环境音或背景配乐" expandable />
        </section>

        <section v-if="speech" class="referenceSection" aria-label="语音参考">
          <div class="sectionHeader">
            <strong>参考音频</strong>
            <el-button v-if="speechSlots.voice && speechSlots.emotion" text size="small" :icon="IconArrowsExchange" :disabled="busy" @click="swapSpeechReferences">交换用途</el-button>
          </div>
          <div class="speechReferences">
            <div v-for="slot in speechReferenceOptions" :key="slot.role" class="speechSlot">
              <span class="slotIcon"><component :is="slot.icon" :size="17" stroke="1.7" aria-hidden="true" /></span>
              <div class="slotInfo">
                <strong>{{ slot.label }}</strong>
                <span v-if="speechSlots[slot.role]" :title="referenceName(speechSlots[slot.role])">{{ referenceName(speechSlots[slot.role]) }}</span>
                <span v-else>{{ slot.role === "voice" ? "必填" : "可选" }}</span>
              </div>
              <el-button v-if="speechSlots[slot.role]" text size="small" :icon="IconUnlink" :aria-label="'断开' + slot.label" :title="'断开' + slot.label"
                :disabled="busy" @click="removeSpeechReference(slot.role)" />
              <el-button v-else text size="small" :icon="IconPlus" :aria-label="'选择' + slot.label" :title="'从素材库选择' + slot.label"
                :loading="pickingReference === slot.role" :disabled="busy || !!pickingReference" @click="chooseReference('audio', slot.role)" />
            </div>
          </div>
        </section>

        <section v-if="seedAudio" class="referenceSection" aria-label="声音场景参考">
          <div class="sectionHeader"><strong>参考素材</strong><span class="muted">可选 · 可从画布连线</span></div>
          <div class="seedReferences">
            <div v-for="group in seedGroups" :key="group.kind" class="seedGroup">
              <div class="groupHeader">
                <component :is="group.icon" :size="16" stroke="1.7" aria-hidden="true" />
                <strong>{{ group.label }}</strong>
                <span class="muted">{{ group.items.length }} / {{ group.limit }}</span>
                <el-button text size="small" :icon="IconPlus" :aria-label="'添加' + group.label" :title="'从素材库选择' + group.label"
                  :loading="pickingReference === group.kind" :disabled="busy || !!pickingReference || group.items.length >= group.limit"
                  @click="chooseReference(group.kind)" />
              </div>
              <referenceItem v-if="group.items.length" :modelValue="group.items" :numbers="referenceNumbers(group.items)" :disabled="busy"
                @update:modelValue="items => reorderReferences(group.items, items)" @preview="setReferencePreview" @remove="removeReference" />
              <span v-else class="groupHint">{{ group.hint }}</span>
            </div>
          </div>
        </section>

        <div v-if="remainingReferences.length" class="remainingReferences">
          <span class="muted">{{ speech ? "其他连线" : "文字引用" }}</span>
          <referenceItem :modelValue="remainingReferences" :numbers="referenceNumbers(remainingReferences)" :disabled="busy"
            @update:modelValue="items => reorderReferences(remainingReferences, items)" @preview="setReferencePreview" @remove="removeReference" />
        </div>
        <p v-if="inputIssue || generationError" class="feedback" :class="{ error: !!generationError && !inputIssue }" role="status">{{ inputIssue || generationError }}</p>
        <footer class="promptFooter">
          <div class="outputSettings">
            <label v-if="durationRule" class="durationField">
              <span>生成时长</span>
              <el-input-number :modelValue="seedDuration" :min="durationRange.min" :max="durationRange.max" :precision="0" :controls="false" size="small"
                placeholder="自动" aria-label="生成时长（秒）" :disabled="busy" @update:modelValue="value => data.other.duration = value ?? null" />
              <span class="muted">秒</span>
            </label>
            <generationSettings v-if="hasAdvancedSettings" v-model:language="data.language" v-model:sampleRate="data.sampleRate" v-model:format="data.format"
              v-model:other="extraParameters" :model="selectedModel" :rules="advancedRules" :disabled="busy" />
          </div>
          <div class="generationActions">
            <mediaPrice v-if="generationInput && selectedModel?.supportsPrice" :quote="mediaQuote" />
            <el-button
              class="sendButton"
              :icon="running ? IconPlayerStop : pendingRecovery ? IconRefresh : IconArrowUp"
              :disabled="costBlocked || cancelling || deleting || uploading || transcribing || actions?.processing || (!generating && !pendingRecovery && (!generationPrompt || !selectedModel || !!inputIssue))"
              @click="running ? generationState.cancel().catch(error => showNodeError(error, '停止生成失败')) : startGeneration().catch(error => showNodeError(error, '音频生成失败'))">
              {{ running ? "停止生成" : pendingRecovery ? "复查任务" : speech ? "合成语音" : "生成音频" }}
            </el-button>
          </div>
        </footer>
      </el-card>
    </template>
  </nodeSkeleton>
  <audioActions ref="actions" v-model:pcmOptions="pcmOptions" :file="outputFile" :src="previewUrl" :disabled="generating || deleting || uploading || transcribing" @pause="player?.pause()" />
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElCard, ElInput, ElInputNumber, ElOption, ElOptionGroup } from "element-plus";
import { IconArrowUp, IconArrowsExchange, IconGauge, IconMicrophone, IconMoodSmile, IconMusic, IconMusicBolt, IconPhoto, IconPlayerStop, IconPlus, IconRefresh, IconScissors, IconTextRecognition, IconTransfer, IconUnlink, IconVideo, IconWaveSine } from "@tabler/icons-vue";
import { findNodeModel, getNodeModelIdentity, getNodeModelKey, isTypeCompatible, nodeSkeleton, nodeTools, useNode, useNodeInputs, useNodeModelMemory, useNodeMediaModelSelection, z, type NodeAudioRequest, type NodeHandle, type NodeInputValue, type NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";
import { aicciSeedAudioModel, getMediaReferenceError } from "@toonflow/providers";
import { groupNodeModels } from "@toonflow/node-shared/groupNodeModels";
import modelLabel from "@toonflow/node-shared/modelLabel";
import modelSelect from "@toonflow/node-shared/modelSelect";
import { showNodeError } from "@toonflow/node-shared/showNodeError";
import { useNodeGeneration } from "@toonflow/node-shared/useNodeGeneration";
import { useAudioTranscription } from "@toonflow/node-shared/useAudioTranscription";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import type { PcmOptions } from "@toonflow/node-shared/pcmPreview";
import { referenceKey, useNodeReferences } from "@toonflow/node-shared/useNodeReferences";
import { getModelFormValues, useModelForm } from "@toonflow/node-shared/useModelForm";
import audioPlayer from "@toonflow/node-audio/audioPlayer";
import audioActions from "@toonflow/node-audio/audioActions";
import mediaToolMenu from "@toonflow/node-shared/mediaToolMenu";
import promptInput from "@toonflow/node-shared/promptInput";
import referenceItem from "@toonflow/node-shared/referenceItem";
import mediaPrice from "@toonflow/node-shared/mediaPrice";
import { useMediaPrice } from "@toonflow/node-shared/useMediaPrice";
import generationSettings from "./components/generationSettings.vue";
import { getAudioModelOptions } from "./audioSettings";

const indexTtsModel = "ad-indextts-2";
const supportedModels = new Set([indexTtsModel, aicciSeedAudioModel]);
const seedReferenceOptions = [
  { kind: "image", type: "IMAGE", label: "参考图", hint: "场景与画面", icon: IconPhoto, limit: 1 },
  { kind: "video", type: "VIDEO", label: "参考视频", hint: "声音与画面对齐", icon: IconVideo, limit: 1 },
  { kind: "audio", type: "AUDIO", label: "参考音频", hint: "声音、旁白或配乐", icon: IconMusic, limit: 6 },
] as const;
const speechReferenceOptions = [
  { role: "voice", label: "音色参考", icon: IconMicrophone },
  { role: "emotion", label: "情绪参考", icon: IconMoodSmile },
] as const;
type SpeechRole = typeof speechReferenceOptions[number]["role"];
type ReferenceKind = typeof seedReferenceOptions[number]["kind"];

defineOptions({
  inheritAttrs: false,
  icon: IconMusicBolt,
  handles: [
    { id: "in", type: "target", dataType: ["IMAGE", "AUDIO", "VIDEO", "STRING"], label: "参考素材，支持类型由所选模型决定" },
    { id: "audio", type: "source", dataType: "AUDIO", label: "音频输出" },
  ] satisfies NodeHandle[],
});
const { id, node, nodeProps, nodeEvent, outputs, files, ai, updateNodeInternals } = useNode({ label: "音频生成", onModelsChanged: () => void refreshProviderModels() });
type PromptModel = NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>;
const data = computed(() => node.data as { prompt: string; promptModel: PromptModel; model: string; language: string; sampleRate?: number; format: string; other: Record<string, unknown>; speechReferences?: Partial<Record<SpeechRole, string>> });
data.value.prompt ??= "";
data.value.promptModel ??= [];
data.value.model ??= "";
data.value.language ??= "zh-CN";
data.value.sampleRate ??= 24000;
data.value.format ??= "wav";
data.value.other ??= {};
const { refList, referenceMentions, materialMentions, selectMaterialReference, selectAssetReference, setReferencePreview, removeReference } = useNodeReferences();
const models = shallowRef<NodeMediaModel[]>([]);
const modelsLoading = ref(false);
const uploading = ref(false);
const deleting = ref(false);
const toolMenu = ref<InstanceType<typeof mediaToolMenu>>();
const player = ref<InstanceType<typeof audioPlayer>>();
const actions = ref<InstanceType<typeof audioActions>>();
const outputFile = computed(() => outputs.value.audio?.dataType === "AUDIO" ? outputs.value.audio.value : undefined);
const pcmOptions = ref<Partial<PcmOptions>>({});
watch(() => outputFile.value?.url, () => { pcmOptions.value = {}; }, { flush: "sync" });
const { processing: transcribing, transcribe, cancel: cancelTranscription, cancelAndWait: cancelTranscriptionAndWait } = useAudioTranscription(outputFile);
let disposed = false;
let generationController: AbortController | undefined;
let generation: Promise<void> | undefined;
let modelsRequest: Promise<void> | undefined;
let modelsRefreshPending = false;
const { selectedModel, hydrateModel } = useNodeMediaModelSelection(models, computed({ get: () => data.value.model, set: value => { data.value.model = value; } }));
const modelMemory = useNodeModelMemory("audio");
const speech = computed(() => selectedModel.value?.modelId === indexTtsModel);
const seedAudio = computed(() => selectedModel.value?.modelId === aicciSeedAudioModel);
const audioOptions = computed(() => getAudioModelOptions(selectedModel.value));
watch(selectedModel, choice => {
  if (!choice || choice.catalogManaged && !choice.catalogDetails) return;
  const { languages, sampleRates, formats } = audioOptions.value;
  if (!languages.some(item => item.value === data.value.language)) data.value.language = languages[0]?.value ?? "";
  if (!sampleRates.includes(data.value.sampleRate!)) data.value.sampleRate = sampleRates[0];
  if (!formats.includes(data.value.format)) data.value.format = formats[0] ?? "";
}, { immediate: true, flush: "sync" });
useModelForm(data, selectedModel);
const modelGroups = computed(() => groupNodeModels(models.value));
const durationRule = computed(() => seedAudio.value ? selectedModel.value?.rules?.find(rule => rule.field === "duration" && rule.type === "inputNumber") : undefined);
const durationRange = computed(() => {
  const props = durationRule.value?.props as { min?: number; max?: number } | undefined;
  return { min: props?.min ?? 1, max: props?.max ?? 360 };
});
const seedDuration = computed(() => typeof data.value.other.duration === "number" ? data.value.other.duration : undefined);
const advancedRules = computed(() => selectedModel.value?.rules?.filter(rule => !durationRule.value || rule.field !== "duration"));
const hasAdvancedSettings = computed(() => !!(advancedRules.value?.length || audioOptions.value.languages.length
  || audioOptions.value.sampleRates.length || audioOptions.value.formats.length));
const extraParameters = computed({
  get: () => {
    if (!durationRule.value) return data.value.other;
    const { duration, ...extra } = data.value.other;
    return extra;
  },
  set: value => { data.value.other = durationRule.value ? { ...value, duration: data.value.other.duration ?? null } : value; },
});

const pickingReference = ref<ReferenceKind | SpeechRole>();
const seedGroups = computed(() => seedReferenceOptions.map(group => ({
  ...group,
  items: refList.value.filter(item => item.dataType === group.type),
  limit: selectedModel.value?.referenceLimits?.[group.kind] ?? group.limit,
})));
const speechSlots = computed(() => {
  const audio = refList.value.filter(item => item.dataType === "AUDIO");
  const saved = data.value.speechReferences;
  const voice = saved?.voice ? audio.find(item => referenceKey(item) === saved.voice) : undefined;
  const emotion = saved?.emotion && saved.emotion !== saved.voice ? audio.find(item => referenceKey(item) === saved.emotion) : undefined;
  const unassigned = audio.filter(item => item !== voice && item !== emotion);
  return { voice: voice ?? unassigned.shift(), emotion: emotion ?? unassigned.shift() };
});
watch([speech, refList], ([isSpeech, references]) => {
  if (isSpeech && references.length) {
    const { voice, emotion } = speechSlots.value;
    saveSpeechReferences(voice && referenceKey(voice), emotion && referenceKey(emotion));
  }
}, { flush: "post" });
const remainingReferences = computed(() => {
  if (speech.value) return refList.value.filter(item => item !== speechSlots.value.voice && item !== speechSlots.value.emotion);
  if (seedAudio.value) return refList.value.filter(item => !seedReferenceOptions.some(group => group.type === item.dataType));
  return refList.value;
});

function referenceNumbers(items: NodeInputValue[]) {
  return items.map(item => refList.value.indexOf(item) + 1);
}

function referenceName(item?: NodeInputValue) {
  if (!item?.value) return "等待素材输出";
  const label = referenceMentions.value.find(mention => mention.id === referenceKey(item))?.label;
  if (label && label !== item.source) return label;
  return typeof item.value === "object" && "url" in item.value ? item.value.url.split(/[\\/]/).at(-1) || "已连接" : "已连接";
}

function reorderReferences(previous: NodeInputValue[], ordered: NodeInputValue[]) {
  if (busy.value || previous.length !== ordered.length) return;
  let index = 0;
  const ids = new Set(previous.map(referenceKey));
  refList.value = refList.value.map(item => ids.has(referenceKey(item)) ? ordered[index++] ?? item : item);
}

function saveSpeechReferences(voice?: string, emotion?: string) {
  const saved = data.value.speechReferences;
  if (saved?.voice !== voice || saved?.emotion !== emotion) data.value.speechReferences = { ...(voice ? { voice } : {}), ...(emotion ? { emotion } : {}) };
}

function swapSpeechReferences() {
  const { voice, emotion } = speechSlots.value;
  if (!busy.value && voice && emotion) saveSpeechReferences(referenceKey(emotion), referenceKey(voice));
}

function removeSpeechReference(role: SpeechRole) {
  const item = speechSlots.value[role];
  if (busy.value || !item) return;
  const { voice, emotion } = speechSlots.value;
  saveSpeechReferences(role !== "voice" && voice ? referenceKey(voice) : undefined, role !== "emotion" && emotion ? referenceKey(emotion) : undefined);
  removeReference(item);
}

async function chooseReference(kind: ReferenceKind, role?: SpeechRole) {
  if (busy.value || pickingReference.value) return;
  const currentModel = data.value.model;
  pickingReference.value = role ?? kind;
  try {
    const reference = await selectAssetReference(kind);
    if (!reference || !role || data.value.model !== currentModel) return;
    const { voice, emotion } = speechSlots.value;
    const voiceId = voice && referenceKey(voice);
    const emotionId = emotion && referenceKey(emotion);
    if (role === "voice") saveSpeechReferences(reference.id, emotionId === reference.id ? undefined : emotionId);
    else saveSpeechReferences(voiceId === reference.id ? undefined : voiceId, reference.id);
  } catch (error) {
    showNodeError(error, "素材读取失败");
  } finally {
    pickingReference.value = undefined;
  }
}

function setPrompt(prompt: string) {
  data.value.prompt = prompt;
  data.value.promptModel = prompt.split("\n").map(text => [{ type: "Write", text }]);
}

const generationPrompt = computed(() => [data.value.prompt.trim(), ...refList.value.flatMap((item, index) =>
  item.dataType === "STRING" && item.value?.trim() ? [speech.value ? item.value.trim() : `参考 ${index + 1}：\n${item.value.trim()}`] : [])].filter(Boolean).join("\n\n"));
const generationInput = computed<Omit<NodeAudioRequest, "directory"> | undefined>(() => {
  const choice = selectedModel.value;
  if (!choice) return;
  const audioReferences = speech.value ? [speechSlots.value.voice, speechSlots.value.emotion] : refList.value;
  return {
    ...getNodeModelIdentity(choice),
    prompt: generationPrompt.value,
    language: audioOptions.value.languages.some(item => item.value === data.value.language) ? data.value.language : undefined,
    sampleRate: audioOptions.value.sampleRates.includes(data.value.sampleRate!) ? data.value.sampleRate : undefined,
    format: audioOptions.value.formats.includes(data.value.format) ? data.value.format : undefined,
    other: Object.keys(data.value.other).length ? { ...data.value.other } : undefined,
    outputDirectory: `assets/${id}`,
    images: refList.value.flatMap(item => item.dataType === "IMAGE" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
    audios: audioReferences.flatMap(item => item?.dataType === "AUDIO" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
    videos: refList.value.flatMap(item => item.dataType === "VIDEO" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
  };
});
const inputIssue = computed(() => {
  const model = selectedModel.value;
  if (!model) return "";
  if (model.catalogManaged && !model.catalogDetails) return "正在读取或等待上游模型参数";
  if (speech.value && !speechSlots.value.voice?.value) return "请连接或选择音色参考";
  if (speech.value && generationPrompt.value.length > 5000) return "朗读文本与连接的文字合计不能超过 5000 字符";
  if (seedAudio.value && seedDuration.value !== undefined && (!Number.isInteger(seedDuration.value)
    || seedDuration.value < durationRange.value.min || seedDuration.value > durationRange.value.max)) {
    return `生成时长须为 ${durationRange.value.min}–${durationRange.value.max} 秒的整数`;
  }
  return referenceError(refList.value) || (refList.value.some(item => item.value === undefined) ? "引用节点暂无内容，请先补充引用内容" : "");
});
const mediaQuote = useMediaPrice(ai, "audio", () => generationInput.value, () => selectedModel.value?.supportsPrice === true);
const generationState = useNodeGeneration(outputs, () => generationController?.abort(), { ai, models, quote: mediaQuote });
const { generating, running, costBlocked, pendingRecovery, cancelling, relayProcessing, error: generationError } = generationState;
const busy = computed(() => generating.value || uploading.value || deleting.value || transcribing.value || !!actions.value?.processing);
watch(busy, value => { if (!value && modelsRefreshPending) void refreshProviderModels(); });
const previewUrl = files.useFileUrl(outputFile, error => showNodeError(error, "音频读取失败"));

const referenceLimits = computed(() => ({
  ...(speech.value ? { image: 0, video: 0, audio: 2 } : seedAudio.value ? { image: 1, video: 1, audio: 6 } : { image: 0, video: 0, audio: 0 }),
  ...selectedModel.value?.referenceLimits,
}));

function referenceError(values: NodeInputValue[]) {
  const image = values.filter(item => isTypeCompatible(item.dataType, ["IMAGE"])).length;
  const audio = values.filter(item => isTypeCompatible(item.dataType, ["AUDIO"])).length;
  const video = values.filter(item => isTypeCompatible(item.dataType, ["VIDEO"])).length;
  return getMediaReferenceError(referenceLimits.value, { image, audio, video });
}

const inputs = useNodeInputs();
nodeEvent.on("canConnect", (connection, context) => !referenceError(inputs.getConnectionValues("in", connection, context)));

onMounted(() => {
  window.addEventListener("toonflow:plugin-installed", refreshProviderModels);
  window.addEventListener("toonflow:provider-config-changed", refreshProviderModels);
  void refreshProviderModels();
});
onScopeDispose(() => {
  disposed = true;
  window.removeEventListener("toonflow:plugin-installed", refreshProviderModels);
  window.removeEventListener("toonflow:provider-config-changed", refreshProviderModels);
  generationController?.abort();
});

async function refreshProviderModels(event?: Event) {
  if (event?.type === "toonflow:plugin-installed" && (event as CustomEvent<{ type?: string }>).detail?.type !== "provider") return;
  modelsRefreshPending = true;
  if (disposed || busy.value) return;
  try {
    await modelsRequest;
    if (disposed || busy.value) return;
    modelsRefreshPending = false;
    await loadModels();
  } catch (error) {
    if (!disposed) showNodeError(error, "模型读取失败");
  }
}

function loadModels() {
  if (modelsRequest) return modelsRequest;
  modelsLoading.value = true;
  modelsRequest = ai.getMediaModels().then(items => {
    if (disposed) return;
    if (busy.value) {
      modelsRefreshPending = true;
      return;
    }
    models.value = items.filter(item => item.type === "audio" && supportedModels.has(item.modelId));
    const savedId = savedModelId(data.value.model);
    if (savedId === data.value.model) {
      const choice = models.value.find(item => item.modelId === savedId);
      if (choice) data.value.model = getNodeModelKey(choice);
    }
    // ACT: 旧画布可能保存了音乐模型，换为当前可用的音频模型，已有输出与任务记录仍由节点宿主管理。
    if (!data.value.model || models.value.length && !supportedModels.has(savedId)) {
      const choice = findNodeModel(models.value, modelMemory.get()) ?? models.value.find(item => item.modelId === indexTtsModel) ?? modelGroups.value[0]?.models[0];
      data.value.model = choice ? getNodeModelKey(choice) : "";
    }
  }).finally(() => {
    modelsLoading.value = false;
    modelsRequest = undefined;
  });
  return modelsRequest;
}

function savedModelId(key: string) {
  try {
    const parsed: unknown = JSON.parse(key);
    if (Array.isArray(parsed) && typeof parsed[1] === "string") return parsed[1];
  } catch { /* 兼容早期直接保存模型 ID 的画布。 */ }
  return key;
}

function selectModel(value: string) {
  data.value.model = value;
  if (value) modelMemory.set(value);
}

async function startGeneration() {
  if (cancelling.value) throw new Error("任务正在取消，请稍后重试");
  if (busy.value || disposed) throw new Error("音频正在处理或节点已关闭，请稍后重试");
  if (pendingRecovery.value) {
    generation = generationState.resume().catch(error => showNodeError(error, "音频任务复查失败"));
    return { status: "generating" };
  }
  const input = generationInput.value;
  if (!input) throw new Error("请先选择音频模型");
  if (!generationPrompt.value) throw new Error("请输入生成提示词或待朗读文本");
  if (inputIssue.value) throw new Error(inputIssue.value);
  const controller = new AbortController();
  generationController = controller;
  generation = generationState.run(async directory => {
    const [result] = await generationState.generate("audio", { ...input, directory }, controller.signal);
    controller.signal.throwIfAborted();
    if (!result) throw new Error("供应商未返回音频");
    outputs.value.audio = { dataType: "AUDIO", value: { url: result.path, mimeType: result.mimeType } };
  }).catch(error => showNodeError(error, "音频生成失败")).finally(() => {
    generationController = undefined;
  });
  return { status: "generating" };
}

async function setAudioFile(file: File, canCommit?: () => boolean): Promise<string | void> {
  if (canCommit && !canCommit()) return;
  if (busy.value || disposed) return;
  const mimeType = getMediaMimeType(file);
  if (!mimeType.startsWith("audio/")) return void showNodeError("请选择音频文件", "音频替换失败");
  if (!file.size || file.size > 100 * 1024 * 1024) return void showNodeError("音频不能为空且不能超过 100 MB", "音频替换失败");
  uploading.value = true;
  try {
    const workspace = files.getWorkspaceFiles();
    const url = await files.uploadFile(file);
    if (canCommit && (disposed || !canCommit())) return;
    if (disposed) {
      await workspace.remove(url);
      return;
    }
    // ACT: 替换不删除旧音频，保留复制节点与撤销记录的文件引用。
    outputs.value.audio = { dataType: "AUDIO", value: { url, mimeType } };
    return url;
  } catch (error) {
    showNodeError(error, "音频替换失败");
  } finally {
    uploading.value = false;
  }
}

nodeEvent.on("save", reason => {
  if (uploading.value || (reason === "reload" && busy.value)) throw new Error("音频处理中，请完成或取消后再刷新节点");
});
nodeEvent.on("delete", async () => {
  if (uploading.value) throw new Error("音频正在替换，请稍后删除节点");
  deleting.value = true;
  try {
    await generationState.cancel(false);
    await Promise.all([generation, actions.value?.cancelAndWait(), cancelTranscriptionAndWait()]);
    await files.removeNodeFiles();
  } finally {
    deleting.value = false;
  }
});

function getConfig() {
  return {
    config: { providerId: selectedModel.value?.providerId ?? "", modelId: selectedModel.value?.modelId ?? "", language: data.value.language, sampleRate: data.value.sampleRate, format: data.value.format, other: { ...data.value.other } },
    models: models.value,
    ...audioOptions.value,
    inputLimits: referenceLimits.value,
  };
}

nodeTools.register({
  name: "getConfig",
  description: "读取此音频生成节点的配置、可用 TTS 与 Seed Audio 模型、自定义字段和参考图、参考视频及参考音频的数量限制",
  parameters: z.strictObject({}),
  async execute(_args, { signal }) {
    signal?.throwIfAborted();
    await loadModels();
    if (selectedModel.value) await hydrateModel(selectedModel.value);
    signal?.throwIfAborted();
    return getConfig();
  },
});
nodeTools.register({
  name: "setConfig",
  description: "修改音频生成模型、语种、采样率、格式或自定义配置 other；先用 getConfig 查询选项，providerId 与 modelId 必须同时提供；other 按目标模型 rules 的 field 和值要求填写，仅更新传入字段，其余保留，切换模型时使用新模型默认值；不修改提示词、不启动生成",
  parameters: z.strictObject({
    providerId: z.string().min(1).optional(),
    modelId: z.string().min(1).optional(),
    language: z.string().optional(),
    sampleRate: z.number().int().positive().optional(),
    format: z.string().optional(),
    other: z.record(z.string(), z.json()).optional(),
  }).refine(args => (args.providerId === undefined) === (args.modelId === undefined), "providerId 与 modelId 必须同时提供"),
  async execute(args, { signal }) {
    signal?.throwIfAborted();
    if (busy.value || disposed) throw new Error("音频正在处理或节点已关闭，请稍后修改配置");
    await loadModels();
    signal?.throwIfAborted();
    if (busy.value || disposed) throw new Error("音频正在处理或节点已关闭，请稍后修改配置");
    const choice = args.modelId === undefined ? selectedModel.value : findNodeModel(models.value, { providerId: args.providerId ?? "", modelId: args.modelId });
    if (!choice) throw new Error("请选择 getConfig 返回的有效音频模型");
    const { languages, sampleRates, formats } = getAudioModelOptions(choice);
    if (args.language !== undefined && !languages.some(item => item.value === args.language)) throw new Error("请选择 getConfig 返回的有效语种");
    if (args.sampleRate !== undefined && !sampleRates.includes(args.sampleRate)) throw new Error("请选择 getConfig 返回的有效采样率");
    if (args.format !== undefined && !formats.includes(args.format)) throw new Error("请选择 getConfig 返回的有效输出格式");
    const other = getModelFormValues(choice, selectedModel.value && getNodeModelKey(choice) === getNodeModelKey(selectedModel.value) ? data.value.other : {}, args.other);
    data.value.model = getNodeModelKey(choice);
    if (args.language !== undefined) data.value.language = args.language;
    if (args.sampleRate !== undefined) data.value.sampleRate = args.sampleRate;
    if (args.format !== undefined) data.value.format = args.format;
    data.value.other = other;
    return getConfig();
  },
});
nodeTools.register({
  name: "setPrompt",
  description: "修改此节点的音频生成提示词或待朗读文本，仅接收 prompt，支持 {{ref 1}} 等参考标记；语种 language、采样率 sampleRate、格式 format 等配置须先用 node:getConfig 查询能力，再单独调用 node:setConfig；不启动生成",
  parameters: z.strictObject({ prompt: z.string() }),
  execute({ prompt }) {
    if (deleting.value || disposed) throw new Error("节点正在删除或已关闭，请稍后修改");
    setPrompt(prompt);
    return { prompt };
  },
});
nodeTools.register({
  name: "generateAudio",
  description: "用当前配置生成音频。TTS 需要音色参考，Seed Audio 可使用图、视频和音频参考。用 getGenerationStatus 查询结果、cancelGeneration 停止",
  parameters: z.strictObject({}),
  execute(_args, { signal }) {
    signal?.throwIfAborted();
    return startGeneration();
  },
});
</script>

<style scoped lang="scss">
.audioContent {
  position: relative;
  min-height: 144px;
  display: flex;
  align-items: center;

  .nodeSkeleton.resized & {
    height: 100%;
    min-height: 0;
    align-items: flex-start;

    .audioEmpty { height: 100%; min-height: 0; }
  }

  .audioPreview { display: block; width: 100%; border-radius: var(--el-border-radius-base); }
  .audioEmpty { display: grid; place-items: center; width: 100%; min-height: 144px; color: var(--el-text-color-placeholder); }
}
.promptCard {
  .panelHeader, .sectionHeader, .promptFooter, .outputSettings, .generationActions,
  .durationField, .speechSlot, .groupHeader, .remainingReferences {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .panelHeader {
    gap: 10px;
    padding-bottom: 11px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    .panelIcon, .panelTitle { flex-shrink: 0; }
    .panelIcon {
      display: grid;
      width: 36px;
      height: 36px;
      place-items: center;
      color: var(--el-text-color-regular);
      background: var(--el-fill-color);
      border-radius: var(--ui-radius, 8px);
    }

    .panelTitle {
      display: grid;
      gap: 3px;
      strong { font-size: 14px; }
      span { color: var(--el-text-color-secondary); font-size: 11px; }
    }

    .modelSelect {
      width: 245px;
      min-width: 0;
      margin-left: auto;
    }
  }

  .sectionHeader {
    justify-content: space-between;
    min-height: 23px;
    margin-bottom: 5px;
    strong { font-size: 12px; }
  }

  .scriptSection, .referenceSection, .remainingReferences { margin-top: 10px; }
  .scriptSection :deep(.el-textarea__inner) { min-height: 72px; line-height: 1.6; }
  .muted { color: var(--el-text-color-secondary); font-size: 11px; }

  .speechReferences, .seedReferences {
    display: grid;
    gap: 7px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .seedReferences { grid-template-columns: repeat(3, minmax(0, 1fr)); }

  .speechSlot, .seedGroup {
    min-width: 0;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius, 8px);
    background: var(--el-fill-color-extra-light);
  }

  .speechSlot {
    min-height: 48px;
    padding: 5px 8px;

    .slotIcon { display: flex; color: var(--el-text-color-secondary); }
    .slotInfo {
      display: grid;
      min-width: 0;
      gap: 2px;

      strong { font-size: 12px; font-weight: 600; }
      span { overflow: hidden; color: var(--el-text-color-secondary); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
    }

    .el-button { flex: none; margin-left: auto; padding-inline: 4px; }
  }

  .seedGroup {
    padding: 5px 8px 7px;

    .groupHeader {
      min-height: 26px;
      gap: 5px;
      white-space: nowrap;
      strong { font-size: 12px; font-weight: 600; }
      .muted { margin-left: auto; font-variant-numeric: tabular-nums; }
      .el-button { margin: 0; padding-inline: 3px; }
    }

    .groupHint { display: grid; align-items: center; min-height: 26px; color: var(--el-text-color-secondary); font-size: 11px; }
    :deep(.referenceList) { min-height: 38px; padding-top: 4px; }
    :deep(.referenceItem) { width: 38px; height: 38px; }
  }

  .remainingReferences { .muted { flex: none; } }

  .feedback {
    margin: 8px 0 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    &.error { color: var(--el-color-danger); }
  }

  .promptFooter {
    justify-content: space-between;
    min-height: 32px;
    margin-top: 10px;
    padding-top: 9px;
    border-top: 1px solid var(--el-border-color-lighter);

    .outputSettings { flex-wrap: wrap; }
    .durationField {
      color: var(--el-text-color-regular);
      font-size: 12px;
      .el-input-number { width: 78px; }
    }
    .generationActions { margin-left: auto; }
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
