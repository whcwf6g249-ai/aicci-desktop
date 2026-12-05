<template>
  <div class="musicPage">
    <div class="atmosphere" aria-hidden="true">
      <span class="glow" />
      <span class="grid" />
    </div>

    <header class="topbar">
      <button class="backButton" type="button" @click="router.push('/home')">
        <IconArrowLeft :size="15" aria-hidden="true" />
        返回
      </button>
      <div class="brand">
        <span class="brandMark"><IconMusic :size="18" aria-hidden="true" /></span>
        <div class="brandText">
          <h1>音乐生成</h1>
          <p>说一句想要的感觉，直接出两首</p>
        </div>
      </div>
      <div class="topActions">
        <el-select v-model="model" class="modelSelect" size="small" filterable aria-label="选择音乐模型">
          <el-option v-for="item in musicModels" :key="item.modelId" :label="item.label" :value="item.modelId" />
        </el-select>
      </div>
    </header>

    <div class="layout">
      <section class="composer" aria-label="创作设置">
        <div v-if="!apiKeyConfigured" class="keyNotice">
          <div class="keyHead">
            <IconKey :size="15" aria-hidden="true" />
            <strong>先填一次统一密钥</strong>
          </div>
          <p>填好后全站模型通用，不需要再配置目录或接口地址。</p>
          <div class="keyForm">
            <el-input v-model="keyDraft" type="password" show-password size="small" placeholder="sk-..." aria-label="API 密钥" @keyup.enter="saveKey" />
            <el-button size="small" type="primary" :loading="savingKey" :disabled="!keyDraft.trim()" @click="saveKey">保存</el-button>
          </div>
        </div>

        <div class="modeSwitch" role="tablist" aria-label="创作方式">
          <button type="button" role="tab" :aria-selected="!custom" :class="{ active: !custom }" @click="custom = false">描述生成</button>
          <button type="button" role="tab" :aria-selected="custom" :class="{ active: custom }" @click="custom = true">自定义歌词</button>
        </div>

        <template v-if="!custom">
          <div class="field">
            <label for="music-describe">想要什么样的音乐？</label>
            <el-input id="music-describe" v-model="describe" type="textarea" :rows="5" maxlength="500" resize="none" placeholder="例如：一首温柔的钢琴曲，适合雨天阅读" />
            <div class="presets">
              <button v-for="preset in presets" :key="preset.label" type="button" @click="applyPreset(preset.prompt)">{{ preset.label }}</button>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="field">
            <label for="music-title">歌曲标题</label>
            <el-input id="music-title" v-model="title" maxlength="100" placeholder="给这首歌起个名字（可留空）" />
          </div>
          <div class="field">
            <label for="music-style">曲风 / 风格描述</label>
            <el-input id="music-style" v-model="style" type="textarea" :rows="3" maxlength="1000" resize="none" placeholder="例如：Modern Chinese trap rap, confident male vocal, deep 808 bass" />
          </div>
          <div class="field">
            <label for="music-lyrics">歌词</label>
            <el-input id="music-lyrics" v-model="lyrics" type="textarea" :rows="7" maxlength="5000" resize="none" placeholder="[Verse]&#10;在这里写下你的歌词…" />
          </div>
          <div class="switchRow">
            <div>
              <strong>纯音乐</strong>
              <small>关闭人声，只保留伴奏</small>
            </div>
            <el-switch v-model="instrumental" />
          </div>
        </template>

        <div class="versionRow">
          <span>版本</span>
          <el-select v-model="version" size="small" class="versionSelect" aria-label="模型版本">
            <el-option v-for="v in versions" :key="v" :label="versionLabel(v)" :value="v" />
          </el-select>
        </div>

        <div class="saveHint">
          <IconFolder :size="15" aria-hidden="true" />
          <div>
            <strong>自动保存</strong>
            <small>作品直接存到本机工作区，不需要选目录或填路径</small>
          </div>
        </div>

        <button class="generateButton" type="button" :disabled="!canSubmit" @click="generate()">
          <span v-if="running" class="spinner" aria-hidden="true" />
          <IconSparkles v-else :size="16" aria-hidden="true" />
          {{ running ? "正在生成，通常需要 1–3 分钟" : "生成音乐" }}
        </button>
        <p class="footnote">一次生成两首 · 由 AICCI 统一密钥结算，生成完成后自动保存</p>
      </section>

      <section class="results" aria-label="生成结果">
        <header class="resultsHead">
          <div>
            <h2>生成结果</h2>
            <span>{{ tracks.length ? `${tracks.length} 首作品` : "还没有作品" }}</span>
          </div>
          <el-button v-if="tracks.length" text size="small" @click="clearResults">清空</el-button>
        </header>

        <div v-if="!tracks.length && !running" class="emptyState">
          <div class="emptyDisc"><IconWaveSine :size="26" aria-hidden="true" /></div>
          <h3>把脑海里的旋律说出来</h3>
          <p>不用懂乐理，描述场景、情绪或乐器就可以。生成后能直接试听、下载。</p>
          <ul>
            <li>雨夜咖啡馆里的一段爵士钢琴</li>
            <li>节奏明快的国风电子，适合开场</li>
          </ul>
        </div>

        <div v-else class="trackList">
          <div v-if="running" class="trackSkeleton" aria-hidden="true">
            <span class="skeletonCover" />
            <div class="skeletonBody">
              <span class="skeletonLine" />
              <span class="skeletonLine short" />
            </div>
          </div>
          <article v-for="(track, index) in tracks" :key="track.id ?? index" class="track">
            <div class="cover">
              <img v-if="track.image" :src="track.image" alt="" />
              <IconMusic v-else :size="22" aria-hidden="true" />
            </div>
            <div class="trackMain">
              <div class="trackHead">
                <strong>{{ track.title || `作品 ${index + 1}` }}</strong>
                <span v-if="track.duration" class="duration">{{ formatDuration(track.duration) }}</span>
              </div>
              <audio v-if="track.audio" :src="track.audio" controls preload="none" class="player" />
              <div v-if="track.lyric" class="lyricBlock">
                <button type="button" class="lyricToggle" @click="track.showLyric = !track.showLyric">{{ track.showLyric ? "收起歌词" : "查看歌词" }}</button>
                <pre v-if="track.showLyric">{{ track.lyric }}</pre>
              </div>
            </div>
            <div class="trackActions">
              <button v-if="track.audio" type="button" @click="download(track)">
                <IconDownload :size="14" aria-hidden="true" />
                下载
              </button>
              <button v-if="track.id" type="button" @click="extend(track)">
                <IconPencil :size="14" aria-hidden="true" />
                续写
              </button>
            </div>
          </article>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { IconArrowLeft, IconDownload, IconFolder, IconKey, IconMusic, IconPencil, IconSparkles, IconWaveSine } from "@tabler/icons-vue";
import http from "@/lib/http";
import { saveSettings, settings } from "@/stores/settings";

type Track = { id?: string; title?: string; audio?: string; image?: string; lyric?: string; duration?: number; showLyric?: boolean };
// ACT: 生成接口只返回工作区内的相对路径；播放前换成带签名的直链，避免前端自己拼接目录。
type GeneratedFile = { path: string; mimeType?: string; mediaType?: string };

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
// ACT: 独立页没有画布项目，交给服务端用账号默认工作区；这里只缓存它的绝对路径用于换取播放直链。
const rootDirectory = ref("");

// ACT: 预设只写入描述框，用户仍可随意改；避免一上来面对空白输入框。
const presets = [
  { label: "温柔钢琴", prompt: "一首温柔的钢琴曲，旋律舒缓，适合雨天阅读或睡前放松" },
  { label: "电影配乐", prompt: "一段有画面感的电影配乐，弦乐铺底，情绪由安静逐渐推向开阔" },
  { label: "国风电子", prompt: "国风电子，古筝与合成器结合，节奏明快，适合开场或转场" },
  { label: "Lo-fi", prompt: "Lo-fi hip hop，慵懒鼓点，轻微黑胶底噪，适合学习时循环播放" },
  { label: "轻快流行", prompt: "轻快的流行歌曲，明亮吉他，节奏轻盈，适合旅行短片" },
];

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

function applyPreset(prompt: string) {
  describe.value = prompt;
}

async function ensureRootDirectory() {
  if (rootDirectory.value) return rootDirectory.value;
  const listing = await http<{ absolutePath: string }>({ method: "GET", url: "/api/workspaces/list" });
  if (!listing.absolutePath) throw new Error("无法定位作品保存目录，请重启应用后重试");
  rootDirectory.value = listing.absolutePath;
  return rootDirectory.value;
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

function isGeneratedFile(value: unknown): value is GeneratedFile {
  return Boolean(value) && typeof value === "object" && typeof (value as GeneratedFile).path === "string";
}

async function playableUrl(path: string) {
  const directory = await ensureRootDirectory();
  const { url } = await http<{ url: string }>({
    method: "POST",
    url: "/api/workspaces/files/link",
    data: { directory, path },
  });
  return url;
}

async function parseTracks(files: unknown): Promise<Track[]> {
  if (!Array.isArray(files)) return [];
  const parsed: Track[] = [];
  for (const item of files) {
    if (typeof item === "string") { parsed.push({ audio: item }); continue; }
    const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
    if (record.type === "text" || typeof record.text === "string") {
      parsed.push({ lyric: typeof record.text === "string" ? record.text : "", showLyric: true });
      continue;
    }
    if (isGeneratedFile(item)) {
      // 单首签名失败不影响另一首，避免整批结果被一个坏文件拖垮。
      try {
        parsed.push({ audio: await playableUrl(item.path), title: typeof record.title === "string" ? record.title : undefined });
      } catch { /* 最后统一提示 */ }
      continue;
    }
    parsed.push({
      id: typeof record.id === "string" ? record.id : undefined,
      title: typeof record.title === "string" ? record.title : undefined,
      audio: typeof record.url === "string" ? record.url : undefined,
      image: typeof record.image === "string" ? record.image : undefined,
      lyric: typeof record.lyric === "string" ? record.lyric : undefined,
      duration: typeof record.duration === "number" ? record.duration : undefined,
      showLyric: false,
    });
  }
  if (!parsed.length && files.some(isGeneratedFile)) throw new Error("作品已生成，但暂时无法读取，请稍后重试");
  return parsed;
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
    // ACT: 目录由服务端解析；这里只在已拿到账号工作区时传绝对路径，不再要求用户理解任何路径概念。
    const directory = await ensureRootDirectory().catch(() => "");
    const files = await http<unknown[]>({
      method: "POST",
      url: "/api/ai/media/generate",
      data: {
        ...(directory ? { directory } : {}),
        mediaType: "audio",
        providerId: "aicci",
        modelId: model.value,
        prompt: action === "MUSIC" ? prompt : "续写",
        other,
      },
      timeout: 20 * 60 * 1000,
    });
    const parsed = await parseTracks(files);
    if (!parsed.length) ElMessage.warning("任务完成，但没有可展示的结果");
    else tracks.value = [...parsed, ...tracks.value];
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失败";
    ElMessage.error(message === "工作目录必须是绝对路径" ? "作品保存位置未就绪，请重启应用后再试" : message);
  } finally {
    running.value = false;
  }
}

function extend(track: Track) {
  if (!track.id) return;
  void generate("EXTEND", { audioId: track.id, continueAt: "" });
}

async function download(track: Track) {
  if (!track.audio) return;
  const name = `${(track.title || "aicci-music").replace(/[\\/:*?"<>|]/g, "_")}.mp3`;
  try {
    // ACT: 签名直链先取二进制再落盘，避免桌面 WebView 把音频直接在新窗口打开。
    const response = await fetch(track.audio);
    if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）`);
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "下载失败");
  }
}

onMounted(async () => {
  apiKeyConfigured.value = Boolean(settings.value.aicciApiKey);
  void ensureRootDirectory().catch(() => {});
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
.musicPage {
  --music-accent: #e0a34b;
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100svh;
  min-height: 0;
  padding: 0 28px 24px;
  box-sizing: border-box;
  overflow: hidden;
  background: var(--el-bg-color-page);
  color: var(--el-text-color-primary);
}

.atmosphere {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;

  .glow {
    position: absolute;
    top: -260px;
    left: 18%;
    width: 560px;
    height: 560px;
    border-radius: 50%;
    background: var(--music-accent);
    opacity: 0.1;
    filter: blur(130px);
  }

  .grid {
    position: absolute;
    inset: 0;
    background-image: linear-gradient(to right, color-mix(in srgb, var(--el-text-color-primary) 3%, transparent) 1px, transparent 1px),
      linear-gradient(to bottom, color-mix(in srgb, var(--el-text-color-primary) 3%, transparent) 1px, transparent 1px);
    background-size: 44px 44px;
    mask-image: radial-gradient(circle at 30% 0%, #000 0%, transparent 68%);
  }
}

.topbar {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 20px 0 18px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.backButton {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: color 0.18s ease, background 0.18s ease;

  &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
}

.brand {
  display: flex;
  align-items: center;
  gap: 11px;

  .brandMark {
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border-radius: 12px;
    color: #fff;
    background: linear-gradient(135deg, var(--music-accent), color-mix(in srgb, var(--music-accent) 45%, var(--el-color-primary)));
    box-shadow: 0 8px 22px color-mix(in srgb, var(--music-accent) 28%, transparent);
  }

  .brandText {
    display: flex;
    flex-direction: column;

    h1 { margin: 0; font-size: 17px; font-weight: 650; letter-spacing: 0.01em; }
    p { margin: 2px 0 0; font-size: 11px; color: var(--el-text-color-secondary); }
  }
}

.topActions { margin-inline-start: auto; }
.modelSelect { width: 210px; }

.layout {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(340px, 430px) minmax(0, 1fr);
  gap: 22px;
  flex: 1;
  min-height: 0;
  padding-top: 20px;
  align-items: start;
}

.composer {
  display: flex;
  flex-direction: column;
  gap: 15px;
  align-self: start;
  max-height: 100%;
  min-height: 0;
  padding: 20px;
  border: 1px solid var(--el-border-color);
  border-radius: 16px;
  background: var(--el-bg-color);
  box-shadow: 0 14px 34px color-mix(in srgb, #000 6%, transparent);
  overflow-y: auto;
}

.keyNotice {
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--el-color-warning) 30%, var(--el-border-color-lighter));
  border-radius: 11px;
  background: color-mix(in srgb, var(--el-color-warning) 7%, transparent);

  .keyHead {
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--el-color-warning-dark-2);
    font-size: 12px;
  }

  p { margin: 5px 0 9px; font-size: 11px; line-height: 1.55; color: var(--el-text-color-secondary); }
}

.keyForm { display: flex; gap: 8px; }

.modeSwitch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  background: var(--el-fill-color-light);

  button {
    padding: 8px 10px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;

    &.active {
      background: var(--el-bg-color);
      color: var(--el-text-color-primary);
      box-shadow: 0 2px 6px color-mix(in srgb, #000 8%, transparent);
    }
  }
}

.field {
  display: flex;
  flex-direction: column;
  gap: 7px;

  label {
    font-size: 12px;
    font-weight: 600;
    color: var(--el-text-color-regular);
  }
}

.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;

  button {
    padding: 4px 9px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 999px;
    background: transparent;
    color: var(--el-text-color-secondary);
    font-size: 11px;
    cursor: pointer;
    transition: border-color 0.18s ease, color 0.18s ease, background 0.18s ease;

    &:hover {
      border-color: color-mix(in srgb, var(--music-accent) 55%, var(--el-border-color));
      background: color-mix(in srgb, var(--music-accent) 8%, transparent);
      color: var(--music-accent);
    }
  }
}

.switchRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;

  div { display: flex; flex-direction: column; gap: 2px; }
  strong { font-size: 12px; font-weight: 600; }
  small { font-size: 10px; color: var(--el-text-color-secondary); }
}

.versionRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;

  span { font-size: 12px; color: var(--el-text-color-regular); }
}

.versionSelect { width: 170px; }

.saveHint {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-top: auto;
  padding: 10px 11px;
  border-radius: 10px;
  background: var(--el-fill-color-lighter);
  color: var(--music-accent);

  div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  strong { font-size: 11px; font-weight: 600; color: var(--el-text-color-regular); }
  small { font-size: 10px; line-height: 1.5; color: var(--el-text-color-secondary); }
}

.generateButton {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  padding: 12px 16px;
  border: 0;
  border-radius: 11px;
  background: linear-gradient(135deg, var(--music-accent), color-mix(in srgb, var(--music-accent) 55%, #d97706));
  color: #23180a;
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  box-shadow: 0 10px 24px color-mix(in srgb, var(--music-accent) 26%, transparent);
  transition: transform 0.16s ease, box-shadow 0.16s ease, opacity 0.16s ease;

  &:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 14px 30px color-mix(in srgb, var(--music-accent) 32%, transparent); }
  &:disabled { cursor: not-allowed; opacity: 0.55; box-shadow: none; }
}

.spinner {
  width: 14px;
  height: 14px;
  border: 2px solid color-mix(in srgb, #23180a 30%, transparent);
  border-top-color: #23180a;
  border-radius: 50%;
  animation: spin 0.9s linear infinite;
}

@keyframes spin { to { transform: rotate(360deg); } }

.footnote {
  margin: -4px 0 0;
  font-size: 10px;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
}

.results {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 20px;
  border: 1px solid var(--el-border-color);
  border-radius: 16px;
  background: var(--el-bg-color);
  box-shadow: 0 14px 34px color-mix(in srgb, #000 6%, transparent);
  overflow-y: auto;
}

.resultsHead {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;

  h2 { margin: 0; font-size: 14px; font-weight: 650; }
  span { font-size: 10px; color: var(--el-text-color-secondary); }
}

.emptyState {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: 320px;
  text-align: center;

  .emptyDisc {
    display: grid;
    place-items: center;
    width: 62px;
    height: 62px;
    margin-bottom: 16px;
    border-radius: 50%;
    color: var(--music-accent);
    background: color-mix(in srgb, var(--music-accent) 10%, transparent);
    border: 1px solid color-mix(in srgb, var(--music-accent) 22%, transparent);
  }

  h3 { margin: 0 0 7px; font-size: 15px; font-weight: 600; }
  p { max-width: 440px; margin: 0; font-size: 12px; line-height: 1.65; color: var(--el-text-color-secondary); text-wrap: balance; }

  ul {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 16px 0 0;
    padding: 0;
    list-style: none;
    font-size: 11px;
    color: var(--el-text-color-placeholder);

    li::before { content: "·"; margin-inline-end: 6px; color: var(--music-accent); }
  }
}

.trackList { display: flex; flex-direction: column; gap: 10px; }

.track {
  display: flex;
  align-items: flex-start;
  gap: 13px;
  padding: 13px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 13px;
  background: var(--el-bg-color);
  transition: border-color 0.18s ease;

  &:hover { border-color: color-mix(in srgb, var(--music-accent) 30%, var(--el-border-color-lighter)); }

  .cover {
    display: grid;
    place-items: center;
    flex: 0 0 48px;
    width: 48px;
    height: 48px;
    border-radius: 11px;
    color: var(--music-accent);
    background: linear-gradient(145deg, color-mix(in srgb, var(--music-accent) 16%, transparent), color-mix(in srgb, var(--el-color-primary) 10%, transparent));
    overflow: hidden;

    img { width: 100%; height: 100%; object-fit: cover; }
  }

  .trackMain { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }

  .trackHead {
    display: flex;
    align-items: center;
    gap: 8px;

    strong { flex: 1; min-width: 0; font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  }

  .duration {
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--el-fill-color-light);
    color: var(--el-text-color-secondary);
    font-size: 10px;
  }

  .player { width: 100%; height: 34px; }

  .trackActions {
    display: flex;
    flex-direction: column;
    gap: 6px;

    button {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 9px;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: 8px;
      background: transparent;
      color: var(--el-text-color-regular);
      font-size: 11px;
      cursor: pointer;
      white-space: nowrap;

      &:hover { border-color: var(--el-border-color); background: var(--el-fill-color-light); }
    }
  }
}

.lyricBlock {
  .lyricToggle {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--music-accent);
    font-size: 11px;
    cursor: pointer;
  }

  pre {
    margin: 8px 0 0;
    padding: 10px;
    border-radius: 8px;
    background: var(--el-fill-color-light);
    font-size: 11px;
    line-height: 1.65;
    white-space: pre-wrap;
    word-break: break-word;
    color: var(--el-text-color-regular);
  }
}

.trackSkeleton {
  display: flex;
  align-items: center;
  gap: 13px;
  padding: 13px;
  border: 1px dashed var(--el-border-color);
  border-radius: 13px;

  .skeletonCover {
    width: 48px;
    height: 48px;
    border-radius: 11px;
    background: var(--el-fill-color);
    animation: shimmer 1.4s ease-in-out infinite;
  }

  .skeletonBody { flex: 1; display: flex; flex-direction: column; gap: 9px; }

  .skeletonLine {
    height: 10px;
    border-radius: 999px;
    background: var(--el-fill-color);
    animation: shimmer 1.4s ease-in-out infinite;

    &.short { width: 45%; }
  }
}

@keyframes shimmer { 50% { opacity: 0.45; } }

@media (max-width: 1000px) {
  .musicPage { height: auto; min-height: 100svh; overflow: visible; padding: 0 16px 20px; }
  .layout { grid-template-columns: 1fr; overflow: visible; }
  .composer, .results { overflow: visible; }
  .results { min-height: 420px; }
  .topbar { flex-wrap: wrap; }
  .topActions { width: 100%; margin-inline-start: 0; }
  .modelSelect { width: 100%; }
}
</style>
