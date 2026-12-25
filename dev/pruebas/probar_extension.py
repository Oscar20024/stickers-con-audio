"""Prueba la extensión en un Chrome real contra un WhatsApp Web simulado.

Antes: python dev/pruebas/generar_datos.py
Uso:   python dev/pruebas/probar_extension.py          (en Linux sin pantalla: xvfb-run -a python ...)

Carga la extensión desde la carpeta raíz del repositorio, sirve whatsapp-simulado.html en
https://web.whatsapp.com/ y los archivos cifrados en https://mmg.whatsapp.net/, y recorre las
pestañas Imagen, Del chat, Mis stickers y Con sonido. Al final muestra cuántas comprobaciones
pasaron y guarda capturas en dev/pruebas/resultados/.
"""
import json
import re
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

AQUI = Path(__file__).resolve().parent
EXT = AQUI.parents[1]
DATOS = AQUI / "datos"
RESULTADOS = AQUI / "resultados"

fallos = []
total = 0


def comprobar(cond, texto, detalle=""):
    global total
    total += 1
    print(("  ✓ " if cond else "  ✗ ") + texto + ("" if cond else f"  → {detalle}"))
    if not cond:
        fallos.append(texto)


def main():
    if not (DATOS / "mensajes.json").exists():
        sys.exit("Faltan los datos: corre antes python dev/pruebas/generar_datos.py")
    RESULTADOS.mkdir(exist_ok=True)
    html = (AQUI / "whatsapp-simulado.html").read_text(encoding="utf-8").replace("__MENSAJES__", (DATOS / "mensajes.json").read_text(encoding="utf-8"))

    with sync_playwright() as p, tempfile.TemporaryDirectory() as perfil:
        ctx = p.chromium.launch_persistent_context(
            perfil, headless=False, viewport={"width": 1200, "height": 900},
            args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}", "--no-sandbox"])

        def whatsapp(route):
            url = route.request.url
            if "/plain/" in url:
                return route.fulfill(body=(DATOS / f"{url.rsplit('/', 1)[1]}.plain").read_bytes())
            route.fulfill(body=html, content_type="text/html; charset=utf-8")

        def servidor_medios(route):
            nombre = re.search(r"/v/(\w+)", route.request.url).group(1)
            if nombre == "s6":  # archivo caducado
                return route.fulfill(status=404, headers={"access-control-allow-origin": "*"})
            route.fulfill(body=(DATOS / nombre).read_bytes(), headers={"access-control-allow-origin": "*"})

        ctx.route("https://web.whatsapp.com/**", whatsapp)
        ctx.route("https://mmg.whatsapp.net/**", servidor_medios)
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")

        wa = ctx.new_page()
        wa.goto("https://web.whatsapp.com/")
        app = ctx.new_page()
        errores = []
        app.on("pageerror", lambda e: errores.append(str(e)))
        app.on("console", lambda m: errores.append(m.text) if m.type == "error" else None)
        app.goto(sw.url.replace("background.js", "app.html"))
        espera = lambda s: app.wait_for_timeout(s * 1000)
        texto = app.inner_text

        print("\nPestaña Imagen")
        app.click("#tabImage")
        for archivo, esperado in [("foto.jpg", "Imagen fija"), ("logo.png", "Imagen fija"), ("anim.gif", "Animado")]:
            app.set_input_files("#imgInput", str(DATOS / archivo))
            app.wait_for_selector("#imgMessages .msg.ok, #imgMessages .msg.warn, #imgMessages .msg.error", timeout=30000)
            comprobar(texto("#imgInfo").startswith(esperado) and "listo" in texto("#imgMessages"), f"{archivo} → sticker ({texto('#imgInfo')})", texto("#imgMessages"))
        app.click("#tabLibrary")
        app.evaluate("""async () => {
            const c = new OffscreenCanvas(400, 200); const x = c.getContext('2d'); x.fillStyle = 'tomato'; x.fillRect(50, 20, 300, 160);
            const dt = new DataTransfer(); dt.items.add(new File([await c.convertToBlob()], 'image.png', { type: 'image/png' }));
            document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        }""")
        espera(1.5)
        comprobar(app.is_visible("#imageView") and app.input_value("#imgName") == "Sticker de imagen", "Ctrl+V desde otra pestaña abre la imagen en «Imagen»")
        comprobar(app.is_disabled("#imgSend"), "No se puede enviar sin marcar el aviso")
        app.check("#imgConsent")
        app.click("#imgSend")
        espera(2)
        enviados = wa.evaluate("sent")
        comprobar(len(enviados) == 1 and enviados[0]["isAnimated"] is False and not enviados[0]["opts"], "Se envía como sticker fijo sin sonido", enviados)
        comprobar("Guardado" in texto("#imgSave"), "Al enviarlo se guarda en Mis stickers")
        app.set_input_files("#imgInput", str(DATOS / "video.webm"))
        espera(0.5)
        comprobar("no es una imagen" in texto("#imgMessages"), "Rechaza un video")
        app.set_input_files("#imgInput", str(DATOS / "danada.png"))
        espera(0.5)
        comprobar("No se puede usar" in texto("#imgMessages"), "Rechaza una imagen dañada")
        app.screenshot(path=str(RESULTADOS / "imagen.png"))

        print("\nPestaña Del chat")
        app.click("#tabChat")
        app.click("#chatFind")
        espera(3)
        comprobar("7 stickers distintos, 2 con sonido" in texto("#chatMessages"), "Encuentra 7 stickers distintos (el repetido se cuenta una vez)", texto("#chatMessages"))
        etiquetas = app.eval_on_selector_all(".chat-item .lib-item", "e => e.map(x => x.innerText + '|' + x.title)")
        comprobar(sum("No disponible" in e for e in etiquetas) == 2, "Lottie y caducado aparecen como «No disponible»", etiquetas)
        comprobar(any("no lo conservó" in e for e in etiquetas), "Avisa del sticker cuyo sonido se perdió", etiquetas)
        app.click("#chatOlder")
        espera(3)
        comprobar("8 stickers distintos, 3 con sonido (1 nuevo)" in texto("#chatMessages") and not app.is_visible("#chatOlder"), "«Buscar más antiguos» llega al inicio y encuentra 1 más", texto("#chatMessages"))
        app.click(".chat-play >> nth=0")
        espera(3)
        comprobar(app.evaluate("chatAudio.duration") > 0.5, "Se puede escuchar un sticker con sonido")
        app.select_option("#chatFilter", "sound")
        app.click("#chatAll")
        comprobar(texto("#chatSave") == "★ Guardar 3 stickers", "Filtrar «con sonido» y seleccionar todos", texto("#chatSave"))
        app.select_option("#chatFilter", "all")
        app.click("#chatAll")
        app.screenshot(path=str(RESULTADOS / "del-chat.png"))
        app.click("#chatSave")
        app.wait_for_selector("#chatMessages .msg.ok", timeout=60000)
        comprobar("6 stickers guardados" in texto("#chatMessages"), "Guarda los 6 disponibles", texto("#chatMessages"))
        comprobar(wa.evaluate("require('WAWebABProps').getABPropConfigValue('sound_stickers_consumption_enabled')") is True, "Deja activa la recepción de stickers con sonido")
        lib = app.evaluate("""async () => (await (await import('./lib/library.js')).listStickers()).map(x => ({ n: x.name, a: x.animated, h: x.height, t: x.ogg && x.ogg.type }))""")
        tipos = sorted(x["t"] for x in lib if x["t"])
        comprobar(len(lib) == 7 and tipos == ["audio/mp4", "audio/ogg; codecs=opus", "audio/ogg; codecs=opus"], "Biblioteca: 7 stickers, 3 con sonido (Ogg y M4A)", lib)
        comprobar(any(x["n"] == "Pack Azul" for x in lib) and any(x["h"] == 300 for x in lib), "Conserva el nombre del paquete y el tamaño no cuadrado", lib)

        print("\nMis stickers")
        app.click("#tabLibrary")
        espera(0.5)
        wa.evaluate("sent.length = 0")
        n = app.locator("#libGrid .lib-item").count()
        for i in range(n):
            app.click(f"#libGrid .lib-item >> nth={i}")
            espera(0.4)
            app.click("#libSend")
            espera(0.9)
        enviados = wa.evaluate("sent")
        comprobar(len(enviados) == n, f"Envía los {n} stickers de la biblioteca", len(enviados))
        comprobar(sorted(s["opts"]["stickerAudio"]["mimetype"] for s in enviados if s["opts"].get("stickerAudio")) == ["audio/mp4", "audio/ogg; codecs=opus", "audio/ogg; codecs=opus"], "Sube cada audio con su formato")
        comprobar(sum(s["isAnimated"] is False for s in enviados) == 4, "Los fijos se envían como fijos", [s["isAnimated"] for s in enviados])
        ida_vuelta = app.evaluate("""async () => {
            const l = await import('./lib/library.js');
            const copia = await l.exportBackup('prueba');
            for (const x of await l.listStickers()) await l.deleteSticker(x.id);
            const r = await l.importFiles([new File([copia.blob], 'copia.zip')]);
            const ahora = await l.listStickers();
            return { copia: copia.count, importados: r.added, fallidos: r.failed.length, conSonido: ahora.filter(x => x.ogg).length };
        }""")
        comprobar(ida_vuelta == {"copia": 7, "importados": 7, "fallidos": 0, "conSonido": 3}, "Copia de seguridad y restauración completas", ida_vuelta)
        app.screenshot(path=str(RESULTADOS / "mis-stickers.png"))

        print("\nCambio de chat")
        app.click("#tabChat")
        wa.evaluate("window.active = chats.g2")
        espera(3)
        comprobar("Abajo siguen los de «Grupo Primos»" in texto("#chatStatus"), "Avisa que cambió el chat abierto")
        app.click("#chatFind")
        espera(1)
        comprobar("No hay stickers" in texto("#chatMessages") and app.locator(".chat-item").count() == 0, "Busca en el chat nuevo")
        wa.evaluate("window.active = chats.g1")

        print("\nCon sonido (lo que ya existía)")
        app.click("#tabCreate")
        app.set_input_files("#fileInput", str(DATOS / "video.webm"))
        espera(3)
        app.click("#renderBtn")
        app.wait_for_selector("#resultPanel:not(.hidden)", timeout=60000)
        espera(1)
        comprobar("✕" not in texto("#checklist") and "sound-sha256 correcto" in texto("#checklist"), "Crea un sticker con sonido válido", texto("#checklist"))
        wa.evaluate("sent.length = 0")
        espera(3)
        app.click("#waSend")
        espera(2)
        enviados = wa.evaluate("sent")
        comprobar(len(enviados) == 1 and enviados[0]["isAnimated"] and enviados[0]["opts"].get("stickerAudio"), "Lo envía con su audio")

        print("\nPanel estrecho (380 px)")
        app.set_viewport_size({"width": 380, "height": 800})
        for pestaña in ["Create", "Image", "Chat", "Library"]:
            app.click(f"#tab{pestaña}")
            espera(0.4)
            comprobar(app.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"Sin desborde horizontal en {pestaña}")
            app.screenshot(path=str(RESULTADOS / f"estrecho-{pestaña.lower()}.png"))

        comprobar(not errores, "Sin errores en la consola", errores)
        ctx.close()

    print(f"\n{total - len(fallos)} de {total} comprobaciones correctas.")
    if fallos:
        print("Fallaron:\n- " + "\n- ".join(fallos))
        sys.exit(1)


if __name__ == "__main__":
    main()
