// Walks through the real server and takes screenshots: MOCK_PORT=8133 node tour.mjs folder
import { wait, openBrowser } from './browser.mjs';
const K = process.argv[2]; const t = await openBrowser(); const BEFORE = 'try { localStorage.setItem("hint-shown", "1") } catch {}';
for (const [name, o] of [['phone', { width: 390, height: 844, dpr: 2, touch: true, before: BEFORE }], ['laptop', { width: 1440, height: 900, before: BEFORE }]]) {
  const s = await t.page(o); await s.ready(); await s.shoot(`${K}/${name}1.png`);
  const L = await s.js(`[...document.querySelectorAll('#look-strip button')].map((b, i) => i + ':' + b.textContent.trim() + '#' + b.id + '.' + b.className)`); if (name === 'phone') console.log(L.join(' | '));
  await s.js(`[...document.querySelectorAll('#look-strip button')].find((b) => /Cinema/.test(b.textContent)).click()`); await wait(300); await s.ready(); await s.shoot(`${K}/${name}2.png`);
  await s.js(`document.querySelector('#fine-button').click()`); await wait(500); await s.js(`document.querySelector('#fine').scrollIntoView({block:'end'})`); await wait(300); await s.shoot(`${K}/${name}3.png`); console.log(name, 'errors', s.errors); await s.close();
}
await t.close(); process.exit(0);
