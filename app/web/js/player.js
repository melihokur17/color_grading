import { $, el, icon, wait } from './util.js';
import { api, connection, ServerDown } from './api.js';

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Plays the small copy of the video. The <video> element itself is never seen: its frames are drawn through the color table. */
export class Player {
  #seq = 0;
  #seekTo = null;
  id = null; // the video that is open

  /** draw(video): called for every new frame */
  constructor(draw) {
    this.draw = draw;
    this.node = $('#player');
    this.clip = $('#clip');
    this.playButton = el('button', { type: 'button', class: 'round', onclick: () => this.toggle() });
    this.seek = el('input', { type: 'range', class: 'seek', min: 0, max: 1, step: 'any', value: 0, 'aria-label': 'Position' });
    this.time = el('span', { class: 'time' });
    this.soundButton = el('button', { type: 'button', class: 'round', onclick: () => { this.clip.muted = !this.clip.muted; } });
    this.controls = [this.playButton, this.seek, this.time, this.soundButton];

    const { clip } = this;
    for (const name of ['play', 'pause', 'volumechange']) clip.addEventListener(name, () => this.#write());
    clip.addEventListener('timeupdate', () => this.#writeTime());
    clip.addEventListener('seeked', () => { this.#frame(); this.#seekNext(); });
    clip.addEventListener('error', () => { if (clip.getAttribute('src')) this.#say('This browser cannot play the video. You can still choose the colors and save.'); });
    this.seek.addEventListener('input', () => { this.#seekTo = +this.seek.value; this.#seekNext(); this.#writeTime(this.#seekTo); });
    this.seek.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      this.#seekTo = Math.min(clip.duration, Math.max(0, clip.currentTime + step));
      this.#seekNext();
    });
  }

  get ready() { return this.node.contains(this.playButton); }

  toggle() {
    if (!this.ready) return;
    if (this.clip.paused) this.clip.play().catch(() => {});
    else this.clip.pause();
  }

  close() {
    this.#seq++;
    this.id = null;
    this.node.hidden = true;
    this.node.replaceChildren();
    this.clip.pause();
    this.clip.removeAttribute('src'); // lets go of the file, so that the server can delete it
    this.clip.load();
  }

  /** The still picture is on the stage already; the moving one takes its place when the small copy is ready. */
  async open(video) {
    this.close();
    const seq = this.#seq;
    this.id = video.id;
    this.node.hidden = false;
    while (!video.preview) {
      this.#say(`Getting ready to play: ${Math.round(video.progress * 100)}%`);
      try { Object.assign(video, await api.video(video.id)); } catch (e) {
        if (!(e instanceof ServerDown)) return seq === this.#seq && this.#say(e.message);
        await connection.whenUp();
      }
      if (seq !== this.#seq) return;
      if (video.error) return this.#say(video.error, () => api.retryVideo(video.id).then(() => seq === this.#seq && this.open(video), () => {}));
      if (!video.preview) await wait(400);
      if (seq !== this.#seq) return;
    }
    const { clip } = this;
    this.#seekTo = null;
    clip.src = video.preview;
    clip.addEventListener('loadedmetadata', () => {
      if (seq !== this.#seq) return;
      this.seek.max = clip.duration;
      clip.currentTime = Math.min(video.second, clip.duration); // the same moment as the still picture, so nothing jumps
      this.node.replaceChildren(...this.controls);
      this.#write();
      this.#writeTime(video.second);
      this.#watch(seq);
    }, { once: true });
  }

  /** Draws in step with the video where the browser can tell when a frame is shown, otherwise with the screen. */
  #watch(seq) {
    const exact = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
    const next = (f) => (exact ? this.clip.requestVideoFrameCallback(f) : requestAnimationFrame(f));
    const step = () => {
      if (seq !== this.#seq) return;
      if (exact || !this.clip.paused) this.#frame();
      next(step);
    };
    next(step);
  }

  #frame() { if (this.clip.readyState >= 2) this.draw(this.clip); }

  /** While dragging, a new jump starts only when the previous one has arrived. */
  #seekNext() {
    if (this.#seekTo === null || this.clip.seeking) return;
    this.clip.currentTime = this.#seekTo;
    this.#seekTo = null;
  }

  #say(text, retry) {
    this.node.replaceChildren(el('p', { role: 'status' }, text), ...(retry ? [el('button', { type: 'button', class: 'secondary', onclick: retry }, 'Try again')] : []));
  }

  #write() {
    const { paused, muted } = this.clip;
    const put = (button, name, text) => { button.replaceChildren(icon(name)); button.setAttribute('aria-label', text); button.title = text; };
    put(this.playButton, paused ? 'play' : 'pause', paused ? 'Play' : 'Pause');
    put(this.soundButton, muted ? 'muted' : 'sound', muted ? 'Sound on' : 'Sound off');
  }

  #writeTime(at = this.#seekTo ?? this.clip.currentTime) {
    this.seek.value = at;
    this.seek.style.setProperty('--done', `${(at / (this.clip.duration || 1)) * 100}%`);
    this.seek.setAttribute('aria-valuetext', clock(at));
    this.time.textContent = `${clock(at)} / ${clock(this.clip.duration || 0)}`;
  }
}
