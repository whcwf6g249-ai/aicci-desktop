import type { Character, DialogueLine } from '../types';
import { PRESET_VOICES } from '../constants';

let active = false;

export function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function pickVoice(lang = 'zh-CN'): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((v) => v.lang === lang && /Xiaoxiao|Yunxi|Yunyang|Huihui|Kangkang|female|女/i.test(v.name)) ||
    voices.find((v) => v.lang === lang) ||
    voices.find((v) => v.lang.startsWith('zh')) ||
    voices[0]
  );
}

export function voiceProfile(character: Character | undefined): { pitch: number; rate: number } {
  const preset = PRESET_VOICES.find((v) => v.id === character?.voice?.presetVoiceId);
  const weights = character?.voice?.emotionWeights;
  let pitch = preset?.pitch ?? 1;
  let rate = (preset?.rate ?? 1) * (character?.voice?.speed ?? 1);
  if (weights) {
    if (weights.sad > 0.3) rate *= 1 - weights.sad * 0.12;
    if (weights.angry > 0.3) {
      rate *= 1 + weights.angry * 0.1;
      pitch *= 1 + weights.angry * 0.08;
    }
    if (weights.afraid > 0.3) {
      rate *= 1 + weights.afraid * 0.12;
      pitch *= 1 + weights.afraid * 0.12;
    }
    if (weights.happy > 0.3) pitch *= 1 + weights.happy * 0.06;
  }
  return { pitch: Math.max(0.5, Math.min(1.8, pitch)), rate: Math.max(0.6, Math.min(1.6, rate)) };
}

export function speakLine(
  line: DialogueLine,
  character: Character | undefined,
  onEnd?: () => void,
): boolean {
  if (!speechSupported()) return false;
  const synth = window.speechSynthesis;
  synth.cancel();
  const utter = new SpeechSynthesisUtterance(line.text);
  const profile = voiceProfile(character);
  utter.pitch = profile.pitch;
  utter.rate = profile.rate;
  utter.lang = 'zh-CN';
  const voice = pickVoice();
  if (voice) utter.voice = voice;
  utter.onend = () => {
    active = false;
    onEnd?.();
  };
  utter.onerror = () => {
    active = false;
    onEnd?.();
  };
  active = true;
  synth.speak(utter);
  return true;
}

export function stopSpeech(): void {
  if (!speechSupported()) return;
  window.speechSynthesis.cancel();
  active = false;
}

export function isSpeaking(): boolean {
  return active && speechSupported() && window.speechSynthesis.speaking;
}

export function playDialogueSequence(
  lines: DialogueLine[],
  characters: Character[],
  onLineStart?: (index: number) => void,
  onDone?: () => void,
): () => void {
  if (!speechSupported()) {
    onDone?.();
    return () => undefined;
  }
  window.speechSynthesis.cancel();
  let index = 0;
  let cancelled = false;
  const next = () => {
    if (cancelled) return;
    if (index >= lines.length) {
      onDone?.();
      return;
    }
    const line = lines[index];
    const character = characters.find((c) => c.id === line.speakerId);
    onLineStart?.(index);
    const utter = new SpeechSynthesisUtterance(line.text);
    const profile = voiceProfile(character);
    utter.pitch = profile.pitch;
    utter.rate = profile.rate;
    utter.lang = 'zh-CN';
    const voice = pickVoice();
    if (voice) utter.voice = voice;
    utter.onend = () => {
      index++;
      window.setTimeout(next, 160);
    };
    utter.onerror = () => {
      index++;
      window.setTimeout(next, 160);
    };
    window.speechSynthesis.speak(utter);
  };
  next();
  return () => {
    cancelled = true;
    window.speechSynthesis.cancel();
  };
}

/* 程序化环境音：Web Audio 合成轻微 UI 音效 */
let audioCtx: AudioContext | null = null;
function ctx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx) audioCtx = new AC();
  if (audioCtx.state === 'suspended') void audioCtx.resume();
  return audioCtx;
}

export function sfxHover(): void {
  const ac = ctx();
  if (!ac) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(1480, ac.currentTime);
  osc.frequency.exponentialRampToValueAtTime(760, ac.currentTime + 0.045);
  gain.gain.setValueAtTime(0.035, ac.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.08);
  osc.connect(gain).connect(ac.destination);
  osc.start();
  osc.stop(ac.currentTime + 0.09);
}

export function sfxLock(): void {
  const ac = ctx();
  if (!ac) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(118, ac.currentTime);
  osc.frequency.exponentialRampToValueAtTime(42, ac.currentTime + 0.35);
  gain.gain.setValueAtTime(0.14, ac.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.5);
  osc.connect(gain).connect(ac.destination);
  osc.start();
  osc.stop(ac.currentTime + 0.52);
}
