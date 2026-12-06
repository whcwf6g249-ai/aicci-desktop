import { serverBase, studioFetch } from './serverConfig';
import type { AdaptationIndexItem, AdaptationPlan } from '../types/adaptation';

const PREFIX = 'idrama:adaptation:v1:';
const INDEX_KEY = 'idrama:adaptation:index:v1';

function readIndex(): AdaptationIndexItem[] {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    return raw ? (JSON.parse(raw) as AdaptationIndexItem[]) : [];
  } catch {
    return [];
  }
}

function writeIndex(items: AdaptationIndexItem[]): void {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(items.slice(0, 200)));
  } catch {
    /* quota */
  }
}

function saveLocal(plan: AdaptationPlan): boolean {
  try {
    localStorage.setItem(`${PREFIX}${plan.id}`, JSON.stringify(plan));
    const index = readIndex().filter((item) => item.id !== plan.id);
    index.unshift({
      id: plan.id,
      title: plan.title || '未命名改编',
      updatedAt: plan.updatedAt,
      step: plan.step,
      generatedProjectId: plan.generatedProjectId,
    });
    writeIndex(index);
    return true;
  } catch {
    return false;
  }
}

export function loadAdaptation(id: string): AdaptationPlan | null {
  try {
    const raw = localStorage.getItem(`${PREFIX}${id}`);
    return raw ? (JSON.parse(raw) as AdaptationPlan) : null;
  } catch {
    return null;
  }
}

export function listAdaptations(): AdaptationIndexItem[] {
  return readIndex().sort((a, b) => b.updatedAt - a.updatedAt);
}

const pending = new Map<string, Promise<void>>();

function persist(id: string, method: 'PUT' | 'DELETE', plan?: AdaptationPlan): Promise<void> {
  const previous = pending.get(id) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    const response = await studioFetch(`${serverBase()}/api/adaptations/${encodeURIComponent(id)}`, {
      method, signal: AbortSignal.timeout(7000),
      ...(plan ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(plan) } : {}),
    });
    if (!response.ok) throw new Error(`改编草稿同步失败（HTTP ${response.status}）`);
  });
  pending.set(id, next);
  const clean = () => { if (pending.get(id) === next) pending.delete(id); };
  void next.then(clean, clean);
  return next;
}

export function saveAdaptation(plan: AdaptationPlan): boolean {
  const saved = saveLocal(plan);
  if (saved) void persist(plan.id, 'PUT', structuredClone(plan)).catch(console.warn);
  return saved;
}

function deleteLocal(id: string): void {
  localStorage.removeItem(`${PREFIX}${id}`);
  writeIndex(readIndex().filter(item => item.id !== id));
}

export function deleteAdaptation(id: string): void {
  deleteLocal(id);
  void persist(id, 'DELETE').catch(console.warn);
}

export async function restoreAdaptations() {
  const response = await studioFetch(`${serverBase()}/api/adaptations`, { signal: AbortSignal.timeout(3000) });
  if (!response.ok) return;
  const { drafts } = await response.json() as { drafts: { id: string; revision: number; doc: AdaptationPlan | null }[] };
  const remote = new Map(drafts.map(draft => [draft.id, draft]));
  for (const draft of drafts) {
    if (!draft.doc) deleteLocal(draft.id);
    else if ((loadAdaptation(draft.id)?.revision ?? -1) <= draft.revision) saveLocal(draft.doc);
  }
  void Promise.allSettled(listAdaptations().map(({ id }) => {
    const doc = loadAdaptation(id);
    if (doc && doc.revision > (remote.get(id)?.revision ?? -1)) return persist(id, 'PUT', doc);
  }));
}
