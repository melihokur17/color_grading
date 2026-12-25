"""Engine: opens the photo, corrects its light, extracts the look from example photos, reduces the recipe to a single 33^3 LUT, saves at full size.
The photo itself is never redrawn. Preview (browser) and saving apply the same steps: app/API.md."""
import io, os, sys, threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import cv2, numpy as np, torch, torch.nn.functional as F
from PIL import Image, ImageCms, ImageOps
import pillow_heif
from core import *
from raw import is_raw, jpeg_inside, develop_raw
from look_net import LookNet
import light_net as I
pillow_heif.register_heif_opener(); Image.MAX_IMAGE_PIXELS = 200_000_000; torch.set_num_threads(min(6, os.cpu_count() or 4))
SRGB = ImageCms.createProfile('sRGB'); SRGB_BYTES = ImageCms.ImageCmsProfile(SRGB).tobytes()
OK17 = oklab(grid(17))
DEFAULT = {'option': 0, 'strength': 1., 'correction': 1., 'warmth': 0., 'tint': 0., 'brightness': 0., 'contrast': 0., 'vibrance': 0., 'fade': 0., 'skin': 1., 'grain': 0., 'vignette': 0.}
LIMIT = {'strength': (0, 1.5), 'correction': (0, 1), 'skin': (0, 1), 'fade': (0, 1), 'grain': (0, 1), 'vignette': (0, 1)}
class OpenFailed(Exception): pass

def make_recipe(r=None):
    """Cleans an incoming recipe: unknown fields are dropped, missing ones get the default, values are limited."""
    c = dict(DEFAULT)
    for k, v in (r or {}).items():
        if k not in c or isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or abs(v) == float('inf'): continue
        c[k] = min(2, max(0, int(v))) if k == 'option' else float(min(LIMIT.get(k, (-1, 1))[1], max(LIMIT.get(k, (-1, 1))[0], v)))
    return c

Image.init(); KINDS = [t for t in ('JPEG', 'PNG', 'WEBP', 'HEIF', 'AVIF', 'TIFF', 'BMP', 'GIF') if t in Image.OPEN]; MAX_MP = 100
P3 = np.array([[1.2249401, -.2249402, 0], [-.0420569, 1.0420571, 0], [-.0196376, -.0786361, 1.0982735]], np.float32)      # Display P3 -> sRGB, in linear light
def load_image(source, limit=None):
    """File path or bytes -> (HxWx3 uint8 sRGB, exif bytes). Orientation and color profile are already applied."""
    b = source if isinstance(source, (bytes, bytearray)) else Path(source).read_bytes()
    if is_raw(b):
        preview = jpeg_inside(b)
        if preview is None:
            try: rgb, exif = develop_raw(b, MAX_MP)
            except Exception as e: raise OpenFailed('This RAW file could not be developed. Save it as a JPG first, then add that.') from e
            return (shrink(rgb, limit) if limit else rgb), exif
        b = preview
    try: im = Image.open(io.BytesIO(b), formats=KINDS)
    except Exception as e: raise OpenFailed('This file could not be opened as a photo.') from e
    w, h = im.size
    if w*h > MAX_MP*1e6 or max(w, h) > 60000: raise OpenFailed(f'This photo is too large. The limit is {MAX_MP} megapixels.')
    if min(w, h) < 16: raise OpenFailed('This photo is too small.')
    if max(w, h) > 30*min(w, h): raise OpenFailed('This image is too narrow to use as a photo.')
    try:
        if limit and im.format in ('JPEG', 'MPO'): im.draft('RGB', (limit, limit))
        ex = im.getexif(); icc = im.info.get('icc_profile'); nclx = im.info.get('nclx_profile') or {}; im.load(); im = ImageOps.exif_transpose(im)
        if im.mode.startswith('I;16') or im.mode == 'I': im = Image.fromarray((np.asarray(im).astype(np.float32)/257).clip(0, 255).astype(np.uint8))
        if im.mode == 'F': x = np.nan_to_num(np.asarray(im)); im = Image.fromarray((x/max(1e-9, float(x.max()) if x.max() > 1 else 1)*255).clip(0, 255).astype(np.uint8))
        if im.mode in ('RGBA', 'LA', 'PA') or 'transparency' in im.info: im = im.convert('RGBA'); z = Image.new('RGBA', im.size, 'white'); z.alpha_composite(im); im = z.convert('RGB')
        elif im.mode in ('P', '1', 'YCbCr', 'HSV'): im = im.convert('RGB')
        if icc:
            try:
                pr = ImageCms.ImageCmsProfile(io.BytesIO(icc))
                if 'srgb' not in ImageCms.getProfileDescription(pr).lower(): im = ImageCms.profileToProfile(im, pr, SRGB, outputMode='RGB', renderingIntent=1)
            except Exception: pass
        im = im.convert('RGB')
        if not icc and nclx.get('color_primaries') == 12: im = Image.fromarray((np.clip(gamma(np.clip(linear(f32(np.asarray(im)))@P3.T, 0, 1)), 0, 1)*255+.5).astype(np.uint8))
    except Exception as e: raise OpenFailed('This file could not be opened as a photo.') from e
    if limit and max(im.size) > limit: o = limit/max(im.size); im = im.resize((max(1, round(im.width*o)), max(1, round(im.height*o))), Image.LANCZOS)
    for k in (0x0112, 0x0201, 0x0202): ex.pop(k, None) if k in ex else None
    try: ex = ex.tobytes()
    except Exception: ex = b''
    return np.asarray(im), ex if len(ex) < 60000 else b''
def shrink(im, long):
    s = long/max(im.shape[:2]); return im if s >= 1 else cv2.resize(im, (max(1, round(im.shape[1]*s)), max(1, round(im.shape[0]*s))), interpolation=cv2.INTER_AREA)
def f32(im): return im.astype(np.float32)/255
def tiny(im, n=64): return torch.from_numpy(oklab(cv2.resize(f32(im), (n, n), interpolation=cv2.INTER_AREA))).permute(2, 0, 1)

def _guided(g, r, eps):
    """Coefficients of edge-preserving smoothing (guided filter): base = a*g+b."""
    b = lambda x: cv2.blur(x, (r, r), borderType=cv2.BORDER_REFLECT); m = b(g); v = b(g*g)-m*m; a = v/(v+eps); return b(a), b(m*(1-a))

def local(r, T, gu):
    """Local shadow lifting: r image, T smoothed base lightness. Only dark areas are raised; detail and color ratios are kept."""
    u = np.clip(T/.62, 0, 1); k = (1+gu*(1-u*u*(3-2*u))*np.clip(T/.06, 0, 1)**.5)[..., None]; y = r*k/(1+(k-1)*r*r); return np.clip(y+.16*gu*(y-.42)*4*y*(1-y), 0, 1)      # a little contrast at the end, so that lifted shadows do not look flat

SKIN_CAP = .19
def settle(A):
    """Shapes the look found by the model so that it is pleasing (rules from the blind test): a weak look gets a bit stronger, extreme darkening and
    tinting of bright whites are limited. A: [h,17,17,17,3] Oklab residual."""
    sid = float(np.linalg.norm(A[0], axis=-1).mean()); d = A.reshape(len(A), -1, 3)*np.float32(np.interp(sid, [.06, .12, .20], [1.4, 1.12, 1.0])); L = OK17[:, 0]; C = np.hypot(OK17[:, 1], OK17[:, 2]); ss = lambda a, b, x: (lambda u: u*u*(3-2*u))(np.clip((x-a)/(b-a), 0, 1))
    neg = np.minimum(d[..., 0], 0); d[..., 0] += -.13*np.tanh(-neg/.13)-neg
    white = ss(.62, 1., L)*np.exp(-(C/.05)**2); d[..., 1:] *= (1-.5*white)[None, :, None]; d[..., 0] *= (1-.55*ss(.88, 1., L))[None]; return d.reshape(A.shape).astype(np.float32)

class Engine:
    def __init__(s, look='look.pt', light='light.pt'):
        s.lock = threading.Lock(); d = torch.load(ROOT/'models'/look, weights_only=True); d = d.get('model', d); s.net = LookNet(d['basis'], heads=d['out.weight'].shape[0]//d['basis'].shape[0], d=d['inp.weight'].shape[0]); s.net.load_state_dict(d); s.net.eval()
        s.light = I.LightNet(); s.light.load_state_dict(torch.load(ROOT/'models'/light, weights_only=True)); s.light.eval()
    # ---- light
    @torch.inference_mode()
    def analyze(s, im):
        """Studies the photo once: light setting, local shadow map, skin clusters. The resulting dict can be stored."""
        k = shrink(im, 1280)
        with s.lock: yz = find_faces(k)
        kf = f32(k); K = skin_clusters(kf, yz); z = tiny(k); t = s.light(torch.stack([z, z.flip(2)])).mean(0, keepdim=True); t[:, 1] *= .75 if t[0, 1] > 0 else .5; t[:, 1:3] *= float(np.clip((z[1:].norm(dim=0).mean()-.004)/.006, 0, 1)); g = s._light_lut(t)      # a black and white photo does not get colored; warm light (sunset, lamp) is usually wanted, so it is cooled only a little
        kk = f32(shrink(im, 512)); y = np.clip(apply_lut(kk, g)@LUMA, 0, 1); a, b = _guided(y, max(9, int(max(y.shape)*.07)|1), .006); base = a*y+b
        # How much to lift the shadows? A bit if dark and bright are together (backlight); if a face is dark, until the face is bright enough to read.
        kr, ay = float((base < .30).mean()), float((base > .62).mean()); strength = .45*min(1, kr/.35)*min(1, ay/.25); r = apply_lut(kk, g); o = kk.shape[0]/k.shape[0]
        by = [(f[2]*f[3], int((f[1]+.15*f[3])*o), int((f[1]+.8*f[3])*o)+1, int((f[0]+.2*f[2])*o), int((f[0]+.8*f[2])*o)+1) for f in yz if f[2]*f[3] > .0008*k.shape[0]*k.shape[1]] if K else []; by = sorted((max(0, y0), y1, max(0, x0), x1, take) for take, y0, y1, x0, x1 in by)
        if by:
            area = np.sqrt([q[4] for q in by]); measure = lambda u: float(np.average([np.median(local(r[q[0]:q[1], q[2]:q[3]], base[q[0]:q[1], q[2]:q[3]], u)@LUMA) for q in by], weights=area)); night = float(np.clip((.34-y.mean())/.16, 0, 1)); target = .47-.13*night; yb = float(np.clip((max(q[4] for q in by)/(k.shape[0]*k.shape[1])-.001)/.012, 0, 1)); top = (.55+.8*yb)*(1-.5*night)
            for u in np.arange(strength, top+.01, .15):
                strength = float(u)
                if measure(u) >= target: break
        return {'light': t[0].numpy(), 'a': a.astype(np.float16), 'b': b.astype(np.float16), 'shadow': np.float32(strength), 'skin_m': np.array([m for m, _ in K], np.float32).reshape(-1, 3), 'skin_s': np.array([S for _, S in K], np.float32).reshape(-1, 3, 3), 'faces': len(yz), 'size': np.array(im.shape[:2])}
    def _light_lut(s, t):
        o = I.correct(torch.from_numpy(GRID33)[None], t if torch.is_tensor(t) else torch.from_numpy(np.asarray(t, np.float32))[None])[0].numpy(); return fit_gamut(o).reshape(33, 33, 33, 3)
    def corrected(s, im, c, g=None, rows=(0, None), full=None):
        """im: float sRGB piece, rows: row range in the full image, full: full size (h, w)."""
        h, w = full or im.shape[:2]; y0, y1 = rows[0], rows[1] or h; r = apply_lut(im, s._light_lut(c['light']) if g is None else g); gu = float(c['shadow'])
        if gu < .02: return r
        def enlarge(m):
            m = m.astype(np.float32); M = np.array([[m.shape[1]/w, 0, .5*m.shape[1]/w-.5], [0, m.shape[0]/h, (y0+.5)*m.shape[0]/h-.5]], np.float32); return cv2.warpAffine(m, M, (w, y1-y0), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
        T = np.clip(enlarge(c['a'])*(r@LUMA)+enlarge(c['b']), 0, 1); return local(r, T, gu)
    # ---- look
    @torch.inference_mode()
    def extract_look(s, examples, edit=True):
        """examples: list of uint8 images -> {'residual': [3,17,17,17,3] Oklab residual, 'spread': distance of the examples from each other}"""
        o = torch.stack([tiny(shrink(x, 1280)) for x in examples])[None]; m = torch.ones(1, o.shape[1], dtype=torch.bool); A = s.net.residual(s.net(o, m)[0]); spread = 0.
        if o.shape[1] > 1: t = s.net.residual(s.net(o[0][:, None], torch.ones(o.shape[1], 1, dtype=torch.bool))[:, 0]).flatten(1, 3); spread = float((t-t.mean(0)).norm(dim=-1).mean())
        return {'residual': settle(A.numpy().astype(np.float32).copy()) if edit else A.numpy().astype(np.float32), 'spread': spread}
    def get_lut(s, residual, r, c=None):
        """Reduces the recipe to a single LUT: [r][g][b][3]. residual: [17,17,17,3] or None."""
        o = OK33.copy(); K = list(zip(c['skin_m'], c['skin_s'])) if c is not None else []; tw = skin_weight(OK33, K)
        if residual is not None and r['strength'] > 0:
            d = F.interpolate(torch.from_numpy(np.ascontiguousarray(residual)).permute(3, 0, 1, 2)[None], size=(33, 33, 33), mode='trilinear', align_corners=True)[0].permute(1, 2, 3, 0).reshape(-1, 3).numpy()*r['strength']
            if r['skin'] > 0 and K:
                # Skin: hue and saturation changes are reduced, lightness changes a little. For a black and white look protection turns off, otherwise faces would stay in color.
                C0, C1 = np.hypot(OK33[:, 1], OK33[:, 2]), np.hypot(OK33[:, 1]+d[:, 1], OK33[:, 2]+d[:, 2]); ka = float(C1[C0 > .06].mean()/C0[C0 > .06].mean()); on = float(np.clip((ka-.22)/.25, 0, 1)); p = (tw*r['skin']*on)[:, None]; d = d*np.concatenate([1-p*np.where(d[:, :1] < 0, .5, .25), 1-p*.74, 1-p*.74], 1).astype(np.float32)
                # Skin that gets darker with the same amount of color looks more orange: saturation (color/lightness) must not grow because of darkening. Skin that is already very orange calms down a bit; very saturated colors like the red of a flag do not count as skin.
                y = o+d; L0, L1 = np.maximum(o[:, 0], .05), np.maximum(y[:, 0], .05); S0, S1 = C0/L0, np.maximum(np.hypot(y[:, 1], y[:, 2])/L1, 1e-4); S2 = np.maximum(np.minimum(S1, S0), S1*np.minimum(1, L1/L0)); S2 = S2-np.maximum(S2-SKIN_CAP, 0)*.55*np.clip((.36-S2)/.10, 0, 1)
                d[:, 1:] += y[:, 1:]*(p*((S2/S1)[:, None]-1)).astype(np.float32)
            o = o+d
        if r['warmth'] or r['tint']:
            o[:, 0] = np.clip(o[:, 0], 0, 1.05); a, t = .30*r['warmth'], .16*r['tint']; l = np.maximum(oklab_to_linear(o), 0)*np.exp(np.array([a+t*.6, -t, -a+t*.6], np.float32)); n = np.cbrt(l@M1.T)@M2.T; o = np.concatenate([o[:, :1], n[:, 1:]*(o[:, :1]/np.maximum(n[:, :1], 1e-3))], 1).astype(np.float32)
        L = np.clip(o[:, 0], 0, 1.05)
        if r['brightness']: L = np.maximum(L, 1e-5)**np.exp(-.62*r['brightness'])
        if r['contrast']: L = L+(.85 if r['contrast'] > 0 else .55)*r['contrast']*(L-.52)*4*np.clip(L, 0, 1)*(1-np.clip(L, 0, 1))
        if r['fade']: L = .20*r['fade']+(1-.23*r['fade'])*L; o[:, 1:] *= 1-.18*r['fade']
        if r['vibrance']: C = np.hypot(o[:, 1], o[:, 2]); k = r['vibrance']; o[:, 1:] *= np.exp((.75 if k > 0 else 1.3)*k*(1-.55*np.clip(C/.22, 0, 1)*(k > 0))*(1-.45*tw*(k > 0)))[:, None]
        if r['vibrance'] <= -.97: o[:, 1:] *= 0
        o[:, 0] = L; return fit_gamut(o.astype(np.float32)).reshape(33, 33, 33, 3)
    # ---- saving at full size
    def process(s, im, c, residual, r, seed=0):
        """im: full-size uint8 -> uint8. Strip by strip to save memory; the steps have the same order as in the preview."""
        h, w = im.shape[:2]; bm = max(h, w); g = s._light_lut(c['light']); L = s.get_lut(residual, r, c); out = np.empty_like(im); ds = max(64, 1_000_000//w); uv = (np.arange(w, dtype=np.float32)+.5)/w-.5
        if r['grain'] > 0:
            sc = min(1, 1400/bm); gh, gw = max(2, round(h*sc)), max(2, round(w*sc)); G = np.random.default_rng(seed).standard_normal((gh, gw), np.float32); G = G if sc == 1 else cv2.resize(G, (w, h), interpolation=cv2.INTER_CUBIC); G /= G.std()
        def strip(y):
            e = min(h, y+ds); rs = np.random.default_rng((seed, y)); x = f32(im[y:e]); d = r['correction']
            if d > 0: x = x*(1-d)+s.corrected(x, c, g, (y, e), (h, w))*d
            x = apply_lut(x, L)
            if r['vignette'] > 0: vv = (np.arange(y, e, dtype=np.float32)+.5)/h-.5; dd = np.sqrt((uv*w/bm)[None]**2+(vv*h/bm)[:, None]**2)/.7071; u = np.clip((dd-.35)/.7, 0, 1); x = x*(1-.55*r['vignette']*u*u*(3-2*u))[..., None]
            if r['grain'] > 0: x = x+(G[y:e]*.09*r['grain']*(1-np.abs(2*(x@LUMA)-1)*.6))[..., None]
            # Rounding with fine noise: no banding in the sky.
            out[y:e] = np.clip(x*255+rs.random(x.shape, np.float32), 0, 255).astype(np.uint8)
        with ThreadPoolExecutor(4) as p: list(p.map(strip, range(0, h, ds)))
        return out
def save_image(im, path, exif=b'', quality=95):
    k = {'exif': exif} if exif else {}; g = str(path)+'.part'; Image.fromarray(im).save(g, 'JPEG', quality=quality, subsampling=0, icc_profile=SRGB_BYTES, optimize=False, **k); os.replace(g, path)
