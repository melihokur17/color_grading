/** RAW files of cameras (RAF, CR2, CR3, NEF, ARW, DNG ...). Many cameras put a finished JPEG into them, with its own colors. This finds the largest one. The same steps are in engine/raw.py. */
const text = (b, p, n) => String.fromCharCode(...b.subarray(p, p + n));

/** First directory of the TIFF block at t: {tag: [type, count, position of the value]}, and the way to read its numbers. */
function tags(b, t) {
  const v = new DataView(b.buffer, b.byteOffset, b.length), little = b[t] === 0x49, T = {};
  const u2 = (p) => v.getUint16(p, little), u4 = (p) => v.getUint32(p, little);
  try { const d = t + u4(t + 4), n = Math.min(u2(d), 200); for (let i = 0, p = d + 2; i < n && p + 12 <= b.length; i++, p += 12) T[u2(p)] = [u2(p + 2), u4(p + 4), p + 8]; } catch { /* cut off */ }
  return { T, u2, u4 };
}
function isRaw(b) {
  if (['FUJIFILMCCD-RAW', 'IIRO', 'IIRS', 'MMOR', 'IIU\0'].some((h) => text(b, 0, h.length) === h) || text(b, 4, 8) === 'ftypcrx ') return true;
  if (!['II*\0', 'MM\0*'].includes(text(b, 0, 4))) return false;
  if (text(b, 8, 2) === 'CR') return true;
  const { T, u2, u4 } = tags(b, 0), short = (k) => (T[k] ? (T[k][0] === 3 ? u2 : u4)(T[k][2]) : 0);
  return !!T[0xC612] || (!!T[0x010F] && (!!T[0x014A] || !!(short(0x00FE) & 1) || [32803, 34892].includes(short(0x0106)))); // an ordinary TIFF photo has none of these
}
/** The JPEG that starts at i: {w, h, end, up: does it know which way is up}, or null if it is not a picture that can be shown. */
function jpegAt(b, i) {
  let p = i + 2, w = 0, h = 0, up = false;
  while (p + 2 <= b.length) {
    if (b[p] !== 0xFF) return null;
    const m = b[p + 1]; if (m === 0xFF) { p++; continue; }
    p += 2;
    if (m === 0xD9) return w ? { w, h, end: p, up } : null; // often the last two bytes of the file
    if (m === 1 || (m >= 0xD0 && m <= 0xD7)) continue;
    if (p + 8 > b.length) return null;
    const n = b[p] << 8 | b[p + 1]; if (m < 0xC0 || n < 2) return null;
    if (m >= 0xC0 && m <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(m)) {
      if (m > 0xC2 || b[p + 2] !== 8 || ![1, 3].includes(b[p + 7])) return null; // this is the sensor data itself
      h = b[p + 3] << 8 | b[p + 4]; w = b[p + 5] << 8 | b[p + 6];
    }
    if (m === 0xE1 && text(b, p + 2, 4) === 'Exif') up ||= !!tags(b, p + 8).T[0x0112];
    p += n;
    if (m === 0xDA) {
      for (;; p++) { p = b.indexOf(0xFF, p); if (p < 0 || p + 1 >= b.length) return null; const q = b[p + 1]; if (q !== 0 && q !== 0xFF && !(q >= 0xD0 && q <= 0xD7)) break; }
    }
  }
  return null;
}
/** A small note for the JPEG with what only the RAW file knows: which way is up, camera and date. */
function note(b, t, upright = false) {
  const { T, u2, u4 } = tags(b, t), L = [0x010F, 0x0110, 0x0112, 0x0132].filter((k) => T[k] && (k === 0x0112 ? !upright : T[k][0] === 2)), more = []; let at = 14 + 12 * L.length;
  const out = [0x49, 0x49, 42, 0, 8, 0, 0, 0, L.length, 0], two = (n) => out.push(n & 255, n >> 8 & 255), four = (n) => { two(n & 65535); two(n >>> 16); };
  for (const k of L) {
    const [, count, p] = T[k];
    if (k === 0x0112) { two(k); two(3); four(1); two(u2(p)); two(0); continue; }
    const c = Math.min(count, 64), from = c <= 4 ? p : t + u4(p), v = Array.from({ length: c }, (_, i) => { const x = b[from + i] ?? 0; return x < 128 ? x : 63; });
    two(k); two(2); four(c); if (c <= 4) out.push(...v, ...Array(4 - c).fill(0)); else { four(at); at += c; more.push(...v); }
  }
  four(0); out.push(...more); const n = out.length + 8; return Uint8Array.from([0xFF, 0xE1, n >> 8, n & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...out]);
}
/** RAW file -> parts of its largest JPEG and its size, or null if there is none. */
function jpegInside(b) {
  let best = null;
  for (let i = b.indexOf(0xFF); i >= 0 && i + 3 < b.length;) {
    if (b[i + 1] !== 0xD8 || b[i + 2] !== 0xFF) { i = b.indexOf(0xFF, i + 1); continue; }
    const j = jpegAt(b, i); if (j && (!best || j.w * j.h > best.w * best.h)) best = { ...j, i };
    i = b.indexOf(0xFF, j ? j.end : i + 3);
  }
  if (!best) return null;
  let t = 0; if (text(b, 4, 8) === 'ftypcrx ') for (let i = 0; i < 1e5; i++) if (b[i] === 0x43 && text(b, i, 4) === 'CMT1') { t = i + 4; break; }
  const { i, end, w, h, up } = best; return { w, h, parts: up || text(b, 0, 4) === 'FUJI' ? [b.subarray(i, end)] : [b.subarray(i, i + 2), note(b, t), b.subarray(i + 2, end)] };
}
/** null if the file is not RAW. Otherwise the finished picture in it as a JPEG file with its size, or { file: null } if there is none. */
export async function pictureIn(file) {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer()); if (!/^(FUJI|II|MM|....ftypcrx )/s.test(text(head, 0, head.length))) return null;
  const b = new Uint8Array(await file.arrayBuffer()); if (!isRaw(b)) return null;
  const j = jpegInside(b);
  const result = j ? { w: j.w, h: j.h, file: new File(j.parts, file.name.replace(/\.[^.]*$/, '.jpg'), { type: 'image/jpeg' }) } : { w: 0, h: 0, file: null };
  if (Math.max(result.w, result.h) < 1000) {
    result.sensor = b;
    if (b[0] === 73 || b[0] === 77) result.exif = note(b, 0, true);
  }
  return result;
}
