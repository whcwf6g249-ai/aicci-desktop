<template>
  <div class="codingPage">
    <codingWorkbench
      kind="claude"
      title="Claude Code"
      endpoint="/api/claudeCode"
      headline="想先理清哪一部分？"
      description="从项目结构、报错或一个具体想法开始，在对话里逐步处理。"
      placeholder="描述你想完成的任务，例如：修复类型报错并补上缺失的边界处理。"
      :modelPattern="/claude|sonnet|opus|haiku/i"
      :normalize="normalizeClaude" />
  </div>
</template>

<script setup lang="ts">
import codingWorkbench from "@/components/coding/codingWorkbench.vue";
import { normalizeClaude } from "@/lib/codingStream";
</script>

<style scoped>
.codingPage { height: 100svh; min-height: 0; }
</style>
