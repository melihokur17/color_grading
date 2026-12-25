"""Server: the bridge between the interface and the engine. Listens only on 127.0.0.1 and never goes online. API: API.md
Run: .venv/bin/python app/server.py [--open]   (--open: also opens the browser)"""
import base64, hashlib, json, mimetypes, os, re, secrets, shutil, sys, tempfile, threading, time, urllib.request, webbrowser, zipfile
def is_running(port):
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/status', timeout=2) as y: return b'"ready"' in y.read(200)
    except (OSError, ValueError): return False
if __name__ == '__main__' and '--open' in sys.argv and is_running(p := int(os.environ.get('COLOR_GRADING_PORT', 8130))):      # check before loading the heavy parts
    print(f'Already running: http://127.0.0.1:{p}'); webbrowser.open(f'http://127.0.0.1:{p}'); sys.exit()
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
B = Path(__file__).resolve().parent; sys.path[:0] = [str(B), str(B.parent/'engine')]
import numpy as np, video
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool as in_thread
from starlette.exceptions import HTTPException
from starlette.requests import ClientDisconnect
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles
from engine import OpenFailed, ROOT, Engine, load_image, f32, shrink, make_recipe, save_image
from describe import describe, option_names
from example import crop_border
from gate import Gate
from phrases import parse
PORT = int(os.environ.get('COLOR_GRADING_PORT', 8130)); V = Path(os.environ.get('COLOR_GRADING_DATA', B/'data')); PHOTOS, VIDEOS, LOOKS, OUTPUT, PRESETS = V/'photos', V/'videos', V/'looks', V/'output', B/'presets'
MAX_BYTES, MAX_VIDEO, OUTPUT_LIMIT, ID = 90_000_000, 8_000_000_000, 2_000_000_000, re.compile(r'[a-z0-9_-]{1,40}')
for u, t in (('.js', 'text/javascript'), ('.css', 'text/css'), ('.svg', 'image/svg+xml'), ('.webmanifest', 'application/manifest+json')): mimetypes.add_type(t, u)      # on Windows the registry may describe .js as another type
V.mkdir(mode=0o700, parents=True, exist_ok=True)
for d in (PHOTOS, VIDEOS, LOOKS, OUTPUT): d.mkdir(mode=0o700, exist_ok=True)
class ApiError(Exception):
    def __init__(s, code, m): s.code, s.m = code, m
VERSION = hashlib.sha1(b''.join(p.read_bytes() for p in [ROOT/'models'/m for m in ('look.pt', 'light.pt')]+sorted((ROOT/'engine').glob('*.py')))).hexdigest()[:10]
engine = Engine(); heavy_lock = threading.Lock(); write_lock = threading.RLock(); photo_lock = threading.RLock(); worker = ThreadPoolExecutor(1); jobs = OrderedDict(); cache = OrderedDict(); luts = OrderedDict()
def write_json(p, d): g = p.with_suffix('.part'); g.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding='utf-8'); os.replace(g, p)
def read(p): return json.loads(p.read_text(encoding='utf-8'))
def remember(store, k, v, n): store[k] = v; store.move_to_end(k); [store.popitem(last=False) for _ in range(max(0, len(store)-n))]; return v
def ensure_space(size):
    if shutil.disk_usage(V).free < size+300_000_000: raise ApiError(507, 'The disk is full. Free some space and try again.')
def folder(root, id, name):
    if not isinstance(id, str) or not ID.fullmatch(id) or not (root/id/'info.json').exists(): raise ApiError(404, f'{name} not found.')
    return root/id
# ---- photos
def photo_json(d): b = read(d/'info.json'); u = f'/api/file/photo/{b["id"]}/'; s = '?'+b['version']; return {'id': b['id'], 'name': b['name'], 'width': b['width'], 'height': b['height'], 'faces': b['faces'], 'raw': u+'raw.jpg'+s, 'corrected': u+'corrected.jpg'+s, 'thumb': u+'thumb.jpg'+s}
def prepare_photo(d, b, im):
    c = engine.analyze(im); np.savez(d/'analysis.npz', **c); h = shrink(im, 1600); dz = (np.clip(engine.corrected(f32(h), c), 0, 1)*255+.5).astype(np.uint8); save_image(h, d/'raw.jpg', quality=94); save_image(dz, d/'corrected.jpg', quality=94); save_image(shrink(dz, 420), d/'thumb.jpg', quality=86); b.update(faces=int(c['faces']), width=im.shape[1], height=im.shape[0], version=VERSION); write_json(d/'info.json', b)
def add_photo(name, data):
    with photo_lock: return _add_photo(name, data)
def _add_photo(name, data):
    digest = hashlib.sha256(data).hexdigest()
    for p in PHOTOS.glob('*/info.json'):
        if read(p).get('hash') == digest: return photo_json(p.parent)
    ensure_space(len(data)*2); im, _ = load_image(data); k = secrets.token_hex(6); g = PHOTOS/f'.{k}'; g.mkdir()
    try: ext = re.sub(r'[^a-z0-9]', '', Path(name).suffix.lower())[:5] or 'jpg'; (g/f'original.{ext}').write_bytes(data); prepare_photo(g, {'id': k, 'name': Path(name).stem[:80] or 'photo', 'hash': digest, 'original': f'original.{ext}', 'time': time.time()}, im); os.rename(g, PHOTOS/k)
    except BaseException: shutil.rmtree(g, ignore_errors=True); raise
    return photo_json(PHOTOS/k)
def photo_analysis(d):
    k = (d.name, 'analysis')
    if k in cache: return cache[k]
    b = read(d/'info.json')
    if b['version'] != VERSION:
        with photo_lock:
            b = read(d/'info.json')
            if b['version'] != VERSION: prepare_video(d, b) if d.parent == VIDEOS else prepare_photo(d, b, load_image((d/b['original']).read_bytes())[0])
    with np.load(d/'analysis.npz') as z: return remember(cache, k, {a: z[a] for a in z.files}, 60)
def item(k): return folder(VIDEOS, k, 'Video') if isinstance(k, str) and ID.fullmatch(k) and (VIDEOS/k).is_dir() else folder(PHOTOS, k, 'Photo')
# ---- videos: like a photo, but with one color table for the whole video, a small copy to play in the browser and a longer job for saving (video.py)
clips = {}; clip_worker, save_worker = ThreadPoolExecutor(1), ThreadPoolExecutor(1)      # clips: id -> state of the small copy that is being made
def prepare_video(d, b):
    f = d/b['original']; n = video.probe(f); L = video.frames(f, n, 6); c, i = video.analyze(engine, [x for _, x in L]); np.savez(d/'analysis.npz', **c); im = L[i][1]; dz = (np.clip(video.light(engine, f32(im), c), 0, 1)*255+.5).astype(np.uint8)
    save_image(im, d/'raw.jpg', quality=94); save_image(dz, d/'corrected.jpg', quality=94); save_image(shrink(dz, 420), d/'thumb.jpg', quality=86); b.update(info=n, faces=c['faces'], second=L[i][0], version=VERSION); write_json(d/'info.json', b)
def video_json(d):
    b = read(d/'info.json'); n = b['info']; u = f'/api/file/video/{b["id"]}/'; s = '?'+b['version']; ready = (d/'preview.mp4').exists(); c = {} if ready else make_clip(d, b)
    return {'id': b['id'], 'name': b['name'], 'width': n['width'], 'height': n['height'], 'faces': b['faces'], 'duration': n['duration'], 'second': b['second'], 'size': b['size'], 'raw': u+'raw.jpg'+s, 'corrected': u+'corrected.jpg'+s, 'thumb': u+'thumb.jpg'+s, 'preview': u+'preview.mp4' if ready else None, 'progress': 1 if ready else c['progress'], 'error': c.get('error')}
def make_clip(d, b, again=False):
    """Starts making the small copy in the background if it is not being made already."""
    def run():
        g = d/'preview.part.mp4'
        try: video.preview_copy(d/b['original'], b['info'], g, progress=lambda x: j.update(progress=round(x, 3)), stopped=lambda: j['stop']); os.replace(g, d/'preview.mp4'); clips.pop(d.name, None)
        except Exception as e: g.unlink(missing_ok=True); j['error'] = 'The preview could not be prepared.'; j['stop'] or print('preview', repr(e), file=sys.stderr)
    with photo_lock:
        j = clips.get(d.name)
        if j is None and (d/'preview.mp4').exists(): return {'progress': 1, 'error': None}      # it became ready this very moment
        if j is None or again and j['error']: j = clips[d.name] = {'progress': 0, 'stop': False, 'error': None}; clip_worker.submit(run)
    return j
def add_video(g, name, digest):
    """g: folder that holds the uploaded file"""
    k = g.name[1:]; o = next(g.glob('original.*'))
    for p in VIDEOS.glob('[!.]*/info.json'):
        if read(p).get('hash') == digest: shutil.rmtree(g, ignore_errors=True); return video_json(p.parent)
    prepare_video(g, {'id': k, 'name': Path(name).stem[:80] or 'video', 'hash': digest, 'original': o.name, 'size': o.stat().st_size, 'time': time.time()}); os.rename(g, VIDEOS/k); return video_json(VIDEOS/k)
def stop_video(k):
    if c := clips.pop(k, None): c['stop'] = True
    for j in list(jobs.values()):
        if j.get('_video') == k: j['_stop'] = True
def remove_video(d):
    stop_video(d.name); g = d.with_name('.'+d.name)
    for i in range(30):
        try: os.rename(d, g); break
        except PermissionError:      # Windows: ffmpeg or the browser still has the file open
            if i == 29: raise
            time.sleep(.1)
    forget(d.name, g)
def run_video(i, d, tk, r):
    j = jobs[i]; k = j['_k'][0]; o = OUTPUT/k; t = time.time()
    def progress(x): s = time.time()-t; j.update(progress=round(x, 3), left=round(s*(1-x)/x) if x > .01 and s > 3 else None)
    try:
        if j['_stop']: raise video.Stopped()
        b = read(d/'info.json'); c = photo_analysis(d); a = pick(residual(tk)[0], r); ensure_space(b['size']); o.mkdir(); look = read(find_look(tk)[0]/'info.json')['name'] if tk else 'corrected'
        video.save(d/b['original'], b['info'], o/'video.mp4', engine, c, a, r, progress, lambda: j['_stop']); name = file_name(b['name'], look, '.mp4'); write_json(o/'info.json', {'id': k, 'name': name, 'photo': d.name}); j.update(status='done', progress=1, left=0, results=[{'url': f'/api/output/{k}.mp4', 'name': name, 'size': (o/'video.mp4').stat().st_size}]); clean_outputs([k])
    except Exception as e:
        shutil.rmtree(o, ignore_errors=True); full = shutil.disk_usage(V).free < 100_000_000
        if isinstance(e, video.Stopped): j.update(status='stopped')
        else: print('video', repr(e), file=sys.stderr); j.update(status='error', error=e.m if isinstance(e, ApiError) else 'The disk is full. Free some space and try again.' if full else 'The video could not be saved.')
# ---- looks
def find_look(k):
    if isinstance(k, str) and ID.fullmatch(k) and (PRESETS/k/'info.json').exists(): return PRESETS/k, True
    return folder(LOOKS, k, 'Look'), False
def look_json(d, preset):
    b = read(d/'info.json'); u = f'/api/file/look/{b["id"]}/'; z = '?'+(b.get('rev') or VERSION); o = [{'n': n, 'url': f'{u}{n}.jpg{z}'} for n in b.get('examples', [])]
    return {'id': b['id'], 'name': b['name'], 'preset': preset, 'rev': b.get('rev', ''), 'cover': u+'cover.jpg'+z if preset else (o[0]['url'] if o else None), 'examples': o, 'hint': b.get('hint'), **({'description': b['description']} if b.get('description') else {})}
def compute_look(d, b):
    im = [load_image(d/f'{n}.jpg')[0] for n in b['examples']]; t = engine.extract_look(im); np.savez(d/'residual.npz', residual=t['residual'].astype(np.float16)); n = len(im); b['version'] = VERSION; b['rev'] = secrets.token_hex(3)
    b['hint'] = 'Your examples look quite different from each other. Keep the ones with the same mood for a better result.' if n > 1 and t['spread'] > .066 else 'With 3-5 examples of the same mood I can catch the look much better.' if n < 3 else None
    b['description'] = describe(t['residual'][0]); write_json(d/'info.json', b)
def write_examples(d, b, files):
    if len(b['examples'])+len(files) > 20: raise ApiError(400, 'A look can have at most 20 examples.')
    im = [crop_border(load_image(v, 1600)[0]) for _, v in files]; n = max(b.get('counter', 0), max(b['examples'], default=0)); b['counter'] = n+len(im)      # a deleted number is not reused, the browser would show the old image
    for i, x in enumerate(im): save_image(shrink(x, 900), d/f'{n+1+i}.jpg', quality=92)
    b['examples'] += [n+1+i for i in range(len(im))]
def auto_name(a):
    """If no name was typed, the look gets a short name from its appearance: 'Cool and dark'. If the name exists, a number is added."""
    b = [re.sub(r'^shadows | colors$| blacks$', '', x[:1].lower()+x[1:]) for x in a.split(', ') if not x.startswith('highlights')]; b = list(dict.fromkeys(b))[:2]
    a = 'Natural' if a.startswith('Barely') else ' and '.join(b); a = a[0].upper()+a[1:]; taken = {read(p/'info.json')['name'] for p in look_paths()[0]}; return next(x for x in (a if i == 1 else f'{a} {i}' for i in range(1, 9999)) if x not in taken)
def add_look(name, files):
    ensure_space(20_000_000); k = secrets.token_hex(6); g = LOOKS/f'.{k}'; g.mkdir()
    try: b = {'id': k, 'name': name, 'examples': [], 'time': time.time()}; write_examples(g, b, files); compute_look(g, b); b['name'] = name or auto_name(b['description']); write_json(g/'info.json', b); os.rename(g, LOOKS/k)
    except BaseException: shutil.rmtree(g, ignore_errors=True); raise
    return look_json(LOOKS/k, False)
def residual(k):
    if k is None: return None, 'none'
    d, hz = find_look(k); b = read(d/'info.json')
    if not hz and b.get('version') != VERSION:
        with write_lock:
            b = read(d/'info.json')
            if b.get('version') != VERSION: compute_look(d, b)
    z = (k, b.get('rev') or VERSION)
    if z in luts: return luts[z], z
    with np.load(d/'residual.npz') as f: return remember(luts, z, f['residual'].astype(np.float32), 40), z
def pick(a, r): return None if a is None else a[min(r['option'], len(a)-1)]
# ---- jobs
def options(fk, tk):
    d = item(fk); c = photo_analysis(d); a, tag = residual(tk); r = taste(tk)
    if a is None: return {'options': [], 'recipe': make_recipe()}
    im = f32(shrink(load_image(d/'corrected.jpg')[0], 640)); A = option_names(a); s = []
    for i in range(len(a)):
        k = hashlib.sha1(repr((fk, tag, i, VERSION, r)).encode()).hexdigest()[:20]
        if k not in previews: put_preview(fk, k, jpg(render(im, a[i], {**r, 'option': i}, c)))
        s.append({'option': i, 'name': A[i], 'description': describe(a[i]), 'url': f'/api/preview/{k}.jpg'})
    return {'options': s, 'recipe': r}
previews = OrderedDict(); photo_previews = {}
def put_preview(fk, k, v): remember(previews, k, v, 900); photo_previews.setdefault(fk, set()).add(k)
def look_paths():
    b = sorted((p for p in LOOKS.glob('*/info.json') if not p.parent.name.startswith('.')), key=lambda p: -read(p)['time']); return [p.parent for p in b], [p.parent for p in sorted(PRESETS.glob('*/info.json'), key=lambda p: read(p)['order'])]
def covers(fk):
    """Small version of the user's photo in every look: you choose a look by its result, not by its name."""
    d = item(fk); c = photo_analysis(d); im = None; s = {}
    for t in sum(look_paths(), []):
        a, tag = residual(t.name); k = hashlib.sha1(repr(('cover', fk, tag, VERSION)).encode()).hexdigest()[:20]
        if k not in previews:
            if im is None: im = f32(shrink(load_image(d/'thumb.jpg')[0], 210))
            put_preview(fk, k, jpg(render(im, a[0], make_recipe(), c)))
        s[t.name] = f'/api/preview/{k}.jpg'
    return {'covers': s}
def render(im, a, r, c): from core import apply_lut; return apply_lut(im, engine.get_lut(a, r, c))
def jpg(x): import cv2; return cv2.imencode('.jpg', (np.clip(x, 0, 1)*255+.5).astype(np.uint8)[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, 88])[1].tobytes()
def lut_bytes(fk, tk, r):
    d = item(fk); c = photo_analysis(d); a = pick(residual(tk)[0], r); L = video.table(engine, c, a, r) if d.parent == VIDEOS else engine.get_lut(a, r, c); x = np.full((33, 33, 33, 4), 255, np.uint8); x[..., :3] = (L.transpose(2, 1, 0, 3)*255+.5).astype(np.uint8); return x.tobytes()
def generated_outputs(pattern):
    """Only consider names allocated by save(), run_video() or start_batch()."""
    for path in OUTPUT.glob(pattern):
        key = path.stem if path.suffix == '.zip' else path.parent.name
        if re.fullmatch(r'[0-9a-f]{16}', key) and not path.parent.is_symlink():
            yield path

def clean_interrupted():
    """A custom data directory may also contain files unrelated to this app."""
    for path in V.glob('.frames-*'):
        if re.fullmatch(r'\.frames-[a-z0-9_]{8}', path.name):
            shutil.rmtree(path, ignore_errors=True)
    for parent in (PHOTOS, VIDEOS, LOOKS):
        for path in parent.glob('.*'):
            if re.fullmatch(r'\.[0-9a-f]{12}', path.name):
                shutil.rmtree(path, ignore_errors=True)
    for path in generated_outputs('*.zip'):
        path.unlink(missing_ok=True)
    for path in generated_outputs('*/video.mp4'):
        shutil.rmtree(path.parent, ignore_errors=True)
    for path in VIDEOS.glob('*/preview.part.mp4'):
        if re.fullmatch(r'[0-9a-f]{12}', path.parent.name) and not path.parent.is_symlink():
            path.unlink(missing_ok=True)

def clean_outputs(protect=()):
    """Once the browser has downloaded them, saved files are only copies: the newest are kept up to OUTPUT_LIMIT. Files of running jobs are not touched."""
    protect = set(protect) | {k for j in list(jobs.values()) if j['status'] == 'running' for k in j['_k']}; L = []
    for p in [*generated_outputs('*/photo.jpg'), *generated_outputs('*/video.mp4'), *generated_outputs('*.zip')]:
        try: st = p.stat(); L.append((st.st_mtime, st.st_size, p))
        except OSError: pass
    L.sort(reverse=True); saved = [p.parent for _, _, p in L if p.suffix == '.mp4']; [shutil.rmtree(o, ignore_errors=True) for o in saved[1:] if o.name not in protect]; t = 0      # of the large videos only the newest is kept
    for _, b, p in L:
        if p.suffix == '.mp4': continue
        t += b; k = p.stem if p.suffix == '.zip' else p.parent.name
        if t > OUTPUT_LIMIT and k not in protect: p.unlink(missing_ok=True) if p.suffix == '.zip' else shutil.rmtree(p.parent, ignore_errors=True)
def delete_photo_outputs(fk):
    for p in generated_outputs('*/info.json'):
        try:
            if read(p).get('photo') == fk: shutil.rmtree(p.parent, ignore_errors=True)
        except (OSError, ValueError): pass
    for j in list(jobs.values()):
        if j.get('zip') and any(x['photo'] == fk for x in j['results']): (OUTPUT/j['zip'].rsplit('/', 1)[1]).unlink(missing_ok=True); j['zip'] = None
def file_name(a, look, ending): return re.sub(r'[\\/:*?"<>|\x00-\x1f]+', ' ', f'{a} - {look}').strip()[:120]+ending
def save(fk, tk, r):
    d = folder(PHOTOS, fk, 'Photo'); c = photo_analysis(d); b = read(d/'info.json'); a = pick(residual(tk)[0], r); tad = read(find_look(tk)[0]/'info.json')['name'] if tk else 'corrected'; ensure_space(40_000_000)
    with heavy_lock: im, ex = load_image((d/b['original']).read_bytes()); y = engine.process(im, c, a, r, int(b['hash'][:8], 16)); k = secrets.token_hex(8); name = file_name(b['name'], tad, '.jpg'); (OUTPUT/k).mkdir(); save_image(y, OUTPUT/k/'photo.jpg', ex)
    write_json(OUTPUT/k/'info.json', {'id': k, 'name': name, 'photo': fk}); return {'url': f'/api/output/{k}.jpg', 'name': name, 'id': k}
def run_batch(i, fl, tk, r):
    j = jobs[i]; ks = []
    try:
        for f in fl:
            try: s = save(f, tk, r); ks.append(s); j['_k'].append(s['id']); j['results'].append({'photo': f, 'url': s['url'], 'name': s['name']})
            except Exception as e:
                if isinstance(e, ApiError) and e.code == 507: raise
                j['skipped'].append({'photo': f, 'reason': getattr(e, 'm', None) or (str(e) if isinstance(e, OpenFailed) else 'This photo could not be saved.')}); print('batch', f, repr(e), file=sys.stderr)
            j['completed'] += 1
        ks = [s for s in ks if (OUTPUT/s['id']/'photo.jpg').exists()]
        if not ks: j.update(status='error', error='No photo could be processed.'); return
        ensure_space(sum((OUTPUT/s['id']/'photo.jpg').stat().st_size for s in ks)); z = OUTPUT/f'{i}.zip'; seen = {}
        with zipfile.ZipFile(z, 'w', zipfile.ZIP_STORED) as f:
            for s in ks:
                n = seen[s['name']] = seen.get(s['name'], 0)+1; p = OUTPUT/s['id']/'photo.jpg'
                if p.exists(): f.write(p, s['name'] if n == 1 else f'{s["name"][:-4]} ({n}).jpg')
        j.update(zip=f'/api/output/{i}.zip', status='done'); clean_outputs([i, *j['_k']])
    except Exception as e: (OUTPUT/f'{i}.zip').unlink(missing_ok=True); j.update(status='error', error=e.m if isinstance(e, ApiError) else 'The job stopped halfway.'); print('batch', repr(e), file=sys.stderr)
# ---- taste: average of the last saved settings, kept close to zero when there is little data
TASTE = V/'taste.json'; TASTE_FIELDS = ('strength', 'warmth', 'tint', 'brightness', 'contrast', 'vibrance', 'fade', 'grain', 'vignette')
def taste(tk):
    r = make_recipe(); z = [x for x in (read(TASTE) if TASTE.exists() else []) if x['look'] == tk][-8:]; f = {x['photo'] for x in z}
    if tk and len(f) >= 3: r.update({k: round(r[k]+len(z)/(len(z)+3)*(float(np.median([x['r'][k] for x in z]))-r[k]), 2) for k in TASTE_FIELDS})
    return r
def write_taste(fk, tk, r):
    with write_lock: z = [x for x in (read(TASTE) if TASTE.exists() else []) if (x['look'], x['photo']) != (tk, fk)]; z.append({'photo': fk, 'look': tk, 'r': r}); write_json(TASTE, z[-400:])
# ---- endpoints
async def body(q):
    if int(q.headers.get('content-length') or 0) > 200_000: raise ApiError(413, 'The request is too large.')
    try: g = json.loads(await q.body())
    except ValueError: g = None
    if not isinstance(g, dict): raise ApiError(400, 'The request was not understood.')
    return g
async def files(q, limit):
    try: f = await q.form(max_files=limit, max_fields=10, max_part_size=1_000_000)
    except HTTPException as e: raise ApiError(400, f'You can add at most {limit} photos at a time.' if 'files' in str(e.detail).lower() else 'The upload stopped halfway.')
    L = []
    for x in f.getlist('files'):
        if isinstance(x, str): continue
        if (x.size or 0) > MAX_BYTES: raise ApiError(413, 'A photo cannot be larger than 90 MB.')
        L.append((x.filename or 'photo.jpg', x))
    if not L: raise ApiError(400, 'No photo selected.')
    return f, L
def clean_name(a, y=''): return (re.sub(r'\s+', ' ', a).strip()[:40] if isinstance(a, str) else '') or y
async def status(q): return JSONResponse({'ready': True, 'version': '1', 'phone': gate.phone})
def list_looks(): b, h = look_paths(); return [look_json(p, False) for p in b]+[look_json(p, True) for p in h]
async def looks_route(q):
    if q.method == 'POST':
        f, L = await files(q, 20); v = [(a, await x.read()) for a, x in L]; name = clean_name(f.get('name')); t = await in_thread(add_look, name, v)
        if await q.is_disconnected(): await in_thread(delete_look, LOOKS/t['id'])      # the dialog was closed: the user changed their mind
        return JSONResponse(t)
    L = await in_thread(list_looks); return JSONResponse(L)
def own_look(k):
    d, hz = find_look(k)
    if hz: raise ApiError(403, 'Built-in looks cannot be changed.')
    return d
def delete_look(d):
    with write_lock: g = d.with_name('.'+d.name); os.rename(d, g)
    shutil.rmtree(g, ignore_errors=True)
def rename_look(d, a):
    with write_lock: b = read(d/'info.json'); b['name'] = clean_name(a, b['name']); write_json(d/'info.json', b)
    return look_json(d, False)
async def edit_look(q):
    d = own_look(q.path_params['id'])
    if q.method == 'DELETE': await in_thread(delete_look, d); return JSONResponse({})
    a = (await body(q)).get('name'); return JSONResponse(await in_thread(rename_look, d, a))
async def add_examples(q):
    d = own_look(q.path_params['id']); _, L = await files(q, 20); v = [(a, await x.read()) for a, x in L]
    def make():
        with write_lock: b = read(d/'info.json'); write_examples(d, b, v); compute_look(d, b)
        return look_json(d, False)
    return JSONResponse(await in_thread(make))
async def delete_example(q):
    d, n = own_look(q.path_params['id']), q.path_params['n']
    def make():
        with write_lock:
            b = read(d/'info.json')
            if n not in b['examples']: raise ApiError(404, 'Example not found.')
            if len(b['examples']) == 1: raise ApiError(400, 'A look needs at least one example.')
            b['examples'].remove(n); compute_look(d, b); (d/f'{n}.jpg').unlink(missing_ok=True)
        return look_json(d, False)
    return JSONResponse(await in_thread(make))
async def photos_route(q):
    if q.method == 'POST':
        _, L = await files(q, 60); s, bad = [], []
        for a, x in L:
            try: s.append(await in_thread(add_photo, a, await x.read()))
            except OpenFailed as e: bad.append((a, str(e)))
        if not s: raise ApiError(400, bad[0][1])
        return JSONResponse(s, headers={'X-Skipped': str(len(bad))})
    return JSONResponse([photo_json(p.parent) for p in sorted((p for p in PHOTOS.glob('*/info.json') if not p.parent.name.startswith('.')), key=lambda p: -read(p)['time'])])
def remove_photo(d):
    with photo_lock: g = d.with_name('.'+d.name); os.rename(d, g)
    forget(d.name, g)
def forget(k, g): shutil.rmtree(g, ignore_errors=True); cache.pop((k, 'analysis'), None); delete_photo_outputs(k); [previews.pop(x, None) for x in photo_previews.pop(k, ())]
async def delete_photo(q): await in_thread(remove_photo, folder(PHOTOS, q.path_params['id'], 'Photo')); return JSONResponse({})
async def receive(q, path):
    """Writes the body of the request straight to the disk, so that a large video does not fill the memory. -> hash"""
    n, h = 0, hashlib.sha256(); check_size(int(q.headers.get('content-length') or 0))
    with open(path, 'wb') as f:
        async for x in q.stream():
            n += len(x); h.update(x); f.write(x)
            if n > MAX_VIDEO: check_size(n)
    if not n: raise ApiError(400, 'This file is empty.')
    return h.hexdigest()
def check_size(n):
    if n > MAX_VIDEO: raise ApiError(413, f'A video cannot be larger than {MAX_VIDEO//10**9} GB.')
    ensure_space(n)
async def room(q): check_size(int(q.query_params.get('size') or 0) if (q.query_params.get('size') or '0').isdigit() else 0); return JSONResponse({})      # asked before a large upload starts
def list_videos(): return [video_json(d) for d in sorted((p.parent for p in VIDEOS.glob('[!.]*/info.json')), key=lambda d: -read(d/'info.json')['time'])]
async def videos_route(q):
    if q.method == 'GET': return JSONResponse(await in_thread(list_videos))
    name = q.query_params.get('name') or 'video.mp4'; g = VIDEOS/f'.{secrets.token_hex(6)}'; g.mkdir()
    try: h = await receive(q, g/f'original.{re.sub(r"[^a-z0-9]", "", Path(name).suffix.lower())[:5] or "mp4"}'); return JSONResponse(await in_thread(add_video, g, name, h))
    except ClientDisconnect: shutil.rmtree(g, ignore_errors=True); return Response()
    except BaseException: shutil.rmtree(g, ignore_errors=True); raise
async def one_video(q):
    d = folder(VIDEOS, q.path_params['id'], 'Video')
    if q.method == 'DELETE': await in_thread(remove_video, d); return JSONResponse({})
    if q.method == 'POST': make_clip(d, read(d/'info.json'), again=True)
    return JSONResponse(await in_thread(video_json, d))
async def example_frames(q):
    """An example video becomes a few pictures; the interface shows them like photos and sends the ones the user keeps."""
    with tempfile.TemporaryDirectory(prefix='.frames-', dir=V, ignore_cleanup_errors=True) as g:
        f = Path(g)/'video'
        try: await receive(q, f)
        except ClientDisconnect: return Response()
        L = await in_thread(lambda: [base64.b64encode(jpg(f32(x))).decode() for _, x in video.frames(f, video.probe(f), 8, 1280, different=True)])
    return JSONResponse({'frames': L})
async def save_video(q):
    g = await body(q); d = folder(VIDEOS, g.get('photo'), 'Video'); tk = g.get('look'); tk and find_look(tk); r = make_recipe(g.get('recipe') if isinstance(g.get('recipe'), dict) else None); i = secrets.token_hex(8)
    remember(jobs, i, {'status': 'running', 'progress': 0, 'left': None, 'results': [], 'error': None, '_k': [secrets.token_hex(8)], '_video': d.name, '_stop': False}, 30); await in_thread(write_taste, d.name, tk, r); save_worker.submit(run_video, i, d, tk, r); return JSONResponse({'job': i})
async def get_options(q): g = await body(q); return JSONResponse(await in_thread(options, g.get('photo'), g.get('look')))
async def get_covers(q): g = await body(q); return JSONResponse(await in_thread(covers, g.get('photo')))
async def get_lut(q): g = await body(q); return Response(await in_thread(lut_bytes, g.get('photo'), g.get('look'), make_recipe(g.get('recipe') if isinstance(g.get('recipe'), dict) else None)), media_type='application/octet-stream')
async def say(q):
    g = await body(q); r, y, a = parse(str(g.get('text') or ''), make_recipe(g.get('recipe') if isinstance(g.get('recipe'), dict) else None)); return JSONResponse({'recipe': r, 'reply': y, 'understood': a})
async def save_route(q):
    g = await body(q); r = make_recipe(g.get('recipe') if isinstance(g.get('recipe'), dict) else None); s = await in_thread(save, g.get('photo'), g.get('look'), r); await in_thread(write_taste, g['photo'], g.get('look'), r); await in_thread(clean_outputs); return JSONResponse({'url': s['url'], 'name': s['name']})
async def start_batch(q):
    g = await body(q); fl = g.get('photos')
    if not isinstance(fl, list) or not 1 <= len(fl) <= 2000: raise ApiError(400, 'Select between 1 and 2000 photos.')
    [folder(PHOTOS, f, 'Photo') for f in fl]; tk = g.get('look'); tk and find_look(tk); i = secrets.token_hex(8); remember(jobs, i, {'status': 'running', 'completed': 0, 'total': len(fl), 'zip': None, 'results': [], 'skipped': [], 'error': None, '_k': []}, 30); worker.submit(run_batch, i, fl, tk, make_recipe(g.get('recipe') if isinstance(g.get('recipe'), dict) else None)); return JSONResponse({'job': i})
async def job_status(q):
    j = jobs.get(q.path_params['id'])
    if not j: raise ApiError(404, 'Job not found.')
    if q.method == 'DELETE': j['_stop'] = True
    return JSONResponse({a: b for a, b in j.items() if a[0] != '_'})
KEEP = {'Cache-Control': 'private, max-age=31536000, immutable'}
async def get_file(q):
    t, k, a = q.path_params['kind'], q.path_params['id'], q.path_params['name']; d = folder(PHOTOS, k, 'Photo') if t == 'photo' else folder(VIDEOS, k, 'Video') if t == 'video' else find_look(k)[0] if t == 'look' else None
    if d is None or not re.fullmatch(r'raw\.jpg|corrected\.jpg|thumb\.jpg' if t == 'photo' else r'raw\.jpg|corrected\.jpg|thumb\.jpg|preview\.mp4' if t == 'video' else r'cover\.jpg|\d{1,4}\.jpg', a) or not (d/a).exists(): raise ApiError(404, 'File not found.')
    return FileResponse(d/a, headers=KEEP)
async def get_preview(q):
    r = previews.get(q.path_params['k'])
    if r is None: raise ApiError(404, 'The preview has expired, reload the page.')
    return Response(r, media_type='image/jpeg', headers=KEEP)
async def get_output(q):
    k, u = q.path_params['name'].rsplit('.', 1) if '.' in q.path_params['name'] else ('', ''); p = OUTPUT/f'{k}.zip' if u == 'zip' else OUTPUT/k/('video.mp4' if u == 'mp4' else 'photo.jpg')
    if not re.fullmatch(r'[0-9a-f]{16}', k) or u not in ('jpg', 'zip', 'mp4') or not p.exists(): raise ApiError(404, 'File not found.')
    return FileResponse(p, filename='photos.zip' if u == 'zip' else read(OUTPUT/k/'info.json')['name'], headers={'Cache-Control': 'private, no-store'}, content_disposition_type='inline' if q.query_params.get('show') else 'attachment')
def error_reply(q, e):
    if isinstance(e, ApiError): return JSONResponse({'error': e.m}, e.code)
    if isinstance(e, OpenFailed): return JSONResponse({'error': str(e)}, 400)
    if isinstance(e, HTTPException): return JSONResponse({'error': 'Page not found.' if e.status_code == 404 else 'The request was not accepted.'}, e.status_code)
    return JSONResponse({'error': 'Something unexpected happened. Try again.'}, 500)
class Guard:
    """Access check and security headers for every request."""
    HEAD = [(b'content-security-policy', b"default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"), (b'x-content-type-options', b'nosniff'), (b'referrer-policy', b'no-referrer'), (b'cross-origin-resource-policy', b'same-origin')]
    def __init__(s, u): s.u = u
    async def __call__(s, k, receive, send):
        if k['type'] != 'http': return await s.u(k, receive, send)
        if gate.block(k['method'], {a.decode('latin1').lower(): b.decode('latin1') for a, b in k['headers']}): return await JSONResponse({'error': 'No access from this address.'}, 403)(k, receive, send)
        async def secured(m):
            if m['type'] == 'http.response.start': m['headers'] = list(m['headers'])+s.HEAD+([] if any(a == b'cache-control' for a, _ in m['headers']) else [(b'cache-control', b'no-cache')])
            await send(m)
        await s.u(k, receive, secured)
@asynccontextmanager
async def lifespan(_):
    yield
    for j in [*clips.values(), *jobs.values()]: j['stop'] = j['_stop'] = True      # a video that is still being written must not keep the app open
    [w.shutdown(wait=False, cancel_futures=True) for w in (clip_worker, save_worker)]; video.stop_all()
gate = Gate(PORT); G, P, D, PA = ['GET'], ['POST'], ['DELETE'], ['PATCH']
app = Guard(Starlette(lifespan=lifespan, routes=[Route('/api/status', status), Route('/api/looks', looks_route, methods=G+P), Route('/api/looks/{id}', edit_look, methods=D+PA), Route('/api/looks/{id}/examples', add_examples, methods=P), Route('/api/looks/{id}/examples/{n:int}', delete_example, methods=D), Route('/api/photos', photos_route, methods=G+P), Route('/api/photos/{id}', delete_photo, methods=D), Route('/api/room', room), Route('/api/videos', videos_route, methods=G+P), Route('/api/videos/{id}', one_video, methods=G+P+D), Route('/api/frames', example_frames, methods=P), Route('/api/options', get_options, methods=P), Route('/api/covers', get_covers, methods=P), Route('/api/lut', get_lut, methods=P), Route('/api/say', say, methods=P), Route('/api/save', save_route, methods=P), Route('/api/save-video', save_video, methods=P), Route('/api/batch', start_batch, methods=P), Route('/api/job/{id}', job_status, methods=G+D), Route('/api/file/{kind}/{id}/{name}', get_file), Route('/api/preview/{k}.jpg', get_preview), Route('/api/output/{name}', get_output), Route('/video', lambda q: FileResponse(B/'web'/'index.html')), Mount('/', StaticFiles(directory=B/'web', html=True))], exception_handlers={ApiError: error_reply, OpenFailed: error_reply, HTTPException: error_reply, Exception: error_reply}))
if __name__ == '__main__':
    import socket, uvicorn
    y = socket.socket(); y.setsockopt(socket.SOL_SOCKET, getattr(socket, 'SO_EXCLUSIVEADDRUSE', socket.SO_REUSEADDR), 1)      # on Windows REUSEADDR gives the same port to two apps
    try: y.bind(('127.0.0.1', PORT)); y.listen(256)
    except OSError: sys.exit(f'The app is already running: http://127.0.0.1:{PORT}' if is_running(PORT) else f'{PORT} is used by another program. Set COLOR_GRADING_PORT=8140 and try again.')
    # The port is ours, so it is safe to clean up leftovers.
    clean_interrupted()
    print(f'Ready: http://127.0.0.1:{PORT}'+(f'  From your phone: {gate.phone}' if gate.phone else ''), flush=True)
    if '--open' in sys.argv: threading.Timer(.5, webbrowser.open, (f'http://127.0.0.1:{PORT}',)).start()
    uvicorn.Server(uvicorn.Config(app, log_level='warning', proxy_headers=False, server_header=False)).run(sockets=[y])
