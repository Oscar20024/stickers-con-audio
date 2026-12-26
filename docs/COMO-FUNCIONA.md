# Cómo funciona por dentro

Documentación técnica para mantener la extensión. Para usarla, ver el [README](../README.md).

## Piezas y cómo se comunican

```
 Panel de la extensión (app.html)                 Pestaña web.whatsapp.com
 ───────────────────────────────                  ─────────────────────────────────────
 app.js ── image-view.js                          wa-content.js   (mundo aislado)
        └─ chat-view.js                             · estado del chat por el DOM
        │                                           · adjunta videos (pegar / soltar)
        │  chrome.tabs.sendMessage  ───────────▶
        │
        │  chrome.scripting.executeScript  ────▶  wa-main.js      (mundo MAIN)
        │  (world: "MAIN")                          · window.__stickersConAudioAPI2
        │                                           · usa los módulos internos de WhatsApp
        ▼
 lib/*.js  (todo el procesamiento de imagen, audio y biblioteca ocurre en el panel)
 IndexedDB «stickers-con-audio» (Mis stickers) · chrome.storage.local (ajustes)
```

- `background.js` solo hace que el icono abra el panel lateral.
- `wa-main.js` no se carga siempre: `app.js` (`waMain()`) lo inyecta la primera vez que lo necesita y después llama a sus métodos con `executeScript`.
- Los archivos viajan entre el panel y WhatsApp Web en **base64**.

## Archivos

| Archivo | Función |
|---|---|
| `app.js` | Pestaña «Con sonido», Mis stickers, carpetas, estado de WhatsApp (cada 2,5 s), envío (`sendStickerPayload`, `sendDirect`), `waCall()` para las otras pestañas. |
| `image-view.js` | Pestaña «Imagen». Recibe de `app.js` las funciones compartidas (enviar, guardar, carpeta, avisos). |
| `chat-view.js` | Pestaña «Del chat»: búsqueda, cuadrícula con carga perezosa (`IntersectionObserver`, 4 en paralelo), selección y guardado. |
| `wa-main.js` | API dentro de WhatsApp Web: `status`, `diagnose`, `sendSoundSticker`, `listChatStickers`, `readChatSticker`. |
| `wa-content.js` | Estado del chat por el DOM y envío de videos como adjunto (modo video). |
| `lib/sound-sticker.js` | Video → WebP animado + Ogg/Opus, eligiendo tamaño, fps y calidad para caber en 1 MB. |
| `lib/image-sticker.js` | Imagen → WebP fijo (≤ 100 KB) o animado (GIF/WebP/APNG, ≤ 1 MB, ≤ 10 s). |
| `lib/webp.js` | Contenedor RIFF de WebP: arma WebP animados, lee y escribe el EXIF de WhatsApp, inspecciona WebP fijos y animados. |
| `lib/ogg-opus.js` | Codifica Opus con WebCodecs y lo empaqueta en Ogg. |
| `lib/library.js` | IndexedDB (stickers y carpetas), miniaturas, copia de seguridad `.zip` e importación. |
| `lib/zip.js` | Crear y leer `.zip` sin dependencias. |
| `lib/media.js`, `lib/renderer.js`, `lib/webm-duration.js` | Lectura de videos y audio; render de video corto con MediaRecorder; arreglo de duración de WebM. |
| `lib/validator.js`, `lib/config.js` | Validaciones, formatos, límites y valores por defecto. |

## El sticker de WhatsApp

- Imagen **WebP** (fija o animada), normalmente 512 × 512, **≤ 1 MB** (el servidor rechaza los más grandes). Los fijos conviene dejarlos en ≤ 100 KB.
- **EXIF** con un bloque TIFF y el tag `0x5741` («WA») que guarda un JSON: `sticker-pack-id`, `sticker-pack-name`, `sticker-pack-publisher`, `emojis` y, si tiene sonido, `sound-sha256`.
- **Con sonido**: el audio es un archivo aparte (Ogg/Opus o M4A, ≤ 1 MB) que se sube como `audio`. El WebP solo lleva el SHA-256 del audio en `sound-sha256`; el enlace real está en el mensaje (`stickerAudio`).

## Envío (`sendSoundSticker`)

1. Activa en este navegador las opciones de la cuenta `sound_stickers_*` y apaga `web_media_encrypt_upload_in_worker_enabled` (con la subida en un worker, el envío desde un script inyectado se queda colgado).
2. Si hay audio, lo sube con `WAWebUploadManagerMainThread.encryptAndUpload` (o `WAWebUploadManager`) y arma `stickerAudio`, que se valida con `WAWebSoundStickerUtils.isCompleteStickerAudio`.
3. Crea el mensaje con `new MediaPrep('sticker', …)` (`fullWidth`, `fullHeight`, `isAnimated`, `emojis`) y lo envía con `sendToChat({ chat, options: { stickerAudio } })`.
4. Espera la confirmación (`ack`) hasta 30 s.

## Guardar stickers de un chat

### Listar (`listChatStickers`)

- Toma el chat activo (`WAWebChatCollection.ChatCollection.getActive()`) y recorre `chat.msgs`, quedándose con los mensajes `type === 'sticker'`.
- «Buscar más antiguos» llama a `WAWebChatLoadMessages.loadEarlierMsgs({ chat })` hasta 10 veces, o hasta reunir 12 stickers nuevos, o hasta que `msgLoadState.noEarlierMsgs` indique el inicio.
- Devuelve solo: id del mensaje, hora, hash del archivo, si tiene sonido (y su hash y duración) y si es Lottie. Los mensajes encontrados quedan en un `Map` dentro de la página para pedir sus archivos después.
- Fuerza `sound_stickers_consumption_enabled`: si está apagado en la cuenta, `WAWebStickersParseStickerAudio` descarta el audio de los stickers que llegan.

### Leer archivos (`readChatSticker`)

Imagen, en este orden:
1. Caché en memoria de WhatsApp Web (`WAWebMediaInMemoryBlobCache.InMemoryMediaBlobCache.get(filehash)`) o `mediaBlob.forceToBlob()`.
2. `msg.downloadMedia({ downloadEvenIfExpensive: true, isUserInitiated: true, … })` y otra vez la caché.
3. Descarga y descifrado directos (abajo).

Audio:
1. `WAWebDownloadManager.downloadManager.downloadAndMaybeDecrypt({ directPath, mediaKey, filehash, encFilehash, type: 'audio', … })`, comprobando el SHA-256.
2. Descarga y descifrado directos.

### Descifrado directo

Mismo método que usa WhatsApp para todos sus archivos:

1. Descargar `https://mmg.whatsapp.net` + `directPath`.
2. `HKDF-SHA256(mediaKey, sal = 32 ceros, info, 112 bytes)` con `info` = `"WhatsApp Image Keys"` (stickers) o `"WhatsApp Audio Keys"` (audio). De ahí: IV = bytes 0–16, clave AES = bytes 16–48.
3. Quitar los últimos 10 bytes (firma) y descifrar con AES-256-CBC.
4. Comprobar que el SHA-256 del resultado sea el `filehash` del mensaje. Si no coincide, se descarta.

Un 404 o 410 significa que WhatsApp ya borró el archivo de sus servidores (mensajes muy antiguos).

## Mis stickers (IndexedDB)

Base `stickers-con-audio`, versión 2:
- `stickers` (clave `id`; índices `createdAt` y `webpSha`): `name`, `sourceName`, `createdAt`, `webp`, `ogg` (Blob, Ogg o M4A), `thumb`, `side`, `height`, `animated`, `frameCount`, `durationMs`, `audioSeconds`, `webpBytes`, `oggBytes`, `webpSha`, `oggSha`, `folderId`.
- `folders` (clave `id`): `name`, `emoji`, `createdAt`.

Un sticker es el mismo si coinciden el SHA-256 del WebP y el del audio: no se duplica. Los stickers de la versión 2.3.0 no tienen `height` ni `animated`; el código los trata como cuadrados y animados.

Copia de seguridad: `.zip` con `stickers-con-audio.json` (índice y carpetas), `stickers/<carpeta>/<nombre>_<id>.webp` y su `.ogg` o `.m4a`, y `LEEME.txt`.

## Copia automática en carpetas (`lib/folder-sync.js`)

- La carpeta se elige con `window.showDirectoryPicker({ mode: 'readwrite', startIn: 'videos' })`. El *handle* se guarda en la base IndexedDB `stickers-con-audio-carpetas` (almacén `carpetas`: `id`, `name`, `handle`, `syncedIds`, `lastSync`, `lastError`, `count`).
- Permiso: `handle.queryPermission({ mode: 'readwrite' })`. Si responde `prompt` (Chrome lo vuelve a pedir tras reiniciarse), el botón «Permitir» llama a `requestPermission`, que necesita un clic del usuario.
- `lib/library.js` avisa cada cambio con `onLibraryChange`. `app.js` espera 0,7 s y llama a `syncAll()`, que usa el candado `navigator.locks` «stickers-con-audio-carpetas».
- Por cada carpeta (`syncOne`):
  1. Lee el índice anterior. Las entradas cuyo id no está en Mis stickers, que este equipo nunca copió (`syncedIds`) y cuyo contenido no existe ya (mismo SHA-256) se **importan** con `importFiles`.
  2. Arma el destino con `libraryLayout()` y escribe los archivos cuyo SHA-256 en el índice o cuyo tamaño no coincide.
  3. Borra las rutas del índice anterior que ya no están en el destino (solo dentro de `stickers/`) y las subcarpetas vacías.
  4. Escribe el índice al final, de modo que si algo falla, la próxima vez se reintenta.
- Formato: el mismo que la copia de seguridad `.zip`, así que una carpeta conectada también se puede comprimir e importar.

## Cuando WhatsApp Web se actualiza y algo deja de funcionar

1. En la pestaña «Con sonido», crea cualquier sticker y abre **Diagnóstico de WhatsApp Web → Revisar compatibilidad**. Muestra qué módulos internos faltan (`modules`, `missingRequired`) y la versión de WhatsApp Web. El resultado se copia al portapapeles, sin datos del chat.
2. Busca el nombre nuevo del módulo en el código de WhatsApp Web. Desde la consola de la pestaña de WhatsApp (F12):
   ```js
   // ¿Existe el módulo?
   require('WAWebChatLoadMessages')
   ```
   Los proyectos wppconnect-team/wa-js y whatsapp-web.js suelen adaptarse rápido: sus cambios indican los nombres nuevos.
3. Corrige `wa-main.js`.
4. **Si cambias `wa-main.js`, sube el número de su API** (`__stickersConAudioAPI2` → `…API3`) en `wa-main.js` (dos lugares) y en `app.js` (`waMain`). Si no, una pestaña de WhatsApp Web que ya tenía cargada la versión vieja la seguirá usando hasta recargarla.
5. Recarga la extensión y la pestaña de WhatsApp Web, y anota el cambio en la [bitácora](BITACORA.md).

## Privacidad

- No hay servidores propios ni analíticas: todo pasa en el navegador.
- La pestaña «Del chat» solo pide a la página los datos de los mensajes de sticker; no lee textos ni remitentes.
- La única descarga externa es la del archivo cifrado de un sticker desde `mmg.whatsapp.net`, igual que hace WhatsApp Web.
