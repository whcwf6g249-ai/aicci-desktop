import type { StoryProject } from '../types';
import { getProjectIds, loadProject, saveProject } from './storage';

import { serverBase, studioFetch } from './serverConfig';

export { serverBase } from './serverConfig';

export interface ServerState {
  online: boolean;
  checkedAt: number;
  projects: number;
  lastError?: string;
}

let state: ServerState = { online: false, checkedAt: 0, projects: 0 };
const listeners = new Set<(s: ServerState) => void>();
let initialised = false;
let suppressPush = false;

function setState(patch: Partial<ServerState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
}

export function subscribeServerState(fn: (s: ServerState) => void): () => void {
  listeners.add(fn);
  fn(state);
  return () => listeners.delete(fn);
}

export function getServerState(): ServerState {
  return state;
}

async function api(pathname: string, init?: RequestInit): Promise<Response | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 1500);
  try {
    const res = await studioFetch(`${serverBase()}${pathname}`, { ...init, signal: controller.signal });
    setState({ online: true, checkedAt: Date.now(), lastError: undefined });
    return res;
  } catch (err) {
    setState({
      online: false,
      checkedAt: Date.now(),
      lastError: err instanceof Error ? err.message : String(err),
    });
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function pushProject(project: StoryProject): Promise<void> {
  if (suppressPush) return;
  const res = await api(`/api/projects/${encodeURIComponent(project.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(project),
  });
  if (!res) return;
  if (res.status === 409) {
    // 服务端版本更新：不覆盖，等待下一次同步拉取
    setState({ lastError: 'revision conflict' });
    return;
  }
  if (!res.ok) {
    setState({ lastError: `save failed: ${res.status}` });
  }
}

export async function deleteServerProject(id: string): Promise<void> {
  await api(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function syncFromServer(): Promise<{ online: boolean; imported: number; pushed: number }> {
  const res = await api('/api/projects');
  if (!res || !res.ok) return { online: false, imported: 0, pushed: 0 };
  const data = (await res.json()) as { projects: Array<{ id: string; revision: number }> };
  const serverMap = new Map(data.projects.map((p) => [p.id, p.revision]));
  let imported = 0;
  for (const item of data.projects) {
    const local = loadProject(item.id);
    if (local && local.revision >= item.revision) continue;
    const detail = await api(`/api/projects/${encodeURIComponent(item.id)}`);
    if (!detail || !detail.ok) continue;
    const payload = (await detail.json()) as { doc: StoryProject };
    if (!payload.doc || !Array.isArray(payload.doc.nodes)) continue;
    suppressPush = true;
    try {
      saveProject(payload.doc);
      imported++;
    } finally {
      suppressPush = false;
    }
  }
  let pushed = 0;
  for (const id of getProjectIds()) {
    const local = loadProject(id);
    if (!local) continue;
    const remoteRevision = serverMap.get(id);
    if (remoteRevision === undefined) {
      await pushProject(local);
      pushed++;
    }
  }
  setState({ online: true, checkedAt: Date.now(), projects: data.projects.length });
  return { online: true, imported, pushed };
}

export function initServerSync(): void {
  if (initialised || typeof window === 'undefined') return;
  initialised = true;
  window.addEventListener('idrama:project-saved', (event) => {
    const project = (event as CustomEvent<StoryProject>).detail;
    if (!project || suppressPush) return;
    void pushProject(project);
  });
  window.addEventListener('idrama:project-deleted', (event) => {
    const id = (event as CustomEvent<string>).detail;
    if (id) void deleteServerProject(id);
  });
}
