import { computed, ref } from "vue";
import http from "@/lib/http";
import { saveSettings, settings } from "@/stores/settings";

export type BalanceInfo = {
  balance: number;
  used: number;
  quota: number;
  usedQuota: number;
  currency: string;
  group: string;
  username: string;
};

// ACT: 余额查询令牌是独立于 sk- 生成密钥的 access token（New API 网关「安全设置」里创建），仅用于查余额。
export const balanceToken = computed(() => {
  const value = settings.value.aicciBalanceToken;
  return typeof value === "string" ? value.trim() : "";
});
export const hasBalanceToken = computed(() => balanceToken.value.length > 0);

export const balanceInfo = ref<BalanceInfo | null>(null);
export const balanceLoading = ref(false);
export const balanceError = ref("");
export const balanceUpdatedAt = ref<number | null>(null);

// ACT: 保存令牌后由调用方决定是否立即查询；令牌只存本机 settings.json。
export async function saveBalanceToken(token: string) {
  await saveSettings(current => ({ ...current, aicciBalanceToken: token.trim() }));
}

export function clearBalance() {
  balanceInfo.value = null;
  balanceError.value = "";
  balanceUpdatedAt.value = null;
}

// ACT: 纯 GET 查询，不提交生成任务、不消耗额度。可传 tokenOverride 保存后立即用新令牌查询。
export async function fetchBalance(tokenOverride?: string): Promise<BalanceInfo> {
  if (balanceLoading.value) throw new Error("余额查询进行中");
  balanceLoading.value = true;
  balanceError.value = "";
  try {
    const info = await http<BalanceInfo>({
      method: "POST",
      url: "/api/credential/balance",
      data: { accessToken: (tokenOverride ?? balanceToken.value) || undefined },
    });
    balanceInfo.value = info;
    balanceUpdatedAt.value = Date.now();
    return info;
  } catch (error) {
    balanceError.value = error instanceof Error ? error.message : "余额查询失败";
    throw error;
  } finally {
    balanceLoading.value = false;
  }
}

export function formatBalance(info: BalanceInfo | null): string {
  if (!info) return "—";
  const value = Number(info.balance) || 0;
  const digits = value > 0 && value < 1 ? 4 : 2;
  return `${info.currency || "¥"}${value.toFixed(digits)}`;
}
