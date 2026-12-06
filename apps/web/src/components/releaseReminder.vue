<template>
  <transition name="releaseNotice">
    <section v-if="notice && active" class="releaseNotice" aria-label="更新提醒" aria-live="polite">
      <div class="releaseHeader">
        <icon-arrow-up-circle :size="23" aria-hidden="true" />
        <strong>{{ notice.kind === "web" ? "网站已更新" : "客户端有新版本" }}</strong>
        <button class="releaseClose" type="button" aria-label="关闭更新提醒" @click="notice = undefined">×</button>
      </div>
      <p>{{ notice.kind === "web" ? "刷新页面即可使用最新版本。" : `v${notice.version} 已发布，方便时记得更新。` }}</p>
      <div class="releaseActions">
        <el-button size="small" @click="notice = undefined">稍后</el-button>
        <el-button type="primary" size="small" @click="openUpdate">{{ notice.kind === "web" ? "刷新页面" : "查看更新" }}</el-button>
      </div>
    </section>
  </transition>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, watch } from "vue";
import { actualPlatform } from "@/lib/platform";
import { desktopUpdateSnapshot } from "@/stores/desktopUpdate";
import { saveSettings, settings } from "@/stores/settings";

const props = defineProps<{ active: boolean }>();
const emit = defineEmits<{ desktopUpdate: [] }>();
type Release = { id: string; version: string; kind: "web" | "desktop" };
type NoticeHistory = { lastAt: number; seen: string[] };
const storageKey = "aicci:updateNotice";
const webBuildId = import.meta.env.WEB_BUILD_ID as string | undefined;
const website = !actualPlatform.isDesktop && !actualPlatform.isMobile && !!webBuildId;
const checkInterval = 10 * 60_000;
const minimumGap = 24 * 60 * 60_000;
const notice = shallowRef<Release>();
const webRelease = shallowRef<Release>();
const life = new AbortController();
let history: NoticeHistory = { seen: [], lastAt: 0 };
let lastCheck = -Infinity;
let firstCheck: number | undefined;
let timer: number | undefined;

const candidate = computed<Release | undefined>(() => {
  if (website) return webRelease.value;
  const update = desktopUpdateSnapshot.value;
  if (!actualPlatform.isLocalDesktop || !update?.latestVersion || update.channel === "dev" || update.installFailure
    || !(update.updateAvailable || update.updateReady)) return;
  return { id: `desktop:${update.latestHash || update.latestVersion}`, version: update.latestVersion, kind: "desktop" };
});

function claim(release: Release) {
  if (life.signal.aborted || !props.active || document.hidden || candidate.value?.id !== release.id) return;
  try {
    const saved = (release.kind === "desktop" ? settings.value.desktopUpdateNotice
      : JSON.parse(localStorage.getItem(storageKey) || "null")) as Partial<NoticeHistory> | null;
    if (Array.isArray(saved?.seen) && typeof saved.lastAt === "number" && saved.lastAt >= history.lastAt) {
      history = { seen: saved.seen, lastAt: saved.lastAt };
    }
  } catch { /* 保留当前页面的去重记录。 */ }
  const now = Date.now();
  if (history.seen.includes(release.id) || (history.lastAt <= now && now - history.lastAt < minimumGap)) return;
  const next = { seen: [...history.seen.slice(-31), release.id], lastAt: now };
  history = next;
  if (release.kind === "desktop") {
    // ACT: 桌面端重启时本机端口会变化，提醒记录随客户端设置保存。
    void saveSettings(() => ({ desktopUpdateNotice: next })).catch(() => {});
  } else {
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* 当前标签页仍会去重。 */ }
  }
  notice.value = release;
}

function showCandidate() {
  const release = candidate.value;
  if (notice.value && notice.value.id !== release?.id) notice.value = undefined;
  if (!release || !props.active || document.hidden || notice.value) return;
  if (navigator.locks) void navigator.locks.request(storageKey, () => claim(release)).catch(() => claim(release));
  else claim(release);
}

async function checkWebsite() {
  if (!website || !props.active || document.hidden || Date.now() - lastCheck < checkInterval) return;
  lastCheck = Date.now();
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}webVersion.json`, {
      cache: "no-store", signal: AbortSignal.any([life.signal, AbortSignal.timeout(8000)]),
    });
    if (!response.ok) return;
    const release = await response.json() as { id?: unknown; version?: unknown };
    if (typeof release.id !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(release.id)) return;
    webRelease.value = release.id === webBuildId ? undefined
      : { id: `web:${release.id}`, version: typeof release.version === "string" ? release.version : "", kind: "web" };
  } catch { /* 版本读取失败时不提示。 */ }
}

function onVisible() {
  showCandidate();
  void checkWebsite();
}

function openUpdate() {
  const kind = notice.value?.kind;
  notice.value = undefined;
  if (kind === "web") window.location.reload();
  else emit("desktopUpdate");
}
watch(candidate, showCandidate);
watch(() => props.active, active => {
  if (active) onVisible();
  else notice.value = undefined;
});
onMounted(() => {
  showCandidate();
  firstCheck = window.setTimeout(() => void checkWebsite(), 8000);
  if (website) timer = window.setInterval(() => void checkWebsite(), checkInterval);
  document.addEventListener("visibilitychange", onVisible);
});
onUnmounted(() => {
  life.abort();
  window.clearTimeout(firstCheck);
  window.clearInterval(timer);
  document.removeEventListener("visibilitychange", onVisible);
});
</script>

<style scoped>
.releaseNotice {
  position: fixed;
  z-index: 1500;
  inset-inline-end: 20px;
  bottom: 20px;
  width: min(335px, calc(100vw - 40px));
  padding: 16px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--ui-radius);
  background: var(--el-bg-color-overlay);
  color: var(--el-text-color-primary);
  box-shadow: var(--el-box-shadow);
}
.releaseHeader { display: flex; align-items: center; gap: 9px; }
.releaseHeader svg { color: var(--el-color-primary); }
.releaseClose {
  margin-inline-start: auto;
  padding: 0 5px;
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 22px;
  cursor: pointer;
}
.releaseNotice p { margin: 7px 0 13px; color: var(--el-text-color-regular); font-size: 13px; }
.releaseActions { display: flex; justify-content: flex-end; }
.releaseNotice-enter-active, .releaseNotice-leave-active { transition: opacity .18s ease; }
.releaseNotice-enter-from, .releaseNotice-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .releaseNotice-enter-active, .releaseNotice-leave-active { transition: none; } }
</style>
