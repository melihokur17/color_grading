// First use, from start to finish, on the real server: MOCK_PORT=8133 node journey.mjs folder photo... -- example...
import { wait, openBrowser } from './browser.mjs';
const [K, ...d] = process.argv.slice(2); const i = d.indexOf('--'); const photo = d.slice(0, i), example = d.slice(i + 1);
const t = await openBrowser(); const s = await t.page({ width: 390, height: 844, dpr: 2, touch: true }); await s.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: K }); await wait(900); await s.shoot(`${K}/y1.png`);
let z = Date.now(); await s.files('#photo-file', ...photo); await s.ready(); console.log('photo ready', Date.now() - z, 'ms'); await wait(600); await s.shoot(`${K}/y2.png`);
await s.js(`document.querySelector('.look.create').click()`); await wait(400); await s.shoot(`${K}/y3.png`);
await s.files('#example-file', ...example); await wait(900); await s.shoot(`${K}/y4.png`);
console.log(await s.js(`[...document.querySelectorAll('#look-dialog button, #look-dialog input')].map((b) => b.type + ':' + (b.textContent || b.placeholder || '').trim()).join(' | ')`));
z = Date.now(); await s.js(`[...document.querySelectorAll('#look-dialog button')].filter((b) => /create/i.test(b.textContent)).at(-1).click()`); await s.until(`!document.querySelector('#look-dialog').open`); await s.ready(); console.log('look ready', Date.now() - z, 'ms'); await wait(700); await s.shoot(`${K}/y5.png`);
await s.js(`(() => { const m = document.querySelector('#text'); m.value = 'a bit warmer, faces brighter'; m.dispatchEvent(new Event('input', { bubbles: true })); m.form.requestSubmit(); })()`); await wait(900); await s.shoot(`${K}/y6.png`);
await s.js(`document.querySelector('#save').click()`); await wait(2500); await s.shoot(`${K}/y7.png`); console.log('errors', s.errors); await t.close(); process.exit(0);
