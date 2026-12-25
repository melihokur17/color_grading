/** The browser version from start to end in Chrome, at the size of a phone. Needs photos of your own:
 *  node page.mjs photo.jpg second.jpg example.jpg [folder for screenshots]   (first: build.py) */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const [one, two, example, out] = process.argv.slice(2).map((p) => resolve(p)), SITE = resolve(import.meta.dirname, '../site'), KINDS = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.bin': 'application/octet-stream' };
let requests = [];
// Below a folder on purpose: that is how GitHub Pages serves it.
const server = createServer(async (q, a) => {
  const path = decodeURIComponent(new URL(q.url, 'http://x').pathname); requests.push(`${q.method} ${path}`);
  try { if (!path.startsWith('/color_grading/')) throw new Error(); const f = path.slice(15) || 'index.html', b = await readFile(join(SITE, f)); a.writeHead(200, { 'Content-Type': KINDS[extname(f)] ?? 'text/plain' }); a.end(b); } catch { a.writeHead(404); a.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r)); process.env.MOCK_PORT = server.address().port;
const { openBrowser, wait } = await import('../../app/mock/browser.mjs');
let failed = 0; const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`  ${ok ? 'ok ' : 'FAILED'} ${name} ${extra}`); };
const t = await openBrowser(), PHONE = { width: 390, height: 844, dpr: 2, touch: true, path: '/color_grading/', before: 'try { localStorage.setItem("hint-shown", "1") } catch {}' };
const s = await t.page(PHONE), q = (code) => s.js(code), shoot = (n) => out && s.shoot(join(out, `${n}.png`)), text = (p) => q(`document.querySelector(${JSON.stringify(p)})?.textContent ?? ''`), timed = async (f) => { const a = Date.now(); await f(); return `${((Date.now() - a) / 1000).toFixed(1)} s`; };
const small = (src) => `(async () => { const i = await createImageBitmap(await (await fetch(${src})).blob()), k = document.createElement('canvas'), x = k.getContext('2d'); k.width = 60; k.height = 40; x.imageSmoothingQuality = 'high'; x.drawImage(i, 0, 0, 60, 40); return [...x.getImageData(0, 0, 60, 40).data].filter((_, i) => i % 4 < 3); })()`;
const shown = async () => { const k = await s.spot('#frame'); return q(small(`'data:image/png;base64,${(await s.send('Page.captureScreenshot', { format: 'png', clip: { x: k.left, y: k.top, width: k.width, height: k.height, scale: 1 } })).data}'`)); };
try {
  check('no text prompt', await q('!document.querySelector("#request-box")'));
  check('opens empty', await s.until('document.querySelector("#app").dataset.screen === "empty"', 20000)); check('no Videos screen, says that photos stay here', await q('!document.querySelector(".screens")') && (await text('#empty')).includes('Nothing is uploaded')); await shoot('1-empty');
  check('picker and looks visible before import', await q('document.querySelector("#pick-photo").offsetWidth > 0 && document.querySelector("#look-strip").offsetWidth > 0 && document.querySelector("#save").disabled'));
  await s.click('.look[data-id="old-film"]');
  check('can pick a look before import', await q('document.querySelector(".look[aria-pressed=true]")?.dataset.id === "old-film"'));
  check('photo added', await s.files('#photo-file', one).then(() => true), await timed(() => s.until('document.querySelector("#app").dataset.screen === "edit" && !document.querySelector("#save").disabled', 40000))); await s.ready(); await shoot('2-photo');
  check('first photo uses the chosen look', await q('document.querySelector(".look[aria-pressed=true]")?.dataset.id === "old-film"'));
  await s.until('[...document.querySelectorAll(".look img")].filter((i) => i.src.startsWith("blob:")).length >= 12', 30000); check('looks show the own photo', true);
  await s.click('.look[data-id="cinema"]'); check('built-in look', await s.until('document.querySelector(".look[aria-pressed=true]")?.dataset.id === "cinema"'), await timed(() => s.ready())); check('three suggestions', await q('document.querySelectorAll(".suggestion").length') === 3); await shoot('3-look');
  await q('document.querySelector(".look.create").click()'); await wait(300); await s.files('#example-file', example); await s.until('document.querySelector("#look-dialog .example canvas, #look-dialog .example img")'); await shoot('4-new-look');
  await q('document.querySelector("#look-name").value = "My mood"; document.querySelector("#look-name").dispatchEvent(new Event("input", { bubbles: true }))'); await q('document.querySelector("#look-dialog [type=submit]").click()');
  check('new look', true, await timed(() => s.until('!document.querySelector("#look-dialog").open && document.querySelector(".look[aria-pressed=true]")?.textContent.includes("My mood")', 30000))); await s.ready(); await wait(600); await shoot('5-my-look');
  await q('document.querySelector("#quick-requests button").click()');
  check('Warmer adds one step', await s.until('document.querySelector("#quick-requests button").dataset.level === "1"'));
  await wait(4500); // the message covers a part of the photo
  // Saving: is the file the same picture as on the screen? The phone's share sheet does not exist here, so the download is caught.
  await q(`window.saved = []; navigator.canShare = undefined; document.addEventListener('click', (e) => { const a = e.target.closest?.('a[download]'); if (a) { e.preventDefault(); window.saved.push(fetch(a.href).then(async (y) => ({ name: a.download, blob: await y.blob() }))); } }, true)`);
  const screen = await shown(); await q('document.querySelector("#save").click()'); check('saved', true, await timed(() => s.until('window.saved.length === 1', 60000)));
  const f = await q(`(async () => { const { name, blob } = await window.saved[0], im = await createImageBitmap(blob); window.last = URL.createObjectURL(blob); const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (const v of b.subarray(0, 4000)) s += String.fromCharCode(v); return { name, size: blob.size, width: im.width, height: im.height, exif: s.includes('Exif'), whole: b.length < 3e7 ? btoa(Array.from(b, (v) => String.fromCharCode(v)).join('')) : '' }; })()`);
  f.px = await q(small('window.last')); const original = readFileSync(one), hadExif = original.subarray(0, 4000).includes('Exif'), far = f.px.reduce((a, v, i) => a + Math.abs(v - screen[i]), 0) / f.px.length;
  // A TIFF-based RAW carries date and camera in TIFF tags, without a JPEG Exif header.
  const { pictureIn } = await import('../../app/web/js/raw.js');
  const raw = await pictureIn(new File([original], one));
  const metadata = raw?.exif ? Buffer.from(f.whole, 'base64').includes(raw.exif) : f.exif === hadExif;
  check('saved file', f.name.endsWith('My mood.jpg') && f.width > 300, `${f.name} ${f.width} x ${f.height}, ${(f.size / 1e6).toFixed(1)} MB`); check('date and camera kept', metadata); check('same colors as on the screen', far < 5, `mean difference ${far.toFixed(1)}/255`); if (out) writeFileSync(join(out, 'saved.jpg'), Buffer.from(f.whole, 'base64'));
  await s.files('#photo-file', two); await s.until('document.querySelectorAll("button.film-frame").length === 2', 40000); await s.ready(); check('second photo', true); await shoot('6-two');
  await s.until('!document.querySelector("#apply-all").disabled'); await q('document.querySelector("#apply-all").click()'); await wait(200); await q('[...document.querySelectorAll("#batch-dialog button")].find((b) => b.textContent === "Apply").click()'); check('all photos at once', true, await timed(() => s.until('document.querySelector("#batch-title").textContent === "2 photos ready"', 90000)));
  await q('[...document.querySelectorAll("#batch-dialog button")].find((b) => b.textContent === "Download all").click()'); await s.until('window.saved.length === 2'); check('zip', (await q('(async () => { const { blob } = await window.saved[1], v = new Uint8Array(await blob.arrayBuffer()); return [v[0], v[1], v[2], v[3], blob.size > 1e4].join(" "); })()')) === '80 75 3 4 true');
  if (out) writeFileSync(join(out, 'photos.zip'), Buffer.from(await q('(async () => { const b = new Uint8Array(await (await window.saved[1]).blob.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 30000) s += String.fromCharCode(...b.subarray(i, i + 30000)); return btoa(s); })()'), 'base64'));
  await q('navigator.serviceWorker.ready.then(() => 1)'); await wait(1500); const outside = requests.filter((r) => !r.startsWith('GET /color_grading/') && !r.includes('favicon')); check('only its own files were requested, nothing was sent', outside.length === 0, outside.join(', '));
  server.close(); server.closeAllConnections(); requests = []; await s.send('Page.reload'); await wait(500); // no server any more = no internet
  check('opens without internet, photos and look are still there', await s.until('document.querySelectorAll("button.film-frame").length === 2 && !document.querySelector("#save").disabled', 30000) && (await text('#look-strip')).includes('My mood')); await s.ready(); await q('document.querySelector(\'.look[data-id="winter"]\').click()'); await s.ready(); check('works without internet', await q('document.querySelectorAll(".suggestion").length') === 3); await shoot('7-offline');
  await q('document.querySelector("#remove-photo").click()'); await s.until('document.querySelectorAll("button.film-frame").length <= 1'); check('photo removed', true);
} catch (e) { failed++; console.log('FAILED', e.message, '| notice:', await text('#notice').catch(() => '')); await shoot('failed').catch(() => {}); }
check('no errors in the page', s.errors.length === 0, s.errors.join(' | ').slice(0, 600)); await t.close(); server.close(); console.log(failed ? `${failed} failed` : 'All good'); process.exit(failed ? 1 : 0);
