# Bitácora del proyecto

Registro de lo que se ha avanzado, las decisiones tomadas y lo que queda pendiente. Lo más reciente va arriba.

Formato de cada entrada: fecha, versión, qué se hizo, cómo se probó y qué falta.

---

## 2026-12-25 · v2.4.0 — Stickers normales desde imágenes y guardar stickers de los chats

### Qué se pidió

1. Poder crear stickers **normales, sin sonido**, a partir de una imagen de la PC (pegándola, arrastrándola o eligiéndola) y mandarlos al chat.
2. Poder **extraer los stickers de los chats y grupos** en los que estoy, tanto normales como con sonido, y guardarlos en la biblioteca «Mis stickers».

### Qué se hizo

**Pestaña nueva «Imagen»** (`image-view.js`, `lib/image-sticker.js`)
- Acepta imagen pegada con Ctrl+V, arrastrada o elegida con el explorador. Si se pega o se suelta una imagen estando en otra pestaña, se abre sola en «Imagen»; los videos siguen yendo a «Con sonido».
- Imagen fija → WebP fijo de 512 × 512, buscando la mejor calidad que quede en ≤ 100 KB (peso recomendado por WhatsApp).
- GIF / WebP / PNG animado → WebP animado (con `ImageDecoder`), máximo 10 s, cuadros de al menos 50 ms, ≤ 1 MB (baja tamaño o calidad si no cabe).
- Opciones: imagen completa o recortada al centro, fondo transparente o de color, nombre y emojis.
- El nombre del paquete y el autor se toman de los «Datos del sticker» de la pestaña «Con sonido».
- Se guarda en Mis stickers al enviarlo (si el guardado automático está activo) o con el botón «Guardar». No se guarda con cada ajuste para no llenar la biblioteca de pruebas.

**Pestaña nueva «Del chat»** (`chat-view.js`, `wa-main.js`)
- «Buscar stickers en este chat» lista los stickers de los mensajes ya cargados del chat abierto; «Buscar más antiguos» pide a WhatsApp mensajes anteriores (como al desplazarse hacia arriba), hasta 10 tandas por clic.
- Los stickers repetidos se muestran una sola vez. Se puede filtrar (todos / con sonido / sin sonido), seleccionar todos, escuchar los que tienen sonido (🔊) y elegir la carpeta de destino.
- Las imágenes se cargan a medida que aparecen en pantalla (4 a la vez); el audio solo se descarga al escuchar o guardar.
- Los que ya están en Mis stickers aparecen como «✓ Guardado».
- No se lee el texto de los mensajes ni quién envió cada sticker.
- Casos que avisa: sticker que tenía sonido pero WhatsApp Web lo descartó al recibirlo; archivo que WhatsApp ya no guarda (muy antiguo); sticker especial de WhatsApp (Lottie); cambio de chat a mitad de la búsqueda.

**Cambios en lo que ya existía**
- La pestaña «Crear» pasó a llamarse **«Con sonido»**.
- `wa-main.js`: el envío ahora acepta stickers **fijos** (`isAnimated: false`), de cualquier alto (no solo cuadrados) y audio en **M4A** además de Ogg. La API se renombró a `__stickersConAudioAPI2` para que una pestaña de WhatsApp abierta con la versión anterior reciba la nueva sin recargar.
- `lib/webp.js`: lee WebP fijos (VP8 y VP8L sin cabecera VP8X), tolera EXIF dañados o con el prefijo `Exif\0\0`, y puede añadir EXIF a un WebP simple.
- `lib/library.js`: guarda si el sticker es animado y su alto; acepta audio M4A (lo detecta por su contenido); la copia de seguridad y la importación aceptan `.m4a` y WebP fijos; las miniaturas respetan la proporción.
- Mis stickers muestra «imagen fija» o «animado, X s» y descarga el audio con su extensión real.
- Versión 2.3.0 → **2.4.0**; nueva descripción de la extensión.

### Cómo se investigó

- Se leyó el código actual de WhatsApp Web (sin iniciar sesión, desde los scripts que descarga la página) para confirmar los módulos: `WAWebChatLoadMessages.loadEarlierMsgs`, `WAWebDownloadManager.downloadAndMaybeDecrypt`, `WAWebMediaInMemoryBlobCache`, `WAWebSoundStickerUtils`, `WAWebSoundStickerGating` y `WAWebStickersParseStickerAudio`.
- Hallazgo clave: al recibir, `WAWebStickersParseStickerAudio` descarta el audio del sticker si `sound_stickers_consumption_enabled` está apagado en la cuenta. Por eso la extensión fuerza esa opción en el navegador al buscar en un chat.
- Referencias: wppconnect-team/wa-js (`downloadMedia`, `getMessages`), pedroslopez/whatsapp-web.js (`resolveMediaBlob`) y Shirtep/WA-audio-stickers (`docs/como-funciona.md`). Implementación propia.

### Cómo se probó

En un Chrome real con la extensión cargada y un **WhatsApp Web simulado** (`dev/pruebas/`), con stickers cifrados igual que los de WhatsApp:
- Imagen: foto JPG grande, PNG con transparencia, GIF animado, imagen pegada del portapapeles, archivo que no es imagen y archivo dañado.
- Del chat: 9 mensajes de sticker (animados, fijos, con sonido Ogg y M4A, con EXIF de paquete, repetido, Lottie, archivo caducado, con sonido descartado), búsqueda de más antiguos hasta el inicio, escuchar, filtrar, seleccionar todos y guardar.
- Envío desde Mis stickers de cada tipo (fijo, animado, con y sin sonido, 512 × 300), edición de datos, copia de seguridad y restauración completa (7 de 7, audio incluido).
- Biblioteca de la versión 2.3.0 (sin los campos nuevos): se muestra y se envía bien.
- Regresión: crear y enviar un sticker con sonido desde un video sigue igual.
- Panel lateral estrecho (380 px): sin desbordes.

**Falta probarlo con WhatsApp Web real** (no se tuvo acceso a la cuenta).

### Pendiente / ideas

- [ ] Probar en WhatsApp Web real: enviar un sticker de imagen, guardar stickers de un grupo con stickers con sonido.
- [ ] Si algo falla, usar «Diagnóstico de WhatsApp Web» (pestaña Con sonido → resultado) y anotar aquí el mensaje.
- [ ] Idea: guardar también los stickers de «Recientes» y «Favoritos» de WhatsApp Web.
- [ ] Idea: quitar el fondo de una imagen antes de convertirla en sticker.

---

## 2026-12-15 · v2.3.0 — Versión base

Punto de partida del repositorio (fecha de los archivos de esa versión). Respaldo local: `respaldo-version-2.3.0.zip` (no se sube a GitHub).

Lo que ya hacía:
- **Crear sticker con sonido** desde un video: fragmento de hasta 30 s con forma de onda, encuadre (recortar, ajustar con fondo, proporción original), tamaño 256–512 px, 10–25 fps, fondo transparente.
- Audio original del video, de otro archivo o sin audio; volumen, entrada y salida suaves, limitador.
- WebP animado ≤ 1 MB (busca solo el tamaño, fps y calidad que caben) + audio Ogg/Opus mono 48 kHz codificado con WebCodecs, enlazados con `sound-sha256` en el EXIF.
- Verificación del resultado (decodifica imagen y audio, comprueba el enlace).
- Datos del sticker en el EXIF: nombre del paquete, autor y 1 a 3 emojis.
- Modo alternativo: **video corto con sonido** MP4 (H.264) o WebM (VP9) con límite de peso.
- **Envío** al chat abierto en WhatsApp Web con las funciones internas (subida del audio con `encryptAndUpload` y envío con `MediaPrep.sendToChat` con `stickerAudio`); los videos se adjuntan como si se pegaran.
- **Mis stickers**: biblioteca en IndexedDB con carpetas (arrastrar para mover), búsqueda, renombrar, editar datos, enviar, descargar, eliminar, guardado automático en una carpeta elegida.
- **Copia de seguridad** `.zip` (con las carpetas) e importación de `.zip`, `.webp` y `.ogg`; aviso de stickers sin copia.
- Diagnóstico de compatibilidad con WhatsApp Web.
- Panel lateral de Chrome y modo «Abrir grande».

---

## Plantilla para nuevas entradas

```markdown
## AAAA-MM-DD · vX.Y.Z — Título corto

### Qué se pidió
### Qué se hizo
### Cómo se probó
### Pendiente / ideas
```

Al publicar una versión nueva: subir el número en `manifest.json`, añadir la entrada aquí, hacer commit y crear la etiqueta (`git tag vX.Y.Z`). Ver [COMANDOS.md](COMANDOS.md).
