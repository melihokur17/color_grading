"""G'MIC color archive (gmic_cluts.gmz): builds 17^3 LUTs from keypoints -> data/gmic_lut.npz. Only for the exam; not used in training and not shipped with the app."""
import sys, zlib, time, numpy as np
from multiprocessing import Pool
from scipy.interpolate import RBFInterpolator
g = np.linspace(0, 1, 17); GRID = np.stack(np.meshgrid(g, g, g, indexing='ij'), -1).reshape(-1, 3)
def read(p):
    d = open(p, 'rb').read(); j = d.index(b'\n'); n = int(d[:j].split()[0]); i = j+1; X = []
    for _ in range(n):
        j = d.index(b'\n', i); b = d[i:j].split(b'#'); w, h, de, c = map(int, b[0].split()); i = j+1
        if w*h*de*c == 0: X.append(None); continue
        if len(b) > 1: m = int(b[1]); x = zlib.decompress(d[i:i+m]); i += m
        else: m = w*h*de*c; x = d[i:i+m]; i += m
        X.append(np.frombuffer(x, np.uint8).reshape(c, de, h, w))
    return X
def lut(k):
    k = k.reshape(6, -1).T.astype(np.float64)/255; _, u = np.unique(k[:, :3], axis=0, return_index=True); k = k[u]
    try: return np.clip(GRID+RBFInterpolator(k[:, :3], k[:, 3:]-k[:, :3], kernel='linear', neighbors=min(48, len(k)), smoothing=1e-4)(GRID), 0, 1).astype(np.float32)
    except Exception: return None
if __name__ == '__main__':
    t = time.time(); X = read(sys.argv[1]); print(len(X), [x.shape if x is not None else None for x in X[:4]], X[-1].shape, X[-1].ravel()[:200].tobytes()); K = [x for x in X if x is not None and x.shape[0] == 6]
    with Pool(8) as p: L = p.map(lut, K, 8)
    name = [a for a in X[-1].tobytes().replace(b'\0', b',').decode('latin1').split(',')] if X[-1].shape[0] == 1 else []; ok = [i for i, l in enumerate(L) if l is not None]; L = np.stack([L[i] for i in ok]).reshape(-1, 17, 17, 17, 3); print(len(L), len(name), round(time.time()-t), 's'); np.savez('data/gmic_lut.npz', lut=(L*65535).astype(np.uint16), name=np.array(name))
