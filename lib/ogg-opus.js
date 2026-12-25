// Audio Ogg/Opus (RFC 3533 + RFC 7845) codificado con WebCodecs (AudioEncoder) y
// empaquetado con un muxer Ogg propio, sin dependencias externas.

export const OPUS_RATE = 48000;

// ---------------------------------------------------------------- CRC de Ogg (polinomio 0x04C11DB7, sin reflejar)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
    t[i] = r >>> 0;
  }
  return t;
})();

export function oggCrc(bytes) {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  return crc >>> 0;
}

function oggPage({ headerType, granule, serial, seq, packets }) {
  const segs = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) { segs.push(255); n -= 255; }
    segs.push(n);
  }
  if (segs.length > 255) throw new Error('demasiados segmentos en una página Ogg');
  const bodyLen = packets.reduce((n, p) => n + p.length, 0);
  const page = new Uint8Array(27 + segs.length + bodyLen);
  const dv = new DataView(page.buffer);
  page.set([0x4f, 0x67, 0x67, 0x53], 0);  // "OggS"
  page[4] = 0;                            // versión
  page[5] = headerType;
  dv.setBigInt64(6, BigInt(granule), true);
  dv.setUint32(14, serial, true);
  dv.setUint32(18, seq, true);
  dv.setUint32(22, 0, true);              // CRC (se calcula con 0)
  page[26] = segs.length;
  page.set(segs, 27);
  let o = 27 + segs.length;
  for (const p of packets) { page.set(p, o); o += p.length; }
  dv.setUint32(22, oggCrc(page), true);
  return page;
}

function segmentsFor(len) { return Math.floor(len / 255) + 1; }

/**
 * @param {{data:Uint8Array, samples:number}[]} packets  paquetes Opus y muestras (a 48 kHz) de cada uno
 * @param {number} preSkip       muestras a descartar al inicio (retardo del codificador)
 * @param {number} totalSamples  muestras reales de audio (para recortar el final con la granule)
 */
export function buildOggOpus(packets, { preSkip = 312, totalSamples, channels = 1, vendor = 'Stickers con Audio' } = {}) {
  const serial = (Math.random() * 0xffffffff) >>> 0;
  const te = new TextEncoder();
  const head = new Uint8Array(19);
  head.set(te.encode('OpusHead'), 0);
  head[8] = 1;                 // versión
  head[9] = channels;
  const hv = new DataView(head.buffer);
  hv.setUint16(10, preSkip, true);
  hv.setUint32(12, OPUS_RATE, true);
  hv.setInt16(16, 0, true);    // ganancia
  head[18] = 0;                // familia de mapeo 0 (mono/estéreo)

  const vend = te.encode(vendor);
  const tags = new Uint8Array(8 + 4 + vend.length + 4);
  tags.set(te.encode('OpusTags'), 0);
  const tv = new DataView(tags.buffer);
  tv.setUint32(8, vend.length, true);
  tags.set(vend, 12);
  tv.setUint32(12 + vend.length, 0, true);

  const pages = [
    oggPage({ headerType: 0x02, granule: 0, serial, seq: 0, packets: [head] }),
    oggPage({ headerType: 0x00, granule: 0, serial, seq: 1, packets: [tags] })
  ];
  const total = Number.isFinite(totalSamples) ? totalSamples : packets.reduce((n, p) => n + p.samples, 0);
  const finalGranule = preSkip + total;
  let seq = 2;
  let samplesSoFar = 0;
  let i = 0;
  while (i < packets.length) {
    const group = [];
    let segCount = 0;
    // ~1 s de audio por página (máx. 255 segmentos).
    while (i < packets.length && group.length < 50 && segCount + segmentsFor(packets[i].data.length) <= 255) {
      segCount += segmentsFor(packets[i].data.length);
      samplesSoFar += packets[i].samples;
      group.push(packets[i].data);
      i++;
    }
    const last = i >= packets.length;
    const granule = last ? finalGranule : Math.min(finalGranule, preSkip + samplesSoFar);
    pages.push(oggPage({ headerType: last ? 0x04 : 0x00, granule, serial, seq: seq++, packets: group }));
  }
  const size = pages.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of pages) { out.set(p, o); o += p.length; }
  return out;
}

/**
 * Codifica PCM (Float32 por canal, 48 kHz) a paquetes Opus con WebCodecs.
 * @returns {Promise<{packets:{data:Uint8Array,samples:number}[], preSkip:number, config:object}>}
 */
export async function encodeOpus(channelsData, bitrate = 32000) {
  if (typeof AudioEncoder === 'undefined') throw new Error('este Chrome no tiene WebCodecs (AudioEncoder); actualízalo');
  const nch = channelsData.length;
  const base = { codec: 'opus', sampleRate: OPUS_RATE, numberOfChannels: nch, bitrate };
  const candidates = [
    { ...base, bitrateMode: 'variable', opus: { frameDuration: 20000, application: 'audio' } },
    { ...base, opus: { frameDuration: 20000 } },
    base
  ];
  let config = null;
  for (const c of candidates) {
    try { if ((await AudioEncoder.isConfigSupported(c)).supported) { config = c; break; } } catch (_) { /* siguiente */ }
  }
  if (!config) throw new Error('este Chrome no puede codificar Opus');

  const packets = [];
  let description = null;
  let encError = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const samples = chunk.duration ? Math.round((chunk.duration * OPUS_RATE) / 1e6) : 960;
      packets.push({ data, samples });
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !description) {
        description = new Uint8Array(meta.decoderConfig.description instanceof ArrayBuffer
          ? meta.decoderConfig.description : meta.decoderConfig.description.buffer);
      }
    },
    error: (e) => { encError = e; }
  });
  encoder.configure(config);

  const total = channelsData[0].length;
  const block = 4800; // 100 ms
  for (let off = 0; off < total; off += block) {
    const n = Math.min(block, total - off);
    const planar = new Float32Array(n * nch);
    for (let c = 0; c < nch; c++) planar.set(channelsData[c].subarray(off, off + n), c * n);
    const ad = new AudioData({
      format: 'f32-planar', sampleRate: OPUS_RATE, numberOfFrames: n, numberOfChannels: nch,
      timestamp: Math.round((off * 1e6) / OPUS_RATE), data: planar
    });
    encoder.encode(ad);
    ad.close();
  }
  await encoder.flush();
  encoder.close();
  if (encError) throw new Error(`error del codificador Opus: ${encError.message || encError}`);

  let preSkip = 312;
  if (description && description.length >= 12 && new TextDecoder().decode(description.subarray(0, 8)) === 'OpusHead') {
    preSkip = description[10] | (description[11] << 8);
  }
  return { packets, preSkip, config };
}
