import { pictureIn } from './raw.js';
import { touch } from './util.js';
import { inBrowser } from './where.js';

/** RAW files of cameras. Browsers do not know them, so they are recognized by their name. */
const RAW = ['raf', 'dng', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'orf', 'rw2', 'pef', 'srw', 'kdc', 'dcr'];
const RAW_NAME = new RegExp(`\\.(${RAW.join('|')})$`, 'i');

const EXTENSIONS = /\.(jpe?g|png|webp|heic|heif|avif|tiff?|bmp|gif)$/i;

const VIDEO_EXTENSIONS = /\.(mp4|mov|m4v|mkv|webm|avi|3gp|3g2|mts|m2ts|mpe?g|wmv|flv|ogv)$/i;

const isImage = (d) => RAW_NAME.test(d.name) || (d.type ? d.type.startsWith('image/') && d.type !== 'image/svg+xml' : EXTENSIONS.test(d.name));

const isClip = (d) => d.type.startsWith('video/') || VIDEO_EXTENSIONS.test(d.name);

/** Splits off files that do not fit and returns the sentence that says what was skipped. other: some of them belong to the other screen */
function split(files, fits, belongs, word, formats) {
  const all = [...files];
  const suitable = all.filter(fits);
  const skipped = all.filter((d) => !fits(d));
  if (!skipped.length) return { suitable, warning: null, other: false };
  const one = skipped.length === 1;
  const other = !inBrowser && skipped.every(belongs); // the browser version has no Videos screen
  const [wrong, screen] = word === 'photo' ? ['video', 'Videos'] : ['photo', 'Photos'];
  const warning = other
    ? (one ? `“${skipped[0].name}” is a ${wrong}. Add it on the ${screen} screen.` : `${skipped.length} files are ${wrong}s. Add them on the ${screen} screen.`)
    : one ? `“${skipped[0].name}” is not a ${word}. Choose ${formats}.` : `${skipped.length} files were skipped because they are not ${word}s.`;
  return { suitable, warning, other };
}

export const splitPhotos = (files) => split(files, isImage, isClip, 'photo', 'a JPG, PNG, WebP or RAW file');
export const splitVideos = (files) => split(files, isClip, isImage, 'video', 'an MP4, MOV or MKV');

/** Examples can be photos and videos. */
export function splitExamples(files) {
  const videos = [...files].filter(isClip);
  return { videos, ...splitPhotos([...files].filter((d) => !isClip(d))) };
}

/** Lets the file picker of a computer show RAW files too. Phones stay as they are: a list of endings would open the file list there instead of the photos. */
export function alsoRaw(input) { if (!touch.matches) input.accept = [input.accept, ...RAW.map((x) => `.${x}`)].join(); }

/** Makes a small image without filling the memory with large files. null if the browser cannot open it. */
export async function thumbnail(file, height = 240) {
  try {
    if (RAW_NAME.test(file.name)) file = (await pictureIn(file))?.file ?? file;
    const source = await createImageBitmap(file, { resizeWidth: height, resizeQuality: 'medium' });
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    canvas.getContext('2d').drawImage(source, 0, 0);
    source.close();
    return canvas;
  } catch {
    return null;
  }
}
