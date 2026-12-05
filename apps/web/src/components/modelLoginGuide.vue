<template>
  <div class="modelLoginGuide">
    <template v-if="hasApiKey">
      <span>API 密钥已配置，但暂时没有获取到可用模型。多数情况是密钥所属分组未开通模型权限，或目录还没同步。</span>
      <div class="guideActions">
        <el-button type="primary" size="small" :loading="retrying" @click.stop="retry">重新同步</el-button>
        <el-button size="small" @click.stop="openSettings">检查密钥</el-button>
      </div>
    </template>
    <template v-else>
      <span>登录 AICCI 后即可使用官方模型，也可以直接在设置里填写 API Key。</span>
      <div class="guideActions">
        <el-button type="primary" size="small" @click.stop="openLogin">前往登录</el-button>
        <el-button size="small" @click.stop="openSettings">填写 API Key</el-button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { inject, ref } from "vue";
import { ElMessage } from "element-plus";
import { resyncAicciModels } from "@/stores/settings";

defineProps<{ hasApiKey?: boolean }>();
const emit = defineEmits<{ login: [] }>();
const openSettingsPanel = inject<(id: string) => void>("openSettingsPanel");
const retrying = ref(false);

function openLogin() {
  emit("login");
  openSettingsPanel?.("account");
}

function openSettings() {
  emit("login");
  openSettingsPanel?.("credential");
}

async function retry() {
  if (retrying.value) return;
  retrying.value = true;
  try {
    // ACT: 让服务端重新拉取上游目录，再清空本地缓存重读，确保新模型立刻可见。
    const result = await resyncAicciModels();
    ElMessage.success(`已同步 ${result.total} 个模型`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "同步失败，请检查密钥与网络");
  } finally {
    retrying.value = false;
  }
}
</script>

<style lang="scss" scoped>
.modelLoginGuide {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 16px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 1.5;
  text-align: center;
  white-space: normal;
}

.guideActions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: center;
}
</style>
