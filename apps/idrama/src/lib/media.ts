import type { AspectRatio } from '../types';

/* ------------------------------------------------------------------ */
/* 确定性视觉生成（本地程序化空镜 / 首帧 / 定妆 / 海报）                */
/* ------------------------------------------------------------------ */

export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rand(seed: number, index: number): number {
  const x = Math.sin(seed * 12.9898 + index * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const PALETTES = [
  { a: '#243a55', b: '#080e18', c: '#f0c674', d: '#5c93b8' },
  { a: '#3b2a40', b: '#0d0a12', c: '#e8b07a', d: '#9a6288' },
  { a: '#143a38', b: '#06100f', c: '#8fe3d0', d: '#3f938b' },
  { a: '#3d2320', b: '#100808', c: '#f09a78', d: '#9c4f47' },
  { a: '#26345c', b: '#080b16', c: '#a8c8ff', d: '#6478c4' },
  { a: '#3a3020', b: '#0f0c07', c: '#ffd98a', d: '#b08a4a' },
];

function esc(text: string): string {
  return (text || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

function aspectBox(aspect: AspectRatio): { w: number; h: number } {
  if (aspect === '9:16') return { w: 900, h: 1600 };
  if (aspect === '1:1') return { w: 1080, h: 1080 };
  return { w: 1600, h: 900 };
}

function noiseFilter(): string {
  return `<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>`;
}

export interface FrameGenParams {
  seed: string;
  aspect: AspectRatio;
  title?: string;
  sceneName?: string;
  characters?: string[];
  shotType?: 'close_up' | 'medium' | 'wide' | 'pov';
  tone?: 'cold' | 'warm' | 'neutral';
}

/** 生成电影感空镜 / 首帧（无文字，避免穿帮） */
export function generateKeyframeDataUrl(params: FrameGenParams): string {
  const { w, h } = aspectBox(params.aspect);
  const seed = hashString(params.seed);
  const palette = PALETTES[seed % PALETTES.length];
  const horizon = h * (0.46 + rand(seed, 2) * 0.16);
  const keyLightX = w * (0.22 + rand(seed, 3) * 0.56);
  const keyLightY = h * (0.2 + rand(seed, 4) * 0.32);
  const silhouettes: string[] = [];
  const chars = params.characters && params.characters.length ? params.characters : ['主角'];
  const count = Math.min(3, Math.max(1, chars.length));
  const baseY = horizon + h * 0.08;
  for (let i = 0; i < count; i++) {
    const cx = w * (0.28 + i * (0.44 / Math.max(1, count - 1 || 1))) + (rand(seed, 10 + i) - 0.5) * w * 0.08;
    const scale = (params.shotType === 'close_up' ? 1.5 : params.shotType === 'medium' ? 1.05 : 0.72) *
      (0.85 + rand(seed, 20 + i) * 0.24);
    const headR = w * 0.035 * scale;
    const bodyH = h * 0.28 * scale;
    silhouettes.push(`
      <g opacity="0.94">
        <ellipse cx="${cx}" cy="${baseY - bodyH * 0.52}" rx="${headR}" ry="${headR * 1.18}" fill="#060910" stroke="${palette.c}" stroke-opacity="0.22" stroke-width="${Math.max(1, w * 0.0016)}"/>
        <path d="M ${cx - headR * 2.1} ${baseY + bodyH * 0.5}
                 Q ${cx - headR * 1.9} ${baseY - bodyH * 0.12} ${cx - headR * 0.55} ${baseY - bodyH * 0.2}
                 L ${cx + headR * 0.55} ${baseY - bodyH * 0.2}
                 Q ${cx + headR * 1.9} ${baseY - bodyH * 0.12} ${cx + headR * 2.1} ${baseY + bodyH * 0.5} Z"
              fill="#05080d" stroke="${palette.c}" stroke-opacity="0.18" stroke-width="${Math.max(1, w * 0.0014)}"/>
      </g>`);
  }
  const windowX = w * (0.08 + rand(seed, 31) * 0.16);
  const architecture = `
    <g opacity="0.62">
      <rect x="${windowX}" y="${h * 0.1}" width="${w * 0.24}" height="${h * 0.42}" fill="${palette.d}" opacity="0.16"/>
      <rect x="${windowX}" y="${h * 0.1}" width="${w * 0.24}" height="${h * 0.42}" fill="none" stroke="${palette.c}" stroke-opacity="0.22" stroke-width="${w * 0.003}"/>
      <line x1="${windowX + w * 0.08}" y1="${h * 0.1}" x2="${windowX + w * 0.08}" y2="${h * 0.52}" stroke="${palette.c}" stroke-opacity="0.18" stroke-width="${w * 0.002}"/>
      <line x1="${windowX + w * 0.16}" y1="${h * 0.1}" x2="${windowX + w * 0.16}" y2="${h * 0.52}" stroke="${palette.c}" stroke-opacity="0.14" stroke-width="${w * 0.002}"/>
      <rect x="${w * 0.58}" y="${h * 0.2}" width="${w * 0.26}" height="${h * 0.38}" fill="${palette.c}" opacity="0.07"/>
      <rect x="${w * 0.58}" y="${h * 0.2}" width="${w * 0.26}" height="${h * 0.38}" fill="none" stroke="${palette.d}" stroke-opacity="0.24" stroke-width="${w * 0.0025}"/>
      <line x1="0" y1="${horizon}" x2="${w}" y2="${horizon}" stroke="${palette.c}" stroke-opacity="0.16" stroke-width="${w * 0.0015}"/>
      <path d="M ${w * 0.02} ${h} L ${w * 0.3} ${horizon} L ${w * 0.7} ${horizon} L ${w * 0.98} ${h}" fill="none" stroke="${palette.d}" stroke-opacity="0.12" stroke-width="${w * 0.0015}"/>
      <polygon points="${keyLightX},${keyLightY} ${keyLightX - w * 0.16},${h} ${keyLightX + w * 0.12},${h}" fill="${palette.c}" opacity="0.06"/>
    </g>`;
  const particles = Array.from({ length: 16 }, (_, i) => {
    const px = rand(seed, 60 + i) * w;
    const py = rand(seed, 90 + i) * h;
    const pr = w * (0.0008 + rand(seed, 120 + i) * 0.0018);
    return `<circle cx="${px}" cy="${py}" r="${pr}" fill="${palette.c}" opacity="${0.12 + rand(seed, 150 + i) * 0.22}"/>`;
  }).join('');
  const glow = `
    <circle cx="${keyLightX}" cy="${keyLightY}" r="${w * 0.42}" fill="url(#keyglow)" opacity="0.95"/>
    <circle cx="${w * 0.82}" cy="${h * 0.72}" r="${w * 0.16}" fill="${palette.d}" opacity="0.24" filter="url(#soft)"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1">
        <stop offset="0" stop-color="${palette.a}"/><stop offset="0.55" stop-color="${palette.b}"/><stop offset="1" stop-color="#030407"/>
      </linearGradient>
      <radialGradient id="keyglow" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stop-color="${palette.c}" stop-opacity="0.55"/>
        <stop offset="0.35" stop-color="${palette.c}" stop-opacity="0.16"/>
        <stop offset="1" stop-color="${palette.c}" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#0a0e15" stop-opacity="0.2"/><stop offset="1" stop-color="#020306" stop-opacity="0.95"/>
      </linearGradient>
      <filter id="soft"><feGaussianBlur stdDeviation="${w * 0.05}"/></filter>
      <filter id="haze"><feGaussianBlur stdDeviation="${w * 0.012}"/></filter>
      ${noiseFilter()}
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <rect x="0" y="${horizon}" width="${w}" height="${h - horizon}" fill="url(#floor)"/>
    ${architecture}
    <g filter="url(#haze)" opacity="0.5">
      <rect x="${w * 0.06}" y="${h * 0.12}" width="${w * 0.16}" height="${h * 0.5}" fill="${palette.d}" opacity="0.24"/>
      <rect x="${w * 0.78}" y="${h * 0.08}" width="${w * 0.12}" height="${h * 0.55}" fill="${palette.c}" opacity="0.12"/>
      <rect x="${w * 0.3}" y="${h * 0.06}" width="${w * 0.4}" height="${h * 0.02}" fill="#e8eef7" opacity="0.1"/>
    </g>
    ${glow}
    ${particles}
    <g filter="url(#soft)" opacity="0.55">
      <ellipse cx="${w * 0.18}" cy="${h * 0.78}" rx="${w * 0.22}" ry="${h * 0.03}" fill="${palette.c}" opacity="0.2"/>
      <ellipse cx="${w * 0.72}" cy="${h * 0.82}" rx="${w * 0.26}" ry="${h * 0.025}" fill="${palette.d}" opacity="0.18"/>
    </g>
    ${silhouettes.join('')}
    <rect width="${w}" height="${h}" filter="url(#grain)" opacity="0.06"/>
    <rect width="${w}" height="${h}" fill="url(#vignette)"/>
    <defs><radialGradient id="vignette" cx="0.5" cy="0.48" r="0.75">
      <stop offset="0.56" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.48"/>
    </radialGradient></defs>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function generateCharacterDataUrl(name: string, seedText: string): string {
  const seed = hashString(seedText || name);
  const palette = PALETTES[(seed + 2) % PALETTES.length];
  const w = 640;
  const h = 640;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <radialGradient id="bg" cx="0.5" cy="0.32" r="0.8">
        <stop offset="0" stop-color="${palette.a}"/><stop offset="0.7" stop-color="#12161d"/><stop offset="1" stop-color="#07090d"/>
      </radialGradient>
      <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${palette.c}" stop-opacity="0.8"/><stop offset="1" stop-color="${palette.c}" stop-opacity="0"/>
      </linearGradient>
      <filter id="blur"><feGaussianBlur stdDeviation="18"/></filter>
      ${noiseFilter()}
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <ellipse cx="${w * 0.5}" cy="${h * 0.3}" rx="${w * 0.3}" ry="${h * 0.34}" fill="url(#rim)" opacity="0.25" filter="url(#blur)"/>
    <ellipse cx="${w * 0.5}" cy="${h * 0.44}" rx="${w * 0.115}" ry="${h * 0.14}" fill="#0a0c11"/>
    <path d="M ${w * 0.2} ${h} Q ${w * 0.26} ${h * 0.62} ${w * 0.42} ${h * 0.58} L ${w * 0.58} ${h * 0.58} Q ${w * 0.74} ${h * 0.62} ${w * 0.8} ${h} Z" fill="#0a0c11"/>
    <path d="M ${w * 0.2} ${h} Q ${w * 0.26} ${h * 0.62} ${w * 0.42} ${h * 0.58}" stroke="${palette.c}" stroke-opacity="0.35" stroke-width="3" fill="none"/>
    <rect width="${w}" height="${h}" filter="url(#grain)" opacity="0.08"/>
    <text x="${w * 0.5}" y="${h * 0.92}" text-anchor="middle" font-family="'Microsoft YaHei',sans-serif" font-size="26" fill="#e9eef7" opacity="0.65">${esc(name || '角色定妆')}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function generateSceneDataUrl(name: string, seedText: string, aspect: AspectRatio = '16:9'): string {
  return generateKeyframeDataUrl({
    seed: seedText || name,
    aspect,
    sceneName: name,
    characters: [],
    shotType: 'wide',
  });
}

export function generatePosterDataUrl(title: string, genre: string, seedText: string, layout: 'vertical' | 'card'): string {
  const seed = hashString(seedText || title);
  const palette = PALETTES[seed % PALETTES.length];
  const w = layout === 'vertical' ? 720 : 600;
  const h = layout === 'vertical' ? 1280 : 800;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0.6" y2="1">
        <stop offset="0" stop-color="${palette.a}"/><stop offset="0.6" stop-color="${palette.b}"/><stop offset="1" stop-color="#020306"/>
      </linearGradient>
      <radialGradient id="halo" cx="0.5" cy="0.35" r="0.6">
        <stop offset="0" stop-color="${palette.c}" stop-opacity="0.45"/><stop offset="1" stop-color="${palette.c}" stop-opacity="0"/>
      </radialGradient>
      <filter id="b"><feGaussianBlur stdDeviation="26"/></filter>
      ${noiseFilter()}
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <ellipse cx="${w * 0.5}" cy="${h * 0.34}" rx="${w * 0.4}" ry="${h * 0.26}" fill="url(#halo)"/>
    <g opacity="0.8">
      <ellipse cx="${w * 0.5}" cy="${h * 0.4}" rx="${w * 0.1}" ry="${h * 0.075}" fill="#05070a"/>
      <path d="M ${w * 0.28} ${h * 0.72} Q ${w * 0.34} ${h * 0.46} ${w * 0.44} ${h * 0.44} L ${w * 0.56} ${h * 0.44} Q ${w * 0.66} ${h * 0.46} ${w * 0.72} ${h * 0.72} Z" fill="#05070a"/>
    </g>
    <rect width="${w}" height="${h}" filter="url(#grain)" opacity="0.08"/>
    <rect x="${w * 0.08}" y="${h * 0.74}" width="${w * 0.84}" height="${h * 0.2}" fill="#05070a" opacity="0.55" rx="10"/>
    <text x="${w * 0.5}" y="${h * 0.815}" text-anchor="middle" font-family="'Microsoft YaHei',sans-serif" font-size="${layout === 'vertical' ? 48 : 34}" font-weight="700" fill="#f3e9d2">${esc(title.slice(0, 12))}</text>
    <text x="${w * 0.5}" y="${h * 0.865}" text-anchor="middle" font-family="'Microsoft YaHei',sans-serif" font-size="${layout === 'vertical' ? 22 : 18}" fill="${palette.c}" opacity="0.9">${esc(genre.slice(0, 18))}</text>
    <text x="${w * 0.5}" y="${h * 0.9}" text-anchor="middle" font-family="'Microsoft YaHei',sans-serif" font-size="${layout === 'vertical' ? 16 : 13}" fill="#c7d0dd" opacity="0.6">INTERACTIVE DRAMA · 互动剧</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/* ------------------------------------------------------------------ */
/* 上传压缩                                                            */
/* ------------------------------------------------------------------ */

export async function compressImageFile(file: File, maxSize = 1280): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const dataUrl = await readAsDataUrl(file);
  if (file.type === 'image/svg+xml') {
    const img = await loadImage(dataUrl);
    return { dataUrl, width: img.naturalWidth, height: img.naturalHeight };
  }
  const img = await loadImage(dataUrl);
  const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { dataUrl, width: img.naturalWidth, height: img.naturalHeight };
  ctx.drawImage(img, 0, 0, w, h);
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const quality = type === 'image/jpeg' ? 0.86 : undefined;
  return { dataUrl: canvas.toDataURL(type, quality), width: w, height: h };
}

export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ------------------------------------------------------------------ */
/* 程序化氛围配乐（WAV，纯本地合成）                                    */
/* ------------------------------------------------------------------ */

export function synthesizeBgmWav(seedText: string, durationSec = 8): Blob {
  const seed = hashString(seedText || 'bgm');
  const sampleRate = 22050;
  const total = Math.floor(sampleRate * durationSec);
  const pcm = new Float32Array(total);
  const roots = [110, 98, 87.31, 116.54, 130.81];
  const root = roots[seed % roots.length];
  const chord = [1, 1.5, 2, 2.5];
  for (let i = 0; i < total; i++) {
    const t = i / sampleRate;
    let v = 0;
    chord.forEach((ratio, idx) => {
      const amp = 0.16 / (idx + 1);
      v += Math.sin(2 * Math.PI * root * ratio * t + idx) * amp;
      v += Math.sin(2 * Math.PI * root * ratio * 1.003 * t + idx * 2) * amp * 0.5;
    });
    const swell = 0.55 + 0.45 * Math.sin((2 * Math.PI * t) / durationSec - Math.PI / 2);
    v *= swell;
    // 稀疏钢琴点音
    const beat = Math.floor(t * 2);
    const local = t * 2 - beat;
    if (local < 0.5) {
      const note = [2, 2.5, 3, 2.25][(beat + seed) % 4];
      v += Math.sin(2 * Math.PI * root * note * t) * 0.1 * Math.exp(-local * 9);
    }
    pcm[i] = Math.max(-1, Math.min(1, v * 0.7));
  }
  // 淡入淡出，保证循环无爆音
  const fade = Math.floor(sampleRate * 0.35);
  for (let i = 0; i < fade; i++) {
    pcm[i] *= i / fade;
    pcm[total - 1 - i] *= i / fade;
  }
  const buffer = new ArrayBuffer(44 + total * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + total * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, total * 2, true);
  for (let i = 0; i < total; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
