import { $, wait, el, icon, isVideo } from './util.js';
import { api, connection, ServerError, ServerDown } from './api.js';
import { notify, notifyError, close as closeNotice, clearReply } from './notice.js';
import { History } from './history.js';
import { media, writeTexts } from './media.js';
import { Film } from './film.js';
import { deliver } from './save.js';
import { VideoSave } from './export.js';
import { Player } from './player.js';
import { Slider } from './slider.js';
import { LutSource } from './lut.js';
import { Suggestions } from './suggestions.js';
import { ExamplePanel } from './examples.js';
import { same, STRENGTH, FINE_SETTINGS, QUICK_REQUESTS, LEVELS, levelOf, lutKey, DEFAULT } from './recipe.js';
import { loadImage, Stage } from './stage.js';
import { inBrowser } from './where.js';
import { alsoRaw } from './files.js';
import { sortLooks, LookDialog, LookStrip } from './looks.js';
import { Batch } from './batch.js';

const TRANSITION = { drag: 120, pick: 180, firstView: 350 };
const FIRST_DELAY = 250; // if the color of a newly opened photo arrives within this time, the original is never shown

// State of the app. On the video screen the "photos" are videos: the server gives both the same fields.
let photos = [];
let looks = [];
let uploads = [];
const toDelete = new Set(); // left the list, the undo time has not run out yet
let updating = false;
let active = null; // id of the selected photo
let onStage = null; // what is really drawn on the screen
let draft = null; // a step during dragging, not in the history yet
let pendingLook; // picked but its suggestions have not arrived yet (undefined: none, null: "Light only")
let drawn = null; // {photo, key, lut}: the last LUT that arrived
let transitionMs = TRANSITION.drag;
let ready = false; // looks and photos were loaded at least once

const history = new History();
const suggestionCache = new Map(); // "photo|look" -> Promise
const starts = new Map(); // "photo|look" -> recipe suggested by the server
const refreshed = new Set();
const lutEvents = new EventTarget();
const busySet = new Set();
let stage, film, lookStrip, examplePanel, suggestions, dialog, batch, luts, strength, player, videoSave;
let shownScope = null; // "photo|look"
let openSeq = 0;
const fineSliders = new Map();
const quickButtons = []; // {node, dots, field, direction}

const scopeOf = (photo, look) => `${photo}|${look}`;
const findPhoto = (id) => photos.find((f) => f.id === id);
const now = () => draft ?? (active === null ? null : history.now(active));
const start = () => ({ ...DEFAULT, ...starts.get(scopeOf(active, now()?.look)) });
const remember = (name, value) => { try { localStorage.setItem(name, value); } catch { /* not important */ } };
const remembered = (name) => { try { return localStorage.getItem(name); } catch { return null; } };

function busy(name, open) {
  open ? busySet.add(name) : busySet.delete(name);
  stage.node.setAttribute('aria-busy', busySet.size > 0);
  $('#progress').classList.toggle('open', busySet.size > 0);
}

// ------------------------------------------------------------------ view

/** Makes the screen match the state and asks for a new LUT if needed. Called after every change. */
function refresh(duration = TRANSITION.drag) {
  const s = now();
  $('#app').dataset.screen = !ready ? 'loading' : photos.length || uploads.length ? 'edit' : 'empty';
  film.draw(photos, active, uploads);
  showUpload();
  lookStrip.mark(pendingLook !== undefined ? pendingLook : s ? s.look : undefined);
  drawExamples();
  $('#undo').disabled = !history.canUndo(active);
  $('#redo').disabled = !history.canRedo(active);
  for (const k of ['#save', '#apply-all', '#text', '#fine-button', '#remove-photo', '#compare']) $(k).disabled = !s;
  for (const d of $('#quick-requests').children) d.disabled = !s;
  $('#reset').disabled = !s || same(s.recipe, start());
  strength.disable(!s || s.look === null);
  for (const k of fineSliders.values()) k.disable(!s);
  if (!s) return;
  $('#remove-photo').textContent = media.removeText(findPhoto(active));

  const { look, recipe } = s;
  strength.put(recipe.strength);
  for (const [field, k] of fineSliders) k.put(recipe[field]);
  showLevels(recipe);
  if (pendingLook === undefined) showSuggestions(active, look);
  suggestions.mark(recipe.option);

  transitionMs = duration;
  luts.want(active, look, recipe);
  if (onStage === active && drawn?.key === lutKey(active, look, recipe)) stage.renderer.show(view(), 0);
}

/** The dots on the quick buttons: how many times the setting has been pressed in that direction. */
function showLevels(recipe) {
  for (const { node, dots, field, direction } of quickButtons) {
    if (!field) continue;
    const level = levelOf(recipe[field] * direction);
    node.dataset.level = level;
    node.title = level ? `Level ${level} of ${LEVELS}` : '';
    dots.forEach((dot, i) => dot.classList.toggle('on', i < level));
  }
}

function drawExamples() {
  examplePanel.draw(looks.find((t) => t.id === lookStrip.selected) ?? null);
}

/** The LUT we have and the current drawing settings; null if the LUT for this photo has not arrived yet. */
function view() {
  const s = now();
  if (!s || drawn?.photo !== active) return null;
  const { correction, grain, vignette } = s.recipe;
  return { lut: drawn.lut, correction: isVideo ? 0 : correction, grain, vignette };
}

function onLut(lut, request) {
  const first = drawn?.photo !== request.photo;
  drawn = { photo: request.photo, key: request.key, lut };
  lutEvents.dispatchEvent(new Event('up'));
  if (onStage !== active || request.photo !== active) return;
  stage.renderer.show(view(), first ? TRANSITION.firstView : transitionMs);
  giveHint();
}

/** Once: tells how to see the original photo. */
function giveHint() {
  if (remembered('hint-shown')) return;
  remember('hint-shown', '1');
  setTimeout(() => notify(`Press and hold the ${media.word} to see the original.`, { duration: 6000 }), 900);
}

function change(fields, { finished = true, label = null, duration } = {}) {
  const s = now();
  if (!s) return;
  const step = { look: s.look, recipe: { ...s.recipe, ...fields } };
  draft = finished ? null : step;
  if (finished && !same(step.recipe, history.now(active).recipe)) history.write(active, step, label);
  refresh(duration);
}

function travel(direction) {
  if (active === null) return;
  draft = null;
  pendingLook = undefined;
  if (direction < 0 ? history.undo(active) : history.redo(active)) refresh(TRANSITION.pick);
}

// ------------------------------------------------------------------ looks and suggestions

function pickLook(look) {
  if (active === null) return;
  draft = null;
  remember('last-look', look ?? '');
  const recipe = history.recipe(active, look);
  if (recipe) {
    pendingLook = undefined;
    if (history.now(active).look !== look) history.write(active, { look, recipe });
  } else {
    pendingLook = look;
    showSuggestions(active, look);
  }
  refresh(TRANSITION.pick);
}

function firstLook() {
  const last = remembered('last-look');
  if (last === '') return null;
  if (looks.some((t) => t.id === last)) return last;
  return sortLooks(looks)[0]?.id ?? null;
}

function getSuggestions(photo, look) {
  const scope = scopeOf(photo, look);
  if (!suggestionCache.has(scope)) {
    const promise = api.options(photo, look);
    suggestionCache.set(scope, promise);
    promise.then((y) => starts.set(scope, { ...DEFAULT, ...y.recipe }), () => suggestionCache.delete(scope));
  }
  return suggestionCache.get(scope);
}

async function showSuggestions(photo, look) {
  const scope = scopeOf(photo, look);
  if (shownScope === scope || connection.status === 'down') return;
  shownScope = scope;
  if (look !== null) suggestions.preparing(findPhoto(photo));
  busy('suggestions', true);
  let y = null;
  let error = null;
  try { y = await getSuggestions(photo, look); } catch (e) { error = e; }
  if (shownScope !== scope) return;
  busy('suggestions', false);

  if (error) {
    shownScope = null;
    if (error instanceof ServerDown) return; // repeated by itself when the connection returns
    const retry = () => pickLook(look);
    if (pendingLook === look && history.now(photo)) {
      pendingLook = undefined; // back to the view we have
      notifyError(error, { name: 'Try again', run: retry });
      refresh();
    } else {
      shownScope = scope;
      suggestions.failed(error.message, () => { shownScope = null; retry(); });
    }
    return;
  }

  suggestions.draw(y.options);
  if (pendingLook === look && active === photo) {
    pendingLook = undefined;
    history.write(photo, { look, recipe: { ...DEFAULT, ...y.recipe } });
  }
  refresh(TRANSITION.pick);
  const { recipe } = now() ?? {};
  if (recipe) for (const s of y.options) if (s.option !== recipe.option) await luts.prefetch(photo, look, { ...recipe, option: s.option });
}

/** If the server restarted, the small images may be gone; they are requested once more. */
function refreshSuggestions() {
  const scope = shownScope;
  if (!scope || refreshed.has(scope)) return;
  refreshed.add(scope);
  suggestionCache.delete(scope);
  shownScope = null;
  refresh();
}

/** The examples of a look changed: everything made with it is out of date. */
function lookChanged(id) {
  for (const k of [...suggestionCache.keys()]) if (k.endsWith(`|${id}`)) { suggestionCache.delete(k); starts.delete(k); }
  if (shownScope?.endsWith(`|${id}`)) shownScope = null;
  luts.forget();
  lookStrip.preview(findPhoto(active), true);
  refresh(TRANSITION.pick);
}

function setLooks(next) {
  looks = next;
  lookStrip.draw(looks, lookStrip.selected);
  drawExamples();
  lookStrip.preview(findPhoto(active), true);
}

function onLookDeleted({ id, name }) {
  history.forgetLook(id);
  setLooks(looks.filter((t) => t.id !== id));
  if (remembered('last-look') === id) remember('last-look', firstLook() ?? '');
  pendingLook = undefined;
  if (active !== null && !history.now(active)) pickLook(firstLook());
  else refresh(TRANSITION.pick);
  notify(`“${name}” was deleted.`);
}

// ------------------------------------------------------------------ photos

async function openPhoto(id) {
  const photo = findPhoto(id);
  if (!photo) return;
  const seq = ++openSeq;
  active = id;
  draft = null;
  pendingLook = undefined;
  try { sessionStorage.setItem(media.last, id); } catch { /* not important */ }

  const s = history.now(id);
  if (s && s.look !== null && !looks.some((t) => t.id === s.look)) history.forgetLook(s.look);
  if (history.now(id)) refresh();
  else pickLook(firstLook());
  lookStrip.preview(photo);

  if (onStage === id) {
    busy('photo', false);
    stage.dropTemp();
    if (player && player.id !== id) player.open(photo); // another video was opened for a moment and stopped this one
    return refresh(TRANSITION.pick);
  }
  busy('photo', true);
  player?.close();
  try {
    const images = await Promise.all([loadImage(photo.raw), loadImage(isVideo ? photo.raw : photo.corrected)]);
    if (drawn?.photo !== id) await Promise.race([new Promise((r) => lutEvents.addEventListener('up', r, { once: true })), wait(FIRST_DELAY)]);
    if (seq !== openSeq) return;
    onStage = id;
    stage.putPhoto(...images, view());
    $('#canvas').setAttribute('aria-label', `Your ${media.word}: ${photo.name}`);
    player?.open(photo);
    if (view()) giveHint();
  } catch {
    if (seq !== openSeq) return;
    if (await media.list().catch(() => null)) notify(`The ${media.word} could not be opened.`, { duration: 8000, action: { name: 'Try again', run: () => openPhoto(id) } });
  } finally {
    if (seq === openSeq) busy('photo', false);
  }
}

function addPhotos(files) {
  const { suitable, warning, other } = media.split(files);
  closeNotice();
  if (warning) notify(warning, { duration: other ? 12000 : 7000, action: other && { name: media.otherScreen.name, run: () => location.assign(media.otherScreen.path) } });
  if (!suitable.length) return;
  const group = { errors: [], left: suitable.length, toOpen: ++openSeq, previous: active };
  const added = suitable.map((file) => ({ file, name: file.name, progress: 0, group, started: false }));
  uploads.push(...added);
  active = null;
  draft = null;
  pendingLook = undefined;
  shownScope = null;
  suggestions.preparing(null);
  busy('photo', false);
  busy('suggestions', false);
  if (isVideo) player.close(), stage.clear();
  else stage.showTemp(suitable[0]);
  busy('upload', true);
  refresh();
  for (let i = 0; i < media.atOnce; i++) uploadNext();
}

async function uploadNext() {
  const y = uploads.find((k) => !k.started);
  if (!y) return;
  y.started = true;
  const { group } = y;
  try {
    const [photo] = await finishUpload(y);
    photos = [photo, ...photos.filter((f) => f.id !== photo.id)]; // if the same file is added twice, the server returns the same record
    uploads = uploads.filter((k) => k !== y);
    // The first one that is ready opens; if the user moved to another photo meanwhile, we do not interfere.
    if (group.toOpen === openSeq) { group.opened = true; openPhoto(photo.id); }
  } catch (e) {
    group.errors.push(e);
    uploads = uploads.filter((k) => k !== y);
  }
  if (--group.left === 0) uploadsDone(group);
  busy('upload', uploads.length > 0);
  refresh();
  uploadNext();
}

async function finishUpload(y) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await media.upload(y.file, (ratio) => { y.progress = ratio; film.draw(photos, active, uploads); showUpload(); });
    } catch (e) {
      if (!(e instanceof ServerDown)) throw e;
      // If the server is up, the problem is in the file: it may have been moved or deleted.
      await connection.poll();
      if (connection.status === 'up') { if (attempt >= 2) throw new ServerError(`“${y.name}” could not be read. The file may have been moved.`); } else { attempt = 0; await connection.whenUp(); }
    }
  }
}

/** A video has no picture to show while it is on its way, so the stage says what is happening. */
function showUpload() {
  const y = isVideo && active === null && uploads.find((k) => k.started);
  const note = $('#stage-note');
  note.hidden = !y;
  if (!y) return;
  note.style.setProperty('--done', y.progress);
  note.textContent = y.progress < 1 ? `Copying “${y.name}” into the app: ${Math.floor(y.progress * 100)}%` : `Studying “${y.name}”`;
}

function uploadsDone({ errors, opened, toOpen, previous }) {
  if (errors.length === 1) notifyError(errors[0]);
  if (errors.length > 1) notify(`${errors.length} ${media.word}s could not be opened. Try ${media.formats}.`, { duration: 8000 });
  if (opened || toOpen !== openSeq) return;
  stage.dropTemp();
  if (findPhoto(previous)) openPhoto(previous);
}

/** The photo is deleted from the server when the undo time runs out. */
function removePhoto(id) {
  const index = photos.findIndex((f) => f.id === id);
  if (index < 0) return;
  const [photo] = photos.splice(index, 1);
  const neighbor = photos[Math.min(index, photos.length - 1)];
  if (neighbor) openPhoto(neighbor.id);
  else clearStage();
  toDelete.add(id);
  notify(`${isVideo ? 'Video' : 'Photo'} removed from the list.`, {
    duration: 6000,
    action: { name: 'Undo', run: () => { toDelete.delete(id); photos.splice(index, 0, photo); openPhoto(id); } },
    onEnd: () => { history.forgetPhoto(id); media.remove(id).catch(() => {}).finally(() => toDelete.delete(id)); },
  });
}

function clearStage() {
  openSeq++;
  active = onStage = shownScope = null;
  busy('photo', false);
  busy('suggestions', false);
  player?.close();
  stage.clear();
  refresh();
}

// ------------------------------------------------------------------ requests

let requestQueue = Promise.resolve();

/** Requests pressed one after another are processed in order, so that each builds on the previous one. */
function say(text) {
  const photo = active;
  busy('request', true);
  const task = requestQueue.then(() => applyRequest(photo, text));
  requestQueue = task.then(() => {}, () => {});
  task.finally(() => busy('request', false));
  return task;
}

async function applyRequest(photo, text) {
  const before = history.now(photo);
  if (!before) return false;
  let y;
  try { y = await api.say(before.recipe, text); } catch (e) { notifyError(e); return false; }
  // If a slider moved while waiting, that change must not be lost: only the fields the server changed are taken.
  const changed = Object.fromEntries(Object.keys(DEFAULT).filter((a) => y.recipe[a] !== undefined && y.recipe[a] !== before.recipe[a]).map((a) => [a, y.recipe[a]]));
  const s = history.now(photo);
  if (s && Object.keys(changed).length) history.write(photo, { look: s.look, recipe: { ...s.recipe, ...changed } });
  if (photo === active) refresh(TRANSITION.pick);
  if (y.reply) notify(y.reply, { duration: y.understood ? 3500 : 8000 });
  return y.understood;
}

async function save() {
  const s = now();
  const button = $('#save');
  if (!s || button.getAttribute('aria-busy') === 'true') return;
  if (isVideo) return videoSave.start(active, s.look, s.recipe);
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Preparing';
  try {
    await deliver(await api.save(active, s.look, s.recipe));
  } catch (e) {
    notifyError(e, { name: 'Try again', run: save });
  }
  button.removeAttribute('aria-busy');
  button.textContent = 'Save';
}

function applyAll() {
  const { look, recipe } = now();
  batch.ask(photos, look, recipe, () => {
    for (const f of photos) if (f.id !== active) history.write(f.id, { look, recipe });
  });
}

// ------------------------------------------------------------------ connection

async function loadData() {
  try {
    const [t, f] = await Promise.all([api.looks(), media.list()]);
    setLooks(t);
    photos = f;
    ready = true;
    busy('loading', false);
    refresh();
    let last = null;
    try { last = sessionStorage.getItem(media.last); } catch { /* not important */ }
    if (photos.length && active === null && !uploads.length) openPhoto(findPhoto(last) ? last : photos[0].id);
  } catch (e) {
    if (e instanceof ServerError) notify(e.message, { duration: 0, action: { name: 'Try again', run: loadData } });
  }
}

/** Picks up what changed on another device or after an app update. */
async function update() {
  if (!ready || updating || uploads.length || dialog.open) return;
  updating = true;
  try {
    const [t, f] = await Promise.all([api.looks(), media.list()]);
    if (uploads.length || dialog.open) return;
    const staleLooks = t.filter((y) => { const e = looks.find((x) => x.id === y.id); return e && e.rev !== y.rev; });
    if (JSON.stringify(t) !== JSON.stringify(looks)) setLooks(t);
    for (const y of staleLooks) lookChanged(y.id);
    const next = f.filter((x) => !toDelete.has(x.id));
    if (JSON.stringify(next) === JSON.stringify(photos)) return;
    const before = findPhoto(active);
    const current = next.find((x) => x.id === active);
    photos = next;
    if (!current) return photos.length ? openPhoto(photos[0].id) : clearStage();
    if (before?.corrected !== current.corrected) { luts.forget(); suggestionCache.clear(); starts.clear(); shownScope = null; onStage = null; drawn = null; lookStrip.preview(current, true); return openPhoto(active); }
    refresh();
  } catch { /* watchConnection takes care of a lost connection */ } finally { updating = false; }
}

function watchConnection() {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') update(); });
  const warning = $('#warning');
  const write = (text) => { warning.textContent = text; warning.hidden = !text; };
  connection.addEventListener('down', () => write(inBrowser ? 'The app could not be loaded. It tries again by itself, check your internet connection.' : 'The app seems to be closed. It reconnects by itself when it is started on the computer.'));
  connection.addEventListener('starting', () => write(inBrowser ? 'Getting ready. The first time this downloads about 12 MB.' : 'The app is getting ready, it starts in a moment.'));
  connection.addEventListener('up', () => {
    write('');
    if (!ready) return loadData();
    if (active === null) return;
    luts.retry();
    if (pendingLook !== undefined) showSuggestions(active, pendingLook);
    if (onStage !== active) openPhoto(active);
    else refresh();
    update();
  });
  connection.poll();
}

// ------------------------------------------------------------------ setup

function fileDrop() {
  const take = (files) => (dialog.open ? dialog.takeFiles(files) : addPhotos(files));
  const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
  let depth = 0;
  let zone = null; // files dropped on the example panel or on "New look" are examples, everywhere else they are the user's own
  const zoneOf = (e) => (document.querySelector('dialog[open]') ? null : e.target.closest?.('#example-panel, .look.create') ?? null);
  const point = (node) => {
    if (node === zone) return;
    zone?.classList.remove('drop-over');
    node?.classList.add('drop-over');
    zone = node;
  };
  const drop = (open) => { document.body.classList.toggle('dropping', open); if (!open) point(null); };
  addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; drop(true); } });
  addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; drop(false); } });
  addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); point(zoneOf(e)); } });
  addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const { files } = e.dataTransfer;
    const target = zoneOf(e);
    depth = 0;
    drop(false);
    if (target) {
      const own = target.id === 'example-panel' && looks.find((t) => t.id === lookStrip.selected && !t.preset);
      own ? dialog.edit(own) : dialog.create();
    }
    take(files);
  });
  addEventListener('paste', (e) => {
    if (!e.clipboardData?.files.length) return;
    e.preventDefault();
    take(e.clipboardData.files);
  });
}

function setupKeys() {
  let byKeyboard = false; // did the focus come from the keyboard: then space presses the button, otherwise it shows the original
  addEventListener('pointerdown', () => { byKeyboard = false; }, true);
  // While before/after is open, the left and right arrows throw the line to the edge, also right after a slider was moved with the mouse.
  // Someone who walks with the tab key keeps the arrows of the slider or strip they are on.
  addEventListener('keydown', (e) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!direction || !stage.comparing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || document.querySelector('dialog[open]')) return;
    if (e.target.matches?.('input[type=text]') ? e.target.value : byKeyboard && e.target.closest?.('.slider, .suggestions, .look-strip, .film-strip')) return;
    e.preventDefault();
    e.stopPropagation();
    stage.jump(direction);
  }, true);
  addEventListener('keydown', (e) => {
    if (e.key === 'Tab') byKeyboard = true;
    if (document.querySelector('dialog[open]')) return;
    const target = e.target;
    const typing = target.matches?.('input[type=text]');
    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (key === 's') { e.preventDefault(); save(); }
      if (typing && target.value) return;
      if (key === 'z' || key === 'y') { e.preventDefault(); travel(key === 'y' || e.shiftKey ? 1 : -1); }
      return;
    }
    if (typing || e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      suggestions.move(e.key === 'ArrowLeft' ? -1 : 1);
    }
    if (e.key === ' ' && active !== null && !(byKeyboard && target.matches('button:not([role=radio])'))) {
      e.preventDefault();
      if (!isVideo) stage.showOriginal(true);
      else if (!e.repeat) player.toggle();
    }
  });
  addEventListener('keyup', (e) => {
    if (e.key !== ' ') return;
    if (!byKeyboard) e.preventDefault(); // a button clicked with the mouse must not fire again
    stage.showOriginal(false);
  });
}

function setup() {
  writeTexts();
  try {
    stage = new Stage(isVideo ? () => player.toggle() : null);
  } catch {
    $('#app').dataset.screen = 'unsupported';
    $('#empty').replaceChildren(el('h1', {}, `This browser cannot show the ${media.word}.`),
      el('p', {}, 'Open it with a current version of Chrome, Firefox, Edge or Safari. If your browser is up to date, turn on hardware acceleration in its settings.'));
    return;
  }

  for (const link of document.querySelectorAll('.screens a')) link.prepend(icon(link.dataset.icon));
  for (const [picker, name] of [['#add-photo', 'plus'], ['#compare', 'compare'], ['#undo', 'undo'], ['#redo', 'redo'], ['#request-box button', 'send'], ['#line', 'arrows']]) $(picker).prepend(icon(name));
  $('#fine-button').append(icon('chevron'));

  luts = new LutSource(onLut, (text) => notify(text, { duration: 8000, action: { name: 'Try again', run: () => luts.retry() } }));
  film = new Film({ pick: (id) => { clearReply(); openPhoto(id); } });
  suggestions = new Suggestions({ pick: (option) => change({ option }, { duration: TRANSITION.pick }), stale: refreshSuggestions });
  dialog = new LookDialog({
    created: (t) => {
      setLooks([t, ...looks]);
      remember('last-look', t.id);
      pickLook(t.id);
      notify(t.hint ?? (active === null ? `“${t.name}” is ready. Now add a ${media.word}.` : `“${t.name}” is ready.`), { duration: t.hint ? 9000 : 5000 });
    },
    changed: (t, examplesChanged) => {
      setLooks(looks.map((x) => (x.id === t.id ? t : x)));
      if (examplesChanged) lookChanged(t.id);
    },
    deleted: onLookDeleted,
  });
  lookStrip = new LookStrip({ pick: pickLook, create: () => dialog.create(), edit: (t) => dialog.edit(t), examples: () => examplePanel.show(!examplePanel.open) });
  examplePanel = new ExamplePanel({ add: (t) => dialog.edit(t) });
  $('#apply-all').hidden = isVideo;
  if (isVideo) {
    player = new Player((clip) => { if (onStage === active) stage.putFrame(clip); });
    videoSave = new VideoSave($('#save'));
  } else batch = new Batch();

  const slider = (spec) => new Slider(spec, {
    changed: (v, finished) => change({ [spec.field]: v }, { finished, label: spec.field }),
    resetValue: () => start()[spec.field],
  });
  strength = slider(STRENGTH);
  $('#strength-slot').replaceWith(strength.node);
  for (const spec of FINE_SETTINGS) fineSliders.set(spec.field, slider(spec));
  $('#fine').append(...[...fineSliders.values()].map((k) => k.node));
  for (const { text, field, direction } of QUICK_REQUESTS) {
    const dots = field ? Array.from({ length: LEVELS }, () => el('i')) : [];
    const node = el('button', { type: 'button', onclick: () => say(text) }, text, field && el('span', { class: 'level', 'aria-hidden': 'true' }, dots));
    quickButtons.push({ node, dots, field, direction });
  }
  $('#quick-requests').append(...quickButtons.map((k) => k.node));

  const file = $('#photo-file');
  if (isVideo) file.accept = 'video/*,.mkv,.mts,.m2ts'; else alsoRaw(file);
  file.addEventListener('change', () => { addPhotos(file.files); file.value = ''; });
  for (const k of ['#add-photo', '#pick-photo']) $(k).addEventListener('click', () => file.click());
  $('#empty-look').addEventListener('click', () => dialog.create());
  $('#undo').addEventListener('click', () => travel(-1));
  $('#redo').addEventListener('click', () => travel(1));
  $('#save').addEventListener('click', save);
  $('#apply-all').addEventListener('click', applyAll);
  $('#reset').addEventListener('click', () => change(start(), { duration: TRANSITION.pick }));
  $('#remove-photo').addEventListener('click', () => removePhoto(active));
  $('#compare').addEventListener('click', () => {
    stage.compare(!stage.comparing);
    $('#compare').setAttribute('aria-pressed', stage.comparing);
  });
  $('#fine-button').addEventListener('click', () => {
    const open = $('#fine').hidden;
    $('#fine').hidden = !open;
    $('#fine-button').setAttribute('aria-expanded', open);
    if (open) $('.fine-head').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  const text = $('#text');
  text.addEventListener('input', () => { $('#request-box button').disabled = !text.value.trim(); });
  $('#request-box').addEventListener('submit', async (e) => {
    e.preventDefault();
    const typed = text.value.trim();
    if (!typed || !(await say(typed))) return;
    if (text.value.trim() === typed) text.value = '';
    $('#request-box button').disabled = !text.value.trim();
  });

  fileDrop();
  setupKeys();
  setLooks([]);
  busy('loading', true);
  refresh();
  watchConnection();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

setup();
