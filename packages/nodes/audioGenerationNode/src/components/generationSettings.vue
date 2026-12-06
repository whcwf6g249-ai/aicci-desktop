<template>
  <el-popover v-model:visible="settingsVisible" trigger="click" placement="top-start" width="min(380px, calc(100vw - 24px))" :disabled="disabled" :showArrow="false" :popperStyle="{ padding: '16px' }">
    <template #reference>
      <el-button class="settingsButton" text size="small" :disabled="disabled" :aria-expanded="settingsVisible" aria-label="音频生成设置">
        <icon-adjustments-horizontal :size="15" aria-hidden="true" />
        <span>{{ summary || "音频设置" }}</span>
        <component :is="settingsVisible ? IconChevronDown : IconChevronUp" :size="14" aria-hidden="true" />
      </el-button>
    </template>
    <div class="generationSettings nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @wheel.stop>
      <div class="settingsHeader">
        <icon-adjustments-horizontal :size="17" aria-hidden="true" />
        <span>音频参数</span>
      </div>
      <div v-if="summary" class="settingsFields">
        <div v-if="options.languages.length" class="settingField">
          <span class="fieldLabel">语种</span>
          <el-segmented v-model="language" :options="options.languages" :disabled="disabled" block aria-label="音频语种" />
        </div>
        <div v-if="sampleRates.length" class="settingField">
          <span class="fieldLabel">采样率</span>
          <el-segmented v-model="sampleRate" :options="sampleRates" :disabled="disabled" block aria-label="音频采样率" />
        </div>
        <div v-if="formats.length" class="settingField">
          <span class="fieldLabel">输出格式</span>
          <el-segmented v-model="format" :options="formats" :disabled="disabled" block aria-label="音频输出格式" />
        </div>
      </div>
      <p v-if="model?.catalogManaged && !model.catalogDetails" class="referenceLimits">上游详细能力暂不可用</p>
      <p v-if="formatMediaReferenceLimits(model?.referenceLimits)" class="referenceLimits">{{ formatMediaReferenceLimits(model?.referenceLimits) }}</p>
      <modelForm v-model="other" :rules="rules ?? model?.rules" :disabled="disabled" />
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElButton, ElPopover, ElSegmented } from "element-plus";
import { IconAdjustmentsHorizontal, IconChevronDown, IconChevronUp } from "@tabler/icons-vue";
import type { NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";
import modelForm from "@toonflow/node-shared/modelForm";
import { formatMediaReferenceLimits } from "@toonflow/node-shared/mediaTypes";
import { getAudioModelOptions } from "../audioSettings";

const props = defineProps<{ model?: NodeMediaModel; rules?: NodeMediaModel["rules"]; disabled?: boolean }>();
const settingsVisible = ref(false);
const language = defineModel<string>("language", { required: true });
const sampleRate = defineModel<number | undefined>("sampleRate", { required: true });
const format = defineModel<string>("format", { required: true });
const other = defineModel<Record<string, unknown>>("other", { required: true });
const formatLabels: Record<string, string> = { wav: "WAV", mp3: "MP3", pcm: "PCM", ogg_opus: "Ogg Opus" };
const options = computed(() => getAudioModelOptions(props.model));
const sampleRates = computed(() => options.value.sampleRates.map(value => ({ label: `${value / 1000} kHz`, value })));
const formats = computed(() => options.value.formats.map(value => ({ label: value === "ogg_opus" ? "Opus" : formatLabels[value] ?? value, value })));
const summary = computed(() => [
  options.value.languages.find(item => item.value === language.value)?.label,
  sampleRates.value.find(item => item.value === sampleRate.value)?.label,
  formats.value.find(item => item.value === format.value)?.label,
].filter(Boolean).join(" · "));
</script>

<style scoped lang="scss">
.settingsButton {
  flex-shrink: 0;
  :deep(> span) { gap: 6px; }
}

.generationSettings {
  .referenceLimits { margin: 8px 0 12px; font-size: 12px; color: var(--el-text-color-secondary); }
  text-align: left;

  .settingsHeader {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-bottom: 12px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    color: var(--el-text-color-primary);
    font-size: 13px;
    font-weight: 600;
  }

  .settingsFields {
    display: flex;
    flex-direction: column;
    gap: 14px;

    .settingField {
      display: flex;
      align-items: center;
      gap: 12px;

      .fieldLabel {
        flex: 0 0 60px;
        color: var(--el-text-color-secondary);
        font-size: 12px;
      }

      .el-segmented {
        flex: 1;
        min-width: 0;
        --el-border-radius-base: 8px;
        --el-segmented-item-selected-bg-color: var(--el-fill-color-darker);
        --el-segmented-item-selected-color: var(--el-text-color-primary);

        :deep(.el-segmented__item) { min-width: 0; padding: 0 6px; }
        :deep(.el-segmented__item-label) { font-size: 12px; }
      }
    }
  }

  .settingsSummary {
    margin-top: 14px;
    color: var(--el-text-color-placeholder);
    font-size: 11px;
    line-height: 18px;
    text-align: right;
  }
}
</style>
