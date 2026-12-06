import { LlmError } from './llm.mjs';
import { CURRENT_STORY_WORKFLOW, storyTasks } from '../shared/storyTasks.mjs';
const PREVIEW_LIMIT = 1400;

function normalizeInput(body) {
  if (typeof body?.idea !== 'string' || !body.idea.trim() || body.idea.length > 2000
    || !['9:16', '16:9', '1:1'].includes(body.aspect)
    || ![2, 3, 4, 5].includes(body.actCount) || ![2, 3, 4].includes(body.endingCount)) {
    throw new LlmError('STORY_BAD_INPUT', 400, '请检查故事创意、画幅、幕数与结局数量');
  }
  return {
    idea: body.idea.trim(),
    aspect: body.aspect,
    actCount: body.actCount,
    endingCount: body.endingCount,
    genre: String(body.genre || '').slice(0, 80),
    extraContext: String(body.extraContext || '').slice(0, 1500),
    model: typeof body.model === 'string' ? body.model.trim().slice(0, 160) : '',
  };
}

export function createStoryJobs(db, llm, { loadWorkflow = () => import('../src/lib/adaptation/storyWorkflow.ts') } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS story_jobs (
      id TEXT PRIMARY KEY,
      input TEXT NOT NULL,
      status TEXT NOT NULL,
      stage INTEGER NOT NULL DEFAULT 0,
      workflow_version INTEGER NOT NULL DEFAULT 1,
      attempt INTEGER NOT NULL DEFAULT 1,
      checkpoints TEXT NOT NULL DEFAULT '[]',
      progress TEXT,
      error TEXT,
      result TEXT,
      created_at INTEGER NOT NULL
    );
  `);
  if (!db.prepare('PRAGMA table_info(story_jobs)').all().some((column) => column.name === 'workflow_version')) {
    db.exec('ALTER TABLE story_jobs ADD COLUMN workflow_version INTEGER NOT NULL DEFAULT 1');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS current_story_run (
      slot INTEGER PRIMARY KEY CHECK (slot = 1), job_id TEXT NOT NULL, source TEXT NOT NULL
    )
  `);
  const readRun = db.prepare(`SELECT s.id, s.input, r.source FROM current_story_run r
    JOIN story_jobs s ON s.id = r.job_id WHERE r.slot = 1`);
  const setRun = db.prepare(`INSERT INTO current_story_run (slot,job_id,source) VALUES (1,?,?)
    ON CONFLICT(slot) DO UPDATE SET job_id=excluded.job_id, source=excluded.source`);
  const clearRun = db.prepare("UPDATE current_story_run SET job_id='', source='{}' WHERE slot=1 AND job_id=?");
  const interrupted = {
    code: 'STORY_SERVER_RESTARTED',
    message: '后端在生成途中停止。进度已保存，可以继续当前任务。',
  };
  const pause = db.prepare("UPDATE story_jobs SET status='failed', error=? WHERE status='running'");
  pause.run(JSON.stringify(interrupted));
  const read = db.prepare('SELECT * FROM story_jobs WHERE id = ?');
  const insert = db.prepare("INSERT OR IGNORE INTO story_jobs (id, input, status, workflow_version, created_at) VALUES (?, ?, 'queued', ?, ?)");
  const next = db.prepare("SELECT * FROM story_jobs WHERE status='queued' ORDER BY created_at, id LIMIT 1");
  const claim = db.prepare("UPDATE story_jobs SET status='running' WHERE id=? AND status='queued'");
  const saveProgress = db.prepare('UPDATE story_jobs SET progress=? WHERE id=?');
  const checkpoint = db.prepare('UPDATE story_jobs SET checkpoints=?, stage=?, progress=NULL WHERE id=?');
  const complete = db.prepare("UPDATE story_jobs SET status='completed', stage=?, checkpoints=?, result=? WHERE id=?");
  const fail = db.prepare("UPDATE story_jobs SET status='failed', error=? WHERE id=?");
  const retry = db.prepare("UPDATE story_jobs SET status='queued', attempt=attempt+1, progress=NULL, error=NULL WHERE id=? AND status='failed' AND attempt=?");
  const shutdown = new AbortController();
  let worker;

  function get(id) {
    const row = read.get(id);
    if (!row) throw new LlmError('STORY_JOB_NOT_FOUND', 404, '没有找到剧本生成任务');
    const tasks = storyTasks(JSON.parse(row.input), row.workflow_version);
    if (row.workflow_version === CURRENT_STORY_WORKFLOW && row.stage > 0) {
      const acts = JSON.parse(row.checkpoints)[0]?.data?.acts || [];
      acts.forEach((act, index) => { tasks[index + 2].detail = act.title; });
    }
    return {
      id: row.id, status: row.status, stage: row.stage, attempt: row.attempt,
      createdAt: row.created_at,
      workflowVersion: row.workflow_version,
      tasks,
      progress: row.progress ? JSON.parse(row.progress) : null,
      error: row.error ? JSON.parse(row.error) : null,
      result: row.result ? JSON.parse(row.result) : null,
    };
  }

  function start(id, body) {
    const input = JSON.stringify(normalizeInput(body));
    const docName = typeof body.source?.docName === 'string' ? body.source.docName.slice(0, 255) : '';
    const images = Array.isArray(body.source?.images) ? body.source.images.slice(0, 4).filter(image =>
      typeof image === 'string' && image.length <= 800000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) : [];
    db.exec('BEGIN IMMEDIATE');
    try {
      const created = insert.run(id, input, CURRENT_STORY_WORKFLOW, Date.now()).changes;
      if (read.get(id).input !== input) throw new LlmError('STORY_JOB_CONFLICT', 409, '任务编号已用于其他创意');
      if (created) setRun.run(id, JSON.stringify({ docName, images }));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    kick();
    return get(id);
  }

  function resume(id, attempt) {
    if (!Number.isInteger(attempt) || attempt < 1) throw new LlmError('STORY_BAD_ATTEMPT', 400, '缺少任务尝试编号');
    get(id);
    retry.run(id, attempt);
    kick();
    return get(id);
  }

  async function run(row) {
    const input = JSON.parse(row.input);
    const checkpoints = JSON.parse(row.checkpoints);
    const version = row.workflow_version;
    const tasks = storyTasks(input, version);
    let stage = row.stage;
    try {
      const workflow = await loadWorkflow();
      for (; stage < tasks.length; stage++) {
        shutdown.signal.throwIfAborted();
        const progress = {
          startedAt: Date.now(), responseAt: null, httpStatus: null, firstOutputAt: null,
          lastOutputAt: null, contentChars: 0, reasoningChars: 0, preview: '',
          throttledUntil: null,
        };
        let lastWrite = 0;
        let pendingWrite;
        const publish = () => {
          clearTimeout(pendingWrite);
          pendingWrite = undefined;
          lastWrite = Date.now();
          saveProgress.run(JSON.stringify(progress), row.id);
        };
        publish();
        const requestedModel = input.model || (await llm.status()).model;
        let response;
        try {
          response = await llm.chatStream({
            messages: workflow.storyMessages(stage, input, checkpoints.map((item) => item.data), version),
            model: requestedModel,
            temperature: 0.75,
          }, (event) => {
            if (event.type !== 'delta' && event.type !== 'reasoning') return;
            const now = Date.now();
            const isFirst = event.type === 'delta' ? !progress.contentChars : !progress.reasoningChars;
            progress.lastOutputAt = now;
            if (event.type === 'delta') {
              progress.firstOutputAt ??= now;
              progress.contentChars += event.content.length;
              progress.preview = (progress.preview + event.content).slice(-PREVIEW_LIMIT);
            } else {
              progress.reasoningChars += event.content.length;
            }
            if (isFirst || now - lastWrite >= 350) publish();
            else if (!pendingWrite) pendingWrite = setTimeout(publish, Math.max(1, 350 - (now - lastWrite)));
          }, {
            signal: shutdown.signal,
            onRateLimit(ms) {
              progress.throttledUntil = Date.now() + ms;
              publish();
            },
            onStart() {
              progress.startedAt = Date.now();
              progress.throttledUntil = null;
              publish();
            },
            onHeaders(status) {
              progress.responseAt = Date.now();
              progress.httpStatus = status;
              publish();
            },
          });
        } finally {
          publish();
        }

        if (response.finishReason === 'length') {
          throw new LlmError('STORY_OUTPUT_LIMIT', 502, '本任务达到模型输出上限。可调整上游输出额度或后端 LLM_MAX_TOKENS 后继续此任务。');
        }
        try {
          const data = workflow.parseStoryStage(stage, response.content, input, checkpoints.map((item) => item.data), version);
          checkpoints.push({ data, model: response.model, requestedModel, usage: response.usage, progress });
          if (stage === tasks.length - 1) {
            const plan = workflow.assembleStory(input, checkpoints.map((item) => item.data), response.model, version);
            const usage = checkpoints.reduce((total, item) => total + (Number(item.usage?.total_tokens) || 0), 0);
            complete.run(tasks.length, JSON.stringify(checkpoints), JSON.stringify({ plan, model: response.model, requestedModel, totalTokens: usage }), row.id);
          } else {
            checkpoint.run(JSON.stringify(checkpoints), stage + 1, row.id);
          }
        } catch (err) {
          throw new LlmError('STORY_INVALID_OUTPUT', 502, `${tasks[stage].label}的校验未通过：${err.message}`);
        }
        console.log(`[story] id=${row.id} task=${tasks[stage].id} duration=${Date.now() - progress.startedAt}ms firstText=${progress.firstOutputAt == null ? '-' : progress.firstOutputAt - progress.startedAt}ms`);
      }
    } catch (err) {
      const error = shutdown.signal.aborted ? interrupted : err instanceof LlmError
        ? { code: err.code, message: err.message }
        : { code: 'STORY_WORKER_ERROR', message: '剧本任务服务异常，请检查后端是否已完成构建，再继续生成。' };
      fail.run(JSON.stringify(error), row.id);
      console.warn(`[story] id=${row.id} task=${tasks[stage]?.id || stage} code=${error.code}`);
    }
  }

  function kick() {
    if (worker || shutdown.signal.aborted) return;
    worker = Promise.resolve().then(async () => {
      while (!shutdown.signal.aborted) {
        const row = next.get();
        if (!row) break;
        if (claim.run(row.id).changes) await run(row);
      }
    }).finally(() => { worker = undefined; });
  }

  kick();
  return {
    get, start, resume,
    current() {
      const row = readRun.get();
      return row ? { id: row.id, input: JSON.parse(row.input), ...JSON.parse(row.source), acknowledged: true } : null;
    },
    clear: id => clearRun.run(id),
    async close() {
      shutdown.abort();
      await worker;
    },
  };
}
