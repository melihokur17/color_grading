"""Measures the methods on PST50 (50 pairs with an answer key). Result: experiments/results/benchmark.json and sample images."""
import sys, json, time, os
os.environ['OMP_NUM_THREADS'] = '2'
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np, cv2, torch, color as R
from multiprocessing import get_context
from concurrent.futures import ProcessPoolExecutor
from skimage.color import rgb2lab, deltaE_ciede2000
V = R.ROOT/'data'/'pst50'; C = R.ROOT/'experiments'/'results'; M = {}
def init():
    torch.set_num_threads(2); cv2.setNumThreads(1)
    import lpips
    m = lpips.LPIPS(net='squeeze', verbose=False, pretrained=False)
    # a 10 KB file in an old format that comes inside the package; as trustworthy as the package code
    m.load_state_dict(torch.load(os.path.join(os.path.dirname(lpips.__file__), 'weights/v0.1/squeeze.pth'), map_location='cpu', weights_only=False), strict=False)
    M['lp'] = m.eval()
    M['ssl'], M['e2e'] = R.canon('canoncgt_ssl'), R.canon('canoncgt_e2e')
def methods(g, r):
    s, q = R.sample(g), R.sample(r); d = {'input (untouched)': lambda: g}
    U = lambda l: R.apply_lut(g, l)
    d['Reinhard (Lab)'] = lambda: U(R.reinhard(s, q))
    for u in ('rgb', 'lab', 'oklab'): d[f'MKL ({u})'] = lambda u=u: U(R.mkl(s, q, u))
    d['optimal transport'] = lambda: U(R.ot(s, q))
    from functools import lru_cache
    @lru_cache(None)
    def vec(k, h): return M[k].Embedding_Net(R.t(dict(g=g, r=r)[h]))
    @lru_cache(None)
    def neutral(k, h): return M[k].Canonicalizer(R.t(dict(g=g, r=r)[h]), condition=vec(k, h))['result']
    @lru_cache(None)
    def canon(k): return R.n(M[k].Restyler(neutral(k, 'g'), condition=vec(k, 'r'))['result'])
    @lru_cache(None)
    def tone(): return U(R.tone_mkl(s, q))
    def diff(k):
        gn, rn = R.n(neutral(k, 'g')), R.n(neutral(k, 'r')); i = np.random.default_rng(0).choice(r.shape[0]*r.shape[1], 40000, replace=False)
        return R.apply_lut(gn, R.match_colors(rn.reshape(-1, 3)[i], r.reshape(-1, 3)[i]))
    for k in ('ssl', 'e2e'): d[f'CanonCGT {k}'] = lambda k=k: canon(k)
    d['tone curve + regional color'] = tone
    d['diff (neutral -> example)'] = lambda: diff('ssl')
    d['CanonCGT + tone/color 50%'] = lambda: R.inverse_oklab((R.oklab(canon('ssl'))+R.oklab(tone()))/2)
    d['CanonCGT + MKL lab 50%'] = lambda: R.inverse_oklab((R.oklab(canon('ssl'))+R.oklab(np.clip(U(R.mkl(s, q, 'lab')), 0, 1)))/2)
    d['CanonCGT then MKL lab'] = lambda: R.apply_lut(canon('ssl'), R.mkl(R.sample(canon('ssl')), q, 'lab'))
    return d
def measure(i):
    f_ = C/f'o{i:02d}.json'
    if f_.exists(): return i, json.loads(f_.read_text())
    g, r, y = (R.read(V/k/f'{i:02d}.png') for k in ('content_709', 'paired_style', 'paired_gt')); out = {}; shown = [g, r, y]
    k = lambda x: cv2.resize(np.clip(x, 0, 1), (480, 270), interpolation=cv2.INTER_AREA); yl = rgb2lab(k(y))
    with torch.no_grad():
        for name, f in methods(g, r).items():
            t0 = time.perf_counter(); o = np.clip(f(), 0, 1).astype(np.float32); sec = time.perf_counter()-t0; shown.append(o)
            out[name] = dict(dE=float(deltaE_ciede2000(rgb2lab(k(o)), yl).mean()), psnr=float(-10*np.log10(((o-y)**2).mean())),
                           lpips=float(M['lp'](R.t(k(o))*2-1, R.t(k(y))*2-1)), sec=sec)
    kk = [cv2.resize(np.clip(x, 0, 1), (384, 216), interpolation=cv2.INTER_AREA) for x in shown]
    np.save(C/f'g{i:02d}.npy', (np.stack(kk)*255).astype(np.uint8)); f_.write_text(json.dumps(out)); return i, out
if __name__ == '__main__':
    C.mkdir(exist_ok=True); t0 = time.time()
    no = [int(x) for x in sys.argv[1:]] or list(range(1, 51))
    with ProcessPoolExecutor(min(4, len(no)), mp_context=get_context('spawn'), initializer=init) as p: res = dict(p.map(measure, no))
    json.dump(res, open(C/'benchmark.json', 'w')); name = list(res[no[0]])
    print(f'{"method":30s} dE2000(mean) median worst10%  PSNR  LPIPS   s   times best')
    best = [min(name, key=lambda a: res[i][a]['dE']) for i in res]
    for a in sorted(name, key=lambda a: np.mean([res[i][a]['dE'] for i in res])):
        v = {m: np.array([res[i][a][m] for i in res]) for m in ('dE', 'psnr', 'lpips', 'sec')}
        print(f'{a:30s} {v["dE"].mean():6.2f}     {np.median(v["dE"]):5.2f}   {np.quantile(v["dE"],.9):6.2f}    {v["psnr"].mean():5.2f}  {v["lpips"].mean():.3f}  {v["sec"].mean():.2f}  {best.count(a)}')
    print('total time', round(time.time()-t0))
