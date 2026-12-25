"""A page to check by eye. The looks are fixed in advance (1, 11, 21, 31, 41): they were not chosen by looking at the result."""
import os, sys; sys.path.insert(0, os.path.dirname(__file__))
import numpy as np, cv2, color as R
from multi_ref import ortstat
from multi_ref2 import real, thumb
S = [thumb('content_709', i) for i in range(1, 51)]; px = lambda im: im.reshape(-1, 3)[::17]; rows = []
for t in (1, 11, 21, 31, 41):
    f = real(t); u = lambda im: np.clip(f(im.reshape(-1, 3)), 0, 1).reshape(im.shape).astype(np.float32)
    P = np.random.default_rng(500+t).permutation([i for i in range(50) if i != t]); A, B = P[:24], P[24:]; x = S[B[0]]; rf = [u(S[i]) for i in B[1:6]]
    sA = ortstat([R.lab(px(S[i])) for i in A]); ms, cs = ortstat([R.lab(px(r)) for r in rf]); L = R.lab(x).reshape(-1, 3); k = 5
    af = lambda m0, c0, g: np.clip(R.inverse_lab((L+g*((L-m0)@R.mkl_T(c0, cs).T+ms-L)).astype(np.float32)).reshape(x.shape), 0, 1)
    ref = np.full((216, 384, 3), 1., np.float32)
    for j, r in enumerate(rf): h, w = 106, 126; y0, x0 = (j//3)*110, (j%3)*129; c = r[3:213, 67:317]; ref[y0:y0+h, x0:x0+w] = cv2.resize(c, (w, h), interpolation=cv2.INTER_AREA)
    rows.append(np.hstack([ref, x, af(L.mean(0), np.cov(L.T), 1), af(*sA, k/(k+4)), u(x)]))
im = np.vstack(rows); im = cv2.resize(im, None, fx=.85, fy=.85, interpolation=cv2.INTER_AREA); b = np.full((26, im.shape[1], 3), 255, np.uint8); w = im.shape[1]//5
for j, a in enumerate(('5 examples', 'source photo', 'ready-made method (match)', 'our method (deviation)', 'done by the expert')): cv2.putText(b, a, (j*w+6, 18), 0, .55, (0, 0, 0), 1, cv2.LINE_AA)
R.write(R.ROOT/'experiments'/'results'/'five_examples.jpg', np.vstack([b.astype(np.float32)/255, im]))
