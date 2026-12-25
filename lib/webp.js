// WebP animado a partir de cuadros WebP estáticos del canvas, más el bloque EXIF que usa
// WhatsApp para los stickers (TIFF big-endian con el tag 0x5741 "WA" y un JSON).
// Contenedor según la especificación RIFF de WebP (VP8X + ANIM + ANMF + EXIF).

const te = new TextEncoder();

function u24le(out, off, v) { out[off] = v & 0xff; out[off + 1] = (v >> 8) & 0xff; out[off + 2] = (v >> 16) & 0xff; }
function u32le(out, off, v) { new DataView(out.buffer, out.byteOffset).setUint32(off, v >>> 0, true); }

export function concatBytes(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Chunk RIFF: fourcc + tamaño LE + datos + relleno a par. */
export function riffChunk(fourcc, data) {
  const pad = data.length & 1;
  const out = new Uint8Array(8 + data.length + pad);
  out.set(te.encode(fourcc), 0);
  u32le(out, 4, data.length);
  out.set(data, 8);
  return out;
}

/** Lee los chunks de un archivo WebP. Devuelve [{fourcc, data, raw}] (raw incluye cabecera y relleno). */
export function readWebpChunks(bytes) {
  const str = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (bytes.length < 12 || str(0) !== 'RIFF' || str(8) !== 'WEBP') throw new Error('no es un WebP válido');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = [];
  let o = 12;
  while (o + 8 <= bytes.length) {
    const fourcc = str(o);
    const size = dv.getUint32(o + 4, true);
    const end = o + 8 + size;
    if (end > bytes.length) throw new Error('WebP truncado');
    const padded = end + (size & 1);
    chunks.push({ fourcc, data: bytes.subarray(o + 8, end), raw: bytes.subarray(o, Math.min(padded, bytes.length)) });
    o = padded;
  }
  return chunks;
}

/** De un WebP estático, extrae los sub-chunks de imagen (ALPH opcional + VP8 o VP8L). */
export function framePayloadFromStatic(bytes) {
  const chunks = readWebpChunks(bytes);
  const img = chunks.filter((c) => c.fourcc === 'ALPH' || c.fourcc === 'VP8 ' || c.fourcc === 'VP8L');
  if (!img.some((c) => c.fourcc === 'VP8 ' || c.fourcc === 'VP8L')) throw new Error('el cuadro WebP no contiene imagen');
  return {
    payload: concatBytes(img.map((c) => riffChunk(c.fourcc, c.data))),
    hasAlpha: img.some((c) => c.fourcc === 'ALPH' || c.fourcc === 'VP8L')
  };
}

/** EXIF de WhatsApp: TIFF big-endian, un IFD con el tag 0x5741 (UNDEFINED) que guarda el JSON. */
export function whatsappExif(meta) {
  const json = te.encode(JSON.stringify(meta));
  const out = new Uint8Array(26 + json.length);
  const dv = new DataView(out.buffer);
  out[0] = 0x4d; out[1] = 0x4d;          // "MM" = big-endian
  dv.setUint16(2, 0x002a);               // número mágico TIFF
  dv.setUint32(4, 8);                    // offset del IFD0
  dv.setUint16(8, 1);                    // una entrada
  dv.setUint16(10, 0x5741);              // tag "WA"
  dv.setUint16(12, 7);                   // tipo UNDEFINED
  dv.setUint32(14, json.length);         // cantidad de bytes
  dv.setUint32(18, 26);                  // offset de los datos
  dv.setUint32(22, 0);                   // sin siguiente IFD
  out.set(json, 26);
  return out;
}

/** Lee el JSON del tag 0x5741 de un EXIF TIFF (big o little endian). Para verificación. */
export function readWhatsappExif(exif) {
  const le = exif[0] === 0x49;
  const dv = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  const ifd = dv.getUint32(4, le);
  const n = dv.getUint16(ifd, le);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (dv.getUint16(e, le) === 0x5741) {
      const len = dv.getUint32(e + 4, le);
      const off = len <= 4 ? e + 8 : dv.getUint32(e + 8, le);
      // Algunos creadores de stickers rellenan el JSON con ceros al final.
      return JSON.parse(new TextDecoder().decode(exif.subarray(off, off + len)).replace(/\u0000+$/, ''));
    }
  }
  return null;
}

/**
 * Construye el WebP animado.
 * @param {{payload:Uint8Array, hasAlpha:boolean, durationMs:number}[]} frames
 */
export function buildAnimatedWebp(frames, width, height, exifBytes, loopCount = 0) {
  if (!frames.length) throw new Error('no hay cuadros');
  const anyAlpha = frames.some((f) => f.hasAlpha);
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x02 | (anyAlpha ? 0x10 : 0) | (exifBytes ? 0x08 : 0); // animación, alfa, EXIF
  u24le(vp8x, 4, width - 1);
  u24le(vp8x, 7, height - 1);
  const anim = new Uint8Array(6);   // color de fondo 0 (transparente), bucles
  anim[4] = loopCount & 0xff; anim[5] = (loopCount >> 8) & 0xff;

  const parts = [riffChunk('VP8X', vp8x), riffChunk('ANIM', anim)];
  for (const f of frames) {
    const hdr = new Uint8Array(16);
    // x/2 = 0, y/2 = 0
    u24le(hdr, 6, width - 1);
    u24le(hdr, 9, height - 1);
    u24le(hdr, 12, Math.max(8, Math.min(0xffffff, Math.round(f.durationMs))));
    hdr[15] = 0x02; // no mezclar con el cuadro anterior (cada cuadro reemplaza al anterior), sin disposición
    parts.push(riffChunk('ANMF', concatBytes([hdr, f.payload])));
  }
  if (exifBytes) parts.push(riffChunk('EXIF', exifBytes));
  const body = concatBytes([te.encode('WEBP'), ...parts]);
  const out = new Uint8Array(8 + body.length);
  out.set(te.encode('RIFF'), 0);
  u32le(out, 4, body.length);
  out.set(body, 8);
  return out;
}

/** Datos de un EXIF ajeno: si está dañado o no es de WhatsApp, se ignora. */
function safeExifMeta(exif) {
  if (!exif) return null;
  let d = exif.data;
  // Algunos programas anteponen «Exif\0\0» al bloque TIFF.
  if (d.length > 6 && d[0] === 0x45 && d[1] === 0x78 && d[2] === 0x69 && d[3] === 0x66) d = d.subarray(6);
  try {
    const m = readWhatsappExif(d);
    return m && typeof m === 'object' ? m : null;
  } catch (_) { return null; }
}

/** Tamaño y transparencia de un WebP simple (sin cabecera VP8X). */
function simpleImageInfo(chunks) {
  const vp8 = chunks.find((c) => c.fourcc === 'VP8 ');
  if (vp8 && vp8.data.length >= 10) {
    const d = vp8.data;
    return { width: (d[6] | (d[7] << 8)) & 0x3fff, height: (d[8] | (d[9] << 8)) & 0x3fff, alpha: false };
  }
  const vp8l = chunks.find((c) => c.fourcc === 'VP8L');
  if (vp8l && vp8l.data.length >= 5) {
    const d = vp8l.data;
    const bits = (d[1] | (d[2] << 8) | (d[3] << 16) | (d[4] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, alpha: !!((bits >>> 28) & 1) };
  }
  return { width: 0, height: 0, alpha: false };
}

/** Información de un sticker WebP, animado o fijo: tamaño, cuadros, duración y datos de WhatsApp. */
export function inspectAnimatedWebp(bytes) {
  const chunks = readWebpChunks(bytes);
  const vp8x = chunks.find((c) => c.fourcc === 'VP8X');
  const frames = chunks.filter((c) => c.fourcc === 'ANMF');
  const exif = chunks.find((c) => c.fourcc === 'EXIF');
  const r24 = (d, o) => d[o] | (d[o + 1] << 8) | (d[o + 2] << 16);
  let durationMs = 0;
  for (const f of frames) durationMs += r24(f.data, 12);
  const animated = !!(vp8x && (vp8x.data[0] & 0x02) && frames.length);
  const simple = vp8x ? null : simpleImageInfo(chunks);
  const hasImage = chunks.some((c) => c.fourcc === 'VP8 ' || c.fourcc === 'VP8L');
  return {
    width: vp8x ? r24(vp8x.data, 4) + 1 : simple.width,
    height: vp8x ? r24(vp8x.data, 7) + 1 : simple.height,
    animated,
    frameCount: animated ? frames.length : (hasImage ? 1 : 0),
    durationMs,
    exifMeta: safeExifMeta(exif)
  };
}

/** Devuelve una copia del WebP con el bloque EXIF reemplazado (o añadido). */
export function replaceWebpExif(bytes, exifBytes) {
  const chunks = readWebpChunks(bytes);
  const parts = [];
  if (!chunks.some((c) => c.fourcc === 'VP8X')) {
    // WebP simple (imagen fija): necesita la cabecera extendida para poder llevar EXIF.
    const { width, height, alpha } = simpleImageInfo(chunks);
    if (!width || !height) throw new Error('el sticker no contiene una imagen válida');
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x08 | (alpha ? 0x10 : 0);
    u24le(vp8x, 4, width - 1);
    u24le(vp8x, 7, height - 1);
    parts.push(riffChunk('VP8X', vp8x));
  }
  for (const c of chunks) {
    if (c.fourcc === 'EXIF') continue;
    if (c.fourcc === 'VP8X') {
      const d = c.data.slice();
      d[0] |= 0x08; // indica que hay EXIF
      parts.push(riffChunk('VP8X', d));
    } else {
      parts.push(riffChunk(c.fourcc, c.data));
    }
  }
  parts.push(riffChunk('EXIF', exifBytes));
  const body = concatBytes([te.encode('WEBP'), ...parts]);
  const out = new Uint8Array(8 + body.length);
  out.set(te.encode('RIFF'), 0);
  u32le(out, 4, body.length);
  out.set(body, 8);
  return out;
}
