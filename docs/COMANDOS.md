# Comandos

Comandos para Windows (PowerShell). Para abrir PowerShell en la carpeta del proyecto: en el Explorador de archivos, entra a la carpeta, escribe `powershell` en la barra de direcciones y pulsa Enter.

## Git: día a día

```powershell
# Ver qué cambió
git status
git diff

# Guardar los cambios en un commit y subirlos
git add .
git commit -m "Describe aquí el cambio"
git push

# Traer los cambios del repositorio (por ejemplo, si editaste desde otra PC)
git pull

# Ver el historial
git log --oneline --graph
```

Después de un `git pull` que cambie la extensión: recarga la extensión (↻) en `chrome://extensions` y la pestaña de WhatsApp Web (F5).

## Subir los stickers de la carpeta conectada

Si conectaste la carpeta `biblioteca` del repositorio (Mis stickers → Copia automática en una carpeta), los stickers ya están ahí como archivos. Para subirlos:

```powershell
git add biblioteca
git commit -m "Stickers: nuevos guardados"
git push
```

Consejos:
- **Repositorio privado:** los stickers sacados de chats son de tus contactos.
- Cada sticker pesa menos de 1 MB, pero cada versión que subas queda en el historial. Haz commit de la biblioteca de vez en cuando, no cada minuto.
- Si no quieres los stickers en el repositorio, agrega `biblioteca/` al `.gitignore`.

### Google Drive

1. Instala **Google Drive para escritorio**. Crea una unidad, normalmente `G:\Mi unidad`.
2. Crea ahí una carpeta, por ejemplo `G:\Mi unidad\Stickers`.
3. En Mis stickers → **＋ Conectar una carpeta**, elígela. Drive sube los archivos solo.

Se pueden tener las dos a la vez (hasta 3 carpetas).

## Publicar una versión nueva

1. Sube el número en `manifest.json` (`"version": "2.5.0"`).
2. Añade la entrada en [BITACORA.md](BITACORA.md).
3. Commit, etiqueta y subida:

```powershell
git add .
git commit -m "v2.5.0: resumen del cambio"
git tag v2.5.0
git push
git push origin v2.5.0
```

### Crear un .zip de la extensión (sin la documentación ni las pruebas)

```powershell
git archive --format=zip -o "..\stickers-con-audio-2.5.0.zip" HEAD -- manifest.json background.js app.html app.css app.js image-view.js chat-view.js wa-main.js wa-content.js lib icons _locales
```

## Volver a una versión anterior

```powershell
# Ver cómo estaba un archivo en una versión
git show v2.4.0:wa-main.js

# Deshacer cambios sin guardar de un archivo
git restore app.js

# Probar una versión anterior completa (sin borrar nada)
git switch --detach v2.4.0
# ...y volver a la actual
git switch main
```

## Clonar el proyecto en otra PC

```powershell
cd $HOME\Videos
git clone https://github.com/Oscar20024/stickers-con-audio.git
```

Luego cargar la carpeta en `chrome://extensions` → Cargar descomprimida. Ahí la biblioteca empieza vacía: importa tu copia de seguridad `.zip` desde «Mis stickers» → Importar.

## Mover o renombrar la carpeta de la extensión

Chrome identifica las extensiones descomprimidas por la ruta de su carpeta. Con otra ruta, es otra extensión y empieza con la biblioteca vacía. Para no perder nada:

1. En «Mis stickers», pulsa **Copia de seguridad (.zip)** y guarda el archivo fuera de la carpeta.
2. Cierra el panel de la extensión.
3. Mueve o renombra la carpeta.
4. En `chrome://extensions`, quita la extensión vieja (la que muestra la ruta anterior) y pulsa **Cargar descomprimida** con la carpeta nueva.
5. En «Mis stickers» → **Importar**, elige la copia `.zip`. Vuelve a marcar la casilla de aviso y revisa tus ajustes.

La carpeta `.git` se mueve junto con la carpeta, así que el repositorio sigue funcionando igual.

## Pruebas automáticas

Ver [dev/pruebas/LEEME.md](../dev/pruebas/LEEME.md). En resumen:

```powershell
pip install playwright pillow cryptography
python -m playwright install chromium
python dev\pruebas\generar_datos.py
python dev\pruebas\probar_extension.py
```
