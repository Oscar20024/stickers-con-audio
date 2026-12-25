// Pestaña «Del chat»: muestra los stickers del chat o grupo abierto en WhatsApp Web y guarda
// los elegidos (con su sonido, si lo tienen) en Mis stickers.
import { inspectAnimatedWebp } from './lib/webp.js';
import { saveSticker, listStickers, requestPersistence, stickerAudioMime } from './lib/library.js';

const $ = (id) => document.getElementById(id);
const PARALLEL = 4;

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** @param {object} deps funciones compartidas de app.js */
export function createChatView(deps) {
  const el = {
    dot: $('chatDot'), status: $('chatStatus'), find: $('chatFind'), older: $('chatOlder'), messages: $('chatMessages'),
    tools: $('chatTools'), filter: $('chatFilter'), all: $('chatAll'), folder: $('chatFolder'), save: $('chatSave'),
    grid: $('chatGrid'), audio: $('chatAudio')
  };
  // items: uno por sticker distinto { key, id, hash, hasAudio, audioHash, webp, sound, meta, error, saved, selected, url, node }
  const st = { chat: null, items: new Map(), busy: false, queue: [], running: 0, run: 0, reachedStart: false, soundUrl: null };

  const observer = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      observer.unobserve(e.target);
      const item = st.items.get(e.target.dataset.key);
      if (item && !item.webp && !item.error) { st.queue.push(item); pump(); }
    }
  }, { rootMargin: '300px' });

  const say = (msgs) => deps.setMessages(el.messages, msgs);

  function reset() {
    st.run += 1;
    observer.disconnect();
    for (const it of st.items.values()) if (it.url) URL.revokeObjectURL(it.url);
    st.items.clear();
    st.queue = [];
    st.chat = null;
    st.reachedStart = false;
    el.grid.replaceChildren();
    refresh();
  }

  const visible = () => [...st.items.values()].filter((it) => (
    el.filter.value === 'sound' ? it.hasAudio : el.filter.value === 'silent' ? !it.hasAudio : true
  ));
  const selectable = (it) => !it.saved && !it.error;

  function refresh() {
    const wa = deps.waStatus();
    const open = !!(wa && wa.chatOpen && wa.mainReady);
    el.find.disabled = st.busy || !open;
    el.older.disabled = st.busy || !open;
    el.older.classList.toggle('hidden', !st.chat || st.reachedStart);
    el.tools.classList.toggle('hidden', !st.items.size);
    const shown = visible();
    const chosen = [...st.items.values()].filter((it) => it.selected);
    el.save.disabled = st.busy || !chosen.length;
    el.save.textContent = chosen.length ? `★ Guardar ${plural(chosen.length, 'sticker', 'stickers')}` : '★ Guardar en Mis stickers';
    const free = shown.filter(selectable);
    el.all.disabled = st.busy || !free.length;
    el.all.textContent = free.length && free.every((it) => it.selected) ? 'Quitar selección' : 'Seleccionar todos';
    for (const it of st.items.values()) paint(it, shown.includes(it));
  }

  function paint(it, show) {
    const n = it.node;
    it.box.classList.toggle('hidden', !show);
    n.classList.toggle('selected', it.selected);
    n.classList.toggle('saved', it.saved);
    n.classList.toggle('failed', !!it.error);
    n.setAttribute('aria-pressed', String(it.selected));
    n.disabled = st.busy || !!it.error || it.saved;
    it.caption.textContent = it.error ? 'No disponible' : it.saved ? '✓ Guardado' : it.selected ? '✓ Elegido' : it.webp ? 'Elegir' : 'Cargando…';
    n.title = it.error ? `No se puede guardar: ${it.error}` : it.saved ? 'Ya está en Mis stickers'
      : it.lostSound ? 'Este sticker tenía sonido, pero WhatsApp Web no lo conservó: se guarda sin sonido' : '';
  }

  function addItem(raw, saved) {
    const key = `${raw.hash || raw.id}|${raw.audioHash}`;
    const known = st.items.get(key);
    if (known) {
      known.id = raw.id;
      if (known.error && !raw.lottie) { known.error = null; observer.observe(known.box); } // reintenta los que fallaron
      return false;
    }
    const box = document.createElement('div');
    box.className = 'chat-item';
    box.dataset.key = key;
    box.setAttribute('role', 'listitem');
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'lib-item';
    const img = document.createElement('img');
    img.alt = raw.hasAudio ? 'Sticker con sonido' : 'Sticker';
    const caption = document.createElement('span');
    caption.className = 'lib-cap';
    node.append(img, caption);
    box.append(node);
    const it = { ...raw, key, node, box, img, caption, webp: null, meta: null, url: null, selected: false, error: raw.lottie ? 'formato especial de WhatsApp' : null, saved: saved.has(key) };
    if (raw.hasAudio) {
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'chat-play';
      play.textContent = '🔊';
      play.title = 'Escuchar';
      play.setAttribute('aria-label', 'Escuchar el sticker');
      play.addEventListener('click', () => playSound(it, play));
      box.append(play);
    }
    node.addEventListener('click', () => { it.selected = !it.selected; refresh(); });
    st.items.set(key, it);
    el.grid.append(box);
    if (!it.error) observer.observe(box);
    return true;
  }

  /** Trae la imagen (y el sonido, si se pide) desde WhatsApp Web. */
  async function load(it, withAudio) {
    if (it.webp && (!withAudio || !it.hasAudio || it.sound)) return;
    const res = await deps.waCall('readChatSticker', { id: it.id, withImage: !it.webp, withAudio: !!withAudio && it.hasAudio });
    if (!res || !res.ok) throw new Error((res && res.message) || 'WhatsApp Web no respondió');
    if (!it.webp) {
      const bytes = b64ToBytes(res.webpB64);
      it.meta = inspectAnimatedWebp(bytes).exifMeta || {};
      it.lostSound = !it.hasAudio && !!it.meta['sound-sha256'];
      it.webp = new Blob([bytes], { type: 'image/webp' });
      it.url = URL.createObjectURL(it.webp);
      it.img.src = it.url;
    }
    if (res.oggB64) {
      const bytes = b64ToBytes(res.oggB64);
      it.sound = new Blob([bytes], { type: stickerAudioMime(bytes) });
    }
    if (withAudio && it.hasAudio && !it.sound) throw new Error(`no se pudo descargar el sonido: ${res.audioError || 'motivo desconocido'}`);
  }

  function pump() {
    while (st.running < PARALLEL && st.queue.length) {
      const it = st.queue.shift();
      const run = st.run;
      st.running += 1;
      load(it, false)
        .catch((err) => { it.error = err.message; it.selected = false; })
        .finally(() => { st.running -= 1; if (run === st.run) refresh(); pump(); });
    }
  }

  async function playSound(it, button) {
    button.disabled = true;
    try {
      await load(it, true);
      if (st.soundUrl) URL.revokeObjectURL(st.soundUrl);
      st.soundUrl = URL.createObjectURL(it.sound);
      it.img.src = '';
      it.img.src = it.url;
      el.audio.src = st.soundUrl;
      await el.audio.play();
    } catch (err) {
      deps.toast(`No se pudo escuchar: ${err.message}`, 'error');
    } finally { button.disabled = false; }
  }

  async function savedKeys() {
    return new Set((await listStickers()).map((x) => `${x.webpSha}|${x.oggSha || ''}`));
  }

  async function search(loadOlder) {
    if (st.busy) return;
    st.busy = true;
    refresh();
    say([{ type: 'info', text: loadOlder ? 'Pidiendo mensajes más antiguos a WhatsApp…' : 'Buscando stickers en el chat…' }]);
    try {
      const res = await deps.waCall('listChatStickers', { loadOlder, expectedChatId: loadOlder && st.chat ? st.chat.id : null });
      if (!res || !res.ok) throw new Error((res && res.message) || 'WhatsApp Web no respondió.');
      if (!st.chat || st.chat.id !== res.chat.id) reset();
      st.chat = res.chat;
      st.reachedStart = res.reachedStart;
      const saved = await savedKeys();
      let added = 0;
      for (const raw of [...res.items].sort((a, b) => b.t - a.t)) if (addItem(raw, saved)) added += 1;
      const total = st.items.size;
      const sound = [...st.items.values()].filter((x) => x.hasAudio).length;
      const msgs = [];
      if (total) {
        msgs.push({ type: 'ok', text: `«${res.chat.name}»: ${plural(total, 'sticker distinto', 'stickers distintos')}, ${sound} con sonido${loadOlder ? ` (${plural(added, 'nuevo', 'nuevos')})` : ''}. Se revisaron ${plural(res.scanned, 'mensaje', 'mensajes')}.` });
      } else {
        msgs.push({ type: 'warn', text: `No hay stickers en ${res.scanned === 1 ? 'el mensaje cargado' : `los ${res.scanned} mensajes cargados`} de «${res.chat.name}».${res.reachedStart ? '' : ' Pulsa «Buscar más antiguos».'}` });
      }
      if (loadOlder && res.loadError) msgs.push({ type: 'warn', text: `WhatsApp no entregó más mensajes: ${res.loadError}.` });
      else if (loadOlder && !added && !res.reachedStart) msgs.push({ type: 'info', text: 'Esta tanda no trajo stickers nuevos; puedes volver a pulsar para seguir hacia atrás.' });
      if (res.reachedStart) msgs.push({ type: 'info', text: 'Llegaste al inicio de los mensajes disponibles en WhatsApp Web.' });
      say(msgs);
    } catch (err) {
      say([{ type: 'error', text: `No se pudo buscar: ${err.message || err}` }]);
    } finally {
      st.busy = false;
      refresh();
    }
  }

  function toggleAll() {
    const free = visible().filter(selectable);
    const on = !free.every((it) => it.selected);
    for (const it of free) it.selected = on;
    refresh();
  }

  async function saveSelected() {
    const chosen = [...st.items.values()].filter((it) => it.selected);
    if (!chosen.length || st.busy) return;
    st.busy = true;
    refresh();
    const chatName = st.chat ? st.chat.name : '';
    const failed = [];
    let added = 0;
    let duplicates = 0;
    let lost = 0;
    for (let i = 0; i < chosen.length; i += 1) {
      const it = chosen[i];
      say([{ type: 'info', text: `Guardando ${i + 1} de ${chosen.length}…` }]);
      try {
        await load(it, true);
        const { duplicate } = await saveSticker({
          webp: it.webp, ogg: it.sound || null,
          name: it.meta['sticker-pack-name'] || `Sticker de ${chatName || 'WhatsApp'}`,
          sourceName: chatName ? `Chat «${chatName}»` : 'Chat de WhatsApp',
          folderId: el.folder.value || null
        });
        it.saved = true;
        it.selected = false;
        if (duplicate) duplicates += 1; else added += 1;
        if (it.lostSound) lost += 1;
      } catch (err) { failed.push(err.message || String(err)); }
    }
    const msgs = [];
    if (added) msgs.push({ type: 'ok', text: `${plural(added, 'sticker guardado', 'stickers guardados')} en Mis stickers.` });
    if (duplicates) msgs.push({ type: 'info', text: `${plural(duplicates, 'ya estaba guardado', 'ya estaban guardados')}.` });
    if (lost) msgs.push({ type: 'warn', text: `${plural(lost, 'tenía', 'tenían')} sonido que WhatsApp Web no conservó al recibirlo; se guardó solo la imagen.` });
    if (failed.length) msgs.push({ type: 'error', text: `${plural(failed.length, 'no se pudo guardar', 'no se pudieron guardar')} (${[...new Set(failed)].slice(0, 2).join('; ')}). Siguen elegidos para reintentar.` });
    say(msgs);
    st.busy = false;
    if (added) requestPersistence();
    await deps.renderLibrary();
    refresh();
  }

  /** Vuelve a marcar qué stickers siguen guardados (por si se eliminó alguno en la biblioteca). */
  async function onShow() {
    if (!st.items.size) { refresh(); return; }
    const saved = await savedKeys();
    for (const it of st.items.values()) it.saved = saved.has(it.key);
    refresh();
  }

  function onWaStatus(kind, text) {
    el.dot.className = `wa-dot ${kind}`;
    const wa = deps.waStatus();
    const changed = st.chat && wa && wa.chatOpen && wa.chatId && wa.chatId !== st.chat.id;
    el.status.textContent = changed ? `${text}. Abajo siguen los de «${st.chat.name}»; pulsa Buscar para cambiar.` : text;
    if (!st.busy) refresh();
  }

  el.find.addEventListener('click', () => search(false));
  el.older.addEventListener('click', () => search(true));
  el.filter.addEventListener('change', refresh);
  el.all.addEventListener('click', toggleAll);
  el.save.addEventListener('click', saveSelected);

  return { onShow, onWaStatus };
}
