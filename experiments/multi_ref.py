"""How many examples are needed? Known random 'looks' are applied, recovered from k examples, and measured on an unseen photo.
The photos are split in two: 25 only for the 'ordinary photo' statistics, 25 for testing. The looks are fully synthetic."""
import os, sys, json
os.environ['OMP_NUM_THREADS'] = '3'; sys.path.insert(0, os.path.dirname(__file__))
import numpy as np, cv2, torch, color as R
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from skimage.color import rgb2lab, deltaE_ciede2000
DIFF = os.environ.get('DIFF', '0') == '1'
V = R.ROOT/'data'/'pst50'/'content_709'; M = {}
def look(t):
    g = np.random.default_rng(1000+t); ex, ko = g.uniform(-.06, .06), g.uniform(.8, 1.35); so = g.uniform(0, .10); do = g.uniform(.55, 1.35)
    go, pa = [r*np.array([np.cos(a), np.sin(a)], np.float32) for r, a in ((g.uniform(0, .04), g.uniform(0, 2*np.pi)), (g.uniform(0, .04), g.uniform(0, 2*np.pi)))]
    ge = np.array([g.uniform(-.012, .012), g.uniform(-.03, .035)], np.float32)
    def f(x):
        o = R.oklab(x); L = o[:, 0]; L = np.clip(.55+(L-.55)*ko+ex, 0, 1); L = so+(1-so)*L; w = np.clip(L, 0, 1)[:, None]
        o[:, 1:] = o[:, 1:]*do+ge+(1-w)**2*go+w**2*pa; o[:, 0] = L; return np.clip(R.inverse_oklab(o), 0, 1).astype(np.float32)
    return f
def init():
    torch.set_num_threads(3); M['c'] = R.canon('canoncgt_ssl')
    im = [cv2.resize(R.read(V/f'{i:02d}.png'), (384, 216), interpolation=cv2.INTER_AREA) for i in range(1, 51)]
    p = np.random.default_rng(7).permutation(50); M['A'] = [im[i] for i in p[:25]]; M['B'] = [im[i] for i in p[25:]]
def ortstat(L):  # equal weight for every photo
    m = np.mean([x.mean(0) for x in L], 0); return m, np.mean([np.cov(x.T) for x in L], 0)+np.cov(np.array([x.mean(0) for x in L]).T, bias=True)*(1 if len(L) > 1 else 0)
def job(t):
    f = look(t); rng = np.random.default_rng(t); A, B = M['A'], M['B']; c = M['c']; out = []; u = lambda im: f(im.reshape(-1, 3)).reshape(im.shape)
    lb = lambda im, n=2500: R.lab(R.sample(im, n, 1)); sA = ortstat([lb(a) for a in A])
    G = [u(b) for b in B]; lG = [lb(x) for x in G]; PX = np.random.default_rng(2).choice(384*216, 3000, replace=False); iX = lambda im: im.reshape(-1, 3)[PX]
    K = (1, 3, 5, 10); dn = [rng.permutation(25) for _ in range(6)]; T_ = lambda L: torch.cat([R.t(x) for x in L])
    with torch.inference_mode():
        e = c.Embedding_Net(T_(G)); lz = sorted({int(i) for p in dn for i in p[1:11]})
        nt = {i: R.n(z[None]) for i, z in zip(lz, c.Canonicalizer(T_([G[i] for i in lz]), condition=e[lz])['result'])} if DIFF else {}
        xs = T_([B[p[0]] for p in dn]); xn = c.Canonicalizer(xs, condition=c.Embedding_Net(xs))['result']
        vv = torch.nn.functional.normalize(torch.stack([e[p[1:k+1]].mean(0) for p in dn for k in K]), dim=-1)
        CR = c.Restyler(xn.repeat_interleave(len(K), 0), condition=vv)['result']
    for r_, p in enumerate(dn):
        x = B[p[0]]; X = iX(x); Y = rgb2lab(f(X)); lx = lb(x); mx, cx = lx.mean(0), np.cov(lx.T); LX = R.lab(X)
        d = lambda o: float(deltaE_ciede2000(rgb2lab(np.clip(o, 0, 1)), Y).mean())
        def af(m0, c0, m1, c1, strength=1): return R.inverse_lab((LX+strength*((LX-m0)@R.mkl_T(c0, c1).T+m1-LX)).astype(np.float32))
        for j, k in enumerate(K):
            rf = p[1:k+1]; ms, cs = ortstat([lG[i] for i in rf]); can = iX(R.n(CR[r_*len(K)+j][None])); sp = af(*sA, ms, cs, k/(k+2))
            s = {'untouched': d(X), 'MKL (match the example)': d(af(mx, cx, ms, cs)), 'MKL 50%': d(af(mx, cx, ms, cs, .5)), 'deviation (from an ordinary photo)': d(af(*sA, ms, cs)),
                 'deviation, k/(k+2) strength': d(sp), 'CanonCGT (average mood)': d(can), 'deviation + CanonCGT 50%': d(R.inverse_oklab((R.oklab(sp)+R.oklab(can))/2))}
            if DIFF:
                fl = R.match_colors(np.concatenate([iX(nt[i]) for i in rf]), np.concatenate([iX(G[i]) for i in rf])); s['diff (neutral -> example)'] = d(R.apply_lut(iX(R.n(xn[r_][None]))[None], fl)[0])
            out.append((k, s))
    return out
if __name__ == '__main__':
    T = int(sys.argv[1]) if len(sys.argv) > 1 else 24
    with ProcessPoolExecutor(3, mp_context=get_context('spawn'), initializer=init) as p: r = [x for y in p.map(job, range(T)) for x in y]
    json.dump(r, open(R.ROOT/'experiments'/'results'/'multi_ref.json', 'w')); name = list(r[0][1]); print(f'{T} looks x 6 photos, mean dE2000\n{"method":34s}', *[f'{k:>3d} examples' for k in (1, 3, 5, 10)])
    for a in name: print(f'{a:34s}', *['%8.2f ' % np.mean([s[a] for k, s in r if k == q]) for q in (1, 3, 5, 10)])
