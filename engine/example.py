"""Cleaning an example photo: borders, black bars and screenshot edges are removed so that they do not spoil the look."""
import numpy as np, cv2
def _axis(e, full=.985, az=.6):
    """e: how much of each row equals the background color -> (start, end)"""
    n = len(e); t = e > full
    if t.sum() < .03*n: return 0, n
    inner = e < az; inner = cv2.morphologyEx(inner.astype(np.uint8).reshape(-1, 1), cv2.MORPH_CLOSE, np.ones((max(3, n//40) | 1, 1), np.uint8)).ravel() > 0; s = np.flatnonzero(np.diff(np.concatenate([[0], inner.astype(int), [0]]))).reshape(-1, 2)
    if not len(s): return 0, n
    a, b = max(s.tolist(), key=lambda x: x[1]-x[0]); return (a, b) if b-a > .2*n else (0, n)
def crop_border(im):
    """Removes plain borders and the interface rows of a screenshot; when unsure it leaves the image alone."""
    h, w = im.shape[:2]; s = min(1, 500/max(h, w)); k = cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA).astype(int); a = [0, k.shape[0], 0, k.shape[1]]
    for _ in range(2):
        for axis in (0, 1):
            p = k[a[0]:a[1], a[2]:a[3]]; ke = p[[0, -1]] if axis == 0 else p[:, [0, -1]].swapaxes(0, 1)
            for edge in ke:
                z = np.median(edge, 0)
                if (np.abs(edge-z).max(1) <= 6).mean() < .97: continue
                e = (np.abs(p-z).max(2) <= 6).mean(1-axis); b, c = _axis(e); i = axis*2; a[i], a[i+1] = a[i]+b, a[i]+c; break
    y0, y1, x0, x1 = [int(round(v/s)) for v in a]
    if (y1-y0)*(x1-x0) > .985*h*w or (y1-y0) < 40 or (x1-x0) < 40: return im
    e = 2 if s < 1 else 0; return im[y0+e:max(y0+41, y1-e), x0+e:max(x0+41, x1-e)]
if __name__ == '__main__':
    import glob; r = np.random.default_rng(0); bad = 0; L = sorted(glob.glob('data/own/*.jpg'))
    for p in L[::9]:
        im = cv2.imread(p); im = cv2.resize(im, None, fx=.4, fy=.4); d = crop_border(im); bad += d.shape != im.shape
        if d.shape != im.shape: print('unnecessary cropping', p, im.shape, d.shape)
        h, w = im.shape[:2]; z = int(r.choice([0, 255, 18])); s = np.full((h+500, w, 3), z, np.uint8); s[220:220+h] = im; cv2.putText(s, '12:45   user_name', (20, 90), 0, 1, (255-z,)*3, 2); cv2.putText(s, 'like comment share', (20, 300+h), 0, 1, (255-z,)*3, 2); d = crop_border(s)
        if abs(d.shape[0]-h) > .06*h or d.shape[1] < w*.94: print('screenshot', p, (h, w), d.shape)
        s = np.pad(im, ((60, 60), (60, 60), (0, 0)), constant_values=255); d = crop_border(s)
        if abs(d.shape[0]-h) > 12 or abs(d.shape[1]-w) > 12: print('border', p, (h, w), d.shape)
    print('checked', len(L[::9]), 'unnecessary', bad)
