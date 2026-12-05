<template>
  <div class="canvasEmpty">
    <div class="emptyHint">
      <icon-click :size="24" aria-hidden="true" />
      <span>双击画布 自由生成节点</span>
    </div>
    <div class="aiEntry">
      <button class="aiButton" type="button" @pointerdown.stop @dblclick.stop @click.stop="startAgent">
        <icon-sparkles :size="19" aria-hidden="true" />
        <span>AI 一键生成流程</span>
      </button>
      <p>用一句话描述创意，Agent 自动搭好节点与连线</p>
    </div>
    <div class="emptyActions">
      <button
        v-for="item in actions"
        :key="item.type"
        class="emptyAction"
        type="button"
        :disabled="!availableNodes.some(node => node.type === item.type)"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="emit('create', item.type)">
        <span class="actionIcon"><component :is="getNodeIcon(item.type) ?? IconBox" :size="22" aria-hidden="true" /></span>
        <span>{{ item.label }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { IconBox, IconClick, IconSparkles } from "@tabler/icons-vue";
import { inject } from "vue";
import { getNodeIcon } from "../loadNodeComponent";

defineProps<{ availableNodes: { type: string }[] }>();
const emit = defineEmits<{ create: [type: string] }>();
// ACT: 工作区提供打开 Agent 并预填提示词的能力，避免画布和会话组件直接耦合。
const openAgentWithPrompt = inject<((prompt: string) => void) | undefined>("openAgentWithPrompt", undefined);
const agentPrompt = "帮我搭建一个创作画布，先和我确认需要的节点与流程。";
function startAgent() {
  openAgentWithPrompt?.(agentPrompt);
}
const actions = [
  { type: "remote-imageGenerationNode", label: "图片生成" },
  { type: "remote-videoGenerationNode", label: "视频生成" },
  { type: "remote-upscaleNode", label: "超分节点" },
  { type: "remote-audioGenerationNode", label: "音频生成" },
  { type: "remote-trumanMap", label: "白模预演" },
];
</script>

<style scoped lang="scss">
.canvasEmpty {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 32px;
  padding: 24px;
  pointer-events: none;
  user-select: none;

  .emptyHint {
    display: flex;
    align-items: center;
    gap: 12px;
    color: var(--el-text-color-secondary);
    font-size: 14px;
    font-weight: 500;
  }

  .aiEntry {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    pointer-events: auto;

    p {
      margin: 0;
      color: var(--el-text-color-secondary);
      font-size: 12.5px;
    }

    .aiButton {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      height: 46px;
      padding: 0 26px;
      border: 1px solid color-mix(in srgb, var(--el-color-primary) 55%, transparent);
      border-radius: 14px;
      background: color-mix(in srgb, var(--el-color-primary) 16%, var(--el-fill-color-light));
      color: var(--el-text-color-primary);
      font: inherit;
      font-size: 14.5px;
      font-weight: 650;
      cursor: pointer;
      transition: background-color 0.15s, border-color 0.15s, transform 0.15s;

      &:hover {
        background: color-mix(in srgb, var(--el-color-primary) 26%, var(--el-fill-color-light));
        border-color: var(--el-color-primary);
        transform: translateY(-1px);
      }

      &:focus-visible {
        outline: 2px solid var(--el-color-primary);
        outline-offset: 3px;
      }
    }
  }

  .emptyActions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    max-width: 100%;

    .emptyAction {
      display: flex;
      align-items: center;
      gap: 16px;
      width: 200px;
      max-width: 100%;
      min-height: 56px;
      padding: 6px 8px;
      border: 1px solid var(--el-border-color-light);
      border-radius: 16px;
      background: var(--el-fill-color-light);
      color: var(--el-text-color-primary);
      font: inherit;
      font-size: 14px;
      font-weight: 600;
      text-align: left;
      cursor: pointer;
      pointer-events: auto;
      transition: background-color 0.15s, border-color 0.15s;

      &:hover:not(:disabled) {
        background: var(--el-fill-color);
        border-color: var(--el-border-color-darker);
      }

      &:focus-visible {
        outline: 2px solid var(--el-color-primary);
        outline-offset: 3px;
      }

      &:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }

      .actionIcon {
        display: flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 40px;
        height: 40px;
        border-radius: 12px;
        background: var(--el-fill-color-darker);
      }
    }
  }
}
</style>
