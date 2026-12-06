/** AICCI 导演工坊的本地 SQLite、剧本任务与素材接口。 */
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { createReadStream, lstat, mkdir, stat, writeAtomic } from '@toonflow/file';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LlmError } from './llm.mjs';
import { createVideoService, VideoError } from './video.mjs';
import { createStoryJobs } from './storyJobs.mjs';

const MAX_BODY = 64 * 1024 * 1024;
const LLM_HEARTBEAT_MS = 10_000;

async function ensureDirectory(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await lstat(directory)).isDirectory()) throw new Error('导演工坊数据路径必须是普通目录');
}

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readBody(req, limit = MAX_BODY) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('上传内容超过大小限制'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit = MAX_BODY) {
  const body = await readBody(req, limit);
  if (!body.length) return null;
  return JSON.parse(body.toString('utf8'));
}

function openStore(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      aspect TEXT NOT NULL,
      revision INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      doc TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  const MEDIA_DIR = path.join(path.dirname(dbPath), 'media');
  return {
    db,
    mediaDir: MEDIA_DIR,
    list() {
      return db
        .prepare('SELECT id, title, aspect, revision, updated_at AS updatedAt FROM projects ORDER BY updated_at DESC')
        .all();
    },
    get(id) {
      const row = db.prepare('SELECT id, revision, updated_at AS updatedAt, doc FROM projects WHERE id = ?').get(id);
      if (!row) return null;
      return { ...row, doc: JSON.parse(row.doc) };
    },
    put(doc) {
      const existing = db.prepare('SELECT revision, doc FROM projects WHERE id = ?').get(doc.id);
      if (existing && (existing.revision > Number(doc.revision) || existing.revision === Number(doc.revision) && existing.doc !== JSON.stringify(doc))) {
        return { conflict: true, revision: Number(existing.revision) };
      }
      db.prepare(
        `INSERT INTO projects (id, title, aspect, revision, updated_at, doc)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title, aspect=excluded.aspect, revision=excluded.revision, updated_at=excluded.updated_at, doc=excluded.doc`,
      ).run(
        doc.id,
        String(doc.title || '未命名互动剧'),
        String(doc.aspect || '16:9'),
        Number(doc.revision) || 1,
        Number(doc.updatedAt) || Date.now(),
        JSON.stringify(doc),
      );
      return { conflict: false, revision: Number(doc.revision) || 1 };
    },
    remove(id) {
      const result = db.prepare('DELETE FROM projects WHERE id = ?').run(id);
      return result.changes > 0;
    },
    putMedia(id, mime, bytes) {
      db.prepare(
        `INSERT INTO media (id, mime, bytes, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET mime=excluded.mime, bytes=excluded.bytes`,
      ).run(id, mime, bytes, Date.now());
    },
    getMedia(id) {
      return db.prepare('SELECT id, mime, bytes FROM media WHERE id = ?').get(id);
    },
    close() {
      db.close();
    },
  };
}

async function streamLlm(res, llm, input, started) {
  if (res.destroyed) return;
  const client = new AbortController();
  const disconnect = () => {
    if (!res.writableFinished) client.abort();
  };
  res.once('close', disconnect);
  let heartbeat;

  function start() {
    client.signal.throwIfAborted();
    if (res.headersSent) return;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    heartbeat = setInterval(() => {
      if (!res.writableNeedDrain && !res.destroyed) res.write(': keepalive\n\n');
    }, LLM_HEARTBEAT_MS).unref();
  }

  function send(event) {
    start();
    if (!res.write(`data: ${JSON.stringify(event)}\n\n`)) {
      return once(res, 'drain', { signal: client.signal });
    }
  }

  try {
    const result = await llm.chatStream(input, send, { signal: client.signal, onStart: start });
    if (!client.signal.aborted) {
      console.log(`[llm] stream model=${result.model} tokens=${result.usage?.total_tokens ?? '?'} duration=${Date.now() - started}ms`);
    }
  } catch (err) {
    if (client.signal.aborted || res.destroyed) return;
    if (!res.headersSent) throw err;
    const code = err?.code || 'LLM_STREAM_ERROR';
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[llm] stream code=${code} duration=${Date.now() - started}ms`);
    // 终止帧交给 res.end 排队发送，避免断连时再次等待 drain。
    res.end(`data: ${JSON.stringify({ type: 'error', code, message })}\n\n`);
  } finally {
    clearInterval(heartbeat);
    res.removeListener('close', disconnect);
    if (res.headersSent && !res.destroyed && !res.writableEnded) res.end();
  }
}

async function serveMedia(req, res, file, media) {
  let start = 0;
  let end = media.bytes - 1;
  let status = 200;
  const headers = {
    'Content-Type': media.mime,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  if (req.headers.range) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range?.[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
    } else if (range?.[2]) {
      start = Math.max(0, media.bytes - Number(range[2]));
    }
    if (!range || (!range[1] && !range[2]) || start > end || !Number.isSafeInteger(start)) {
      res.writeHead(416, { 'Content-Range': `bytes */${media.bytes}` }).end();
      return;
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${media.bytes}`;
  }
  headers['Content-Length'] = Math.max(0, end - start + 1);
  await stat(file);
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || media.bytes === 0) res.end();
  else await pipeline(createReadStream(file, { start, end }), res);
}

export async function openStudio({ dataDir, llm, video: videoAdapter, catalog }) {
  await ensureDirectory(dataDir);
  await ensureDirectory(path.join(dataDir, 'media'));
  const dbPath = path.join(dataDir, 'idrama.sqlite');
  const existing = await lstat(dbPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (existing && !existing.isFile()) throw new Error('导演工坊数据库必须是普通文件');
  const store = openStore(dbPath);
  store.db.exec(`CREATE TABLE IF NOT EXISTS adaptation_drafts (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, doc TEXT
  )`);
  const readDraft = store.db.prepare('SELECT id, revision, doc FROM adaptation_drafts WHERE id = ?');
  const listDrafts = store.db.prepare('SELECT id, revision, doc FROM adaptation_drafts ORDER BY id');
  const setDraft = store.db.prepare(`INSERT INTO adaptation_drafts (id, revision, doc) VALUES (?,?,?)
    ON CONFLICT (id) DO UPDATE SET revision = excluded.revision, doc = excluded.doc`);
  const video = createVideoService(store, videoAdapter);
  const storyJobs = createStoryJobs(store.db, llm);

  async function handle(req, res) {
    try {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname;
      if (pathname === '/api/health') {
        json(res, 200, { ok: true, service: 'idrama-studio', storage: 'sqlite', projects: store.list().length });
        return;
      }

      if (pathname === '/api/llm/status' && req.method === 'GET') {
        json(res, 200, await llm.status());
        return;
      }

      if (pathname === '/api/models' && req.method === 'GET') {
        res.setHeader('Cache-Control', 'no-store');
        json(res, 200, await catalog(new URL(req.url, 'http://localhost').searchParams.get('fresh') === '1'));
        return;
      }

      if (pathname === '/api/llm/story-jobs/current') {
        if (req.method === 'GET') json(res, 200, { run: storyJobs.current() });
        else if (req.method === 'POST') {
          const body = await readJson(req, 1024);
          if (typeof body?.id !== 'string') json(res, 400, { message: '缺少剧本任务编号' });
          else {
            storyJobs.clear(body.id);
            json(res, 200, { ok: true });
          }
        } else json(res, 405, { message: '请求方法不受支持' });
        return;
      }
      const storyRoute = /^\/api\/llm\/story-jobs\/([A-Za-z0-9_-]{12,80})(?:\/(resume))?$/.exec(pathname);
      if (storyRoute) {
        const [, id, action] = storyRoute;
        if (!action && req.method === 'GET') json(res, 200, storyJobs.get(id));
        else if (!action && req.method === 'PUT') json(res, 202, storyJobs.start(id, await readJson(req, 4 * 1024 * 1024)));
        else if (action === 'resume' && req.method === 'POST') {
          const input = await readJson(req, 1024);
          json(res, 202, storyJobs.resume(id, input?.attempt));
        } else json(res, 405, { error: 'method not allowed' });
        return;
      }

      if (pathname === '/api/llm/chat' && req.method === 'POST') {
        try {
          const started = Date.now();
          const input = await readJson(req, 256 * 1024);
          if (input?.stream) {
            await streamLlm(res, llm, input, started);
            return;
          }
          const result = await llm.chat(input || {});
          const usage = result.usage || {};
          console.log(`[llm] model=${result.model} tokens=${usage.total_tokens ?? '?'} duration=${Date.now() - started}ms`);
          json(res, 200, result);
        } catch (err) {
          if (err instanceof LlmError) {
            json(res, err.status, { error: err.code, message: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      const videoRoute = /^\/api\/projects\/([A-Za-z0-9_-]+)\/(?:media|video)-jobs(?:\/([A-Za-z0-9_-]+)\/(cancel|resume))?$/.exec(pathname);
      if (pathname === '/api/video/status' || videoRoute) {
        if (!videoRoute && req.method === 'GET') {
          json(res, 200, await video.status());
          return;
        }
        if (videoRoute) {
          const [, projectId, jobId, action] = videoRoute;
          if (req.method === 'GET' && !jobId) {
            json(res, 200, { jobs: await video.list(projectId) });
            return;
          }
          if (req.method === 'POST' && !jobId) {
            const input = await readJson(req, 24 * 1024 * 1024);
            json(res, 202, { jobs: await video.submit(projectId, input?.jobs) });
            return;
          }
          if (req.method === 'POST' && action === 'cancel') {
            json(res, 200, { job: await video.cancel(projectId, jobId) });
            return;
          }
          if (req.method === 'POST' && action === 'resume') {
            const input = await readJson(req, 4096);
            json(res, 202, { job: await video.resume(projectId, jobId) });
            return;
          }
        }
        json(res, 405, { error: 'method not allowed' });
        return;
      }

      if (pathname === '/api/adaptations' && req.method === 'GET') {
        const drafts = listDrafts.all().map(row => ({ ...row, doc: row.doc ? JSON.parse(row.doc) : null }));
        json(res, 200, { drafts });
        return;
      }
      const draftRoute = /^\/api\/adaptations\/([A-Za-z0-9_-]{1,100})$/.exec(pathname);
      if (draftRoute) {
        const id = draftRoute[1];
        const stored = readDraft.get(id);
        if (req.method === 'PUT') {
          const doc = await readJson(req, 4 * 1024 * 1024);
          if (doc?.id !== id || !Number.isSafeInteger(doc.revision) || doc.revision < 0 || typeof doc.title !== 'string') {
            json(res, 400, { message: '改编草稿格式无效' });
            return;
          }
          const content = JSON.stringify(doc);
          if (stored && (!stored.doc || stored.revision > doc.revision || stored.revision === doc.revision && stored.doc !== content)) {
            json(res, 409, { message: '改编草稿已有更新，请重新打开后再保存' });
            return;
          }
          setDraft.run(id, doc.revision, content);
          json(res, 200, { ok: true });
          return;
        }
        if (req.method === 'DELETE') {
          // 保留删除标记，避免旧的浏览器快照在下次同步时恢复已删除的草稿。
          setDraft.run(id, (stored?.revision ?? 0) + 1, null);
          json(res, 200, { ok: true });
          return;
        }
      }

      if (pathname === '/api/projects' && req.method === 'GET') {
        json(res, 200, { projects: store.list() });
        return;
      }

      if (pathname.startsWith('/api/projects/')) {
        const id = pathname.slice('/api/projects/'.length);
        if (!/^[A-Za-z0-9_-]+$/.test(id)) {
          json(res, 400, { error: 'invalid project id' });
          return;
        }
        if (req.method === 'GET') {
          const row = store.get(id);
          if (!row) json(res, 404, { error: 'not found' });
          else json(res, 200, { doc: row.doc, revision: row.revision });
          return;
        }
        if (req.method === 'PUT') {
          const doc = await readJson(req);
          if (!doc || doc.id !== id || !Array.isArray(doc.nodes)) {
            json(res, 400, { error: 'invalid project document' });
            return;
          }
          const result = store.put(doc);
          if (result.conflict) {
            json(res, 409, { error: 'revision conflict', revision: result.revision });
            return;
          }
          json(res, 200, { ok: true, revision: result.revision });
          return;
        }
        if (req.method === 'DELETE') {
          json(res, 200, { ok: store.remove(id) });
          return;
        }
      }

      if (pathname.startsWith('/api/media/')) {
        const id = pathname.slice('/api/media/'.length);
        if (!/^[A-Za-z0-9_-]+$/.test(id)) {
          json(res, 400, { error: 'invalid media id' });
          return;
        }
        if (req.method === 'POST') {
          if (id.startsWith('vidjob-')) {
            json(res, 403, { error: 'managed media id' });
            return;
          }
          const supplied = String(req.headers['content-type'] || '');
          const mime = /^(?:image|video|audio)\/[a-z0-9.+-]+$/i.test(supplied) ? supplied : 'application/octet-stream';
          const body = await readBody(req);
          await writeAtomic(path.join(store.mediaDir, id), body);
          store.putMedia(id, mime, body.length);
          json(res, 200, { ok: true, id, bytes: body.length, url: `/idrama/api/media/${id}` });
          return;
        }
        if (req.method === 'GET' || req.method === 'HEAD') {
          const row = store.getMedia(id);
          if (!row) {
            json(res, 404, { error: 'not found' });
            return;
          }
          await serveMedia(req, res, path.join(store.mediaDir, id), row);
          return;
        }
      }

      json(res, 404, { error: 'not found' });
    } catch (err) {
      if (res.destroyed) return;
      if (res.headersSent) {
        res.destroy(err);
      } else if (err instanceof VideoError || err instanceof LlmError) {
        json(res, err.status, { error: err.code, message: err.message });
      } else if (err instanceof SyntaxError) {
        json(res, 400, { message: '无效的 JSON 请求' });
      } else {
        const code = Number(err?.status);
        const status = Number.isInteger(code) && code >= 400 && code <= 599 ? code : 500;
        json(res, status, { message: String(err?.message || '导演工坊请求失败') });
      }
    }
  }

  return {
    handle,
    close: async () => {
      await storyJobs.close();
      await video.close();
      store.close();
    },
  };
}
