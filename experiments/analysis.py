"""From the stored small images: strength sweep, blends, gain of offering '3 options', bootstrap confidence intervals."""
import json, itertools, sys, os
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np, color as R
from skimage.color import rgb2lab, deltaE_ciede2000
C = R.ROOT/'experiments'/'results'; name = list(json.loads((C/'benchmark.json').read_text())['1']); rng = np.random.default_rng(0); N = range(1, 51)
D = []
for i in N:
    g = np.load(C/f'g{i:02d}.npy').reshape(len(name)+3, -1, 3)[:, rng.choice(384*216, 3000, replace=False)].astype(np.float32)/255; D.append(g)
ok = [[R.oklab(x) for x in g] for g in D]; gt = [rgb2lab(g[2]) for g in D]; ix = {a: 3+k for k, a in enumerate(name)}
def dE(i, o): return deltaE_ciede2000(rgb2lab(np.clip(R.inverse_oklab(o), 0, 1)), gt[i]).mean()
def series(w): return np.array([dE(i, sum(v*ok[i][ix[a] if a != 'g' else 0] for a, v in w.items())) for i in range(50)])
def ci(x): b = rng.choice(x, (4000, len(x))).mean(1); return '[%.2f, %.2f]' % tuple(np.quantile(b, [.025, .975]))
g0 = series({'g': 1}); print('untouched %.2f' % g0.mean())
C1, MK, TN, FR, OT = 'CanonCGT ssl', 'MKL (lab)', 'tone curve + regional color', 'diff (neutral -> example)', 'optimal transport'
print('\nSTRENGTH SWEEP (mean dE)'); print('%-30s' % 'method', *['%5d%%' % (100*a) for a in (.25, .5, .75, 1)])
for m in (C1, MK, TN, FR, OT): print('%-30s' % m, *['%6.2f' % series({m: a, 'g': 1-a}).mean() for a in (.25, .5, .75, 1)])
print('\nBLEND candidates, difference to doing nothing and 95% interval')
K = {'Canon+MKL 50/50': {C1: .5, MK: .5}, 'Canon+MKL+untouched 1/3': {C1: 1/3, MK: 1/3, 'g': 1/3}, 'Canon+MKL+diff 1/3': {C1: 1/3, MK: 1/3, FR: 1/3},
     'Canon .4 MKL .3 diff .3': {C1: .4, MK: .3, FR: .3}, 'diff+MKL 50/50': {FR: .5, MK: .5}, 'MKL+untouched 50/50': {MK: .5, 'g': .5}, 'all 1/5': {C1: .2, MK: .2, FR: .2, TN: .2, 'g': .2}}
S = {}
for k, w in K.items(): S[k] = x = series(w); print('%-26s %.2f  worst10%% %.2f  diff %.2f %s  better on %d/50 photos' % (k, x.mean(), np.quantile(x, .9), (x-g0).mean(), ci(x-g0), (x < g0).sum()))
print('\nOFFERING OPTIONS: if the user picks the best one')
P = {**S, 'untouched': g0, **{m: series({m: 1}) for m in (C1, MK, TN, FR, OT)}, **{m+' 50%': series({m: .5, 'g': .5}) for m in (C1, MK, FR)}}
for n in (1, 2, 3, 4):
    b = min(itertools.combinations(P, n), key=lambda c: np.min([P[a] for a in c], 0).mean()); v = np.min([P[a] for a in b], 0); print(n, 'options: %.2f  worst10%% %.2f ' % (v.mean(), np.quantile(v, .9)), ' + '.join(b))
# against overfitting: choose on one half, measure on the other
v = []
for _ in range(20):
    p = rng.permutation(50); a, t_ = p[:25], p[25:]; b = min(itertools.combinations(P, 3), key=lambda c: np.min([P[q][a] for q in c], 0).mean()); v.append(np.min([P[q][t_] for q in b], 0).mean())
print('3 options, on the unseen half: %.2f' % np.mean(v))
