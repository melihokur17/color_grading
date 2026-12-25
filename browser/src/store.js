/** The photos and looks stay in the storage of this browser (IndexedDB). Nothing is sent anywhere. */
const TABLES = ['photos', 'looks', 'taste'];
let opened;
function open() {
  opened ??= new Promise((resolve, reject) => {
    const q = indexedDB.open('color-grading', 1);
    q.onupgradeneeded = () => { for (const t of TABLES) q.result.createObjectStore(t, { keyPath: 'id' }); };
    q.onsuccess = () => { q.result.onclose = () => { opened = null; }; resolve(q.result); };
    q.onerror = () => { opened = null; reject(new Error('This browser does not let the app store photos. Private windows can cause this.')); };
  });
  return opened;
}
async function run(table, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(table, mode), q = work(t.objectStore(table));
    t.oncomplete = () => resolve(q.result);
    t.onabort = () => reject(Object.assign(new Error(t.error?.name === 'QuotaExceededError' ? 'There is no space left. Remove some photos from the list and try again.' : 'The photo could not be stored. Try again.'), { full: t.error?.name === 'QuotaExceededError' }));
  });
}
/** Safari does not store files in a private window, only plain bytes. So there every file is stored as {bytes, type, name}. */
async function change(v, one) {
  const y = await one(v); if (y !== v) return y;
  if (Array.isArray(v)) return Promise.all(v.map((x) => change(x, one)));
  if (v?.constructor === Object) return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await change(x, one)])));
  return v;
}
const toPlain = async (v) => (v instanceof Blob ? { bytes: await v.arrayBuffer(), type: v.type, name: v.name } : v);
const toFile = (v) => (v?.bytes instanceof ArrayBuffer ? (v.name ? new File([v.bytes], v.name, { type: v.type }) : new Blob([v.bytes], { type: v.type })) : v);
let plain = false;
export async function put(table, value) {
  if (!plain) try { return await run(table, 'readwrite', (s) => s.put(value)); } catch (e) { if (e.full) throw e; }
  const y = await change(value, toPlain), k = await run(table, 'readwrite', (s) => s.put(y)); plain = true; return k;
}
export const get = async (table, id) => change(await run(table, 'readonly', (s) => s.get(id)), toFile);
export const all = async (table) => change(await run(table, 'readonly', (s) => s.getAll()), toFile);
export const remove = (table, id) => run(table, 'readwrite', (s) => s.delete(id));
