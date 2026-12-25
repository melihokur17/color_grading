// Interface tests. All: node check.mjs   One: node check.mjs dragging   Other port: MOCK_PORT=8141 node check.mjs
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settings, wait, log, startServer, openBrowser } from './browser.mjs';

const BEFORE = 'try { localStorage.setItem("hint-shown", "1") } catch {}';
const PHONE = { width: 390, height: 844, touch: true, before: BEFORE };
const LAPTOP = { width: 1280, height: 800, before: BEFORE };
const temp = mkdtempSync(join(tmpdir(), 'mock-files-'));
process.on('exit', () => rmSync(temp, { recursive: true, force: true }));

let failed = 0;
const check = (name, cond, extra = '') => { if (!cond) failed++; console.log(`  ${cond ? 'ok ' : 'FAILED'} ${name} ${cond ? '' : extra}`); };
const textOf = (s, picker) => s.js(`document.querySelector(${JSON.stringify(picker)})?.textContent`);
const valueOf = (s, field) => s.js(`+document.querySelector('#slider-${field}').value`);
/** A piece from the middle of the photo: to see whether two moments are equal. */
const piece = async (s) => {
  const k = await s.spot('#frame');
  return (await s.send('Page.captureScreenshot', { format: 'png', clip: { x: k.left + k.width * 0.2, y: k.top + k.height * 0.2, width: 60, height: 60, scale: 1 } })).data;
};
/** Mean color of the middle of the photo: is the photo still there even if the layout moves a bit? */
const meanColor = async (s) => {
  const k = await s.spot('#frame');
  const { data } = await s.send('Page.captureScreenshot', { format: 'png', clip: { x: k.left + k.width * 0.2, y: k.top + k.height * 0.2, width: k.width * 0.6, height: k.height * 0.6, scale: 1 } });
  return s.js(`(async () => { const i = new Image(); i.src = 'data:image/png;base64,${data}'; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(i, 0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; })()`);
};
const lutRequests = async () => (await log()).filter((g) => g.path === '/api/lut');

const TESTS = {
  drawing: {
    server: ['--photos', '1', '--own', '1', '--png'],
    async run(t) {
      const s = await t.page(LAPTOP);
      await s.ready();
      const y = await s.js(`(async () => {
        const { Renderer } = await import('/js/renderer.js');
        const { loadImage } = await import('/js/stage.js');
        const { api } = await import('/js/api.js');
        const { DEFAULT } = await import('/js/recipe.js');
        const [f] = await api.photos(); const [t] = await api.looks();
        const raw = await loadImage(f.raw), flat = await loadImage(f.corrected);
        const width = raw.naturalWidth, height = raw.naturalHeight;
        const canvas = document.createElement('canvas'); const c = new Renderer(canvas);
        const read = (r, lut) => { c.putPhoto(raw, flat, { lut, ...r }); c.resize(1, 1); c.resize(width, height); const p = new Uint8Array(width * height * 4); c.gl.readPixels(0, 0, width, height, c.gl.RGBA, c.gl.UNSIGNED_BYTE, p); return p; };
        const recipe = { ...DEFAULT, option: 2, strength: 1.3, warmth: .4, fade: .5, vignette: .8, correction: .6 };
        const lut = await api.lut(f.id, t.id, recipe);
        const p = read(recipe, lut);
        const k = await api.save(f.id, t.id, recipe);
        const im = new Image(); im.src = k.url; await im.decode();
        const d2 = document.createElement('canvas'); d2.width = width; d2.height = height; const x = d2.getContext('2d'); x.drawImage(im, 0, 0);
        const q = x.getImageData(0, 0, width, height).data;
        let most = 0, total = 0;
        for (let y = 0; y < height; y++) for (let i = 0; i < width * 4; i++) { const f = Math.abs(p[(height - 1 - y) * width * 4 + i] - q[y * width * 4 + i]); if (f > most) most = f; total += f; }
        // grain: noise with mean 0 and spread 1
        const g0 = read({ ...recipe, vignette: 0 }, lut), g1 = read({ ...recipe, vignette: 0, grain: 1 }, lut);
        let n = 0, o = 0, o2 = 0;
        for (let i = 0; i < g0.length; i += 4) { const [r, g, b] = [g0[i], g0[i + 1], g0[i + 2]]; if (Math.min(r, g, b) < 75 || Math.max(r, g, b) > 180) continue; const L = (.2126 * r + .7152 * g + .0722 * b) / 255; const z = (g1[i + 1] - g) / 255 / (.09 * (1 - Math.abs(2 * L - 1) * .6)); n++; o += z; o2 += z * z; }
        return { most, mean: total / q.length, n, grainMean: o / n, grainSpread: Math.sqrt(o2 / n - (o / n) ** 2) };
      })()`);
      console.log('   ', JSON.stringify(y));
      check('the preview equals the saved file (at most 2/255 difference)', y.most <= 2, y.most);
      check('grain has mean 0 and spread 1', Math.abs(y.grainMean) < 0.03 && Math.abs(y.grainSpread - 1) < 0.05);

      // An image with color information (gAMA=1): if the browser converts it, 128 comes out much brighter.
      const raw = await s.js(`(async () => {
        const { Renderer } = await import('/js/renderer.js');
        const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; } return ~c >>> 0; };
        const piece = (name, data) => { const g = [...new TextEncoder().encode(name), ...data]; const u = (n) => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255]; return [...u(data.length), ...g, ...u(crc(g))]; };
        const row = new Uint8Array(4 * (1 + 12)).map((_, i) => i % 13 ? 128 : 0);
        const z = new Uint8Array(await new Response(new Blob([row]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
        const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...piece('IHDR', [0, 0, 0, 4, 0, 0, 0, 4, 8, 2, 0, 0, 0]), ...piece('gAMA', [0, 1, 134, 160]), ...piece('IDAT', z), ...piece('IEND', [])]);
        const im = new Image(); im.src = URL.createObjectURL(new Blob([png], { type: 'image/png' })); await im.decode();
        const d = document.createElement('canvas'); d.width = d.height = 4; const x = d.getContext('2d'); x.drawImage(im, 0, 0);
        const c = new Renderer(document.createElement('canvas')); c.putPhoto(im, im); c.resize(4, 4); const p = new Uint8Array(4); c.gl.readPixels(1, 1, 1, 1, c.gl.RGBA, c.gl.UNSIGNED_BYTE, p);
        return [x.getImageData(1, 1, 1, 1).data[0], p[0]];
      })()`);
      check(`color conversion is off (2D canvas ${raw[0]}, our drawing ${raw[1]})`, raw[0] !== 128 && raw[1] === 128);
      check('no page errors', !s.errors.length, s.errors.join('\n'));
    },
  },

  dragging: {
    server: ['--photos', '2', '--own', '1'],
    async run(t) {
      const s = await t.page(PHONE);
      await s.ready();
      const k = await s.spot('.slider');
      await settings({ latency: { lut: 200 } });
      const press = Date.now();
      const before = (await lutRequests()).length;
      await s.finger('touchStart', [k.x, k.y]);
      for (let i = 1; i <= 40; i++) { await s.finger('touchMove', [k.x - i * 4, k.y]); await wait(8); }
      await s.finger('touchEnd');
      const fitting = Math.ceil((Date.now() - press) / 200) * 2 + 2; // at most two requests at the same time
      await wait(700);
      const sent = (await lutRequests()).slice(before);
      const last = await valueOf(s, 'strength');
      check(`dragging changed the value (${last})`, last < 0.6);
      check(`40 moves sent ${sent.length} requests (limit ${fitting})`, sent.length > 1 && sent.length <= fitting);
      check('the last request carries the last value', Math.abs(sent.at(-1).body.recipe.strength - last) < 0.001);
      check('a single undo step', await s.js('!document.querySelector("#undo").disabled'));
      await s.click('#undo');
      check('undo restores the old value', (await valueOf(s, 'strength')) === 1);
      check('nothing left to undo', await s.js('document.querySelector("#undo").disabled'));

      // Scrolling vertically must not move the slider
      await s.finger('touchStart', [k.x, k.y]);
      for (let i = 1; i <= 10; i++) await s.finger('touchMove', [k.x, k.y - i * 10]);
      await s.finger('touchEnd');
      check('scrolling the list does not change the value', (await valueOf(s, 'strength')) === 1);
      await s.js('document.querySelector("#settings").scrollTo(0, 0)');

      // A late old answer: first request 1500 ms, the others fast
      await settings({ latency: { lut: [1500, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30] } });
      await s.finger('touchStart', [k.x, k.y]);
      for (let i = 1; i <= 20; i++) { await s.finger('touchMove', [k.x + i * 5, k.y]); await wait(12); }
      await s.finger('touchEnd');
      await wait(500);
      const now = await piece(s);
      await wait(1300);
      check('a late old answer does not spoil the screen', now === await piece(s));
      await s.click('#undo'); await wait(250);
      check('undo changes the picture', now !== await piece(s));
      await s.click('#redo'); await wait(250);
      check('redo gives the same picture', now === await piece(s));

      // Double tap
      const y = await s.spot('.slider-track');
      for (let i = 0; i < 2; i++) { await s.finger('touchStart', [y.left + 60, y.y]); await s.finger('touchEnd'); await wait(60); }
      check('double tap resets', (await valueOf(s, 'strength')) === 1, await valueOf(s, 'strength'));
      check('no page errors', !s.errors.length, s.errors.join('\n'));
    },
  },

  touch: {
    server: ['--photos', '3', '--own', '1'],
    async run(t) {
      const s = await t.page({ ...PHONE, before: `${BEFORE}; window.shared = []; navigator.canShare = () => true; navigator.share = async (v) => { if (window.permissionExpired) { window.permissionExpired = false; throw new DOMException('', 'NotAllowedError'); } window.shared.push(v.files.map((f) => [f.name, f.type, f.size])); };` });
      await s.ready();
      const result = await piece(s);
      const k = await s.spot('#frame');
      await s.finger('touchStart', [k.x, k.y]); await wait(150);
      const original = await piece(s);
      check('press and hold shows the original', original !== result && await s.js('document.querySelector("#frame").classList.contains("showing-original")'));
      await s.finger('touchEnd'); await wait(150);
      check('releasing brings the result back', result === await piece(s));

      await s.click('#compare');
      await s.finger('touchStart', [k.x, k.y]); await s.finger('touchMove', [k.left + k.width * 0.9, k.y]); await s.finger('touchEnd'); await wait(150);
      check('the line follows the finger', Math.abs(await s.js('+document.querySelector("#line").getAttribute("aria-valuenow")') - 90) <= 1);
      check('the original is left of the line', original === await piece(s));
      await s.click('#compare'); await wait(100);

      await s.click('.suggestion[data-option="2"]'); await wait(400);
      check('picking a suggestion changes the large picture', result !== await piece(s) && await s.js('document.querySelector(".suggestion[data-option=\\"2\\"]").getAttribute("aria-checked")') === 'true');

      const chip = '.quick-requests button';
      await settings({ latency: { say: 150 } });
      for (let i = 0; i < 3; i++) await s.click(chip);
      await wait(900);
      check('three times "Warmer" adds up', Math.abs(await valueOf(s, 'warmth') - 0.78) < 0.01, await valueOf(s, 'warmth'));
      check('a short reply is shown', (await textOf(s, '#notice')) === 'Made it a bit warmer.');
      const levels = () => s.js('[...document.querySelectorAll(".quick-requests button")].map((d) => [...d.querySelectorAll(".level i")].map((i) => +i.classList.contains("on")).join("")).join(" ")');
      check('the button shows level 3 of 4', (await levels()) === '1110 0000 0000 0000 0000 0000 ', await levels());
      await s.click(chip); await wait(400); check('the fourth press is the last level', (await levels()).startsWith('1111 0000'), await levels());
      await s.click(chip); await wait(400); check('at the limit it stays there', (await levels()).startsWith('1111 0000') && (await valueOf(s, 'warmth')) === 1, await levels());
      for (let i = 0; i < 5; i++) { await s.click(`${chip}:nth-child(2)`); await wait(250); }
      check('the opposite button takes it back and then counts for itself', (await levels()).startsWith('0000 1000'), `${await levels()} ${await valueOf(s, 'warmth')}`);
      await s.js('document.querySelector("#text").focus()'); await s.type('asdf'); await s.key('Enter'); await wait(400);
      check('text that was not understood stays in the box', await s.js('document.querySelector("#text").value') === 'asdf' && (await textOf(s, '#notice')).startsWith('I did not understand that'));

      await s.click('#save'); await s.until('window.shared.length === 1');
      const [name, kind, size] = await s.js('window.shared[0][0]');
      check(`sharing opened on the phone (${name})`, name.endsWith('.jpg') && kind === 'image/jpeg' && size > 10000);
      await s.js('window.permissionExpired = true'); await s.click('#save'); await s.until('document.querySelector("#notice button")');
      await s.click('#notice button'); await wait(200);
      check('when permission expires a second tap shares', await s.js('window.shared.length') === 2);

      // 44 px and overflow
      await s.js('document.querySelector("#fine-button").click()'); await wait(500);
      const small = await s.js(`[...document.querySelectorAll('button, input[type=text], .slider')].filter((e) => e.offsetParent && !e.closest('.fine') || e.matches('.slider') && e.offsetParent).map((e) => { const k = e.getBoundingClientRect(); return [e.id || e.className || e.textContent, Math.round(k.width), Math.round(k.height)]; }).filter(([, w, h]) => w < 44 || h < 44)`);
      check('touch targets are at least 44 px', !small.length, JSON.stringify(small));
      check('the page does not overflow sideways', await s.js('document.documentElement.scrollWidth <= innerWidth && document.querySelector("#settings").scrollWidth <= innerWidth'));
      const unnamed = await s.js(`[...document.querySelectorAll('button, input:not([type=file]), [role=slider], [role=img]')].filter((e) => !(e.getAttribute('aria-label') || e.textContent.trim() || e.labels?.length)).length`);
      check('no unnamed buttons', unnamed === 0, unnamed);
      await s.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      check('transitions are off when reduced motion is requested', await s.js('getComputedStyle(document.querySelector("#notice")).transitionDuration') === '0s');
      check('no page errors', !s.errors.length, s.errors.join('\n'));
    },
  },

  keyboard: {
    server: ['--photos', '2', '--own', '1'],
    async run(t) {
      const s = await t.page(LAPTOP);
      await s.ready();
      const selected = () => s.js('+document.querySelector(".suggestion[aria-checked=true]").dataset.option');
      check('starting suggestion', (await selected()) === 1);
      await s.key('ArrowRight'); check('right arrow: next suggestion', (await selected()) === 2);
      await s.key('ArrowLeft'); await s.key('ArrowLeft'); check('left arrow: previous suggestion', (await selected()) === 0);
      await s.key('z', { modifiers: 2 }); check('ctrl+z', (await selected()) === 1);
      await s.key('z', { modifiers: 10 }); check('ctrl+shift+z', (await selected()) === 0);
      await s.click('.quick-requests button'); await wait(300);
      const warm = await valueOf(s, 'warmth');
      await s.key(' ', {}, 'press'); await wait(80);
      check('space shows the original after a button was clicked with the mouse', await s.js('document.querySelector("#frame").classList.contains("showing-original")'));
      await s.key(' ', {}, 'drop'); await wait(300);
      check('space does not press the button again', (await valueOf(s, 'warmth')) === warm && !(await s.js('document.querySelector("#frame").classList.contains("showing-original")')));
      await s.click('#reset'); await wait(150);
      check('Reset returns to the first state', (await valueOf(s, 'warmth')) === 0 && (await selected()) === 1 && await s.js('document.querySelector("#reset").disabled'));
      await s.key('z', { modifiers: 2 }); await wait(100); check('Reset can be undone', (await valueOf(s, 'warmth')) === warm);

      // Slider: mouse and keyboard
      const y = await s.spot('.slider-track');
      await s.mouse('mousePressed', y.left + y.width / 3, y.y); await s.mouse('mouseReleased', y.left + y.width / 3, y.y); await wait(100);
      check('clicking the line with the mouse goes there', Math.abs(await valueOf(s, 'strength') - 0.5) < 0.03, await valueOf(s, 'strength'));
      await wait(1000);
      await s.key('ArrowRight'); await s.key('ArrowRight'); check('the arrow key moves the slider, not the suggestion', Math.abs(await valueOf(s, 'strength') - 0.52) < 0.011 && (await selected()) === 0);
      await s.key('z', { modifiers: 2 }); check('consecutive arrow keys are one step', Math.abs(await valueOf(s, 'strength') - 0.5) < 0.03, await valueOf(s, 'strength'));

      // Before/after: the arrows throw the line to the edge
      const line = () => s.js('+document.querySelector("#line").getAttribute("aria-valuenow")');
      const shown = () => s.js('[...document.querySelectorAll(".label")].map((e) => getComputedStyle(e).opacity).join("")');
      const result = await piece(s);
      const option = await selected(), power = await valueOf(s, 'strength');
      await s.click('#compare'); await wait(200); check('before/after starts in the middle with two labels', (await line()) === 50 && (await shown()) === '11');
      await s.key('ArrowLeft'); await wait(200); check('left arrow: only the result', (await line()) === 0 && (await piece(s)) === result && (await shown()) === '01', await shown());
      await s.key('ArrowRight'); await wait(200); check('right arrow: only the original', (await line()) === 100 && (await piece(s)) !== result && (await shown()) === '10', await shown());
      await s.click('#compare'); await s.click('#compare'); check('opening it again puts the line in the middle', (await line()) === 50);
      await s.mouse('mousePressed', y.left + y.width / 3, y.y); await s.mouse('mouseReleased', y.left + y.width / 3, y.y); await wait(100);
      const before = await valueOf(s, 'strength');
      await s.key('ArrowRight'); check('also right after using a slider with the mouse', (await line()) === 100 && (await valueOf(s, 'strength')) === before && (await selected()) === option);
      await s.click('#line'); await s.key('ArrowLeft'); check('also after dragging the line', (await line()) === 0);
      await s.click('#text'); await s.key('ArrowRight'); check('also from the empty text box', (await line()) === 100);
      await s.type('ab'); await s.key('ArrowLeft'); check('while typing the arrows stay in the text', (await line()) === 100); await s.js('document.querySelector("#text").value = ""');
      await s.js('document.querySelector("#slider-strength").focus()'); await s.key('Tab'); await s.js('document.querySelector("#slider-strength").focus()'); await s.key('ArrowRight');
      check('with the tab key the slider keeps its arrows', (await line()) === 100 && Math.abs(await valueOf(s, 'strength') - before - 0.01) < 0.002);
      await s.click('#compare'); await s.key('ArrowRight'); check('when it is closed the arrows change the suggestion again', (await selected()) !== option);
      await s.key('z', { modifiers: 2 }); await s.key('z', { modifiers: 2 }); await wait(100);
      check('undo returns to the setting before', (await selected()) === option && Math.abs(await valueOf(s, 'strength') - power) < 0.011, await valueOf(s, 'strength'));

      // Changing the look and remembering
      const strip = await s.spot('#look-strip');
      const scrolled = () => s.js('document.querySelector("#look-strip").scrollLeft');
      const stripBefore = await scrolled();
      await s.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: strip.x, y: strip.y, deltaX: 0, deltaY: 120 }); await wait(300);
      check('the mouse wheel scrolls the look strip', (await scrolled()) > stripBefore);
      await s.js('document.querySelectorAll(".look[data-id]")[2].click()'); await s.ready();
      check('a new look opens with its own setting', (await valueOf(s, 'strength')) === 1);
      await s.js('document.querySelectorAll(".look[data-id]")[0].click()'); await wait(300);
      check('returning to the old look restores its setting', Math.abs(await valueOf(s, 'strength') - 0.5) < 0.03);
      await s.go(); await s.ready();
      check('the setting survives a reload', Math.abs(await valueOf(s, 'strength') - 0.5) < 0.03);
      await s.js('document.querySelector(".look[data-id=\\"\\"]").click()'); await s.ready();
      check('Strength is off when "Light only" is selected', await s.js('document.querySelector("#slider-strength").disabled') && (await lutRequests()).at(-1).body.look === null);

      // Tab order and visible focus
      await s.js('document.activeElement.blur()');
      const seen = [];
      for (let i = 0; i < 9; i++) { await s.key('Tab'); seen.push(await s.js('(() => { const e = document.activeElement; return [e.id || e.className, e.matches(":focus-visible")]; })()')); }
      check('the tab key stops once per strip', seen.filter(([a]) => a === 'film-frame').length === 1, JSON.stringify(seen));
      check('focus is always visible', seen.every(([, g]) => g), JSON.stringify(seen));

      await s.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: temp });
      await s.key('s', { modifiers: 2 });
      for (let i = 0; i < 50 && !readdirSync(temp).some((a) => a.endsWith('.jpg')); i++) await wait(100);
      check('a file is downloaded on the laptop', readdirSync(temp).some((a) => a.startsWith('DSCF') && a.endsWith('.jpg')), readdirSync(temp).join());
      check('no page errors', !s.errors.length, s.errors.join('\n'));
    },
  },

  connection: {
    server: ['--photos', '2', '--own', '1'],
    async run(t, server, restart) {
      const s = await t.page(PHONE);
      await s.ready();
      await s.until('navigator.serviceWorker.controller');
      const before = await piece(s);
      const colorBefore = await meanColor(s);
      await server.close();
      const y = await s.spot('.slider-track');
      await s.finger('touchStart', [y.x, y.y]); await s.finger('touchMove', [y.x - 40, y.y]); await s.finger('touchMove', [y.x - 100, y.y]); await s.finger('touchEnd');
      await s.until('!document.querySelector("#warning").hidden');
      check('says clearly when the server closes', (await textOf(s, '#warning')).includes('seems to be closed'));
      const colorNow = await meanColor(s);
      check('the picture stays on the screen', colorBefore.every((v, i) => Math.abs(v - colorNow[i]) < 12), `${colorBefore} / ${colorNow}`);
      if (process.env.SHOTS) await s.shoot(process.env.SHOTS + 'm-closed.png');
      const strength = await valueOf(s, 'strength');
      const fresh = await restart();
      await s.until('document.querySelector("#warning").hidden');
      await wait(700);
      check('when it returns the waiting change is applied by itself', before !== await piece(s) && (await valueOf(s, 'strength')) === strength && strength < 1);

      const code = await s.js('fetch("/style.css").then((y) => y.text()).then((m) => m.length)');
      check('the page code comes from the server', code > 1000);
      await fresh.close();
      await s.go(); await wait(1200);
      check('opening while the server is closed shows our own screen', await s.js('!document.querySelector("#warning").hidden'));
      if (process.env.SHOTS) await s.shoot(process.env.SHOTS + 'm-closed-start.png');
      const last = await restart();
      await s.ready();
      check('then it continues by itself', await s.js('document.querySelector("#warning").hidden'));

      // Graphics context
      const full = await piece(s);
      await s.js('window.k = document.querySelector("#canvas").getContext("webgl2").getExtension("WEBGL_lose_context"); k.loseContext()'); await wait(300);
      check('the photo stays visible when the graphics card lets go', await s.js('document.querySelector("#frame").classList.contains("temp") && document.querySelector("#pending").naturalWidth > 0'));
      await s.js('k.restoreContext()'); await wait(500);
      check('the same picture when it returns', full === await piece(s));
      return last;
    },
  },

  examples: {
    server: ['--photos', '1', '--own', '1'],
    async run(t) {
      const s = await t.page(LAPTOP); await s.ready();
      const open = () => s.js('document.querySelector("#example-panel").classList.contains("open")');
      const count = () => s.js('document.querySelectorAll(".example-image").length');
      const look = await s.js('import("/js/api.js").then(({ api }) => api.looks()).then((L) => L.find((x) => !x.preset))');
      await s.js(`document.querySelector('.look[data-id="${look.id}"]').click()`); await wait(300); await s.ready();
      check('the panel is open on a laptop', await open());
      check('all examples of the look are shown', await count() === look.examples.length && (await textOf(s, '.example-content h2')) === look.name, `${await count()} / ${look.examples.length}`);
      check('the panel is at the far left', await s.js('document.querySelector("#example-panel").getBoundingClientRect().left') === 0);
      await s.js('document.querySelector(".example-image").click()'); await wait(100);
      check('an example can be enlarged', await s.js('document.querySelector("#example-large").open')); await s.js('document.querySelector("#example-large img").click()');
      check('a click closes it', await s.js('!document.querySelector("#example-large").open'));
      const width = await s.js('document.querySelector("#stage").clientWidth');
      await s.js('document.querySelector(".example-content header button").click()'); await wait(200);
      check('closing the panel gives the photo more room', !(await open()) && await s.js('document.querySelector("#stage").clientWidth') > width + 100);
      await s.js('document.querySelector(".examples-open").click()'); await wait(200); check('it opens again', await open());
      await s.js('[...document.querySelectorAll(".example-list .secondary")].at(-1).click()'); await wait(200);
      check('add example opens the look dialog', await s.js('document.querySelector("#look-dialog").open'));
      await s.js('document.querySelector(".example-delete")?.click()'); await s.until(`document.querySelectorAll(".example-image").length === ${look.examples.length - 1}`);
      check('the panel refreshes when an example is deleted', true); await s.js('document.querySelector("#look-dialog").close()');
      await s.js('document.querySelectorAll(".look[data-id]")[1].click()'); await wait(300); await s.ready();
      check('a built-in look has one cover', await count() === 1);
      await s.js('document.querySelector(\'.look[data-id=""]\').click()'); await wait(300);
      check('explanation when there is no look', await count() === 0 && (await textOf(s, '.example-list')).includes('No look selected'));
      const p = await t.page({ ...PHONE, before: BEFORE + '; try { if (!sessionStorage.getItem("b")) { sessionStorage.setItem("b", "1"); localStorage.removeItem("examples-open") } } catch {}' }); await p.ready();
      await p.js(`document.querySelector('.look[data-id="${look.id}"]').click()`); await wait(300); await p.ready();
      const phoneOpen = () => p.js('document.querySelector("#example-panel").classList.contains("open")');
      check('closed on a phone', !(await phoneOpen())); await p.js('document.querySelector(".look-examples").click()'); await wait(300);
      check('on a phone it opens from the strip and the page does not overflow', await phoneOpen() && await p.js('document.documentElement.scrollWidth <= innerWidth && document.querySelector("#frame").clientHeight > 150'));
      check('no errors', !s.errors.length && !p.errors.length, JSON.stringify([s.errors, p.errors]));
    },
  },
  files: {
    server: ['--photos', '0', '--own', '1'],
    async run(t) {
      const s = await t.page(LAPTOP);
      await s.until('document.querySelector("#app").dataset.screen === "empty"');
      const image = (color, name) => `await new Promise((r) => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '${color}'; x.fillRect(0, 0, 300, 200); c.toBlob((b) => r(new File([b], '${name}', { type: 'image/png' }))); })`;
      const drop = (kind, ...d) => s.js(`(async () => { const v = new DataTransfer(); for (const f of [${d.join(',')}]) v.items.add(f); ${kind === 'paste'
        ? 'window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: v, bubbles: true, cancelable: true }))'
        : 'for (const a of ["dragenter", "dragover", "drop"]) window.dispatchEvent(new DragEvent(a, { dataTransfer: v, bubbles: true, cancelable: true }))'}; })()`);
      await drop('drop', image('#a65', 'a.png')); await s.ready();
      check('drag and drop', await s.js('document.querySelector("#canvas").getAttribute("aria-label")') === 'Your photo: a.png');
      await drop('paste', image('#56a', 'b.png')); await s.until('document.querySelectorAll("button.film-frame").length === 2'); await s.ready();
      check('paste', await s.js('document.querySelector("#canvas").getAttribute("aria-label")') === 'Your photo: b.png');
      await drop('drop', 'new File(["x"], "not.txt", { type: "text/plain" })'); await wait(100);
      check('says when a file is not a photo', (await textOf(s, '#notice')).includes('“not.txt” is not a photo'));
      await drop('drop', 'new File(["x"], "broken.jpg", { type: "image/jpeg" })'); await s.until('document.querySelector("#notice").textContent.includes("could not be opened")'); await wait(400);
      check('after a broken file the previous photo is open', await s.js('document.querySelector("#canvas").getAttribute("aria-label")') === 'Your photo: b.png' && await s.js('!document.querySelector("#save").disabled'));

      // Look: create, rename, add/remove examples, delete
      await s.click('.look.create'); await wait(200);
      await drop('drop', image('#a86', '1.png'), image('#a76', '2.png')); await s.until('document.querySelectorAll(".example canvas").length === 2');
      check('can be created without a name', await s.js('!document.querySelector("#look-dialog [type=submit]").disabled'));
      await s.click('#look-name'); await s.type('Test'); await s.key('Enter'); await s.until('!document.querySelector("#look-dialog").open'); await s.ready();
      check('the new look was created and selected', (await textOf(s, '.look[aria-pressed=true]')) === 'Test');
      await s.click('.edit-look'); await wait(200);
      await s.js('document.querySelector("#look-name").value = ""'); await s.click('#look-name'); await s.type('New name'); await s.key('Enter'); await wait(300);
      check('the name changed', (await textOf(s, '.look[aria-pressed=true]')) === 'New name');
      await drop('paste', image('#a66', '3.png')); await s.until('document.querySelectorAll(".example img").length === 3');
      await s.click('.example-delete'); await s.until('document.querySelectorAll(".example img").length === 2');
      check('example added and removed', true);
      // Files dropped on the example panel become examples of the look, on "New look" they start a new one
      await s.click('#look-dialog header .round'); await s.until('!document.querySelector("#look-dialog").open');
      const dropOn = (picker, ...d) => s.js(`(async () => { const v = new DataTransfer(); for (const f of [${d.join(',')}]) v.items.add(f); const e = document.querySelector('${picker}'); for (const a of ["dragenter", "dragover", "drop"]) { e.dispatchEvent(new DragEvent(a, { dataTransfer: v, bubbles: true, cancelable: true })); if (a === "dragover") window.lit = e.closest('.drop-over') !== null; } })()`);
      await dropOn('.example-list', image('#a56', '4.png')); await s.until('document.querySelectorAll(".example img").length === 3');
      check('dropped on the panel: added to the open look', await s.js('window.lit && document.querySelector("#look-title").textContent === "Edit look" && !document.querySelector(".drop-over, .dropping")'));
      await s.click('#look-dialog header .round'); await s.until('!document.querySelector("#look-dialog").open');
      await dropOn('.look.create .look-icon', image('#a56', '5.png'), image('#a55', '6.png')); await s.until('document.querySelectorAll(".example canvas").length === 2');
      check('dropped on "New look": the dialog opens with the photos', await s.js('window.lit && document.querySelector("#look-title").textContent === "New look" && document.querySelectorAll("button.film-frame").length === 2'));
      await s.click('#look-dialog header .round'); await s.until('!document.querySelector("#look-dialog").open');
      await s.click('.edit-look'); await wait(200);
      await s.click('.delete button'); await s.click('.delete .danger'); await s.until('!document.querySelector("#look-dialog").open'); await s.ready();
      check('look deleted, the photo opened with another look', (await textOf(s, '.look[aria-pressed=true]')) === 'Summer evening' && !(await textOf(s, '#look-strip')).includes('New name'));

      // Removing a photo and undoing it
      await wait(200); await s.js('document.querySelector("#remove-photo").click()'); await wait(300);
      check('the photo left the list', await s.js('document.querySelector("#film").hidden'));
      await s.js('document.querySelector("#notice button").click()'); await wait(300);
      check('undone, not deleted from the server', await s.js('document.querySelectorAll("button.film-frame").length') === 2 && !(await log()).some((g) => g.method === 'DELETE' && g.path.includes('photos')));

      // Apply to all
      await s.ready(); await s.click('.quick-requests button:nth-child(2)'); await wait(400);
      await s.click('#apply-all'); await s.click('#batch-dialog .primary'); await s.until('document.querySelector("#batch-title").textContent === "2 photos ready"');
      await s.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: temp });
      await s.click('#batch-dialog .primary');
      for (let i = 0; i < 50 && !readdirSync(temp).includes('photos.zip'); i++) await wait(100);
      check('the zip was downloaded', readdirSync(temp).includes('photos.zip'), readdirSync(temp).join());
      await s.js('document.querySelector("button.film-frame:not([aria-current=true])").click()'); await s.ready();
      check('the other photo opens with the same setting', (await valueOf(s, 'warmth')) < 0);
      check('no page errors', !s.errors.length, s.errors.join('\n'));
    },
  },

  video: {
    server: ['--photos', '1', '--own', '1'],
    async run(t) {
      const clip = join(temp, 'My trip.mp4'), photo = join(temp, 'beach.jpg'), junk = join(temp, 'broken.mov');
      writeFileSync(clip, 'any content'); writeFileSync(photo, 'x'); writeFileSync(junk, 'junk');
      const s = await t.page({ ...LAPTOP, path: '/video' });
      await s.until('document.querySelector("#app").dataset.screen === "empty"');
      check('the video screen is marked as beta', (await textOf(s, '.screens a[href="/video"]')).trim() === 'Videos beta');
      check('the video screen has its own words', (await textOf(s, '#empty h1')).startsWith('Add your video') && (await textOf(s, '#pick-photo')) === 'Choose video');
      await s.files('#photo-file', photo); await wait(200);
      check('a photo is sent to the other screen', (await textOf(s, '#notice')).includes('Add it on the Photos screen') && (await textOf(s, '#notice button')) === 'Open Photos', await textOf(s, '#notice'));

      await settings({ latency: { clip: 1500 }, error: {} });
      await s.files('#photo-file', clip);
      await s.until('/Getting ready to play: \\d+%/.test(document.querySelector("#player").textContent)'); await s.ready();
      check('colors can be chosen while the preview is still being made', await s.js('!document.querySelector("#save").disabled && !document.querySelector("#player .seek")'));
      const still = await meanColor(s);
      await s.until('document.querySelector("#player .seek")'); await wait(400);
      const moving = await meanColor(s);
      check('the moving picture has the same colors as the still one', still.every((v, i) => Math.abs(v - moving[i]) <= 3), `${still} ${moving}`);
      const time = () => s.js('document.querySelector("#clip").currentTime'), paused = () => s.js('document.querySelector("#clip").paused');
      check('starts at the moment of the still picture', Math.abs(await time() - 1) < 0.05, await time());

      const before = await piece(s); await s.click('#player .round'); await wait(500);
      check('plays', !(await paused()) && (await piece(s)) !== before);
      await s.click('#canvas'); await wait(100); check('a tap on the video pauses', await paused());
      await s.key(' '); await wait(100); const on = await paused(); await s.key(' '); await wait(100); check('space plays and pauses', !on && await paused());
      const graded = await piece(s), k = await s.spot('#canvas');
      await s.mouse('mousePressed', k.x, k.y); await wait(350); const original = await piece(s); await s.mouse('mouseReleased', k.x, k.y); await wait(100);
      check('press and hold shows the original and does not play', original !== graded && (await piece(s)) === graded && await paused());
      const line = await s.spot('#player .seek'); await s.mouse('mousePressed', line.left + line.width * 0.25, line.y); await s.mouse('mouseReleased', line.left + line.width * 0.25, line.y); await wait(300);
      check('the bar jumps to another moment', Math.abs(await time() - 0.5) < 0.12 && (await piece(s)) !== graded, await time());

      await s.click('#fine-button'); await wait(400); const lutsBefore = (await lutRequests()).length;
      await s.js('document.querySelector("#slider-correction").value = 0.3; document.querySelector("#slider-correction").dispatchEvent(new Event("input"))'); await wait(400);
      const asked = await lutRequests(); check('the light correction of a video goes through the color table', asked.length > lutsBefore && asked.at(-1).body.recipe.correction === 0.3);
      const calm = await piece(s); await s.js('document.querySelector("#slider-grain").value = 1; document.querySelector("#slider-grain").dispatchEvent(new Event("input"))'); await wait(300); check('film grain is visible', (await piece(s)) !== calm);

      // a video as an example
      await s.click('.look.create'); await wait(150); await s.files('#example-file', junk); await s.until('document.querySelector(".dialog-warning").textContent.includes("could not be opened")');
      await s.files('#example-file', clip); await s.until('document.querySelectorAll(".example").length === 3');
      check('an example video becomes pictures that can be removed one by one', (await textOf(s, '.dialog-warning')).startsWith('I took 3 pictures') && await s.js('document.querySelectorAll(".example-delete").length === 3 && !document.querySelector("#look-dialog button[type=submit]").disabled'));
      await s.click('.example-delete'); await s.js('document.querySelector("#look-name").value = "From a video"'); await s.click('#look-dialog button[type=submit]'); await s.until('!document.querySelector("#look-dialog").open'); await s.ready();
      check('the look has the two pictures that were kept', await s.js('document.querySelector(".look[aria-pressed=true]").textContent === "From a video" && document.querySelectorAll(".example-image").length === 2'));

      // saving
      await settings({ latency: { save_step: 150 }, error: {} });
      await s.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: temp });
      await s.click('#save'); await s.until('/^[1-9]0%, less than a minute left/.test(document.querySelector(".batch-count")?.textContent)'); check('the dialog shows progress and the time left', true);
      await s.click('#batch-dialog .round'); await s.until('/^Saving \\d+%/.test(document.querySelector("#save").textContent)'); check('the button shows progress when the dialog is closed', true);
      await s.go('/video'); await s.until('/^Saving \\d+%/.test(document.querySelector("#save").textContent)'); check('saving is still followed after a reload', true);
      await s.until('document.querySelector("#notice").textContent.startsWith("Saved")');
      for (let i = 0; i < 50 && !readdirSync(temp).some((n) => n.startsWith('My trip - ')); i++) await wait(100);
      check('the video was downloaded', readdirSync(temp).includes('My trip - From a video.mp4'), readdirSync(temp).join());
      await s.ready(); await settings({ latency: { save_step: 400 }, error: {} });
      await s.click('#save'); await s.until('document.querySelector("#save").textContent.startsWith("Saving 1")'); await s.click('#batch-dialog .secondary'); await s.until('document.querySelector("#notice").textContent === "Saving was stopped."');
      check('saving can be stopped', (await textOf(s, '#save')) === 'Save');

      // the app closes while the preview is being made; then a preview that fails
      await settings({ latency: { clip: 1200 }, error: {} });
      await s.files('#photo-file', clip); await s.until('document.querySelector("#player").textContent.startsWith("Getting ready")');
      await settings({ closed: true }); await s.until('!document.querySelector("#warning").hidden'); await settings({ closed: false }); await s.until('document.querySelector("#player .seek")', 12000); check('the preview continues when the connection returns', true);
      await settings({ latency: { clip: 60000 }, error: { clip: 'The preview could not be prepared.' } });
      await s.files('#photo-file', clip); await s.until('document.querySelector("#player").textContent.includes("could not be prepared")'); await settings({ latency: { clip: 100 } }); await s.click('#player .secondary'); await s.until('document.querySelector("#player .seek")'); check('a failed preview can be tried again', true);

      await s.click('#remove-photo'); await s.until('document.querySelector("#notice").textContent.startsWith("Video removed")'); await s.click('#notice button'); await s.until('document.querySelector("#player .seek")');
      check('removing can be undone', await s.js('document.querySelectorAll("button.film-frame").length') === 3 && await s.js('document.querySelector("#apply-all").hidden'));
      await s.click('.screens a[href="/"]'); await s.until('document.querySelector("#add-photo .wide")?.textContent === "Add photo"'); await s.ready();
      check('the photo screen shows only photos', await s.js('document.querySelector("#player").hidden && !document.querySelector("#clip").src && /^Your photo: DSCF/.test(document.querySelector("#canvas").getAttribute("aria-label"))'));
      await s.files('#photo-file', clip); await wait(200); check('a video is sent to the video screen', (await textOf(s, '#notice button')) === 'Open Videos');
      check('no page errors', !s.errors.length, s.errors.join('\n'));

      const p = await t.page({ ...PHONE, path: '/video' }); await p.ready(); await p.until('document.querySelector("#player .seek")');
      check('nothing overflows on a phone', await p.js('document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".top button, .top a, #player > *")].every((e) => { const k = e.getBoundingClientRect(); return k.left >= 0 && k.right <= innerWidth; })'));
      check('the settings are not pushed out by the player', (await p.spot('#settings')).height > 200, (await p.spot('#settings')).height);
    },
  },

  no_webgl: {
    server: ['--photos', '1'],
    async run(t) {
      const s = await t.page({ ...PHONE, before: `${BEFORE}; const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (a, ...b) { return a === 'webgl2' ? null : g.call(this, a, ...b); };` });
      await wait(500);
      check('says clearly when there is no WebGL2', (await textOf(s, '#empty h1')) === 'This browser cannot show the photo.');
      if (process.env.SHOTS) await s.shoot(process.env.SHOTS + 'm-no-webgl.png');
    },
  },
};

const wanted = process.argv.slice(2);
for (const [name, { server, run }] of Object.entries(TESTS)) {
  if (wanted.length && !wanted.includes(name)) continue;
  const press = Date.now();
  console.log(name);
  let srv = await startServer(...server);
  const t = await openBrowser();
  try { srv = (await run(t, srv, () => startServer(...server))) ?? srv; } catch (e) { check('unexpected error', false, e.stack); }
  await t.close();
  await srv.close();
  console.log(`  ${((Date.now() - press) / 1000).toFixed(1)} s`);
}
console.log(failed ? `${failed} tests failed` : 'All good');
process.exit(failed ? 1 : 0);
