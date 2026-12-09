<template>
  <div class="credential">
    <section class="settingSection" aria-labelledby="apiKeyTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="apiKeyTitle">统一 API 密钥</h3>
          <p class="description">填写一次即可驱动全部模型。单独在供应商里填过密钥的，仍以单独填写的为准。</p>
        </div>
        <el-tag :type="configured ? 'success' : 'info'" size="small" disable-transitions>{{ configured ? "已配置" : "未配置" }}</el-tag>
      </div>
      <div class="keyRow">
        <el-input
          v-model="draft"
          type="password"
          show-password
          clearable
          spellcheck="false"
          autocomplete="off"
          placeholder="sk-..."
          aria-label="统一 API 密钥"
          :disabled="saving"
          @keyup.enter="save" />
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
        <el-button :loading="verifying" @click="verify">验证</el-button>
        <el-button v-if="configured" :loading="resyncing" @click="resync">重新同步</el-button>
      </div>
      <p v-if="verifySummary" class="hint">
        上次验证：共 {{ verifySummary.total }} 个模型（文本 {{ verifySummary.chat }} · 图像 {{ verifySummary.image }} · 视频 {{ verifySummary.video }} · 音乐 {{ verifySummary.music }}）
      </p>
      <el-alert v-if="configured && overriding" class="override" type="warning" :closable="false" show-icon
        title="供应商单独密钥正在覆盖统一密钥">
        <p class="overrideLine">文本模型：{{ aicciTextKey ? maskKey(aicciTextKey) : "未设置" }} · 媒体模型：{{ aicciMediaKey ? maskKey(aicciMediaKey) : "未设置" }}</p>
        <p class="overrideLine">生成时会优先使用上面的独立密钥，统一密钥（{{ maskKey(saved) }}）不会生效，余额与权限也属于那把独立密钥。</p>
        <el-button size="small" type="warning" plain :loading="clearing" @click="clearOverrides">清除独立密钥，改用统一密钥</el-button>
      </el-alert>
      <p v-else-if="configured" class="hint effectiveLine">当前生效：统一密钥 {{ maskKey(saved) }}</p>
      <p class="hint">密钥仅保存在本机 <code>data/settings.json</code>，不会上传到任何服务器。</p>
    </section>

    <section class="settingSection balanceSection" aria-labelledby="balanceTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="balanceTitle">账户余额</h3>
          <p class="description">余额查询需单独令牌：在 API 站控制台「安全设置」创建 access token 后填入（与 sk- 生成密钥不同）。</p>
        </div>
        <el-tag :type="balanceSaved ? 'success' : 'info'" size="small" disable-transitions>{{ balanceSaved ? "已配置" : "未配置" }}</el-tag>
      </div>
      <div class="keyRow">
        <el-input
          v-model="balanceDraft"
          type="password"
          show-password
          clearable
          spellcheck="false"
          autocomplete="off"
          placeholder="余额查询 access token"
          aria-label="余额查询令牌"
          :disabled="balanceSaving"
          @keyup.enter="saveBalance" />
        <el-button type="primary" :loading="balanceSaving" @click="saveBalance">保存</el-button>
        <el-button :loading="balanceLoading" :disabled="!balanceSaved && !balanceDraft.trim()" @click="queryBalance">查询余额</el-button>
      </div>
      <div v-if="balance || balanceError" class="balanceCard" :class="{ error: balanceError }">
        <template v-if="balance">
          <div class="balanceMain">
            <span class="balanceLabel">当前余额</span>
            <strong class="balanceValue">{{ formatBalance(balance) }}</strong>
          </div>
          <div class="balanceMeta">
            <span>已用 {{ formatBalance({ ...balance, balance: balance.used }) }}</span>
            <span v-if="balance.group">分组 {{ balance.group }}</span>
            <span v-if="updatedAtText">更新于 {{ updatedAtText }}</span>
          </div>
        </template>
        <span v-else class="balanceErr">{{ balanceError }}</span>
      </div>
      <p class="hint">查询为只读请求，不消耗额度。令牌仅保存在本机，不会上传。</p>
    </section>

    <section class="settingSection" aria-labelledby="scopeTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="scopeTitle">生效范围</h3>
          <p class="description">以下能力共用这一份密钥，无需重复配置。</p>
        </div>
      </div>
      <ul class="scope">
        <li><span>文本模型</span><em>{{ textModelCount }} 个模型</em></li>
        <li><span>图像模型</span><em>11 个模型</em></li>
        <li><span>视频模型</span><em>32 个模型</em></li>
        <li><span>语音与音乐</span><em>IndexTTS 2 · Suno</em></li>
        <li><span>内置 Claude Code</span><em>Anthropic 兼容端点</em></li>
      </ul>
    </section>

    <section class="settingSection" aria-labelledby="endpointTitle">
      <div class="settingHeader">
        <div class="settingInfo">
          <h3 id="endpointTitle">接入端点</h3>
          <p class="description">如需更换网关地址，可通过环境变量 <code>TOONFLOW_AICCI_BASE_URL</code> 覆盖。</p>
        </div>
      </div>
      <div class="endpoint">
        <code>https://api.lolol1010.icu</code>
        <el-button link type="primary" tag="a" href="https://api.lolol1010.icu/docs/" target="_blank" rel="noopener noreferrer">查看接口文档</el-button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watchEffect } from "vue";
import { ElMessage } from "element-plus";
import { refreshModelChoices, resyncAicciModels, saveSettings, settings } from "@/stores/settings";
import {
  balanceError, balanceInfo, balanceLoading, balanceToken, balanceUpdatedAt,
  fetchBalance, formatBalance, saveBalanceToken,
} from "@/stores/balance";
import { invalidateNodeModels } from "@toonflow/nodes-scaffold/nodeAi";
import http from "@/lib/http";

const draft = ref("");
const saving = ref(false);
const verifying = ref(false);
const resyncing = ref(false);

// 余额查询令牌（独立于 sk- 生成密钥）
const balanceDraft = ref("");
const balanceSaving = ref(false);
const balance = computed(() => balanceInfo.value);
const balanceSaved = computed(() => balanceToken.value.length > 0);
const updatedAtText = computed(() => balanceUpdatedAt.value
  ? new Date(balanceUpdatedAt.value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
  : "");

watchEffect(() => { if (!balanceSaving.value) balanceDraft.value = balanceToken.value; });

async function saveBalance() {
  if (balanceSaving.value) return;
  balanceSaving.value = true;
  try {
    const token = balanceDraft.value.trim();
    await saveBalanceToken(token);
    ElMessage.success(token ? "余额查询令牌已保存" : "已清空余额查询令牌");
    if (token) await fetchBalance(token).catch(() => {});
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "保存失败");
  } finally {
    balanceSaving.value = false;
  }
}

async function queryBalance() {
  if (balanceLoading.value) return;
  try {
    await fetchBalance();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "查询失败");
  }
}
type CatalogSummary = { total: number; chat: number; image: number; video: number; music: number };
const verifySummary = ref<CatalogSummary | null>(null);

const saved = computed(() => typeof settings.value.aicciApiKey === "string" ? settings.value.aicciApiKey.trim() : "");
const configured = computed(() => saved.value.length > 0);
const clearing = ref(false);
function maskKey(value: string) {
  const key = value.trim();
  if (!key) return "未设置";
  return key.length <= 8 ? "••••" : `${key.slice(0, 4)}…${key.slice(-4)}`;
}
// ACT: 内置 AICCI 的供应商级密钥优先级高于统一密钥；这里显式告知用户当前实际生效的是哪一把。
const aicciTextKey = computed(() => {
  const providers = settings.value.customProviders;
  if (!Array.isArray(providers)) return "";
  const provider = providers.find(item => typeof item?.id === "string" && item.id.toLowerCase() === "aicci");
  return typeof provider?.apiKey === "string" ? provider.apiKey.trim() : "";
});
const aicciMediaKey = computed(() => {
  const configs = settings.value.mediaProviderConfigs as Record<string, Record<string, unknown>> | undefined;
  const value = configs?.aicci?.apiKey;
  return typeof value === "string" ? value.trim() : "";
});
const overriding = computed(() => Boolean(aicciTextKey.value || aicciMediaKey.value));
async function clearOverrides() {
  if (clearing.value) return;
  clearing.value = true;
  try {
    await saveSettings(current => {
      const providers = Array.isArray(current.customProviders) ? current.customProviders as Record<string, unknown>[] : [];
      const configs = current.mediaProviderConfigs && typeof current.mediaProviderConfigs === "object" && !Array.isArray(current.mediaProviderConfigs)
        ? current.mediaProviderConfigs as Record<string, unknown> : {};
      const media = configs.aicci && typeof configs.aicci === "object" && !Array.isArray(configs.aicci)
        ? { ...(configs.aicci as Record<string, unknown>), apiKey: "" } : configs.aicci;
      return {
        customProviders: providers.map(provider => typeof provider?.id === "string" && provider.id.toLowerCase() === "aicci"
          ? { ...provider, apiKey: "" } : provider),
        ...(media ? { mediaProviderConfigs: { ...configs, aicci: media } } : {}),
      };
    });
    ElMessage.success("已清除独立密钥，之后统一使用统一密钥");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "清除失败，请重试");
  } finally {
    clearing.value = false;
  }
}
const textModelCount = computed(() => {
  const providers = settings.value.customProviders;
  if (!Array.isArray(providers)) return 0;
  const provider = providers.find(item => typeof item?.id === "string" && item.id.toLowerCase() === "aicci");
  return Array.isArray(provider?.models) ? provider.models.length : 0;
});

// ACT: 设置异步加载完成后回填输入框，避免用户误以为密钥丢失。
watchEffect(() => {
  if (!saving.value) draft.value = saved.value;
});

async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    await saveSettings(current => ({ ...current, aicciApiKey: draft.value.trim() }));
    // ACT: 保存成功后强制刷新模型下拉，让刚同步的网站模型立即可见，不必等缓存自然过期。
    invalidateNodeModels("language");
    invalidateNodeModels("media");
    await refreshModelChoices(true);
    ElMessage.success(draft.value.trim() ? "密钥已保存，模型列表已更新" : "已清空密钥");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "保存失败");
  } finally {
    saving.value = false;
  }
}

async function verify() {
  if (verifying.value) return;
  verifying.value = true;
  try {
    // ACT: 验证通过时服务端会同步把目录写入缓存，这里再清一次前端缓存即可立刻看到模型。
    const result = await http<{ count: number; summary: CatalogSummary; applied: number }>({
      method: "POST", url: "/api/credential/verify", data: { apiKey: draft.value.trim() || undefined },
    });
    verifySummary.value = result.summary ?? null;
    invalidateNodeModels("language");
    invalidateNodeModels("media");
    await refreshModelChoices(true);
    const s = result.summary;
    ElMessage.success(s
      ? `密钥可用：文本 ${s.chat} · 图像 ${s.image} · 视频 ${s.video} · 音乐 ${s.music}`
      : `密钥可用，可访问 ${result.count} 个模型`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "验证失败");
  } finally {
    verifying.value = false;
  }
}

async function resync() {
  if (resyncing.value) return;
  resyncing.value = true;
  try {
    const result = await resyncAicciModels();
    ElMessage.success(`已同步 ${result.total} 个模型（文本 ${result.text} · 媒体 ${result.media}）`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "同步失败");
  } finally {
    resyncing.value = false;
  }
}
</script>

<style lang="scss" scoped>
.credential {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 0 4px 8px;

  .settingSection {
    .settingHeader {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 24px;

      .settingInfo {
        min-width: 0;

        h3 {
          margin: 0;
          color: var(--el-text-color-primary);
          font-size: 14px;
          font-weight: 600;
        }

        .description {
          margin: 6px 0 0;
          color: var(--el-text-color-secondary);
          font-size: 12px;
          line-height: 1.6;
        }
      }

      > .el-tag { flex-shrink: 0; }
    }

    .keyRow {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 12px;

      .el-input { flex: 1; min-width: 0; }
    }

    .hint {
      margin: 8px 0 0;
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }

    .override {
      margin-top: 12px;

      .overrideLine {
        margin: 4px 0;
        font-size: 12px;
        line-height: 1.6;
      }

      :deep(.el-alert__content) { display: grid; gap: 2px; }
    }

    .effectiveLine { color: var(--el-color-success); }

    &.balanceSection {
      .balanceCard {
        margin-top: 12px;
        padding: 14px 16px;
        border: 1px solid var(--el-color-primary-light-7);
        border-radius: 10px;
        background: var(--el-color-primary-light-9);

        &.error { border-color: var(--el-color-danger-light-5); background: var(--el-color-danger-light-9); }

        .balanceMain {
          display: flex;
          align-items: baseline;
          gap: 12px;

          .balanceLabel { font-size: 12px; color: var(--el-text-color-secondary); }
          .balanceValue { font-size: 22px; font-weight: 700; color: var(--el-color-primary); line-height: 1; }
        }

        .balanceMeta {
          display: flex;
          flex-wrap: wrap;
          gap: 14px;
          margin-top: 10px;
          font-size: 11.5px;
          color: var(--el-text-color-secondary);
        }

        .balanceErr { font-size: 12px; color: var(--el-color-danger); }
      }
    }

    .scope {
      display: grid;
      gap: 8px;
      margin: 12px 0 0;
      padding: 0;
      list-style: none;

      li {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 8px 12px;
        border-radius: 8px;
        background: var(--el-fill-color-lighter);
        font-size: 13px;
        color: var(--el-text-color-primary);

        em {
          font-style: normal;
          font-size: 12px;
          color: var(--el-text-color-secondary);
        }
      }
    }

    .endpoint {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-top: 12px;

      code {
        padding: 6px 10px;
        border-radius: 6px;
        background: var(--el-fill-color-lighter);
        font-size: 12px;
      }
    }

    code {
      padding: 1px 4px;
      border-radius: 4px;
      background: var(--el-fill-color-lighter);
      font-size: 12px;
    }
  }
}
</style>
