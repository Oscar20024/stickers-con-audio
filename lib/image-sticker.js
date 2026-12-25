// Sticker normal (sin sonido) a partir de una imagen. Una imagen fija da un WebP fijo; un GIF,
// WebP o PNG animado da un WebP animado. Todo en el navegador, sin subir nada.
import { drawRects, formatBytes } from './validator.js';
import { framePayloadFromStatic, buildAnimatedWebp, whatsappExif, inspectAnimatedWebp, replaceWebpExif } from './webp.js';

export const IMAGE_LIMITS = Object.freeze({
  SIDE: 512,
  MAX_INPUT_BYTES: 50 * 1024 * 1024,
  STATIC_BYTES: 100 * 1024,       // peso recomendado por WhatsApp para stickers fijos
  ANIMATED_BYTES: 960000,         // el servidor rechaza los de más de 1 MB
  MAX_ANIMATED_MS: 10000,         // duración máxima de un sticker animado
  MIN_FRAME_MS: 50,               // hasta 20 cuadros por segundo
  STATIC_QUALITIES: [0.95, 0.9, 0.82, 0.74, 0.65, 0.55, 0.45, 0.35, 0.25, 0.15],
  ANIMATED_PLANS: [[512, 0.75], [512, 0.55], [384, 0.6], [384, 0.4], [320, 0.45], [256, 0.4], [256, 0.2]]
});

const IMAGE_EXT = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|apng|ico)$/i;

export function isImageFile(file) {
  return !!file && ((file.type || '').startsWith('image/') || (!file.type && IMAGE_EXT.test(file.name || '')));
}

function precheck(file) {
  if (!file.size) throw new Error('el archivo está vacío');
  if (file.size > IMAGE_LIMITS.MAX_INPUT_BYTES) throw new Error(`la imagen pesa ${formatBytes(file.size)} y el máximo es ${formatBytes(IMAGE_LIMITS.MAX_INPUT_BYTES)}`);
  if (/\.hei[cf]$/i.test(file.name || '') || /hei[cf]/.test(file.type || '')) {
    throw new Error('Chrome no abre fotos HEIC de iPhone; guárdala como JPG o PNG');
  }
}

/** Cuadros de un GIF, WebP o PNG animado. Devuelve null si la imagen es fija. */
async function openAnimation(file) {
  if (typeof ImageDecoder === 'undefined' || !/^image\/(gif|webp|png|apng|avif)$/.test(file.type || '')) return null;
  const type = file.type === 'image/apng' ? 'image/png' : file.type;
  let decoder = null;
  try {
    if (!await ImageDecoder.isTypeSupported(type)) return null;
    decoder = new ImageDecoder({ data: await file.arrayBuffer(), type });
    await decoder.tracks.ready;
    await decoder.completed; // hasta aquí no se conoce el total de cuadros
    const track = decoder.tracks.selectedTrack;
    if (track && track.animated && track.frameCount > 1) return { decoder, frameCount: track.frameCount };
  } catch (_) { /* se trata como imagen fija */ }
  if (decoder) decoder.close();
  return null;
}

/**
 * Abre una imagen y la deja lista para convertirla varias veces.
 * @returns {Promise<{width:number, height:number, animated:boolean, preview:CanvasImageSource, decoder:ImageDecoder|null, frameCount:number, close:()=>void}>}
 */
export async function openImage(file) {
  precheck(file);
  const animation = await openAnimation(file);
  let preview;
  try {
    preview = await createImageBitmap(file);
  } catch (_) {
    if (animation) animation.decoder.close();
    throw new Error('Chrome no puede abrir esta imagen (está dañada o su formato no es compatible)');
  }
  return {
    width: preview.width, height: preview.height, preview,
    animated: !!animation, decoder: animation ? animation.decoder : null,
    frameCount: animation ? animation.frameCount : 1,
    close() { preview.close(); if (animation) animation.decoder.close(); }
  };
}

function draw(ctx, source, w, h, side, o) {
  ctx.clearRect(0, 0, side, side);
  if (!o.transparent) {
    ctx.fillStyle = o.background || '#ffffff';
    ctx.fillRect(0, 0, side, side);
  }
  const r = drawRects(w, h, side, side, o.fit === 'cover' ? 'cover' : 'contain');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);
}

function newCanvas(side) {
  const c = document.createElement('canvas');
  c.width = side; c.height = side;
  return c;
}

async function toWebp(canvas, quality) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
  if (!blob) throw new Error('el navegador no pudo crear el WebP');
  return new Uint8Array(await blob.arrayBuffer());
}

async function makeStatic(image, o, exif) {
  const side = IMAGE_LIMITS.SIDE;
  const canvas = newCanvas(side);
  draw(canvas.getContext('2d'), image.preview, image.width, image.height, side, o);
  let out = null;
  for (const q of IMAGE_LIMITS.STATIC_QUALITIES) {
    out = replaceWebpExif(await toWebp(canvas, q), exif);
    if (out.length <= IMAGE_LIMITS.STATIC_BYTES) break;
  }
  return out;
}

/** Decodifica la animación completa a mapas de bits de 512 px, juntando los cuadros demasiado cortos. */
async function decodeFrames(image, o, check) {
  const side = IMAGE_LIMITS.SIDE;
  const canvas = newCanvas(side);
  const ctx = canvas.getContext('2d');
  const frames = [];
  let total = 0;
  let truncated = false;
  for (let i = 0; i < image.frameCount; i += 1) {
    check();
    if (total >= IMAGE_LIMITS.MAX_ANIMATED_MS) { truncated = true; break; }
    const { image: frame } = await image.decoder.decode({ frameIndex: i });
    // Los GIF con 0 o 10 ms por cuadro se muestran a 100 ms en todos los navegadores.
    let ms = (frame.duration || 0) / 1000;
    if (ms <= 10) ms = 100;
    const prev = frames[frames.length - 1];
    if (prev && prev.durationMs < IMAGE_LIMITS.MIN_FRAME_MS) prev.durationMs += ms;
    else {
      draw(ctx, frame, frame.displayWidth, frame.displayHeight, side, o);
      frames.push({ bitmap: await createImageBitmap(canvas), durationMs: ms });
    }
    total += ms;
    frame.close();
  }
  return { frames, truncated };
}

async function makeAnimated(image, o, exif, check, progress) {
  const { frames, truncated } = await decodeFrames(image, o, check);
  try {
    for (const [side, quality] of IMAGE_LIMITS.ANIMATED_PLANS) {
      const canvas = newCanvas(side);
      const ctx = canvas.getContext('2d');
      const encoded = [];
      let bytes = 0;
      for (let i = 0; i < frames.length; i += 1) {
        check();
        ctx.clearRect(0, 0, side, side);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(frames[i].bitmap, 0, 0, side, side);
        const f = framePayloadFromStatic(await toWebp(canvas, quality));
        bytes += f.payload.length + 24;
        if (bytes > IMAGE_LIMITS.ANIMATED_BYTES) break; // no cabe: siguiente tamaño o calidad
        encoded.push({ ...f, durationMs: frames[i].durationMs });
        progress(`Convirtiendo la animación… ${Math.round(((i + 1) / frames.length) * 100)} %`);
      }
      if (encoded.length < frames.length) continue;
      const out = buildAnimatedWebp(encoded, side, side, exif);
      if (out.length <= IMAGE_LIMITS.ANIMATED_BYTES) return { bytes: out, truncated };
    }
  } finally {
    for (const f of frames) f.bitmap.close();
  }
  throw new Error('la animación es demasiado larga o pesada para un sticker (máximo 1 MB)');
}

/**
 * @param {Awaited<ReturnType<typeof openImage>>} image
 * @param {{fit:'contain'|'cover', transparent:boolean, background:string,
 *   pack:{id:string,name:string,publisher:string,emojis:string[]},
 *   isStale?:()=>boolean, onProgress?:(t:string)=>void}} o
 */
export async function createImageSticker(image, o) {
  const check = () => {
    if (o.isStale && o.isStale()) { const e = new Error('cancelado'); e.name = 'AbortError'; throw e; }
  };
  const exif = whatsappExif({
    'sticker-pack-id': o.pack.id,
    'sticker-pack-name': o.pack.name,
    'sticker-pack-publisher': o.pack.publisher,
    emojis: o.pack.emojis
  });
  let bytes;
  let truncated = false;
  if (image.animated) ({ bytes, truncated } = await makeAnimated(image, o, exif, check, o.onProgress || (() => {})));
  else bytes = await makeStatic(image, o, exif);
  check();
  const blob = new Blob([bytes], { type: 'image/webp' });
  (await createImageBitmap(blob)).close(); // comprueba que el resultado se puede abrir
  return { webp: blob, info: inspectAnimatedWebp(bytes), truncated };
}
