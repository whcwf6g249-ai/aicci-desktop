<template>
  <div class="musicStudio">
    <header class="studioHeader">
      <button class="iconButton back" type="button" aria-label="返回首页" title="返回首页" @click="router.push('/home')"><icon-arrow-left :size="20" /></button>
      <span class="studioMark" aria-hidden="true"><icon-wave-sine :size="25" /></span>
      <h1>音乐工作室</h1>
      <span class="connection" :class="{ online: apiKeyConfigured }"><i aria-hidden="true" />{{ apiKeyConfigured ? '已配置密钥' : '待配置密钥' }}</span>
      <button class="subtleButton libraryJump" type="button" @click="collectionHeading?.focus()">曲库</button>
    </header>

    <main class="studioBody">
      <div class="studioGrid">
        <section class="composer" aria-labelledby="creationTitle">
          <div class="composerHead">
            <h2 id="creationTitle">创作新作品</h2>
            <span class="composerArt" aria-hidden="true"><icon-wave-sine :size="44" :stroke-width="1.2" /></span>
          </div>
          <form v-if="!apiKeyConfigured" class="keyPanel" @submit.prevent="saveKey">
            <label for="musicApiKey">配置统一 API 密钥</label>
            <div>
              <el-input id="musicApiKey" v-model="keyDraft" type="password" showPassword placeholder="输入 AICCI 密钥" autocomplete="off" />
              <button class="subtleButton" type="submit" :disabled="savingKey || !keyDraft.trim()">{{ savingKey ? '保存中' : '保存' }}</button>
            </div>
          </form>

          <div v-if="canChooseMode" class="mode" role="group" aria-label="创作方式">
            <button type="button" :aria-pressed="!custom" :disabled="running" @click="custom = false"><icon-sparkles :size="16" />描述生成</button>
            <button type="button" :aria-pressed="custom" :disabled="running" @click="custom = true"><icon-notes :size="16" />自定义歌词</button>
          </div>

          <div class="modelFields">
            <label>
              <span>创作模型</span>
              <el-select v-model="model" filterable :disabled="running || loadingModels" :placeholder="loadingModels ? '读取模型中…' : '选择模型'" aria-label="创作模型">
                <el-option v-for="item in musicModels" :key="item.modelId" :label="item.label" :value="item.modelId" />
              </el-select>
            </label>
            <label v-if="versions.length && !lyricsOnly">
              <span>版本</span>
              <el-select v-model="version" :disabled="running" clearable placeholder="默认" aria-label="模型版本">
                <el-option v-for="item in versions" :key="item" :label="versionLabel(item)" :value="item" />
              </el-select>
            </label>
          </div>
          <div v-if="modelError || apiKeyConfigured && !loadingModels && !musicModels.length" class="notice" role="status">
            <span>{{ modelError || '当前密钥下没有可用的 Suno 创作模型。' }}</span>
            <button class="subtleButton" type="button" @click="loadMusicModels(true)">刷新模型</button>
          </div>

          <div v-if="!showCustom" class="writing">
            <label>
              <span>{{ lyricsOnly ? '歌词主题' : '音乐描述' }}</span>
              <el-input v-model="descriptionField" type="textarea" :rows="5" :maxlength="200" showWordLimit resize="vertical"
                :disabled="running" :aria-label="lyricsOnly ? '歌词主题' : '音乐描述'"
                :placeholder="lyricsOnly ? '例如：写一首关于夏夜告别的歌词' : '用一句话描述场景、情绪与乐器。例如：深夜公路上的低沉电子配乐，逐渐加入鼓点。'" />
            </label>
            <div v-if="!lyricsOnly" class="presets" aria-label="描述示例">
              <button v-for="preset in presets" :key="preset.label" type="button" :disabled="running" @click="describe = preset.prompt">{{ preset.label }}</button>
            </div>
          </div>
          <div v-else class="writing">
            <label>
              <span>歌曲标题 <small>可选</small></span>
              <el-input v-model="title" :maxlength="100" :disabled="running" placeholder="给这首歌起个名字" aria-label="歌曲标题" />
            </label>
            <label>
              <span>曲风</span>
              <el-input v-model="style" type="textarea" :rows="2" :maxlength="120" showWordLimit resize="vertical" :disabled="running" placeholder="例如：独立流行、原声吉他、慢节奏" aria-label="曲风" />
            </label>
            <label v-if="!instrumental">
              <span>歌词</span>
              <el-input v-model="lyrics" type="textarea" :rows="4" :maxlength="lyricsLimit" showWordLimit resize="vertical" :disabled="running"
                placeholder="[Verse] 写下主歌…&#10;[Chorus] 写下副歌…" aria-label="歌词" />
            </label>
            <div class="instrumental"><span>纯音乐</span><el-switch v-model="instrumental" :disabled="running" aria-label="纯音乐" /></div>
          </div>

          <div class="submitRow">
            <button class="generateButton" type="button" :disabled="running || libraryLoading || (!pendingJobs.length && !canSubmit)"
              @click="pendingJobs.length ? recheckMusic(pendingJobs[0]) : generate()">
              <icon-loader-2 v-if="running" class="spinner" :size="19" /><icon-sparkles v-else :size="19" />
              {{ running ? '生成中…' : pendingJobs.length ? '复查生成任务' : lyricsOnly ? '生成歌词' : '生成音乐' }}
            </button>
            <div class="submitInfo">
              <small><icon-folder :size="14" aria-hidden="true" />作品自动保存到当前工作区</small>
              <mediaPrice v-if="musicPriceInput" :quote="musicPrice" unavailableText="暂无报价" />
            </div>
          </div>
        </section>

        <section class="collection" aria-labelledby="collectionTitle">
          <div class="collectionHead">
            <div class="collectionTitle"><h2 id="collectionTitle" ref="collectionHeading" tabindex="-1">我的曲库</h2><span>{{ tracks.length }} 项</span></div>
            <button class="iconButton" type="button" :disabled="libraryLoading || running" aria-label="刷新曲库" title="刷新曲库" @click="loadLibrary"><icon-refresh :size="19" /></button>
          </div>
          <div class="libraryTools">
            <div class="filters" role="group" aria-label="筛选作品">
              <button v-for="item in filters" :key="item.value" type="button" :aria-pressed="filter === item.value" @click="filter = item.value">{{ item.label }}</button>
            </div>
            <div class="searchBox">
              <icon-search :size="17" aria-hidden="true" />
              <input v-model="search" type="search" aria-label="搜索作品" placeholder="搜索作品" />
            </div>
          </div>

          <div v-if="running || pendingJobs.length || taskError || upstreamTaskIds.length" class="taskState" :class="{ hasError: taskError }" role="status">
            <icon-loader-2 v-if="running" class="spinner" :size="20" /><icon-info-circle v-else :size="20" />
            <div>
              <strong>{{ running ? (upstreamTaskIds.length ? '中转站已接单，正在等待作品' : '正在检查生成任务') : taskError ? '生成任务需要处理' : pendingJobs.length ? '有待复查的生成任务' : '作品已回填曲库' }}</strong>
              <p v-if="taskError">{{ taskError }}</p>
              <p v-if="upstreamTaskIds.length">中转站任务 ID <code>{{ upstreamTaskIds.join('、') }}</code></p>
            </div>
            <button v-if="!running && !pendingJobs.length" class="iconButton" type="button" aria-label="关闭任务提示" @click="taskError = ''; upstreamTaskIds = []"><icon-x :size="17" /></button>
          </div>

          <div v-if="libraryError" class="notice" role="status">
            <span>{{ libraryError }}</span>
            <button type="button" class="subtleButton" :disabled="libraryLoading" @click="loadLibrary">重新读取</button>
          </div>
          <ul v-if="filteredTracks.length" class="trackList">
            <li v-for="track in filteredTracks" :key="track.path" :class="{ current: track.path === activePath }">
              <div class="trackRow">
                <button v-if="track.isAudio" class="trackArt cover" :data-tone="track.tone" type="button"
                  :aria-label="(track.path === activePath && playing ? '暂停 ' : '试听 ') + track.title" @click="playTrack(track)">
                  <img v-if="track.coverUrl" :src="track.coverUrl" alt="" loading="lazy" referrerpolicy="no-referrer" @error="track.coverUrl = undefined" />
                  <component :is="track.path === activePath && playing ? IconPlayerPause : IconPlayerPlay" :size="17" fill="currentColor" />
                </button>
                <button v-else class="trackArt lyricCover" type="button" :aria-label="'查看歌词 ' + track.title" :aria-expanded="track.showLyric" @click="track.showLyric = !track.showLyric"><icon-notes :size="20" /></button>
                <div class="trackText">
                  <strong :title="track.title">{{ track.title }}</strong>
                  <small>{{ track.isAudio ? '歌曲' : '歌词' }} <span aria-hidden="true">·</span> {{ dateFormatter.format(track.createdAt) }}</small>
                </div>
                <span v-if="track.duration" class="trackTime">{{ formatDuration(track.duration) }}</span>
                <div class="trackActions">
                  <button class="iconButton favorite" :class="{ starred: track.favorite }" type="button" :aria-pressed="track.favorite" :aria-label="(track.favorite ? '取消收藏 ' : '收藏 ') + track.title"
                    :title="track.favorite ? '取消收藏' : '收藏'" :disabled="track.favoritePending" @click="toggleFavorite(track)"><icon-heart :size="18" :fill="track.favorite ? 'currentColor' : 'none'" /></button>
                  <button v-if="track.lyric && track.isAudio" class="iconButton" type="button" :aria-expanded="track.showLyric" aria-label="查看歌词" title="查看歌词" @click="track.showLyric = !track.showLyric"><icon-notes :size="18" /></button>
                  <button v-if="track.lyric && !track.isAudio && canUseLyrics" class="subtleButton useLyric" type="button" :disabled="running || !!pendingJobs.length" @click="useLyrics(track)">写入创作</button>
                  <button v-if="track.id && track.isAudio && extendModelId" class="iconButton" type="button" :disabled="running || !!pendingJobs.length || !apiKeyConfigured"
                    aria-label="续写歌曲" title="续写歌曲" @click="generate(track)"><icon-player-track-next :size="18" /></button>
                  <button v-if="track.isAudio" class="iconButton" type="button" :disabled="track.downloadPending" aria-label="下载音频" title="下载音频" @click="download(track)"><icon-download :size="18" /></button>
                </div>
              </div>
              <pre v-if="track.lyric && track.showLyric" class="lyricText">{{ track.lyric }}</pre>
            </li>
          </ul>
          <div v-else-if="!libraryError" class="libraryEmpty">
            <div class="emptyArt" aria-hidden="true"><icon-disc :size="65" :stroke-width="1.15" /></div>
            <h3>{{ libraryLoading ? '正在读取曲库' : tracks.length ? '没有匹配的作品' : '曲库里还没有作品' }}</h3>
            <p v-if="!libraryLoading">{{ tracks.length ? '试试其他筛选或关键词。' : '生成完成的歌曲和歌词会出现在这里。' }}</p>
            <button v-if="tracks.length" class="subtleButton" type="button" @click="filter = 'all'; search = ''">查看全部作品</button>
          </div>
        </section>
      </div>
    </main>

    <footer class="playerDock" aria-label="试听播放器">
      <div class="playerTrack">
        <span class="cover dockArt" :data-tone="activeTrack?.tone" aria-hidden="true">
          <img v-if="activeTrack?.coverUrl" :src="activeTrack.coverUrl" alt="" referrerpolicy="no-referrer" @error="activeTrack.coverUrl = undefined" />
          <icon-disc v-else :size="23" />
        </span>
        <div><strong>{{ activeTrack?.title || '试听播放器' }}</strong><small :class="{ playbackError }" role="status">{{ playbackError || (linking ? '正在读取音频…' : activeTrack ? '我的曲库' : '从曲库选择歌曲') }}</small></div>
      </div>
      <audio v-if="audioUrl" ref="player" :src="audioUrl" preload="metadata" @timeupdate="updatePlayback" @loadedmetadata="updatePlayback"
        @play="playing = true" @pause="playing = false" @ended="playing = false" @error="playbackError = '音频读取失败，点播放重试。'" />
      <div class="transportButtons">
        <button class="iconButton" type="button" :disabled="activeIndex < 1" aria-label="上一首" title="上一首" @click="moveTrack(-1)"><icon-player-skip-back :size="18" /></button>
        <button class="playButton" type="button" :disabled="!activeTrack || linking" :aria-label="playing ? '暂停' : '播放'" @click="activeTrack && playTrack(activeTrack)">
          <component :is="playing ? IconPlayerPause : IconPlayerPlay" :size="19" fill="currentColor" />
        </button>
        <button class="iconButton" type="button" :disabled="activeIndex < 0 || activeIndex >= playable.length - 1" aria-label="下一首" title="下一首" @click="moveTrack(1)"><icon-player-skip-forward :size="18" /></button>
      </div>
      <div class="seek">
        <span>{{ formatDuration(position) }}</span>
        <input type="range" min="0" :max="playbackDuration || 0" step="0.1" :value="position" :disabled="!playbackDuration" aria-label="播放进度" @input="seek" />
        <span>{{ formatDuration(playbackDuration || activeTrack?.duration || 0) }}</span>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import axios from "axios";
import { computed, nextTick, onMounted, onScopeDispose, ref, shallowRef, watch } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import {
  IconArrowLeft, IconDisc, IconDownload, IconFolder, IconHeart, IconInfoCircle, IconLoader2, IconNotes,
  IconPlayerPause, IconPlayerPlay, IconPlayerSkipBack, IconPlayerSkipForward, IconPlayerTrackNext, IconRefresh,
  IconSearch, IconSparkles, IconWaveSine, IconX,
} from "@tabler/icons-vue";
import http from "@/lib/http";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { readNodeModels, subscribeNodeModels, useNodeAi, useNodeMediaModelSelection,
  type NodeAudioResult, type NodeMediaModel, type NodeMediaTaskStatus } from "@toonflow/nodes-scaffold/runtime";
import { saveSettings, settings } from "@/stores/settings";
import mediaPrice from "@toonflow/node-shared/mediaPrice";
import { useMediaPrice } from "@toonflow/node-shared/useMediaPrice";

type Track = {
  path: string;
  title: string;
  isAudio: boolean;
  createdAt: number;
  tone: number;
  id?: string;
  lyric?: string;
  duration?: number;
  coverUrl?: string;
  showLyric?: boolean;
  favorite: boolean;
  favoritePending?: boolean;
  downloadPending?: boolean;
};
type MusicJob = { taskId: string; createdAt: number };

const outputDirectory = "assets/musicStudio";
const lyricsLimit = 3000;
const entryPattern = /^task(\d{13})([a-f\d]{8})([a-f\d]{4})(4[a-f\d]{3})([89ab][a-f\d]{3})([a-f\d]{12})\.job$/;
const filters = [
  { value: "all", label: "全部" }, { value: "favorites", label: "收藏" },
  { value: "songs", label: "歌曲" }, { value: "lyrics", label: "歌词" },
] as const;
const presets = [
  { label: "温柔钢琴", prompt: "一首温柔的钢琴曲，旋律舒缓，适合雨天阅读或睡前放松" },
  { label: "电影配乐", prompt: "一段有画面感的电影配乐，弦乐铺底，情绪由安静逐渐推向开阔" },
  { label: "国风电子", prompt: "国风电子，古筝与合成器结合，节奏明快，适合开场或转场" },
  { label: "Lo-fi", prompt: "Lo-fi hip hop，慵懒鼓点，轻微黑胶底噪，适合学习时循环播放" },
  { label: "轻快流行", prompt: "轻快的流行歌曲，明亮吉他，节奏轻盈，适合旅行短片" },
];

const router = useRouter();
const mediaAi = useNodeAi();
const lifecycle = new AbortController();
const rootDirectory = ref("");
const workspaceFiles = useWorkspaceFiles(rootDirectory);
const collectionHeading = ref<HTMLHeadingElement>();
const dateFormatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const tracks = ref<Track[]>([]);
const pendingJobs = shallowRef<MusicJob[]>([]);
const upstreamTaskIds = shallowRef<string[]>([]);
const taskError = ref("");
const libraryLoading = ref(true);
const libraryError = ref("");
let studioDirectoryReady = false;
const running = ref(false);
const filter = ref<typeof filters[number]["value"]>("all");
const search = ref("");
const filteredTracks = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return tracks.value.filter(track => {
    if (filter.value === "favorites" && !track.favorite || filter.value === "songs" && !track.isAudio || filter.value === "lyrics" && track.isAudio) return false;
    return !query || track.title.toLocaleLowerCase().includes(query) || track.lyric?.toLocaleLowerCase().includes(query);
  });
});

const activePath = ref("");
const audioUrl = ref("");
const player = ref<HTMLAudioElement>();
const playing = ref(false);
const linking = ref(false);
const position = ref(0);
const playbackDuration = ref(0);
const playbackError = ref("");
const activeTrack = computed(() => tracks.value.find(track => track.path === activePath.value));
const playable = computed(() => tracks.value.filter(track => track.isAudio));
const activeIndex = computed(() => playable.value.findIndex(track => track.path === activePath.value));
let playbackRequest = 0;

const model = ref("");
const custom = ref(false);
const version = ref("");
const title = ref("");
const style = ref("");
const lyrics = ref("");
const instrumental = ref(false);
const describe = ref("");
const lyricTheme = ref("");
const musicModels = shallowRef<NodeMediaModel[]>([]);
const extendModelId = ref("");
const loadingModels = ref(true);
const modelError = ref("");
let modelsRequest = 0;
const commonMusicModel = /^suno(?:-v6(?:-mini|-wild)?)?$/i;
const customModel = /^suno_custom$/i;
const lyricsOnly = computed(() => model.value.toLowerCase() === "suno_lyrics");
const descriptionField = computed({
  get: () => lyricsOnly.value ? lyricTheme.value : describe.value,
  set: value => { if (lyricsOnly.value) lyricTheme.value = value; else describe.value = value; },
});
const canChooseMode = computed(() => commonMusicModel.test(model.value));
const showCustom = computed(() => customModel.test(model.value) || canChooseMode.value && custom.value);
const lyricsModel = computed(() => musicModels.value.find(item => customModel.test(item.modelId) || commonMusicModel.test(item.modelId)));
const canUseLyrics = computed(() => showCustom.value || Boolean(lyricsModel.value));
const { selectedModel } = useNodeMediaModelSelection(musicModels, computed({
  get: () => model.value ? JSON.stringify(["aicci", model.value]) : "",
  set: value => { model.value = value ? (JSON.parse(value) as [string, string])[1] : ""; },
}));
const versions = computed(() => {
  const options = selectedModel.value?.rules?.find(rule => rule.field === "mv" || rule.field === "version")?.options;
  if (Array.isArray(options)) return options.flatMap(option => option && typeof option === "object" && "value" in option && typeof option.value === "string" ? [option.value] : []);
  return selectedModel.value?.catalogManaged ? [] : ["suno-v6", "suno-v6-mini", "suno-v6-wild"];
});
watch(versions, choices => { if (!choices.includes(version.value)) version.value = ""; });
const apiKeyConfigured = computed(() => typeof settings.value.aicciApiKey === "string" && Boolean(settings.value.aicciApiKey.trim().replace(/^Bearer(?:\s+|$)/i, "").trim()));
const keyDraft = ref("");
const savingKey = ref(false);
const canSubmit = computed(() => apiKeyConfigured.value && !loadingModels.value && selectedModel.value &&
  (showCustom.value ? instrumental.value || Boolean(lyrics.value.trim()) : Boolean(descriptionField.value.trim())));
const musicPriceInput = computed(() => apiKeyConfigured.value && rootDirectory.value && !pendingJobs.value.length ? getMusicInput() : undefined);
const musicPrice = useMediaPrice(mediaAi, "audio", () => musicPriceInput.value, () => selectedModel.value?.supportsPrice === true, () => rootDirectory.value);

function versionLabel(value: string) {
  if (value === "suno-v6" || value === "chirp-hawk") return "v6 标准";
  if (value === "suno-v6-mini" || value === "chirp-goose") return "v6 mini";
  if (value === "suno-v6-wild" || value === "chirp-hawk-wild") return "v6 wild";
  return value;
}

function formatDuration(value: number) {
  const total = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

async function ensureRootDirectory() {
  if (!rootDirectory.value) {
    const listing = await http<{ absolutePath: string }>({ method: "GET", url: "/api/workspaces/list", signal: lifecycle.signal });
    if (!listing.absolutePath) throw new Error("无法定位音乐工作区");
    rootDirectory.value = listing.absolutePath;
  }
  return rootDirectory.value;
}

async function saveKey() {
  const key = keyDraft.value.trim();
  if (!key || savingKey.value) return;
  savingKey.value = true;
  try {
    await saveSettings(() => ({ aicciApiKey: key }));
    keyDraft.value = "";
    ElMessage.success("密钥已保存");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "保存失败");
  } finally {
    savingKey.value = false;
  }
}

function jobPath(job: MusicJob) {
  return outputDirectory + "/task" + job.createdAt + job.taskId.replaceAll("-", "") + ".job";
}

function favoritePath(path: string) {
  return outputDirectory + "/star" + path.slice(outputDirectory.length + 1);
}

function readTracks(files: NodeAudioResult[], job: MusicJob, favorites: Set<string>) {
  const prefix = outputDirectory + "/audio" + job.taskId.replaceAll("-", "");
  return files.flatMap((file, index): Track[] => {
    if (!file.path.startsWith(prefix) || file.path.slice(prefix.length).includes("/")) return [];
    const isAudio = file.mimeType !== "text/plain";
    return [{
      path: file.path, isAudio, createdAt: job.createdAt, title: file.music?.title?.trim() || (isAudio ? "未命名歌曲 " : "未命名歌词 ") + (index + 1),
      id: file.music?.id, lyric: file.music?.lyrics, duration: file.music?.duration,
      coverUrl: file.music?.coverUrl, tone: (job.createdAt + index) % 4, favorite: favorites.has(favoritePath(file.path)),
    }];
  });
}

async function loadLibrary() {
  libraryLoading.value = true;
  libraryError.value = "";
  try {
    const directory = await ensureRootDirectory();
    const listing = await workspaceFiles.list(outputDirectory, lifecycle.signal).catch(error => {
      if (axios.isAxiosError(error) && error.response?.status === 404) return undefined;
      throw error;
    });
    studioDirectoryReady = Boolean(listing);
    const entries = listing?.entries.filter(entry => entry.type === "file") ?? [];
    const favorites = new Set(entries.filter(entry => entry.name.startsWith("staraudio")).map(entry => entry.path));
    const existingFiles = new Set(entries.map(entry => entry.path));
    const jobs = entries.flatMap(entry => {
      const match = entryPattern.exec(entry.name);
      return match ? [{ createdAt: Number(match[1]), taskId: match.slice(2).join("-") }] : [];
    }).sort((a, b) => b.createdAt - a.createdAt);
    const results: Track[] = [];
    const unfinished: MusicJob[] = [];
    let pendingReceipt: string[] | undefined;
    for (let index = 0; index < jobs.length; index += 100) {
      const batch = jobs.slice(index, index + 100);
      const statuses = await http<NodeMediaTaskStatus[]>({
        method: "POST", url: "/api/ai/media/tasks/status", data: { directory, taskIds: batch.map(job => job.taskId) }, signal: lifecycle.signal,
      });
      const byId = new Map(statuses.map(status => [status.taskId, status]));
      for (const job of batch) {
        const status = byId.get(job.taskId);
        if (status?.state === "running" || status?.state === "interrupted" && status.resumable) {
          unfinished.push(job);
          if (unfinished.length === 1) pendingReceipt = status.upstreamTaskIds;
        }
        if (status?.state === "succeeded" && status.result?.data) {
          results.push(...readTracks(status.result.data.filter(file => file.mediaType === "audio"), job, favorites).filter(track => existingFiles.has(track.path)));
        }
      }
    }
    tracks.value = results;
    pendingJobs.value = unfinished;
    if (pendingReceipt?.length) upstreamTaskIds.value = pendingReceipt;
    if (!activeTrack.value) {
      if (activePath.value) resetPlayback();
      activePath.value = playable.value[0]?.path ?? "";
    }
  } catch (error) {
    if (lifecycle.signal.aborted) return;
    libraryError.value = error instanceof Error ? "曲库读取失败 · " + error.message : "曲库读取失败";
  } finally {
    libraryLoading.value = false;
  }
}

function resetPlayback() {
  playbackRequest++;
  player.value?.pause();
  audioUrl.value = "";
  linking.value = false;
  playing.value = false;
  position.value = 0;
  playbackDuration.value = 0;
  playbackError.value = "";
}

function updatePlayback() {
  const audio = player.value;
  if (!audio) return;
  position.value = audio.currentTime;
  playbackDuration.value = Number.isFinite(audio.duration) ? audio.duration : 0;
}

async function playTrack(track: Track) {
  if (activePath.value === track.path && linking.value) return;
  if (activePath.value === track.path && player.value && !player.value.paused) {
    player.value.pause();
    return;
  }
  if (activePath.value !== track.path || playbackError.value && player.value?.error) resetPlayback();
  activePath.value = track.path;
  const request = ++playbackRequest;
  playbackError.value = "";
  try {
    if (!audioUrl.value) {
      linking.value = true;
      const url = await workspaceFiles.link(track.path);
      if (request !== playbackRequest) return;
      audioUrl.value = url;
      await nextTick();
    }
    if (request === playbackRequest) await player.value?.play();
  } catch {
    if (request === playbackRequest) playbackError.value = "无法开始试听，点播放重试。";
  } finally {
    if (request === playbackRequest) linking.value = false;
  }
}

function seek(event: Event) {
  if (!player.value || !playbackDuration.value) return;
  player.value.currentTime = Number((event.target as HTMLInputElement).value);
  updatePlayback();
}

function moveTrack(offset: number) {
  const track = playable.value[activeIndex.value + offset];
  if (track) void playTrack(track);
}

function useLyrics(track: Track) {
  if (!track.lyric || !canUseLyrics.value) return;
  if (!showCustom.value) model.value = lyricsModel.value!.modelId;
  custom.value = true;
  instrumental.value = false;
  lyrics.value = track.lyric.slice(0, lyricsLimit);
  if (track.lyric.length > lyricsLimit) ElMessage.warning("创作表单已填入歌词的前 3000 字，全文可在曲库查看。");
  title.value = track.title.slice(0, 100);
  document.getElementById("creationTitle")?.scrollIntoView({ block: "nearest" });
}

function clearPending(job: MusicJob) {
  pendingJobs.value = pendingJobs.value.filter(item => item.taskId !== job.taskId);
}

function updateMusicStatus(job: MusicJob, status: NodeMediaTaskStatus) {
  if (status.upstreamTaskIds) upstreamTaskIds.value = status.upstreamTaskIds;
  if (status.state === "succeeded" || status.state === "failed" || status.state === "cancelled"
    || status.state === "interrupted" && status.resumable === false) clearPending(job);
}

function getMusicInput(source?: Track) {
  const choice = selectedModel.value;
  const modelId = source ? extendModelId.value : choice?.modelId;
  if (!modelId || source && !source.id) return;
  const action = source ? "EXTEND" : lyricsOnly.value ? "LYRICS" : "MUSIC";
  const writingCustom = action === "MUSIC" && showCustom.value;
  const prompt = source ? "续写" : writingCustom
    ? [style.value.trim(), instrumental.value ? "" : lyrics.value.trim()].filter(Boolean).join("\n") || "生成纯音乐"
    : descriptionField.value.trim();
  const other = {
    action, ...(modelId === choice?.modelId && versions.value.includes(version.value) ? { version: version.value } : {}),
    ...(source ? { audioId: source.id } : { custom: writingCustom }),
    ...(writingCustom ? { title: title.value.trim(), style: style.value.trim(), lyrics: instrumental.value ? "" : lyrics.value.trim(), instrumental: instrumental.value } : {}),
  };
  return { providerId: "aicci", modelId, outputDirectory, prompt, other };
}

async function generate(source?: Track) {
  if (running.value || libraryLoading.value || pendingJobs.value.length || !apiKeyConfigured.value || !source && !canSubmit.value) return;
  const input = getMusicInput(source);
  if (!input) return;
  const job = { taskId: crypto.randomUUID(), createdAt: Date.now() };
  await waitForMusic(job, async () => {
    const directory = await ensureRootDirectory();
    if (!studioDirectoryReady) {
      for (const path of ["assets", outputDirectory]) {
        await workspaceFiles.mkdir(path).catch(error => {
          if (!axios.isAxiosError(error) || error.response?.status !== 409) throw error;
        });
      }
    }
    // ACT: 先落任务回执索引，再提交生成。页面离开后仍以服务端任务记录作为作品来源。
    await workspaceFiles.write(jobPath(job), "", true, lifecycle.signal).catch(error => {
      studioDirectoryReady = false;
      throw error;
    });
    studioDirectoryReady = true;
    pendingJobs.value = [job, ...pendingJobs.value];
    return mediaAi.generateAudio({ directory, ...input }, undefined, {
      taskId: job.taskId, onStatus: status => updateMusicStatus(job, status),
    });
  });
}

async function recheckMusic(job: MusicJob) {
  if (running.value) return;
  await waitForMusic(job, async () => {
    const files = await mediaAi.resumeMedia(await ensureRootDirectory(), job.taskId, undefined, { onStatus: status => updateMusicStatus(job, status) });
    return files.filter(file => file.mediaType === "audio");
  });
}

async function waitForMusic(job: MusicJob, run: () => Promise<NodeAudioResult[]>) {
  running.value = true;
  taskError.value = "";
  upstreamTaskIds.value = [];
  try {
    const files = await run();
    const parsed = readTracks(files, job, new Set());
    clearPending(job);
    if (!parsed.length) {
      taskError.value = "任务完成，但没有可展示的作品。";
      return;
    }
    const paths = new Set(parsed.map(track => track.path));
    tracks.value = [...parsed, ...tracks.value.filter(track => !paths.has(track.path))].sort((a, b) => b.createdAt - a.createdAt);
    filter.value = "all";
    search.value = "";
    if (!activePath.value) activePath.value = parsed.find(track => track.isAudio)?.path ?? "";
  } catch (error) {
    if (lifecycle.signal.aborted) return;
    if ((error as { mediaTaskRejected?: boolean } | null)?.mediaTaskRejected) clearPending(job);
    taskError.value = error instanceof Error ? error.message : "生成失败";
  } finally {
    running.value = false;
  }
}

async function toggleFavorite(track: Track) {
  if (track.favoritePending) return;
  track.favoritePending = true;
  try {
    const path = favoritePath(track.path);
    if (track.favorite) {
      await workspaceFiles.remove(path).catch(error => {
        if (!axios.isAxiosError(error) || error.response?.status !== 404) throw error;
      });
    } else await workspaceFiles.write(path, "");
    track.favorite = !track.favorite;
  } catch {
    ElMessage.error("收藏状态保存失败");
  } finally {
    track.favoritePending = false;
  }
}

async function download(track: Track) {
  if (track.downloadPending) return;
  track.downloadPending = true;
  try {
    const extension = track.path.split(".").pop() || "mp3";
    const name = track.title.replace(/[\\/:*?"<>|]/g, "_") + "." + extension;
    const response = await fetch(await workspaceFiles.link(track.path), { signal: lifecycle.signal });
    if (!response.ok) throw new Error("下载失败（HTTP " + response.status + "）");
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (error) {
    if (!lifecycle.signal.aborted) ElMessage.error(error instanceof Error ? error.message : "下载失败");
  } finally {
    track.downloadPending = false;
  }
}

async function loadMusicModels(fresh = false) {
  const request = ++modelsRequest;
  loadingModels.value = true;
  modelError.value = "";
  try {
    const models = await readNodeModels<NodeMediaModel>("media", lifecycle.signal, fresh);
    if (request !== modelsRequest) return;
    const music = models.filter(item => item.providerId === "aicci" && item.type === "audio" && /^suno/i.test(item.modelId));
    extendModelId.value = music.find(item => item.modelId.toLowerCase() === "suno_extend")?.modelId
      ?? music.find(item => item.modelId.toLowerCase() === "suno")?.modelId ?? "";
    musicModels.value = music.filter(item => commonMusicModel.test(item.modelId) || /^(suno_custom|suno_music|suno_lyrics)$/i.test(item.modelId));
    if (!musicModels.value.some(item => item.modelId === model.value)) model.value = musicModels.value.find(item => commonMusicModel.test(item.modelId))?.modelId ?? musicModels.value[0]?.modelId ?? "";
  } catch (error) {
    if (!lifecycle.signal.aborted && request === modelsRequest) modelError.value = error instanceof Error ? error.message : "无法读取音乐模型";
  } finally {
    if (request === modelsRequest) loadingModels.value = false;
  }
}

const unsubscribeModels = subscribeNodeModels(type => { if (type === "media") void loadMusicModels(); });
onScopeDispose(() => { lifecycle.abort(); unsubscribeModels(); resetPlayback(); });
onMounted(() => { void loadLibrary(); void loadMusicModels(); });
</script>

<style scoped lang="scss">
.musicStudio {
  --stage: #161419;
  --surface: #201d25;
  --subtle: #28242e;
  --line: #3f3949;
  --ink: #f9f3f8;
  --muted: #c3b9cc;
  --violet: #d5b9ff;
  --violetSubtle: #3f3050;
  --lime: #d8ed9d;
  --limeInk: #28300e;
  --danger: #ffb9aa;
  --desk: #211e26;
  --shadow: #08050e38;
  --el-fill-color-blank: var(--stage);
  --el-text-color-primary: var(--ink);
  --el-text-color-regular: var(--ink);
  --el-text-color-placeholder: var(--muted);
  --el-border-color: var(--line);
  --el-border-color-hover: var(--muted);
  --el-color-primary: var(--violet);
  --el-disabled-bg-color: var(--subtle);
  --el-disabled-text-color: var(--muted);
  color-scheme: dark;
  height: 100vh;
  height: 100dvh;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  color: var(--ink);
  background: var(--stage);
}

:global(html[theme-mode="light"] .musicStudio) {
  --stage: #f5f1ed;
  --surface: #fffcf8;
  --subtle: #f0e9f0;
  --line: #dbd0dc;
  --ink: #272030;
  --muted: #655b6d;
  --violet: #684498;
  --violetSubtle: #ece1f5;
  --lime: #d5ea96;
  --danger: #962e23;
  --desk: #fffbf8;
  --shadow: #35114510;
  color-scheme: light;
}

.musicStudio :where(button) {
  font: inherit;
  cursor: pointer;
  color: inherit;
}

.musicStudio button:disabled { cursor: default; opacity: 0.55; }
.musicStudio :is(button, input[type="range"], input[type="search"]):focus-visible {
  outline: 2px solid var(--violet);
  outline-offset: 3px;
}

.studioHeader {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px clamp(16px, 4vw, 60px);
  border-bottom: 1px solid var(--line);
  background: var(--surface);
}

h1, h2, h3, p { margin: 0; }
h1 { font-size: 16px; font-weight: 750; }
h2 { font-size: clamp(21px, 2.4vw, 29px); letter-spacing: -0.045em; line-height: 1.2; }
.studioMark {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
  color: #301d45;
  background: #d9c2fb;
}

.connection {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-inline-start: auto;
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}

.connection i { width: 7px; height: 7px; border-radius: 50%; background: #e09967; }
.connection.online i { background: #83ab69; }
.studioBody { min-width: 0; overflow: auto; overscroll-behavior: contain; }
.studioGrid {
  max-width: 1490px;
  margin-inline: auto;
  display: grid;
  grid-template-columns: minmax(310px, 400px) minmax(0, 1fr);
  align-items: start;
  gap: clamp(18px, 3vw, 44px);
  padding: clamp(18px, 3vw, 42px) clamp(16px, 4vw, 60px) 32px;
}

.composer {
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 24px;
  box-shadow: 0 8px 24px var(--shadow);
}

.composerHead {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  min-height: 96px;
  display: flex;
  align-items: center;
  padding: 20px 22px;
  color: #2c1d3b;
  background: linear-gradient(112deg, #ddc6fc 12%, #edcee3 68%, #e7d9b4);
}
.composerHead::before {
  position: absolute;
  inset: -60px -80px -60px 48%;
  z-index: -1;
  content: "";
  background: repeating-radial-gradient(ellipse at 70% 50%, #6d4c872a 0 1px, transparent 1px 10px);
  transform: rotate(-22deg);
}
.composerArt {
  position: absolute;
  inset-inline-end: 23px;
  opacity: 0.75;
  display: grid;
  place-items: center;
  width: 57px;
  height: 57px;
  color: #47315e;
  border-radius: 50%;
  border: 1px solid #674c8670;
  background: #ead8f5b0;
}
.composerHead h2 { max-width: calc(100% - 70px); }

.keyPanel, .modelFields, .writing, .submitRow, .mode, .composer .notice { margin-inline: 20px; }
.keyPanel, .modelFields, .writing { margin-top: 18px; }
.keyPanel {
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 13px;
  background: var(--subtle);
  font-size: 13px;
}
.keyPanel > div { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.modelFields { display: flex; gap: 10px; }
.modelFields label { flex: 1 1 0; min-width: 0; }
.modelFields label:first-child { flex-grow: 1.4; }
label { display: grid; gap: 7px; font-size: 13px; font-weight: 600; }
label small { margin-inline-start: 5px; color: var(--muted); font-weight: 400; }
label :deep(.el-select) { width: 100%; }
.writing { display: grid; gap: 13px; }
.writing :deep(.el-textarea__inner) { padding: 11px 12px 23px; line-height: 1.65; min-height: 65px !important; }
.writing :deep(.el-input__count) { color: var(--muted); }

.mode {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 4px;
  gap: 4px;
  margin-top: 18px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--stage);
}
.mode button, .filters button, .subtleButton, .iconButton {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  background: transparent;
  border: 0;
  border-radius: 8px;
}
.mode button { min-height: 36px; padding-inline: 5px; font-size: 13px; }
.mode button[aria-pressed="true"], .filters button[aria-pressed="true"] { background: var(--violetSubtle); color: var(--violet); font-weight: 650; }
.mode button:not(:disabled):not([aria-pressed="true"]):hover, .filters button:not([aria-pressed="true"]):hover, .subtleButton:not(:disabled):hover, .iconButton:not(:disabled):hover { background: var(--subtle); }
.iconButton { flex: 0 0 34px; width: 34px; height: 34px; color: var(--muted); }
.subtleButton { min-height: 32px; padding: 4px 8px; white-space: nowrap; font-size: 12px; color: var(--violet); }
.studioHeader .back { margin-inline-start: -5px; }
.studioHeader .libraryJump { display: none; }

.presets { display: flex; flex-wrap: wrap; gap: 6px; }
.presets button {
  min-height: 30px;
  padding: 3px 9px;
  color: var(--muted);
  border-radius: 8px;
  border: 1px solid var(--line);
  background: transparent;
  font-size: 12px;
}
.presets button:hover:not(:disabled) { color: var(--violet); background: var(--violetSubtle); }
.instrumental { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
.instrumental :deep(.el-switch) { --el-switch-on-color: #7b53a5; }
.submitRow { display: grid; justify-items: center; gap: 9px; margin-top: 19px; margin-bottom: 17px; }
.submitInfo { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px 12px; }
.submitRow small { display: flex; align-items: center; gap: 5px; color: var(--muted); font-size: 11px; }
.generateButton {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  min-height: 45px;
  width: 100%;
  border: 1px solid #b2c97b;
  border-radius: 12px;
}
.musicStudio .generateButton { background: var(--lime); color: var(--limeInk); font-size: 14px; font-weight: 750; }
.generateButton:hover:not(:disabled), .playButton:hover:not(:disabled) { filter: brightness(1.07); }

.collection { min-width: 0; }
.collectionHead { display: flex; justify-content: space-between; align-items: center; gap: 10px; min-height: 46px; }
.collectionTitle { display: flex; align-items: baseline; gap: 10px; }
.collectionTitle span { color: var(--muted); white-space: nowrap; font-size: 12px; }
.libraryTools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 0 14px;
  border-bottom: 1px solid var(--line);
}
.filters { display: flex; align-items: center; gap: 3px; }
.filters button { white-space: nowrap; min-height: 35px; padding-inline: 10px; font-size: 13px; }
.searchBox {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 0 8px;
  color: var(--muted);
  background: var(--surface);
}
.searchBox svg { flex-shrink: 0; }
.searchBox input {
  width: min(16vw, 180px);
  min-width: 0;
  min-height: 34px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
}
.searchBox input::placeholder { color: var(--muted); }
.searchBox:focus-within { outline: 2px solid var(--violet); outline-offset: 2px; }
.musicStudio .searchBox input:focus { outline: 0; }

.notice, .taskState {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 10px;
  color: var(--muted);
  background: var(--surface);
  overflow-wrap: anywhere;
  font-size: 13px;
}
.notice { align-items: center; margin-top: 10px; }
.taskState { margin-top: 13px; justify-content: flex-start; align-items: center; color: var(--violet); background: var(--violetSubtle); }
.taskState.hasError { color: var(--danger); background: var(--surface); }
.taskState > svg { flex-shrink: 0; }
.taskState > div { flex: 1; min-width: 0; }
.taskState p { margin-top: 4px; font-size: 12px; }
.spinner { animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

.libraryEmpty {
  min-height: 340px;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 12px;
  padding: 25px;
  text-align: center;
  border: 1px dashed var(--line);
  border-radius: 19px;
  margin-top: 16px;
  color: var(--muted);
  background: radial-gradient(ellipse at 50% 35%, var(--violetSubtle), transparent 67%);
}
.emptyArt {
  display: grid;
  place-items: center;
  width: 91px;
  height: 91px;
  margin-bottom: 3px;
  border: 1px solid var(--line);
  border-radius: 50%;
  color: var(--violet);
  background: var(--surface);
}
.libraryEmpty h3 { color: var(--ink); font-size: 17px; }
.libraryEmpty p { font-size: 13px; }
.trackList { list-style: none; padding: 0; margin: 7px 0 0; }
.trackList li { border-bottom: 1px solid var(--line); padding: 8px 6px; }
.trackList li.current { background: var(--violetSubtle); border-radius: 12px; border-bottom-color: transparent; }
.trackRow { display: flex; align-items: center; gap: 11px; min-width: 0; }
.trackText { flex: 1; min-width: 0; }
.trackText strong, .playerTrack strong, .playerTrack small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.trackText strong, .playerTrack strong { font-size: 14px; font-weight: 650; }
.trackText small, .playerTrack small, .trackTime { color: var(--muted); font-size: 12px; }
.trackText small > span { margin-inline: 2px; }
.trackTime { font-variant-numeric: tabular-nums; }
.trackActions { display: flex; flex-shrink: 0; align-items: center; gap: 1px; }
.trackActions .starred { color: var(--violet); }
.trackArt, .dockArt { width: 44px; height: 44px; flex: 0 0 44px; border-radius: 9px; }
.musicStudio .trackArt { border: 0; }
.cover, .lyricCover {
  position: relative;
  isolation: isolate;
  display: grid;
  place-items: center;
  overflow: hidden;
  color: #271c3e;
  background: repeating-radial-gradient(circle at 75% 20%, #fff5 0 1px, transparent 1px 7px), linear-gradient(145deg, #b9a4ec, #f3bdc9);
}
.cover[data-tone="1"] { background: repeating-radial-gradient(circle at 78% 15%, #fff5 0 1px, transparent 1px 7px), linear-gradient(145deg, #f3b8a3, #f2d6a0); }
.cover[data-tone="2"] { background: repeating-radial-gradient(circle at 75% 22%, #fff5 0 1px, transparent 1px 7px), linear-gradient(145deg, #abcbab, #c7dee8); }
.cover[data-tone="3"] { background: repeating-radial-gradient(circle at 75% 22%, #fff5 0 1px, transparent 1px 7px), linear-gradient(145deg, #c0bae3, #e5d0aa); }
.cover img { position: absolute; z-index: -1; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.cover:has(img).trackArt svg { color: white; filter: drop-shadow(0 0 3px #181025) drop-shadow(0 0 3px #181025); }
.musicStudio .lyricCover { background: var(--violetSubtle); color: var(--violet); }
.lyricText {
  max-height: 320px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  line-height: 1.7;
  margin: 8px 5px 3px 55px;
  padding: 12px;
  border-radius: 9px;
  background: var(--surface);
  color: var(--muted);
}

.playerDock {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1.5fr);
  align-items: center;
  gap: clamp(12px, 3vw, 36px);
  min-width: 0;
  padding: 10px clamp(16px, 4vw, 60px) max(10px, env(safe-area-inset-bottom));
  border-top: 1px solid var(--line);
  background: var(--desk);
}
.playerTrack { display: flex; align-items: center; gap: 9px; min-width: 0; }
.playerTrack > div { min-width: 0; }
.playerTrack .playbackError { color: var(--danger); white-space: normal; }
.dockArt { width: 38px; height: 38px; flex-basis: 38px; }
.transportButtons { display: flex; align-items: center; gap: 4px; }
.playButton {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: 50%;
}
.musicStudio .playButton { background: var(--lime); color: var(--limeInk); }
.seek { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
.seek input { min-width: 0; width: 100%; accent-color: var(--violet); }

@media (max-width: 900px) {
  .studioGrid { grid-template-columns: minmax(270px, 330px) minmax(0, 1fr); gap: 16px; }
  .studioGrid, .studioHeader, .playerDock { padding-inline: 16px; }
  .libraryTools { flex-wrap: wrap; }
  .searchBox { flex: 1; }
  .searchBox input { width: 100%; }
  .trackRow { gap: 7px; }
  .trackTime { display: none; }
  .trackActions .iconButton { flex-basis: 32px; width: 32px; }
}

@media (max-width: 715px) {
  .studioGrid { grid-template-columns: minmax(0, 1fr); }
  .studioHeader .libraryJump { display: inline-flex; }
  .composerHead { min-height: 76px; }
  .collectionHead { margin-top: 6px; }
  .searchBox { flex: 0 1 195px; }
  .playerDock { grid-template-columns: minmax(0, 1fr) auto; gap: 3px 8px; }
  .seek { grid-column: 1 / -1; }
  .libraryEmpty { min-height: 220px; }
}

@media (max-width: 390px) {
  .studioHeader { gap: 8px; }
  .libraryTools .searchBox { flex-basis: 100%; }
  .trackRow { flex-wrap: wrap; }
  .trackActions { margin-inline-start: 51px; }
  .lyricText { margin-inline-start: 0; }
}

@media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
