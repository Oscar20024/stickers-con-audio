// Lectura de metadatos y análisis de audio usando solo APIs del navegador.
import { LIMITS } from './config.js';

const MEDIA_ERRORS = {
  1: 'la carga fue cancelada',
  2: 'error de red o de lectura del archivo',
  3: 'el archivo está dañado o usa un códec que Chrome no puede decodificar',
  4: 'el formato o códec no es compatible con Chrome'
};

function waitForEvent(el, okEvents, timeoutMs) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      okEvents.forEach((e) => el.removeEventListener(e, onOk));
      el.removeEventListener('error', onErr);
    };
    const onOk = (ev) => { cleanup(); resolve(ev); };
    const onErr = () => {
      cleanup();
      const code = el.error ? el.error.code : 0;
      reject(new Error(MEDIA_ERRORS[code] || 'no se pudo leer el archivo'));
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error('tiempo de espera agotado al leer el archivo')); }, timeoutMs);
    okEvents.forEach((e) => el.addEventListener(e, onOk, { once: true }));
    el.addEventListener('error', onErr, { once: true });
  });
}

/** Algunos WebM (p. ej. grabados en navegador) reportan duración Infinity: se fuerza el cálculo. */
async function resolveInfiniteDuration(el) {
  if (Number.isFinite(el.duration)) return el.duration;
  await new Promise((resolve) => {
    const done = () => { el.removeEventListener('durationchange', check); clearTimeout(t); resolve(); };
    const check = () => { if (Number.isFinite(el.duration)) done(); };
    const t = setTimeout(done, 5000);
    el.addEventListener('durationchange', check);
    try { el.currentTime = 1e7; } catch (_) { done(); }
  });
  const d = el.duration;
  try { el.currentTime = 0; } catch (_) { /* nada */ }
  return d;
}

/**
 * Carga un video en el elemento dado y devuelve sus metadatos.
 * Lanza Error con un mensaje en español si no es un video reproducible.
 */
export async function loadVideoMetadata(videoEl, url) {
  videoEl.preload = 'auto';
  videoEl.src = url;
  videoEl.load();
  await waitForEvent(videoEl, ['loadedmetadata'], LIMITS.METADATA_TIMEOUT_MS);
  const duration = await resolveInfiniteDuration(videoEl);
  if (!videoEl.videoWidth || !videoEl.videoHeight) {
    throw new Error('el archivo no contiene una pista de video (¿es solo audio?)');
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('no se pudo determinar la duración del video');
  }
  // Asegura que el primer frame se pueda dibujar.
  if (videoEl.readyState < 2) {
    await waitForEvent(videoEl, ['loadeddata', 'canplay'], LIMITS.METADATA_TIMEOUT_MS);
  }
  return { duration, width: videoEl.videoWidth, height: videoEl.videoHeight };
}

/** Carga un audio y devuelve su duración. */
export async function loadAudioMetadata(audioEl, url) {
  audioEl.preload = 'auto';
  audioEl.src = url;
  audioEl.load();
  await waitForEvent(audioEl, ['loadedmetadata'], LIMITS.METADATA_TIMEOUT_MS);
  const duration = await resolveInfiniteDuration(audioEl);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('no se pudo determinar la duración del audio');
  return { duration };
}

/**
 * Decodifica el audio del archivo (si lo tiene) para detectar pista y silencio.
 * Devuelve { hasAudio, buffer|null, analyzed:boolean, note }.
 */
export async function analyzeAudio(file, durationHint = 0) {
  if (file.size > LIMITS.MAX_AUDIO_DECODE_BYTES || durationHint > LIMITS.MAX_AUDIO_DECODE_SECONDS) {
    return { hasAudio: null, buffer: null, analyzed: false, note: 'archivo grande: no se analizó el audio a fondo' };
  }
  let ctx;
  try {
    const data = await file.arrayBuffer();
    // 22,05 kHz basta para detectar pista, silencio y dibujar la onda, con la mitad de memoria.
    ctx = new OfflineAudioContext(1, 1, 22050);
    const buffer = await ctx.decodeAudioData(data);
    if (!buffer || buffer.length === 0 || buffer.duration === 0) {
      return { hasAudio: false, buffer: null, analyzed: true, note: '' };
    }
    return { hasAudio: true, buffer, analyzed: true, note: '' };
  } catch (_) {
    // decodeAudioData falla cuando no hay pista de audio (o códec no soportado).
    return { hasAudio: false, buffer: null, analyzed: true, note: '' };
  }
}

/** Pico y RMS (0–1) del audio entre start y end, en todos los canales. */
export function audioLevels(buffer, start, end) {
  if (!buffer) return null;
  const sr = buffer.sampleRate;
  const from = Math.max(0, Math.floor(start * sr));
  const to = Math.min(buffer.length, Math.ceil(end * sr));
  if (to <= from) return { peak: 0, rms: 0 };
  let peak = 0;
  let sum = 0;
  let count = 0;
  const step = Math.max(1, Math.floor((to - from) / 400000)); // muestreo para archivos largos
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = from; i < to; i += step) {
      const v = Math.abs(ch[i]);
      if (v > peak) peak = v;
      sum += v * v;
      count++;
    }
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, count)) };
}

/** Forma de onda simplificada para dibujar (n barras). */
export function waveformPeaks(buffer, n) {
  if (!buffer) return null;
  const ch = buffer.getChannelData(0);
  const block = Math.max(1, Math.floor(ch.length / n));
  const peaks = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let max = 0;
    const startIdx = i * block;
    const stop = Math.min(ch.length, startIdx + block);
    for (let j = startIdx; j < stop; j += 16) {
      const v = Math.abs(ch[j]);
      if (v > max) max = v;
    }
    peaks[i] = max;
  }
  return peaks;
}

export function seekTo(el, t) {
  return new Promise((resolve, reject) => {
    if (Math.abs(el.currentTime - t) < 0.001 && el.readyState >= 2) { resolve(); return; }
    const timer = setTimeout(() => { el.removeEventListener('seeked', ok); reject(new Error('no se pudo posicionar el video')); }, 10000);
    const ok = () => { clearTimeout(timer); resolve(); };
    el.addEventListener('seeked', ok, { once: true });
    el.currentTime = t;
  });
}

/** Verifica el archivo final: lo carga y comprueba duración, tamaño y audio. */
export async function inspectOutput(blob) {
  const url = URL.createObjectURL(blob);
  const v = document.createElement('video');
  v.muted = true;
  try {
    const meta = await loadVideoMetadata(v, url);
    const audio = await analyzeAudio(blob);
    return { ...meta, hasAudio: audio.hasAudio, audioBuffer: audio.buffer };
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}
