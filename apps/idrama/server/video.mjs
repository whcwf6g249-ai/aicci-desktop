import { createHash, randomUUID } from 'node:crypto';

export class VideoError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const validId = /^[a-zA-Z0-9_-]{1,100}$/;
const failureText = error => error instanceof Error ? error.message : String(error);
const cents = value => Math.max(0, Math.round((Number(value) || 0) * 100));

// 导演工坊保存场次关联和预算，实际执行与上游检查点由 AICCI 媒体任务维护。
export function createVideoService(store, adapter) {
  const { db } = store;
  db.exec(`
    CREATE TABLE IF NOT EXISTS director_video_jobs (
      id TEXT PRIMARY KEY, task_id TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL,
      node_id TEXT NOT NULL, label TEXT NOT NULL, input_hash TEXT NOT NULL, request TEXT NOT NULL,
      model_name TEXT NOT NULL, quote INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued', result TEXT, error TEXT, resumable INTEGER NOT NULL DEFAULT 0,
      upstream_id TEXT
    );
    CREATE INDEX IF NOT EXISTS director_video_project ON director_video_jobs(project_id, created_at);
  `);
  const byId = db.prepare('SELECT * FROM director_video_jobs WHERE id = ?');
  const byProject = db.prepare('SELECT * FROM director_video_jobs WHERE project_id = ? ORDER BY created_at, id');
  const pending = db.prepare("SELECT * FROM director_video_jobs WHERE status IN ('queued','running') ORDER BY created_at, id LIMIT 25");
  const insert = db.prepare(`INSERT INTO director_video_jobs
    (id,task_id,project_id,node_id,label,input_hash,request,model_name,quote,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const update = db.prepare(`UPDATE director_video_jobs SET status=?, result=?, error=?, resumable=?, updated_at=?, upstream_id=?
    WHERE id=? AND status=?`);
  const held = db.prepare(`SELECT COALESCE(SUM(quote),0) AS known, COUNT(*) FILTER (WHERE quote IS NULL) AS unknown
    FROM director_video_jobs WHERE project_id = ? AND status IN ('queued','running','completed')`);
  let active;
  let closed = false;

  function view(row) {
    const request = JSON.parse(row.request);
    const type = request.studioType || 'node_video';
    return {
      id: row.id, projectId: row.project_id, nodeId: type.startsWith('node_') ? row.node_id : undefined,
      targetId: row.node_id, lineId: request.lineId,
      targetLabel: row.label, type, status: row.status === 'running' ? 'polling' : row.status, quoteKnown: row.quote !== null,
      quoted: (row.quote ?? 0) / 100, modelId: request.modelId, modelName: row.model_name,
      createdAt: row.created_at, updatedAt: row.updated_at, attempts: 1, error: row.error || undefined,
      upstreamId: row.upstream_id || undefined, promptSnapshot: request.originalPrompt || request.prompt,
      progress: row.status === 'completed' ? 100 : 0,
      canResume: row.resumable === 1, retryable: row.status === 'cancelled' || row.status === 'failed' && (row.resumable === 1 || !row.upstream_id && !row.resumable),
      uncertain: row.status === 'failed' && row.resumable === 2,
      ...(row.result ? { result: JSON.parse(row.result) } : {}),
    };
  }

  function get(projectId, id) {
    const row = byId.get(id);
    if (!row || row.project_id !== projectId) throw new VideoError(404, 'VIDEO_NO_JOB', '视频任务不存在');
    return row;
  }

  async function submit(projectId, inputs) {
    if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 50) {
      throw new VideoError(400, 'VIDEO_BAD_BATCH', '每批须包含 1 到 50 个视频任务');
    }
    const original = store.get(projectId)?.doc;
    if (!original) throw new VideoError(404, 'VIDEO_NO_PROJECT', '项目尚未同步到服务端');
    const ids = new Set();
    const entries = [];
    for (const input of inputs) {
      const targetId = input?.targetId ?? input?.nodeId;
      if (!validId.test(input?.id ?? '') || !validId.test(targetId ?? '') || ids.has(input.id)) {
        throw new VideoError(400, 'VIDEO_BAD_ID', '任务 ID 或目标 ID 无效，或任务 ID 重复');
      }
      ids.add(input.id);
      const inputHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const existing = byId.get(input.id);
      if (existing && (existing.project_id !== projectId || existing.input_hash !== inputHash)) {
        throw new VideoError(409, 'VIDEO_ID_CONFLICT', '任务 ID 已用于其他请求');
      }
      entries.push({ input, inputHash, existing, targetId });
    }
    const newEntries = entries.filter(entry => !entry.existing);
    for (let offset = 0; offset < newEntries.length; offset += 4) {
      await Promise.all(newEntries.slice(offset, offset + 4).map(async entry => {
        entry.prepared = await adapter.prepare(entry.input, original, store);
      }));
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const project = store.get(projectId)?.doc;
      if (!project) throw new VideoError(404, 'VIDEO_NO_PROJECT', '项目尚未同步到服务端');
      const added = [];
      for (const entry of entries) {
        const { input, inputHash, prepared, targetId } = entry;
        const current = byId.get(input.id);
        if (current) {
          if (current.project_id !== projectId || current.input_hash !== inputHash) throw new VideoError(409, 'VIDEO_ID_CONFLICT', '任务 ID 已用于其他请求');
          continue;
        }
        const type = prepared.request.studioType || 'node_video';
        const node = project.nodes.find(item => item.id === targetId);
        const target = type.startsWith('node_') ? node
          : type === 'character_image' ? project.characters?.find(item => item.id === targetId)
          : type === 'scene_image' || type === 'scene_bgm' ? project.scenes?.find(item => item.id === targetId)
          : project.id === targetId ? project : undefined;
        if (!target || type === 'node_tts' && !node?.dialogue.some(line => line.id === prepared.request.lineId)) {
          throw new VideoError(404, 'MEDIA_NO_TARGET', '生成目标或台词不存在');
        }
        added.push({ input, inputHash, prepared, targetId, label: (target.title || target.name || target.id) + (type === 'node_tts' ? ' · 配音' : '') });
      }
      const cap = cents(project.budgetCap);
      const reservation = held.get(projectId);
      if (cap && added.length && (reservation.unknown || added.some(entry => entry.prepared.quote === null))) {
        throw new VideoError(409, 'VIDEO_NO_PRICE', '部分任务暂时没有人民币报价，无法核对项目预算上限');
      }
      if (cap && added.length && cents(project.spent) + reservation.known +
          added.reduce((sum, entry) => sum + cents(entry.prepared.quote), 0) > cap) {
        throw new VideoError(409, 'VIDEO_BUDGET', '本批媒体任务会超过项目预算上限');
      }
      const now = Date.now();
      for (const { input, inputHash, prepared, label, targetId } of added) {
        insert.run(input.id, randomUUID(), projectId, targetId, label, inputHash,
          JSON.stringify(prepared.request), prepared.modelName, prepared.quote === null ? null : cents(prepared.quote), now, now);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    kick();
    return inputs.map(input => view(byId.get(input.id)));
  }

  async function apply(row, state) {
    const upstream = state.upstreamTaskIds?.[0] || row.upstream_id;
    if (state.state === 'succeeded') {
      try {
        const result = await adapter.collect(state, row.id, store, JSON.parse(row.request));
        update.run('completed', JSON.stringify(result), null, 0, Date.now(), upstream, row.id, row.status);
      } catch (error) {
        update.run('failed', null, failureText(error), 1, Date.now(), upstream, row.id, row.status);
      }
    } else if (state.state === 'running') {
      if (row.status !== 'running' || upstream !== row.upstream_id) update.run('running', null, null, 0, Date.now(), upstream, row.id, row.status);
    } else {
      const resumable = state.resumable ? 1 : state.state === 'interrupted' ? 2 : 0;
      update.run(state.state === 'cancelled' ? 'cancelled' : 'failed', null, state.result?.message || null,
        resumable, Date.now(), upstream, row.id, row.status);
    }
  }

  async function advance(row) {
    try {
      const state = row.status === 'queued'
        ? await adapter.start(row.task_id, JSON.parse(row.request), row.node_id)
        : await adapter.status(row.task_id);
      await apply(row, state);
    } catch (error) {
      // 先核对宿主的持久任务，避免上游已接收时重新收费。
      try {
        const state = await adapter.status(row.task_id);
        if (state.result?.code !== 404) {
          await apply(row, state);
          return;
        }
      } catch (statusError) {
        console.warn('导演工坊无法核实视频任务状态', failureText(statusError));
        return;
      }
      update.run('failed', null, failureText(error), 0, Date.now(), row.upstream_id, row.id, row.status);
    }
  }

  function kick() {
    if (closed || active || !adapter.enabled()) return;
    active = (async () => {
      const rows = pending.all();
      const free = Math.max(0, 3 - rows.filter(row => row.status === 'running').length);
      await Promise.all([
        ...rows.filter(row => row.status === 'running'),
        ...rows.filter(row => row.status === 'queued').slice(0, free),
      ].map(advance));
    })().catch(error => console.warn('导演工坊视频队列调度失败', failureText(error))).finally(() => { active = undefined; });
  }

  const timer = setInterval(kick, 2500).unref();
  kick();
  return {
    status: adapter.catalog, submit,
    list: projectId => byProject.all(projectId).map(view),
    async cancel(projectId, id) {
      const row = get(projectId, id);
      if (row.status === 'cancelled') return view(row);
      if (row.status !== 'queued' && row.status !== 'running') throw new VideoError(409, 'VIDEO_CANNOT_CANCEL', '当前任务已经结束');
      await adapter.cancel(row.task_id);
      const current = get(projectId, id);
      if (current.status !== 'completed') await apply(current, await adapter.status(row.task_id));
      return view(get(projectId, id));
    },
    async resume(projectId, id) {
      const row = get(projectId, id);
      if (row.status !== 'failed' || row.resumable !== 1) throw new VideoError(409, 'VIDEO_CANNOT_RESUME', '当前任务没有可以恢复的上游凭据');
      await apply(row, await adapter.status(row.task_id, true));
      return view(get(projectId, id));
    },
    async close() {
      closed = true;
      clearInterval(timer);
      await active;
    },
  };
}
