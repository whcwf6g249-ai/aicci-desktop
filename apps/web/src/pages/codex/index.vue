<template>
  <div class="codingPage">
    <codingWorkbench
      kind="codex"
      title="Codex"
      endpoint="/api/codex"
      headline="从一个改动开始"
      description="描述预期结果，Codex 会在当前工作区读代码、修改文件并执行验证。 "
      placeholder="描述你想完成的任务，例如：跑一遍构建，定位失败原因并直接修复。"
      :modelPattern="/codex|gpt|o[34]|sonnet|claude/i"
      :normalize="normalizeCodex" />
  </div>
</template>

<script setup lang="ts">
import codingWorkbench from "@/components/coding/codingWorkbench.vue";
import { normalizeCodex } from "@/lib/codingStream";
</script>

<style scoped>
.codingPage { height: 100svh; min-height: 0; }
</style>
