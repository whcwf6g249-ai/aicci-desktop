<template>
  <div class="homeAccount" :class="{ collapsed }">
    <el-dropdown class="accountDropdown" trigger="click" placement="top-start" popperClass="homeAccountMenu" @command="handleCommand">
      <button class="accountTrigger" type="button" :aria-label="keyConfigured ? '本地模式，已配置密钥' : '本地模式，未配置密钥'" :title="keyConfigured ? '本地模式 · 已配置密钥' : '本地模式 · 未配置密钥'" aria-haspopup="menu">
        <span class="accountInfo">
          <span class="accountName">{{ keyConfigured ? "本地版 · 已连接" : "本地版 · 未配置密钥" }}</span>
          <span v-if="hasBalanceToken" class="accountBalance" :title="balanceTip" @click.stop="refreshBalance">
            <span class="balanceDot" :class="{ err: !!balanceError }" />
            <span class="balanceText">{{ balanceLoading && !balanceInfo ? "查询中…" : balanceInfo ? formatBalance(balanceInfo) : (balanceError ? "点击重试" : "点击查询余额") }}</span>
          </span>
        </span>
        <icon-chevron-up class="accountChevron" :size="14" aria-hidden="true" />
      </button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item class="accountMenuItem" :icon="IconKey" command="credential">API 密钥</el-dropdown-item>
          <el-dropdown-item class="accountMenuItem" :icon="IconSettings" command="settings">设置</el-dropdown-item>
          <el-dropdown-item v-if="!publicWeb" class="accountMenuItem" :class="{ connected: deviceHubEnabled || mobileConnection.online === true }" command="deviceLink" :icon="deviceHubEnabled || mobileConnection.mode === 'remote' ? IconDeviceDesktop : IconQrcode">
            <span>{{ mobileConnectionLabel }}</span>
          </el-dropdown-item>
          <el-dropdown-item v-if="!publicWeb" class="accountMenuItem" :icon="IconRefresh" command="checkUpdate">
            {{ hasDesktopUpdate ? "发现新版本" : "检查更新" }}
          </el-dropdown-item>
          <el-dropdown-item class="accountMenuItem" :icon="IconInfoCircle" command="about">关于</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <el-badge v-if="updateDownloading || hasDesktopUpdate" class="updateBadge" isDot :hidden="updateDownloading">
      <el-button v-if="updateDownloading" class="updateButton" type="primary" plain size="small" loading title="正在下载" aria-label="正在下载" @click="emit('openUpdate')">
        <span class="updateLabel">{{ updatePercentage === undefined ? "正在下载" : `${updatePercentage}%` }}</span>
      </el-button>
      <el-button v-else class="updateButton" type="primary" plain size="small" :icon="IconDownload" title="发现新版本" aria-label="发现新版本" @click="emit('openUpdate')"><span class="updateLabel">新版</span></el-button>
    </el-badge>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from "vue";
import { IconDeviceDesktop, IconDownload, IconInfoCircle, IconKey, IconQrcode, IconRefresh, IconSettings } from "@tabler/icons-vue";
import { settings } from "@/stores/settings";
import { balanceError, balanceInfo, balanceLoading, formatBalance, fetchBalance, hasBalanceToken } from "@/stores/balance";
import { publicWeb } from "@/stores/multiTenant";
import { desktopUpdateAction, desktopUpdateSnapshot, hasDesktopUpdate } from "@/stores/desktopUpdate";
import { deviceHubEnabled, mobileConnection, mobileConnectionLabel } from "@/lib/mobile";

defineProps<{ collapsed: boolean }>();
const emit = defineEmits<{ openSettings: []; openAccount: []; openUpdate: []; checkUpdate: []; openDeviceLink: [] }>();

// ACT: 纯本地版没有账号体系，入口只反映统一密钥是否就绪。
const keyConfigured = computed(() => typeof settings.value.aicciApiKey === "string" && settings.value.aicciApiKey.trim().length > 0);

const balanceTip = computed(() => balanceInfo.value
  ? `余额 ${formatBalance(balanceInfo.value)}${balanceInfo.value.group ? ` · 分组 ${balanceInfo.value.group}` : ""} · 点击刷新`
  : "点击查询当前账户余额");

function refreshBalance() {
  if (balanceLoading.value) return;
  void fetchBalance().catch(() => {});
}

// ACT: 有余额令牌时进入首页自动查一次余额；查询为只读 GET，不消耗额度。
onMounted(() => { if (hasBalanceToken.value && !balanceInfo.value) refreshBalance(); });
const updateDownloading = computed(() => desktopUpdateAction.value === "download"
  || (!!desktopUpdateSnapshot.value?.updating && !desktopUpdateSnapshot.value.updateReady));
const updatePercentage = computed(() => {
  const progress = desktopUpdateSnapshot.value?.updateProgress;
  return progress?.total ? Math.min(100, Math.floor(progress.received / progress.total * 100)) : undefined;
});

function handleCommand(command: string) {
  if (command === "credential") emit("openAccount");
  if (command === "settings") emit("openSettings");
  if (command === "deviceLink") emit("openDeviceLink");
  if (command === "checkUpdate") emit("checkUpdate");
  if (command === "about") emit("openUpdate");
}
</script>

<style lang="scss" scoped>
.homeAccount {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;

  .accountDropdown { flex: 1; min-width: 0; }

  .accountTrigger {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-width: 0;
    min-height: 48px;
    padding: 8px;
    border: 0;
    border-radius: var(--ui-radius);
    background: transparent;
    color: var(--el-text-color-primary);
    font: inherit;
    font-size: 13px;
    text-align: start;
    cursor: pointer;

    .accountInfo {
      display: grid;
      flex: 1;
      min-width: 0;
      gap: 4px;

      .accountName { min-width: 0; overflow: hidden; font-size: 14px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
      .accountBalance {
        display: flex; align-items: center; gap: 6px; min-width: 0;
        color: var(--el-text-color-secondary); font-size: 12px; font-variant-numeric: tabular-nums;
        cursor: pointer; transition: color .15s;
        &:hover { color: var(--el-color-primary); }
        .balanceDot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--el-color-success); }
        .balanceDot.err { background: var(--el-color-danger); }
        .balanceText { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      }
    }
    .accountChevron, .moreIcon { flex-shrink: 0; color: var(--el-text-color-secondary); }
    .moreLabel { color: var(--el-text-color-regular); font-size: 14px; }
    &:hover { background: var(--el-fill-color-light); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
  }

  .updateBadge {
    flex-shrink: 0;

    .updateButton { min-height: 32px; margin: 0; padding-inline: 8px; }
  }

  &.collapsed {
    flex-direction: column;

    .accountDropdown { width: 100%; }
    .accountTrigger {
      justify-content: center;
      min-height: 42px;
      padding: 0;
      .accountInfo, .moreLabel { display: none; }
    }
    .updateLabel { display: none; }
    .updateBadge .updateButton { width: 42px; min-height: 36px; padding: 0; :deep(.el-icon + span) { margin-left: 0; } }
  }

  @media (max-width: 900px) {
    flex-direction: column;

    .accountDropdown { width: 100%; }
    .accountTrigger {
      justify-content: center;
      min-height: 42px;
      padding: 0;
      .accountInfo, .moreLabel { display: none; }
    }
    .updateLabel { display: none; }
    .updateBadge .updateButton { width: 42px; min-height: 36px; padding: 0; :deep(.el-icon + span) { margin-left: 0; } }
  }
}
</style>

<style lang="scss">
.homeAccountMenu {
  min-width: 216px;
  max-width: calc(100vw - 24px);

  .el-dropdown-menu { padding: 6px; }

  .accountMenuItem {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 42px;
    padding: 8px 12px;
    border-radius: var(--ui-radius);
    font-size: 14px;

    > .el-icon { margin-right: 0; }
    &.connected { color: var(--el-color-success); }
  }
}
</style>
