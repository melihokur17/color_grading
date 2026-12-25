/** LibRaw runs only inside the photo worker, when the camera did not supply a usable JPEG. */
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// DNG OpcodeList3 is big-endian even in little-endian TIFF files. Read only
// WarpRectilinear and FixVignetteRadial. Use the green plane for geometry.
function lensNotes(v, w, h) {
  const notes = {};
  if (v.byteLength < 4) return notes;
  let p = 4;
  for (let i = 0; i < Math.min(64, v.getUint32(0)) && p + 16 <= v.byteLength; i++) {
    const kind = v.getUint32(p), length = v.getUint32(p + 12);
    p += 16;
    if (p + length > v.byteLength) break;
    if (kind === 3 && length === 56 || kind === 1 && (length === 68 || length === 164)) {
      const planes = kind === 1 ? v.getUint32(p) : 0;
      if (kind === 1 && length !== 20 + 48 * planes) break;
      const start = p + (planes === 3 ? 52 : planes ? 4 : 0);
      const k = Array.from({ length: planes ? 6 : 5 }, (_, j) => v.getFloat64(start + 8 * j));
      const x = v.getFloat64(p + length - 16) * w, y = v.getFloat64(p + length - 8) * h;
      if (x >= 0 && x <= w && y >= 0 && y <= h && k.every((a) => Math.abs(a) <= 100)) {
        notes[planes ? 'warp' : 'vignette'] = { k, x, y, radius: Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) };
      }
    }
    p += length;
  }
  return notes;
}

// A small preview provides the camera's color balance, never image detail.
async function previewMean(j) {
  if (!j.file || Math.max(j.w, j.h) < 480) return null;
  try {
    const im = await createImageBitmap(j.file), ctx = new OffscreenCanvas(96, 96).getContext('2d');
    ctx.drawImage(im, 0, 0, 96, 96); im.close();
    const data = ctx.getImageData(0, 0, 96, 96).data, sums = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sums[c] += data[i + c];
    return sums.map((s) => s / (96 * 96 * 255));
  } catch { return null; }
}

function renderSensor(rgb, w, h, { warp, vignette }, target, canvas, ctx, flip) {
  const { width, height } = canvas;
  const color = [0, 0, 0];
  function sample(x, y) {
    if (warp) {
      const { k, radius } = warp, u = (x - warp.x) / radius, v = (y - warp.y) / radius, r = u*u + v*v;
      const scale = clamp(k[0] + r*(k[1] + r*(k[2] + r*k[3])), .5, 1.5);
      x = warp.x + radius*(scale*u + 2*k[4]*u*v + k[5]*(r + 2*u*u));
      y = warp.y + radius*(scale*v + 2*k[5]*u*v + k[4]*(r + 2*v*v));
    }
    x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
    let gain = 1;
    if (vignette) {
      const { k, radius } = vignette, u = (x - vignette.x) / radius, v = (y - vignette.y) / radius, r = u*u + v*v;
      const g = 1 + r*(k[0] + r*(k[1] + r*(k[2] + r*(k[3] + r*k[4]))));
      gain = clamp(g, .25, 4) ** (1 / 2.2);
    }
    const left = Math.floor(x), top = Math.floor(y), a = x - left, b = y - top;
    const i = 3*(top*w + left), right = left < w - 1 ? 3 : 0, down = top < h - 1 ? w*3 : 0;
    for (let c = 0; c < 3; c++) {
      const q = i + c, t = (1-a)*rgb[q] + a*rgb[q+right], d = (1-a)*rgb[q+down] + a*rgb[q+down+right];
      color[c] = Math.min(255, gain*((1-b)*t + b*d));
    }
  }

  const gains = [1, 1, 1];
  if (target) {
    const sums = [0, 0, 0];
    for (let y = .5; y < 96; y++) for (let x = .5; x < 96; x++) {
      sample(x*w/96, y*h/96);
      for (let c = 0; c < 3; c++) sums[c] += color[c];
    }
    // A smooth curve through black and white avoids clipping highlights.
    const odds = (v) => { v = clamp(v, .01, .99); return v / (1-v); };
    for (let c = 0; c < 3; c++) gains[c] = clamp(odds(target[c]) / odds(sums[c] / (96*96*255)), .65, 1.45);
  }
  const strip = ctx.createImageData(width, 128);
  for (let row = 0; row < height; row += strip.height) {
    let i = 0;
    for (let y = row; y < Math.min(height, row + strip.height); y++) for (let x = 0; x < width; x++) {
      let u = (x+.5)/width, v = (y+.5)/height;
      if (flip & 4) { const t = u; u = v; v = t; }
      sample((flip & 1 ? 1-u : u)*w-.5, (flip & 2 ? 1-v : v)*h-.5);
      for (let c = 0; c < 3; c++) strip.data[i++] = color[c]*gains[c] / (1 + (gains[c]-1)*color[c]/255);
      strip.data[i++] = 255;
    }
    ctx.putImageData(strip, 0, row);
  }
}

export async function sensorImage(j, largest) {
  if (j.sensor.length > 256 * 1024 * 1024) throw new Error('RAW too large');
  const target = await previewMean(j);
  const { default: create } = await import('./decoder.mjs');
  const mod = await create(), input = mod._malloc(j.sensor.length), info = mod._malloc(16 + 1048576);
  mod.HEAPU8.set(j.sensor, input);
  const mobile = navigator.deviceMemory <= 4 || /Android|iPhone|iPad|Mobile/.test(navigator.userAgent);
  const ptr = mod._decode(input, j.sensor.length, info, mobile);
  if (!ptr) throw new Error('Unsupported sensor data');
  // Memory may move during development. Read the views only after decode.
  const memory = mod.HEAPU8.buffer, [w, h, size, flip] = new Uint32Array(memory, info, 4);
  const notes = lensNotes(new DataView(memory, info + 16, size), w, h);
  const [canvas, ctx] = flip & 4 ? largest(h, w) : largest(w, h);
  renderSensor(new Uint8Array(memory, ptr, w*h*3), w, h, notes, target, canvas, ctx, flip);
  try { return await canvas.convertToBlob({ type: 'image/jpeg', quality: .98 }); }
  finally { canvas.width = canvas.height = 1; }
}
