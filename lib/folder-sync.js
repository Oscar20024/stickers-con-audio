// Copia automática de «Mis stickers» a carpetas del equipo (por ejemplo, la del repositorio en
// Videos, o una de Google Drive / OneDrive para escritorio). Usa la API File System Access de
// Chrome: el usuario elige la carpeta una vez y Chrome guarda el permiso.
//
// En cada carpeta:
//   stickers-con-audio.json          índice (mismo formato que la copia .zip: se puede importar)
//   stickers/<carpeta>/<nombre>_<id>.webp   imagen del sticker
//   stickers/<carpeta>/<nombre>_<id>.ogg    su sonido (o .m4a), si tiene
//   LEEME.txt
//
// Reglas:
// - Lo que hay en Mis stickers se escribe en la carpeta (solo lo que cambió).
// - Un sticker que está en la carpeta pero no en Mis stickers y que este equipo nunca copió
//   (llegó por git pull, Drive u otra PC) se trae a Mis stickers, no se borra.
// - Un sticker que este equipo ya había copiado y que ya no está en Mis stickers (lo eliminaste)
//   se borra de la carpeta.
// - Solo se tocan archivos que figuran en el índice: nunca se borra nada ajeno.
import { libraryLayout, listStickers, importFiles, INDEX_FILE } from './library.js';

const DB_NAME = 'stickers-con-audio-carpetas';
const STORE = 'carpetas';
const MAX_FOLDERS = 3;
const README = [
  'Carpeta conectada a la extensión «Stickers con Audio».',
  '',
  'La extensión copia aquí cada sticker de «Mis stickers»: un .webp por sticker y, si tiene sonido, un .ogg o .m4a con el mismo nombre.',
  'Cada subcarpeta de «stickers/» es una carpeta de Mis stickers. stickers-con-audio.json es el índice.',
  '',
  'No cambies los nombres de los archivos a mano: la extensión los vuelve a escribir.',
  'Para recuperar los stickers en otra PC o en otro Chrome: Mis stickers → Carpetas conectadas → Conectar esta carpeta. Los que falten se agregan solos.',
  ''
].join('\r\n');

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
  }
  return dbPromise;
}

async function store(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
    t.onerror = () => reject(t.error);
  });
}

export const isSupported = () => typeof window.showDirectoryPicker === 'function';

export async function listSyncFolders() {
  return ((await store('readonly', (s) => s.getAll())) || []).sort((a, b) => a.addedAt - b.addedAt);
}

const saveRecord = (rec) => store('readwrite', (s) => s.put(rec));

export async function removeSyncFolder(id) {
  await store('readwrite', (s) => s.delete(id));
}

/** 'granted' | 'prompt' | 'denied' */
export async function permissionOf(rec) {
  try {
    if (typeof rec.handle.queryPermission !== 'function') return 'granted';
    return await rec.handle.queryPermission({ mode: 'readwrite' });
  } catch (_) { return 'denied'; }
}

/** Pide el permiso de nuevo. Debe llamarse desde un clic. */
export async function requestPermission(rec) {
  if (typeof rec.handle.requestPermission !== 'function') return 'granted';
  return rec.handle.requestPermission({ mode: 'readwrite' });
}

/**
 * Abre el selector de carpetas y conecta la elegida. Debe llamarse desde un clic.
 * Si se elige la carpeta de la propia extensión (la del repositorio), se usa su subcarpeta «biblioteca».
 */
export async function addSyncFolder() {
  const folders = await listSyncFolders();
  if (folders.length >= MAX_FOLDERS) throw new Error(`puedes conectar hasta ${MAX_FOLDERS} carpetas`);
  let handle = await window.showDirectoryPicker({ id: 'stickers-con-audio', mode: 'readwrite', startIn: 'videos' });
  let note = '';
  if (await exists(handle, 'manifest.json') && !(await exists(handle, INDEX_FILE))) {
    handle = await handle.getDirectoryHandle('biblioteca', { create: true });
    note = 'Es la carpeta de la extensión: los stickers se guardan en su subcarpeta «biblioteca».';
  }
  for (const f of folders) {
    if (await f.handle.isSameEntry(handle)) return { rec: f, existed: true, note };
  }
  const rec = { id: crypto.randomUUID(), name: handle.name, handle, addedAt: Date.now(), syncedIds: [], lastSync: 0, lastError: '', count: 0 };
  await saveRecord(rec);
  return { rec, existed: false, note };
}

// ------------------------------------------------------------------ archivos

async function exists(dir, name) {
  try { await dir.getFileHandle(name); return true; } catch (_) { return false; }
}

async function dirOf(root, path, create) {
  let dir = root;
  const parts = path.split('/');
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create });
  return { dir, name: parts[parts.length - 1] };
}

async function fileAt(root, path) {
  try {
    const { dir, name } = await dirOf(root, path, false);
    return await (await dir.getFileHandle(name)).getFile();
  } catch (_) { return null; }
}

async function writeAt(root, path, data) {
  const { dir, name } = await dirOf(root, path, true);
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(data);
  await w.close();
}

async function removeAt(root, path) {
  try {
    const { dir, name } = await dirOf(root, path, false);
    await dir.removeEntry(name);
  } catch (_) { /* ya no estaba */ }
}

/** Quita las subcarpetas de stickers/ que quedaron vacías (por ejemplo, tras renombrar una carpeta). */
async function pruneEmptyDirs(root) {
  let base;
  try { base = await root.getDirectoryHandle('stickers'); } catch (_) { return; }
  for await (const [name, h] of base.entries()) {
    if (h.kind !== 'directory') continue;
    let empty = true;
    for await (const _ of h.keys()) { empty = false; break; }
    if (empty) { try { await base.removeEntry(name); } catch (_) { /* nada */ } }
  }
}

async function readIndex(root) {
  const f = await fileAt(root, INDEX_FILE);
  if (!f) return null;
  try {
    const m = JSON.parse(await f.text());
    return m && Array.isArray(m.stickers) ? m : null;
  } catch (_) { return null; }
}

const fileLike = (name, file) => ({ name, arrayBuffer: () => file.arrayBuffer() });

// ------------------------------------------------------------------ sincronizar

/**
 * Pone la carpeta al día con Mis stickers.
 * @returns {Promise<{imported:number, written:number, removed:number, total:number, kept:number}>}
 */
async function syncOne(rec, appVersion, onStatus) {
  const root = rec.handle;
  const prev = await readIndex(root);
  const prevEntries = prev ? prev.stickers : [];
  const synced = new Set(rec.syncedIds || []);
  const key = (e) => `${e.webpSha256 || e.webpSha}|${e.oggSha256 || e.oggSha || ''}`;

  // 1) Traer lo que llegó a la carpeta desde otro lado.
  let lib = await listStickers();
  const libIds = new Set(lib.map((x) => x.id));
  const libKeys = new Set(lib.map(key));
  const incoming = prevEntries.filter((e) => !libIds.has(e.id) && !synced.has(e.id) && !libKeys.has(key(e)));
  let imported = 0;
  const kept = [];
  if (incoming.length) {
    onStatus(`Trayendo ${incoming.length} sticker${incoming.length === 1 ? '' : 's'} de «${rec.name}»…`);
    const files = [fileLike(INDEX_FILE, new Blob([JSON.stringify({ ...prev, stickers: incoming })]))];
    const missing = [];
    for (const e of incoming) {
      const w = await fileAt(root, e.webp);
      if (!w) { missing.push(e); continue; }
      files.push(fileLike(e.webp, w));
      if (e.ogg) {
        const a = await fileAt(root, e.ogg);
        if (a) files.push(fileLike(e.ogg, a));
      }
    }
    const res = await importFiles(files);
    imported = res.added + res.duplicates;
    const failedNames = new Set(res.failed.map((f) => f.name));
    // Lo que no se pudo traer se deja como está (ni se borra ni sale del índice).
    for (const e of incoming) if (failedNames.has(e.webp)) kept.push(e);
    lib = await listStickers();
  }

  // 2) Escribir lo que falta o cambió.
  const { files, manifest } = await libraryLayout(appVersion);
  const prevSha = new Map();
  for (const e of prevEntries) {
    prevSha.set(e.webp, e.webpSha256);
    if (e.ogg) prevSha.set(e.ogg, e.oggSha256);
  }
  let written = 0;
  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    const current = await fileAt(root, f.path);
    if (current && current.size === f.blob.size && prevSha.get(f.path) === f.sha) continue;
    onStatus(`Copiando a «${rec.name}»… ${i + 1} de ${files.length}`);
    await writeAt(root, f.path, f.blob);
    written += 1;
  }

  // 3) Borrar los archivos viejos que el índice anterior conocía y ya no corresponden.
  const wanted = new Set(files.map((f) => f.path.toLowerCase()));
  for (const e of kept) { wanted.add(e.webp.toLowerCase()); if (e.ogg) wanted.add(e.ogg.toLowerCase()); }
  let removed = 0;
  for (const e of prevEntries) {
    for (const p of [e.webp, e.ogg]) {
      if (p && !wanted.has(p.toLowerCase()) && /^stickers\//.test(p) && !p.includes('..')) { await removeAt(root, p); removed += 1; }
    }
  }
  if (removed) await pruneEmptyDirs(root);

  // 4) Índice al final: si algo falla antes, la próxima vez se reintenta.
  manifest.stickers.push(...kept);
  manifest.count = manifest.stickers.length;
  manifest.syncedFolder = true;
  const json = JSON.stringify(manifest, null, 2);
  const changedIndex = !prev || written || removed || imported || kept.length
    || JSON.stringify(prev.stickers) !== JSON.stringify(manifest.stickers) || JSON.stringify(prev.folders) !== JSON.stringify(manifest.folders);
  if (changedIndex) await writeAt(root, INDEX_FILE, json);
  if (!(await exists(root, 'LEEME.txt'))) await writeAt(root, 'LEEME.txt', README);

  rec.syncedIds = lib.map((x) => x.id);
  rec.lastSync = Date.now();
  rec.lastError = '';
  rec.count = lib.length;
  await saveRecord(rec);
  return { imported, written, removed, total: lib.length, kept: kept.length };
}

/**
 * Sincroniza todas las carpetas con permiso. Las que no lo tienen se informan en needPermission.
 * Usa un candado para que el panel lateral y la pestaña grande no escriban a la vez.
 */
export async function syncAll({ appVersion = '', onStatus = () => {} } = {}) {
  const run = async () => {
    const results = [];
    for (const rec of await listSyncFolders()) {
      const perm = await permissionOf(rec);
      if (perm !== 'granted') { results.push({ rec, needPermission: true }); continue; }
      try {
        results.push({ rec, ...(await syncOne(rec, appVersion, onStatus)) });
      } catch (err) {
        const gone = err && (err.name === 'NotFoundError' || err.name === 'NotAllowedError');
        rec.lastError = gone ? 'no se encuentra la carpeta o no hay permiso (¿la moviste o la borraste?)' : String((err && err.message) || err);
        await saveRecord(rec);
        results.push({ rec, error: rec.lastError });
      }
    }
    return results;
  };
  return navigator.locks ? navigator.locks.request('stickers-con-audio-carpetas', run) : run();
}
