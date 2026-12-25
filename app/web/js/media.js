import { api } from './api.js';
import { splitPhotos, splitVideos } from './files.js';
import { isVideo } from './util.js';

const megabytes = (n) => (n < 1e9 ? `${Math.max(1, Math.round(n / 1e6))} MB` : `${(n / 1e9).toFixed(1)} GB`);

/** The photo screen and the video screen are the same page; this is everything that differs between the two. */
export const media = isVideo ? {
  word: 'video', last: 'last-video', formats: 'MP4, MOV or MKV', atOnce: 1,
  list: api.videos, upload: api.uploadVideo, remove: api.deleteVideo, split: splitVideos,
  otherScreen: { name: 'Open Photos', path: '/' },
  removeText: (v) => `Remove this video from the list (${megabytes(v.size)})`,
} : {
  word: 'photo', last: 'last-photo', formats: 'JPG, PNG, WebP or RAW', atOnce: 2,
  list: api.photos, upload: api.uploadPhoto, remove: api.deletePhoto, split: splitPhotos,
  otherScreen: { name: 'Open Videos', path: '/video' },
  removeText: () => 'Remove this photo from the list',
};

/** index.html is written for photos; what reads differently for videos stands next to it in data-video. */
export function writeTexts() {
  for (const link of document.querySelectorAll('.screens a')) if (link.pathname === (isVideo ? '/video' : '/')) link.setAttribute('aria-current', 'page');
  if (!isVideo) return;
  document.title = 'Color Grading: Video';
  for (const node of document.querySelectorAll('[data-video]')) node.textContent = node.dataset.video;
}
