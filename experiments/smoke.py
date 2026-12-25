"""Is the install healthy? Starts the app in a temporary folder and uses it once from start to finish. Needs no personal photos: it uses the covers of the built-in looks.
.venv/bin/python experiments/smoke.py"""
import io, json, os, subprocess, sys, tempfile, time, urllib.request; from pathlib import Path
import numpy as np, rawpy; from PIL import Image
print('RAW decoder: LibRaw', rawpy.libraw_version)
K = Path(__file__).resolve().parent.parent; U = 'http://127.0.0.1:8139'; cover = [(K/'app'/'presets'/a/'cover.jpg').read_bytes() for a in ('cinema', 'golden-hour', 'winter')]
def request(path, body=None, kind='application/json'):
    b = None if body is None else body if isinstance(body, bytes) else json.dumps(body).encode(); q = urllib.request.Request(U+path, b, {'x-color-grading': '1', **({'Content-Type': kind} if b else {})})
    with urllib.request.urlopen(q, timeout=90) as y: return y.read(), y.headers
def send(path, files, **field):
    s = 'boundary7f3a'; g = b''.join(f'--{s}\r\nContent-Disposition: form-data; name="{a}"\r\n\r\n{v}\r\n'.encode() for a, v in field.items())+b''.join(f'--{s}\r\nContent-Disposition: form-data; name="files"; filename="{i} ñöć.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'.encode()+d+b'\r\n' for i, d in enumerate(files))
    return json.loads(request(path, g+f'--{s}--\r\n'.encode(), f'multipart/form-data; boundary={s}')[0])
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as g:
    root = Path(g)/'data ñöć'
    keep = ['.git/config', 'photos/.local/notes', 'output/backup.zip', 'output/family/video.mp4',
            'videos/family/preview.part.mp4']
    discard = ['.frames-ab12_cd3/video', 'looks/.123456789abc/temp', 'output/0123456789abcdef.zip',
               'output/fedcba9876543210/video.mp4', 'videos/123456789abc/preview.part.mp4']
    for name in keep + discard:
        (root/name).parent.mkdir(parents=True, exist_ok=True)
        (root/name).write_bytes(b'test')
    t = time.time(); p = subprocess.Popen([sys.executable, str(K/'app'/'server.py')], env={**os.environ, 'COLOR_GRADING_PORT': '8139', 'COLOR_GRADING_DATA': str(root)})
    try:
        while True:
            try: request('/api/status'); break
            except OSError:
                if p.poll() is not None or time.time()-t > 120: sys.exit('The app did not start.')
                time.sleep(.3)
        assert all((root/name).read_bytes() == b'test' for name in keep)
        assert not any((root/name).exists() for name in discard)
        print(f'started in {time.time()-t:.1f} s'); assert 'javascript' in request('/js/main.js')[1]['Content-Type'] and b'<title>Color Grading' in request('/')[0]
        f = send('/api/photos', cover[:1])[0]; print('photo', f['width'], 'x', f['height'], 'faces', f['faces'], f['name']); assert 'ñöć' in f['name']
        T = send('/api/looks', cover[1:], name=''); print('look', T['name'], len(T['examples'])); assert len(T['examples']) == 2
        L = json.loads(request('/api/looks')[0]); assert sum(x['preset'] for x in L) == 12 and any(x['name'] == 'Sunset' for x in L)
        o = json.loads(request('/api/options', {'photo': f['id'], 'look': T['id']})[0]); assert len(o['options']) == 3; r = json.loads(request('/api/say', {'recipe': o['recipe'], 'text': 'a bit warmer'})[0]); assert r['understood']
        assert len(request('/api/lut', {'photo': f['id'], 'look': T['id'], 'recipe': r['recipe']})[0]) == 33**3*4
        s = json.loads(request('/api/save', {'photo': f['id'], 'look': T['id'], 'recipe': r['recipe']})[0]); y = np.asarray(Image.open(io.BytesIO(request(s['url'])[0])).convert('RGB')).astype(float); x = np.asarray(Image.open(io.BytesIO(cover[0])).convert('RGB')).astype(float); assert y.shape == x.shape and np.abs(y-x).mean() > 2; print('save', s['name'], 'mean', y.mean((0, 1)).round(2))
        sys.path.insert(0, str(K/'app')); sys.path.insert(0, str(K/'engine')); import video; m = Path(g)/'clip ñöć.mp4'; subprocess.run([video.get_ffmpeg_exe(), '-v', 'error', '-loop', '1', '-t', '1', '-r', '25', '-i', str(K/'app'/'presets'/'cinema'/'cover.jpg'), '-f', 'lavfi', '-t', '1', '-i', 'sine', '-vf', 'crop=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-c:a', 'aac', str(m)], check=True)
        def until(path, done):
            for _ in range(300):
                z = json.loads(request(path)[0])
                if done(z): return z
                time.sleep(.2)
            sys.exit(f'Took too long: {z}')
        v = json.loads(request('/api/videos?name='+urllib.request.quote(m.name), m.read_bytes(), 'video/mp4')[0]); v = until('/api/videos/'+v['id'], lambda z: z['preview'] or z['error']); assert v['preview'], v; j = json.loads(request('/api/save-video', {'photo': v['id'], 'look': T['id'], 'recipe': {**r['recipe'], 'grain': .3, 'vignette': .3}})[0])['job']
        j = until('/api/job/'+j, lambda z: z['status'] != 'running'); assert j['status'] == 'done', j; w = Path(g)/'saved.mp4'; w.write_bytes(request(j['results'][0]['url'])[0]); n = video.probe(w); assert (n['width'], n['height'], n['audio']) == (v['width'], v['height'], True) and abs(n['duration']-v['duration']) < .1; assert len(json.loads(request('/api/frames?name=a.mp4', m.read_bytes(), 'video/mp4')[0])['frames']) == 1; print('video', j['results'][0]['name'], n['width'], 'x', n['height'], n['duration'], 's')
        from core import find_faces; n = {a.name: len(find_faces(np.asarray(Image.open(a/'cover.jpg').convert('RGB')))) for a in sorted((K/'app'/'presets').iterdir())}; print('face finder works', n)
        assert all((root/name).read_bytes() == b'test' for name in keep)
        print('All good')
    finally: p.terminate(); p.wait(20)
