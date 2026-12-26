# Stickers con Audio

Extensión de Google Chrome para crear y gestionar stickers de WhatsApp desde WhatsApp Web:

- **Stickers con sonido** a partir de un video (o de un video y un audio aparte).
- **Stickers normales** (sin sonido) a partir de una imagen: se pega con Ctrl+V, se arrastra o se elige de la PC.
- **Guardar stickers de tus chats y grupos**, con y sin sonido, en una biblioteca propia.
- **Mis stickers**: biblioteca local con carpetas, búsqueda, edición de datos (paquete, autor, emojis) y copia de seguridad en `.zip`.
- **Copia automática en una carpeta** de tu PC o de Google Drive / OneDrive: cada sticker que guardas se copia solo como `.webp` (y su audio `.ogg`/`.m4a`), listo para Git o la nube.
- Envío directo al chat que tengas abierto en WhatsApp Web.

Todo se procesa en tu equipo: no hay servidores ni analíticas.

> **Aviso:** proyecto personal, no oficial y sin relación con WhatsApp ni Meta. El envío de stickers y la lectura de los stickers de un chat usan funciones internas de WhatsApp Web, que pueden dejar de funcionar con cualquier actualización.

Versión actual: **2.5.0** · Registro de cambios en [docs/BITACORA.md](docs/BITACORA.md).

## Instalación (modo desarrollador)

1. Descarga o clona este repositorio.
2. Abre `chrome://extensions` y activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y elige la carpeta del repositorio (la que contiene `manifest.json`).
4. Abre [web.whatsapp.com](https://web.whatsapp.com) e inicia sesión.
5. Pulsa el icono de la extensión: se abre en el panel lateral de Chrome (o en una pestaña con «⤢ Abrir grande»).

Requiere Chrome 116 o posterior.

### Actualizar a una versión nueva

1. **Antes**, en «Mis stickers», descarga una **copia de seguridad (.zip)**.
2. Reemplaza los archivos de la carpeta (o haz `git pull`).
3. En `chrome://extensions`, pulsa **recargar (↻)** en la extensión.
4. Recarga la pestaña de WhatsApp Web (F5).

> ⚠️ **No cambies de nombre ni de lugar la carpeta de la extensión, ni la quites de Chrome**, sin una copia de seguridad: Chrome identifica las extensiones descomprimidas por la ruta de su carpeta, y con una ruta nueva la extensión empieza con la biblioteca vacía. Si necesitas moverla, sigue los pasos de [docs/COMANDOS.md](docs/COMANDOS.md#mover-o-renombrar-la-carpeta-de-la-extensión).

## Uso

| Pestaña | Para qué sirve |
|---|---|
| **Con sonido** | Eliges un video, marcas el fragmento (hasta 30 s) y el audio, y creas un sticker animado con sonido (WebP ≤ 1 MB + audio Ogg/Opus). También puede crear un video corto MP4/WebM. |
| **Imagen** | Pegas, arrastras o eliges una imagen (PNG, JPG, WebP, GIF…) y se convierte en un sticker normal de 512 × 512. Los GIF salen animados. Fondo transparente o de color, imagen completa o recortada. |
| **Del chat** | Abres un chat o grupo en WhatsApp Web, pulsas **Buscar stickers en este chat** (y **Buscar más antiguos** para ir hacia atrás), eliges los que quieras y los guardas en Mis stickers. |
| **Mis stickers** | Tu biblioteca: carpetas, renombrar, editar los datos del sticker, enviar al chat, descargar, copia de seguridad y **copia automática en carpetas**. |

Para enviar hay que marcar una vez la casilla de aviso (las funciones internas de WhatsApp Web no son oficiales).

### Dónde se guardan los stickers

Siempre dentro de Chrome (la biblioteca «Mis stickers»). Además, si conectas una carpeta en **Mis stickers → Copia automática en una carpeta**, cada cambio se copia ahí solo:

```
<carpeta elegida>/
  stickers-con-audio.json        índice (nombres, carpetas, fechas)
  LEEME.txt
  stickers/Sin carpeta/Mi sticker_1a2b3c4d.webp
  stickers/Sin carpeta/Mi sticker_1a2b3c4d.ogg     ← solo si tiene sonido (o .m4a)
  stickers/Videojuegos/...                         ← una subcarpeta por cada carpeta de Mis stickers
```

- Guardar, renombrar, mover, editar o eliminar en Mis stickers se refleja en la carpeta.
- Lo que llegue a la carpeta desde otro lado (`git pull`, Drive, otra PC) se trae a Mis stickers al abrir la extensión o con «⟳ Sincronizar ahora».
- En otra PC o tras reinstalar: conecta la misma carpeta y se recuperan todos los stickers.
- Puedes conectar hasta 3 carpetas, por ejemplo la del repositorio y una de Google Drive para escritorio.
- Si eliges la carpeta del repositorio (la de la extensión), los stickers van a su subcarpeta `biblioteca/`.
- Chrome a veces pide confirmar el permiso al volver a abrirlo: en Mis stickers aparece el botón **Permitir**. Mientras tanto los stickers se siguen guardando en Mis stickers y se copian a la carpeta en cuanto lo pulses.

### Limitaciones conocidas

- Si tu cuenta no tiene activados los stickers con sonido, WhatsApp Web borra el audio de los que recibe; de esos solo se puede guardar la imagen. Desde que pulsas «Buscar» en la pestaña «Del chat», WhatsApp Web conserva el audio de los que lleguen después (hasta recargar la página).
- Los stickers muy antiguos que WhatsApp ya no guarda y los stickers especiales de WhatsApp en formato Lottie no se pueden guardar: aparecen como «No disponible».
- Quien recibe un sticker con sonido necesita una versión de WhatsApp que los admita; si no, lo ve como sticker animado sin sonido.
- La biblioteca vive dentro de Chrome, en este equipo. Si desinstalas la extensión o borras los datos del navegador se pierde: conecta una carpeta o guarda copias de seguridad.
- Si eliminas un sticker en una PC, no se elimina de otra PC que comparta la misma carpeta: esa otra lo vuelve a copiar (es a propósito, para no perder stickers por error).

## Estructura del repositorio

```
manifest.json         Configuración de la extensión (Manifest V3)
background.js         Service worker: abre el panel lateral al pulsar el icono
app.html / app.css    Interfaz (pestañas Con sonido, Imagen, Del chat, Mis stickers)
app.js                Lógica principal: crear con sonido, biblioteca, conexión con WhatsApp Web
image-view.js         Pestaña «Imagen»
chat-view.js          Pestaña «Del chat»
wa-main.js            Se inyecta en WhatsApp Web: enviar stickers y leer los stickers del chat
wa-content.js         Script de contenido: estado del chat y envío de videos como adjunto
lib/                  Módulos: WebP, Ogg/Opus, sticker con sonido, sticker de imagen, biblioteca,
                      copia automática en carpetas (folder-sync.js), zip…
_locales/             Textos del nombre y la descripción (es, en)
icons/                Iconos
docs/                 Documentación técnica, bitácora y comandos
biblioteca/           (opcional) copia automática de Mis stickers si conectas esta carpeta
dev/pruebas/          Pruebas automáticas con un WhatsApp Web simulado (no forman parte de la extensión)
```

## Documentación

- [docs/COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md): cómo está hecha por dentro y qué revisar cuando WhatsApp Web cambie.
- [docs/BITACORA.md](docs/BITACORA.md): qué se ha hecho en cada versión, decisiones y pendientes.
- [docs/COMANDOS.md](docs/COMANDOS.md): comandos de Git, pruebas y mantenimiento.
- [dev/pruebas/LEEME.md](dev/pruebas/LEEME.md): cómo correr las pruebas automáticas.

## Autor

Oscar Gutiérrez Rojas.
