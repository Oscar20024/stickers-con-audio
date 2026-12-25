// Se inyecta en el "mundo principal" de https://web.whatsapp.com/ SOLO cuando el panel lo
// necesita (chrome.scripting.executeScript, world: "MAIN"). Usa módulos internos de
// WhatsApp Web para enviar un sticker con sonido: no es una API oficial y puede dejar de
// funcionar con cualquier actualización de WhatsApp.
//
// Formato y flujo documentados públicamente por proyectos como Shirtep/WA-audio-stickers
// (docs/como-funciona.md) y wppconnect-team/wa-js. Implementación propia.
(() => {
  // El número cambia con cada versión de esta API: así una pestaña de WhatsApp que quedó abierta
  // con la versión anterior recibe la nueva sin tener que recargarla.
  if (window.__stickersConAudioAPI2) return;

  const SOUND_PROPS = [
    'sound_stickers_consumption_enabled',
    'sound_stickers_creation_enabled',
    'sound_stickers_audio_playing_enabled'
  ];
  // Con esta opción activa, WhatsApp sube los archivos desde un worker que no responde a
  // scripts inyectados y el envío se queda colgado (documentado en wa-js).
  const FORCE_OFF = ['web_media_encrypt_upload_in_worker_enabled'];

  const MODULES = [
    'WAWebChatCollection', 'WAWebMediaPrep', 'WAWebMediaOpaqueData', 'WAWebUploadManagerMainThread',
    'WAWebUploadManager', 'WAWebCreateMediaUploadMetrics', 'WAWebMmsMediaTypes',
    'WAWebMediaGetUploadOriginForChat', 'WAWebSoundStickerGating', 'WAWebSoundStickerUtils',
    'WAWebABProps', 'WAWebSendMsgResultAction', 'WAWebAck',
    'WAWebChatLoadMessages', 'WAWebDownloadManager', 'WAWebMediaInMemoryBlobCache'
  ];
  const REQUIRED = ['WAWebChatCollection', 'WAWebMediaPrep', 'WAWebMediaOpaqueData', 'WAWebMmsMediaTypes', 'WAWebABProps'];

  // ------------------------------------------------------------ módulos internos
  function hasLoader() {
    return typeof window.importNamespace === 'function' || typeof window.require === 'function';
  }

  function ns(name) {
    try { if (window.ErrorGuard && window.ErrorGuard.skipGuardGlobal) window.ErrorGuard.skipGuardGlobal(true); } catch (_) { /* nada */ }
    if (typeof window.importNamespace === 'function') {
      try { const m = window.importNamespace(name); if (m) return m; } catch (_) { /* probar require */ }
    }
    if (typeof window.require === 'function') {
      const m = window.require(name);
      if (m) return m;
    }
    throw new Error(`módulo interno no disponible: ${name}`);
  }

  function def(name) {
    const m = ns(name);
    return m && m.default !== undefined ? m.default : m;
  }

  function tryNs(name) { try { return ns(name); } catch (_) { return null; } }

  function isReady() {
    try { return !!(hasLoader() && ns('WAWebChatCollection').ChatCollection); } catch (_) { return false; }
  }

  // ------------------------------------------------------------ chats
  function activeChat() {
    try { return ns('WAWebChatCollection').ChatCollection.getActive() || null; } catch (_) { return null; }
  }

  function chatInfo(chat) {
    if (!chat) return null;
    let id = '';
    try { id = String(chat.id && (chat.id._serialized || chat.id)); } catch (_) { /* nada */ }
    let name = '';
    try { name = String(chat.formattedTitle || chat.name || (chat.contact && (chat.contact.name || chat.contact.pushname)) || ''); } catch (_) { /* nada */ }
    let isGroup = false;
    try { isGroup = !!(chat.id && chat.id.isGroup && chat.id.isGroup()); } catch (_) { /* nada */ }
    return { id, name: name.slice(0, 80), isGroup };
  }

  // ------------------------------------------------------------ opciones de la cuenta (solo en este navegador)
  function abValue(AB, p) {
    try { return AB.getABPropConfigValue(p); } catch (e) { return `error: ${e.message}`; }
  }

  let originalAB = null;
  const forcedAB = new Map();
  function forceAB(values) {
    const AB = ns('WAWebABProps');
    if (!originalAB) {
      originalAB = {};
      for (const p of SOUND_PROPS.concat(FORCE_OFF)) originalAB[p] = abValue(AB, p);
    }
    for (const [name, value] of values) forcedAB.set(name, value);
    const orig = AB.getABPropConfigValue;
    if (!orig.__stickersConAudio2) {
      const patched = function (name) {
        return forcedAB.has(name) ? forcedAB.get(name) : orig.apply(this, arguments);
      };
      patched.__stickersConAudio2 = true;
      AB.getABPropConfigValue = patched;
    }
  }

  // Si la cuenta no tiene activos los stickers con sonido, WhatsApp Web descarta el audio al
  // recibir el mensaje. Con esto lo conserva en los que lleguen desde ahora (hasta recargar).
  function keepIncomingSound() {
    try { forceAB([['sound_stickers_consumption_enabled', true]]); } catch (_) { /* nada */ }
  }

  function enableSoundStickers() {
    forceAB(SOUND_PROPS.map((p) => [p, true]).concat(FORCE_OFF.map((p) => [p, false])));
    const G = tryNs('WAWebSoundStickerGating');
    const enabled = () => {
      try { return G.isSoundStickerCreationEnabled() === true && G.isSoundStickerConsumptionEnabled() === true; } catch (_) { return false; }
    };
    if (G && !enabled()) {
      try {
        G.isSoundStickerCreationEnabled = () => true;
        G.isSoundStickerConsumptionEnabled = () => true;
        if ('isSoundStickerPlaybackEnabled' in G) G.isSoundStickerPlaybackEnabled = () => true;
      } catch (_) { /* módulo congelado */ }
    }
    return !G || enabled();
  }

  // ------------------------------------------------------------ utilidades
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  function toB64(v) {
    if (v == null || typeof v === 'string') return v;
    const bytes = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer || v, v.byteOffset || 0, v.byteLength);
    let s = '';
    for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  async function sha256b64(bytes) {
    return toB64(await crypto.subtle.digest('SHA-256', bytes));
  }

  const silentQpl = new Proxy({}, { get: () => () => undefined });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ------------------------------------------------------------ subida del audio
  async function uploadStickerAudio(oggBytes, seconds, chat, mimetype) {
    const blob = new Blob([oggBytes], { type: mimetype });
    const MT = ns('WAWebMmsMediaTypes').MEDIA_TYPES;
    let uploadOrigin = 1;
    try { uploadOrigin = def('WAWebMediaGetUploadOriginForChat')(chat); } catch (_) { /* valor por defecto */ }
    const params = {
      blob, type: MT.AUDIO, signal: new AbortController().signal, uploadQpl: silentQpl,
      uploadOrigin, fileOrigin: undefined, userUploadAttemptCount: 0,
      forwardedFromWeb: false, isViewOnce: false, isHdPhoto: false
    };
    let res = null;
    let via = '';
    const errors = [];
    try {
      const metrics = def('WAWebCreateMediaUploadMetrics')(params);
      res = await def('WAWebUploadManagerMainThread').encryptAndUpload(params, metrics);
      via = 'MainThread';
    } catch (e) {
      errors.push(`MainThread: ${e && e.message}`);
      try {
        res = await def('WAWebUploadManager').encryptAndUpload(params);
        via = 'UploadManager';
      } catch (e2) {
        errors.push(`UploadManager: ${e2 && e2.message}`);
      }
    }
    if (!res) throw new Error(`no se pudo subir el audio (${errors.join(' | ')})`);
    const stickerAudio = {
      deprecatedMms3Url: res.url || undefined,
      directPath: res.directPath,
      mediaKey: toB64(res.mediaKey),
      mediaKeyTimestamp: res.mediaKeyTimestamp,
      filehash: await sha256b64(oggBytes),
      encFilehash: toB64(res.encFilehash),
      size: oggBytes.length,
      mimetype,
      duration: Math.max(1, Math.round(seconds))
    };
    const U = tryNs('WAWebSoundStickerUtils');
    if (U && typeof U.isCompleteStickerAudio === 'function') {
      let complete = false;
      try { complete = U.isCompleteStickerAudio(stickerAudio) === true; } catch (_) { complete = false; }
      if (!complete) throw new Error('WhatsApp no aceptó los datos del audio subido (isCompleteStickerAudio)');
    }
    return { stickerAudio, via };
  }

  // ------------------------------------------------------------ envío del sticker
  async function sendStickerMessage(chat, webpBytes, { side, height, animated, emojis }, stickerAudio) {
    const blob = new Blob([webpBytes], { type: 'image/webp' });
    const Opaque = def('WAWebMediaOpaqueData');
    const MediaPrep = def('WAWebMediaPrep');
    const opaque = await Opaque.createFromData(blob, 'image/webp');
    const data = {
      type: 'sticker', mediaBlob: opaque, mimetype: 'image/webp', size: blob.size,
      fullWidth: side, fullHeight: height || side, isAnimated: animated !== false,
      emojis: Array.isArray(emojis) && emojis.length ? emojis.slice(0, 3).map(String) : [stickerAudio ? '🔊' : '🙂']
    };
    const prep = new MediaPrep('sticker', Promise.resolve(data));
    const options = stickerAudio ? { stickerAudio } : {};
    // Firma actual: sendToChat({ chat, options }). Las versiones antiguas usaban (chat, options).
    const res = prep.sendToChat.length >= 2
      ? await prep.sendToChat(chat, options)
      : await prep.sendToChat({ chat, options });
    let okValue;
    try { okValue = ns('WAWebSendMsgResultAction').SendMsgResult.OK; } catch (_) { okValue = undefined; }
    const result = res && (res.messageSendResult !== undefined ? res.messageSendResult : res);
    if (okValue !== undefined && result !== okValue) throw new Error(`WhatsApp rechazó el envío (${String(result)})`);
    return res && res.msg ? res.msg : null;
  }

  async function waitForAck(msg, timeoutMs) {
    if (!msg) return null;
    let SENT = 1;
    try { SENT = ns('WAWebAck').ACK.SENT; } catch (_) { /* valor por defecto */ }
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const a = msg.ack;
      if (typeof a === 'number' && a >= SENT) return a;
      if (typeof a === 'number' && a < 0) throw new Error(`WhatsApp marcó el mensaje con error (ack ${a})`);
      await sleep(300);
    }
    return typeof msg.ack === 'number' ? msg.ack : null;
  }

  // ------------------------------------------------------------ leer stickers del chat abierto
  const MEDIA_HOST = 'https://mmg.whatsapp.net';
  const MEDIA_INFO = { sticker: 'WhatsApp Image Keys', audio: 'WhatsApp Audio Keys' };
  let found = new Map(); // id del mensaje -> mensaje, solo del último chat revisado
  let foundChatId = '';

  const isWebp = (b) => !!b && b.length > 12
    && String.fromCharCode(b[0], b[1], b[2], b[3]) === 'RIFF' && String.fromCharCode(b[8], b[9], b[10], b[11]) === 'WEBP';

  async function asBytes(v) {
    if (!v) return null;
    if (v instanceof Blob) return new Uint8Array(await v.arrayBuffer());
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return null;
  }

  const msgId = (msg) => String((msg.id && (msg.id._serialized || msg.id)) || '');
  const isLottie = (msg) => !!(msg.isLottie || (msg.mediaData && msg.mediaData.isLottie) || msg.mimetype === 'application/was');

  function stickerMsgs(chat) {
    const c = chat.msgs;
    const all = c ? (c.getModelsArray ? c.getModelsArray() : c.models) : null;
    return { total: all ? all.length : 0, stickers: (all || []).filter((m) => m && m.type === 'sticker') };
  }

  const noEarlier = (chat) => {
    try { return !!chat.msgs.msgLoadState.noEarlierMsgs; } catch (_) { return false; }
  };

  /** Descarga y descifra con la clave que ya trae el mensaje, y comprueba el resultado. */
  async function fetchAndDecrypt(media, kind) {
    if (!media || !media.directPath || !media.mediaKey) throw new Error('el mensaje ya no tiene los datos de descarga');
    const res = await fetch(MEDIA_HOST + media.directPath, { credentials: 'omit' });
    if (res.status === 404 || res.status === 410) throw new Error('WhatsApp ya no guarda ese archivo (es muy antiguo)');
    if (!res.ok) throw new Error(`WhatsApp no entregó el archivo (error ${res.status})`);
    const enc = new Uint8Array(await res.arrayBuffer());
    if (enc.length < 26) throw new Error('el archivo descargado está incompleto');
    const key = await crypto.subtle.importKey('raw', b64ToBytes(media.mediaKey), 'HKDF', false, ['deriveBits']);
    const okm = new Uint8Array(await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode(MEDIA_INFO[kind]) }, key, 112 * 8
    ));
    const aes = await crypto.subtle.importKey('raw', okm.slice(16, 48), 'AES-CBC', false, ['decrypt']);
    // Los últimos 10 bytes son la firma; la integridad se comprueba con el SHA-256 del mensaje.
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: okm.slice(0, 16) }, aes, enc.subarray(0, enc.length - 10)));
    if (media.filehash && await sha256b64(plain) !== media.filehash) throw new Error('el archivo descargado no coincide con el del mensaje');
    return plain;
  }

  /** Archivo del sticker que WhatsApp Web ya tiene en memoria. */
  async function cachedSticker(msg) {
    const tries = [
      () => ns('WAWebMediaInMemoryBlobCache').InMemoryMediaBlobCache.get((msg.mediaObject && msg.mediaObject.filehash) || msg.filehash),
      () => msg.mediaData.mediaBlob.forceToBlob(),
      () => msg.mediaObject.mediaBlob.forceToBlob()
    ];
    for (const t of tries) {
      try {
        const bytes = await asBytes(t());
        if (isWebp(bytes)) return bytes;
      } catch (_) { /* siguiente */ }
    }
    return null;
  }

  async function stickerImage(msg) {
    if (isLottie(msg)) throw new Error('es un sticker especial de WhatsApp (formato Lottie) que no se puede guardar');
    let bytes = await cachedSticker(msg);
    if (bytes) return bytes;
    try {
      await Promise.race([
        msg.downloadMedia({ downloadEvenIfExpensive: true, rmrReason: 1, isUserInitiated: true }),
        sleep(15000)
      ]);
      bytes = await cachedSticker(msg);
    } catch (_) { /* se intenta la descarga directa */ }
    if (bytes) return bytes;
    bytes = await fetchAndDecrypt({ directPath: msg.directPath, mediaKey: msg.mediaKey, filehash: msg.filehash }, 'sticker');
    if (!isWebp(bytes)) throw new Error('el formato de este sticker no es compatible');
    return bytes;
  }

  async function stickerSound(audio) {
    try {
      const out = await Promise.race([
        ns('WAWebDownloadManager').downloadManager.downloadAndMaybeDecrypt({
          directPath: audio.directPath, encFilehash: audio.encFilehash, filehash: audio.filehash,
          mediaKey: audio.mediaKey, mediaKeyTimestamp: audio.mediaKeyTimestamp,
          type: ns('WAWebMmsMediaTypes').MEDIA_TYPES.AUDIO, mimetype: audio.mimetype,
          signal: new AbortController().signal, userDownloadAttemptCount: 0, downloadQpl: silentQpl
        }),
        sleep(15000)
      ]);
      const bytes = await asBytes(out);
      if (bytes && bytes.length && (!audio.filehash || await sha256b64(bytes) === audio.filehash)) return bytes;
    } catch (_) { /* se intenta la descarga directa */ }
    return fetchAndDecrypt(audio, 'audio');
  }

  // ------------------------------------------------------------ API para el panel
  const api = {
    version: 2,

    /**
     * Stickers del chat abierto. Con loadOlder pide a WhatsApp mensajes anteriores, igual que al
     * desplazarse hacia arriba. No devuelve texto de mensajes ni quién envió cada sticker.
     */
    async listChatStickers({ loadOlder, expectedChatId } = {}) {
      try {
        if (!isReady()) return { ok: false, code: 'not-ready', message: 'WhatsApp Web todavía no terminó de cargar (o la sesión no está iniciada).' };
        const chat = activeChat();
        if (!chat) return { ok: false, code: 'no-chat', message: 'No hay ningún chat abierto en WhatsApp Web.' };
        const info = chatInfo(chat);
        if (expectedChatId && info.id !== expectedChatId) {
          return { ok: false, code: 'chat-changed', message: `El chat abierto cambió a «${info.name}». Vuelve a buscar.`, chat: info };
        }
        keepIncomingSound();
        const before = stickerMsgs(chat);
        let loadError = null;
        if (loadOlder) {
          // Hasta 10 tandas por clic, o hasta reunir unos cuantos stickers nuevos.
          for (let i = 0; i < 10 && !noEarlier(chat); i += 1) {
            const n = stickerMsgs(chat).total;
            try {
              await Promise.race([ns('WAWebChatLoadMessages').loadEarlierMsgs({ chat }), sleep(12000)]);
            } catch (e) { loadError = String((e && e.message) || e); break; }
            const now = stickerMsgs(chat);
            if (now.total === n || now.stickers.length - before.stickers.length >= 12) break;
          }
        }
        const { total, stickers } = stickerMsgs(chat);
        if (foundChatId !== info.id) { found = new Map(); foundChatId = info.id; }
        const items = [];
        for (const m of stickers) {
          const id = msgId(m);
          if (!id) continue;
          found.set(id, m);
          const audio = m.stickerAudio || null;
          items.push({
            id, t: m.t || 0, hash: m.filehash || (m.mediaData && m.mediaData.filehash) || '',
            hasAudio: !!audio, audioHash: (audio && audio.filehash) || '', seconds: (audio && audio.duration) || 0,
            lottie: isLottie(m)
          });
        }
        return { ok: true, chat: info, items, scanned: total, loadedNow: total - before.total, reachedStart: noEarlier(chat), loadError };
      } catch (e) {
        return { ok: false, code: 'exception', message: String((e && e.message) || e) };
      }
    },

    /** Archivos de un sticker de la última búsqueda. El audio solo se descarga si se pide. */
    async readChatSticker({ id, withImage, withAudio }) {
      try {
        const msg = found.get(id);
        if (!msg) return { ok: false, code: 'gone', message: 'ese sticker ya no está en la búsqueda; vuelve a buscar' };
        const out = { ok: true, webpB64: withImage ? toB64(await stickerImage(msg)) : null, oggB64: null, audioError: null };
        if (withAudio && msg.stickerAudio) {
          try { out.oggB64 = toB64(await stickerSound(msg.stickerAudio)); } catch (e) { out.audioError = String((e && e.message) || e); }
        }
        return out;
      } catch (e) {
        return { ok: false, code: 'exception', message: String((e && e.message) || e) };
      }
    },

    status() {
      const ready = isReady();
      const chat = ready ? chatInfo(activeChat()) : null;
      let waVersion = null;
      try { waVersion = (window.Debug && window.Debug.VERSION) || null; } catch (_) { /* nada */ }
      return { ok: true, loader: hasLoader(), ready, chat, waVersion };
    },

    diagnose() {
      const modules = {};
      for (const m of MODULES) modules[m] = tryNs(m) ? 'ok' : 'falta';
      let ab = {};
      try {
        const AB = ns('WAWebABProps');
        for (const p of SOUND_PROPS.concat(FORCE_OFF)) ab[p] = abValue(AB, p);
      } catch (e) { ab = { error: e.message }; }
      return { ...api.status(), modules, abOriginal: originalAB, abNow: ab, missingRequired: REQUIRED.filter((m) => modules[m] !== 'ok') };
    },

    /** Envía un sticker fijo o animado, con o sin sonido. */
    async sendSoundSticker({ webpB64, oggB64, audioMime, seconds, side, height, animated, expectedChatId, emojis }) {
      try {
        if (!isReady()) return { ok: false, code: 'not-ready', message: 'WhatsApp Web todavía no terminó de cargar (o la sesión no está iniciada).' };
        const missing = REQUIRED.filter((m) => !tryNs(m));
        if (missing.length) return { ok: false, code: 'modules', message: `WhatsApp Web cambió: faltan módulos internos (${missing.join(', ')}).` };
        const chat = activeChat();
        if (!chat) return { ok: false, code: 'no-chat', message: 'No hay ningún chat abierto en WhatsApp Web.' };
        const info = chatInfo(chat);
        if (expectedChatId && info.id !== expectedChatId) {
          return { ok: false, code: 'chat-changed', message: `El chat abierto cambió a «${info.name}». Revisa y vuelve a pulsar Enviar.`, chat: info };
        }
        const gating = enableSoundStickers();
        const webp = b64ToBytes(webpB64);
        let stickerAudio = null;
        let via = null;
        if (oggB64) {
          const up = await uploadStickerAudio(b64ToBytes(oggB64), seconds, chat, audioMime || 'audio/ogg; codecs=opus');
          stickerAudio = up.stickerAudio;
          via = up.via;
        }
        const msg = await sendStickerMessage(chat, webp, { side, height, animated, emojis }, stickerAudio);
        let ack = null;
        try { ack = await waitForAck(msg, 30000); } catch (e) { return { ok: false, code: 'ack', message: e.message, chat: info }; }
        let hasAudio = null;
        try { hasAudio = !!(msg && (msg.stickerAudio || (msg.attributes && msg.attributes.stickerAudio))); } catch (_) { /* nada */ }
        return { ok: true, chat: info, ack, uploadVia: via, gating, msgHasAudio: hasAudio };
      } catch (e) {
        return { ok: false, code: 'exception', message: String((e && e.message) || e) };
      }
    }
  };

  Object.defineProperty(window, '__stickersConAudioAPI2', { value: Object.freeze(api), configurable: false, enumerable: false });
})();
