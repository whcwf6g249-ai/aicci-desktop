<template>
  <section v-if="featured" class="supportCard" aria-label="AICCI 官方 QQ 群与客服">
    <span class="supportIcon"><icon-messages :size="26" aria-hidden="true" /></span>
    <div class="supportText">
      <strong>AICCI 官方 QQ 群</strong>
      <div class="supportNumber"><span>{{ communityGroupNumber }}</span><small>{{ communityGroupName }}</small></div>
      <p>更新通知、使用答疑和问题反馈，扫码进群找客服。</p>
    </div>
    <div class="supportActions">
      <el-button type="primary" @click="visible = true">扫码加群</el-button>
      <el-button plain @click="copyNumber">复制群号</el-button>
    </div>
  </section>
  <el-button v-else link type="primary" @click="visible = true">扫码找客服</el-button>
  <el-dialog v-model="visible" title="AICCI 官方 QQ 群" width="min(400px, calc(100vw - 24px))" appendToBody destroyOnClose>
    <div class="supportDialog">
      <p>{{ communityGroupName }} · <strong>{{ communityGroupNumber }}</strong></p>
      <img :src="communityQr" :alt="`扫描二维码加入 ${communityGroupName}，群号 ${communityGroupNumber}`" width="1151" height="2048" />
      <p>用 QQ 扫码或搜索群号，进群后可咨询客服。</p>
    </div>
    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <el-button type="primary" @click="copyNumber">复制群号</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { ElMessage } from "element-plus";
import { communityGroupName, communityGroupNumber } from "@toonflow/assets/community";
import communityQr from "@toonflow/assets/communityQr.jpg";
import { writeClipboardText } from "@/lib/clipboard";

defineProps<{ featured?: boolean }>();

const visible = ref(false);

async function copyNumber() {
  try {
    await writeClipboardText(communityGroupNumber);
    ElMessage.success("已复制 QQ 群号");
  } catch {
    ElMessage.info(`请手动复制群号 ${communityGroupNumber}`);
  }
}
</script>

<style scoped>
.supportCard {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  padding: 16px 20px;
  border: 1px solid var(--el-color-primary-light-5);
  border-radius: var(--ui-radius);
  background: var(--el-color-primary-light-9);
  color: var(--el-text-color-primary);
}
.supportIcon {
  display: grid;
  flex: none;
  width: 48px;
  height: 48px;
  place-items: center;
  border-radius: var(--ui-radius);
  background: var(--el-color-primary);
  color: #fff;
}
.supportText { flex: 1 1 245px; min-width: 0; }
.supportText strong { font-size: 15px; }
.supportNumber { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px 10px; margin-top: 3px; }
.supportNumber span { user-select: text; font-size: clamp(20px, 4vw, 26px); font-weight: 720; font-variant-numeric: tabular-nums; }
.supportNumber small, .supportText p { color: var(--el-text-color-regular); }
.supportText p { margin: 5px 0 0; font-size: 13px; line-height: 1.5; }
.supportActions { display: flex; flex-wrap: wrap; gap: 8px; }
.supportActions :deep(.el-button + .el-button) { margin-left: 0; }
.supportDialog { display: grid; justify-items: center; gap: 12px; text-align: center; }
.supportDialog img { display: block; width: min(100%, 315px); max-height: min(64vh, 560px); height: auto; object-fit: contain; background: white; }
.supportDialog p { margin: 0; }
.supportDialog strong { user-select: text; }
@media (max-width: 560px) {
  .supportCard { gap: 12px; padding: 14px; }
  .supportText { flex-basis: calc(100% - 60px); }
  .supportActions { width: 100%; }
}
</style>
