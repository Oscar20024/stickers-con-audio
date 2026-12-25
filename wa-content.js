// Script de contenido para https://web.whatsapp.com/
// Solo actúa cuando el usuario pulsa «Enviar al chat» en el panel de la extensión.
// No lee mensajes: únicamente comprueba si hay un chat abierto (y su nombre, para mostrarlo
// en el panel) y adjunta el archivo del sticker al chat como si el usuario lo pegara.
(() => {
  if (window.__stickersConAudioWA) return;
  window.__stickersConAudioWA = true;

  const first = (selectors, root = document) => {
    for (const s of selectors) {
      const el = root.querySelector(s);
      if (el) return el;
    }
    return null;
  };

  const getMain = () => document.querySelector('#main');

  const getComposer = (main) => first([
    'footer div[contenteditable="true"][role="textbox"]',
    'footer div[contenteditable="true"]',
    'div[contenteditable="true"][data-tab="10"]'
  ], main);

  const getChatName = (main) => {
    const header = main.querySelector('header');
    if (!header) return '';
    const el = first(['span[dir="auto"][title]', 'span[title]', 'span[dir="auto"]'], header);
    const name = el ? (el.getAttribute('title') || el.textContent || '') : '';
    return name.trim().slice(0, 80);
  };

  const isLoggedIn = () => !!document.querySelector('#side, #pane-side, #main, [data-icon="new-chat-outline"]');

  function status() {
    const main = getMain();
    if (!main) return { ok: true, loggedIn: isLoggedIn(), chatOpen: false, chatName: '' };
    return { ok: true, loggedIn: true, chatOpen: !!getComposer(main), chatName: getChatName(main) };
  }

  // Botones «Enviar» que NO están en la barra normal del chat (es decir, los de la vista previa del adjunto).
  function previewSendButtons() {
    const main = getMain();
    const footer = main ? main.querySelector('footer') : null;
    const candidates = document.querySelectorAll(
      '[data-icon*="send"], [aria-label="Enviar"], [aria-label="Send"], [aria-label="Enviar mensaje"]'
    );
    const out = [];
    for (const c of candidates) {
      if (footer && footer.contains(c)) continue;
      const btn = c.closest('[role="button"], button') || c;
      if (btn.offsetParent === null && getComputedStyle(btn).position !== 'fixed') continue; // invisible
      if (!out.includes(btn)) out.push(btn);
    }
    return out;
  }

  // Elementos que indican una capa de vista previa: videos fuera del chat o diálogos.
  function overlayMarkers() {
    const main = getMain();
    const out = [];
    for (const v of document.querySelectorAll('video')) {
      if (!(main && main.contains(v))) out.push(v);
    }
    for (const d of document.querySelectorAll('[role="dialog"], [data-animate-modal-popup="true"]')) out.push(d);
    return out;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(fn, timeoutMs, stepMs = 120) {
    const t0 = performance.now();
    while (performance.now() - t0 < timeoutMs) {
      const v = fn();
      if (v) return v;
      await sleep(stepMs);
    }
    return null;
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function makeTransfer(file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    return dt;
  }

  function tryPaste(composer, file) {
    composer.focus();
    const evt = new ClipboardEvent('paste', { clipboardData: makeTransfer(file), bubbles: true, cancelable: true });
    composer.dispatchEvent(evt);
  }

  function tryDrop(target, file) {
    const dt = makeTransfer(file);
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
    }
  }

  async function send({ name, mime, b64, autoSend, expectedChat }) {
    const main = getMain();
    if (!main) return { ok: false, code: 'no-chat', message: 'No hay ningún chat abierto en WhatsApp Web.' };
    const composer = getComposer(main);
    if (!composer) return { ok: false, code: 'no-composer', message: 'No encontré la caja de mensaje del chat (¿es un grupo donde no puedes escribir?).' };
    const chatName = getChatName(main);
    if (expectedChat && chatName && expectedChat !== chatName) {
      return { ok: false, code: 'chat-changed', message: `El chat cambió a «${chatName}». Vuelve a pulsar Enviar si es correcto.`, chatName };
    }

    const file = new File([base64ToBytes(b64)], name, { type: mime, lastModified: Date.now() });
    const before = new Set(previewSendButtons());
    const overlaysBefore = new Set(overlayMarkers());
    const newPreviewButton = () => previewSendButtons().find((b) => !before.has(b)) || null;
    // Señal amplia de que se abrió la vista previa (aunque no reconozcamos su botón Enviar).
    const previewOpened = () => newPreviewButton() || overlayMarkers().find((o) => !overlaysBefore.has(o)) || null;

    tryPaste(composer, file);
    let signal = await waitFor(previewOpened, 4000);
    let method = 'paste';
    if (!signal) {
      tryDrop(main, file);
      signal = await waitFor(previewOpened, 4000);
      method = 'drop';
    }
    if (!signal) {
      return { ok: false, code: 'no-preview', message: 'WhatsApp Web no abrió la vista previa del adjunto. Puede que haya cambiado su página: descarga el sticker y arrástralo al chat.', chatName };
    }
    // Da tiempo a que aparezca el botón Enviar de la vista previa.
    const btn = newPreviewButton() || await waitFor(newPreviewButton, 2500);
    if (!btn) {
      return { ok: true, sent: false, method, chatName, message: `Adjunto abierto en «${chatName || 'el chat'}». Pulsa Enviar en WhatsApp.` };
    }
    if (!autoSend) {
      return { ok: true, sent: false, method, chatName, message: `Adjunto listo en «${chatName || 'el chat'}». Revisa la vista previa y pulsa Enviar en WhatsApp.` };
    }
    btn.click();
    const closed = await waitFor(() => !document.body.contains(btn) || btn.offsetParent === null, 6000);
    if (!closed) {
      return { ok: true, sent: false, method, chatName, message: 'Se abrió la vista previa pero no pude confirmar el envío; pulsa Enviar en WhatsApp.' };
    }
    return { ok: true, sent: true, method, chatName, message: `Enviado a «${chatName || 'el chat'}».` };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('SA_')) return false;
    if (msg.type === 'SA_STATUS') {
      sendResponse(status());
      return false;
    }
    if (msg.type === 'SA_SEND') {
      send(msg).then(sendResponse, (err) => sendResponse({ ok: false, code: 'exception', message: String(err && err.message || err) }));
      return true; // respuesta asíncrona
    }
    return false;
  });
})();
