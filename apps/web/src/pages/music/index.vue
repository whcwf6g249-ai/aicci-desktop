<template>
  <div class="musicPage">
    <header class="topbar">
      <el-button text :icon="IconArrowLeft" aria-label="返回首页" @click="router.push('/home')">返回</el-button>
      <div class="title">
        <span>音乐生成</span>
        <el-tag size="small" type="info" disable-transitions>Suno v6</el-tag>
      </div>
      <div class="actions">
        <el-select v-model="model" class="modelSelect" size="small" filterable aria-label="选择音乐模型">
          <el-option v-for="item in musicModels" :key="item.modelId" :label="item.label" :value="item.modelId" />
        </el-select>
      </div>
    </header>

    <div v-if="!apiKeyConfigured" class="banner warn">
      <span>尚未配置 API 密钥，音乐生成无法调用模型。</span>
      <div class="inlineKey">
        <el-input v-model="keyDraft" type="password" show-password size="small" placeholder="sk-..." aria-label="API 密钥" @keyup.enter="saveKey" />
        <el-button size="small" type="primary" :loading="savingKey" @click="saveKey">保存</el-button>
      </div>
    </div>

    <div class="layout">
      <section class="form">
        <div class="modeRow">
          <el-radio-group v-model="custom" size="small">
            <el-radio-button :value="false">描述生成</el-radio-button>
            <el-radio-button :value="true">自定义歌词</el-radio-button>
          </el-radio-group>
          <el-select v-model="version" size="small" class="versionSelect" aria-label="模型版本">
            <el-option v-for="v in versions" :key="v" :label="versionLabel(v)" :value="v" />
          </el-select>
        </div>

        <template v-if="custom">
          <div class="field">
            <label>歌曲标题</label>
            <el-input v-model="title" maxlength="100" placeholder="给这首歌起个名字（可留空）" />
          </div>
          <div class="field">
            <label>曲风 / 风格描述</label>
            <el-input v-model="style" type="textarea" :rows="3" maxlength="1000" placeholder="例如：Modern Chinese trap rap, confident male vocal, deep 808 bass" />
          </div>
          <div class="field">
            <label>歌词</label>
            <el-input v-model="lyrics" type="textarea" :rows="8" maxlength="5000" placeholder="[Verse]\n在这里写下你的歌词…" />
          </div>
          <div class="field switchRow">
            <span>纯音乐（无人声）</span>
            <el-switch v-model="instrumental" />
          </div>
        </template>
        <template v-else>
          <div class="field">
            <label>创作描述</label>
            <el-input v-model="describe" type="textarea" :rows="5" maxlength="500" placeholder="描述你想要的音乐，例如：一首温柔的钢琴曲，适合雨天阅读" />
          </div>
        </template>

        <div class="submitRow">
          <el-button type="primary" :loading="running" :disabled="!canSubmit" @click="generate()">生成音乐</el-button>
          <span class="tip">标准生成一次出两首 · 由 AICCI 统一密钥结算</span>
        </div>
      </section>

      <section class="results">
        <div class="resultsHead">
          <h3>生成结果</h3>
          <el-button v-if="tracks.length" text size="small" @click="clearResults">清空</el-button>
        </div>
        <div v-if="!tracks.length" class="emptyResult">还没有作品，左侧填写内容后点击「生成音乐」。</div>
        <article v-for="(track, index) in tracks" :key="track.id ?? index" class="track">
          <div class="trackHead">
            <span class="trackTitle">{{ track.title || `作品 ${index + 1}` }}</span>
            <el-tag v-if="track.duration" size="small" type="info" disable-transitions>{{ formatDuration(track.duration) }}</el-tag>
          </div>
          <audio v-if="track.audio" :src="track.audio" controls preload="none" class="player" />
          <div v-if="track.image" class="cover"><img :src="track.image" alt="封面" /></div>
          <div v-if="track.lyric" class="lyric">
            <el-button text size="small" @click="track.showLyric = !track.showLyric">{{ track.showLyric ? '收起歌词' : '查看歌词' }}</el-button>
            <pre v-if="track.showLyric">{{ track.lyric }}</pre>
          </div>
          <div class="trackActions">
            <el-button v-if="track.audio" size="small" :icon="IconDownload" @click="download(track)">下载</el-button>
            <el-button v-if="track.id" size="small" :icon="IconPencil" @click="extend(track)">续写</el-button>
          </div>
        </article>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { IconArrowLeft, IconDownload, IconPencil } from "@tabler/icons-vue";
import http from "@/lib/http";
import { saveSettings, settings } from "@/stores/settings";

type Track = { id?: string; title?: string; audio?: string; image?: string; lyric?: string; duration?: number; showLyric?: boolean };

const router = useRouter();
const model = ref("suno");
const custom = ref(false);
const version = ref("suno-v6");
const versions = ["suno-v6", "suno-v6-mini", "suno-v6-wild"];
const title = ref("");
const style = ref("");
const lyrics = ref("");
const instrumental = ref(false);
const describe = ref("");
const running = ref(false);
const tracks = ref<Track[]>([]);
const musicModels = shallowRef<{ modelId: string; label: string }[]>([{ modelId: "suno", label: "Suno v6 · 全能音乐" }]);
// ACT: 创作型 Suno 模型白名单；音轨分离、裁剪、变速等工具模型不进生成页。
const coreMusicModel = /^(suno|suno_custom|suno_music|suno_extend|suno_lyrics|suno_inspo|suno_prompts|suno_free2|suno_with_voice)$/;
const apiKeyConfigured = ref(false);
const keyDraft = ref("");
const savingKey = ref(false);

const canSubmit = computed(() => {
  if (!apiKeyConfigured.value || running.value) return false;
  return custom.value ? Boolean(style.value.trim() || lyrics.value.trim()) : Boolean(describe.value.trim());
});

function versionLabel(v: string) {
  return v === "suno-v6" ? "v6（标准）" : v === "suno-v6-mini" ? "v6 mini（快速）" : "v6 wild（实验）";
}

function formatDuration(value: number) {
  const total = value > 100 ? Math.round(value / 1000) : Math.round(value);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

async function saveKey() {
  const key = keyDraft.value.trim();
  if (!key || savingKey.value) return;
  savingKey.value = true;
  try {
    await saveSettings(current => ({ ...current, aicciApiKey: key }));
    keyDraft.value = "";
    apiKeyConfigured.value = true;
    ElMessage.success("密钥已保存");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "保存失败");
  } finally {
    savingKey.value = false;
  }
}

function clearResults() { tracks.value = []; }

function parseTracks(files: unknown): Track[] {
  if (!Array.isArray(files)) return [];
  return files.map((item: unknown) => {
    const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
    if (record.type === "text" || typeof record.text === "string") {
      return { lyric: typeof record.text === "string" ? record.text : "", showLyric: true };
    }
    return {
      id: typeof record.id === "string" ? record.id : undefined,
      title: typeof record.title === "string" ? record.title : undefined,
      audio: typeof record.url === "string" ? record.url : undefined,
      image: typeof record.image === "string" ? record.image : undefined,
      lyric: typeof record.lyric === "string" ? record.lyric : undefined,
      duration: typeof record.duration === "number" ? record.duration : undefined,
      showLyric: false,
    };
  });
}

async function generate(action: "MUSIC" | "EXTEND" = "MUSIC", extra?: Record<string, unknown>) {
  if (!canSubmit.value && action === "MUSIC") return;
  running.value = true;
  try {
    const other: Record<string, unknown> = { action, version: version.value, ...(extra ?? {}) };
    if (action === "MUSIC") {
      other.custom = custom.value;
      if (custom.value) {
        other.title = title.value.trim();
        other.style = style.value.trim();
        other.lyrics = lyrics.value.trim();
        other.instrumental = instrumental.value;
      }
    }
    const prompt = custom.value
      ? [style.value.trim(), lyrics.value.trim()].filter(Boolean).join("\n")
      : describe.value.trim();
    const files = await http<unknown[]>({
      method: "POST",
      url: "/api/ai/media/generate",
      data: {
        directory: "assets/generated",
        mediaType: "audio",
        providerId: "aicci",
        modelId: model.value,
        prompt: action === "MUSIC" ? prompt : "续写",
        other,
      },
      timeout: 20 * 60 * 1000,
    });
    const parsed = parseTracks(files);
    if (!parsed.length) ElMessage.warning("任务完成，但没有可展示的结果");
    else tracks.value = [...parsed, ...tracks.value];
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "生成失败");
  } finally {
    running.value = false;
  }
}

function extend(track: Track) {
  if (!track.id) return;
  void generate("EXTEND", { audioId: track.id, continueAt: "" });
}

function download(track: Track) {
  if (!track.audio) return;
  const a = document.createElement("a");
  a.href = track.audio;
  a.download = `${(track.title || "aicci-music").replace(/[\\/:*?"<>|]/g, "_")}.mp3`;
  a.target = "_blank";
  a.rel = "noopener";
  a.click();
}

onMounted(async () => {
  apiKeyConfigured.value = Boolean(settings.value.aicciApiKey);
  try {
    const models = await http<{ providerId: string; modelId: string; label: string; type: string }[]>({ method: "GET", url: "/api/ai/media/models" });
    const music = models.filter(item => item.providerId.toLowerCase() === "aicci" && /suno|music|音乐/i.test(item.modelId + item.label));
    // ACT: 上游 music 分类里既有创作模型（suno/suno_custom/extend/lyrics…），也有音轨分离、裁剪、变速等工具模型。
    // 生成页只列创作模型，避免下拉框被 30 多个工具项淹没；找不到时退回全部，保证上游改名后仍可用。
    const core = music.filter(item => coreMusicModel.test(item.modelId.toLowerCase()));
    const picked = core.length ? core : music;
    if (picked.length) musicModels.value = picked.map(item => ({ modelId: item.modelId, label: item.label }));
  } catch { /* 保留默认模型 */ }
});
</script>

<style scoped lang="scss">
.musicPage { display: flex; flex-direction: column; height: 100%; min-height: 0; padding: 0 20px 20px; box-sizing: border-box; }
.topbar { display: flex; align-items: center; gap: 12px; padding: 16px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.title { display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 600; }
.actions { margin-left: auto; }
.modelSelect { width: 200px; }
.banner { margin-top: 12px; padding: 12px 16px; border-radius: 8px; font-size: 13px; &.warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); } }
.inlineKey { display: flex; gap: 8px; margin-top: 8px; max-width: 420px; }
.layout { display: grid; grid-template-columns: minmax(320px, 420px) 1fr; gap: 20px; margin-top: 16px; flex: 1; min-height: 0; overflow: hidden; }
.form { overflow-y: auto; padding-right: 8px; }
.modeRow { display: flex; gap: 12px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
.versionSelect { width: 150px; }
.field { margin-bottom: 14px; label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; } }
.switchRow { display: flex; align-items: center; justify-content: space-between; font-size: 13px; }
.submitRow { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; .tip { font-size: 12px; color: var(--el-text-color-secondary); } }
.results { overflow-y: auto; padding-left: 8px; }
.resultsHead { display: flex; align-items: center; justify-content: space-between; h3 { margin: 0 0 12px; font-size: 15px; } }
.emptyResult { color: var(--el-text-color-secondary); font-size: 13px; padding: 24px 0; }
.track { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px; margin-bottom: 12px; }
.trackHead { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; .trackTitle { font-weight: 600; flex: 1; } }
.player { width: 100%; }
.cover { margin-top: 8px; img { max-width: 160px; border-radius: 8px; } }
.lyric { margin-top: 8px; pre { white-space: pre-wrap; word-break: break-word; font-size: 12px; background: var(--el-fill-color-light); padding: 8px; border-radius: 6px; } }
.trackActions { display: flex; gap: 8px; margin-top: 8px; }
@media (max-width: 860px) { .layout { grid-template-columns: 1fr; overflow: visible; } }
</style>
