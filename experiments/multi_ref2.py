"""Version of multi_ref.py without networks (classic methods only), with more looks and an adaptive strength. Look source: 60 synthetic + 50 real (maps learned from the PST50 expert pairs).
The strength setting 'a' (k/(k+a)) is chosen on half of the looks and measured on the other half."""
import os, sys, json
os.environ['OMP_NUM_THREADS'] = '1'; sys.path.insert(0, os.path.dirname(__file__))
import numpy as np, cv2, color as R
from concurrent.futures import ProcessPoolExecutor
from skimage.color import rgb2lab, deltaE_ciede2000
from multi_ref import look, ortstat
V = R.ROOT/'data'/'pst50'; K = (1, 3, 5, 10); GA = (1, 2, 4, 8); GC = (.25, .5, 1, 2, 4)
def thumb(k, i): return cv2.resize(R.read(V/k/f'{i:02d}.png'), (384, 216), interpolation=cv2.INTER_AREA)
def prepare():
    rng = np.random.default_rng(3); pix = rng.choice(384*216, 3000, replace=False); return [thumb('content_709', i).reshape(-1, 3)[pix] for i in range(1, 51)]
def real(j):  # the look of expert j: map from source to right answer
    a, b = thumb('content_709', j+1).reshape(-1, 3), thumb('paired_gt', j+1).reshape(-1, 3); l = R.match_colors(a, b); return lambda x: R.apply_lut(x[None], l)[0]
def logk(c): w, v = np.linalg.eigh(c); return (v*np.log(np.maximum(w, 1e-3)))@v.T
def adapt(LX, sA, mA, kA, ms, cs, k, c):
    """The strength is not fixed: the more the mean of the examples deviates from an ordinary photo, compared to the variation expected from content alone (mA, kA), the more is applied."""
    dm = ms-sA[0]; w = dm**2/(dm**2+c*mA.var(0)/k); D = logk(cs)-logk(sA[1]); v = ((kA-kA.mean(0))**2).sum((1, 2)).mean(); g = (D**2).sum()/((D**2).sum()+c*v/k)
    T = np.eye(3)+g*(R.mkl_T(sA[1], cs)-np.eye(3)); return R.inverse_lab(((LX-sA[0])@T.T+sA[0]+w*dm).astype(np.float32))
def job(z):
    kind, t = z; f = look(t) if kind == 'synthetic' else real(t); S = prepare(); rng = np.random.default_rng(500+t); out = []
    P = rng.permutation([i for i in range(50) if not (kind == 'real' and i == t)]); A, B = P[:24], P[24:49]; sA = ortstat([R.lab(S[i]) for i in A]); mA = np.array([R.lab(S[i]).mean(0) for i in A]); kA = np.array([logk(np.cov(R.lab(S[i]).T)) for i in A])
    G = {i: np.clip(f(S[i]), 0, 1).astype(np.float32) for i in B}; lG = {i: R.lab(G[i]) for i in B}
    for rep in range(6):
        p = rng.permutation(B); X = S[p[0]]; Y = rgb2lab(G[p[0]]); LX = R.lab(X); mx, cx = LX.mean(0), np.cov(LX.T); d = lambda o: float(deltaE_ciede2000(rgb2lab(np.clip(o, 0, 1)), Y).mean())
        for k in K:
            ms, cs = ortstat([lG[i] for i in p[1:k+1]])
            def af(m0, c0, g): return R.inverse_lab((LX+g*((LX-m0)@R.mkl_T(c0, cs).T+ms-LX)).astype(np.float32))
            s = {'untouched': d(X), 'match': d(af(mx, cx, 1)), 'match 50%': d(af(mx, cx, .5)), **{f'deviation a={a}': d(af(*sA, k/(k+a))) for a in GA}, **{f'adaptive c={a}': d(adapt(LX, sA, mA, kA, ms, cs, k, a)) for a in GC}}; out.append((kind, t, k, s))
    return out
if __name__ == '__main__':
    with ProcessPoolExecutor(6) as p: r = [x for y in p.map(job, [('synthetic', t) for t in range(60)]+[('real', t) for t in range(50)], chunksize=3) for x in y]
    json.dump(r, open(R.ROOT/'experiments'/'results'/'multi_ref2.json', 'w'))
    for kind in ('synthetic', 'real'):
        q = [x for x in r if x[0] == kind]; ay, te = [x for x in q if x[1] % 2 == 0], [x for x in q if x[1] % 2]; o = lambda L, a, k: np.mean([s[a] for _, _, kk, s in L if kk == k])
        pick = lambda on, L: min([f'{on}{a}' for a in L], key=lambda n: np.mean([o(ay, n, k) for k in K])); e1, e2 = pick('deviation a=', GA), pick('adaptive c=', GC)
        print(f'\n{kind}: unseen {len(te)//24} looks\n{"":26s}', *[f'{k:>2d} examples' for k in K])
        for a in ('untouched', 'match', 'match 50%', e1, e2): print(f'{a:26s}', *['%7.2f ' % o(te, a, k) for k in K])
        rng = np.random.default_rng(0); T = sorted({x[1] for x in te}); gv = {t: np.mean([s['untouched'] for _, tt, _, s in te if tt == t]) for t in T}; gu = sorted(T, key=gv.get)[-len(T)//3:]
        print('  strongest looks (one third), 5 examples:', {a: round(float(np.mean([s[a] for _, t, k, s in te if k == 5 and t in gu])), 2) for a in ('untouched', 'match', e1, e2)})
        for k in K:
            for x_, y_ in ((e2, 'untouched'), (e2, e1)):
                v = np.array([np.mean([s[x_]-s[y_] for _, t, kk, s in te if kk == k and t == tt]) for tt in T]); b = rng.choice(v, (4000, len(v))).mean(1)
                print(f'  {k:2d} examples: {x_} - {y_}: {v.mean():+.2f}  95% [{np.quantile(b,.025):+.2f}, {np.quantile(b,.975):+.2f}]  better on {100*(v<0).mean():.0f}% of the looks')
