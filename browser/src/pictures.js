/** Opening and writing image files with what the browser offers. Images are {data: RGB bytes, width, height}. */
import { shrinkTo } from './color.js';
import { sensorImage } from './sensor.js';
import { pictureIn } from './raw.js';

export class Refused extends Error {} // the sentence is shown to the user
const MAX_MP = 100;

const sheet = (w, h) => { const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true }); if (!x) throw new Refused('There is not enough memory for this photo. Close some apps and try again.'); return [c, x]; };

/** Prefer the camera's rendering when large enough. Decode the sensor only for small or missing previews. */
export async function develop(file) {
  const j = await pictureIn(file); if (!j) return file;
  if (!j.sensor) return j.file;
  try {
    const blob = await sensorImage(j, largest);
    return new File([await withExif(blob, j.exif)], file.name.replace(/\.[^.]*$/, '.jpg'), { type: 'image/jpeg' });
  } catch (error) {
    if (error instanceof Refused) throw error;
    throw new Refused('Could not develop this RAW file on this device. Try exporting it as a JPEG first.');
  }
}

/** The browser turns the photo upright and brings its colors to sRGB. */
export async function open(file) {
  let im;
  try { im = await createImageBitmap(file); } catch { throw new Refused(/\.(hei[cf])$/i.test(file.name ?? '') ? 'This browser cannot open HEIC photos. Choose a JPEG, or open this page in Safari.' : 'This file could not be opened as a photo.'); }
  const { width: w, height: h } = im, no = (text) => { im.close(); throw new Refused(text); };
  if (w * h > MAX_MP * 1e6) no(`This photo is too large. The limit is ${MAX_MP} megapixels.`);
  if (Math.min(w, h) < 16) no('This photo is too small.');
  if (Math.max(w, h) > 30 * Math.min(w, h)) no('This image is too narrow to use as a photo.');
  return im;
}
/** Reads the opened photo in strips: phones cannot hold one very large canvas. */
export function reader(im, high = 512) {
  let c, x;
  return (y0, y1) => {
    if (!c || c.height < y1 - y0) [c, x] = sheet(im.width, Math.max(high, y1 - y0));
    x.globalCompositeOperation = 'copy'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.globalCompositeOperation = 'source-over';
    x.drawImage(im, 0, -y0); return x.getImageData(0, 0, im.width, y1 - y0).data;
  };
}
/** The photo at most `long` pixels wide or high, averaged the same way as in the Python engine. */
export function small(im, long) {
  const s = Math.min(1, long / Math.max(im.width, im.height)), w = Math.max(1, Math.round(im.width * s)), h = Math.max(1, Math.round(im.height * s)), rows = reader(im), data = new Uint8ClampedArray(w * h * 3), k = im.height / h, at = Math.max(1, Math.floor(480 / k));
  for (let y = 0; y < h; y += at) { // each strip covers whole rows of the small image
    const y1 = Math.min(h, y + at), a = Math.floor(y * k + 1e-6), b = Math.min(im.height, Math.ceil(y1 * k - 1e-6)), src = rows(a, b);
    if (s === 1) { for (let i = 0, j = y * w * 3; i < src.length; i += 4) { data[j++] = src[i]; data[j++] = src[i + 1]; data[j++] = src[i + 2]; } } else data.set(Uint8ClampedArray.from(shrinkTo(src, im.width, b - a, w, y1 - y, 4, [y * k - a, y1 * k - a])), y * w * 3);
  }
  return { data, width: w, height: h };
}
export async function jpeg({ data, width, height }, quality = .92) {
  const [c, x] = sheet(width, height), im = x.createImageData(width, height);
  for (let i = 0, j = 0; j < data.length; i += 4, j += 3) { im.data[i] = data[j]; im.data[i + 1] = data[j + 1]; im.data[i + 2] = data[j + 2]; im.data[i + 3] = 255; }
  x.putImageData(im, 0, 0); return c.convertToBlob({ type: 'image/jpeg', quality });
}
/** A canvas for the finished photo. Some phones refuse very large ones; then the photo is saved as large as the phone allows. -> [canvas, context, scale] */
export function largest(w, h) {
  for (let s = 1; ; s = Math.min(s * .8, Math.sqrt(16.7e6 / (w * h)))) {
    try { const [c, x] = sheet(Math.floor(w * s), Math.floor(h * s)); x.fillStyle = '#fff'; x.fillRect(c.width - 1, c.height - 1, 1, 1); if (x.getImageData(c.width - 1, c.height - 1, 1, 1).data[0] === 255) return [c, x, s]; } catch { /* smaller */ }
    if (w * h * s * s < 1e6) throw new Refused('There is not enough memory to save this photo. Close some apps and try again.');
  }
}

/** Date, camera and place from the original JPEG, so that the saved photo sorts correctly. The photo is already upright, so the note "turn me" is taken out. */
export async function exifOf(file) {
  const b = new Uint8Array(await file.slice(0, 400000).arrayBuffer()), v = new DataView(b.buffer);
  if (b[0] !== 0xFF || b[1] !== 0xD8) return null;
  for (let p = 2; p + 4 < b.length && b[p] === 0xFF && b[p + 1] !== 0xDA;) {
    const n = v.getUint16(p + 2);
    if (b[p + 1] === 0xE1 && String.fromCharCode(...b.subarray(p + 4, p + 8)) === 'Exif' && p + 2 + n <= b.length) {
      const e = b.slice(p, p + 2 + n), w = new DataView(e.buffer), t = 10, little = w.getUint16(t) === 0x4949;
      try {
        const d = t + w.getUint32(t + 4, little), k = w.getUint16(d, little);
        for (let i = 0; i < k; i++) if (w.getUint16(d + 2 + i * 12, little) === 0x0112) w.setUint16(d + 10 + i * 12, 1, little);
        w.setUint32(d + 2 + k * 12, 0, little); // the old small picture no longer fits
        return e;
      } catch { return null; }
    }
    p += 2 + n;
  }
  return null;
}
export async function withExif(blob, exif) {
  if (!exif) return blob;
  return new Blob([blob.slice(0, 2), exif, blob.slice(2)], { type: 'image/jpeg' });
}

// ---- several photos in one zip file, without compression
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
async function crc(blob) { let c = 0xFFFFFFFF; for (let p = 0; p < blob.size; p += 1 << 22) for (const b of new Uint8Array(await blob.slice(p, p + (1 << 22)).arrayBuffer())) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
export async function zip(files) {
  const out = [], list = [], d = new Date(), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, day = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate(); let at = 0;
  const numbers = (...a) => { const v = new DataView(new ArrayBuffer(a.reduce((s, [n]) => s + n, 0))); let p = 0; for (const [n, x] of a) { if (n === 2) v.setUint16(p, x, true); else v.setUint32(p, x, true); p += n; } return v; };
  for (const { name, blob } of files) {
    const n = new TextEncoder().encode(name), c = await crc(blob), same = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, day], [4, c], [4, blob.size], [4, blob.size], [2, n.length], [2, 0]];
    out.push(numbers([4, 0x04034b50], ...same), n, blob); list.push(numbers([4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), n); at += 30 + n.length + blob.size;
  }
  const size = list.reduce((s, x) => s + x.byteLength, 0); return new Blob([...out, ...list, numbers([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0])], { type: 'application/zip' });
}
