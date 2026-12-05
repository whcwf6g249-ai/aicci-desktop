<template>
  <div class="codingPage">
    <codingWorkbench
      kind="claude"
      title="Claude Code"
      mark="CC"
      accent="#C96442"
      endpoint="/api/claudeCode"
      kicker="Anthropic · 本地执行"
      headline="把项目交给 Claude Code"
      description="它会在当前工作区里读代码、改文件、跑命令。适合梳理结构、修构建错误、落地一个完整的小改动。"
      placeholder="描述你想完成的任务，例如：修复类型报错并补上缺失的边界处理。"
      disclaimer="所有操作都在本机工作区执行，模型调用按实际用量计费。"
      :model-pattern="/claude|sonnet|opus|haiku/i"
      :normalize="normalizeClaude" />
  </div>
</template>

<script setup lang="ts">
import codingWorkbench from "@/components/coding/CodingWorkbench.vue";
import { normalizeClaude } from "@/lib/codingStream";
</script>

<style scoped>
.codingPage { height: 100svh; min-height: 0; }
</style>
