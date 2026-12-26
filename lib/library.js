// «Mis stickers»: biblioteca local en IndexedDB (dentro de la extensión, en este equipo)
// con copia de seguridad a un .zip y su importación.
import { createZip, readZip } from './zip.js';
import { inspectAnimatedWebp, replaceWebpExif, whatsappExif } from './webp.js';
import { sha256Base64 } from './sound-sticker.js';

const DB_NAME = 'stickers-con-audio';
const DB_VERSION = 2;
const STORE = 'stickers';
const FOLDERS = 'folders';
export const BACKUP_FORMAT = 'stickers-con-audio-backup';

let dbPromise = null;

// Avisos de cambios en la biblioteca (para copiarla a las carpetas conectadas).
const changeListeners = new Set();
export function onLibraryChange(fn) { changeListeners.add(fn); }
function changed() {
  for (const fn of changeListeners) { try { fn(); } catch (_) { /* nada */ } }
}

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const st = db.createObjectStore(STORE, { keyPath: 'id' });
          st.createIndex('createdAt', 'createdAt');
          st.createIndex('webpSha', 'webpSha', { unique: false });
        }
        // v2: carpetas (los stickers existentes quedan «Sin carpeta»)
        if (!db.objectStoreNames.contains(FOLDERS)) db.createObjectStore(FOLDERS, { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        // Si otra ventana de la extensión actualiza la base (nueva versión), se cierra y se reabre después.
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => { dbPromise = null; reject(req.error || new Error('no se pudo abrir la biblioteca')); };
      req.onblocked = () => { /* espera a que la otra ventana cierre su conexión (onversionchange) */ };
    });
  }
  return dbPromise;
}

function txOn(storeName, mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const st = t.objectStore(storeName);
    let result;
    Promise.resolve(fn(st)).then((r) => { result = r; }, reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error || new Error('error de la biblioteca'));
    t.onabort = () => reject(t.error || new Error('operación cancelada'));
  }));
}

const tx = (mode, fn) => txOn(STORE, mode, fn);

const reqP = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

/** Pide al navegador que no borre la biblioteca por falta de espacio. */
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (_) { /* nada */ }
  return false;
}

export async function storageUsage() {
  try { return await navigator.storage.estimate(); } catch (_) { return null; }
}

function drawContained(ctx, source, w, h, size) {
  const k = size / Math.max(w || size, h || size);
  const dw = (w || size) * k;
  const dh = (h || size) * k;
  ctx.drawImage(source, (size - dw) / 2, (size - dh) / 2, dw, dh);
}

/** Tipo real del audio de un sticker: los que se guardan de un chat pueden venir en M4A. */
export function stickerAudioMime(bytes) {
  const isMp4 = bytes.length > 8 && String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]) === 'ftyp';
  return isMp4 ? 'audio/mp4' : 'audio/ogg; codecs=opus';
}

export const audioExtension = (blob) => (blob && blob.type.startsWith('audio/mp4') ? 'm4a' : 'ogg');

/** Miniatura estática (primer cuadro) de 160 px en WebP. */
async function makeThumb(webpBlob) {
  const size = 160;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  let source = null;
  try {
    if (typeof ImageDecoder !== 'undefined') {
      const dec = new ImageDecoder({ data: await webpBlob.arrayBuffer(), type: 'image/webp' });
      const { image } = await dec.decode({ frameIndex: 0 });
      drawContained(ctx, image, image.displayWidth, image.displayHeight, size);
      image.close(); dec.close();
      source = true;
    }
  } catch (_) { source = null; }
  if (!source) {
    const url = URL.createObjectURL(webpBlob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      drawContained(ctx, img, img.naturalWidth, img.naturalHeight, size);
    } finally { URL.revokeObjectURL(url); }
  }
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/webp', 0.8));
}

function cleanName(name) {
  return String(name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || 'Sticker';
}

/**
 * Guarda un sticker. Si ya existe uno idéntico (mismo WebP y mismo audio), no lo duplica.
 * @returns {Promise<{item:object, duplicate:boolean}>}
 */
export async function saveSticker({ webp, ogg, name, sourceName = '', createdAt = Date.now(), id = null, folderId = null }) {
  const webpBytes = new Uint8Array(await webp.arrayBuffer());
  const info = inspectAnimatedWebp(webpBytes);
  if (!info.width || !info.frameCount) throw new Error('la imagen del sticker no es válida');
  const webpSha = await sha256Base64(webpBytes);
  const oggBytes = ogg ? new Uint8Array(await ogg.arrayBuffer()) : null;
  const oggSha = oggBytes ? await sha256Base64(oggBytes) : null;
  const existing = await tx('readonly', (st) => reqP(st.index('webpSha').getAll(webpSha)));
  const dup = (existing || []).find((x) => (x.oggSha || null) === oggSha);
  if (dup) return { item: dup, duplicate: true };
  let audioSeconds = 0;
  if (ogg) {
    try { audioSeconds = (await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await ogg.arrayBuffer())).duration; } catch (_) { audioSeconds = 0; }
  }
  const item = {
    id: id || crypto.randomUUID(),
    name: cleanName(name),
    sourceName: String(sourceName || '').slice(0, 120),
    createdAt,
    webp: new Blob([webpBytes], { type: 'image/webp' }),
    ogg: oggBytes ? new Blob([oggBytes], { type: stickerAudioMime(oggBytes) }) : null,
    thumb: await makeThumb(webp),
    side: info.width,
    height: info.height,
    animated: info.animated,
    frameCount: info.frameCount,
    durationMs: info.durationMs,
    audioSeconds,
    webpBytes: webpBytes.length,
    oggBytes: ogg ? ogg.size : 0,
    webpSha,
    oggSha,
    folderId: folderId || null
  };
  await tx('readwrite', (st) => reqP(st.put(item)));
  changed();
  return { item, duplicate: false };
}

export async function listStickers() {
  const all = await tx('readonly', (st) => reqP(st.getAll()));
  return (all || []).sort((a, b) => b.createdAt - a.createdAt);
}

export function getSticker(id) {
  return tx('readonly', (st) => reqP(st.get(id)));
}

export async function renameSticker(id, name) {
  const out = await tx('readwrite', async (st) => {
    const item = await reqP(st.get(id));
    if (!item) throw new Error('el sticker ya no existe');
    item.name = cleanName(name);
    await reqP(st.put(item));
    return item;
  });
  changed();
  return out;
}

/** Datos incrustados en el sticker (paquete, autor, emojis, sound-sha256). */
export async function readStickerMeta(item) {
  const info = inspectAnimatedWebp(new Uint8Array(await item.webp.arrayBuffer()));
  return info.exifMeta || {};
}

/**
 * Cambia el nombre del paquete, el autor y los emojis guardados dentro del sticker.
 * Conserva el id del paquete y el enlace con el audio (sound-sha256).
 */
export async function updateStickerMeta(id, { name, publisher, emojis }) {
  const item = await getSticker(id);
  if (!item) throw new Error('el sticker ya no existe');
  const bytes = new Uint8Array(await item.webp.arrayBuffer());
  const old = inspectAnimatedWebp(bytes).exifMeta || {};
  const meta = {
    'sticker-pack-id': old['sticker-pack-id'] || crypto.randomUUID(),
    'sticker-pack-name': name,
    'sticker-pack-publisher': publisher,
    emojis
  };
  if (old['sound-sha256']) meta['sound-sha256'] = old['sound-sha256'];
  const out = replaceWebpExif(bytes, whatsappExif(meta));
  item.webp = new Blob([out], { type: 'image/webp' });
  item.webpBytes = out.length;
  item.webpSha = await sha256Base64(out);
  await tx('readwrite', (st) => reqP(st.put(item)));
  changed();
  return { item, meta };
}

// ------------------------------------------------------------------ carpetas

export function cleanFolderName(name) {
  return String(name || '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

export async function listFolders() {
  const all = await txOn(FOLDERS, 'readonly', (st) => reqP(st.getAll()));
  return (all || []).sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
}

async function findFolderByName(name) {
  const n = cleanFolderName(name).toLocaleLowerCase('es');
  return (await listFolders()).find((f) => f.name.toLocaleLowerCase('es') === n) || null;
}

/** Crea una carpeta. Si ya existe una con ese nombre (sin distinguir mayúsculas), la devuelve. */
export async function createFolder(name, emoji = '📁') {
  const n = cleanFolderName(name);
  if (!n) throw new Error('escribe un nombre para la carpeta');
  const existing = await findFolderByName(n);
  if (existing) return { folder: existing, existed: true };
  const folder = { id: crypto.randomUUID(), name: n, emoji: String(emoji || '📁').slice(0, 8), createdAt: Date.now() };
  await txOn(FOLDERS, 'readwrite', (st) => reqP(st.put(folder)));
  changed();
  return { folder, existed: false };
}

export async function renameFolder(id, name, emoji) {
  const n = cleanFolderName(name);
  if (!n) throw new Error('escribe un nombre para la carpeta');
  const other = await findFolderByName(n);
  if (other && other.id !== id) throw new Error(`ya existe una carpeta llamada «${other.name}»`);
  const out = await txOn(FOLDERS, 'readwrite', async (st) => {
    const f = await reqP(st.get(id));
    if (!f) throw new Error('la carpeta ya no existe');
    f.name = n;
    if (emoji) f.emoji = String(emoji).slice(0, 8);
    await reqP(st.put(f));
    return f;
  });
  changed();
  return out;
}

/** Elimina la carpeta. Sus stickers NO se borran: pasan a «Sin carpeta». */
export async function deleteFolder(id) {
  await tx('readwrite', async (st) => {
    const all = await reqP(st.getAll());
    for (const it of all) {
      if (it.folderId === id) { it.folderId = null; st.put(it); }
    }
  });
  await txOn(FOLDERS, 'readwrite', (st) => reqP(st.delete(id)));
  changed();
}

/** Mueve uno o varios stickers a una carpeta (null = «Sin carpeta»). */
export async function moveStickers(ids, folderId) {
  const set = new Set(ids);
  const n = await tx('readwrite', async (st) => {
    const all = await reqP(st.getAll());
    let moved = 0;
    for (const it of all) {
      if (set.has(it.id) && (it.folderId || null) !== (folderId || null)) { it.folderId = folderId || null; st.put(it); moved += 1; }
    }
    return moved;
  });
  if (n) changed();
  return n;
}

export async function deleteSticker(id) {
  await tx('readwrite', (st) => reqP(st.delete(id)));
  changed();
}

// ------------------------------------------------------------------ copia de seguridad

/**
 * Nombre de archivo o carpeta válido en Windows, macOS y Linux. Nunca empieza con «_» ni «.»
 * (Chrome no carga una extensión que contenga nombres así) ni termina en punto o espacio.
 */
export function fileSafe(name, fallback = 'sticker') {
  let s = cleanName(name).normalize('NFC').replace(/[^\p{L}\p{N} ._-]+/gu, '')
    .replace(/^[\s._-]+/u, '').slice(0, 40).replace(/[\s.]+$/u, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s += '-';
  return s || fallback;
}

export const INDEX_FILE = 'stickers-con-audio.json';

/**
 * Dónde va cada sticker en una copia: stickers/<carpeta>/<nombre>_<id>.webp (y .ogg o .m4a),
 * más el índice. Lo usan la copia .zip y las carpetas conectadas.
 */
export async function libraryLayout(appVersion) {
  const items = await listStickers();
  const files = [];
  const index = [];
  const used = new Set();
  const folders = await listFolders();
  const folderById = new Map(folders.map((f) => [f.id, f]));
  for (const it of items) {
    const folder = it.folderId ? folderById.get(it.folderId) : null;
    const dir = folder ? `stickers/${fileSafe(folder.name, 'Carpeta')}` : 'stickers/Sin carpeta';
    let base = `${dir}/${fileSafe(it.name)}_${it.id.slice(0, 8)}`;
    while (used.has(base.toLowerCase())) base += '-';
    used.add(base.toLowerCase());
    const audioPath = it.ogg ? `${base}.${audioExtension(it.ogg)}` : null;
    files.push({ path: `${base}.webp`, blob: it.webp, sha: it.webpSha, date: new Date(it.createdAt) });
    if (it.ogg) files.push({ path: audioPath, blob: it.ogg, sha: it.oggSha, date: new Date(it.createdAt) });
    index.push({
      id: it.id, name: it.name, sourceName: it.sourceName, createdAt: it.createdAt,
      folder: folder ? folder.name : null,
      webp: `${base}.webp`, ogg: audioPath,
      webpSha256: it.webpSha, oggSha256: it.oggSha
    });
  }
  const manifest = {
    format: BACKUP_FORMAT, version: 2, app: appVersion || '', exportedAt: new Date().toISOString(), count: index.length,
    folders: folders.map((f) => ({ name: f.name, emoji: f.emoji, createdAt: f.createdAt })),
    stickers: index
  };
  return { files, manifest };
}

/** Crea un .zip con todos los stickers (WebP + audio) y un índice. */
export async function exportBackup(appVersion) {
  const { files, manifest } = await libraryLayout(appVersion);
  const entries = [];
  for (const f of files) entries.push({ name: f.path, data: new Uint8Array(await f.blob.arrayBuffer()), date: f.date });
  entries.unshift({ name: INDEX_FILE, data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) });
  entries.push({
    name: 'LEEME.txt',
    data: new TextEncoder().encode('Copia de seguridad de «Stickers con Audio».\r\nCada sticker es un .webp (imagen fija o animada) y, si tiene sonido, un .ogg o .m4a con el mismo nombre. Cada carpeta de «stickers/» es una carpeta de Mis stickers.\r\nPara recuperarlos: abre la extensión → Mis stickers → Importar, y elige este .zip.\r\n')
  });
  return { blob: createZip(entries), count: manifest.count };
}

const AUDIO_EXT = /\.(ogg|opus|m4a)$/i;

/**
 * Importa una copia .zip y/o archivos .webp/.ogg sueltos.
 * Los .ogg se emparejan con su .webp por el sound-sha256 del EXIF (o por el nombre).
 * @returns {Promise<{added:number, duplicates:number, failed:{name:string, reason:string}[]}>}
 */
export async function importFiles(files, onProgress = () => {}, { folderId = null } = {}) {
  const webps = [];   // {name, data, meta}
  const oggs = [];    // {name, data, sha}
  let manifest = null;
  const failed = [];

  const addFile = async (name, data) => {
    const lower = name.toLowerCase();
    if (lower.endsWith('.webp')) webps.push({ name, data });
    else if (AUDIO_EXT.test(lower)) oggs.push({ name, data, sha: await sha256Base64(data) });
    else if (lower.endsWith(INDEX_FILE)) {
      try { manifest = JSON.parse(new TextDecoder().decode(data)); } catch (_) { /* se ignora */ }
    }
  };

  for (const f of files) {
    const lower = f.name.toLowerCase();
    try {
      if (lower.endsWith('.zip')) {
        for (const e of await readZip(f)) await addFile(e.name, e.data);
      } else if (lower.endsWith('.webp') || AUDIO_EXT.test(lower) || lower.endsWith(INDEX_FILE)) {
        await addFile(f.name, new Uint8Array(await f.arrayBuffer()));
      } else {
        failed.push({ name: f.name, reason: 'tipo de archivo no admitido (usa .zip, .webp u .ogg)' });
      }
    } catch (e) {
      failed.push({ name: f.name, reason: e.message });
    }
  }

  const byPath = new Map((manifest && Array.isArray(manifest.stickers) ? manifest.stickers : []).map((s) => [s.webp, s]));
  // Carpetas de la copia: se reutilizan las que ya existan con el mismo nombre.
  const folderIdByName = new Map();
  let foldersCreated = 0;
  const folderFor = async (name, emoji) => {
    const n = cleanFolderName(name);
    if (!n) return null;
    const key = n.toLocaleLowerCase('es');
    if (!folderIdByName.has(key)) {
      const r = await createFolder(n, emoji);
      if (!r.existed) foldersCreated += 1;
      folderIdByName.set(key, r.folder.id);
    }
    return folderIdByName.get(key);
  };
  if (manifest && Array.isArray(manifest.folders)) {
    for (const f of manifest.folders) await folderFor(f.name, f.emoji);
  }
  let added = 0;
  let duplicates = 0;
  for (let i = 0; i < webps.length; i += 1) {
    const w = webps[i];
    onProgress((i + 1) / webps.length);
    try {
      const info = inspectAnimatedWebp(w.data);
      if (!info.width || !info.frameCount) {
        failed.push({ name: w.name, reason: 'no es un sticker válido (WebP)' });
        continue;
      }
      const meta = byPath.get(w.name) || null;
      const wantSha = info.exifMeta && info.exifMeta['sound-sha256'];
      const stem = w.name.replace(/\.webp$/i, '');
      // El índice de una copia nuestra dice cuál es su audio; si no, se busca por sound-sha256 o por nombre.
      const listed = meta && meta.ogg ? oggs.find((o) => o.name === meta.ogg) || null : null;
      let ogg = listed || (wantSha ? oggs.find((o) => o.sha === wantSha) : null);
      if (!ogg) ogg = oggs.find((o) => o.name.replace(AUDIO_EXT, '') === stem) || null;
      if (!listed && wantSha && ogg && ogg.sha !== wantSha) {
        failed.push({ name: w.name, reason: 'el audio no corresponde a este sticker (sound-sha256 distinto)' });
        continue;
      }
      const baseName = stem.split('/').pop().replace(/_[0-9a-f]{8}[-_]*$/i, '').replace(/_sticker_\d{8}_\d{6}$/, '');
      // Carpeta: la del índice de la copia; si no hay índice, la subcarpeta del .zip; si no, la elegida al importar.
      let targetFolder = folderId;
      if (meta && meta.folder) targetFolder = await folderFor(meta.folder);
      else if (!meta) {
        const parts = w.name.split('/');
        if (parts.length >= 3 && parts[0] === 'stickers' && parts[1] !== 'Sin carpeta') targetFolder = await folderFor(parts[1]);
      }
      if (meta && meta.folder === null) targetFolder = null; // en copias v2, null = «Sin carpeta»
      const res = await saveSticker({
        webp: new Blob([w.data], { type: 'image/webp' }),
        ogg: ogg ? new Blob([ogg.data], { type: 'audio/ogg; codecs=opus' }) : null,
        // Conserva el id de la copia (así una carpeta compartida entre dos PC no duplica nombres de archivo).
        id: meta && typeof meta.id === 'string' && /^[0-9a-f-]{36}$/i.test(meta.id) && !(await getSticker(meta.id)) ? meta.id : null,
        name: (meta && meta.name) || baseName,
        sourceName: meta ? meta.sourceName : w.name,
        createdAt: meta && Number.isFinite(meta.createdAt) ? meta.createdAt : Date.now(),
        folderId: targetFolder
      });
      if (res.duplicate) duplicates += 1; else added += 1;
    } catch (e) {
      failed.push({ name: w.name, reason: e.message });
    }
  }
  if (!webps.length && !failed.length) failed.push({ name: '—', reason: 'no se encontró ningún sticker (.webp) en lo que elegiste' });
  return { added, duplicates, failed, foldersCreated };
}
