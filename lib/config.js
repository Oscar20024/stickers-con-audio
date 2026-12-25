// Límites y valores por defecto. Todo el procesamiento es local.

export const LIMITS = Object.freeze({
  MAX_INPUT_BYTES: 300 * 1024 * 1024,   // 300 MB de archivo de entrada
  MAX_AUDIO_DECODE_BYTES: 120 * 1024 * 1024, // por encima no se analiza el audio a fondo
  MAX_AUDIO_DECODE_SECONDS: 600,         // ni en videos de más de 10 min (memoria)
  MIN_CLIP_SECONDS: 0.5,
  METADATA_TIMEOUT_MS: 15000,
  MAX_AUTO_RETRIES: 2,
  MIN_VIDEO_KBPS: 120,                  // por debajo la imagen se degrada demasiado
  CONTAINER_OVERHEAD: 0.06              // ~6 % de margen para el contenedor
});

// Duraciones máximas seleccionables (segundos).
export const DURATION_PRESETS = Object.freeze([
  { value: 5,  label: '5 s — corto' },
  { value: 10, label: '10 s — recomendado' },
  { value: 15, label: '15 s' },
  { value: 20, label: '20 s — largo (menos calidad)' },
  { value: 30, label: '30 s — muy largo (menos calidad)' }
]);

// Límites de peso del archivo final (bytes). 0 = sin límite.
export const SIZE_PRESETS = Object.freeze([
  { value: 500 * 1024,       label: '500 KB (muy ligero)' },
  { value: 1024 * 1024,      label: '1 MB (recomendado)' },
  { value: 2 * 1024 * 1024,  label: '2 MB' },
  { value: 5 * 1024 * 1024,  label: '5 MB' },
  { value: 0,                label: 'Sin límite' }
]);

// Calidad: bitrate de video (kbps) por cada 512 px de lado; se escala por área.
export const QUALITY_PRESETS = Object.freeze({
  auto:   { label: 'Automática (ajustar al límite de peso)', videoKbps512: null },
  high:   { label: 'Alta',  videoKbps512: 1400 },
  medium: { label: 'Media', videoKbps512: 750 },
  low:    { label: 'Baja',  videoKbps512: 350 }
});

export const AUDIO_KBPS = Object.freeze({ high: 128, medium: 96, low: 64 });

export const DEFAULTS = Object.freeze({
  outputMode: 'sticker', // sticker | video
  packName: 'Stickers con Audio',
  packAuthor: '',
  packEmojis: '🔊',
  transparent: true,
  maxDuration: 10,
  sizeLimit: 1024 * 1024,
  quality: 'auto',
  resolution: 512,
  fps: 15,
  fit: 'cover',          // cover | contain | original
  background: '#ffffff',
  format: 'mp4',         // mp4 | webm
  volume: 100,           // %
  fadeIn: false,
  fadeOut: true,
  audioSource: 'original' // original | file | none
});

export const ACCEPTED_VIDEO_EXT = Object.freeze(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv', 'ogg', '3gp']);
export const ACCEPTED_AUDIO_EXT = Object.freeze(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'webm', 'flac']);

// Candidatos de MediaRecorder por formato, en orden de preferencia.
export const MIME_CANDIDATES = Object.freeze({
  // Solo H.264: un MP4 genérico podría salir con VP9 dentro, que muchos teléfonos no reproducen.
  mp4: [
    'video/mp4;codecs=avc1.42E01F,mp4a.40.2', // H.264 Baseline + AAC-LC: máxima compatibilidad móvil
    'video/mp4;codecs=avc1.4D401F,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01F,opus',      // Linux: Chrome no trae codificador AAC
    'video/mp4;codecs=avc1,opus'
  ],
  webm: [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus'
  ],
  mp4NoAudio: [
    'video/mp4;codecs=avc1.42E01F',
    'video/mp4;codecs=avc1.4D401F',
    'video/mp4;codecs=avc1'
  ],
  webmNoAudio: [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8'
  ]
});
