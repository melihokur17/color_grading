"""Shared color tools: Oklab, building/applying 3D LUTs, classic color transfer methods, CanonCGT loader."""
import sys, types
from pathlib import Path
import cv2, numpy as np, torch, torch.nn.functional as F
ROOT = Path(__file__).resolve().parent.parent

def read(p, size=None):
    im = cv2.cvtColor(cv2.imread(str(p), cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB).astype(np.float32)/255
    if size:
        s = size/max(im.shape[:2]); im = cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else im
    return im
def write(p, im): cv2.imwrite(str(p), cv2.cvtColor((np.clip(im, 0, 1)*255+.5).astype(np.uint8), cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 92])

M1 = np.array([[.4122214708,.5363325363,.0514459929],[.2119034982,.6806995451,.1073969566],[.0883024619,.2817188376,.6299787005]], np.float32)
M2 = np.array([[.2104542553,.7936177850,-.0040720468],[1.9779984951,-2.4285922050,.4505937099],[.0259040371,.7827717662,-.8086757660]], np.float32)
def lin(x): return np.where(x <= .04045, x/12.92, ((np.maximum(x, 0)+.055)/1.055)**2.4)
def gam(x): return np.where(x <= .0031308, x*12.92, 1.055*np.maximum(x, 1e-9)**(1/2.4)-.055)
def oklab(x): return (np.cbrt(lin(x)@M1.T)@M2.T).astype(np.float32)
def inverse_oklab(x): return gam((x@np.linalg.inv(M2).T)**3@np.linalg.inv(M1).T).astype(np.float32)
def lab(x): return cv2.cvtColor(np.clip(x, 0, 1).reshape(-1, 1, 3).astype(np.float32), cv2.COLOR_RGB2LAB).reshape(x.shape)
def inverse_lab(x): return cv2.cvtColor(x.reshape(-1, 1, 3).astype(np.float32), cv2.COLOR_LAB2RGB).reshape(x.shape)
SPACES = dict(rgb=(lambda x: x, lambda x: x), lab=(lab, inverse_lab), oklab=(oklab, inverse_oklab))

_g = np.linspace(0, 1, 33, dtype=np.float32)
GRID = np.stack(np.meshgrid(_g, _g, _g, indexing='ij'), -1).reshape(-1, 3)   # [r,g,b]
def make_lut(f): return np.clip(f(GRID), 0, 1).reshape(33, 33, 33, 3).astype(np.float32)
def apply_lut(im, lut):
    v = torch.from_numpy(lut).permute(3, 0, 1, 2)[None]                         # [1,3,R,G,B]
    g = torch.from_numpy(im[..., ::-1].copy()*2-1)[None, None]                  # last axis (B,G,R)
    return F.grid_sample(v, g, mode='bilinear', padding_mode='border', align_corners=True)[0, :, 0].permute(1, 2, 0).numpy()
def sample(im, n=40000, seed=0):
    x = im.reshape(-1, 3); return x[np.random.default_rng(seed).choice(len(x), min(n, len(x)), replace=False)]

def _us(c, p):
    w, v = np.linalg.eigh(c); return (v*np.maximum(w, 1e-8)**p)@v.T
def mkl_T(cs, cr):
    a, b = _us(cs, .5), _us(cs, -.5); return b@_us(a@cr@a, .5)@b
def reinhard(s, r, space='lab'):
    i, t = SPACES[space]; a, b = i(s), i(r)
    return make_lut(lambda x: t((i(x)-a.mean(0))*(b.std(0)/(a.std(0)+1e-6))+b.mean(0)))
def mkl(s, r, space='oklab'):
    i, t = SPACES[space]; a, b = i(s), i(r); T = mkl_T(np.cov(a.T), np.cov(b.T))
    return make_lut(lambda x: t(((i(x)-a.mean(0))@T.T+b.mean(0)).astype(np.float32)))
def _tone(a, b, smooth=.02):
    """Lightness curve: histogram matching, slope limited to [0.3, 3] and smoothed."""
    q = np.linspace(.005, .995, 64); x, y = np.quantile(a, q), np.quantile(b, q)
    g = np.linspace(0, 1, 256); f = np.interp(g, np.r_[0, x, 1], np.r_[min(0, y[0]), y, max(1, y[-1])])
    d = np.clip(np.diff(f)*255, .3, 3); k = np.exp(-.5*(np.arange(-32, 33)/(smooth*255))**2); d = np.convolve(np.pad(d, 32, 'edge'), k/k.sum(), 'valid')
    c = np.r_[0, np.cumsum(d)/255]; m = np.interp(np.median(a), g, c); c += np.median(b)-m
    return lambda v: np.interp(v, g, c).astype(np.float32)
def tone_mkl(s, r, nb=3):
    """Limited curve for lightness + separate color shift in shadows/midtones/highlights (Oklab)."""
    a, b = oklab(s), oklab(r); f = _tone(a[:, 0], b[:, 0]); a2 = a.copy(); a2[:, 0] = f(a[:, 0])
    m = np.quantile(b[:, 0], [.1, .5, .9]); sg = max((m[2]-m[0])/2.2, .06)
    W = lambda L: (lambda w: w/w.sum(1, keepdims=True))(np.exp(-.5*((L[:, None]-m)/sg)**2)+1e-6)
    wa, wb = W(a2[:, 0]), W(b[:, 0]); ma, mb = wa.T@a2[:, 1:]/wa.sum(0)[:, None], wb.T@b[:, 1:]/wb.sum(0)[:, None]
    ca = np.sqrt(((a2[:, 1:]-wa@ma)**2).sum(1).mean()); cb = np.sqrt(((b[:, 1:]-wb@mb)**2).sum(1).mean()); k = np.clip(cb/(ca+1e-6), .4, 1.8)
    def u(x):
        o = oklab(x); o[:, 0] = f(o[:, 0]); w = W(o[:, 0]); o[:, 1:] = (o[:, 1:]-w@ma)*k+w@mb; return inverse_oklab(o)
    return make_lut(u)
def ot(s, r, rounds=20, seed=0):
    """Sliced optimal transport (IDT); reduces the result to a smooth polynomial LUT."""
    rng = np.random.default_rng(seed); a, b = oklab(s), oklab(r); x = a.copy(); n = min(len(x), len(b)); b = b[:n]; x = x[:n]; a = a[:n]
    for _ in range(rounds):
        Q = np.linalg.qr(rng.normal(size=(3, 3)))[0].astype(np.float32); px, pb = x@Q, b@Q
        for j in range(3):
            o = np.argsort(px[:, j]); d = np.empty(n, np.float32); d[o] = np.sort(pb[:, j]); px[:, j] = d
        x = px@Q.T
    return match_colors(inverse_oklab(a), inverse_oklab(x))
def _poly(o, d=3):
    L, a, b = o.T; f = [np.ones_like(L), L, a, b, L*L, a*a, b*b, L*a, L*b, a*b]
    if d > 2: f += [L**3, L*L*a, L*L*b, L*a*a, L*b*b, L*a*b, a**3, b**3, a*a*b, a*b*b]
    return np.stack(f, 1)
def match_colors(x, y, d=3, lam=1e-3):
    """Learns a smooth color map from pixel pairs (x -> y); where there is no data the change stays near zero."""
    X, Y = oklab(x), oklab(y); A = _poly(X, d).astype(np.float64); s = np.r_[1, np.full(A.shape[1]-1, 1.)]
    W = np.linalg.solve(A.T@A/len(A)+lam*np.diag(np.r_[1e-3, s[1:]*.05]), A.T@(Y-X)/len(A))
    def u(z): o = oklab(z); return inverse_oklab((o+_poly(o, d)@W).astype(np.float32))
    return make_lut(u)

def canon(name='canoncgt_ssl'):
    sys.path.insert(0, str(ROOT/'third_party'/'canoncgt'))
    u = types.ModuleType('utils.util'); u.load_pickle = None; sys.modules.setdefault('utils', types.ModuleType('utils')); sys.modules['utils.util'] = u
    import torchvision.models as tm
    from models.networks.Estimator import Estimator_blocks as EB
    EB.mobilenet_v2 = lambda weights=None: tm.mobilenet_v2(weights=None)       # the weights come from the checkpoint
    from models.networks.SSL_training import CanonCGT_SSL
    cfg = types.SimpleNamespace(network=dict(n_points=17, hidden_dim=64, style_token_dim=64, n_down_layer=3, n_attn_module=3,
        n_enc_block=[2]*3, n_dec_block=[2]*3, n_enc_heads=[4]*3, n_dec_heads=[1]*3), training={}, dataset={})
    m = CanonCGT_SSL(cfg); d = torch.load(ROOT/'models'/f'{name}.pth', map_location='cpu', weights_only=True)['model_state_dict']
    e = m.load_state_dict(d, strict=False); assert not [k for k in e.missing_keys if 'identity' not in k], e.missing_keys[:5]
    return m.eval()
def t(im): return torch.from_numpy(im).permute(2, 0, 1)[None]
def n(x): return x[0].permute(1, 2, 0).clamp(0, 1).numpy()
