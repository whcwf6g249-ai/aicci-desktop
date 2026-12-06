import { serverBase, studioFetch } from './serverConfig';
import type { EndingUnlock, ProjectSummary, RunSave, StoryProject } from '../types';
import { uid } from './ids';

const INDEX_KEY = 'idrama:index:v1';
const PROJECT_PREFIX = 'idrama:project:v1:';
const RUN_PREFIX = 'idrama:run:v1:';
const ENDINGS_PREFIX = 'idrama:endings:v1:';
const SETTINGS_KEY = 'idrama:settings:v1';

/* ------------------------------------------------------------------ */
/* 工程库                                                              */
/* ------------------------------------------------------------------ */

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn('本地存储写入失败', err);
    return false;
  }
}

export function getProjectIds(): string[] {
  return readJson<string[]>(INDEX_KEY, []);
}

export function registerProject(id: string): void {
  const ids = getProjectIds();
  if (!ids.includes(id)) writeJson(INDEX_KEY, [id, ...ids]);
}

export function unregisterProject(id: string): void {
  writeJson(INDEX_KEY, getProjectIds().filter((x) => x !== id));
}

export function loadProject(id: string): StoryProject | null {
  return readJson<StoryProject | null>(`${PROJECT_PREFIX}${id}`, null);
}

export function saveProject(project: StoryProject): boolean {
  const ok = writeJson(`${PROJECT_PREFIX}${project.id}`, project);
  if (ok) {
    registerProject(project.id);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('idrama:project-saved', { detail: project }));
    }
  }
  return ok;
}

export function deleteProjectData(id: string): void {
  localStorage.removeItem(`${PROJECT_PREFIX}${id}`);
  localStorage.removeItem(`${RUN_PREFIX}${id}`);
  localStorage.removeItem(`${ENDINGS_PREFIX}${id}`);
  unregisterProject(id);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('idrama:project-deleted', { detail: id }));
  }
}

export function summarizeProject(project: StoryProject): ProjectSummary {
  const entry = project.nodes.find((n) => n.id === project.entryNodeId);
  const firstKeyframe = project.nodes.find((n) => n.keyframeUrl)?.keyframeUrl;
  return {
    id: project.id,
    title: project.title,
    genre: project.genre,
    synopsis: project.synopsis,
    aspect: project.aspect,
    nodeCount: project.nodes.length,
    endingCount: project.nodes.filter((n) => n.type === 'ending').length,
    spent: project.spent,
    budgetCap: project.budgetCap,
    coverUrl: project.posterVerticalUrl || entry?.keyframeUrl || firstKeyframe,
    updatedAt: project.updatedAt,
  };
}

export function listProjectSummaries(): ProjectSummary[] {
  const ids = getProjectIds();
  const list: ProjectSummary[] = [];
  for (const id of ids) {
    const project = loadProject(id);
    if (project) list.push(summarizeProject(project));
  }
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function subscribeProjectStorage(id: string, cb: (project: StoryProject) => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key !== `${PROJECT_PREFIX}${id}` || !e.newValue) return;
    try {
      cb(JSON.parse(e.newValue) as StoryProject);
    } catch {
      /* ignore */
    }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}

/* ------------------------------------------------------------------ */
/* 工程 JSON 导入导出                                                  */
/* ------------------------------------------------------------------ */

export function sanitizeExternalMedia(url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('resource:') || serverMediaUrl(url)) return url;
  // 自动剥离已过期的第三方外链，保障工程纯净度
  return undefined;
}

export function cloneProjectForImport(raw: unknown): StoryProject {
  const project = raw as StoryProject;
  if (!project || typeof project !== 'object' || !Array.isArray(project.nodes)) {
    throw new Error('不是有效的互动剧工程 JSON 文件');
  }
  const cloned: StoryProject = JSON.parse(
    JSON.stringify(project, (key, value) => {
      if (typeof value === 'string' && /^https?:\/\//i.test(value)) return '';
      return value;
    }),
  );
  cloned.id = uid('proj');
  cloned.revision = 1;
  cloned.createdAt = Date.now();
  cloned.updatedAt = Date.now();
  cloned.spent = Number(cloned.spent) || 0;
  cloned.budgetCap = Number(cloned.budgetCap) || 0;
  cloned.defaults = cloned.defaults || {
    videoModel: 'seedance-2.5-fast',
    imageModel: 'seedream-4',
    chatModel: 'ak-gpt-6.2-sol',
    ttsModel: 'indextts-2',
    musicModel: 'suno-v5',
  };
  cloned.nodes = cloned.nodes.map((n) => ({
    ...n,
    takes: Array.isArray(n.takes) ? n.takes.filter((t) => sanitizeExternalMedia(t.url)) : [],
  }));
  return cloned;
}

export function exportProjectJson(project: StoryProject): string {
  return JSON.stringify(project, null, 2);
}

/* ------------------------------------------------------------------ */
/* 试玩存档 / 结局图鉴（按账号作用域隔离）                              */
/* ------------------------------------------------------------------ */

export function getActiveUserScope(): string {
  const settings = readJson<{ userName?: string }>(SETTINGS_KEY, {});
  return (settings.userName || 'local-director').replace(/[^\w\u4e00-\u9fa5-]/g, '-');
}

export function saveRunSave(save: RunSave): void {
  writeJson(`${RUN_PREFIX}${save.projectId}`, save);
}

export function loadRunSave(projectId: string): RunSave | null {
  return readJson<RunSave | null>(`${RUN_PREFIX}${projectId}`, null);
}

export function clearRunSave(projectId: string): void {
  localStorage.removeItem(`${RUN_PREFIX}${projectId}`);
}

export function loadEndingUnlocks(projectId: string): EndingUnlock[] {
  return readJson<EndingUnlock[]>(`${ENDINGS_PREFIX}${projectId}`, []);
}

export function unlockEnding(projectId: string, ending: EndingUnlock): EndingUnlock[] {
  const list = loadEndingUnlocks(projectId);
  const next = [...list.filter((e) => e.nodeId !== ending.nodeId), ending];
  writeJson(`${ENDINGS_PREFIX}${projectId}`, next);
  return next;
}

/* ------------------------------------------------------------------ */
/* IndexedDB 媒体资源                                                  */
/* ------------------------------------------------------------------ */

const DB_NAME = 'idrama-media-v1';
const STORE = 'media';
let dbPromise: Promise<IDBDatabase> | null = null;
const urlCache = new Map<string, string>();

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

export async function putResource(blob: Blob): Promise<string> {
  const id = uid('res');
  const response = await studioFetch(`${serverBase()}/api/media/${encodeURIComponent(id)}`, {
    method: 'POST', headers: { 'Content-Type': blob.type || 'application/octet-stream' },
    body: blob, signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message || `素材保存失败（HTTP ${response.status}）`);
  }
  return `server-media:${id}`;
}

export async function getResource(ref: string): Promise<Blob | undefined> {
  if (!ref.startsWith('resource:')) return undefined;
  const id = ref.slice('resource:'.length);
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve(req.result as Blob | undefined);
    req.onerror = () => reject(req.error);
  });
}

function serverMediaUrl(ref: string): string | undefined {
  const match = /^server-media:([A-Za-z0-9_-]+)$/.exec(ref);
  return match ? `${serverBase()}/api/media/${match[1]}` : undefined;
}

export async function resolveMediaUrl(ref: string | undefined): Promise<string | undefined> {
  if (!ref) return undefined;
  if (!ref.startsWith('resource:')) return serverMediaUrl(ref) || ref;
  const cached = urlCache.get(ref);
  if (cached) return cached;
  const blob = await getResource(ref);
  if (!blob) return undefined;
  const url = URL.createObjectURL(blob);
  urlCache.set(ref, url);
  return url;
}

export async function deleteResource(ref: string | undefined): Promise<void> {
  if (!ref || !ref.startsWith('resource:')) return;
  const id = ref.slice('resource:'.length);
  const cached = urlCache.get(ref);
  if (cached) {
    URL.revokeObjectURL(cached);
    urlCache.delete(ref);
  }
  const db = await openDb();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function blobFromRef(ref: string): Promise<{ blob: Blob; ext: string } | null> {
  const serverUrl = serverMediaUrl(ref);
  if (serverUrl || ref.startsWith('data:')) {
    try {
      const res = await fetch(serverUrl || ref);
      if (!res.ok) return null;
      const blob = await res.blob();
      return { blob, ext: extFromMime(blob.type) };
    } catch {
      return null;
    }
  }
  if (ref.startsWith('resource:')) {
    const blob = await getResource(ref);
    if (!blob) return null;
    return { blob, ext: extFromMime(blob.type) };
  }
  return null;
}

export function extFromMime(mime: string): string {
  if (mime.includes('png')) return 'png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('svg')) return 'svg';
  if (mime.includes('mp4')) return 'mp4';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('m4a') || mime.includes('aac')) return 'm4a';
  return 'bin';
}

export function readSettings(): { userName: string } {
  return readJson<{ userName: string }>(SETTINGS_KEY, { userName: '本地导演' });
}

export function writeSettings(settings: { userName: string }): void {
  writeJson(SETTINGS_KEY, settings);
}
