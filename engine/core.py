"""Color math: Oklab, 3D LUT, fitting into the gamut, light and face tools. Images are sRGB, float32, 0..1."""
from pathlib import Path
import cv2, numpy as np, torch, torch.nn.functional as F
ROOT = Path(__file__).resolve().parent.parent
M1 = np.array([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]], np.float32)
M2 = np.array([[.2104542553, .7936177850, -.0040720468], [1.9779984951, -2.4285922050, .4505937099], [.0259040371, .7827717662, -.8086757660]], np.float32)
I1, I2 = np.linalg.inv(M1).astype(np.float32), np.linalg.inv(M2).astype(np.float32); LUMA = np.array([.2126, .7152, .0722], np.float32)
def linear(x): return np.where(x <= .04045, x/12.92, ((np.maximum(x, 0)+.055)/1.055)**2.4).astype(np.float32)
def gamma(x): return np.where(x <= .0031308, x*12.92, 1.055*np.maximum(x, 1e-9)**(1/2.4)-.055).astype(np.float32)
def oklab(x): return np.cbrt(linear(x)@M1.T)@M2.T
def oklab_to_linear(o): return (o@I2.T)**3@I1.T
def grid(n): g = np.linspace(0, 1, n, dtype=np.float32); return np.stack(np.meshgrid(g, g, g, indexing='ij'), -1).reshape(-1, 3)
GRID33 = grid(33); OK33 = oklab(GRID33)

def apply_lut(im, lut):
    """im: HxWx3 (0..1), lut: [r][g][b][3]. Same trilinear sampling as the drawing in the browser."""
    v = torch.from_numpy(np.ascontiguousarray(lut, np.float32)).permute(3, 0, 1, 2)[None]; g = torch.from_numpy(np.ascontiguousarray(im[..., ::-1])*2-1)[None, None]
    return F.grid_sample(v, g, mode='bilinear', padding_mode='border', align_corners=True)[0, :, 0].permute(1, 2, 0).numpy()

def fit_gamut(o):
    """Oklab -> sRGB. For colors the screen cannot show, lightness and hue are kept and only saturation is reduced."""
    o = o.copy(); o[:, 0] = np.clip(o[:, 0], 0, 1); l = oklab_to_linear(o); outer = ((l < -1e-4) | (l > 1+1e-4)).any(1)
    if outer.any():
        p = o[outer]; a, b = np.zeros(len(p), np.float32), np.ones(len(p), np.float32)
        for _ in range(9):
            m = (a+b)/2; q = p.copy(); q[:, 1:] *= m[:, None]; r = oklab_to_linear(q); good = ((r >= -1e-4) & (r <= 1+1e-4)).all(1); a, b = np.where(good, m, a), np.where(good, b, m)
        # So that it does not hit the limit hard, the top part of the saturation is compressed softly.
        p[:, 1:] *= a[:, None]; o[outer] = p; l = oklab_to_linear(o)
    return np.clip(gamma(np.clip(l, 0, 1)), 0, 1)

def soft(x, limit):
    """Leaves small changes as they are and stops large ones softly around 'limit'."""
    return limit*np.tanh(x/limit)

def expose(v, ev):
    """Raises brightness by 2^ev in gamma space; highlights approach 1 softly without clipping."""
    k = 2.**ev; return 1-(1-np.clip(v, 0, 1))**k if ev >= 0 else np.clip(v, 0, 1)*k/(1-(1-k)*np.clip(v, 0, 1)**4)

_yunet = {}
def find_faces(im8, long=1280, threshold=.72):
    """im8: HxWx3 uint8 RGB -> [(x, y, w, h, confidence, landmarks)] in original pixel scale."""
    s = min(1., long/max(im8.shape[:2])); k = cv2.resize(im8, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else im8; h, w = k.shape[:2]
    if 'd' not in _yunet: _yunet['d'] = cv2.FaceDetectorYN.create('onnx', np.fromfile(ROOT/'models'/'yunet.onnx', np.uint8), np.empty(0, np.uint8), (320, 320), threshold, .3, 500)      # bytes instead of a path: on Windows it cannot open folders with non-English letters
    d = _yunet['d']; d.setInputSize((w, h)); _, f = d.detect(cv2.cvtColor(k, cv2.COLOR_RGB2BGR)); return [] if f is None else [(*(x[:4]/s), float(x[14]), (x[4:14]/s).reshape(5, 2)) for x in f]

def skin_clusters(im, yz, limit=12):
    """Skin color clusters from the faces: [(mean Oklab, inverse covariance)]. Uses the cheek and forehead area to leave out glasses, beard and hair, then the pixels near the median."""
    K = []
    for x, y, w, h, g, _ in sorted(yz, key=lambda f: -f[2]*f[3])[:limit]:
        if min(w, h) < .012*max(im.shape[:2]): continue
        p = im[max(0, int(y+.12*h)):int(y+.8*h), max(0, int(x+.18*w)):int(x+.82*w)]
        if p.size < 300: continue
        p = p.reshape(-1, 3)[::max(1, p.shape[0]*p.shape[1]//4000)]; o = oklab(p); t = np.arctan2(o[:, 2], o[:, 1]); c = np.hypot(o[:, 1], o[:, 2]); u = (t > -.25) & (t < 1.75) & (c > .012) & (o[:, 0] > .15)
        if u.sum() < 60: continue
        o = o[u]; m = np.median(o, 0); d = np.abs(o-m); o = o[(d < 2.5*np.median(d, 0)*1.48+.01).all(1)]
        if len(o) < 40: continue
        m = o.mean(0)
        if np.hypot(m[1], m[2])/m[0] > .27: continue      # colored light on the face (tail light, neon): this color is not skin
        S = np.cov(o.T)+np.diag([.07**2, .018**2, .018**2]); S = np.linalg.inv(S).astype(np.float32); K.append((m.astype(np.float32), S)); K.append(((m+[-.07, .038, -.004]).astype(np.float32), S))      # second cluster: lips, darker and redder than skin
    return K
def skin_weight(o, K):
    if not K: return np.zeros(len(o), np.float32)
    return np.max([np.exp(-.5*np.maximum(np.einsum('ni,ij,nj->n', o-m, S, o-m)-1.5, 0)/1.6) for m, S in K], 0).astype(np.float32)
