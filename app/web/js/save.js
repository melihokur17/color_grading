import { touch, download } from './util.js';
import { connection, ServerDown } from './api.js';
import { notify, notifyError } from './notice.js';

const SHARE_BYTES = 200e6; // a larger video is downloaded: sharing needs all of it in the memory of the phone
const sample = (video) => new File([new Uint8Array(1)], video ? 'a.mp4' : 'a.jpg', { type: video ? 'video/mp4' : 'image/jpeg' });
export const canShare = (video = false) => !!navigator.canShare?.({ files: [sample(video)] });
const isMp4 = (name) => name.endsWith('.mp4');

async function fetchFile({ url, name }) {
  let y;
  try { y = await fetch(url); } catch { connection.down(); throw new ServerDown(); }
  if (!y.ok) throw new Error('The file could not be fetched. Try again.');
  if (isMp4(name)) return new File([await y.blob()], name, { type: 'video/mp4' });
  return new File([await y.blob()], name.replace(/\.(jpe?g|png|webp|hei[cf]|avif|tiff?|bmp|gif)$/i, '') + '.jpg', { type: 'image/jpeg' });
}

/** "Save to Photos" on a phone opens from the share sheet. */
export async function share(saved) {
  try {
    const files = await Promise.all(saved.map(fetchFile));
    await openShare(files);
  } catch (e) { notifyError(e); }
}

async function openShare(files) {
  try {
    await navigator.share({ files });
  } catch (e) {
    if (e.name === 'AbortError') return;
    // If preparing took long, the phone wants a new tap.
    if (e.name === 'NotAllowedError') return notify('The file is ready.', { duration: 0, action: { name: 'Save to phone', run: () => openShare(files) } });
    for (const f of files) {
      const url = URL.createObjectURL(f);
      download(url, f.name);
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }
}

export async function deliver(saved) {
  if (touch.matches && canShare(isMp4(saved.name)) && !(saved.size > SHARE_BYTES)) return share([saved]);
  download(saved.url, saved.name);
  notify(`Saved: ${saved.name}`);
}
