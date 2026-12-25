"""Video: recognizing the file, picking frames, a small copy for the preview, saving at full size.
ffmpeg (comes with the imageio-ffmpeg package) opens and writes the files. The color is ours: ONE table for the whole video, so the picture never flickers."""
import os, re, shutil, subprocess, sys, tempfile, threading, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import cv2, numpy as np
from core import LUMA, M1, apply_lut, gamma, grid, oklab
from engine import OpenFailed, f32, local, shrink
from imageio_ffmpeg import get_ffmpeg_exe

ENDINGS = {'.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.3gp', '.3g2', '.mts', '.m2ts', '.ts', '.mpg', '.mpeg', '.wmv', '.flv', '.ogv'}
# Only real video files: a playlist dressed up as a video must not make ffmpeg open other files or addresses.
SAFE = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg,flv,asf,ogg']
QUIET = {'creationflags': 0x08004000} if os.name == 'nt' else {}      # Windows: no console window, lower priority
class Stopped(Exception): pass

def is_video(name, kind=''): return (kind or '').startswith('video/') or Path(name or '').suffix.lower() in ENDINGS
def _command(*a): return [*(['nice', '-n', '5'] if os.name != 'nt' and shutil.which('nice') else []), get_ffmpeg_exe(), '-hide_banner', '-nostdin', *map(str, a)]

# ---- recognizing the file
def probe(path):
    """-> {'width', 'height' (as shown on the screen), 'duration', 'fps', 'before': filters that bring any video to plain RGB, 'hdr', 'audio', 'copy_audio'}"""
    t = subprocess.run(_command(*SAFE, '-i', path), capture_output=True, stdin=subprocess.DEVNULL, timeout=60, **QUIET).stderr.decode('utf-8', 'replace')
    v = next((x for x in re.findall(r'Stream #[^\n]*?: Video: [^\n]*(?:\n(?!\s*Stream)[^\n]*)*', t) if '(attached pic)' not in x), None); size = v and re.search(r', (\d{2,5})x(\d{2,5})', v)
    if not size: raise OpenFailed('This file could not be opened as a video.')
    w, h = map(int, size.groups()); line = v.split('\n')[0]; color = re.search(r'Video: \w+[^,]*(?:\([^)]*\))*, \w+\(([^)]*)\)', line); tags = color[1] if color else ''
    if min(w, h) < 32 or max(w, h) > 8192: raise OpenFailed('Videos between 32 and 8192 pixels can be opened.')
    hdr = 'hlg' if 'arib-std-b67' in tags else 'pq' if 'smpte2084' in tags else None
    # Files without a label: large pictures use the HD formula, small ones the old television formula.
    matrix = 'bt2020' if 'bt2020' in tags else 'bt709' if 'bt709' in tags else 'bt601' if re.search(r'bt470bg|smpte170m|bt601', tags) else 'bt709' if min(w, h) >= 720 else 'bt601'
    before = [f'scale=in_color_matrix={matrix}:out_range=pc:flags=bicubic+accurate_rnd+full_chroma_int+full_chroma_inp', 'format=gbrp12le']
    if re.search(r'top first|bottom first|top coded|bottom coded', line): before.insert(0, 'bwdif=deint=interlaced')
    sar = re.search(r'SAR (\d+):(\d+)', line); sar = int(sar[1])/max(1, int(sar[2])) if sar else 1
    stretched = sar > 0 and abs(sar-1) > .004; w = round(w*sar) if stretched else w      # pixels that are not square
    turn = re.search(r'rotation of (-?[\d.]+) degrees', v)
    if turn and round(abs(float(turn[1]))) % 180 == 90: w, h = h, w      # ffmpeg turns the picture by itself
    fps = re.search(r'([\d.]+k?) fps', line) or re.search(r'([\d.]+k?) tbr', line); fps = float(fps[1].replace('k', 'e3')) if fps else 30.; fps = fps if 1 <= fps <= 480 else 30.
    d = re.search(r'Duration: (\d+):(\d+):([\d.]+)', t); d = int(d[1])*3600+int(d[2])*60+float(d[3]) if d else 0.
    if d <= 0: d = _measure(path)
    a = re.search(r'Stream #[^\n]*?: Audio: (\w+)', t)
    return {'width': w//2*2, 'height': h//2*2, 'duration': round(d, 3), 'fps': fps, 'before': ','.join(before), 'stretched': stretched, 'hdr': hdr, 'audio': bool(a), 'copy_audio': bool(a) and a[1] in ('aac', 'mp3', 'ac3', 'eac3', 'alac')}
def _measure(path):
    """Recordings from a browser do not say how long they are: they are read once from start to end."""
    t = subprocess.run(_command(*SAFE, '-i', path, '-map', '0:V:0', '-c', 'copy', '-f', 'null', '-'), capture_output=True, stdin=subprocess.DEVNULL, timeout=600, **QUIET).stderr.decode('utf-8', 'replace'); m = re.findall(r'time=(\d+):(\d+):([\d.]+)', t)
    if not m: raise OpenFailed('This file could not be opened as a video.')
    return int(m[-1][0])*3600+int(m[-1][1])*60+float(m[-1][2])

# ---- HDR (new phones): brought to the range of a normal screen
TO_709 = np.array([[1.6605, -.5876, -.0728], [-.1246, 1.1329, -.0083], [-.0182, -.1006, 1.1187]], np.float32)
def to_sdr(x, kind):
    """x: [..., 3] HDR signal 0..1 (BT.2020) -> sRGB. The part up to white stays as it is, brighter light is rolled off softly."""
    x = np.clip(x, 0, 1).astype(np.float32)
    if kind == 'pq': p = x**(1/78.84375); y = 10000*(np.maximum(p-.8359375, 0)/(18.8515625-18.6875*p))**(1/.1593017578125)
    else: s = np.where(x <= .5, x*x/3, (np.exp((x-.55991073)/.17883277)+.28466892)/12); y = 1000*s*np.maximum(s@np.array([.2627, .678, .0593], np.float32), 1e-6)[..., None]**.2
    y = np.maximum((y/203)@TO_709.T, 0); m = np.maximum(y.max(-1, keepdims=True), 1e-6); k = .6; z = np.where(m <= k, m, k+(1-k)*(1-np.exp(-(m-k)/(1-k)*.8))); y = y*z/m
    return np.clip(gamma(np.clip(y, 0, 1)), 0, 1).astype(np.float32)

# ---- the color table of a video
def light(engine, x, c):
    """The light correction of a video as a function of color only: the shadow lift looks at the pixel itself, not at its neighborhood, so that it can go into the table."""
    s = x.shape; y = apply_lut(x.reshape(1, -1, 3).astype(np.float32), engine._light_lut(c['light'])); gu = float(c['shadow'])
    return (local(y, np.clip(y@LUMA, 0, 1), gu) if gu >= .02 else y).reshape(s)
def table(engine, c, residual, r, n=33, hdr=None):
    """Everything except grain and dark corners in one table: [r][g][b][3]."""
    x = grid(n); x = to_sdr(x, hdr) if hdr else x; d = r['correction']; y = x*(1-d)+light(engine, x, c)*d if d > 0 else x
    return np.clip(apply_lut(y[None].astype(np.float32), engine.get_lut(residual, r, c))[0], 0, 1).reshape(n, n, n, 3)
def write_cube(path, t):
    n = len(t); v = t.transpose(2, 1, 0, 3).reshape(-1, 3)      # in the file red changes fastest
    Path(path).write_text(f'LUT_3D_SIZE {n}\n'+'\n'.join('%.6f %.6f %.6f' % tuple(q) for q in v)+'\n')
def analyze(engine, frames):
    """Studies the frames one by one and finds the setting that fits the whole video (the median), so that one odd frame does not spoil it.
    -> the setting, and the number of the frame to show first: near the middle, with a face if there is one"""
    C = [engine.analyze(f) for f in frames]; K = []; first = min(range(len(C)), key=lambda i: (C[i]['faces'] == 0, abs(i-(len(C)-1)/2)))
    for c in sorted(C, key=lambda c: -int(c['faces'])):
        for m, S in zip(c['skin_m'], c['skin_s']):
            if len(K) < 12 and all(np.abs(m-q).max() > .025 for q, _ in K): K.append((m, S))
    return {'light': np.median([c['light'] for c in C], 0).astype(np.float32), 'shadow': np.float32(np.median([c['shadow'] for c in C])), 'skin_m': np.array([m for m, _ in K], np.float32).reshape(-1, 3), 'skin_s': np.array([S for _, S in K], np.float32).reshape(-1, 3, 3), 'faces': max(int(c['faces']) for c in C), 'size': np.array(frames[0].shape[:2])}, first

# ---- frames
def frame(path, info, t, long=1600):
    """The picture at second t as uint8 sRGB; None if there is none."""
    o = min(1, long/max(info['width'], info['height'])); w, h = max(2, round(info['width']*o)), max(2, round(info['height']*o))
    p = subprocess.run(_command('-v', 'error', *SAFE, '-ss', f'{max(0, t):.3f}', '-i', path, '-map', '0:V:0', '-frames:v', 1, '-vf', f'{info["before"]},scale={w}:{h}:flags=area,format=rgb24', '-f', 'rawvideo', 'pipe:1'), capture_output=True, stdin=subprocess.DEVNULL, timeout=120, **QUIET).stdout
    if len(p) < w*h*3: return None
    im = np.frombuffer(p[:w*h*3], np.uint8).reshape(h, w, 3); return (to_sdr(f32(im), info['hdr'])*255+.5).astype(np.uint8) if info['hdr'] else im.copy()
def _blank(im): y = f32(shrink(im, 160))@LUMA; return y.std() < .03 or y.mean() < .035
def frames(path, info, n, long=1600, different=False):
    """At most n frames spread over the video -> [(second, picture)]. Black and empty ones are left out; different=True also leaves out near repeats."""
    d = info['duration']; m = round(n*1.5) if d > 1 else n; T = [d*(i+.5)/m for i in range(m)]
    with ThreadPoolExecutor(4) as p: L = [(t, x) for t, x in zip(T, p.map(lambda t: frame(path, info, t, long), T)) if x is not None]
    if not L: x = frame(path, info, 0, long); L = [(0., x)] if x is not None else []
    if not L: raise OpenFailed('This video could not be read.')
    good = [q for q in L if not _blank(q[1])] or L; out = [good[i] for i in sorted({round(j) for j in np.linspace(0, len(good)-1, min(n, len(good)))})]
    if not different: return out
    kept = []
    for t, x in out:
        z = oklab(f32(cv2.resize(x, (12, 12), interpolation=cv2.INTER_AREA)))
        if all(np.abs(z-q).mean() > .012 for q, _, _ in kept): kept.append((z, t, x))
    return [(t, x) for _, t, x in kept]

# ---- writing
running = set()
def stop_all(): [p.kill() for p in list(running)]      # when the app closes
def _run(args, info, progress, stopped, folder=None):
    """Runs ffmpeg; progress(0..1) is called along the way, stopped() -> True ends it."""
    with tempfile.TemporaryFile() as err:
        p = subprocess.Popen(_command('-v', 'error', '-progress', 'pipe:1', '-stats_period', '0.3', *args), stdout=subprocess.PIPE, stderr=err, stdin=subprocess.DEVNULL, cwd=folder, **QUIET); running.add(p)
        def watch():      # looks by itself: a busy computer may not report progress for seconds
            while p.poll() is None:
                if stopped(): p.kill()
                time.sleep(.2)
        if stopped: threading.Thread(target=watch, daemon=True).start()
        try:
            for s in p.stdout:
                if s.startswith(b'frame=') and s[6:].strip().isdigit() and progress: progress(min(.999, int(s[6:])/max(1, info['duration']*info['fps'])))
            bad = p.wait()
            if stopped and stopped(): raise Stopped()
            if bad: err.seek(0); print('ffmpeg', err.read()[-1500:].decode('utf-8', 'replace'), file=sys.stderr); raise RuntimeError('ffmpeg')
        finally:
            if p.poll() is None: p.kill()
            p.wait(); p.stdout.close(); running.discard(p)
END = 'scale=out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int+full_chroma_inp:sws_dither=a_dither,format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709,sidedata=delete'      # without the last two an HDR video would keep its old label and look wrong in the player
def preview_copy(path, info, out, long=1280, progress=None, stopped=None):
    """A small copy without any grading that every browser can play and that jumps to any second quickly."""
    o = min(1, long/max(info['width'], info['height'])); w, h = max(2, round(info['width']*o/2)*2), max(2, round(info['height']*o/2)*2)
    with tempfile.TemporaryDirectory() as d:
        hdr = ''
        if info['hdr']: write_cube(Path(d)/'sdr.cube', to_sdr(grid(65), info['hdr']).reshape(65, 65, 65, 3)); hdr = 'lut3d=sdr.cube,'
        _run([*SAFE, '-i', Path(path).resolve(), '-map', '0:V:0', '-map', '0:a:0?', '-vf', f'scale={w}:{h}:flags=bilinear,setsar=1,{info["before"]},{hdr}{END}', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', 21, '-g', 15, '-bf', 0, '-fps_mode', 'passthrough', '-c:a', 'aac', '-b:a', '160k', '-ac', 2, '-movflags', '+faststart', '-map_metadata', -1, '-dn', '-sn', '-y', Path(out).resolve()], info, progress, stopped, d)
def save(path, info, out, engine, c, residual, r, progress=None, stopped=None):
    """Full-size saving with the same steps as in the preview. The sound is taken over as it is."""
    w, h = info['width'], info['height']; long = max(w, h); fps = min(60, info['fps'])
    with tempfile.TemporaryDirectory() as d:
        d = Path(d); write_cube(d/'look.cube', table(engine, c, residual, r, 65, info['hdr'])); g = f'[0:V:0]{info["before"]},{f"scale={w}:{h}:flags=bicubic,setsar=1" if info["stretched"] else f"crop={w}:{h}:0:0"},lut3d=look.cube'; extra = []
        if r['vignette'] > 0:
            u, v = np.meshgrid((np.arange(w, dtype=np.float32)+.5)/w-.5, (np.arange(h, dtype=np.float32)+.5)/h-.5); q = np.clip((np.sqrt((u*w/long)**2+(v*h/long)**2)/.7071-.35)/.7, 0, 1); m = 1-.55*r['vignette']*q*q*(3-2*q)
            (d/'corners.png').write_bytes(cv2.imencode('.png', (m*65535+.5).astype(np.uint16))[1].tobytes()); extra += ['-i', 'corners.png']; g += '[a];[1:v]format=gbrp12le[v];[a][v]blend=all_mode=multiply:eof_action=repeat'
        g += ','+END
        if r['grain'] > 0:
            # The same grain on red, green and blue is grain on the brightness only, so one plane is enough. 219: brightness range of a video. 3**.5: how ffmpeg counts the strength. .92 and .76: what is left of it after enlarging and compressing (measured).
            o = min(1, 1400/long); k = max(1, min(100, round(.09*r['grain']*219*3**.5/(.92 if o == 1 else .76))))
            g += f"[b];color=c=0x808080:s={max(2, round(w*o))}x{max(2, round(h*o))}:r={fps:.4f},format=yuv420p,lutyuv=y=128:u=128:v=128,noise=c0s={k}:c0f=t,scale={w}:{h}:flags=bicubic[n];[b]split=3[p][q][s];[q][n]blend=c0_mode=grainmerge:c1_mode=normal:c2_mode=normal:shortest=1[t];[s]lutyuv=y='255*(1-0.6*abs(2*(val-16)/219-1))'[m];[p][t][m]maskedmerge=planes=1"
        top = round(40e6*max(1., w*h*fps/(1920*1080*30))**.7)      # noisy videos must not become endlessly large
        _run([*SAFE, '-i', Path(path).resolve(), *extra, '-filter_complex', g+'[z]', '-map', '[z]', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', 19 if r['grain'] > 0 else 17, '-maxrate', top, '-bufsize', top*2, '-fps_mode', 'passthrough', *(['-c:a', 'copy'] if info['copy_audio'] else ['-c:a', 'aac', '-b:a', '256k']), '-movflags', '+faststart', '-dn', '-sn', '-y', Path(out).resolve()], info, progress, stopped, d)
