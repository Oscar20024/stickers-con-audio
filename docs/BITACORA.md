# Bitácora del proyecto

Registro de lo que se ha avanzado, las decisiones tomadas y lo que queda pendiente. Lo más reciente va arriba.

Formato de cada entrada: fecha, versión, qué se hizo, cómo se probó y qué falta.

---

## 2026-12-25 · v2.5.0 — Copia automática de Mis stickers en carpetas (PC, Git o la nube)

### Qué se pidió

Que cada sticker que se guarde (con o sin sonido) se guarde también, de forma automática y siempre conectada, en una carpeta de Videos para poder hacerle commit y subirlo al repositorio, o en una carpeta en la nube como Drive.

### Situación antes

Los stickers solo vivían dentro de Chrome (IndexedDB de la extensión), en un formato interno que no se puede llevar a Git. La única salida era la copia de seguridad `.zip` manual.

### Qué se hizo

- **`lib/folder-sync.js` (nuevo):** conecta carpetas con la API File System Access de Chrome (`showDirectoryPicker`). El acceso a cada carpeta (el *handle*) se guarda en otra base IndexedDB (`stickers-con-audio-carpetas`), así que la conexión sobrevive a cerrar el navegador.
- **Formato en la carpeta:** el mismo de la copia `.zip` (índice `stickers-con-audio.json` + `stickers/<carpeta>/<nombre>_<id>.webp` y su `.ogg`/`.m4a` + `LEEME.txt`). Se puede importar desde cualquier versión.
- **Sincronización:**
  - escribe solo lo que cambió (compara el SHA-256 del índice y el tamaño del archivo);
  - borra solo archivos que figuran en el índice anterior y ya no corresponden (renombrados, movidos o eliminados aquí);
  - trae a Mis stickers lo que llegó a la carpeta desde otro lado y este equipo nunca copió (git pull, Drive, otra PC), conservando su id;
  - recuerda qué stickers copió este equipo (`syncedIds`) para distinguir «lo eliminé yo» de «llegó de otra PC».
- **Cuándo sincroniza:** después de cualquier cambio en la biblioteca (`onLibraryChange` en `lib/library.js`, con 0,7 s de espera para juntar cambios), al abrir la extensión, al volver al panel (como mucho una vez por minuto) y con «⟳ Sincronizar ahora». Un candado (`navigator.locks`) evita que el panel lateral y la pestaña grande escriban a la vez.
- **Interfaz (Mis stickers → «Copia automática en una carpeta»):** conectar (hasta 3 carpetas), estado de cada una («al día · N stickers · hace X»), **Permitir** si Chrome pide el permiso de nuevo, **Reintentar** si hubo un error, **Desconectar** (no borra los archivos). Si se guarda un sticker y falta el permiso, avisa una vez.
- Si se elige la carpeta de la extensión (tiene `manifest.json`), usa su subcarpeta `biblioteca/`.
- **Nombres seguros:** `fileSafe()` quita los `_`, `.` y `-` iniciales (Chrome no carga una extensión con archivos que empiecen con `_`), los puntos y espacios finales, y evita nombres reservados de Windows (`CON`, `NUL`…).
- **`lib/library.js`:**
  - `libraryLayout()` arma las rutas, y la usan la copia `.zip` y las carpetas;
  - la importación conserva el id de cada sticker y acepta el índice suelto;
  - si el índice dice cuál es el audio de un sticker, se usa ese aunque el `sound-sha256` no coincida.
- Con una carpeta al día ya no aparece el aviso «sin copia de seguridad».
- Versión 2.4.0 → **2.5.0**.

### Decisiones

- **Por qué una carpeta local y no la API de Google Drive:** Google Drive para escritorio (y OneDrive) ya convierte una carpeta de la PC en carpeta de la nube. Así no hacen falta cuentas, claves ni servidores, y funciona igual con Git.
- **Por qué no se propagan las eliminaciones a otras PC:** si dos PC comparten la carpeta, una PC con la biblioteca vacía o desactualizada podría borrar los stickers de la otra. Se prefirió no perder nunca un sticker.

### Cómo se probó

`dev/pruebas/probar_extension.py` (sección «Carpetas conectadas»), con carpetas del almacenamiento privado del navegador (OPFS) en lugar del selector, que no se puede manejar de forma automática:
- conectar;
- renombrar, mover a otra carpeta y eliminar;
- quitar las subcarpetas vacías;
- copiar un sticker nuevo;
- traer uno agregado desde «otra PC»;
- recuperar todo en una «PC nueva» (biblioteca vacía);
- usar la subcarpeta `biblioteca/` del repositorio;
- conectar varias carpetas;
- falta de permiso → «Permitir».

En total, 50 de 50 comprobaciones correctas, incluidas las de la v2.4.0.

### Pendiente

- [ ] Probar en la PC real: conectar `Videos\stickers-con-audio-2.3.0\biblioteca` y una carpeta de Google Drive para escritorio. Confirmar que el selector de carpetas abre desde el panel lateral; si no, usar «⤢ Abrir grande».
- [ ] Ver si Chrome ofrece «Permitir en cada visita» para no tener que dar el permiso de nuevo al reabrir el navegador.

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
