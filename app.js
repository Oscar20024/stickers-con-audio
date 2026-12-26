import {
  LIMITS, DURATION_PRESETS, SIZE_PRESETS, QUALITY_PRESETS, DEFAULTS, MIME_CANDIDATES
} from './lib/config.js';
import {
  formatBytes, formatSeconds, precheckFile, validateRange, outputDimensions,
  planEncoding, retryBitrate, pickMimeType, safeOutputName, parseEmojis, validateStickerMeta
} from './lib/validator.js';
import {
  loadVideoMetadata, loadAudioMetadata, analyzeAudio, audioLevels, waveformPeaks, inspectOutput
} from './lib/media.js';
import { renderSticker, drawFrame } from './lib/renderer.js';
import { fixWebmDuration } from './lib/webm-duration.js';
import { createSoundSticker, sha256Base64, STICKER_LIMITS } from './lib/sound-sticker.js';
import { inspectAnimatedWebp } from './lib/webp.js';
import {
  saveSticker, listStickers, getSticker, renameSticker, deleteSticker, readStickerMeta, updateStickerMeta,
  listFolders, createFolder, renameFolder, deleteFolder, moveStickers,
  exportBackup, importFiles, requestPersistence, audioExtension
} from './lib/library.js';
import { isImageFile } from './lib/image-sticker.js';
import { createImageView } from './image-view.js';
import { createChatView } from './chat-view.js';
import * as folderSync from './lib/folder-sync.js';
import { onLibraryChange } from './lib/library.js';

const $ = (id) => document.getElementById(id);
const el = {
  support: $('support'), dropzone: $('dropzone'), fileInput: $('fileInput'),
  inputMessages: $('inputMessages'), sourcePanel: $('sourcePanel'), sourceVideo: $('sourceVideo'),
  sourceInfo: $('sourceInfo'), waveform: $('waveform'), trimSel: $('trimSel'),
  startRange: $('startRange'), endRange: $('endRange'), startNum: $('startNum'), endNum: $('endNum'),
  clipLen: $('clipLen'), playClip: $('playClip'), rangeMessages: $('rangeMessages'),
  settings: $('settings'), maxDuration: $('maxDuration'), sizeLimit: $('sizeLimit'), quality: $('quality'),
  format: $('format'), resolution: $('resolution'), fps: $('fps'), fit: $('fit'), background: $('background'),
  audioSource: $('audioSource'), volume: $('volume'), volumeOut: $('volumeOut'), audioFileRow: $('audioFileRow'),
  audioFile: $('audioFile'), audioStart: $('audioStart'), fadeIn: $('fadeIn'), fadeOut: $('fadeOut'),
  audioMessages: $('audioMessages'), previewCanvas: $('previewCanvas'), estimate: $('estimate'),
  planMessages: $('planMessages'), renderBtn: $('renderBtn'), cancelBtn: $('cancelBtn'),
  progressWrap: $('progressWrap'), progressBar: $('progressBar'), progressText: $('progressText'),
  resultPanel: $('resultPanel'), resultVideo: $('resultVideo'), checklist: $('checklist'),
  downloadLink: $('downloadLink'), retryBtn: $('retryBtn'), toasts: $('toasts'),
  openTab: $('openTab'), settingsDetails: $('settingsDetails'), settingsSummary: $('settingsSummary'),
  waDot: $('waDot'), waStatus: $('waStatus'), waAutoSend: $('waAutoSend'), waSend: $('waSend'), waMessages: $('waMessages'),
  outputMode: $('outputMode'), transparent: $('transparent'), stickerImg: $('stickerImg'), stickerPlay: $('stickerPlay'),
  stickerAudioEl: $('stickerAudioEl'), downloadAudio: $('downloadAudio'), waConsent: $('waConsent'),
  waDiag: $('waDiag'), waDiagOut: $('waDiagOut'), saveToLib: $('saveToLib'),
  tabCreate: $('tabCreate'), tabLibrary: $('tabLibrary'), libCount: $('libCount'),
  createView: $('createView'), libraryView: $('libraryView'), libUsage: $('libUsage'),
  libSearch: $('libSearch'), libBackup: $('libBackup'), libImportInput: $('libImportInput'),
  libAutoSave: $('libAutoSave'), libMessages: $('libMessages'), libDetail: $('libDetail'),
  libDetailImg: $('libDetailImg'), libName: $('libName'), libDetailMeta: $('libDetailMeta'),
  libPlay: $('libPlay'), libAudio: $('libAudio'), libWaDot: $('libWaDot'), libWaStatus: $('libWaStatus'),
  libConsent: $('libConsent'), libSend: $('libSend'), libWaMessages: $('libWaMessages'),
  libDlWebp: $('libDlWebp'), libDlOgg: $('libDlOgg'), libDelete: $('libDelete'), libClose: $('libClose'),
  libGrid: $('libGrid'), libEmpty: $('libEmpty'),
  packName: $('packName'), packAuthor: $('packAuthor'), packEmojis: $('packEmojis'), metaMessages: $('metaMessages'),
  libPackName: $('libPackName'), libPackAuthor: $('libPackAuthor'), libPackEmojis: $('libPackEmojis'),
  libMetaSave: $('libMetaSave'), libMetaMessages: $('libMetaMessages'),
  folderBar: $('folderBar'), folderNew: $('folderNew'), folderEdit: $('folderEdit'), folderDelete: $('folderDelete'),
  folderForm: $('folderForm'), folderEmoji: $('folderEmoji'), folderName: $('folderName'), folderSave: $('folderSave'),
  folderCancel: $('folderCancel'), folderEmojiPicks: $('folderEmojiPicks'), libAutoFolder: $('libAutoFolder'),
  libMoveFolder: $('libMoveFolder'), savedFolderNote: $('savedFolderNote'),
  tabImage: $('tabImage'), tabChat: $('tabChat'), imageView: $('imageView'), chatView: $('chatView'),
  imgWaDot: $('imgWaDot'), imgWaStatus: $('imgWaStatus'), imgConsent: $('imgConsent'), imgSend: $('imgSend'),
  chatFolder: $('chatFolder'),
  syncState: $('syncState'), syncHint: $('syncHint'), syncList: $('syncList'), syncAdd: $('syncAdd'),
  syncNow: $('syncNow'), syncMessages: $('syncMessages')
};

// Copia automática de Mis stickers en carpetas (lib/folder-sync.js).
const sync = { ok: false, running: false, again: false, timer: null, status: '', results: new Map(), warned: false, removeArmed: null, lastRun: 0 };

// Pestañas «Imagen» y «Del chat» (se crean en init).
let imageView = null;
let chatView = null;

const FOLDER_EMOJIS = ['📁', '🎮', '😂', '❤️', '🐶', '⚽', '🎬', '🎵', '💼', '👨‍👩‍👧', '🎂', '🔥', '⭐', '📺'];

const SUGGESTED_EMOJIS = ['🔊', '😂', '🤣', '😍', '🥰', '😎', '😡', '😢', '😱', '👍', '👏', '🙏', '🔥', '🎉', '❤️', '💀', '🤡', '👀'];

const HAS_EXT = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);
const WA_URL_PATTERN = 'https://web.whatsapp.com/*';
const WA_MAX_VIDEO_BYTES = 16 * 1024 * 1024;

const state = {
  support: { recorder: false, mp4: null, webm: null, mp4NoAudio: null, webmNoAudio: null },
  file: null, url: null, meta: null, audio: null, loadToken: 0,
  extAudio: null, // { file, url, duration, buffer }
  start: 0, end: 0,
  rendering: false, abort: null,
  result: null, // { blob, url, bitrates, ... }
  lastError: null,
  wa: { tabId: null, status: null, sending: false, timer: null },
  lib: {
    items: [], selectedId: null, thumbUrls: new Map(), detailUrls: [], deleteArmed: null, saving: false,
    folders: [], folder: 'all', folderForm: null, folderDeleteArmed: null, autoFolder: ''
  },
  clipPlayback: null
};

// ---------------------------------------------------------------- utilidades UI

function setMessages(container, items) {
  container.replaceChildren(...items.map(({ type, text }) => {
    const d = document.createElement('div');
    d.className = `msg ${type}`;
    const span = document.createElement('span');
    span.textContent = text;
    d.append(span);
    return d;
  }));
}

function toast(text, type = '') {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = text;
  el.toasts.append(t);
  setTimeout(() => t.remove(), 6000);
}

function systemNotify(title, message) {
  try {
    if (chrome && chrome.notifications) {
      const r = chrome.notifications.create({
        type: 'basic', iconUrl: 'icons/icon128.png', title, message, priority: 1
      });
      if (r && typeof r.catch === 'function') r.catch(() => {});
    }
  } catch (_) { /* fuera de la extensión (pruebas) */ }
}

function fillSelect(select, options, value) {
  select.replaceChildren(...options.map((o) => {
    const opt = document.createElement('option');
    opt.value = String(o.value);
    opt.textContent = o.label;
    return opt;
  }));
  select.value = String(value);
}

function setProgress(p, text) {
  const pct = Math.round(p * 100);
  el.progressBar.style.width = `${pct}%`;
  el.progressWrap.setAttribute('aria-valuenow', String(pct));
  el.progressText.textContent = text || `${pct} %`;
}

// ---------------------------------------------------------------- ajustes

function readSettings() {
  return {
    outputMode: el.outputMode.value,
    transparent: el.transparent.checked,
    packName: el.packName.value,
    packAuthor: el.packAuthor.value,
    packEmojis: el.packEmojis.value,
    maxDuration: Number(el.maxDuration.value),
    sizeLimit: Number(el.sizeLimit.value),
    quality: el.quality.value,
    format: el.format.value,
    resolution: Number(el.resolution.value),
    fps: Number(el.fps.value),
    fit: el.fit.value,
    background: el.background.value,
    audioSource: el.audioSource.value,
    volume: Number(el.volume.value),
    fadeIn: el.fadeIn.checked,
    fadeOut: el.fadeOut.checked
  };
}

function applySettings(s) {
  const pick = (select, v, fallback) => {
    select.value = String(v);
    if (select.selectedIndex < 0 || select.value !== String(v)) select.value = String(fallback);
  };
  pick(el.outputMode, s.outputMode, DEFAULTS.outputMode);
  el.transparent.checked = s.transparent !== false;
  el.packName.value = typeof s.packName === 'string' ? s.packName.slice(0, 128) : DEFAULTS.packName;
  el.packAuthor.value = typeof s.packAuthor === 'string' ? s.packAuthor.slice(0, 128) : DEFAULTS.packAuthor;
  el.packEmojis.value = typeof s.packEmojis === 'string' && s.packEmojis.trim() ? s.packEmojis.slice(0, 40) : DEFAULTS.packEmojis;
  pick(el.maxDuration, s.maxDuration, DEFAULTS.maxDuration);
  pick(el.sizeLimit, s.sizeLimit, DEFAULTS.sizeLimit);
  pick(el.quality, s.quality, DEFAULTS.quality);
  pick(el.format, s.format, DEFAULTS.format);
  pick(el.resolution, s.resolution, DEFAULTS.resolution);
  pick(el.fps, s.fps, DEFAULTS.fps);
  pick(el.fit, s.fit, DEFAULTS.fit);
  el.background.value = /^#[0-9a-f]{6}$/i.test(s.background || '') ? s.background : DEFAULTS.background;
  // La fuente "archivo" no se restaura (el archivo no se guarda).
  pick(el.audioSource, s.audioSource === 'file' ? 'original' : s.audioSource, DEFAULTS.audioSource);
  const vol = Number(s.volume);
  el.volume.value = String(Number.isFinite(vol) && vol >= 0 && vol <= 200 ? vol : DEFAULTS.volume);
  el.fadeIn.checked = !!s.fadeIn;
  el.fadeOut.checked = s.fadeOut !== false;
  el.volumeOut.textContent = `${el.volume.value} %`;
}

async function loadStoredSettings() {
  try {
    if (chrome && chrome.storage && chrome.storage.local) {
      const { settings } = await chrome.storage.local.get('settings');
      return { ...DEFAULTS, ...(settings || {}) };
    }
  } catch (_) { /* nada */ }
  return { ...DEFAULTS };
}

function storeSettings() {
  try {
    if (chrome && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ settings: readSettings() });
    }
  } catch (_) { /* nada */ }
}

// ---------------------------------------------------------------- soporte del navegador

function detectSupport() {
  const s = state.support;
  s.recorder = typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
  const ok = (m) => s.recorder && MediaRecorder.isTypeSupported(m);
  s.mp4 = pickMimeType(MIME_CANDIDATES.mp4, ok);
  s.webm = pickMimeType(MIME_CANDIDATES.webm, ok);
  s.mp4NoAudio = pickMimeType(MIME_CANDIDATES.mp4NoAudio, ok);
  s.webmNoAudio = pickMimeType(MIME_CANDIDATES.webmNoAudio, ok);
  s.mp4Aac = !!(s.mp4 && s.mp4.includes('mp4a'));

  const mp4Opt = el.format.querySelector('option[value="mp4"]');
  const webmOpt = el.format.querySelector('option[value="webm"]');
  mp4Opt.disabled = !s.mp4;
  webmOpt.disabled = !s.webm;
  if (!s.mp4) mp4Opt.textContent = 'MP4 — no disponible en este Chrome (actualízalo)';
  else if (!s.mp4Aac) mp4Opt.textContent = 'MP4 (H.264 + Opus) — este sistema no codifica AAC';

  if (!s.recorder || (!s.mp4 && !s.webm)) {
    el.support.textContent = '⚠ Este navegador no puede codificar video.';
  } else {
    const fm = [s.mp4 && (s.mp4Aac ? 'MP4 (H.264/AAC)' : 'MP4 (H.264/Opus)'), s.webm && 'WebM (VP9/Opus)'];
    el.support.textContent = `Codificadores disponibles: ${fm.filter(Boolean).join(' · ')}`;
  }
}

function chooseMime(format, withAudio) {
  const s = state.support;
  let fmt = format;
  if (fmt === 'mp4' && !s.mp4) fmt = 'webm';
  if (fmt === 'webm' && !s.webm) fmt = 'mp4';
  const mime = withAudio ? s[fmt] : (s[`${fmt}NoAudio`] || s[fmt]);
  return { format: fmt, mime };
}

// ---------------------------------------------------------------- carga del video

function resetResult() {
  const r = state.result;
  if (r) for (const u of [r.url, r.audioUrl]) if (u) URL.revokeObjectURL(u);
  state.result = null;
  el.resultPanel.classList.add('hidden');
  el.resultVideo.removeAttribute('src');
  el.resultVideo.load();
  el.stickerImg.removeAttribute('src');
  el.stickerAudioEl.removeAttribute('src');
}

function isStickerMode(s = null) {
  return (s ? s.outputMode : el.outputMode.value) === 'sticker';
}

/** Aplica el modo (sticker con sonido / video) a la interfaz. */
function applyMode() {
  const sticker = isStickerMode();
  document.body.classList.toggle('mode-sticker', sticker);
  document.body.classList.toggle('mode-video', !sticker);
  const opt30 = el.fps.querySelector('option[value="30"]');
  opt30.disabled = sticker;
  if (sticker && Number(el.fps.value) > 25) el.fps.value = '15';
  el.renderBtn.textContent = sticker ? 'Crear sticker con sonido' : 'Crear video';
  el.downloadLink.textContent = sticker ? 'Descargar sticker (.webp)' : 'Descargar archivo';
}

async function handleFile(file) {
  if (state.rendering) { toast('Espera a que termine el render actual.', 'error'); return; }
  const token = ++state.loadToken;
  stopClipPlayback();
  resetResult();
  el.renderBtn.disabled = true;
  el.sourcePanel.classList.add('hidden');
  setMessages(el.rangeMessages, []);
  setMessages(el.audioMessages, []);
  setMessages(el.planMessages, []);
  el.estimate.replaceChildren();
  if (state.url) { URL.revokeObjectURL(state.url); state.url = null; }
  state.file = null; state.meta = null; state.audio = null; state.inputBaseMsgs = null; state.lastError = null;

  const pre = precheckFile(file, 'video');
  const msgs = pre.warnings.map((text) => ({ type: 'warn', text }));
  if (!pre.ok) {
    setMessages(el.inputMessages, [...pre.errors.map((text) => ({ type: 'error', text })), ...msgs]);
    toast('El archivo no es válido.', 'error');
    return;
  }
  setMessages(el.inputMessages, [{ type: 'info', text: `Leyendo «${file.name}»…` }, ...msgs]);

  const url = URL.createObjectURL(file);
  let meta;
  try {
    meta = await loadVideoMetadata(el.sourceVideo, url);
  } catch (err) {
    if (token !== state.loadToken) return;
    URL.revokeObjectURL(url);
    el.sourceVideo.removeAttribute('src');
    el.sourceVideo.load();
    const hint = /\.(mov|mp4|m4v)$/i.test(file.name) && /códec/.test(err.message)
      ? [{ type: 'info', text: 'Si es un video de iPhone (HEVC/H.265), grábalo o expórtalo en «Más compatible» (H.264), o conviértelo a MP4 H.264 antes de usarlo.' }]
      : [];
    setMessages(el.inputMessages, [{ type: 'error', text: `No se puede usar este archivo: ${err.message}.` }, ...hint, ...msgs]);
    toast('No se pudo abrir el video.', 'error');
    return;
  }
  if (token !== state.loadToken) { URL.revokeObjectURL(url); return; }

  state.file = file; state.url = url; state.meta = meta;
  const maxD = Number(el.maxDuration.value);

  if (meta.duration < LIMITS.MIN_CLIP_SECONDS) {
    setMessages(el.inputMessages, [{ type: 'error', text: `El video dura ${formatSeconds(meta.duration)}; el mínimo es ${LIMITS.MIN_CLIP_SECONDS} s.` }]);
    return;
  }

  state.start = 0;
  state.end = Math.min(meta.duration, maxD);
  configureRangeInputs();

  state.inputBaseMsgs = [{ type: 'ok', text: `Video válido: ${meta.width}×${meta.height}, ${formatSeconds(meta.duration)}, ${formatBytes(file.size)}.` }, ...msgs];
  refreshInputMessages();
  renderSourceInfo(null);
  el.sourcePanel.classList.remove('hidden');
  drawWaveform();
  updateRangeUI();
  updatePreview();
  updatePlan();

  // Análisis de audio en segundo plano
  setMessages(el.audioMessages, [{ type: 'info', text: 'Analizando el audio del video…' }]);
  const audio = await analyzeAudio(file, meta.duration);
  if (token !== state.loadToken) return;
  state.audio = audio;
  renderSourceInfo(audio);
  drawWaveform();
  updatePlan();
  toast('Video cargado y validado.', 'ok');
}

function refreshInputMessages() {
  if (!state.meta) return;
  const maxD = Number(el.maxDuration.value);
  const out = [...(state.inputBaseMsgs || [])];
  if (state.meta.duration > maxD + 0.01) {
    out.push({ type: 'warn', text: `El video dura ${formatSeconds(state.meta.duration)} y el máximo es ${maxD} s: se usará solo el fragmento marcado. Ajusta inicio y fin.` });
  }
  setMessages(el.inputMessages, out);
}

function renderSourceInfo(audio) {
  const m = state.meta;
  const rows = [
    ['Archivo', state.file.name],
    ['Resolución', `${m.width} × ${m.height}`],
    ['Duración', formatSeconds(m.duration)],
    ['Peso', formatBytes(state.file.size)],
    ['Audio', audio === null ? 'analizando…'
      : audio.hasAudio === true ? 'sí'
      : audio.hasAudio === false ? 'no tiene pista de audio' : 'no analizado (archivo grande)']
  ];
  el.sourceInfo.replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
}

// ---------------------------------------------------------------- fragmento

function configureRangeInputs() {
  const d = state.meta.duration;
  for (const r of [el.startRange, el.endRange]) { r.max = String(d); }
  el.startNum.max = String(d);
  el.endNum.max = String(d);
}

function clampRange(changed) {
  const d = state.meta.duration;
  const maxD = Number(el.maxDuration.value);
  const minLen = LIMITS.MIN_CLIP_SECONDS;
  let { start, end } = state;
  start = Math.min(Math.max(0, start), d);
  end = Math.min(Math.max(0, end), d);
  if (changed === 'start') {
    if (start > d - minLen) start = Math.max(0, d - minLen);
    if (end < start + minLen) end = Math.min(d, start + minLen);
    if (end - start > maxD) end = start + maxD;
  } else if (changed === 'end') {
    if (end < minLen) end = Math.min(d, minLen);
    if (start > end - minLen) start = Math.max(0, end - minLen);
    if (end - start > maxD) start = end - maxD;
  } else if (end - start > maxD) {
    end = start + maxD;
  }
  state.start = Math.round(start * 1000) / 1000;
  state.end = Math.round(end * 1000) / 1000;
}

function updateRangeUI() {
  if (!state.meta) return;
  const d = state.meta.duration;
  el.startRange.value = String(state.start);
  el.endRange.value = String(state.end);
  el.startNum.value = state.start.toFixed(2);
  el.endNum.value = state.end.toFixed(2);
  const len = state.end - state.start;
  const maxD = Number(el.maxDuration.value);
  const v = validateRange(state.start, state.end, d, maxD);
  el.clipLen.textContent = `${len.toFixed(2)} s de máx. ${maxD} s`;
  el.clipLen.classList.toggle('bad', !v.ok);
  el.trimSel.style.left = `${(state.start / d) * 100}%`;
  el.trimSel.style.width = `${(len / d) * 100}%`;
  setMessages(el.rangeMessages, v.errors.map((text) => ({ type: 'error', text })));
}

let seekTimer = null;
function onRangeChange(which, value) {
  if (!state.meta || state.rendering) return;
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  stopClipPlayback();
  state[which] = n;
  clampRange(which);
  updateRangeUI();
  updatePlan();
  // Muestra el frame del punto editado en la vista previa.
  clearTimeout(seekTimer);
  seekTimer = setTimeout(() => {
    const t = which === 'end' ? Math.max(0, state.end - 0.05) : state.start;
    el.sourceVideo.currentTime = t;
  }, 60);
}

function drawWaveform() {
  const c = el.waveform;
  const w = Math.max(100, Math.round(c.clientWidth * (window.devicePixelRatio || 1)));
  const h = Math.round(48 * (window.devicePixelRatio || 1));
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const buf = state.audio && state.audio.buffer;
  const color = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() || '#888';
  ctx.fillStyle = color;
  if (!buf) {
    ctx.globalAlpha = 0.5;
    ctx.fillRect(0, h / 2 - 1, w, 2);
    ctx.globalAlpha = 1;
    return;
  }
  const bars = Math.floor(w / 3);
  const peaks = waveformPeaks(buf, bars);
  let max = 0;
  for (const p of peaks) max = Math.max(max, p);
  const norm = max > 0 ? 1 / max : 1;
  for (let i = 0; i < bars; i++) {
    const bh = Math.max(1, peaks[i] * norm * (h - 6));
    ctx.fillRect(i * 3, (h - bh) / 2, 2, bh);
  }
}

// ---------------------------------------------------------------- reproducir fragmento

function stopClipPlayback() {
  const p = state.clipPlayback;
  if (!p) return;
  state.clipPlayback = null;
  clearInterval(p.timer);
  el.sourceVideo.pause();
  el.sourceVideo.muted = false;
  if (p.audio) { p.audio.pause(); p.audio.removeAttribute('src'); p.audio.load(); }
  el.playClip.textContent = '▶ Escuchar fragmento';
}

async function playClip() {
  if (state.clipPlayback) { stopClipPlayback(); return; }
  if (!state.meta) return;
  const s = readSettings();
  const v = el.sourceVideo;
  let audio = null;
  v.muted = s.audioSource !== 'original';
  if (s.audioSource === 'file' && state.extAudio) {
    audio = new Audio(state.extAudio.url);
    audio.currentTime = Math.max(0, Number(el.audioStart.value) || 0);
  }
  v.volume = Math.min(1, s.volume / 100);
  if (audio) audio.volume = Math.min(1, s.volume / 100);
  v.currentTime = state.start;
  const timer = setInterval(() => {
    if (v.currentTime >= state.end || v.ended) stopClipPlayback();
  }, 30);
  state.clipPlayback = { timer, audio };
  el.playClip.textContent = '■ Detener';
  try {
    await Promise.all([v.play(), audio ? audio.play() : null]);
  } catch (_) {
    stopClipPlayback();
  }
}

// ---------------------------------------------------------------- vista previa y plan

function currentDims(s = readSettings()) {
  const m = state.meta;
  return outputDimensions(m ? m.width : 512, m ? m.height : 512, s.resolution, s.fit);
}

function updatePreview() {
  if (!state.meta) return;
  const s = readSettings();
  const { width, height } = currentDims(s);
  const c = el.previewCanvas;
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  const ctx = c.getContext('2d');
  drawFrame(ctx, el.sourceVideo, width, height, s.fit, s.background);
}

function effectiveAudio(s) {
  if (s.audioSource === 'none') return { withAudio: false, messages: [{ type: 'info', text: 'El sticker se creará sin sonido.' }] };
  if (s.audioSource === 'file') {
    if (!state.extAudio) return { withAudio: true, blocking: true, messages: [{ type: 'error', text: 'Elige un archivo de audio o cambia la fuente del audio.' }] };
    const msgs = [];
    const audioStart = Math.max(0, Number(el.audioStart.value) || 0);
    const remaining = state.extAudio.duration - audioStart;
    const len = state.end - state.start;
    if (remaining <= 0) return { withAudio: true, blocking: true, messages: [{ type: 'error', text: `El audio dura ${formatSeconds(state.extAudio.duration)}; el inicio elegido queda fuera.` }] };
    if (remaining < len - 0.05) msgs.push({ type: 'warn', text: `El audio solo cubre ${formatSeconds(remaining)} de los ${formatSeconds(len)} del sticker; el resto quedará en silencio.` });
    const lv = audioLevels(state.extAudio.buffer, audioStart, audioStart + len);
    if (lv && lv.peak < 0.003) msgs.push({ type: 'warn', text: 'El tramo elegido del audio parece silencio.' });
    else msgs.push({ type: 'ok', text: `Audio externo: «${state.extAudio.file.name}» (${formatSeconds(state.extAudio.duration)}).` });
    return { withAudio: true, messages: msgs };
  }
  // original
  const a = state.audio;
  if (!a) return { withAudio: true, messages: [{ type: 'info', text: 'Analizando el audio del video…' }] };
  if (a.hasAudio === false) {
    return { withAudio: false, messages: [{ type: 'warn', text: 'Este video no tiene pista de audio. Elige «Otro archivo de audio…» para añadir sonido, o continúa y se creará sin sonido.' }] };
  }
  if (a.hasAudio === null) return { withAudio: true, messages: [{ type: 'info', text: 'No se analizó el audio (archivo grande); se verificará en el resultado.' }] };
  const lv = audioLevels(a.buffer, state.start, state.end);
  if (lv && lv.peak < 0.003) return { withAudio: true, messages: [{ type: 'warn', text: 'El fragmento elegido parece no tener sonido (silencio).' }] };
  const vol = Number(el.volume.value) / 100;
  if (lv && lv.peak * vol > 1.05) {
    return { withAudio: true, messages: [{ type: 'info', text: 'Con este volumen el audio se limitará suavemente para evitar distorsión.' }] };
  }
  return { withAudio: true, messages: [{ type: 'ok', text: 'El fragmento tiene audio.' }] };
}

function computePlan() {
  const s = readSettings();
  const { width, height } = currentDims(s);
  const clipSeconds = Math.max(0.01, state.end - state.start);
  const audio = effectiveAudio(s);
  const plan = planEncoding({
    quality: s.quality, sizeLimit: s.sizeLimit, clipSeconds, width, height, fps: s.fps, hasAudio: audio.withAudio
  });
  const mime = chooseMime(s.format, audio.withAudio);
  return { s, width, height, clipSeconds, audio, plan, mime };
}

function updateStickerPlan() {
  const s = readSettings();
  const clipSeconds = Math.max(0.01, state.end - state.start);
  const audio = effectiveAudio(s);
  setMessages(el.audioMessages, audio.messages);
  const fps = Math.min(25, s.fps);
  const rows = [
    ['Salida', `Sticker WebP animado ${s.resolution} × ${s.resolution} · ${fps} fps`],
    ['Audio', audio.withAudio ? 'Ogg/Opus mono 48 kHz (va aparte, como en WhatsApp)' : 'sin audio'],
    ['Duración', formatSeconds(clipSeconds)],
    ['Peso máximo', '1 MB (límite de WhatsApp); la calidad se ajusta sola']
  ];
  el.estimate.replaceChildren(...rows.map(([k, v]) => {
    const r = document.createElement('div'); r.className = 'row';
    const a = document.createElement('span'); a.textContent = k;
    const b = document.createElement('span'); b.textContent = v;
    r.append(a, b);
    return r;
  }));
  const metaCheck = validateStickerMeta({ name: s.packName, publisher: s.packAuthor, emojisText: s.packEmojis });
  setMessages(el.metaMessages, metaCheck.errors.map((text) => ({ type: 'error', text })));
  refreshChips();
  const msgs = state.lastError ? [{ type: 'error', text: state.lastError }] : [];
  if (!metaCheck.ok) msgs.push({ type: 'error', text: 'Revisa los datos del sticker (paquete, autor o emojis).' });
  const webcodecs = typeof AudioEncoder !== 'undefined';
  if (!webcodecs) msgs.push({ type: 'error', text: 'Tu Chrome no tiene WebCodecs (AudioEncoder) para crear el audio del sticker. Actualiza Chrome.' });
  if (!audio.withAudio && !audio.blocking) msgs.push({ type: 'warn', text: 'Sin audio se enviará como sticker animado normal (sin sonido).' });
  if (s.maxDuration > 10) msgs.push({ type: 'info', text: 'Más de 10 s es posible, pero cuanto más largo, menos calidad cabe en 1 MB.' });
  if (!msgs.length) msgs.push({ type: 'ok', text: 'Todo listo para crear el sticker con sonido.' });
  setMessages(el.planMessages, msgs);
  const range = validateRange(state.start, state.end, state.meta.duration, s.maxDuration);
  el.renderBtn.disabled = state.rendering || !range.ok || !webcodecs || !!audio.blocking || !metaCheck.ok;
}

function updatePlan() {
  if (!state.meta) { el.renderBtn.disabled = true; return; }
  if (isStickerMode()) { updateStickerPlan(); return; }
  const { s, width, height, clipSeconds, audio, plan, mime } = computePlan();
  setMessages(el.audioMessages, audio.messages);

  const rows = [
    ['Salida', `${width} × ${height} · ${s.fps} fps · ${mime.format.toUpperCase()}`],
    ['Duración', formatSeconds(clipSeconds)],
    ['Bitrate', `${Math.round(plan.videoBitsPerSecond / 1000)} kbps video${audio.withAudio ? ` + ${Math.round(plan.audioBitsPerSecond / 1000)} kbps audio` : ''}`],
    ['Peso estimado', `~${formatBytes(plan.estimatedBytes)}${s.sizeLimit ? ` / límite ${formatBytes(s.sizeLimit)}` : ''}`]
  ];
  el.estimate.replaceChildren(...rows.map(([k, v]) => {
    const r = document.createElement('div'); r.className = 'row';
    const a = document.createElement('span'); a.textContent = k;
    const b = document.createElement('span'); b.textContent = v;
    r.append(a, b);
    return r;
  }));

  const msgs = [
    ...(state.lastError ? [{ type: 'error', text: state.lastError }] : []),
    ...plan.errors.map((text) => ({ type: 'error', text })),
    ...plan.warnings.map((text) => ({ type: 'warn', text }))
  ];
  if (mime.format !== s.format) msgs.push({ type: 'warn', text: `Tu Chrome no puede crear ${s.format.toUpperCase()}; se usará ${mime.format.toUpperCase()}.` });
  if (mime.mime && mime.format === 'mp4' && audio.withAudio && mime.mime.includes('opus')) {
    msgs.push({ type: 'warn', text: 'En este sistema Chrome no codifica AAC: el MP4 llevará audio Opus, que algunos teléfonos antiguos no reproducen. En Windows y Mac sale con AAC.' });
  }
  if (!mime.mime) msgs.push({ type: 'error', text: 'Este navegador no puede codificar video (MediaRecorder no disponible). Actualiza Chrome.' });
  if (plan.ok && mime.mime && msgs.length === 0 && !state.lastError) msgs.push({ type: 'ok', text: 'Todo listo para crear el sticker.' });
  setMessages(el.planMessages, msgs);

  const range = validateRange(state.start, state.end, state.meta.duration, s.maxDuration);
  el.renderBtn.disabled = state.rendering || !range.ok || !plan.ok || !mime.mime || !!audio.blocking;
}

// ---------------------------------------------------------------- audio externo

async function handleAudioFile(file) {
  if (state.extAudio) { URL.revokeObjectURL(state.extAudio.url); state.extAudio = null; }
  if (!file) { updatePlan(); return; }
  const pre = precheckFile(file, 'audio');
  if (!pre.ok) {
    setMessages(el.audioMessages, pre.errors.map((text) => ({ type: 'error', text })));
    el.audioFile.value = '';
    el.renderBtn.disabled = true;
    return;
  }
  setMessages(el.audioMessages, [{ type: 'info', text: `Leyendo «${file.name}»…` }]);
  const url = URL.createObjectURL(file);
  try {
    const a = new Audio();
    const meta = await loadAudioMetadata(a, url);
    a.removeAttribute('src'); a.load();
    const analysis = await analyzeAudio(file);
    if (analysis.hasAudio === false) throw new Error('no contiene audio decodificable');
    state.extAudio = { file, url, duration: meta.duration, buffer: analysis.buffer };
    toast('Audio cargado.', 'ok');
  } catch (err) {
    URL.revokeObjectURL(url);
    el.audioFile.value = '';
    setMessages(el.audioMessages, [{ type: 'error', text: `No se puede usar este audio: ${err.message}.` }]);
    el.renderBtn.disabled = true;
    return;
  }
  updatePlan();
}

// ---------------------------------------------------------------- render

function setRenderingUI(on) {
  state.rendering = on;
  el.settings.disabled = on;
  for (const x of [el.startRange, el.endRange, el.startNum, el.endNum, el.playClip, el.fileInput]) x.disabled = on;
  el.dropzone.classList.toggle('disabled', on);
  el.cancelBtn.classList.toggle('hidden', !on);
  el.progressWrap.classList.toggle('hidden', !on);
  el.retryBtn.disabled = on;
  if (on) el.renderBtn.disabled = true; else updatePlan();
  updateWaButton();
}

async function getPackId() {
  let id = null;
  try {
    if (HAS_EXT) id = (await chrome.storage.local.get('packId')).packId;
    if (!id) {
      id = crypto.randomUUID();
      if (HAS_EXT) await chrome.storage.local.set({ packId: id });
    }
  } catch (_) { id = id || crypto.randomUUID(); }
  return id;
}

async function getPackInfo() {
  const id = await getPackId();
  const m = validateStickerMeta({ name: el.packName.value, publisher: el.packAuthor.value, emojisText: el.packEmojis.value });
  if (!m.ok) throw new Error(m.errors[0]);
  return { id, name: m.value.name, publisher: m.value.publisher, emojis: m.value.emojis };
}

async function runSticker() {
  if (state.rendering || !state.meta) return;
  stopClipPlayback();
  const s = readSettings();
  const audio = effectiveAudio(s);
  if (audio.blocking) return;
  storeSettings();
  resetResult();
  state.lastError = null;
  setRenderingUI(true);
  setProgress(0, 'Preparando…');
  state.abort = new AbortController();
  const clipSeconds = state.end - state.start;
  let audioSpec = null;
  if (audio.withAudio) {
    audioSpec = s.audioSource === 'file' && state.extAudio
      ? { blob: state.extAudio.file, offset: Math.max(0, Number(el.audioStart.value) || 0), length: clipSeconds }
      : { blob: state.file, offset: state.start, length: clipSeconds };
  }
  const original = document.title;
  try {
    const out = await createSoundSticker({
      videoUrl: state.url, start: state.start, end: state.end,
      fps: Math.min(25, s.fps), side: s.resolution,
      fit: s.fit === 'cover' ? 'cover' : 'contain', transparent: s.transparent, background: s.background,
      audio: audioSpec, volume: s.volume / 100, fadeIn: s.fadeIn, fadeOut: s.fadeOut,
      pack: await getPackInfo(), signal: state.abort.signal,
      onProgress: (p, text) => {
        setProgress(p, text);
        document.title = `${Math.round(p * 100)} % · Stickers con Audio`;
      }
    });
    const verify = await verifySticker(out);
    setProgress(1, 'Listo');
    showStickerResult(out, verify, s, clipSeconds);
  } catch (err) {
    if (err && err.name === 'AbortError') toast('Creación cancelada.');
    else {
      state.lastError = `No se pudo crear el sticker: ${err && err.message ? err.message : err}.`;
      toast('Error al crear el sticker.', 'error');
      systemNotify('Error al crear el sticker', state.lastError);
    }
  } finally {
    document.title = original;
    state.abort = null;
    setRenderingUI(false);
  }
}

/** Comprueba el sticker como lo haría quien lo recibe: decodifica imagen y audio. */
async function verifySticker(out) {
  const v = { webpDecodes: null, frameCount: null, oggDecodes: null, oggSeconds: null, shaMatches: null };
  const webpBytes = new Uint8Array(await out.webp.arrayBuffer());
  const info = inspectAnimatedWebp(webpBytes);
  v.frameCount = info.frameCount;
  v.width = info.width; v.height = info.height; v.durationMs = info.durationMs;
  try {
    if (typeof ImageDecoder !== 'undefined') {
      const dec = new ImageDecoder({ data: webpBytes, type: 'image/webp' });
      await dec.tracks.ready;
      const last = dec.tracks.selectedTrack.frameCount - 1;
      await dec.decode({ frameIndex: 0 });
      await dec.decode({ frameIndex: Math.max(0, last) });
      v.webpDecodes = true;
      v.decodedFrames = dec.tracks.selectedTrack.frameCount;
      dec.close();
    } else {
      const img = new Image();
      img.src = URL.createObjectURL(out.webp);
      await img.decode();
      URL.revokeObjectURL(img.src);
      v.webpDecodes = true;
    }
  } catch (e) { v.webpDecodes = false; v.webpError = e.message; }
  if (out.ogg) {
    try {
      const buf = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await out.ogg.arrayBuffer());
      v.oggDecodes = true; v.oggSeconds = buf.duration;
    } catch (e) { v.oggDecodes = false; v.oggError = e.message; }
    const sha = await sha256Base64(new Uint8Array(await out.ogg.arrayBuffer()));
    v.shaMatches = !!(info.exifMeta && info.exifMeta['sound-sha256'] === sha);
  }
  return v;
}

function showStickerResult(out, v, s, clipSeconds) {
  const url = URL.createObjectURL(out.webp);
  const audioUrl = out.ogg ? URL.createObjectURL(out.ogg) : null;
  state.result = { kind: 'sticker', blob: out.webp, ogg: out.ogg, info: out.info, url, audioUrl, format: 'webp' };
  const i = out.info;
  const items = [];
  const add = (cls, text) => items.push({ cls, text });
  add(v.webpDecodes ? 'pass' : 'fail', v.webpDecodes
    ? `Sticker WebP animado válido: ${v.decodedFrames || v.frameCount} cuadros, ${i.fps} fps.`
    : `El WebP no se pudo decodificar: ${v.webpError || 'error'}.`);
  add(v.width === i.side && v.height === i.side ? 'pass' : 'fail', `Tamaño ${v.width} × ${v.height} px.`);
  add(Math.abs(v.durationMs / 1000 - clipSeconds) <= 0.15 ? 'pass' : 'warn', `Duración de la animación ${formatSeconds(v.durationMs / 1000)} (fragmento ${formatSeconds(clipSeconds)}).`);
  add(i.webpBytes <= STICKER_LIMITS.MAX_WEBP_BYTES ? 'pass' : 'fail', `Peso del sticker ${formatBytes(i.webpBytes)} (máximo 1 MB), calidad ${Math.round(i.quality * 100)} %.`);
  if (out.ogg) {
    add(v.oggDecodes ? 'pass' : 'fail', v.oggDecodes
      ? `Audio Ogg/Opus válido: ${formatSeconds(v.oggSeconds)}, ${formatBytes(i.audio.bytes)}, ${i.audio.kbps} kbps.`
      : `El audio no se pudo decodificar: ${v.oggError || 'error'}.`);
    add(v.shaMatches ? 'pass' : 'fail', v.shaMatches ? 'El sticker está enlazado a su audio (sound-sha256 correcto).' : 'El enlace sticker-audio (sound-sha256) no coincide.');
  } else {
    add('warn', 'Sin audio: se enviará como sticker animado normal.');
  }
  const em = i.exifMeta || {};
  add(em['sticker-pack-name'] ? 'pass' : 'warn',
    `Datos del sticker: paquete «${em['sticker-pack-name'] || '—'}»${em['sticker-pack-publisher'] ? `, autor «${em['sticker-pack-publisher']}»` : ''}, emojis ${(em.emojis || []).join(' ') || '—'}.`);
  for (const n of out.notes || []) add('warn', n);
  el.checklist.replaceChildren(...items.map(({ cls, text }) => {
    const li = document.createElement('li'); li.className = cls; li.textContent = text; return li;
  }));
  el.stickerImg.src = url;
  if (audioUrl) el.stickerAudioEl.src = audioUrl;
  el.stickerPlay.classList.toggle('hidden', !audioUrl);
  el.downloadLink.href = url;
  el.downloadLink.download = safeOutputName(state.file.name, 'webp');
  el.downloadAudio.classList.toggle('hidden', !audioUrl);
  if (audioUrl) {
    el.downloadAudio.href = audioUrl;
    el.downloadAudio.download = safeOutputName(state.file.name, 'ogg');
  }
  el.retryBtn.classList.add('hidden');
  el.resultPanel.classList.remove('hidden');
  el.resultPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  setMessages(el.waMessages, []);
  updateWaButton();
  const failed = items.some((x) => x.cls === 'fail');
  toast(failed ? 'El sticker se creó, pero alguna verificación falló.' : `¡Sticker con sonido listo! ${formatBytes(i.webpBytes)}.`, failed ? 'error' : 'ok');
  el.saveToLib.disabled = false;
  el.saveToLib.textContent = '★ Guardar en Mis stickers';
  el.savedFolderNote.textContent = '';
  if (!failed && el.libAutoSave.checked) saveResultToLibrary(true);
}

function playStickerPreview() {
  const r = state.result;
  if (!r || r.kind !== 'sticker') return;
  // Reinicia la animación y el audio juntos.
  el.stickerImg.src = '';
  el.stickerImg.src = r.url;
  if (r.audioUrl) {
    el.stickerAudioEl.currentTime = 0;
    el.stickerAudioEl.play().catch(() => {});
  }
}

async function runRender(overrideBitrates = null) {
  if (isStickerMode() && !overrideBitrates) { await runSticker(); return; }
  if (state.rendering || !state.meta) return;
  stopClipPlayback();
  const { s, width, height, clipSeconds, audio, plan, mime } = computePlan();
  if (!overrideBitrates && !plan.ok) return;
  storeSettings();
  resetResult();
  state.lastError = null;
  setRenderingUI(true);
  setProgress(0, 'Preparando…');
  state.abort = new AbortController();

  let bitrates = overrideBitrates || { videoBitsPerSecond: plan.videoBitsPerSecond, audioBitsPerSecond: plan.audioBitsPerSecond };
  const autoRetry = s.quality === 'auto' && s.sizeLimit > 0;
  const maxAttempts = autoRetry ? 1 + LIMITS.MAX_AUTO_RETRIES : 1;
  const original = document.title;
  let finalOut = null;
  let attempt = 0;

  try {
    while (attempt < maxAttempts) {
      attempt++;
      const label = attempt > 1 ? `Intento ${attempt}/${maxAttempts} · ` : '';
      const out = await renderSticker({
        videoUrl: state.url,
        audioUrl: state.extAudio ? state.extAudio.url : null,
        audioSource: audio.withAudio ? s.audioSource : 'none',
        start: state.start, end: state.end,
        audioStart: Math.max(0, Number(el.audioStart.value) || 0),
        outW: width, outH: height, fps: s.fps,
        fit: s.fit, background: s.background,
        mimeType: mime.mime,
        videoBitsPerSecond: bitrates.videoBitsPerSecond,
        audioBitsPerSecond: bitrates.audioBitsPerSecond,
        volume: s.volume / 100, fadeIn: s.fadeIn, fadeOut: s.fadeOut,
        signal: state.abort.signal,
        onProgress: (p) => {
          setProgress(p * 0.95, `${label}Renderizando… ${Math.round(p * 100)} %`);
          document.title = `${Math.round(p * 100)} % · Stickers con Audio`;
        },
        onPauseChange: (paused) => {
          if (paused) {
            document.title = '⏸ En pausa · Stickers con Audio';
            el.progressText.textContent = 'En pausa: vuelve a esta pestaña para continuar';
            systemNotify('Render en pausa', 'Vuelve a la pestaña de Stickers con Audio para continuar.');
          } else {
            toast('Render reanudado.');
          }
        }
      });

      setProgress(0.96, 'Verificando el resultado…');
      let blob = out.blob;
      if (out.mimeType.includes('webm')) blob = await fixWebmDuration(blob, out.durationMs);
      if (!blob.size) throw new Error('el codificador no produjo datos');
      finalOut = { blob, mimeType: out.mimeType, bitrates, attempt };

      if (autoRetry && blob.size > s.sizeLimit && attempt < maxAttempts) {
        toast(`Pesó ${formatBytes(blob.size)} (límite ${formatBytes(s.sizeLimit)}). Reintentando más ligero…`);
        bitrates = retryBitrate(bitrates.videoBitsPerSecond, bitrates.audioBitsPerSecond, blob.size, s.sizeLimit);
        continue;
      }
      break;
    }

    const inspection = await inspectOutput(finalOut.blob).catch((err) => ({ error: err.message }));
    setProgress(1, 'Listo');
    showResult({ ...finalOut, inspection, s, width, height, clipSeconds, withAudio: audio.withAudio, format: mime.format });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      toast('Render cancelado.');
    } else {
      const msg = `No se pudo crear el sticker: ${err && err.message ? err.message : err}.`;
      state.lastError = msg; // se muestra en updatePlan (que se ejecuta al reactivar la UI)
      toast('Error al crear el sticker.', 'error');
      systemNotify('Error al crear el sticker', msg);
    }
  } finally {
    document.title = original;
    state.abort = null;
    setRenderingUI(false);
  }
}

function showResult(r) {
  const { blob, inspection, s, width, height, clipSeconds, withAudio, format } = r;
  const url = URL.createObjectURL(blob);
  const ext = format === 'mp4' ? 'mp4' : 'webm';
  state.result = { ...r, url };

  const items = [];
  const add = (cls, text) => items.push({ cls, text });
  if (inspection.error) {
    add('fail', `El archivo generado no se pudo reproducir para verificarlo: ${inspection.error}.`);
  } else {
    add('pass', `Se reproduce correctamente (${ext.toUpperCase()}: ${r.mimeType}).`);
    add(inspection.width === width && inspection.height === height ? 'pass' : 'fail',
      `Dimensiones ${inspection.width} × ${inspection.height} (esperado ${width} × ${height}).`);
    const dOk = Math.abs(inspection.duration - clipSeconds) <= 0.4;
    const dMax = inspection.duration <= s.maxDuration + 0.25;
    add(dOk && dMax ? 'pass' : (dMax ? 'warn' : 'fail'),
      `Duración ${formatSeconds(inspection.duration)} (fragmento ${formatSeconds(clipSeconds)}, máximo ${s.maxDuration} s).`);
    if (withAudio) {
      if (inspection.hasAudio === true) add('pass', 'Contiene audio.');
      else if (inspection.hasAudio === null) add('warn', 'No se pudo comprobar el audio (archivo grande).');
      else add('fail', 'No se detectó audio en el resultado.');
    } else {
      add('pass', 'Sin audio (según tu elección o porque el video no tenía).');
    }
  }
  const overLimit = s.sizeLimit > 0 && blob.size > s.sizeLimit;
  add(overLimit ? 'fail' : 'pass',
    s.sizeLimit ? `Peso ${formatBytes(blob.size)} (límite ${formatBytes(s.sizeLimit)}).` : `Peso ${formatBytes(blob.size)}.`);
  if (r.attempt > 1) add('warn', `Se necesitaron ${r.attempt} intentos para ajustar el peso.`);

  el.checklist.replaceChildren(...items.map(({ cls, text }) => {
    const li = document.createElement('li'); li.className = cls; li.textContent = text; return li;
  }));
  el.resultVideo.src = url;
  el.downloadLink.href = url;
  el.downloadLink.download = safeOutputName(state.file.name, ext);
  el.retryBtn.classList.toggle('hidden', !overLimit);
  el.resultPanel.classList.remove('hidden');
  el.resultPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  setMessages(el.waMessages, []);
  updateWaButton();

  const failed = items.some((i) => i.cls === 'fail');
  if (overLimit) {
    toast(`El sticker pesa ${formatBytes(blob.size)} y supera el límite. Pulsa «Reintentar más ligero» o baja la calidad.`, 'error');
  } else if (failed) {
    toast('El sticker se creó, pero alguna verificación falló. Revisa la lista.', 'error');
  } else {
    toast(`¡Sticker listo! ${formatBytes(blob.size)}.`, 'ok');
  }
}

// ---------------------------------------------------------------- WhatsApp Web

async function findWhatsAppTab() {
  if (!HAS_EXT || !chrome.tabs) return null;
  const tabs = await chrome.tabs.query({ url: WA_URL_PATTERN });
  if (!tabs.length) return null;
  let winId = null;
  try { winId = (await chrome.windows.getCurrent()).id; } catch (_) { /* nada */ }
  return tabs.find((t) => t.windowId === winId && t.active)
    || tabs.find((t) => t.windowId === winId)
    || tabs.find((t) => t.active)
    || tabs[0];
}

/** Script de contenido (mundo aislado): estado por DOM y adjuntar video. */
async function waRequest(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch (err) {
    // La pestaña se abrió antes de instalar la extensión: se inyecta el script y se reintenta.
    if (!/Receiving end does not exist|Could not establish connection/i.test(String(err && err.message))) throw err;
    await chrome.scripting.executeScript({ target: { tabId }, files: ['wa-content.js'] });
    return chrome.tabs.sendMessage(tabId, msg);
  }
}

/** Ejecuta una función de la API interna (mundo MAIN), inyectándola si hace falta. */
async function waMain(tabId, method, arg) {
  const run = async () => {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: async (m, a) => {
        const api = window.__stickersConAudioAPI2;
        if (!api) return { __missing: true };
        try { return await api[m](a); } catch (e) { return { ok: false, code: 'exception', message: String((e && e.message) || e) }; }
      },
      args: [method, arg === undefined ? null : arg]
    });
    return res ? res.result : null;
  };
  let out = await run();
  if (out && out.__missing) {
    await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', files: ['wa-main.js'] });
    out = await run();
  }
  return out;
}

function setWaStatus(kind, text) {
  el.waDot.className = `wa-dot ${kind}`;
  el.waStatus.textContent = text;
  updateLibWa();
}

/** Estado de WhatsApp para las pestañas que siempre envían stickers (Imagen, Del chat y Mis stickers). */
function updateLibWa() {
  const st = state.wa.status;
  let kind = 'warn';
  let text = el.waStatus.textContent;
  if (st && st.chatOpen && st.mainReady) { kind = 'ok'; text = `Chat abierto: ${st.chatName || '(sin nombre)'}`; }
  else if (st && st.chatOpen && !st.mainReady) text = `Chat abierto: ${st.chatName || '(sin nombre)'} — WhatsApp Web aún no está listo para stickers (espera o recarga con F5).`;
  el.libWaDot.className = `wa-dot ${kind}`;
  el.libWaStatus.textContent = text;
  el.imgWaDot.className = `wa-dot ${kind}`;
  el.imgWaStatus.textContent = text;
  if (chatView) chatView.onWaStatus(kind, text);
  const chatOk = !!(st && st.chatOpen && st.mainReady && !state.wa.sending);
  el.libSend.disabled = !(chatOk && el.libConsent.checked && state.lib.selectedId);
  el.imgSend.disabled = !(chatOk && el.imgConsent.checked && imageView && imageView.hasResult());
  const target = st && st.chatOpen && st.chatName ? `«${st.chatName}»` : 'el chat de WhatsApp';
  el.libSend.textContent = state.wa.sending ? 'Enviando…' : `Enviar a ${target}`;
  el.imgSend.textContent = el.libSend.textContent;
}

function updateWaButton() {
  const st = state.wa.status;
  const r = state.result;
  const sticker = !!(r && r.kind === 'sticker');
  const consentOk = !sticker || el.waConsent.checked;
  const chatOk = !!(st && st.chatOpen && (!sticker || st.mainReady));
  el.waSend.disabled = !(r && chatOk && consentOk && !state.wa.sending && !state.rendering);
  const target = st && st.chatOpen && st.chatName ? `«${st.chatName}»` : 'el chat de WhatsApp';
  el.waSend.textContent = state.wa.sending ? 'Enviando…'
    : sticker ? `Enviar sticker con sonido a ${target}` : `Enviar a ${target}`;
  updateLibWa();
}

async function refreshWaStatus() {
  if (!HAS_EXT) {
    setWaStatus('warn', 'El envío a WhatsApp solo funciona dentro de la extensión.');
    state.wa.status = null; updateWaButton(); return;
  }
  try {
    const tab = await findWhatsAppTab();
    if (!tab) {
      state.wa.tabId = null; state.wa.status = null;
      setWaStatus('warn', 'Abre web.whatsapp.com en una pestaña.');
    } else if (tab.status === 'loading' && !tab.active) {
      state.wa.tabId = tab.id;
      setWaStatus('', 'WhatsApp Web está cargando…');
    } else {
      state.wa.tabId = tab.id;
      let st = null;
      // 1) API interna (da el chat exacto y confirma que se pueden enviar stickers).
      try {
        const m = await waMain(tab.id, 'status');
        if (m && m.ready) {
          st = { loggedIn: true, mainReady: true, chatOpen: !!m.chat, chatName: m.chat ? m.chat.name : '', chatId: m.chat ? m.chat.id : '' };
        }
      } catch (_) { /* se usa el DOM */ }
      // 2) DOM (envío como video o si la API interna no está disponible).
      if (!st) {
        const d = await waRequest(tab.id, { type: 'SA_STATUS' });
        st = d ? { loggedIn: d.loggedIn, mainReady: false, chatOpen: d.chatOpen, chatName: d.chatName, chatId: '' } : null;
      }
      state.wa.status = st;
      const sticker = isStickerMode();
      if (!st || !st.loggedIn) setWaStatus('warn', 'Inicia sesión en WhatsApp Web (escanea el código QR).');
      else if (!st.chatOpen) setWaStatus('warn', 'Abre en WhatsApp Web el chat al que quieres enviarlo.');
      else if (sticker && !st.mainReady) setWaStatus('warn', `Chat abierto: ${st.chatName || '(sin nombre)'} — WhatsApp Web aún no está listo para stickers (espera o recarga con F5).`);
      else setWaStatus('ok', `Chat abierto: ${st.chatName || '(sin nombre)'}`);
    }
  } catch (err) {
    state.wa.status = null;
    setWaStatus('warn', 'No pude conectar con WhatsApp Web. Recarga su pestaña (F5).');
  }
  updateWaButton();
}

function startWaWatch() {
  if (!HAS_EXT || state.wa.timer) return;
  refreshWaStatus();
  state.wa.timer = setInterval(() => { if (!document.hidden && !state.wa.sending) refreshWaStatus(); }, 2500);
  if (chrome.tabs && chrome.tabs.onActivated) {
    chrome.tabs.onActivated.addListener(() => refreshWaStatus());
    chrome.tabs.onUpdated.addListener((_id, info) => { if (info.status === 'complete') refreshWaStatus(); });
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      // El tipo puede llevar comas (codecs=avc1,opus): se corta tras «base64,».
      const url = String(r.result);
      const i = url.indexOf('base64,');
      resolve(i >= 0 ? url.slice(i + 7) : '');
    };
    r.onerror = () => reject(new Error('no se pudo leer el archivo generado'));
    r.readAsDataURL(blob);
  });
}

/**
 * Envía un sticker (WebP + Ogg opcional) al chat abierto y devuelve los mensajes para mostrar.
 * @param {{webp:Blob, ogg:Blob|null, side:number, height?:number, animated?:boolean, seconds:number}} stk
 */
async function sendStickerPayload(stk, consentChecked, showProgress) {
  if (!consentChecked) throw new Error('Marca la casilla de aviso para poder enviar.');
  await refreshWaStatus();
  const st = state.wa.status;
  if (!state.wa.tabId || !st || !st.chatOpen || !st.mainReady) throw new Error(el.waStatus.textContent);
  showProgress(stk.ogg ? 'Subiendo el audio y enviando el sticker…' : 'Enviando el sticker…');
  const res = await waMain(state.wa.tabId, 'sendSoundSticker', {
    webpB64: await blobToBase64(stk.webp),
    oggB64: stk.ogg ? await blobToBase64(stk.ogg) : null,
    audioMime: stk.ogg ? stk.ogg.type : null,
    seconds: stk.seconds || 0,
    side: stk.side,
    height: stk.height || stk.side,
    animated: stk.animated !== false,
    emojis: stk.emojis || null,
    expectedChatId: st.chatId || ''
  });
  if (!res || !res.ok) throw new Error((res && res.message) || 'WhatsApp Web no respondió.');
  const name = (res.chat && res.chat.name) || st.chatName || 'el chat';
  const msgs = [{ type: 'ok', text: `Sticker${stk.ogg ? ' con sonido' : ''} enviado a «${name}».` }];
  if (stk.ogg && res.msgHasAudio === false) {
    msgs.push({ type: 'warn', text: 'WhatsApp Web envió el sticker pero parece haber quitado el audio (la función puede no estar activa en tu cuenta). Revisa el mensaje en el chat.' });
  }
  if (res.ack == null) msgs.push({ type: 'info', text: 'WhatsApp todavía no confirmó la entrega; revisa el chat en unos segundos.' });
  return msgs;
}

async function sendStickerToWhatsApp() {
  const r = state.result;
  const msgs = await sendStickerPayload(
    { webp: r.blob, ogg: r.ogg, side: r.info.side, seconds: r.info.audio ? r.info.audio.seconds : 0, emojis: r.info.exifMeta ? r.info.exifMeta.emojis : null },
    el.waConsent.checked,
    (text) => setMessages(el.waMessages, [{ type: 'info', text }])
  );
  setMessages(el.waMessages, msgs);
  toast(msgs[0].text, 'ok');
}

async function sendVideoToWhatsApp() {
  const r = state.result;
  const msgs = [];
  if (r.blob.size > WA_MAX_VIDEO_BYTES) {
    throw new Error(`El archivo pesa ${formatBytes(r.blob.size)}; WhatsApp limita los videos a 16 MB. Baja el límite de peso.`);
  }
  if (r.format === 'webm') msgs.push({ type: 'warn', text: 'WhatsApp suele enviar los WebM como documento. Para que se vea como video usa el formato MP4.' });
  setMessages(el.waMessages, [...msgs, { type: 'info', text: 'Adjuntando el video en WhatsApp Web…' }]);
  await refreshWaStatus();
  const st = state.wa.status;
  if (!state.wa.tabId || !st || !st.chatOpen) throw new Error(el.waStatus.textContent);
  const tab = await chrome.tabs.update(state.wa.tabId, { active: true });
  if (tab && typeof tab.windowId === 'number') await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  const res = await waRequest(state.wa.tabId, {
    type: 'SA_SEND',
    name: el.downloadLink.download,
    mime: r.format === 'mp4' ? 'video/mp4' : 'video/webm',
    b64: await blobToBase64(r.blob),
    autoSend: el.waAutoSend.checked,
    expectedChat: st.chatName || ''
  });
  if (!res || !res.ok) throw new Error((res && res.message) || 'WhatsApp Web no respondió.');
  setMessages(el.waMessages, [...msgs, { type: res.sent ? 'ok' : 'info', text: res.message }]);
  toast(res.sent ? res.message : 'Adjunto listo en WhatsApp: pulsa Enviar allí.', 'ok');
}

async function sendToWhatsApp() {
  const r = state.result;
  if (!r || state.wa.sending) return;
  state.wa.sending = true;
  updateWaButton();
  try {
    if (r.kind === 'sticker') await sendStickerToWhatsApp();
    else await sendVideoToWhatsApp();
  } catch (err) {
    setMessages(el.waMessages, [{ type: 'error', text: `No se pudo enviar: ${err.message || err}` }]);
    toast('No se pudo enviar a WhatsApp.', 'error');
  } finally {
    state.wa.sending = false;
    updateWaButton();
  }
}

/** Envía un sticker sin pasar por el resultado de «Con sonido». Devuelve true si se envió. */
async function sendDirect(stk, messagesEl, consentEl) {
  if (state.wa.sending) return false;
  state.wa.sending = true;
  updateWaButton();
  try {
    const msgs = await sendStickerPayload(stk, consentEl.checked, (text) => setMessages(messagesEl, [{ type: 'info', text }]));
    setMessages(messagesEl, msgs);
    toast(msgs[0].text, 'ok');
    return true;
  } catch (err) {
    setMessages(messagesEl, [{ type: 'error', text: `No se pudo enviar: ${err.message || err}` }]);
    toast('No se pudo enviar a WhatsApp.', 'error');
    return false;
  } finally {
    state.wa.sending = false;
    updateWaButton();
  }
}

/** Llama a la API de WhatsApp Web en la pestaña abierta. */
async function waCall(method, arg) {
  const tab = await findWhatsAppTab();
  if (!tab) throw new Error('Abre web.whatsapp.com en una pestaña.');
  return waMain(tab.id, method, arg);
}

async function runDiagnostics() {
  el.waDiagOut.textContent = 'Revisando…';
  try {
    const tab = await findWhatsAppTab();
    if (!tab) { el.waDiagOut.textContent = 'No hay ninguna pestaña de web.whatsapp.com abierta.'; return; }
    const d = await waMain(tab.id, 'diagnose');
    const extra = {
      extension: chrome.runtime.getManifest().version,
      chrome: (navigator.userAgentData && navigator.userAgentData.brands || []).map((b) => `${b.brand} ${b.version}`).join(', '),
      webCodecsOpus: typeof AudioEncoder !== 'undefined'
    };
    // Sin nombres ni números: se ocultan los datos del chat.
    const safe = { ...d, chat: d && d.chat ? { abierto: true, esGrupo: d.chat.isGroup } : null, ...extra };
    el.waDiagOut.textContent = JSON.stringify(safe, null, 2);
    const ok = d && d.ready && d.missingRequired && d.missingRequired.length === 0;
    toast(ok ? 'WhatsApp Web es compatible.' : 'Hay problemas de compatibilidad: revisa el diagnóstico.', ok ? 'ok' : 'error');
    try { await navigator.clipboard.writeText(el.waDiagOut.textContent); } catch (_) { /* nada */ }
  } catch (err) {
    el.waDiagOut.textContent = `Error: ${err.message || err}`;
  }
}

// ---------------------------------------------------------------- Mis stickers

function showTab(which) {
  const tabs = {
    create: [el.tabCreate, el.createView],
    image: [el.tabImage, el.imageView],
    chat: [el.tabChat, el.chatView],
    library: [el.tabLibrary, el.libraryView]
  };
  for (const [key, [tab, view]] of Object.entries(tabs)) {
    const on = key === which;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', String(on));
    view.classList.toggle('hidden', !on);
  }
  if (which === 'library') renderLibrary();
  if (which === 'chat') chatView.onShow();
}

/** Un archivo pegado o soltado va a su pestaña: las imágenes a «Imagen», lo demás a «Con sonido». */
function openFile(file) {
  if (isImageFile(file)) { showTab('image'); imageView.handleFile(file); return; }
  showTab('create');
  handleFile(file);
}

function fmtDate(ts) {
  try { return new Date(ts).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }); } catch (_) { return ''; }
}

async function getBackupInfo() {
  try { if (HAS_EXT) return await chrome.storage.local.get(['lastBackupAt', 'lastBackupIds']); } catch (_) { /* nada */ }
  return {};
}

async function renderLibrary() {
  let items;
  try {
    items = await listStickers();
  } catch (err) {
    setMessages(el.libMessages, [{ type: 'error', text: `No se pudo abrir la biblioteca: ${err.message || err}` }]);
    return;
  }
  state.lib.items = items;
  el.libCount.textContent = String(items.length);
  try { state.lib.folders = await listFolders(); } catch (_) { state.lib.folders = []; }
  const folderIds = new Set(state.lib.folders.map((f) => f.id));
  if (state.lib.folder !== 'all' && state.lib.folder !== 'none' && !folderIds.has(state.lib.folder)) state.lib.folder = 'all';
  renderFolderBar(items);
  fillFolderSelects();

  // Uso y recordatorio de copia de seguridad
  const total = items.reduce((n, it) => n + it.webpBytes + it.oggBytes, 0);
  const b = await getBackupInfo();
  const backedUp = new Set(b.lastBackupIds || []);
  const pending = items.filter((it) => !backedUp.has(it.id)).length;
  el.libUsage.textContent = `${items.length} sticker${items.length === 1 ? '' : 's'} · ${formatBytes(total)}`
    + ` · última copia: ${b.lastBackupAt ? fmtDate(b.lastBackupAt) : 'nunca'}`;
  const msgs = [];
  if (items.length && pending && !sync.ok) {
    msgs.push({ type: pending >= 5 || !b.lastBackupAt ? 'warn' : 'info', text: `${pending} sticker${pending === 1 ? '' : 's'} sin copia de seguridad. Descarga la copia (.zip) y guárdala fuera del navegador.` });
  }
  if (!state.lib.keepMessages) setMessages(el.libMessages, msgs);
  state.lib.keepMessages = false;

  // Cuadrícula
  const q = el.libSearch.value.trim().toLowerCase();
  const inFolder = (it) => state.lib.folder === 'all' ? true
    : state.lib.folder === 'none' ? !it.folderId || !folderIds.has(it.folderId)
      : it.folderId === state.lib.folder;
  const shown = items.filter((it) => inFolder(it) && (!q || it.name.toLowerCase().includes(q)));
  const keep = new Set(items.map((it) => it.id));
  for (const [id, url] of state.lib.thumbUrls) {
    if (!keep.has(id)) { URL.revokeObjectURL(url); state.lib.thumbUrls.delete(id); }
  }
  el.libGrid.replaceChildren(...shown.map((it) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lib-item${it.id === state.lib.selectedId ? ' selected' : ''}`;
    btn.setAttribute('role', 'listitem');
    btn.dataset.id = it.id;
    btn.title = `${it.name} · ${it.animated === false ? 'imagen fija' : formatSeconds(it.durationMs / 1000)}${it.ogg ? ' · con sonido' : ''}`;
    const img = document.createElement('img');
    let url = state.lib.thumbUrls.get(it.id);
    if (!url) { url = URL.createObjectURL(it.thumb || it.webp); state.lib.thumbUrls.set(it.id, url); }
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    const cap = document.createElement('span');
    cap.className = 'lib-cap';
    cap.textContent = it.name;
    btn.append(img, cap);
    if (it.ogg) {
      const snd = document.createElement('span');
      snd.className = 'lib-snd';
      snd.textContent = '🔊';
      snd.setAttribute('aria-label', 'con sonido');
      btn.append(snd);
    }
    btn.addEventListener('click', () => selectSticker(it.id));
    btn.draggable = true;
    btn.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/x-sticker-id', it.id);
      e.dataTransfer.effectAllowed = 'move';
      btn.classList.add('dragging');
    });
    btn.addEventListener('dragend', () => btn.classList.remove('dragging'));
    return btn;
  }));
  el.libEmpty.classList.toggle('hidden', shown.length > 0);
  el.libEmpty.textContent = items.length === 0
    ? 'Todavía no tienes stickers guardados. Crea uno, guárdalos desde un chat o importa una copia de seguridad.'
    : q ? 'Ningún sticker coincide con la búsqueda en esta carpeta.'
      : 'Esta carpeta está vacía. Arrastra stickers aquí o cámbialos de carpeta desde su detalle.';
  if (state.lib.selectedId && !keep.has(state.lib.selectedId)) closeDetail();
}

function clearDetailUrls() {
  for (const u of state.lib.detailUrls) URL.revokeObjectURL(u);
  state.lib.detailUrls = [];
}

function closeDetail() {
  state.lib.selectedId = null;
  clearDetailUrls();
  el.libAudio.pause();
  el.libDetail.classList.add('hidden');
  el.libDetailImg.removeAttribute('src');
  for (const n of el.libGrid.querySelectorAll('.lib-item.selected')) n.classList.remove('selected');
  updateLibWa();
}

async function selectSticker(id) {
  const it = await getSticker(id);
  if (!it) { renderLibrary(); return; }
  clearDetailUrls();
  state.lib.selectedId = id;
  state.lib.deleteArmed = null;
  el.libDelete.classList.remove('confirm');
  el.libDelete.textContent = 'Eliminar';
  const webpUrl = URL.createObjectURL(it.webp);
  state.lib.detailUrls.push(webpUrl);
  el.libDetailImg.src = webpUrl;
  el.libName.value = it.name;
  el.libMoveFolder.value = it.folderId && state.lib.folders.some((f) => f.id === it.folderId) ? it.folderId : '';
  el.libDlWebp.href = webpUrl;
  el.libDlWebp.download = safeOutputName(it.name, 'webp', new Date(it.createdAt));
  if (it.ogg) {
    const oggUrl = URL.createObjectURL(it.ogg);
    state.lib.detailUrls.push(oggUrl);
    el.libAudio.src = oggUrl;
    el.libDlOgg.href = oggUrl;
    el.libDlOgg.textContent = `Descargar .${audioExtension(it.ogg)}`;
    el.libDlOgg.download = safeOutputName(it.name, audioExtension(it.ogg), new Date(it.createdAt));
  } else {
    el.libAudio.removeAttribute('src');
  }
  el.libDlOgg.classList.toggle('hidden', !it.ogg);
  el.libPlay.classList.toggle('hidden', !it.ogg);
  const rows = [
    ['Creado', fmtDate(it.createdAt)],
    ['Tipo', it.animated === false ? 'imagen fija' : `animado, ${formatSeconds(it.durationMs / 1000)}`],
    ['Tamaño', `${it.side} × ${it.height || it.side} px${it.animated === false ? '' : ` · ${it.frameCount} cuadros`}`],
    ['Peso', `${formatBytes(it.webpBytes)}${it.ogg ? ` + audio ${formatBytes(it.oggBytes)}` : ''}`],
    ['Sonido', it.ogg ? `sí (${formatSeconds(it.audioSeconds)})` : 'no']
  ];
  let meta = {};
  try { meta = await readStickerMeta(it); } catch (_) { meta = {}; }
  rows.push(['Paquete', meta['sticker-pack-name'] || '—']);
  rows.push(['Autor', meta['sticker-pack-publisher'] || '—']);
  rows.push(['Emojis', (meta.emojis || []).join(' ') || '—']);
  el.libPackName.value = meta['sticker-pack-name'] || '';
  el.libPackAuthor.value = meta['sticker-pack-publisher'] || '';
  el.libPackEmojis.value = (meta.emojis || []).join('');
  setMessages(el.libMetaMessages, []);
  refreshChips();
  if (it.sourceName) rows.push(['Origen', it.sourceName]);
  el.libDetailMeta.replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
  setMessages(el.libWaMessages, it.webpBytes > STICKER_LIMITS.MAX_WEBP_BYTES
    ? [{ type: 'warn', text: 'Este sticker pesa más de 1 MB: WhatsApp podría rechazarlo.' }] : []);
  el.libDetail.classList.remove('hidden');
  for (const n of el.libGrid.querySelectorAll('.lib-item')) n.classList.toggle('selected', n.dataset.id === id);
  el.libDetail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  updateLibWa();
}

/** Guarda el resultado actual en la biblioteca. */
async function saveResultToLibrary(auto) {
  const r = state.result;
  if (!r || r.kind !== 'sticker' || r.savedId || state.lib.saving) return;
  state.lib.saving = true;
  el.saveToLib.disabled = true;
  try {
    const base = (state.file ? state.file.name : 'Sticker').replace(/\.[^.]+$/, '');
    const folderId = await currentAutoFolder();
    const { item, duplicate } = await saveSticker({ webp: r.blob, ogg: r.ogg, name: base, sourceName: state.file ? state.file.name : '', folderId });
    r.savedId = item.id;
    el.saveToLib.textContent = '✓ Guardado en Mis stickers';
    const f = state.lib.folders.find((x) => x.id === item.folderId);
    el.savedFolderNote.textContent = f ? `en ${folderLabel(f)}` : 'en «Sin carpeta»';
    if (!auto || duplicate) toast(duplicate ? 'Ese sticker ya estaba en Mis stickers.' : 'Guardado en Mis stickers.', 'ok');
    requestPersistence();
    await renderLibrary();
  } catch (err) {
    el.saveToLib.disabled = false;
    toast(`No se pudo guardar en Mis stickers: ${err.message || err}`, 'error');
  } finally {
    state.lib.saving = false;
  }
}

async function libRename() {
  const id = state.lib.selectedId;
  if (!id) return;
  try {
    const it = await renameSticker(id, el.libName.value);
    el.libName.value = it.name;
  el.libMoveFolder.value = it.folderId && state.lib.folders.some((f) => f.id === it.folderId) ? it.folderId : '';
    el.libDlWebp.download = safeOutputName(it.name, 'webp', new Date(it.createdAt));
    el.libDlOgg.download = safeOutputName(it.name, audioExtension(it.ogg), new Date(it.createdAt));
    await renderLibrary();
  } catch (err) { toast(`No se pudo renombrar: ${err.message || err}`, 'error'); }
}

async function libDelete() {
  const id = state.lib.selectedId;
  if (!id) return;
  if (state.lib.deleteArmed !== id) {
    state.lib.deleteArmed = id;
    el.libDelete.classList.add('confirm');
    el.libDelete.textContent = '¿Seguro? Pulsa otra vez para eliminar';
    setTimeout(() => {
      if (state.lib.deleteArmed === id) {
        state.lib.deleteArmed = null;
        el.libDelete.classList.remove('confirm');
        el.libDelete.textContent = 'Eliminar';
      }
    }, 5000);
    return;
  }
  try {
    await deleteSticker(id);
    closeDetail();
    imageView.onDeleted(id);
    if (state.result && state.result.savedId === id) {
      state.result.savedId = null;
      el.saveToLib.disabled = false;
      el.saveToLib.textContent = '★ Guardar en Mis stickers';
    }
    toast('Sticker eliminado de Mis stickers.');
    await renderLibrary();
  } catch (err) { toast(`No se pudo eliminar: ${err.message || err}`, 'error'); }
}

async function libSendSelected() {
  const it = state.lib.selectedId ? await getSticker(state.lib.selectedId) : null;
  if (!it) return;
  await sendDirect({
    webp: it.webp, ogg: it.ogg, side: it.side, height: it.height, animated: it.animated,
    seconds: it.audioSeconds, emojis: (await readStickerMeta(it)).emojis || null
  }, el.libWaMessages, el.libConsent);
}

function libPlay() {
  const id = state.lib.selectedId;
  if (!id || !el.libAudio.src) return;
  const src = el.libDetailImg.src;
  el.libDetailImg.src = '';
  el.libDetailImg.src = src;
  el.libAudio.currentTime = 0;
  el.libAudio.play().catch(() => {});
}

async function libBackup() {
  el.libBackup.disabled = true;
  try {
    const items = await listStickers();
    if (!items.length) { toast('No hay stickers para copiar.'); return; }
    setMessages(el.libMessages, [{ type: 'info', text: 'Preparando la copia de seguridad…' }]);
    const version = HAS_EXT ? chrome.runtime.getManifest().version : '';
    const { blob, count } = await exportBackup(version);
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const name = `stickers-con-audio_copia_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.zip`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    try { if (HAS_EXT) await chrome.storage.local.set({ lastBackupAt: Date.now(), lastBackupIds: items.map((it) => it.id) }); } catch (_) { /* nada */ }
    state.lib.keepMessages = true;
    setMessages(el.libMessages, [{ type: 'ok', text: `Copia descargada: ${name} (${count} stickers, ${formatBytes(blob.size)}). Guárdala en tu PC, un USB o la nube.` }]);
    await renderLibrary();
  } catch (err) {
    setMessages(el.libMessages, [{ type: 'error', text: `No se pudo crear la copia: ${err.message || err}` }]);
  } finally {
    el.libBackup.disabled = false;
  }
}

async function libImport(files) {
  if (!files || !files.length) return;
  setMessages(el.libMessages, [{ type: 'info', text: 'Importando…' }]);
  try {
    const target = state.lib.folder !== 'all' && state.lib.folder !== 'none' ? state.lib.folder : null;
    const res = await importFiles([...files], (p) => setMessages(el.libMessages, [{ type: 'info', text: `Importando… ${Math.round(p * 100)} %` }]), { folderId: target });
    const msgs = [];
    if (res.added) msgs.push({ type: 'ok', text: `${res.added} sticker${res.added === 1 ? '' : 's'} importado${res.added === 1 ? '' : 's'}.` });
    if (res.foldersCreated) msgs.push({ type: 'ok', text: `${res.foldersCreated} carpeta${res.foldersCreated === 1 ? '' : 's'} recuperada${res.foldersCreated === 1 ? '' : 's'}.` });
    if (res.duplicates) msgs.push({ type: 'info', text: `${res.duplicates} ya estaba${res.duplicates === 1 ? '' : 'n'} en Mis stickers (no se duplicaron).` });
    for (const f of res.failed.slice(0, 8)) msgs.push({ type: 'error', text: `«${f.name}»: ${f.reason}.` });
    if (res.failed.length > 8) msgs.push({ type: 'error', text: `…y ${res.failed.length - 8} errores más.` });
    if (!msgs.length) msgs.push({ type: 'warn', text: 'No se importó nada.' });
    if (res.added) requestPersistence();
    state.lib.keepMessages = true;
    setMessages(el.libMessages, msgs);
    toast(res.added ? `Importados ${res.added} stickers.` : 'Importación terminada.', res.added ? 'ok' : '');
    await renderLibrary();
  } catch (err) {
    setMessages(el.libMessages, [{ type: 'error', text: `No se pudo importar: ${err.message || err}` }]);
  }
}

function syncConsent(from) {
  for (const c of [el.waConsent, el.libConsent, el.imgConsent]) c.checked = from.checked;
  try { if (HAS_EXT) chrome.storage.local.set({ waConsent: from.checked }); } catch (_) { /* nada */ }
  updateWaButton();
}

// ---------------------------------------------------------------- carpetas

// ---------------------------------------------------------------- carpetas conectadas

const appVersion = () => (HAS_EXT ? chrome.runtime.getManifest().version : '');

function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'hace un momento';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  return fmtDate(ts);
}

function scheduleSync(delay = 700, reason = 'change') {
  clearTimeout(sync.timer);
  sync.timer = setTimeout(() => runSync(reason), delay);
}

async function runSync(reason = 'change') {
  if (!folderSync.isSupported()) return;
  if (sync.running) { sync.again = true; return; }
  const folders = await folderSync.listSyncFolders().catch(() => []);
  if (!folders.length) { renderSyncBox(); return; }
  sync.running = true;
  sync.lastRun = Date.now();
  renderSyncBox();
  let imported = 0;
  try {
    const results = await folderSync.syncAll({
      appVersion: appVersion(),
      onStatus: (text) => { sync.status = text; el.syncState.textContent = text; }
    });
    sync.results = new Map(results.map((r) => [r.rec.id, r]));
    imported = results.reduce((n, r) => n + (r.imported || 0), 0);
    const waiting = results.filter((r) => r.needPermission);
    if (waiting.length && reason === 'change' && !sync.warned) {
      sync.warned = true;
      toast(`Guardado en Mis stickers, pero «${waiting[0].rec.name}» necesita permiso: ve a Mis stickers y pulsa «Permitir».`, 'error');
    }
    const failed = results.find((r) => r.error);
    if (failed && reason !== 'startup') toast(`No se pudo copiar a «${failed.rec.name}»: ${failed.error}`, 'error');
  } catch (err) {
    setMessages(el.syncMessages, [{ type: 'error', text: `No se pudo sincronizar: ${err.message || err}` }]);
  } finally {
    sync.running = false;
    sync.status = '';
    await renderSyncBox();
    if (imported) {
      toast(`Se trajeron ${imported} sticker${imported === 1 ? '' : 's'} desde la carpeta conectada.`, 'ok');
      await renderLibrary();
    }
    if (sync.again) { sync.again = false; scheduleSync(300); }
  }
}

async function renderSyncBox() {
  if (!folderSync.isSupported()) {
    el.syncAdd.disabled = true;
    el.syncHint.textContent = 'Tu navegador no permite conectar carpetas. Actualiza Google Chrome.';
    return;
  }
  const folders = await folderSync.listSyncFolders().catch(() => []);
  el.syncHint.classList.toggle('hidden', folders.length > 0);
  el.syncNow.classList.toggle('hidden', !folders.length);
  el.syncNow.disabled = sync.running;
  el.syncAdd.disabled = sync.running || folders.length >= 3;
  el.syncState.textContent = sync.running ? (sync.status || 'Sincronizando…') : '';
  const rows = [];
  for (const rec of folders) {
    const perm = await folderSync.permissionOf(rec);
    const r = sync.results.get(rec.id);
    let kind = 'ok';
    let detail = rec.lastSync ? `al día · ${rec.count} sticker${rec.count === 1 ? '' : 's'} · ${ago(rec.lastSync)}` : 'todavía sin copiar';
    const buttons = [];
    if (perm !== 'granted') {
      kind = 'warn';
      detail = 'Chrome necesita tu permiso para seguir copiando aquí.';
      buttons.push(['Permitir', 'primary', () => allowFolder(rec)]);
    } else if (rec.lastError || (r && r.error)) {
      kind = 'warn';
      detail = `Error: ${rec.lastError || r.error}`;
      buttons.push(['Reintentar', 'ghost', () => runSync('manual')]);
    } else if (sync.running) {
      kind = '';
      detail = 'sincronizando…';
    }
    const armed = sync.removeArmed === rec.id;
    buttons.push([armed ? '¿Desconectar? Los archivos se quedan' : 'Desconectar', `ghost danger${armed ? ' confirm' : ''}`, () => disconnectFolder(rec)]);
    const row = document.createElement('div');
    row.className = 'sync-row';
    const dot = document.createElement('span');
    dot.className = `wa-dot ${kind}`;
    const name = document.createElement('span');
    name.className = 'sync-name';
    name.textContent = `📁 ${rec.name}`;
    name.title = 'Chrome solo da el nombre de la carpeta, no su ruta completa.';
    const d = document.createElement('span');
    d.className = 'sync-detail';
    d.textContent = detail;
    row.append(dot, name, d);
    for (const [label, cls, fn] of buttons) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn small ${cls}`;
      b.textContent = label;
      b.disabled = sync.running;
      b.addEventListener('click', fn);
      row.append(b);
    }
    rows.push(row);
  }
  el.syncList.replaceChildren(...rows);
  // Con una carpeta al día ya hay copia fuera del navegador: sobra el aviso de copia de seguridad.
  const ok = rows.some((r) => r.querySelector('.wa-dot.ok')) && folders.some((f) => f.lastSync);
  if (ok && !sync.ok && el.libMessages.textContent.includes('sin copia de seguridad')) setMessages(el.libMessages, []);
  sync.ok = ok;
}

async function connectFolder() {
  setMessages(el.syncMessages, []);
  let res;
  try {
    res = await folderSync.addSyncFolder();
  } catch (err) {
    if (err && err.name === 'AbortError') return; // cerró el selector
    const panelHint = err && err.name === 'SecurityError' ? ' Abre la extensión en grande (⤢ Abrir grande) y conéctala desde ahí.' : '';
    setMessages(el.syncMessages, [{ type: 'error', text: `No se pudo conectar la carpeta: ${err.message || err}.${panelHint}` }]);
    return;
  }
  const msgs = [];
  if (res.note) msgs.push({ type: 'info', text: res.note });
  msgs.push(res.existed
    ? { type: 'info', text: `«${res.rec.name}» ya estaba conectada.` }
    : { type: 'ok', text: `Carpeta «${res.rec.name}» conectada. Desde ahora cada sticker que guardes se copia ahí solo.` });
  setMessages(el.syncMessages, msgs);
  await runSync('manual');
}

async function allowFolder(rec) {
  try {
    const perm = await folderSync.requestPermission(rec);
    if (perm !== 'granted') {
      setMessages(el.syncMessages, [{ type: 'warn', text: 'Sin permiso no se puede copiar a la carpeta. Vuelve a pulsar «Permitir» cuando quieras.' }]);
      return;
    }
    sync.warned = false;
    setMessages(el.syncMessages, []);
    await runSync('manual');
  } catch (err) {
    setMessages(el.syncMessages, [{ type: 'error', text: `No se pudo dar el permiso: ${err.message || err}` }]);
  }
}

async function disconnectFolder(rec) {
  if (sync.removeArmed !== rec.id) {
    sync.removeArmed = rec.id;
    renderSyncBox();
    setTimeout(() => { if (sync.removeArmed === rec.id) { sync.removeArmed = null; renderSyncBox(); } }, 5000);
    return;
  }
  sync.removeArmed = null;
  await folderSync.removeSyncFolder(rec.id);
  sync.results.delete(rec.id);
  setMessages(el.syncMessages, [{ type: 'info', text: `«${rec.name}» desconectada. Los archivos que ya estaban ahí no se borraron.` }]);
  renderSyncBox();
}

function folderLabel(f) { return `${f.emoji || '📁'} ${f.name}`; }

function renderFolderBar(items) {
  const ids = new Set(state.lib.folders.map((f) => f.id));
  const count = (pred) => items.filter(pred).length;
  const chips = [
    { key: 'all', label: 'Todos', n: items.length },
    { key: 'none', label: 'Sin carpeta', n: count((it) => !it.folderId || !ids.has(it.folderId)) },
    ...state.lib.folders.map((f) => ({ key: f.id, label: folderLabel(f), n: count((it) => it.folderId === f.id), folder: f }))
  ];
  el.folderBar.replaceChildren(...chips.map((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `folder-chip${state.lib.folder === c.key ? ' active' : ''}`;
    b.dataset.key = c.key;
    b.setAttribute('aria-pressed', String(state.lib.folder === c.key));
    const name = document.createElement('span'); name.className = 'fc-name'; name.textContent = c.label;
    const n = document.createElement('span'); n.className = 'fc-count'; n.textContent = String(c.n);
    b.append(name, n);
    b.title = c.folder ? `${c.folder.name}: ${c.n} stickers` : `${c.label}: ${c.n} stickers`;
    b.addEventListener('click', () => {
      state.lib.folder = c.key;
      state.lib.folderDeleteArmed = null;
      hideFolderForm();
      renderLibrary();
    });
    if (c.key !== 'all') {
      b.addEventListener('dragover', (e) => {
        if ([...e.dataTransfer.types].includes('application/x-sticker-id')) { e.preventDefault(); b.classList.add('drop'); }
      });
      b.addEventListener('dragleave', () => b.classList.remove('drop'));
      b.addEventListener('drop', async (e) => {
        e.preventDefault();
        b.classList.remove('drop');
        const id = e.dataTransfer.getData('application/x-sticker-id');
        if (id) await moveToFolder([id], c.key === 'none' ? null : c.key);
      });
    }
    return b;
  }));
  const specific = state.lib.folder !== 'all' && state.lib.folder !== 'none';
  el.folderEdit.classList.toggle('hidden', !specific);
  el.folderDelete.classList.toggle('hidden', !specific);
  if (state.lib.folderDeleteArmed !== state.lib.folder) {
    el.folderDelete.classList.remove('confirm');
    el.folderDelete.textContent = 'Eliminar carpeta';
  }
}

function fillFolderSelects() {
  const opts = (noneLabel) => [
    Object.assign(document.createElement('option'), { value: '', textContent: noneLabel }),
    ...state.lib.folders.map((f) => Object.assign(document.createElement('option'), { value: f.id, textContent: folderLabel(f) }))
  ];
  const keepMove = el.libMoveFolder.value;
  el.libAutoFolder.replaceChildren(...opts('Sin carpeta'));
  el.libMoveFolder.replaceChildren(...opts('Sin carpeta'));
  const keepChat = el.chatFolder.value;
  el.chatFolder.replaceChildren(...opts('Sin carpeta'));
  el.chatFolder.value = state.lib.folders.some((f) => f.id === keepChat) ? keepChat : '';
  const auto = state.lib.autoFolder;
  el.libAutoFolder.value = auto && state.lib.folders.some((f) => f.id === auto) ? auto : '';
  el.libMoveFolder.value = state.lib.folders.some((f) => f.id === keepMove) ? keepMove : '';
}

async function currentAutoFolder() {
  const id = state.lib.autoFolder;
  if (!id) return null;
  try {
    const folders = await listFolders();
    return folders.some((f) => f.id === id) ? id : null;
  } catch (_) { return null; }
}

async function moveToFolder(ids, folderId) {
  try {
    const n = await moveStickers(ids, folderId);
    const f = state.lib.folders.find((x) => x.id === folderId);
    if (n) toast(`Movido a ${f ? folderLabel(f) : '«Sin carpeta»'}.`, 'ok');
    await renderLibrary();
    if (state.lib.selectedId && ids.includes(state.lib.selectedId)) el.libMoveFolder.value = folderId || '';
  } catch (err) { toast(`No se pudo mover: ${err.message || err}`, 'error'); }
}

function showFolderForm(mode) {
  state.lib.folderForm = mode;
  const f = state.lib.folders.find((x) => x.id === state.lib.folder);
  el.folderName.value = mode === 'edit' && f ? f.name : '';
  el.folderEmoji.value = mode === 'edit' && f ? f.emoji : '📁';
  el.folderSave.textContent = mode === 'edit' ? 'Guardar' : 'Crear';
  el.folderForm.classList.remove('hidden');
  el.folderName.focus();
}

function hideFolderForm() {
  state.lib.folderForm = null;
  el.folderForm.classList.add('hidden');
}

async function submitFolderForm(e) {
  e.preventDefault();
  const name = el.folderName.value;
  const { emojis } = parseEmojis(el.folderEmoji.value);
  const emoji = emojis[0] || '📁';
  try {
    if (state.lib.folderForm === 'edit') {
      const f = await renameFolder(state.lib.folder, name, emoji);
      toast(`Carpeta renombrada: ${folderLabel(f)}.`, 'ok');
    } else {
      const { folder, existed } = await createFolder(name, emoji);
      state.lib.folder = folder.id;
      toast(existed ? `Ya existía la carpeta ${folderLabel(folder)}.` : `Carpeta creada: ${folderLabel(folder)}.`, 'ok');
    }
    hideFolderForm();
    await renderLibrary();
  } catch (err) {
    state.lib.keepMessages = true;
    setMessages(el.libMessages, [{ type: 'error', text: `Carpeta: ${err.message || err}.` }]);
  }
}

async function deleteCurrentFolder() {
  const id = state.lib.folder;
  const f = state.lib.folders.find((x) => x.id === id);
  if (!f) return;
  if (state.lib.folderDeleteArmed !== id) {
    state.lib.folderDeleteArmed = id;
    const n = state.lib.items.filter((it) => it.folderId === id).length;
    el.folderDelete.classList.add('confirm');
    el.folderDelete.textContent = n === 1 ? '¿Eliminar? Su sticker pasará a «Sin carpeta»'
      : n ? `¿Eliminar? Sus ${n} stickers pasarán a «Sin carpeta»` : '¿Seguro? Pulsa otra vez';
    setTimeout(() => {
      if (state.lib.folderDeleteArmed === id) { state.lib.folderDeleteArmed = null; renderLibrary(); }
    }, 6000);
    return;
  }
  try {
    await deleteFolder(id);
    state.lib.folderDeleteArmed = null;
    state.lib.folder = 'none';
    if (state.lib.autoFolder === id) {
      state.lib.autoFolder = '';
      try { if (HAS_EXT) await chrome.storage.local.set({ libAutoFolder: '' }); } catch (_) { /* nada */ }
    }
    toast(`Carpeta «${f.name}» eliminada. Sus stickers siguen en «Sin carpeta».`);
    await renderLibrary();
  } catch (err) { toast(`No se pudo eliminar la carpeta: ${err.message || err}`, 'error'); }
}

function buildFolderEmojiPicks() {
  el.folderEmojiPicks.replaceChildren(...FOLDER_EMOJIS.map((e) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'emoji-chip';
    b.textContent = e;
    b.addEventListener('click', () => { el.folderEmoji.value = e; });
    return b;
  }));
}

// ---------------------------------------------------------------- emojis y datos del sticker

function buildChips() {
  for (const box of document.querySelectorAll('.emoji-chips')) {
    const target = $(box.dataset.target);
    box.replaceChildren(...SUGGESTED_EMOJIS.map((e) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'emoji-chip';
      b.textContent = e;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        const { emojis } = parseEmojis(target.value);
        const i = emojis.indexOf(e);
        if (i >= 0) emojis.splice(i, 1);
        else if (emojis.length < 3) emojis.push(e);
        else { toast('Máximo 3 emojis por sticker.'); return; }
        target.value = emojis.join('');
        target.dispatchEvent(new Event('input', { bubbles: true }));
      });
      return b;
    }));
  }
}

function refreshChips() {
  for (const box of document.querySelectorAll('.emoji-chips')) {
    const { emojis } = parseEmojis($(box.dataset.target).value);
    for (const b of box.children) {
      const on = emojis.includes(b.textContent);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }
}

async function libSaveMeta() {
  const id = state.lib.selectedId;
  if (!id) return;
  const m = validateStickerMeta({ name: el.libPackName.value, publisher: el.libPackAuthor.value, emojisText: el.libPackEmojis.value });
  if (!m.ok) { setMessages(el.libMetaMessages, m.errors.map((text) => ({ type: 'error', text }))); return; }
  el.libMetaSave.disabled = true;
  try {
    await updateStickerMeta(id, { name: m.value.name, publisher: m.value.publisher, emojis: m.value.emojis });
    await selectSticker(id);
    setMessages(el.libMetaMessages, [{ type: 'ok', text: 'Datos guardados en el sticker. Se usarán la próxima vez que lo envíes o lo descargues.' }]);
    toast('Datos del sticker actualizados.', 'ok');
    await renderLibrary();
  } catch (err) {
    setMessages(el.libMetaMessages, [{ type: 'error', text: `No se pudieron guardar: ${err.message || err}` }]);
  } finally {
    el.libMetaSave.disabled = false;
  }
}

// ---------------------------------------------------------------- eventos

function bindEvents() {
  el.fileInput.addEventListener('change', () => {
    const f = el.fileInput.files && el.fileInput.files[0];
    if (f) handleFile(f);
    el.fileInput.value = '';
  });
  el.dropzone.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !state.rendering) { e.preventDefault(); el.fileInput.click(); }
  });
  el.dropzone.addEventListener('click', (e) => { if (state.rendering) e.preventDefault(); });
  for (const zone of [el.dropzone, $('imgDrop')]) {
    for (const ev of ['dragenter', 'dragover']) {
      zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('drag'); });
    }
    for (const ev of ['dragleave', 'drop']) {
      zone.addEventListener(ev, () => zone.classList.remove('drag'));
    }
  }
  // Evita que soltar un archivo fuera de la zona abra el video en la pestaña.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    // Un sticker de la biblioteca soltado fuera de una carpeta no es un archivo nuevo.
    if (e.dataTransfer && [...e.dataTransfer.types].includes('application/x-sticker-id')) return;
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    if (files.length > 1) toast('Se usará solo el primer archivo.');
    openFile(files[0]);
  });
  document.addEventListener('paste', (e) => {
    const target = e.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    const files = e.clipboardData && e.clipboardData.files;
    if (files && files.length) { e.preventDefault(); openFile(files[0]); }
  });

  el.startRange.addEventListener('input', () => onRangeChange('start', el.startRange.value));
  el.endRange.addEventListener('input', () => onRangeChange('end', el.endRange.value));
  el.startNum.addEventListener('change', () => onRangeChange('start', el.startNum.value));
  el.endNum.addEventListener('change', () => onRangeChange('end', el.endNum.value));
  el.playClip.addEventListener('click', playClip);

  el.sourceVideo.addEventListener('seeked', updatePreview);
  el.sourceVideo.addEventListener('loadeddata', updatePreview);
  el.sourceVideo.addEventListener('timeupdate', () => { if (!el.sourceVideo.paused) updatePreview(); });

  el.maxDuration.addEventListener('change', () => {
    if (state.meta) { clampRange(null); updateRangeUI(); refreshInputMessages(); }
    updatePlan(); storeSettings();
  });
  for (const x of [el.sizeLimit, el.quality, el.format, el.fps, el.fadeIn, el.fadeOut]) {
    x.addEventListener('change', () => { updatePlan(); storeSettings(); });
  }
  for (const x of [el.resolution, el.fit, el.background]) {
    x.addEventListener('input', () => { updatePreview(); updatePlan(); });
    x.addEventListener('change', storeSettings);
  }
  el.volume.addEventListener('input', () => { el.volumeOut.textContent = `${el.volume.value} %`; updatePlan(); });
  el.volume.addEventListener('change', storeSettings);
  el.audioSource.addEventListener('change', () => {
    el.audioFileRow.classList.toggle('hidden', el.audioSource.value !== 'file');
    stopClipPlayback();
    updatePlan(); storeSettings();
  });
  el.audioFile.addEventListener('change', () => handleAudioFile(el.audioFile.files && el.audioFile.files[0]));
  el.audioStart.addEventListener('change', () => {
    const v = Number(el.audioStart.value);
    if (!Number.isFinite(v) || v < 0) el.audioStart.value = '0';
    updatePlan();
  });

  el.renderBtn.addEventListener('click', () => runRender());
  el.waSend.addEventListener('click', sendToWhatsApp);
  el.waDiag.addEventListener('click', runDiagnostics);
  el.stickerPlay.addEventListener('click', playStickerPreview);
  el.waConsent.addEventListener('change', () => syncConsent(el.waConsent));
  el.libConsent.addEventListener('change', () => syncConsent(el.libConsent));
  el.imgConsent.addEventListener('change', () => syncConsent(el.imgConsent));
  el.syncAdd.addEventListener('click', connectFolder);
  el.syncNow.addEventListener('click', () => runSync('manual'));
  onLibraryChange(() => scheduleSync());
  // Al volver al panel, trae lo que haya llegado a la carpeta (git pull, Drive) como mucho cada minuto.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - sync.lastRun > 60000) scheduleSync(800, 'startup');
  });
  el.tabImage.addEventListener('click', () => showTab('image'));
  el.tabChat.addEventListener('click', () => showTab('chat'));
  el.tabCreate.addEventListener('click', () => showTab('create'));
  el.tabLibrary.addEventListener('click', () => showTab('library'));
  el.libSearch.addEventListener('input', () => renderLibrary());
  el.libBackup.addEventListener('click', libBackup);
  el.libImportInput.addEventListener('change', async () => {
    const files = el.libImportInput.files ? [...el.libImportInput.files] : [];
    el.libImportInput.value = '';
    await libImport(files);
  });
  el.libAutoSave.addEventListener('change', () => {
    try { if (HAS_EXT) chrome.storage.local.set({ libAutoSave: el.libAutoSave.checked }); } catch (_) { /* nada */ }
  });
  el.libName.addEventListener('change', libRename);
  el.libName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.libName.blur(); } });
  el.libPlay.addEventListener('click', libPlay);
  el.libDelete.addEventListener('click', libDelete);
  el.libClose.addEventListener('click', closeDetail);
  el.libSend.addEventListener('click', libSendSelected);
  el.saveToLib.addEventListener('click', () => saveResultToLibrary(false));
  for (const x of [el.packName, el.packAuthor, el.packEmojis]) {
    x.addEventListener('input', () => { refreshChips(); updatePlan(); });
    x.addEventListener('change', storeSettings);
  }
  el.libPackEmojis.addEventListener('input', refreshChips);
  $('imgEmojis').addEventListener('input', refreshChips);
  el.folderNew.addEventListener('click', () => showFolderForm('new'));
  el.folderEdit.addEventListener('click', () => showFolderForm('edit'));
  el.folderCancel.addEventListener('click', hideFolderForm);
  el.folderForm.addEventListener('submit', submitFolderForm);
  el.folderDelete.addEventListener('click', deleteCurrentFolder);
  el.libAutoFolder.addEventListener('change', () => {
    state.lib.autoFolder = el.libAutoFolder.value;
    try { if (HAS_EXT) chrome.storage.local.set({ libAutoFolder: state.lib.autoFolder }); } catch (_) { /* nada */ }
  });
  el.libMoveFolder.addEventListener('change', () => {
    if (state.lib.selectedId) moveToFolder([state.lib.selectedId], el.libMoveFolder.value || null);
  });
  el.libMetaSave.addEventListener('click', libSaveMeta);
  el.outputMode.addEventListener('change', () => {
    applyMode(); resetResult(); state.lastError = null;
    updatePlan(); updateSettingsSummary(); storeSettings(); refreshWaStatus();
  });
  el.transparent.addEventListener('change', () => { storeSettings(); });
  el.waAutoSend.addEventListener('change', () => {
    try { if (HAS_EXT) chrome.storage.local.set({ waAutoSend: el.waAutoSend.checked }); } catch (_) { /* nada */ }
  });
  el.openTab.addEventListener('click', () => {
    if (HAS_EXT) chrome.tabs.create({ url: chrome.runtime.getURL('app.html') });
  });
  el.settingsDetails.addEventListener('toggle', updateSettingsSummary);
  el.settings.addEventListener('change', updateSettingsSummary);
  el.cancelBtn.addEventListener('click', () => { if (state.abort) state.abort.abort(); });
  el.retryBtn.addEventListener('click', () => {
    const r = state.result;
    if (!r) return;
    const s = readSettings();
    if (!s.sizeLimit) return;
    runRender(retryBitrate(r.bitrates.videoBitsPerSecond, r.bitrates.audioBitsPerSecond, r.blob.size, s.sizeLimit));
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.rendering) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('resize', () => { if (state.meta) drawWaveform(); });
}

function updateSettingsSummary() {
  const s = readSettings();
  if (isStickerMode(s)) {
    el.settingsSummary.textContent = `· sticker con sonido · ${s.maxDuration} s · ${s.resolution}px · ${Math.min(25, s.fps)} fps`;
    return;
  }
  const fmt = (s.format || 'mp4').toUpperCase();
  const lim = s.sizeLimit ? formatBytes(s.sizeLimit) : 'sin límite';
  el.settingsSummary.textContent = `· video · ${s.maxDuration} s · ${lim} · ${fmt} · ${s.resolution}px`;
}

async function init() {
  fillSelect(el.maxDuration, DURATION_PRESETS, DEFAULTS.maxDuration);
  fillSelect(el.sizeLimit, SIZE_PRESETS, DEFAULTS.sizeLimit);
  fillSelect(el.quality, Object.entries(QUALITY_PRESETS).map(([value, p]) => ({ value, label: p.label })), DEFAULTS.quality);
  detectSupport();
  applySettings(await loadStoredSettings());
  // Si el formato guardado no está disponible, se elige el otro.
  if (el.format.selectedOptions[0] && el.format.selectedOptions[0].disabled) {
    el.format.value = state.support.mp4 ? 'mp4' : 'webm';
  }
  el.audioFileRow.classList.toggle('hidden', el.audioSource.value !== 'file');
  // En el panel lateral (estrecho) los ajustes empiezan plegados para ver todo el flujo.
  if (window.innerWidth < 720) el.settingsDetails.open = false;
  if (!HAS_EXT) el.openTab.classList.add('hidden');
  try {
    if (HAS_EXT) {
      const st = await chrome.storage.local.get(['waAutoSend', 'waConsent', 'libAutoSave', 'libAutoFolder']);
      state.lib.autoFolder = typeof st.libAutoFolder === 'string' ? st.libAutoFolder : '';
      el.waAutoSend.checked = !!st.waAutoSend;
      el.waConsent.checked = !!st.waConsent;
      el.libConsent.checked = !!st.waConsent;
      el.imgConsent.checked = !!st.waConsent;
      el.libAutoSave.checked = st.libAutoSave !== false;
    }
  } catch (_) { /* nada */ }
  const folderNote = (id) => {
    const f = state.lib.folders.find((x) => x.id === id);
    return f ? `en ${folderLabel(f)}` : 'en «Sin carpeta»';
  };
  imageView = createImageView({
    setMessages, toast, getPackId, renderLibrary, folderNote,
    getPack: () => ({ name: el.packName.value, publisher: el.packAuthor.value }),
    autoSave: () => el.libAutoSave.checked,
    autoFolder: currentAutoFolder,
    updateSendButtons: updateWaButton,
    send: (stk, messagesEl) => sendDirect(stk, messagesEl, el.imgConsent)
  });
  chatView = createChatView({ setMessages, toast, renderLibrary, waCall, waStatus: () => state.wa.status });
  applyMode();
  updateSettingsSummary();
  buildChips();
  buildFolderEmojiPicks();
  refreshChips();
  bindEvents();
  startWaWatch();
  renderLibrary();
  renderSyncBox();
  scheduleSync(1500, 'startup');
  if (!state.support.recorder || (!state.support.mp4 && !state.support.webm)) {
    setMessages(el.inputMessages, [{ type: 'error', text: 'Tu navegador no permite codificar video. Actualiza Google Chrome a la última versión.' }]);
  }
}

init();
