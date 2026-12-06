<template>
  <el-config-provider :locale="elementLocale">
    <config-provider :globalConfig="tdesignLocale">
      <router-view v-slot="{ Component: currentComponent }">
        <transition name="el-fade-in" mode="out-in">
          <component :is="currentComponent" />
        </transition>
      </router-view>
      <generationCostDialog v-if="costPrompt" :key="costPrompt.key" :modelValue="true" v-bind="costPrompt.props"
        @update:modelValue="costPrompt.setVisible" @confirm="costPrompt.confirm" />
      <transition name="repairToast">
        <div v-if="repairSuggest" class="repairSuggest" role="status">
          <span class="repairIcon"><icon-tool :size="18" aria-hidden="true" /></span>
          <div class="repairBody">
            <b>这次生成没有完成</b>
            <p>可能是模型接入配置不一致。运行一次只读体检，不会提交生成任务，也不消耗额度。</p>
            <div class="repairActions">
              <button type="button" class="repairPrimary" @click="openRepairFromSuggest">开始体检</button>
              <button type="button" class="repairGhost" @click="repairSuggest = undefined">忽略</button>
            </div>
          </div>
          <button type="button" class="repairClose" aria-label="关闭提示" @click="repairSuggest = undefined">×</button>
        </div>
      </transition>
      <component :is="repairAssistant" v-model="repairVisible" :target="repairTarget" :errorMessage="repairError" :errorStatus="repairErrorStatus" />
      <loadingPage v-model:visible="workspaceStore.projectLoadingVisible" v-model:drawn="workspaceStore.projectLoadingDrawn" :active="workspaceStore.projectLoading" />
      <ffmpegRequired v-if="currentUser?.role !== 'user'" />
      <desktopQuit v-if="actualPlatform.isDesktop" />
      <updateBox
        v-if="updateBoxBuild && !installFailure"
        v-model="updateBoxVisible"
        :version="updateBoxBuild.version"
        :buildCode="updateBoxBuild.hash"
        @dismiss="rememberUpdateBox" />
      <el-dialog v-if="installFailure" v-model="installFailureVisible" title="更新未成功" width="min(520px, 92vw)" alignCenter appendToBody :closeOnClickModal="false">
        <div v-if="installFailure" class="installFailureContent">
          <p class="failureMessage">{{ installFailure.message }}</p>
          <dl class="failureVersions">
            <div>
              <dt>当前运行版本</dt>
              <dd><strong>{{ installFailure.currentVersion ? `v${installFailure.currentVersion}` : "未知版本" }}</strong><code>{{ installFailure.currentHash || "构建标识未知" }}</code></dd>
            </div>
            <div>
              <dt>本次更新目标</dt>
              <dd><strong>{{ installFailure.targetVersion ? `v${installFailure.targetVersion}` : "未知版本" }}</strong><code>{{ installFailure.targetHash || "构建标识未知" }}</code></dd>
            </div>
          </dl>
          <p class="failureHint">请从 AICCI 官网下载当前系统的完整安装包，关闭客户端后安装到原目录。</p>
        </div>
        <template #footer>
          <communitySupport />
          <el-button @click="installFailureVisible = false">稍后</el-button>
          <el-button tag="a" href="https://api.lolol1010.icu" target="_blank" rel="noopener noreferrer">前往官网</el-button>
          <el-button tag="a" type="primary" :href="installFailure.downloadUrl" target="_blank" rel="noopener noreferrer">前往下载页</el-button>
        </template>
      </el-dialog>
    </config-provider>
  </el-config-provider>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, shallowRef, watch, watchEffect, type Component } from "vue";
import { useZIndex } from "element-plus";
import { IconTool } from "@tabler/icons-vue";
import type { RepairTarget } from "@/lib/repair";
import { elementLocales } from "@toonflow/i18n/elementPlus";
import { ConfigProvider, type GlobalConfigProvider } from "tdesign-vue-next";
import tdesignZhCn from "tdesign-vue-next/es/locale/zh_CN";
import tdesignZhTw from "tdesign-vue-next/es/locale/zh_TW";
import tdesignEn from "tdesign-vue-next/es/locale/en_US";
import tdesignJa from "tdesign-vue-next/es/locale/ja_JP";
import tdesignRu from "tdesign-vue-next/es/locale/ru_RU";
import tdesignKo from "tdesign-vue-next/es/locale/ko_KR";
import tdesignAr from "tdesign-vue-next/es/locale/ar_KW";
import { locale } from "@toonflow/i18n/vue";
import type { updateSnapshot } from "@toonflow/server/desktop";
import { chatLocale } from "@/lib/i18n";
import { registerAppearance } from "@/lib/appearance";
import { actualPlatform, isMobile } from "@/lib/platform";
import { uiSettings } from "@/stores/settings";
import { desktopUpdateSnapshot, stopDesktopUpdateObservation } from "@/stores/desktopUpdate";
import { useWorkspaceStore } from "@/stores/workspace";
import { currentUser } from "@/stores/multiTenant";
import loadingPage from "@/components/loadingPage.vue";
import generationCostDialog from "@/components/generationCostDialog.vue";
import { useMediaCostReminder } from "@/lib/mediaCostReminder";
import { useMcpControl } from "@/lib/mcpControl";
import ffmpegRequired from "@/components/settings/ffmpegRequired.vue";
import desktopQuit from "@/components/desktopQuit.vue";
import communitySupport from "@/components/communitySupport.vue";
import updateBox from "@/components/updateBox/index.vue";
import { useUpdateBox } from "@/components/updateBox/useUpdateBox";
import "element-plus/theme-chalk/dark/css-vars.css";

if (currentUser.value?.role !== "user") useMcpControl();
const workspaceStore = useWorkspaceStore();
const costPrompt = useMediaCostReminder();

// ACT: TDesign 缺少的语言使用英语基底，聊天控件由应用字典补齐。
const tdesignLocales = {
  "zh-CN": tdesignZhCn, "zh-TW": tdesignZhTw, en: tdesignEn, ja: tdesignJa, ru: tdesignRu, vi: tdesignEn, th: tdesignEn, ko: tdesignKo, hi: tdesignEn,
  id: tdesignEn, ms: tdesignEn, fil: tdesignEn, bn: tdesignEn, ur: tdesignEn, ta: tdesignEn, te: tdesignEn, mr: tdesignEn, pa: tdesignEn, ar: tdesignAr, fa: tdesignEn, tr: tdesignEn, pt: tdesignEn,
};
const elementLocale = computed(() => elementLocales[locale.value]);
// ACT: TDesign 自带语言包声明为 readonly，而 ConfigProvider 的只读使用接口声明为可写。
const tdesignLocale = computed(() => ({ ...tdesignLocales[locale.value], chat: chatLocale.value }) as unknown as GlobalConfigProvider);

const { updateBoxVisible, updateBoxBuild, showUpdateBox, rememberUpdateBox } = useUpdateBox();
const installFailureVisible = ref(false);
const installFailure = shallowRef<updateSnapshot["installFailure"]>();
const shownInstallAttempts = new Set<string>();

watch(desktopUpdateSnapshot, snapshot => {
  if (!actualPlatform.isDesktop || !snapshot) return;
  if (snapshot.installFailure) {
    installFailure.value = snapshot.installFailure;
    updateBoxVisible.value = false;
    const attemptId = snapshot.installFailure.attemptId;
    if (shownInstallAttempts.has(attemptId)) return;
    shownInstallAttempts.add(attemptId);
    // ACT: 同一 WebView 刷新后仍不重复提醒；退出客户端后新会话可再次提醒。
    try {
      const key = `desktopUpdateFailure:${attemptId}`;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch { /* 存储不可用时仍按当前页面去重。 */ }
    installFailureVisible.value = true;
    return;
  }
  if (!snapshot.version || !snapshot.hash || snapshot.channel === "dev") return;
  if (installFailure.value) {
    if (snapshot.error || snapshot.updating || snapshot.version !== installFailure.value.targetVersion || snapshot.hash !== installFailure.value.targetHash) return;
    installFailure.value = undefined;
    installFailureVisible.value = false;
  }
  showUpdateBox(snapshot.version, snapshot.hash);
}, { immediate: true });

function preventPageZoom(event: WheelEvent) {
  if (event.ctrlKey || event.metaKey) event.preventDefault();
}
function preventPageZoomShortcut(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && ["+", "=", "-", "0"].includes(event.key)) event.preventDefault();
}
// 仅取消浏览器默认缩放，继续传递事件供 Vue Flow 缩放画布。
window.addEventListener("wheel", preventPageZoom, { capture: true, passive: false });
// 画布在捕获阶段先处理自己的快捷键，再在冒泡阶段取消浏览器缩放。
window.addEventListener("keydown", preventPageZoomShortcut);

// ACT: 生成失败时由 http 层广播，这里只显示一条可忽略的提示条，
// 不强制弹窗打断操作；用户主动点击才打开修复助手并开始零成本诊断。
type RepairSuggestDetail = { message: string; status?: number; target: RepairTarget };
const repairSuggest = ref<RepairSuggestDetail>();
const repairVisible = ref(false);
const repairTarget = ref<RepairTarget>();
const repairError = ref("");
const repairErrorStatus = ref<number>();
const repairAssistant = shallowRef<Component>();

function onRepairSuggest(event: Event) {
  const detail = (event as CustomEvent<RepairSuggestDetail>).detail;
  if (!detail?.target) return;
  repairSuggest.value = detail;
}

function openRepairFromSuggest() {
  const suggest = repairSuggest.value;
  if (!suggest) return;
  repairTarget.value = suggest.target;
  repairError.value = suggest.message;
  repairErrorStatus.value = suggest.status;
  repairAssistant.value ??= defineAsyncComponent(() => import("@/components/repair/repairAssistant.vue"));
  repairVisible.value = true;
  repairSuggest.value = undefined;
}

window.addEventListener("toonflow:repair-suggest", onRepairSuggest);
onBeforeUnmount(() => {
  stopDesktopUpdateObservation();
  window.removeEventListener("wheel", preventPageZoom, true);
  window.removeEventListener("keydown", preventPageZoomShortcut);
  window.removeEventListener("toonflow:repair-suggest", onRepairSuggest);
});

const { currentZIndex } = useZIndex();
watchEffect(() => document.documentElement.style.setProperty("--markdown-tooltip-z-index", String(currentZIndex.value + 1)));

watchEffect(() => {
  if (!isMobile) return;
  const scale = uiSettings.value.mobileScale / 100;
  // ACT: 移动端视口比例由设置统一控制，避免输入聚焦自动放大后无法还原；画布仍由 Vue Flow 缩放。
  document.querySelector('meta[name="viewport"]')?.setAttribute("content", `width=device-width, initial-scale=${scale}, minimum-scale=${scale}, maximum-scale=${scale}, user-scalable=no`);
});

onBeforeUnmount(registerAppearance());
</script>

<style lang="scss">
html {
  --canvasGridBackground: var(--el-bg-color);
  background-color: var(--el-bg-color);
  color: var(--el-text-color-primary);

  &[theme-mode="light"] {
    --canvasGridBackground: var(--el-bg-color-page);
  }
}

.installFailureContent {
  .failureMessage {
    margin: 0;
    max-height: 160px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--el-color-danger);
    line-height: 1.7;
  }

  .failureVersions {
    margin: 20px 0;
    padding: 14px;
    display: grid;
    gap: 16px;
    border-radius: var(--ui-radius);
    background: var(--el-fill-color-light);

    > div {
      dt { margin-bottom: 6px; color: var(--el-text-color-secondary); }
      dd {
        margin: 0;
        display: flex;
        flex-direction: column;
        gap: 5px;
        code { font-size: 12px; overflow-wrap: anywhere; }
      }
    }
  }

  .failureHint { margin: 0; line-height: 1.7; }
}

// ACT: RTL 只改变界面阅读方向，画布坐标、代码和技术值保留从左到右。
.vue-flow,
pre,
code,
input[type="url"],
input[type="email"],
input[type="password"],
input[type="number"],
input[inputmode="numeric"],
input[inputmode="decimal"],
.projectPath,
.locationPath {
  direction: ltr;
  unicode-bidi: isolate;
}

// 主题切换圆形扩散动效，坐标由触发点写入 --themeX/--themeY/--themeR。
::view-transition-old(root),
::view-transition-new(root) {
  animation: none;
  mix-blend-mode: normal;
}

::view-transition-new(root) {
  animation: themeReveal 0.4s ease-in forwards;
}

@keyframes themeReveal {
  from {
    clip-path: circle(0 at var(--themeX) var(--themeY));
  }
  to {
    clip-path: circle(var(--themeR) at var(--themeX) var(--themeY));
  }
}

.vue-flow {
  --vf-node-bg: var(--el-bg-color-overlay);
  --vf-node-text: var(--el-text-color-primary);
  --vf-node-color: var(--el-border-color-darker);
  --vf-connection-path: var(--el-text-color-secondary);
  --vf-handle: var(--el-text-color-secondary);

  .vue-flow__background { background-color: var(--canvasGridBackground); }

  html[theme-mode="light"] & {
    .vue-flow__node {
      .contentCard,
      .groupNode {
        border-color: color-mix(in srgb, var(--el-text-color-regular) 70%, var(--el-border-color));

        &.selected {
          border-color: color-mix(in srgb, var(--el-color-primary) 40%, var(--el-text-color-primary));
          outline: 1px solid var(--el-color-primary);
        }
      }

      .groupLabel { color: var(--el-text-color-regular); }
    }
  }

  .vue-flow__minimap {
    background-color: var(--el-bg-color);
  }
}

// ACT: 生成失败提示卡。固定右下角，可忽略，不遮挡画布操作。
.repairSuggest {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 3000;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: min(400px, calc(100vw - 32px));
  padding: 14px;
  border-radius: 16px;
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 22%, var(--el-border-color-lighter));
  background: color-mix(in srgb, var(--el-bg-color-overlay) 96%, transparent);
  box-shadow: 0 18px 50px color-mix(in srgb, #000 16%, transparent);
  backdrop-filter: blur(14px);

  /* ACT: 顶部渐变色条用伪元素，避免额外 DOM。 */
  &::before {
    content: "";
    position: absolute;
    inset: 0 0 auto;
    height: 3px;
    border-radius: 16px 16px 0 0;
    background: linear-gradient(90deg, var(--el-color-primary), color-mix(in srgb, var(--el-color-primary) 40%, transparent));
  }

  .repairIcon {
    display: grid;
    place-items: center;
    flex: 0 0 36px;
    width: 36px;
    height: 36px;
    border-radius: 11px;
    color: #fff;
    background: linear-gradient(135deg, var(--el-color-primary), color-mix(in srgb, var(--el-color-primary) 55%, #0b1020));
    box-shadow: 0 6px 16px color-mix(in srgb, var(--el-color-primary) 28%, transparent);
  }

  .repairBody {
    flex: 1;
    min-width: 0;

    b { display: block; font-size: 13px; }
    p { margin: 4px 0 10px; font-size: 11px; line-height: 1.65; color: var(--el-text-color-secondary); }
  }

  .repairActions {
    display: flex;
    gap: 8px;

    button {
      border-radius: 8px;
      font-size: 11px;
      cursor: pointer;
      padding: 5px 12px;
    }

    .repairPrimary {
      border: 0;
      color: #fff;
      background: var(--el-color-primary);
      box-shadow: 0 4px 12px color-mix(in srgb, var(--el-color-primary) 26%, transparent);

      &:hover { background: var(--el-color-primary-dark-2); }
    }

    .repairGhost {
      border: 1px solid var(--el-border-color-lighter);
      background: transparent;
      color: var(--el-text-color-secondary);

      &:hover { background: var(--el-fill-color-lighter); }
    }
  }

  .repairClose {
    flex: 0 0 22px;
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--el-text-color-placeholder);
    font-size: 15px;
    line-height: 1;
    cursor: pointer;

    &:hover { background: var(--el-fill-color-lighter); color: var(--el-text-color-regular); }
  }
}

.repairToast-enter-active,
.repairToast-leave-active { transition: opacity 0.22s ease, transform 0.22s ease; }
.repairToast-enter-from,
.repairToast-leave-to { opacity: 0; transform: translateY(10px) scale(0.98); }
</style>
