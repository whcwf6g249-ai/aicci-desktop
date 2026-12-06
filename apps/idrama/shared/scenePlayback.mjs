function buildCueRanges(lines, durationMs) {
  if (!lines.length || !Number.isFinite(durationMs) || durationMs <= 0) return [];
  const timed = lines.flatMap((line, index) => (
    Number.isFinite(line.startMs) && Number.isFinite(line.endMs) && line.startMs >= 0
      && line.endMs > line.startMs
      ? [{ index, start: line.startMs, end: Math.min(line.endMs, durationMs) }]
      : []
  ));
  if (timed.length === lines.length) return timed;
  const explicit = new Set(timed.map((range) => range.index));
  const weights = lines.map((line) => Math.max(1, line.durationMs || (line.text || '').length * 200));
  const scale = durationMs / weights.reduce((total, weight) => total + weight, 0);
  let elapsed = 0;
  const estimated = weights.map((weight, index) => {
    const start = elapsed;
    elapsed += weight * scale;
    return { index, start, end: elapsed };
  });
  return [...timed, ...estimated.filter((range) => !explicit.has(range.index))];
}

export function bindSceneClip(video, options) {
  const { node, onCue, onDecision, onStartRequired, resolveAudio } = options;
  const lines = node.dialogue || [];
  const nativeAudio = node.videoHasNativeAudio !== false;
  let muted = Boolean(options.muted);
  let markerShown = false;
  let duration = 0;
  let cues = [];
  let lastCue = -1;
  let voice;
  let audioRequest = 0;

  function clearVoice() {
    audioRequest++;
    if (voice) {
      voice.pause();
      voice.removeAttribute('src');
      voice = undefined;
    }
  }

  function sync() {
    const durationMs = video.duration * 1000;
    if (durationMs !== duration) {
      duration = durationMs;
      cues = buildCueRanges(lines, durationMs);
    }
    const time = video.currentTime * 1000;
    const cue = cues.find((range) => time >= range.start && time < range.end);
    const index = cue?.index ?? -1;
    if (lastCue !== index) {
      lastCue = index;
      clearVoice();
      onCue(index);
      const ref = lines[index]?.audioUrl;
      if (!nativeAudio && ref && resolveAudio) {
        const request = audioRequest;
        Promise.resolve(resolveAudio(ref)).then((url) => {
          if (!url || request !== audioRequest) return;
          voice = new Audio(url);
          voice.muted = muted;
          voice.currentTime = Math.max(0, video.currentTime - cue.start / 1000);
          if (!video.paused) void voice.play().catch(() => {});
        }).catch(() => {});
      }
    }
    const lead = node.type === 'video_scene' ? Number(node.choiceLeadMs) || 0 : 0;
    if (lead > 0 && Number.isFinite(durationMs) && time > 0
      && time >= durationMs - Math.min(lead, durationMs / 2)) {
      reveal();
    }
  }

  function reveal() {
    if (markerShown) return;
    markerShown = true;
    onDecision();
  }

  function ended() {
    clearVoice();
    onCue(-1);
    reveal();
  }

  function pauseVoice() {
    voice?.pause();
  }

  function resumeVoice() {
    if (voice) void voice.play().catch(() => {});
  }

  function seekVoice() {
    if (!voice) return;
    const range = cues.find((cue) => cue.index === lastCue);
    if (range) voice.currentTime = Math.max(0, video.currentTime - range.start / 1000);
  }

  const listeners = { loadedmetadata: sync, timeupdate: sync, seeked: seekVoice, ended, pause: pauseVoice, play: resumeVoice };
  for (const [event, callback] of Object.entries(listeners)) video.addEventListener(event, callback);

  function setMuted(value) {
    muted = value;
    video.muted = muted || !nativeAudio;
    if (voice) voice.muted = muted;
  }

  function play() {
    const attempt = video.play();
    if (attempt) {
      attempt.then(() => onStartRequired(false)).catch((error) => {
        if (error?.name === 'NotAllowedError') onStartRequired(true);
      });
    }
  }

  setMuted(muted);
  video.currentTime = 0;
  sync();
  return {
    play,
    setMuted,
    dispose() {
      for (const [event, callback] of Object.entries(listeners)) video.removeEventListener(event, callback);
      video.pause();
      clearVoice();
    },
  };
}
