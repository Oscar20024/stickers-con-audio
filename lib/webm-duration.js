// MediaRecorder de Chrome escribe WebM sin el campo Duration (modo "en vivo"),
// por lo que muchos reproductores muestran duración infinita y no permiten buscar.
// Este módulo inserta Segment > Info > Duration en la cabecera del archivo.
// Implementación propia y mínima de EBML (sin dependencias externas).

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;
const ID_CLUSTER = 0x1f43b675;

const HEAD_BYTES = 1024 * 1024;

function vintLength(firstByte) {
  let mask = 0x80;
  for (let len = 1; len <= 8; len++, mask >>= 1) {
    if (firstByte & mask) return len;
  }
  return 0;
}

function readId(buf, pos) {
  if (pos >= buf.length) return null;
  const len = vintLength(buf[pos]);
  if (!len || len > 4 || pos + len > buf.length) return null;
  let id = 0;
  for (let i = 0; i < len; i++) id = id * 256 + buf[pos + i];
  return { id, len };
}

function readSize(buf, pos) {
  if (pos >= buf.length) return null;
  const len = vintLength(buf[pos]);
  if (!len || pos + len > buf.length) return null;
  const mask = 0xff >> len;
  let value = buf[pos] & mask;
  let unknown = value === mask;
  for (let i = 1; i < len; i++) {
    value = value * 256 + buf[pos + i];
    if (buf[pos + i] !== 0xff) unknown = false;
  }
  return { value, len, unknown };
}

function encodeSize8(value) {
  // Tamaño EBML de 8 bytes: 0x01 + 7 bytes big-endian.
  const out = new Uint8Array(8);
  out[0] = 0x01;
  let v = value;
  for (let i = 7; i >= 1; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  return out;
}

function idBytes(id) {
  const bytes = [];
  let v = id;
  while (v > 0) { bytes.unshift(v & 0xff); v = Math.floor(v / 256); }
  return bytes;
}

function readUint(buf, pos, len) {
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + buf[pos + i];
  return v;
}

function concat(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

/**
 * Devuelve un Uint8Array con la cabecera corregida o null si no hizo falta / no se pudo.
 * Exportado para pruebas.
 */
export function patchWebmHead(head, durationMs) {
  let pos = 0;
  const ebml = readId(head, pos);
  if (!ebml || ebml.id !== ID_EBML) return null;
  pos += ebml.len;
  const ebmlSize = readSize(head, pos);
  if (!ebmlSize || ebmlSize.unknown) return null;
  pos += ebmlSize.len + ebmlSize.value;

  const seg = readId(head, pos);
  if (!seg || seg.id !== ID_SEGMENT) return null;
  const segIdPos = pos;
  pos += seg.len;
  const segSize = readSize(head, pos);
  if (!segSize) return null;
  const segSizePos = pos;
  pos += segSize.len;
  const segDataStart = pos;

  while (pos < head.length) {
    const child = readId(head, pos);
    if (!child) return null;
    const sizePos = pos + child.len;
    const size = readSize(head, sizePos);
    if (!size) return null;
    const dataStart = sizePos + size.len;
    if (child.id === ID_CLUSTER) return null; // Info no apareció antes de los datos
    if (size.unknown) return null;
    const dataEnd = dataStart + size.value;
    if (dataEnd > head.length) return null;

    if (child.id === ID_INFO) {
      let timecodeScale = 1000000;
      const kept = [];
      let p = dataStart;
      while (p < dataEnd) {
        const cid = readId(head, p);
        if (!cid) return null;
        const csize = readSize(head, p + cid.len);
        if (!csize || csize.unknown) return null;
        const cEnd = p + cid.len + csize.len + csize.value;
        if (cEnd > dataEnd) return null;
        if (cid.id === ID_TIMECODE_SCALE) {
          timecodeScale = readUint(head, p + cid.len + csize.len, csize.value) || 1000000;
        }
        if (cid.id === ID_DURATION) {
          const dv = new DataView(head.buffer, head.byteOffset + p + cid.len + csize.len, csize.value);
          const existing = csize.value === 8 ? dv.getFloat64(0) : (csize.value === 4 ? dv.getFloat32(0) : 0);
          if (existing > 0) return null; // ya tiene duración válida
        } else {
          kept.push(head.subarray(p, cEnd));
        }
        p = cEnd;
      }
      const durBytes = new Uint8Array(11);
      durBytes[0] = 0x44; durBytes[1] = 0x89; durBytes[2] = 0x88; // id + tamaño 8
      new DataView(durBytes.buffer).setFloat64(3, (durationMs * 1e6) / timecodeScale);
      const infoData = concat([...kept, durBytes]);
      const newInfo = concat([Uint8Array.from(idBytes(ID_INFO)), encodeSize8(infoData.length), infoData]);
      const oldInfoLen = dataEnd - pos;
      const delta = newInfo.length - oldInfoLen;

      let segSizeBytes;
      if (segSize.unknown) {
        segSizeBytes = head.subarray(segSizePos, segDataStart);
      } else {
        segSizeBytes = encodeSize8(segSize.value + delta);
      }
      return concat([
        head.subarray(0, segIdPos + seg.len),
        segSizeBytes,
        head.subarray(segDataStart, pos),
        newInfo,
        head.subarray(dataEnd)
      ]);
    }
    pos = dataEnd;
  }
  return null;
}

/** Devuelve un Blob WebM con la duración escrita (o el original si no aplica). */
export async function fixWebmDuration(blob, durationMs) {
  if (!blob || !(durationMs > 0)) return blob;
  try {
    const headLen = Math.min(blob.size, HEAD_BYTES);
    const head = new Uint8Array(await blob.slice(0, headLen).arrayBuffer());
    const patched = patchWebmHead(head, durationMs);
    if (!patched) return blob;
    return new Blob([patched, blob.slice(headLen)], { type: blob.type || 'video/webm' });
  } catch (_) {
    return blob;
  }
}
