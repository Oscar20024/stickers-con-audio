// Render del sticker con MediaRecorder: el video se reproduce en un elemento oculto,
// cada frame se dibuja en un <canvas> (recorte/escala/fondo) y el audio se enruta por
// Web Audio (volumen, fundidos, limitador) hacia un MediaStream. Todo es local.
import { drawRects } from './validator.js';
import { seekTo } from './media.js';

const AV_SYNC_AUDIO_DELAY = 0.05; // segundos

export class RenderAbortedError extends Error {
  constructor() { super('Render cancelado'); this.name = 'AbortError'; }
}

function waitCanPlay(el) {
  return new Promise((resolve, reject) => {
    if (el.readyState >= 2) { resolve(); return; }
    const t = setTimeout(() => { cleanup(); reject(new Error('el archivo tardó demasiado en cargar')); }, 15000);
    const ok = () => { cleanup(); resolve(); };
    const bad = () => { cleanup(); reject(new Error('no se pudo cargar el archivo para el render')); };
    const cleanup = () => { clearTimeout(t); el.removeEventListener('loadeddata', ok); el.removeEventListener('error', bad); };
    el.addEventListener('loadeddata', ok);
    el.addEventListener('error', bad);
  });
}

export function drawFrame(ctx, video, outW, outH, fit, background) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  ctx.fillStyle = background || '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  if (!vw || !vh) return;
  const r = drawRects(vw, vh, outW, outH, fit);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);
}

/** Factor de volumen 0–1 por fundidos en el instante t (relativo al inicio del clip). */
function fadeFactor(t, len, fadeIn, fadeOut) {
  const fadeLen = Math.min(0.35, len / 4);
  let f = 1;
  if (fadeIn && t < fadeLen) f = Math.min(f, Math.max(0, t / fadeLen));
  if (fadeOut && t > len - fadeLen) f = Math.min(f, Math.max(0, (len - t) / fadeLen));
  return f;
}

/**
 * @param {object} o
 * @param {string} o.videoUrl          blob: URL del video original
 * @param {string|null} o.audioUrl     blob: URL de audio externo (o null)
 * @param {'original'|'file'|'none'} o.audioSource
 * @param {number} o.start, o.end      fragmento del video (s)
 * @param {number} o.audioStart        inicio dentro del audio externo (s)
 * @param {number} o.outW, o.outH, o.fps
 * @param {string} o.fit, o.background
 * @param {string} o.mimeType
 * @param {number} o.videoBitsPerSecond, o.audioBitsPerSecond
 * @param {number} o.volume            0–2
 * @param {boolean} o.fadeIn, o.fadeOut
 * @param {(p:number)=>void} [o.onProgress]
 * @param {(paused:boolean)=>void} [o.onPauseChange]
 * @param {AbortSignal} [o.signal]
 */
export async function renderSticker(o) {
  if (o.signal && o.signal.aborted) throw new RenderAbortedError();
  const clipLen = o.end - o.start;
  const withAudio = o.audioSource !== 'none';

  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  video.muted = !(o.audioSource === 'original'); // muted silencia también Web Audio: solo si no se usa su audio
  video.src = o.videoUrl;

  let audioEl = null;
  if (o.audioSource === 'file' && o.audioUrl) {
    audioEl = new Audio();
    audioEl.preload = 'auto';
    audioEl.src = o.audioUrl;
  }

  const canvas = document.createElement('canvas');
  canvas.width = o.outW;
  canvas.height = o.outH;
  const ctx = canvas.getContext('2d', { alpha: false });

  let ac = null;
  let gainNode = null;
  let recorder = null;
  let stream = null;
  let rvfcHandle = null;
  let watchdog = null;
  let finished = false;
  let paused = false;
  let lastProgressTime = -1;
  let lastAdvanceAt = performance.now();
  const chunks = [];
  let onVisibility = null;
  let onAbort = null;

  const cleanup = () => {
    finished = true;
    if (watchdog) clearInterval(watchdog);
    if (rvfcHandle !== null && video.cancelVideoFrameCallback) {
      try { video.cancelVideoFrameCallback(rvfcHandle); } catch (_) { /* nada */ }
    }
    if (onVisibility) document.removeEventListener('visibilitychange', onVisibility);
    if (onAbort && o.signal) o.signal.removeEventListener('abort', onAbort);
    try { video.pause(); } catch (_) { /* nada */ }
    if (audioEl) { try { audioEl.pause(); } catch (_) { /* nada */ } }
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ac) ac.close().catch(() => {});
    video.removeAttribute('src');
    video.load();
    if (audioEl) { audioEl.removeAttribute('src'); audioEl.load(); }
  };

  try {
    await waitCanPlay(video);
    if (audioEl) await waitCanPlay(audioEl);

    // --- Audio ---
    let audioTracks = [];
    if (withAudio) {
      ac = new AudioContext({ latencyHint: 'interactive' });
      if (ac.state === 'suspended') await ac.resume();
      const srcEl = o.audioSource === 'file' ? audioEl : video;
      if (!srcEl) throw new Error('falta el archivo de audio');
      const src = ac.createMediaElementSource(srcEl);
      gainNode = ac.createGain();
      gainNode.gain.value = o.fadeIn ? 0 : o.volume;
      const limiter = ac.createDynamicsCompressor();
      limiter.threshold.value = -1;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.1;
      // Compensa la latencia del dibujo/codificación de video (medido: el audio llegaba ~55 ms antes).
      const delay = ac.createDelay(0.5);
      delay.delayTime.value = AV_SYNC_AUDIO_DELAY;
      const dest = ac.createMediaStreamDestination();
      src.connect(gainNode).connect(limiter).connect(delay).connect(dest);
      audioTracks = dest.stream.getAudioTracks();
    }

    // --- Video ---
    await seekTo(video, o.start);
    if (audioEl) await seekTo(audioEl, Math.max(0, o.audioStart || 0));
    drawFrame(ctx, video, o.outW, o.outH, o.fit, o.background);

    stream = canvas.captureStream(o.fps);
    audioTracks.forEach((t) => stream.addTrack(t));

    const recOpts = { mimeType: o.mimeType, videoBitsPerSecond: o.videoBitsPerSecond };
    if (withAudio) recOpts.audioBitsPerSecond = o.audioBitsPerSecond;
    recorder = new MediaRecorder(stream, recOpts);

    const result = new Promise((resolve, reject) => {
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
      recorder.onerror = (e) => reject(new Error(`error del codificador: ${(e.error && e.error.message) || 'desconocido'}`));
      recorder.onstop = () => resolve();

      const finish = () => {
        if (finished) return;
        finished = true;
        try { video.pause(); } catch (_) { /* nada */ }
        if (audioEl) { try { audioEl.pause(); } catch (_) { /* nada */ } }
        drawFrame(ctx, video, o.outW, o.outH, o.fit, o.background);
        if (recorder.state !== 'inactive') recorder.stop();
      };

      const tick = () => {
        if (finished) return;
        const t = video.currentTime;
        const rel = t - o.start;
        if (gainNode && ac) {
          const target = o.volume * fadeFactor(rel, clipLen, o.fadeIn, o.fadeOut);
          gainNode.gain.setTargetAtTime(target, ac.currentTime, 0.012);
        }
        if (o.onProgress && !paused) o.onProgress(Math.min(1, Math.max(0, rel / clipLen)));
        if (t >= o.end - 0.001 || video.ended) { finish(); return; }
        if (!paused) {
          if (t !== lastProgressTime) { lastProgressTime = t; lastAdvanceAt = performance.now(); }
          else if (performance.now() - lastAdvanceAt > 10000) {
            finished = true;
            if (recorder.state !== 'inactive') recorder.stop();
            reject(new Error('la reproducción se detuvo (el video podría estar dañado en ese tramo)'));
          }
        } else {
          lastAdvanceAt = performance.now();
        }
      };

      if (video.requestVideoFrameCallback) {
        const onFrame = (_now, meta) => {
          if (finished) return;
          drawFrame(ctx, video, o.outW, o.outH, o.fit, o.background);
          if (meta && meta.mediaTime >= o.end - 0.001) { finish(); return; }
          rvfcHandle = video.requestVideoFrameCallback(onFrame);
        };
        rvfcHandle = video.requestVideoFrameCallback(onFrame);
        watchdog = setInterval(tick, 25);
      } else {
        watchdog = setInterval(() => { drawFrame(ctx, video, o.outW, o.outH, o.fit, o.background); tick(); }, 1000 / o.fps);
      }

      // Si la pestaña se oculta, Chrome deja de pintar frames: se pausa todo y se reanuda al volver.
      onVisibility = () => {
        if (finished) return;
        if (document.hidden && !paused) {
          paused = true;
          video.pause();
          if (audioEl) audioEl.pause();
          if (recorder.state === 'recording') recorder.pause();
          if (o.onPauseChange) o.onPauseChange(true);
        } else if (!document.hidden && paused) {
          paused = false;
          if (recorder.state === 'paused') recorder.resume();
          Promise.all([video.play(), audioEl ? audioEl.play() : null]).catch((err) => reject(err));
          if (o.onPauseChange) o.onPauseChange(false);
        }
      };
      document.addEventListener('visibilitychange', onVisibility);

      onAbort = () => {
        finished = true;
        if (recorder.state !== 'inactive') recorder.stop();
        reject(new RenderAbortedError());
      };
      if (o.signal) {
        o.signal.addEventListener('abort', onAbort, { once: true });
        if (o.signal.aborted) onAbort();
      }

      video.addEventListener('ended', finish, { once: true });
    });

    recorder.start(250);
    try {
      await Promise.all([video.play(), audioEl ? audioEl.play() : null]);
    } catch (err) {
      finished = true;
      if (recorder.state !== 'inactive') recorder.stop();
      throw new Error(err && err.name === 'NotAllowedError'
        ? 'Chrome bloqueó la reproducción automática. Vuelve a pulsar «Crear sticker».'
        : `no se pudo reproducir el video (${(err && err.message) || err})`);
    }
    if (document.hidden && onVisibility) onVisibility();

    await result;
    const blob = new Blob(chunks, { type: recorder.mimeType || o.mimeType });
    return { blob, mimeType: recorder.mimeType || o.mimeType, durationMs: clipLen * 1000 };
  } finally {
    cleanup();
  }
}
