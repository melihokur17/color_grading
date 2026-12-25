"""Converts the RawTherapee HaldCLUT pack (CC BY-SA 4.0) to 17^3 LUTs -> data/film_lut.npz"""
import sys, numpy as np, cv2; from pathlib import Path; from concurrent.futures import ThreadPoolExecutor
def f(p):
    a = cv2.imread(str(p), cv2.IMREAD_UNCHANGED); m = 65535. if a.dtype == np.uint16 else 255.
    a = cv2.cvtColor(a, cv2.COLOR_GRAY2RGB) if a.ndim == 2 else cv2.cvtColor(a[..., :3], cv2.COLOR_BGR2RGB)
    n = round(a.shape[0]**(2/3)); c = (a.astype(np.float32)/m).reshape(n, n, n, 3)     # [b][g][r]
    q = np.linspace(0, n-1, 17); i = np.floor(q).astype(int).clip(0, n-2); t = (q-i).astype(np.float32)
    for ax in range(3):
        s = [1]*4; s[ax] = 17; w = t.reshape(s); c = np.take(c, i, ax)*(1-w)+np.take(c, i+1, ax)*w
    return c.transpose(2, 1, 0, 3)                                                       # [r][g][b]
if __name__ == '__main__':
    root = Path(sys.argv[1]); L = sorted(p for p in root.rglob('*.png') if p.name != 'Negative.png')
    with ThreadPoolExecutor(8) as ex: X = np.stack(list(ex.map(f, L)))
    np.savez_compressed(Path(__file__).resolve().parent.parent/'data'/'film_lut.npz', lut=(X*65535+.5).astype(np.uint16), name=[str(p.relative_to(root)) for p in L]); g = np.linspace(0, 1, 17); I = np.stack(np.meshgrid(g, g, g, indexing='ij'), -1)
    d = np.abs(X-I).mean((1, 2, 3, 4)); o = np.argsort(d); print(X.shape, 'closest to identity', [(L[k].name, round(float(d[k]), 3)) for k in o[:4]], 'farthest', [(L[k].name, round(float(d[k]), 3)) for k in o[-4:]])
