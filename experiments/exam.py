"""Exam: unseen looks x our own photos. The examples come from 200 Open Images photos not used in training (mixed) or from our own photos (own)."""
import os, sys, json, glob; H = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [H, H+'/../engine']
import numpy as np, torch, torch.nn.functional as F, cv2, color as R
from skimage.color import deltaE_ciede2000
from look_data import t_oklab, t_rgb, t_lut
from look_net import LookNet
torch.set_num_threads(4); K = (1, 3, 5, 10)
def own_photos(size=128):
    f = R.ROOT/'data'/f'own_{size}.npz'
    if not f.exists():
        L = [p for p in sorted((R.ROOT/'data'/'own').glob('*.jpg')) if p.stem not in ('y2026_076', 'y2026_077', 'y2026_078', 'y2026_080')]; X, name, seen = [], [], set()
        md = {x['name']: x['md5'] for x in json.load(open(R.ROOT/'data'/'own'/'list.json')) if 'name' in x}
        for p in L:
            if md[p.stem] in seen: continue
            seen.add(md[p.stem]); X.append(cv2.resize(cv2.cvtColor(cv2.imread(str(p), cv2.IMREAD_REDUCED_COLOR_4), cv2.COLOR_BGR2RGB), (size, size), interpolation=cv2.INTER_AREA)); name.append(p.stem)
        np.savez(f, im=np.stack(X), name=name)
    z = np.load(f); return z['im'], [str(a) for a in z['name']]
def load(name):
    d = torch.load(R.ROOT/'models'/f'{name}.pt', weights_only=True)['model']; m = LookNet(d['basis'], heads=d['out.weight'].shape[0]//d['basis'].shape[0], d=d['inp.weight'].shape[0]); m.load_state_dict(d); return m.eval()
def labs(x): return cv2.cvtColor(np.clip(x, 0, 1).astype(np.float32).reshape(-1, 1, 3), cv2.COLOR_RGB2LAB).reshape(-1, 3)
def dE(o, Y): return float(deltaE_ciede2000(labs(o), Y).mean())
def stats(P): m = np.mean([x.mean(0) for x in P], 0); B = np.array([x.mean(0) for x in P]); return m, np.mean([np.cov(x.T) for x in P], 0)+(np.cov(B.T, bias=True) if len(P) > 1 else 0)
def run(models, rep=2, looks=('expert', 'film', 'archive'), source=('mixed', 'own')):
    Z = np.load(R.ROOT/'data'/'looks.npz'); T = {'expert': Z['expert'], 'film': Z['film'][Z['film_test'] & ~Z['film_sb'] & ~Z['film_broken']], 'archive': np.load(R.ROOT/'data'/'gmic_pick.npz')['exam'][:50]}; Mx = {a: load(a) for a in models}
    im, name = own_photos(); oi = np.load(R.ROOT/'data'/'plain.npz')['im']; oi_last = np.concatenate([np.load(p)['im'] for p in sorted(glob.glob(str(R.ROOT/'data'/'plain*.npz')))])[-200:]
    rs = np.random.default_rng(1); px = rs.choice(128*128, 1500, replace=False); sA = stats([labs(x.reshape(-1, 3)[px]/255) for x in oi[rs.choice(len(oi)-300, 400, replace=False)]]); records = []
    for kind in looks:
        for ti, l in enumerate(T[kind]):
            L = torch.from_numpy(l.astype(np.float32)/65535)[None]
            for ks in source:
                hv = oi_last if ks == 'mixed' else im; r = np.random.default_rng(100*ti+(ks == 'own'))
                for _ in range(rep):
                    q = r.integers(len(im)); rf = r.permutation(len(hv)); rf = rf[rf != q][:10] if ks == 'own' else rf[:10]; X = torch.from_numpy(im[q].reshape(-1, 3)[px]).float()/255; Y = labs(t_lut(X[None], L)[0].numpy()); LX = labs(X.numpy()); h = torch.from_numpy(hv[rf]).float()/255
                    g = t_lut(F.interpolate(h.permute(0, 3, 1, 2), size=(64, 64), mode='area').permute(0, 2, 3, 1).reshape(1, -1, 3), L); o = t_oklab(g).view(1, 10, 64, 64, 3).permute(0, 1, 4, 2, 3); gp = [labs(x) for x in g.view(10, -1, 3)[:, ::3].numpy()]
                    for k in K:
                        ms, cs = stats(gp[:k]); s = {'untouched': dE(X.numpy(), Y)}; af = lambda m0, c0, w: R.inverse_lab((LX+w*((LX-m0)@R.mkl_T(c0, cs).T+ms-LX)).astype(np.float32))
                        s['match'] = dE(af(LX.mean(0), np.cov(LX.T), 1), Y); sp = af(*sA, k/(k+4)); s['deviation'] = dE(sp, Y)
                        for a, M in Mx.items():
                            with torch.inference_mode(): c = M(o[:, :k], torch.ones(1, k, dtype=torch.bool)); D = t_lut(X[None].repeat(M.heads, 1, 1), M.residual(c)[0]); P = t_rgb(t_oklab(X)[None]+D).clamp(0, 1).numpy()
                            e = [dE(p, Y) for p in P]; s[a] = e[0]; s[a+' /3'] = min(e); s[a+'+dev'] = dE(.7*P[0]+.3*sp, Y)
                        records.append((kind, ti, ks, k, s))
    return records
def report(q, title=''):
    for kind in dict.fromkeys(x[0] for x in q):
        for ks in dict.fromkeys(x[2] for x in q):
            print(f'\n{title}{kind} looks, examples {ks}\n{"":18s}', *[f'{k:>2d} examples' for k in K])
            for a in q[0][4]: print(f'{a:18s}', *['%7.2f ' % np.mean([s[a] for t, _, kk, k, s in q if t == kind and kk == ks and k == kx]) for kx in K])
if __name__ == '__main__':
    q = run(sys.argv[1:]); report(q); json.dump(q, open(R.ROOT/'experiments'/'results'/'exam.json', 'w'))
