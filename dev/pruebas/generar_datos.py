"""Genera los datos de prueba en dev/pruebas/datos/.

- Stickers y audios cifrados exactamente como los guarda WhatsApp (HKDF + AES-256-CBC + firma de 10 bytes).
- datos/mensajes.json: los mensajes de sticker del chat simulado.
- Imágenes y un video para probar las pestañas «Imagen» y «Con sonido».

Requiere: pip install pillow cryptography, y ffmpeg en el PATH (Windows: winget install ffmpeg).
"""
import base64
import hashlib
import hmac
import io
import json
import os
import subprocess
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from PIL import Image, ImageDraw

DATOS = Path(__file__).resolve().parent / "datos"
INFO_IMAGEN = b"WhatsApp Image Keys"
INFO_AUDIO = b"WhatsApp Audio Keys"


def b64(x: bytes) -> str:
    return base64.b64encode(x).decode()


def sha(x: bytes) -> str:
    return b64(hashlib.sha256(x).digest())


def dibujo(color, paso=0, tam=(512, 512)):
    im = Image.new("RGBA", tam, (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    w, h = tam
    d.ellipse((w * 0.1, h * 0.1, w * 0.9, h * 0.9), fill=color)
    d.rectangle((w * 0.45, h * (0.2 + paso * 0.05), w * 0.55, h * (0.4 + paso * 0.05)), fill="white")
    return im


def webp(cuadros, exif=None, **kw):
    f = io.BytesIO()
    if exif:
        kw["exif"] = exif
    if len(cuadros) > 1:
        cuadros[0].save(f, "WEBP", save_all=True, append_images=cuadros[1:], duration=100, loop=0, **kw)
    else:
        cuadros[0].save(f, "WEBP", **kw)
    return f.getvalue()


def exif_whatsapp(meta):
    """Bloque TIFF little-endian con el tag 0x5741 («WA») y el JSON."""
    j = json.dumps(meta).encode()
    return bytes.fromhex("49492a0008000000010041570700") + len(j).to_bytes(4, "little") + bytes.fromhex("16000000") + j


def cifrar(plano: bytes, info: bytes):
    clave = os.urandom(32)
    okm = HKDF(hashes.SHA256(), 112, None, info).derive(clave)
    iv, aes, mac = okm[:16], okm[16:48], okm[48:80]
    relleno = 16 - len(plano) % 16
    enc = Cipher(algorithms.AES(aes), modes.CBC(iv)).encryptor()
    cifrado = enc.update(plano + bytes([relleno]) * relleno) + enc.finalize()
    return clave, cifrado + hmac.new(mac, iv + cifrado, "sha256").digest()[:10]


def medio(nombre, plano, info):
    clave, cifrado = cifrar(plano, info)
    (DATOS / nombre).write_bytes(cifrado)
    (DATOS / f"{nombre}.plain").write_bytes(plano)
    return {
        "directPath": f"/v/{nombre}?ccb=1",
        "mediaKey": b64(clave),
        "filehash": sha(plano),
        "encFilehash": sha(cifrado),
        "size": len(plano),
    }


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-y", "-v", "error", *args], check=True)


def main():
    DATOS.mkdir(exist_ok=True)
    ffmpeg("-f", "lavfi", "-i", "sine=440:d=1.5", "-c:a", "libopus", "-ac", "1", str(DATOS / "a.ogg"))
    ffmpeg("-f", "lavfi", "-i", "sine=660:d=1.2", "-c:a", "aac", str(DATOS / "b.m4a"))
    ffmpeg("-f", "lavfi", "-i", "sine=300:d=1", "-c:a", "libopus", "-ac", "1", str(DATOS / "c.ogg"))
    leer = lambda n: (DATOS / n).read_bytes()

    mensajes = []

    def sticker(i, imagen, audio=None, mime="audio/ogg; codecs=opus", dur=2, **extra):
        m = medio(f"s{i}", imagen, INFO_IMAGEN)
        m.update(id=f"m{i}", type="sticker", mimetype="image/webp", t=1000 + i, **extra)
        if audio:
            a = medio(f"a{i}", audio, INFO_AUDIO)
            a.update(mimetype=mime, duration=dur)
            m["stickerAudio"] = a
        mensajes.append(m)

    azul = exif_whatsapp({"sticker-pack-name": "Pack Azul", "sticker-pack-publisher": "Ana", "emojis": ["😂"], "sound-sha256": sha(leer("a.ogg"))})
    sticker(1, webp([dibujo("crimson")]), mode="cache")                                   # fijo, ya en memoria
    sticker(2, webp([dibujo("royalblue", t) for t in range(8)], azul), leer("a.ogg"))      # animado con sonido Ogg y datos
    sticker(3, webp([dibujo("green", t) for t in range(5)]), leer("b.m4a"), "audio/mp4", 1) # sonido M4A
    sticker(4, webp([dibujo("orange").convert("RGB")]))                                    # WebP simple sin VP8X
    sticker(5, webp([dibujo("purple", t) for t in range(5)], exif_whatsapp({"sticker-pack-name": "Perdido", "sound-sha256": "xx"})))  # sonido descartado
    sticker(6, webp([dibujo("gray")]), mode="caducado")                                    # el servidor responde 404
    sticker(7, b"PK\x03\x04lottie", isLottie=True)                                         # sticker Lottie
    mensajes[-1]["mimetype"] = "application/was"
    mensajes.append({**mensajes[0], "id": "m8", "t": 1008})                                # repetido
    recientes = len(mensajes)
    sticker(9, webp([dibujo("teal", 0, (512, 300))]), leer("c.ogg"), dur=1, mode="dm")     # en mensajes antiguos
    (DATOS / "mensajes.json").write_text(json.dumps({"recientes": mensajes[:recientes], "antiguos": mensajes[recientes:]}), encoding="utf-8")

    Image.effect_noise((3000, 2000), 90).convert("RGB").save(DATOS / "foto.jpg", quality=95)
    dibujo("hotpink", 2, (900, 500)).save(DATOS / "logo.png")
    gif = [dibujo("gold", t, (300, 300)).convert("RGB") for t in range(10)]
    gif[0].save(DATOS / "anim.gif", save_all=True, append_images=gif[1:], duration=60, loop=0)
    (DATOS / "danada.png").write_bytes(b"no es una imagen")
    ffmpeg("-f", "lavfi", "-i", "testsrc=d=2:s=320x240:r=15", "-f", "lavfi", "-i", "sine=500:d=2",
           "-c:v", "libvpx", "-c:a", "libopus", "-shortest", str(DATOS / "video.webm"))
    print(f"Datos generados en {DATOS}")


if __name__ == "__main__":
    main()
