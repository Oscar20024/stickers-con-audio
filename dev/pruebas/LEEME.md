# Pruebas automáticas

Prueban la extensión en un Chrome real contra un **WhatsApp Web simulado**, sin tocar tu cuenta.

- `whatsapp-simulado.html`: imita el chat abierto y los módulos internos de WhatsApp Web que usa la extensión.
- `generar_datos.py`: crea en `datos/` stickers y audios **cifrados igual que los de WhatsApp**, imágenes y un video de prueba.
- `probar_extension.py`: abre Chrome con la extensión, recorre las pestañas Imagen, Del chat, Mis stickers y Con sonido, y muestra cuántas comprobaciones pasaron. Las capturas quedan en `resultados/`.

`datos/` y `resultados/` no se suben a GitHub (están en `.gitignore`).

## Requisitos (una sola vez)

```powershell
pip install playwright pillow cryptography
python -m playwright install chromium
winget install ffmpeg
```

## Correr las pruebas

Desde la carpeta raíz del repositorio:

```powershell
python dev\pruebas\generar_datos.py
python dev\pruebas\probar_extension.py
```

Se abre una ventana de Chrome que se maneja sola durante uno o dos minutos. Al final verás, por ejemplo, `50 de 50 comprobaciones correctas.`

## Qué comprueba

- **Imagen:** foto grande, PNG transparente, GIF animado, imagen pegada con Ctrl+V, envío como sticker fijo, guardado al enviar, rechazo de videos e imágenes dañadas.
- **Del chat:** stickers fijos, animados, con sonido Ogg y M4A, con datos del paquete, repetidos, Lottie, caducados y con sonido perdido; buscar más antiguos, escuchar, filtrar, seleccionar todos y guardar.
- **Mis stickers:** envío de cada tipo, copia de seguridad y restauración.
- **Carpetas conectadas:** copia inicial, renombrar, mover, eliminar, sticker nuevo, traer stickers llegados de otra PC, recuperar todo en una PC nueva, subcarpeta `biblioteca/` del repositorio, varias carpetas y permiso perdido. Se usa una carpeta del almacenamiento privado del navegador (OPFS) en lugar del selector de carpetas, que no se puede manejar de forma automática.
- **Cambio de chat**, **Con sonido** (crear y enviar desde un video) y **panel estrecho** de 380 px sin desbordes.

## Límites

Es un simulador: confirma que la extensión hace lo correcto con lo que WhatsApp Web le da, pero no que WhatsApp Web siga funcionando igual. Después de una actualización de WhatsApp, prueba también con tu cuenta y usa el diagnóstico (ver `docs/COMO-FUNCIONA.md`).
