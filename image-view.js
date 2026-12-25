// Pestaña «Imagen»: pegar, soltar o elegir una imagen, convertirla en sticker normal y enviarla.
import { isImageFile, openImage, createImageSticker } from './lib/image-sticker.js';
import { formatBytes, formatSeconds, safeOutputName, validateStickerMeta } from './lib/validator.js';
import { saveSticker, requestPersistence } from './lib/library.js';

const $ = (id) => document.getElementById(id);

/** @param {object} deps funciones compartidas de app.js */
export function createImageView(deps) {
  const el = {
    drop: $('imgDrop'), input: $('imgInput'), messages: $('imgMessages'), panel: $('imgPanel'), preview: $('imgPreview'),
    fit: $('imgFit'), fill: $('imgFill'), background: $('imgBackground'), backgroundRow: $('imgBackgroundRow'),
    name: $('imgName'), emojis: $('imgEmojis'), info: $('imgInfo'), consent: $('imgConsent'),
    send: $('imgSend'), save: $('imgSave'), download: $('imgDownload'), waMessages: $('imgWaMessages'), savedNote: $('imgSavedNote')
  };
  const st = { file: null, image: null, token: 0, result: null, url: null, savedId: null, saving: false, timer: null };

  const say = (type, text) => deps.setMessages(el.messages, text ? [{ type, text }] : []);

  function clearResult() {
    if (st.url) URL.revokeObjectURL(st.url);
    st.url = null; st.result = null; st.savedId = null;
    el.preview.removeAttribute('src');
    el.download.removeAttribute('href');
    refreshButtons();
  }

  function refreshButtons() {
    el.save.disabled = !st.result || st.saving || !!st.savedId;
    el.save.textContent = st.savedId ? '✓ Guardado en Mis stickers' : '★ Guardar en Mis stickers';
    if (!st.savedId) el.savedNote.textContent = st.result && deps.autoSave() ? 'Al enviarlo se guarda solo.' : '';
    el.download.classList.toggle('hidden', !st.result);
    deps.updateSendButtons();
  }

  async function handleFile(file) {
    if (!isImageFile(file)) {
      say('error', `«${file.name}» no es una imagen. Usa PNG, JPG, WebP o GIF; para videos ve a la pestaña «Con sonido».`);
      return;
    }
    const token = ++st.token;
    clearResult();
    deps.setMessages(el.waMessages, []);
    if (st.image) { st.image.close(); st.image = null; }
    el.panel.classList.add('hidden');
    say('info', 'Abriendo la imagen…');
    let image;
    try {
      image = await openImage(file);
    } catch (err) {
      if (token === st.token) say('error', `No se puede usar esta imagen: ${err.message}.`);
      return;
    }
    if (token !== st.token) { image.close(); return; }
    st.file = file;
    st.image = image;
    // Las imágenes pegadas del portapapeles se llaman siempre «image.png».
    const base = file.name.replace(/\.[^.]+$/, '');
    el.name.value = !base || /^(image|imagen|blob)$/i.test(base) ? 'Sticker de imagen' : base.slice(0, 60);
    el.panel.classList.remove('hidden');
    await convert();
  }

  async function convert() {
    if (!st.image) return;
    const token = ++st.token;
    clearResult();
    const transparent = el.fill.value === 'transparent';
    el.backgroundRow.classList.toggle('hidden', transparent);
    const pack = deps.getPack();
    const meta = validateStickerMeta({ name: pack.name, publisher: pack.publisher, emojisText: el.emojis.value });
    if (!meta.ok) { say('error', meta.errors[0]); return; }
    say('info', 'Creando el sticker…');
    try {
      const out = await createImageSticker(st.image, {
        fit: el.fit.value, transparent, background: el.background.value,
        pack: { id: await deps.getPackId(), name: meta.value.name, publisher: meta.value.publisher, emojis: meta.value.emojis },
        isStale: () => token !== st.token,
        onProgress: (text) => { if (token === st.token) say('info', text); }
      });
      if (token !== st.token) return;
      st.result = { ...out, emojis: meta.value.emojis };
      st.url = URL.createObjectURL(out.webp);
      el.preview.src = st.url;
      el.download.href = st.url;
      el.download.download = safeOutputName(el.name.value, 'webp');
      const i = out.info;
      el.info.textContent = `${i.animated ? `Animado, ${formatSeconds(i.durationMs / 1000)}` : 'Imagen fija'} · ${i.width} × ${i.height} px · ${formatBytes(out.webp.size)} · sin sonido`;
      say(out.truncated ? 'warn' : 'ok', out.truncated
        ? 'Sticker listo. La animación era muy larga: se usaron los primeros 10 segundos.' : 'Sticker listo.');
      refreshButtons();
    } catch (err) {
      if (err.name === 'AbortError' || token !== st.token) return;
      say('error', `No se pudo crear el sticker: ${err.message}.`);
    }
  }

  function convertSoon() {
    clearTimeout(st.timer);
    st.timer = setTimeout(convert, 250);
  }

  async function save(auto) {
    const r = st.result;
    if (!r || st.saving || st.savedId) return;
    st.saving = true;
    refreshButtons();
    try {
      const folderId = await deps.autoFolder();
      const { item, duplicate } = await saveSticker({
        webp: r.webp, ogg: null, name: el.name.value, sourceName: st.file.name, folderId
      });
      if (st.result === r) st.savedId = item.id;
      el.savedNote.textContent = deps.folderNote(item.folderId);
      if (!auto) deps.toast(duplicate ? 'Ese sticker ya estaba en Mis stickers.' : 'Guardado en Mis stickers.', 'ok');
      requestPersistence();
      await deps.renderLibrary();
    } catch (err) {
      deps.toast(`No se pudo guardar: ${err.message || err}`, 'error');
    } finally {
      st.saving = false;
      refreshButtons();
    }
  }

  async function send() {
    const r = st.result;
    if (!r) return;
    const sent = await deps.send({
      webp: r.webp, ogg: null, side: r.info.width, height: r.info.height, animated: r.info.animated, seconds: 0, emojis: r.emojis
    }, el.waMessages);
    // El guardado automático ocurre al enviar, no con cada ajuste, para no llenar la biblioteca de pruebas.
    if (sent && deps.autoSave() && st.result === r) await save(true);
  }

  el.input.addEventListener('change', () => {
    const f = el.input.files && el.input.files[0];
    el.input.value = '';
    if (f) handleFile(f);
  });
  el.drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.input.click(); }
  });
  for (const x of [el.fit, el.fill]) x.addEventListener('change', convert);
  for (const x of [el.background, el.emojis]) x.addEventListener('input', convertSoon);
  el.save.addEventListener('click', () => save(false));
  el.send.addEventListener('click', send);

  return {
    handleFile,
    hasResult: () => !!st.result,
    onDeleted(id) { if (st.savedId === id) { st.savedId = null; refreshButtons(); } }
  };
}
