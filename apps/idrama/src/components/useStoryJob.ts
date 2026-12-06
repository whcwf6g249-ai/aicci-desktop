import { useEffect, useState } from 'react';
import { clearCurrentStoryRun, getCurrentStoryRun, getStoryJob, resumeStoryJob, startStoryJob, StoryRequestError, type StoryJob, type StoryJobInput } from '../lib/storyJobClient';
import { uid } from '../lib/ids';

const RUN_KEY = 'idrama:story-job';

export interface StoryRun {
  id: string;
  input: StoryJobInput;
  docName: string;
  images: string[];
  acknowledged?: boolean;
}

function readRun(): StoryRun | null {
  try {
    const value = JSON.parse(localStorage.getItem(RUN_KEY) || 'null');
    return value?.id && value?.input ? value as StoryRun : null;
  } catch {
    return null;
  }
}

function persist(run: StoryRun | null) {
  try {
    if (run) localStorage.setItem(RUN_KEY, JSON.stringify(run));
    else localStorage.removeItem(RUN_KEY);
  } catch {
    // A full local store may still fit the task pointer without the reference images.
    try {
      if (run) localStorage.setItem(RUN_KEY, JSON.stringify({ ...run, images: [] }));
    } catch {
      // The current tab can keep tracking the task in memory.
    }
  }
}

export function useStoryJob(open: boolean) {
  const [run, setRun] = useState(readRun);
  const [job, setJob] = useState<StoryJob | null>(null);
  const [connection, setConnection] = useState<{ message: string; terminal: boolean } | null>(null);
  const [resuming, setResuming] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!open) return;
    const latest = readRun();
    if (latest && latest.id !== run?.id) {
      setConnection(null);
      setJob(null);
      setRun(latest);
    }
    if (!latest && !run) {
      const controller = new AbortController();
      void getCurrentStoryRun(controller.signal).then(active => {
        if (!active || controller.signal.aborted || readRun()) return;
        persist(active);
        setRun(active);
      }).catch(() => {});
      return () => controller.abort();
    }
  }, [open]);

  useEffect(() => {
    if (!open || !run) return;
    const controller = new AbortController();
    let timer: number;
    let acknowledged = Boolean(run.acknowledged);
    let failures = 0;

    async function poll(active: StoryRun) {
      try {
        const status = acknowledged
          ? await getStoryJob(active.id, controller.signal)
          : await startStoryJob(active.id, active.input, controller.signal, { docName: active.docName, images: active.images });
        if (controller.signal.aborted) return;
        if (!acknowledged) {
          acknowledged = true;
          persist({ ...active, acknowledged });
        }
        setJob(status);
        setConnection(null);
        failures = 0;
        if (status.status === 'queued' || status.status === 'running') {
          timer = window.setTimeout(() => void poll(active), 750);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const terminal = err instanceof StoryRequestError && (
          err.code === 'STORY_BAD_RESPONSE' || [400, 401, 403, 404, 405, 409].includes(err.status)
        );
        setConnection({ message: err instanceof Error ? err.message : String(err), terminal });
        if (!terminal) {
          failures++;
          timer = window.setTimeout(() => void poll(active), Math.min(4000, 750 * failures));
        }
      }
    }

    void poll(run);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, run, refresh]);

  function start(input: StoryJobInput, docName: string, images: string[]) {
    const next = { id: uid('story_job'), input, docName, images };
    persist(next);
    setJob(null);
    setConnection(null);
    setRun(next);
  }

  function clear() {
    if (readRun()?.id === run?.id) persist(null);
    if (run) void clearCurrentStoryRun(run.id).catch(console.warn);
    setRun(null);
    setJob(null);
    setConnection(null);
  }

  async function resume() {
    if (!run || !job || resuming) return;
    setResuming(true);
    try {
      setJob(await resumeStoryJob(run.id, job.attempt));
      setConnection(null);
    } catch (err) {
      setConnection({ message: err instanceof Error ? err.message : String(err), terminal: false });
    } finally {
      // The response can be lost even if the server has already resumed this attempt.
      setRefresh((value) => value + 1);
      setResuming(false);
    }
  }

  return { run, job, connection, resuming, start, clear, resume };
}
