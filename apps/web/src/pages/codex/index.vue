<template>
  <div class="codingPage">
    <codingWorkbench
      kind="codex"
      title="Codex"
      mark="CX"
      accent="#0F9D76"
      endpoint="/api/codex"
      kicker="OpenAI · 本地执行"
      headline="让 Codex 直接动手"
      description="内置 Codex 会在工作区里执行多步任务：读文件、改代码、跑命令，并把每一步过程摊开给你看。"
      placeholder="描述你想完成的任务，例如：跑一遍构建，定位失败原因并直接修复。"
      disclaimer="Codex 使用 Responses 协议连接 AICCI 网关，按实际 token 计费。"
      :model-pattern="/codex|gpt|o[34]|sonnet|claude/i"
      :normalize="normalizeCodex" />
  </div>
</template>

<script setup lang="ts">
import codingWorkbench from "@/components/coding/CodingWorkbench.vue";
import { normalizeCodex } from "@/lib/codingStream";
</script>

<style scoped>
.codingPage { height: 100svh; min-height: 0; }
</style>
