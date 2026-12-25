// Crea un sticker de WhatsApp con sonido: WebP animado (con EXIF "WA" y sound-sha256)
// + audio Ogg/Opus mono a 48 kHz. Todo en el navegador, sin subir nada.
import { drawRects } from './validator.js';
import { seekTo } from './media.js';
import { framePayloadFromStatic, buildAnimatedWebp, whatsappExif, inspectAnimatedWebp } from './webp.js';
import { encodeOpus, buildOggOpus, OPUS_RATE } from './ogg-opus.js';

export const STICKER_LIMITS = Object.freeze({
  MAX_WEBP_BYTES: 1000000,      // el servidor de WhatsApp rechaza stickers más grandes
  TARGET_WEBP_BYTES: 960000,    // objetivo con margen
  MAX_AUDIO_BYTES: 1000000,     // WhatsApp Web no reproduce audios de sticker más grandes
  QUALITIES: [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.22, 0.15],
  FPS_STEPS: [25, 20, 15, 12, 10, 8],
  SIDE_STEPS: [512, 384, 320, 256],
  MAX_DECODE_BYTES: 150 * 1024 * 1024
});

class Aborted extends Error { constructor() { super('Render cancelado'); this.name = 'AbortError'; } }
const check = (signal) => { if (signal && signal.aborted) throw new Aborted(); };

function canvasToWebp(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('el navegador no pudo codificar WebP'))), 'image/webp', quality);
  });
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

export async function sha256Base64(bytes) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let s = '';
  for (const b of h) s += String.fromCharCode(b);
  return btoa(s);
}

function drawStickerFrame(ctx, video, side, fit, transparent, background) {
  ctx.clearRect(0, 0, side, side);
  if (!transparent || fit === 'cover') {
    ctx.fillStyle = background || '#ffffff';
    ctx.fillRect(0, 0, side, side);
  }
  const r = drawRects(video.videoWidth, video.videoHeight, side, side, fit === 'cover' ? 'cover' : 'contain');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);
}

function frameTimes(start, end, fps) {
  const n = Math.max(1, Math.round((end - start) * fps));
  const times = [];
  // Cada cuadro se toma en la mitad de su intervalo para no recibir el cuadro anterior.
  for (let i = 0; i < n; i += 1) times.push(Math.min(end - 0.001, start + (i + 0.5) / fps));
  return times;
}

async function loadVideo(url) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('el video tardó demasiado en cargar')), 15000);
    v.addEventListener('loadeddata', () => { clearTimeout(t); resolve(); }, { once: true });
    v.addEventListener('error', () => { clearTimeout(t); reject(new Error('no se pudo cargar el video')); }, { once: true });
  });
  return v;
}

/** Estima el peso por cuadro con una muestra de cuadros a varias calidades. */
async function sampleSizes(video, times, side, o) {
  const k = Math.min(6, times.length);
  const canvases = [];
  for (let i = 0; i < k; i += 1) {
    check(o.signal);
    const t = times[Math.floor(((i + 0.5) * times.length) / k)];
    await seekTo(video, t);
    const c = document.createElement('canvas');
    c.width = side; c.height = side;
    drawStickerFrame(c.getContext('2d'), video, side, o.fit, o.transparent, o.background);
    canvases.push(c);
  }
  const perQuality = {};
  for (const q of STICKER_LIMITS.QUALITIES) {
    let sum = 0;
    for (const c of canvases) sum += (await canvasToWebp(c, q)).size;
    perQuality[q] = sum / canvases.length;
  }
  return perQuality;
}

/**
 * Elige lado, fps y calidad que quepan en el límite. WhatsApp muestra los stickers pequeños,
 * así que antes de bajar mucho la calidad o los fps se prefiere reducir el tamaño.
 */
async function choosePlan(video, o, report) {
  const len = o.end - o.start;
  const f0 = o.fps;
  const f12 = Math.min(f0, 12);
  const sides = STICKER_LIMITS.SIDE_STEPS.filter((x) => x <= o.side);
  if (!sides.length) sides.push(o.side);
  const combos = [];
  for (const side of sides) {
    combos.push([side, f0]);
    if (f12 !== f0) combos.push([side, f12]);
  }
  const smallest = sides[sides.length - 1];
  for (const f of [10, 8]) if (f < f12) combos.push([smallest, f]);

  const cache = new Map();
  const sizesFor = async (side) => {
    if (!cache.has(side)) cache.set(side, await sampleSizes(video, frameTimes(o.start, o.end, f0), side, o));
    return cache.get(side);
  };
  // Primera pasada: calidad aceptable (≥ 40 %). Segunda: cualquier calidad.
  for (const minQ of [0.4, 0]) {
    for (const [side, fps] of combos) {
      const sizes = await sizesFor(side);
      const n = Math.max(1, Math.round(len * fps));
      for (const q of STICKER_LIMITS.QUALITIES) {
        if (q < minQ) break;
        const est = sizes[q] * n + n * 24 + 400;
        if (est <= STICKER_LIMITS.TARGET_WEBP_BYTES * 0.92) {
          return { side, fps, quality: q, estimate: Math.round(est), adjusted: side !== o.side || fps !== o.fps };
        }
      }
      report(`Buscando la mejor combinación que quepa en 1 MB… (${side} px, ${fps} fps)`);
    }
  }
  throw new Error(`ni a ${smallest} px y 8 fps cabe en 1 MB: acorta el fragmento`);
}

async function encodeAllFrames(video, times, plan, o, onFrame) {
  const canvas = document.createElement('canvas');
  canvas.width = plan.side; canvas.height = plan.side;
  const ctx = canvas.getContext('2d', { alpha: true });
  const frameMs = 1000 / plan.fps;
  const frames = [];
  let acc = 0;
  for (let i = 0; i < times.length; i += 1) {
    check(o.signal);
    await seekTo(video, times[i]);
    drawStickerFrame(ctx, video, plan.side, o.fit, o.transparent, o.background);
    const bytes = new Uint8Array(await (await canvasToWebp(canvas, plan.quality)).arrayBuffer());
    const { payload, hasAlpha } = framePayloadFromStatic(bytes);
    // Duración en ms enteros sin acumular error de redondeo.
    const target = Math.round((i + 1) * frameMs);
    const dur = target - acc;
    acc = target;
    const prev = frames[frames.length - 1];
    if (prev && sameBytes(prev.payload, payload)) prev.durationMs += dur; // cuadros repetidos se fusionan
    else frames.push({ payload, hasAlpha, durationMs: dur });
    onFrame((i + 1) / times.length);
  }
  return frames;
}

/** Decodifica, recorta, aplica volumen/fundidos y mezcla a mono a 48 kHz. */
async function renderAudio(o) {
  const a = o.audio;
  if (!a || !a.blob) return null;
  if (a.blob.size > STICKER_LIMITS.MAX_DECODE_BYTES) throw new Error('el archivo es demasiado grande para extraer su audio; usa un audio aparte');
  const decoded = await new OfflineAudioContext(1, 1, OPUS_RATE).decodeAudioData(await a.blob.arrayBuffer());
  const offset = Math.max(0, a.offset || 0);
  const len = Math.min(a.length, decoded.duration - offset);
  if (!(len > 0.05)) throw new Error('el tramo de audio está vacío');
  const frames = Math.round(len * OPUS_RATE);
  const ctx = new OfflineAudioContext(1, frames, OPUS_RATE); // 1 canal: la mezcla a mono es automática
  const src = ctx.createBufferSource();
  src.buffer = decoded;
  const gain = ctx.createGain();
  const vol = Math.max(0, o.volume == null ? 1 : o.volume);
  const fade = Math.min(0.35, len / 4);
  const edge = 0.008; // evita clics en los cortes
  gain.gain.setValueAtTime(0, 0);
  gain.gain.linearRampToValueAtTime(vol, o.fadeIn ? fade : edge);
  gain.gain.setValueAtTime(vol, Math.max(0, len - (o.fadeOut ? fade : edge)));
  gain.gain.linearRampToValueAtTime(0, len);
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20;
  limiter.attack.value = 0.003; limiter.release.value = 0.1;
  src.connect(gain).connect(limiter).connect(ctx.destination);
  src.start(0, offset, len);
  const rendered = await ctx.startRendering();
  const pcm = rendered.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < pcm.length; i += 7) peak = Math.max(peak, Math.abs(pcm[i]));
  return { pcm, seconds: len, peak };
}

/**
 * @param {object} o
 * @param {string} o.videoUrl
 * @param {number} o.start, o.end, o.fps, o.side
 * @param {'cover'|'contain'} o.fit
 * @param {boolean} o.transparent
 * @param {string} o.background
 * @param {{blob:Blob, offset:number, length:number}|null} o.audio
 * @param {number} o.volume  0–2
 * @param {boolean} o.fadeIn, o.fadeOut
 * @param {{id:string,name:string,publisher:string}} o.pack
 * @param {AbortSignal} [o.signal]
 * @param {(p:number, text:string)=>void} [o.onProgress]
 */
export async function createSoundSticker(o) {
  const progress = o.onProgress || (() => {});
  const notes = [];
  check(o.signal);

  // 1) Audio
  let ogg = null;
  let soundSha256 = null;
  let audioInfo = null;
  if (o.audio) {
    progress(0.02, 'Preparando el audio…');
    const a = await renderAudio(o);
    check(o.signal);
    progress(0.08, 'Codificando el audio en Opus…');
    const bitrate = Math.max(12000, Math.min(48000, Math.floor((0.9 * STICKER_LIMITS.MAX_AUDIO_BYTES * 8) / a.seconds)));
    const enc = await encodeOpus([a.pcm], bitrate);
    ogg = buildOggOpus(enc.packets, { preSkip: enc.preSkip, totalSamples: a.pcm.length, channels: 1 });
    if (ogg.length > STICKER_LIMITS.MAX_AUDIO_BYTES) throw new Error('el audio supera 1 MB; acorta el tramo');
    soundSha256 = await sha256Base64(ogg);
    audioInfo = { seconds: a.seconds, bytes: ogg.length, kbps: Math.round(bitrate / 1000), peak: a.peak, preSkip: enc.preSkip };
    if (a.peak < 0.003) notes.push('El audio del sticker parece silencio.');
  }

  // 2) Plan de imagen
  const video = await loadVideo(o.videoUrl);
  try {
    progress(0.12, 'Calculando la calidad que cabe en 1 MB…');
    let plan = await choosePlan(video, o, (t) => progress(0.14, t));
    if (plan.adjusted) notes.push(`Para caber en 1 MB se usó ${plan.side} px a ${plan.fps} fps.`);

    const meta = {
      'sticker-pack-id': o.pack.id,
      'sticker-pack-name': o.pack.name || 'Stickers con Audio',
      'sticker-pack-publisher': o.pack.publisher || '',
      emojis: o.pack.emojis && o.pack.emojis.length ? o.pack.emojis : ['🔊']
    };
    if (soundSha256) meta['sound-sha256'] = soundSha256;
    const exif = whatsappExif(meta);

    // 3) Codificación completa (si se pasa del límite, baja la calidad y repite)
    let webp = null;
    let frames = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const times = frameTimes(o.start, o.end, plan.fps);
      const label = attempt ? `Reintento ${attempt + 1}: ` : '';
      frames = await encodeAllFrames(video, times, plan, o, (p) => progress(0.18 + p * 0.76, `${label}Creando cuadros… ${Math.round(p * 100)} %`));
      webp = buildAnimatedWebp(frames, plan.side, plan.side, exif);
      if (webp.length <= STICKER_LIMITS.MAX_WEBP_BYTES) break;
      const qi = STICKER_LIMITS.QUALITIES.indexOf(plan.quality);
      if (qi >= 0 && qi < STICKER_LIMITS.QUALITIES.length - 1) {
        plan = { ...plan, quality: STICKER_LIMITS.QUALITIES[qi + 1] };
      } else {
        const fi = STICKER_LIMITS.FPS_STEPS.indexOf(plan.fps);
        if (fi < 0 || fi >= STICKER_LIMITS.FPS_STEPS.length - 1) break;
        plan = { ...plan, fps: STICKER_LIMITS.FPS_STEPS[fi + 1] };
        notes.push(`Se bajó a ${plan.fps} fps para caber en 1 MB.`);
      }
    }
    if (webp.length > STICKER_LIMITS.MAX_WEBP_BYTES) throw new Error(`el sticker pesa ${Math.round(webp.length / 1024)} KB y WhatsApp acepta hasta 1 MB: acorta el fragmento o baja el tamaño`);
    progress(0.97, 'Verificando…');
    const info = inspectAnimatedWebp(webp);
    return {
      webp: new Blob([webp], { type: 'image/webp' }),
      ogg: ogg ? new Blob([ogg], { type: 'audio/ogg; codecs=opus' }) : null,
      info: {
        side: plan.side, fps: plan.fps, quality: plan.quality,
        frameCount: info.frameCount, sourceFrames: Math.round((o.end - o.start) * plan.fps),
        durationMs: info.durationMs, webpBytes: webp.length,
        animated: true, exifMeta: info.exifMeta,
        audio: audioInfo, soundSha256
      },
      notes
    };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
