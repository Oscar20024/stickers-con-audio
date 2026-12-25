// Funciones puras de validación y cálculo (sin DOM), para poder probarlas aisladas.
import { LIMITS, QUALITY_PRESETS, AUDIO_KBPS, ACCEPTED_VIDEO_EXT, ACCEPTED_AUDIO_EXT } from './config.js';

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatSeconds(s) {
  if (!Number.isFinite(s)) return '—';
  return `${s.toFixed(s < 10 ? 2 : 1)} s`;
}

export function fileExtension(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

/**
 * Comprobación rápida del archivo antes de intentar decodificarlo.
 * Devuelve { ok, errors[], warnings[] }.
 */
export function precheckFile(file, kind = 'video') {
  const errors = [];
  const warnings = [];
  if (!file) {
    errors.push('No se seleccionó ningún archivo.');
    return { ok: false, errors, warnings };
  }
  if (file.size === 0) errors.push('El archivo está vacío (0 bytes).');
  if (file.size > LIMITS.MAX_INPUT_BYTES) {
    errors.push(`El archivo pesa ${formatBytes(file.size)}; el máximo admitido es ${formatBytes(LIMITS.MAX_INPUT_BYTES)}.`);
  }
  const ext = fileExtension(file.name);
  const type = (file.type || '').toLowerCase();
  const accepted = kind === 'video' ? ACCEPTED_VIDEO_EXT : ACCEPTED_AUDIO_EXT;
  const typeOk = kind === 'video'
    ? type.startsWith('video/')
    : (type.startsWith('audio/') || type === 'video/webm' || type === 'video/ogg');
  if (!typeOk && !accepted.includes(ext)) {
    errors.push(kind === 'video'
      ? `«${file.name}» no parece un video. Formatos admitidos: ${ACCEPTED_VIDEO_EXT.join(', ')}.`
      : `«${file.name}» no parece un audio. Formatos admitidos: ${ACCEPTED_AUDIO_EXT.join(', ')}.`);
  } else if (!typeOk) {
    warnings.push('El navegador no reconoce el tipo de archivo; se intentará abrir igualmente.');
  }
  if (kind === 'video' && ['mov', 'mkv', '3gp'].includes(ext)) {
    warnings.push(`Los archivos .${ext} solo se abren si usan códecs compatibles con Chrome (H.264, VP8/VP9, AV1).`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** Valida el fragmento elegido. */
export function validateRange(start, end, duration, maxDuration) {
  const errors = [];
  if (!Number.isFinite(start) || !Number.isFinite(end)) errors.push('El inicio o el fin del fragmento no es válido.');
  else {
    if (start < 0) errors.push('El inicio no puede ser negativo.');
    if (Number.isFinite(duration) && end > duration + 0.05) errors.push('El fin supera la duración del video.');
    const len = end - start;
    if (len < LIMITS.MIN_CLIP_SECONDS) errors.push(`El fragmento debe durar al menos ${LIMITS.MIN_CLIP_SECONDS} s.`);
    if (len > maxDuration + 0.01) errors.push(`El fragmento dura ${len.toFixed(2)} s y el máximo es ${maxDuration} s. Acórtalo.`);
  }
  return { ok: errors.length === 0, errors };
}

/** Dimensiones de salida (siempre pares, requisito de H.264). */
export function outputDimensions(srcW, srcH, resolution, fit) {
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  if (fit !== 'original' || !srcW || !srcH) return { width: even(resolution), height: even(resolution) };
  const scale = resolution / Math.max(srcW, srcH);
  return { width: even(srcW * scale), height: even(srcH * scale) };
}

/** Rectángulos de origen/destino para dibujar el frame en el lienzo. */
export function drawRects(srcW, srcH, outW, outH, fit) {
  if (fit === 'cover') {
    const scale = Math.max(outW / srcW, outH / srcH);
    const sw = outW / scale;
    const sh = outH / scale;
    return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh, dx: 0, dy: 0, dw: outW, dh: outH };
  }
  const scale = Math.min(outW / srcW, outH / srcH); // contain / original
  const dw = srcW * scale;
  const dh = srcH * scale;
  return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: (outW - dw) / 2, dy: (outH - dh) / 2, dw, dh };
}

export function audioKbpsFor(quality, hasAudio) {
  if (!hasAudio) return 0;
  if (quality === 'high') return AUDIO_KBPS.high;
  if (quality === 'low') return AUDIO_KBPS.low;
  return AUDIO_KBPS.medium;
}

/**
 * Calcula bitrates y peso estimado.
 * - quality 'auto': reparte el presupuesto de peso entre audio y video.
 * - otras: bitrate fijo escalado por área (y fps) y avisa si supera el límite.
 */
export function planEncoding({ quality, sizeLimit, clipSeconds, width, height, fps, hasAudio }) {
  const warnings = [];
  const errors = [];
  const areaFactor = (width * height) / (512 * 512);
  const fpsFactor = Math.max(0.5, Math.min(1.2, fps / 30));
  let audioKbps = audioKbpsFor(quality, hasAudio);
  let videoKbps;

  if (quality === 'auto') {
    if (!sizeLimit) {
      videoKbps = Math.round(QUALITY_PRESETS.high.videoKbps512 * areaFactor * fpsFactor);
    } else {
      const budgetKbps = (sizeLimit * 8 * (1 - LIMITS.CONTAINER_OVERHEAD)) / 1000 / clipSeconds;
      if (hasAudio && budgetKbps < 400) audioKbps = budgetKbps < 220 ? 48 : AUDIO_KBPS.low;
      videoKbps = Math.floor(budgetKbps - audioKbps);
      const cap = Math.round(QUALITY_PRESETS.high.videoKbps512 * areaFactor * fpsFactor * 1.3);
      videoKbps = Math.min(videoKbps, cap);
    }
  } else {
    const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS.medium;
    videoKbps = Math.round(preset.videoKbps512 * areaFactor * fpsFactor);
  }

  const minVideo = Math.round(LIMITS.MIN_VIDEO_KBPS * Math.max(0.35, areaFactor));
  if (videoKbps < minVideo) {
    if (quality === 'auto' && sizeLimit) {
      errors.push(`Con ${clipSeconds.toFixed(1)} s el límite de peso deja solo ${Math.max(0, videoKbps)} kbps para la imagen (mínimo útil ${minVideo} kbps). Acorta el fragmento, baja la resolución o sube el límite de peso.`);
    }
    videoKbps = Math.max(videoKbps, minVideo);
  }

  const estimatedBytes = Math.round(((videoKbps + audioKbps) * 1000 / 8) * clipSeconds * (1 + LIMITS.CONTAINER_OVERHEAD));
  if (sizeLimit && estimatedBytes > sizeLimit && errors.length === 0) {
    warnings.push(`Peso estimado ${formatBytes(estimatedBytes)}: probablemente supere el límite de ${formatBytes(sizeLimit)}. Usa calidad Automática o Baja, o acorta el fragmento.`);
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    videoBitsPerSecond: videoKbps * 1000,
    audioBitsPerSecond: audioKbps * 1000,
    estimatedBytes
  };
}

/** Ajuste tras un render que superó el límite: nuevo bitrate proporcional con margen. */
export function retryBitrate(prevVideoBps, prevAudioBps, actualBytes, sizeLimit) {
  const ratio = (sizeLimit / actualBytes) * 0.88;
  const total = (prevVideoBps + prevAudioBps) * ratio;
  const audio = Math.min(prevAudioBps, Math.max(prevAudioBps ? 48000 : 0, total * 0.2));
  return { videoBitsPerSecond: Math.max(50000, Math.floor(total - audio)), audioBitsPerSecond: Math.floor(audio) };
}

/** Primer tipo MIME admitido por el grabador (isSupported se inyecta para poder probarlo). */
export function pickMimeType(candidates, isSupported) {
  return candidates.find((m) => {
    try { return isSupported(m); } catch (_) { return false; }
  }) || null;
}

/** Nombre de archivo seguro: letras, números, espacios, . _ - */
export function safeOutputName(inputName, ext, now = new Date()) {
  const base = (inputName || 'sticker').replace(/\.[^.]+$/, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} ._-]+/gu, '')
    .trim()
    .slice(0, 40) || 'sticker';
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${base}_sticker_${stamp}.${ext}`;
}

const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u20e3]/u;

/** Separa los emojis de un texto (por grafemas). Devuelve {emojis, invalid}. */
export function parseEmojis(text) {
  const str = String(text || '');
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter
    ? [...new Intl.Segmenter('es', { granularity: 'grapheme' }).segment(str)].map((x) => x.segment)
    : Array.from(str);
  const emojis = [];
  const invalid = [];
  for (const g of seg) {
    if (/^[\s,;]+$/u.test(g)) continue;
    if (EMOJI_RE.test(g)) { if (!emojis.includes(g)) emojis.push(g); }
    else invalid.push(g);
  }
  return { emojis, invalid };
}

export const STICKER_META_LIMITS = Object.freeze({ NAME: 128, PUBLISHER: 128, MIN_EMOJIS: 1, MAX_EMOJIS: 3 });

/** Valida los datos del sticker que ve quien lo recibe. */
export function validateStickerMeta({ name, publisher, emojisText }) {
  const errors = [];
  const n = String(name || '').trim();
  const p = String(publisher || '').trim();
  const { emojis, invalid } = parseEmojis(emojisText);
  if (!n) errors.push('Escribe un nombre de paquete.');
  if (n.length > STICKER_META_LIMITS.NAME) errors.push(`El nombre del paquete admite hasta ${STICKER_META_LIMITS.NAME} caracteres.`);
  if (p.length > STICKER_META_LIMITS.PUBLISHER) errors.push(`El autor admite hasta ${STICKER_META_LIMITS.PUBLISHER} caracteres.`);
  if (invalid.length) errors.push(`En «Emojis» solo van emojis (sobra: ${invalid.slice(0, 5).join(' ')}).`);
  if (emojis.length < STICKER_META_LIMITS.MIN_EMOJIS) errors.push('Elige al menos un emoji.');
  if (emojis.length > STICKER_META_LIMITS.MAX_EMOJIS) errors.push(`Máximo ${STICKER_META_LIMITS.MAX_EMOJIS} emojis por sticker.`);
  return { ok: errors.length === 0, errors, value: { name: n, publisher: p, emojis } };
}
