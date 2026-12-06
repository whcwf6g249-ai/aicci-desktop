<template>
  <div class="musicStudio">
    <header class="studioHeader">
      <button class="iconButton" type="button" aria-label="返回首页" title="返回首页" @click="router.push('/home')"><icon-arrow-left :size="20" /></button>
      <div class="studioMark"><icon-wave-sine :size="23" aria-hidden="true" /></div>
      <h1>音乐工作室</h1>
      <span class="headerStatus" :class="{ online: apiKeyConfigured }"><i aria-hidden="true" />{{ apiKeyConfigured ? '密钥已配置' : '待配置密钥' }}</span>
    </header>

    <main class="studioBody">
      <div class="studioGrid">
        <section class="session" aria-labelledby="creationTitle">
          <div class="sessionHead"><h2 id="creationTitle">创作设置</h2><icon-adjustments-horizontal :size="19" aria-hidden="true" /></div>
          <div v-if="!apiKeyConfigured" class="keyPanel">
            <strong>配置统一 API 密钥</strong>
            <form @submit.prevent="saveKey">
              <el-input v-model="keyDraft" type="password" showPassword placeholder="输入 AICCI 密钥" autocomplete="off" aria-label="统一 API 密钥" />
              <el-button nativeType="submit" :loading="savingKey" :disabled="!keyDraft.trim()">保存</el-button>
            </form>
          </div>
          <div class="options">
            <label>
              <span>音乐模型</span>
              <el-select v-model="model" filterable :disabled="running" placeholder="选择模型" aria-label="音乐模型">
                <el-option v-for="item in musicModels" :key="item.modelId" :label="item.label" :value="item.modelId" />
              </el-select>
            </label>
            <label v-if="versions.length && !lyricsOnly">
              <span>版本</span>
              <el-select v-model="version" :disabled="running" clearable placeholder="使用上游默认" aria-label="音乐模型版本">
                <el-option v-for="item in versions" :key="item" :label="versionLabel(item)" :value="item" />
              </el-select>
            </label>
          </div>

          <div v-if="canChooseMode" class="mode" role="group" aria-label="创作方式">
            <button type="button" :aria-pressed="!custom" :disabled="running" @click="custom = false">描述生成</button>
            <button type="button" :aria-pressed="custom" :disabled="running" @click="custom = true">自定义歌词</button>
          </div>
          <div v-if="!showCustom" class="writing">
            <label>
              <span>{{ lyricsOnly ? '歌词主题' : '音乐描述' }}</span>
              <el-input v-model="describe" type="textarea" :rows="6" :maxlength="500" showWordLimit resize="none"
                :disabled="running" :aria-label="lyricsOnly ? '歌词主题' : '音乐描述'"
                :placeholder="lyricsOnly ? '写下歌词主题，例如夏夜的告别' : '写下场景、情绪或乐器，例如夜行公路上的低沉电子配乐'" />
            </label>
            <div v-if="!lyricsOnly" class="presets" aria-label="描述示例">
              <button v-for="preset in presets" :key="preset.label" type="button" :disabled="running" @click="applyPreset(preset.prompt)">{{ preset.label }}</button>
            </div>
          </div>
          <div v-else class="writing">
            <label><span>歌曲标题</span><el-input v-model="title" :maxlength="100" :disabled="running" placeholder="可留空" aria-label="歌曲标题" /></label>
            <label><span>曲风</span><el-input v-model="style" type="textarea" :rows="2" :maxlength="1000" resize="none" :disabled="running" placeholder="风格、速度与乐器" aria-label="曲风" /></label>
            <label><span>歌词</span><el-input v-model="lyrics" type="textarea" :rows="6" :maxlength="5000" resize="none" :disabled="running || instrumental" placeholder="[Verse]" aria-label="歌词" /></label>
            <div class="instrumental"><span>纯音乐</span><el-switch v-model="instrumental" :disabled="running" aria-label="纯音乐" /></div>
          </div>
          <div class="submitRow">
            <small><icon-folder :size="15" aria-hidden="true" /> 自动保存到工作区</small>
            <button class="generateButton" type="button" :disabled="running || (!pendingTask && !canSubmit)" @click="pendingTask ? recheckMusic() : generate()">
              <icon-loader-2 v-if="running" class="spinner" :size="18" /><icon-sparkles v-else :size="18" />
              {{ running ? '生成中…' : pendingTask ? '复查任务' : lyricsOnly ? '生成歌词' : '生成音乐' }}
            </button>
          </div>
        </section>

        <section class="collection" aria-labelledby="collectionTitle">
          <header class="collectionHead">
            <div><h2 id="collectionTitle">本次作品</h2><span>{{ tracks.length }} 项</span></div>
            <button v-if="tracks.length" class="subtleButton" type="button" @click="clearResults">清空列表</button>
          </header>
          <div class="monitor" :class="{ active: !!activeTrack }">
            <div class="monitorArt">
              <img v-if="activeTrack?.coverUrl" :src="activeTrack.coverUrl" alt="" referrerpolicy="no-referrer" @error="activeTrack.coverUrl = undefined" />
              <icon-wave-sine v-else :size="48" stroke="1.3" aria-hidden="true" />
            </div>
            <div class="monitorBody">
              <span>{{ activeTrack ? (playing ? '正在试听' : '试听') : '试听台' }}</span>
              <strong>{{ activeTrack ? trackName(activeTrack, tracks.indexOf(activeTrack)) : '选择作品播放' }}</strong>
              <audio v-if="activeTrack?.audio" ref="player" :src="activeTrack.audio" preload="metadata" @timeupdate="updatePlayback" @loadedmetadata="updatePlayback"
                @play="playing = true" @pause="playing = false" @ended="playing = false" @error="playbackError = '音频暂时无法读取。'" />
              <div v-if="activeTrack?.audio" class="transport">
                <label class="seek">
                  <span>{{ formatDuration(position) }}</span>
                  <input type="range" :min="0" :max="playbackDuration || 0" step="0.1" :value="position" :disabled="!playbackDuration" aria-label="播放进度" @input="seek" />
                  <span>{{ formatDuration(playbackDuration || activeTrack.duration || 0) }}</span>
                </label>
                <div class="transportButtons">
                  <button class="iconButton" type="button" :disabled="activeIndex < 1" aria-label="上一首" title="上一首" @click="moveTrack(-1)"><icon-player-skip-back :size="19" /></button>
                  <button class="playButton" type="button" :aria-label="playing ? '暂停' : '播放'" @click="playTrack(activeTrack)"><component :is="playing ? IconPlayerPause : IconPlayerPlay" :size="21" fill="currentColor" /></button>
                  <button class="iconButton" type="button" :disabled="activeIndex >= playable.length - 1" aria-label="下一首" title="下一首" @click="moveTrack(1)"><icon-player-skip-forward :size="19" /></button>
                </div>
              </div>
              <p v-if="playbackError" class="playbackError" role="status">{{ playbackError }}</p>
            </div>
          </div>

          <p v-if="running" class="pending" role="status"><icon-loader-2 class="spinner" :size="17" /> {{ upstreamTaskIds.length ? '中转站已接单，等待作品…' : '等待中转站接单…' }}</p>
          <p v-else-if="!tracks.length" class="emptyText">还没有作品。生成后可在这里试听、下载或续写。</p>
          <p v-if="upstreamTaskIds.length" class="pending relayReceipt">中转站任务 ID <code>{{ upstreamTaskIds.join('、') }}</code></p>
          <ol v-if="tracks.length" class="trackList">
            <li v-for="(track, index) in tracks" :key="track.path" :class="{ current: track.path === activePath }">
              <div class="trackRow">
                <button v-if="track.audio" class="iconButton trackPlay" type="button" :aria-label="`${track.path === activePath && playing ? '暂停' : '试听'} ${trackName(track, index)}`" @click="playTrack(track)">
                  <component :is="track.path === activePath && playing ? IconPlayerPause : IconPlayerPlay" :size="17" fill="currentColor" />
                </button>
                <span v-else class="trackLyric"><icon-notes :size="19" aria-hidden="true" /></span>
                <div class="trackText"><strong>{{ trackName(track, index) }}</strong><small>{{ track.audio ? (track.duration ? formatDuration(track.duration) : '音频') : '歌词' }}</small></div>
                <div class="trackActions">
                  <button v-if="track.lyric" class="subtleButton" type="button" :aria-expanded="!!track.showLyric" @click="track.showLyric = !track.showLyric">歌词</button>
                  <button v-if="track.id && track.audio && extendModelId" class="subtleButton" type="button" :disabled="running || !!pendingTask || !apiKeyConfigured" @click="extend(track)">续写</button>
                  <button v-if="track.audio" class="iconButton" type="button" :disabled="track.downloadPending" aria-label="下载音频" title="下载音频" @click="download(track)"><icon-download :size="17" /></button>
                </div>
              </div>
              <pre v-if="track.lyric && track.showLyric" class="lyricText">{{ track.lyric }}</pre>
            </li>
          </ol>
        </section>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, ref, shallowRef, watch } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { IconPlayerPause, IconPlayerPlay } from "@tabler/icons-vue";

import http from "@/lib/http";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { readNodeModels, subscribeNodeModels, useNodeAi, useNodeMediaModelSelection,
  type NodeAudioResult, type NodeMediaModel, type NodeMediaTaskStatus } from "@toonflow/nodes-scaffold/runtime";
import { saveSettings, settings } from "@/stores/settings";

type Track = { path: string; id?: string; title?: string; audio?: string; lyric?: string; duration?: number; coverUrl?: string; showLyric?: boolean; downloadPending?: boolean };

const router = useRouter();
const model = ref("");
const custom = ref(false);
const version = ref("");
const title = ref("");
const style = ref("");
const lyrics = ref("");
const instrumental = ref(false);
const describe = ref("");
const running = ref(false);
const mediaAi = useNodeAi();
const pendingTask = shallowRef<{ directory: string; taskId: string }>();
const upstreamTaskIds = shallowRef<string[]>([]);
const tracks = ref<Track[]>([]);
const activePath = ref("");
const player = ref<HTMLAudioElement>();
const playing = ref(false);
const position = ref(0);
const playbackDuration = ref(0);
const playbackError = ref("");
const activeTrack = computed(() => tracks.value.find(track => track.path === activePath.value));
const playable = computed(() => tracks.value.filter(track => track.audio));
const activeIndex = computed(() => playable.value.findIndex(track => track.path === activePath.value));
const lyricsOnly = computed(() => model.value.toLowerCase() === "suno_lyrics");
const canChooseMode = computed(() => /^suno(?:-v6(?:-mini|-wild)?)?$/i.test(model.value));
const showCustom = computed(() => model.value.toLowerCase() === "suno_custom" || canChooseMode.value && custom.value);
const extendModelId = ref("");
const trackName = (track: Track, index: number) => track.title || `作品 ${index + 1}`;
watch(activePath, () => {
  position.value = 0;
  playbackDuration.value = 0;
  playbackError.value = "";
  playing.value = false;
}, { flush: "sync" });

const musicModels = shallowRef<NodeMediaModel[]>([]);
const { selectedModel } = useNodeMediaModelSelection(musicModels, computed({
  get: () => model.value ? JSON.stringify(["aicci", model.value]) : "",
  set: value => { model.value = value ? (JSON.parse(value) as [string, string])[1] : ""; },
}));
const versions = computed(() => {
  const options = selectedModel.value?.rules?.find(rule => rule.field === "mv" || rule.field === "version")?.options;
  if (Array.isArray(options)) return options.flatMap(option => option && typeof option === "object" && "value" in option && typeof option.value === "string" ? [option.value] : []);
  return selectedModel.value?.catalogManaged ? [] : ["suno-v6", "suno-v6-mini", "suno-v6-wild"];
});
// ACT: 工作室表单覆盖描述生成、自定义歌词、歌词生成。依赖人声或原音轨的模型需要专用输入。
const coreMusicModel = /^(?:suno(?:-v6(?:-mini|-wild)?)?|suno_custom|suno_music|suno_lyrics)$/i;
const apiKeyConfigured = computed(() => typeof settings.value.aicciApiKey === "string" && Boolean(settings.value.aicciApiKey.trim().replace(/^Bearer(?:\s+|$)/i, "").trim()));
const keyDraft = ref("");
const savingKey = ref(false);
// ACT: 独立页没有画布项目，交给服务端用账号默认工作区；这里只缓存它的绝对路径用于换取播放直链。
const rootDirectory = ref("");
const workspaceFiles = useWorkspaceFiles(rootDirectory);

// ACT: 预设只写入描述框，用户仍可随意改；避免一上来面对空白输入框。
const presets = [
  { label: "温柔钢琴", prompt: "一首温柔的钢琴曲，旋律舒缓，适合雨天阅读或睡前放松" },
  { label: "电影配乐", prompt: "一段有画面感的电影配乐，弦乐铺底，情绪由安静逐渐推向开阔" },
  { label: "国风电子", prompt: "国风电子，古筝与合成器结合，节奏明快，适合开场或转场" },
  { label: "Lo-fi", prompt: "Lo-fi hip hop，慵懒鼓点，轻微黑胶底噪，适合学习时循环播放" },
  { label: "轻快流行", prompt: "轻快的流行歌曲，明亮吉他，节奏轻盈，适合旅行短片" },
];

const canSubmit = computed(() => {
  if (!apiKeyConfigured.value || running.value || !selectedModel.value) return false;
  return showCustom.value ? instrumental.value || Boolean(lyrics.value.trim()) : Boolean(describe.value.trim());
});

function versionLabel(v: string) {
  if (v === "suno-v6" || v === "chirp-hawk") return "v6（标准）";
  if (v === "suno-v6-mini" || v === "chirp-goose") return "v6 mini（快速）";
  if (v === "suno-v6-wild" || v === "chirp-hawk-wild") return "v6 wild（实验）";
  return v;
}

function formatDuration(value: number) {
  const total = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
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
    await loadMusicModels();
    ElMessage.success("密钥已保存");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "保存失败");
  } finally {
    savingKey.value = false;
  }
}

function clearResults() {
  player.value?.pause();
  activePath.value = "";
  tracks.value = [];
}

function updatePlayback() {
  const audio = player.value;
  if (!audio) return;
  position.value = audio.currentTime;
  playbackDuration.value = Number.isFinite(audio.duration) ? audio.duration : 0;
}

async function playTrack(track: Track) {
  if (!track.audio) return;
  if (activePath.value !== track.path) {
    player.value?.pause();
    activePath.value = track.path;
    await nextTick();
  } else if (player.value && !player.value.paused) {
    player.value.pause();
    return;
  }
  try {
    playbackError.value = "";
    await player.value?.play();
  } catch {
    if (activePath.value === track.path) playbackError.value = "无法开始试听，请重新播放。";
  }
}

function seek(event: Event) {
  if (!player.value || !playbackDuration.value) return;
  const target = event.target as HTMLInputElement;
  player.value.currentTime = Number(target.value);
  updatePlayback();
}

function moveTrack(offset: number) {
  const track = playable.value[activeIndex.value + offset];
  if (track) void playTrack(track);
}

async function parseTracks(files: NodeAudioResult[]): Promise<Track[]> {
  const parsed: Track[] = [];
  const links = await Promise.allSettled(files.map(async file => {
    const lyricsOnly = file.mimeType === "text/plain";
    return {
      path: file.path,
      id: file.music?.id,
      title: file.music?.title,
      audio: lyricsOnly ? undefined : await workspaceFiles.link(file.path),
      lyric: file.music?.lyrics,
      duration: file.music?.duration,
      coverUrl: file.music?.coverUrl,
      showLyric: lyricsOnly,
    };
  }));
  for (const result of links) if (result.status === "fulfilled") parsed.push(result.value);
  if (files.length && !parsed.length) throw new Error("作品已生成，但暂时无法读取播放地址");
  if (parsed.length < files.length) ElMessage.warning("部分作品暂时无法读取播放地址");
  return parsed;
}

async function generate(action: "MUSIC" | "EXTEND" = "MUSIC", extra?: Record<string, unknown>) {
  const choice = selectedModel.value;
  if (running.value || pendingTask.value || !apiKeyConfigured.value || !choice || (action === "EXTEND" ? !extendModelId.value : !canSubmit.value)) return;
  await waitForMusic(async () => {
    const modelId = action === "EXTEND" ? extendModelId.value : choice.modelId;
    const operation = action === "MUSIC" && modelId.toLowerCase() === "suno_lyrics" ? "LYRICS" : action;
    const other: Record<string, unknown> = {
      action: operation,
      ...(modelId === choice.modelId && versions.value.includes(version.value) ? { version: version.value } : {}),
      ...(extra ?? {}),
    };
    if (action === "MUSIC") {
      other.custom = showCustom.value;
      if (showCustom.value) {
        other.title = title.value.trim();
        other.style = style.value.trim();
        other.lyrics = lyrics.value.trim();
        other.instrumental = instrumental.value;
      }
    }
    const prompt = (showCustom.value
      ? [style.value.trim(), lyrics.value.trim()].filter(Boolean).join("\n")
      : describe.value.trim()) || (instrumental.value ? "生成纯音乐" : "");
    // ACT: 目录由服务端解析；这里只在已拿到账号工作区时传绝对路径，不再要求用户理解任何路径概念。
    const directory = await ensureRootDirectory();
    const taskId = crypto.randomUUID();
    pendingTask.value = { directory, taskId };
    upstreamTaskIds.value = [];
    return mediaAi.generateAudio({ directory, providerId: "aicci", modelId, outputDirectory: "assets/generated",
      prompt: action === "MUSIC" ? prompt : "续写", other }, undefined, { taskId, onStatus: updateMusicStatus });
  });
}

function updateMusicStatus(status: NodeMediaTaskStatus) {
  if (status.upstreamTaskIds) upstreamTaskIds.value = status.upstreamTaskIds;
  if (status.state === "succeeded" || status.state === "failed" || status.state === "cancelled"
    || status.state === "interrupted" && status.resumable === false) pendingTask.value = undefined;
}

async function recheckMusic() {
  const task = pendingTask.value;
  if (!task || running.value) return;
  await waitForMusic(() => mediaAi.resumeMedia(task.directory, task.taskId, undefined, { onStatus: updateMusicStatus }) as Promise<NodeAudioResult[]>);
}

async function waitForMusic(run: () => Promise<NodeAudioResult[]>) {
  running.value = true;
  try {
    const files = await run();
    const parsed = await parseTracks(files);
    if (!parsed.length) ElMessage.warning("任务完成，但没有可展示的结果");
    else {
      tracks.value = [...parsed, ...tracks.value];
      if (!activePath.value) activePath.value = parsed.find(track => track.audio)?.path ?? "";
    }
  } catch (error) {
    if ((error as { mediaTaskRejected?: boolean } | null)?.mediaTaskRejected) pendingTask.value = undefined;
    if (error instanceof Error && error.name === "AbortError") return;
    const message = error instanceof Error ? error.message : "生成失败";
    ElMessage.error(message === "工作目录必须是绝对路径" ? "作品保存位置未就绪，请重启应用后再试" : message);
  } finally {
    running.value = false;
  }
}

function extend(track: Track) {
  if (!track.id) return;
  void generate("EXTEND", { audioId: track.id });
}

async function download(track: Track) {
  if (!track.audio || track.downloadPending) return;
  track.downloadPending = true;
  const extension = track.path.split(".").pop() || "mp3";
  const name = `${(track.title || "aicci-music").replace(/[\\/:*?"<>|]/g, "_")}.${extension}`;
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
  } finally {
    track.downloadPending = false;
  }
}

async function loadMusicModels() {
  try {
    const models = await readNodeModels<NodeMediaModel>("media");
    const music = models.filter(item => item.providerId === "aicci" && item.type === "audio" && /^suno/i.test(item.modelId));
    extendModelId.value = music.find(item => item.modelId.toLowerCase() === "suno_extend")?.modelId
      ?? music.find(item => item.modelId.toLowerCase() === "suno")?.modelId ?? "";
    musicModels.value = music.filter(item => coreMusicModel.test(item.modelId));
    if (!musicModels.value.some(item => item.modelId === model.value)) model.value = musicModels.value[0]?.modelId ?? "";
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "无法读取音乐模型");
  }
}

const unsubscribeModels = subscribeNodeModels(type => { if (type === "media") void loadMusicModels(); });
onScopeDispose(() => { unsubscribeModels(); player.value?.pause(); });
onMounted(() => {
  void ensureRootDirectory().catch(() => {});
  void loadMusicModels();
});
</script>

<style scoped lang="scss">
.musicStudio {
  --stage: #15171b;
  --panel: #1d2025;
  --lift: #272b31;
  --line: #414751;
  --text: #f5efdf;
  --muted: #c0bbae;
  --gold: #f3bd78;
  --ink: #302016;
  --danger: #ffad99;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  height: 100svh;
  background: var(--stage);
  color: var(--text);
  font: 14px/1.6 "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;

  :deep(.el-select), :deep(.el-input), :deep(.el-textarea), :deep(.el-switch) {
    --el-fill-color-blank: var(--lift);
    --el-text-color-regular: var(--text);
    --el-text-color-placeholder: var(--muted);
    --el-border-color: var(--line);
    --el-border-color-hover: var(--muted);
    --el-color-primary: var(--gold);
    --el-disabled-bg-color: var(--panel);
    --el-disabled-text-color: var(--muted);
  }
  :deep(.el-textarea__inner) { line-height: 1.7; }
  :deep(.el-button) { --el-button-text-color: var(--text); --el-button-bg-color: var(--lift); --el-button-border-color: var(--line); }
  button { color: inherit; font: inherit; cursor: pointer; }
  button:disabled { cursor: default; opacity: .48; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--gold); outline-offset: 3px; }

  .studioHeader {
    min-height: 67px; padding: 0 max(18px, calc((100vw - 1280px) / 2)); display: flex; align-items: center; gap: 11px;
    border-bottom: 1px solid var(--line); background: var(--panel);
    h1 { margin: 0; font-size: clamp(17px, 2.5vw, 22px); letter-spacing: -.03em; }
    .studioMark { display: grid; place-items: center; height: 35px; width: 35px; border-radius: 10px; color: var(--gold); background: #3a2c24; }
    .headerStatus { margin-left: auto; display: flex; align-items: center; gap: 7px; color: var(--muted); font-size: 12px; white-space: nowrap; }
    .headerStatus i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
    .headerStatus.online { color: #b4d4a3; }
  }

  .studioBody { overflow: auto; scrollbar-gutter: stable; }
  .studioGrid {
    width: min(1280px, 100%); margin: 0 auto; padding: clamp(14px, 3vw, 33px);
    box-sizing: border-box; display: grid; grid-template-columns: minmax(310px, .86fr) minmax(340px, 1.14fr); align-items: start; gap: clamp(16px, 3vw, 38px);
  }
  .session, .collection { min-width: 0; }
  .session { padding: clamp(15px, 3vw, 25px); background: var(--panel); border: 1px solid var(--line); border-radius: 16px; }
  .sessionHead, .collectionHead, .collectionHead > div { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .sessionHead, .collectionHead { margin-bottom: 15px; }
  h2 { margin: 0; font-size: clamp(17px, 2vw, 20px); letter-spacing: -.02em; }
  .sessionHead > svg { color: var(--gold); }
  .collectionHead span { color: var(--muted); font-size: 12px; }
  .keyPanel { margin-bottom: 15px; padding: 11px; border: 1px solid var(--line); background: #332a24; border-radius: 9px; }
  .keyPanel strong { display: block; margin-bottom: 7px; color: var(--gold); font-size: 13px; }
  .keyPanel form { display: flex; align-items: center; gap: 7px; }
  .options { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
  .options label:only-child { grid-column: 1 / -1; }
  label > span { display: block; color: var(--muted); margin-bottom: 5px; font-size: 12px; }
  label :deep(.el-select) { width: 100%; }
  .mode { display: grid; grid-template-columns: repeat(2, 1fr); gap: 4px; margin-bottom: 15px; background: var(--stage); border: 1px solid var(--line); padding: 4px; border-radius: 9px; }
  .mode button { border: 0; background: transparent; padding: 7px 4px; border-radius: 6px; color: var(--muted); }
  .mode button[aria-pressed="true"] { background: var(--lift); color: var(--gold); font-weight: 700; }
  .writing { display: grid; gap: 12px; }
  .presets { display: flex; gap: 6px; flex-wrap: wrap; }
  .presets button, .subtleButton { color: var(--muted); background: transparent; border: 1px solid var(--line); border-radius: 7px; padding: 3px 8px; font-size: 12px; white-space: nowrap; }
  .presets button:hover, .subtleButton:hover { color: var(--text); background: var(--lift); }
  .instrumental { display: flex; align-items: center; justify-content: space-between; }
  .submitRow { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 18px; padding-top: 13px; border-top: 1px solid var(--line); }
  .submitRow small { display: flex; align-items: center; gap: 6px; color: var(--muted); }
  .generateButton, .playButton, .iconButton { display: inline-flex; align-items: center; justify-content: center; gap: 7px; border: 1px solid var(--line); border-radius: 9px; white-space: nowrap; }
  .iconButton { background: transparent; width: 34px; height: 34px; padding: 0; color: var(--muted); flex: none; }
  .iconButton:hover:not(:disabled) { color: var(--text); background: var(--lift); }
  .generateButton, .playButton { border-color: transparent; color: var(--ink); background: var(--gold); font-weight: 750; }
  .generateButton { padding: 8px 13px; }
  .playButton { width: 42px; height: 42px; border-radius: 50%; }

  .monitor {
    display: grid; grid-template-columns: auto minmax(0, 1fr); gap: clamp(15px, 3vw, 28px); align-items: center;
    padding: clamp(15px, 3vw, 26px); min-height: 148px; border: 1px solid var(--line); border-radius: 16px;
    background: linear-gradient(110deg, #3c3028 0%, #252427 54%, var(--panel) 100%);
  }
  .monitorArt { width: clamp(77px, 13vw, 126px); aspect-ratio: 1; color: var(--gold); background: #27201e; border: 1px solid #785740; border-radius: 13px; overflow: hidden; display: grid; place-items: center; }
  .monitorArt img { width: 100%; height: 100%; object-fit: cover; }
  .monitorBody { min-width: 0; }
  .monitorBody > span { display: block; color: var(--gold); font-size: 12px; }
  .monitorBody > strong { display: block; margin: 2px 0 8px; font-size: clamp(17px, 2.7vw, 26px); overflow-wrap: anywhere; line-height: 1.3; }
  .seek { display: grid; align-items: center; grid-template-columns: auto 1fr auto; gap: 7px; }
  .seek span { color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; margin: 0; }
  .seek input { width: 100%; min-width: 0; margin: 0; accent-color: var(--gold); }
  .transportButtons { display: flex; align-items: center; gap: 8px; margin-top: 9px; }
  .transportButtons .iconButton { border: 0; }
  .playbackError { color: var(--danger); margin: 5px 0 0; font-size: 12px; }
  .pending, .emptyText { color: var(--muted); padding: 13px 2px; }
  .pending { display: flex; align-items: center; gap: 8px; }
  .relayReceipt { flex-wrap: wrap; overflow-wrap: anywhere; user-select: text; }
  .pending svg { color: var(--gold); }
  .trackList { display: grid; list-style: none; margin: 17px 0 0; padding: 0; gap: 7px; }
  .trackList li { padding: 8px 9px; border: 1px solid var(--line); background: var(--panel); border-radius: 9px; }
  .trackList li.current { border-color: #977155; }
  .trackRow, .trackActions { display: flex; align-items: center; gap: 8px; }
  .trackText { min-width: 0; flex: 1; }
  .trackText strong { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .trackText small { display: block; color: var(--muted); font-size: 11px; }
  .trackPlay, .trackLyric { color: var(--gold); }
  .trackLyric { width: 34px; display: grid; place-items: center; flex: none; }
  .lyricText { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 240px; overflow: auto; margin: 7px 0 0; padding: 10px; background: var(--stage); border-radius: 7px; color: var(--muted); font: inherit; }
  .spinner { animation: rotate .8s linear infinite; }
}
@keyframes rotate { to { transform: rotate(360deg); } }
@media (max-width: 760px) { .musicStudio .studioGrid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 380px) {
  .musicStudio .studioHeader { padding: 0 10px; gap: 7px; }
  .musicStudio .trackActions { gap: 4px; }
  .musicStudio .trackActions .iconButton { width: 29px; }
}
@media (prefers-reduced-motion: reduce) { .musicStudio .spinner { animation: none; } }
</style>
