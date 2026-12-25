"""View the light correction: raw on top, corrected below."""
import sys, glob, time; sys.path.insert(0, 'engine'); from engine import *
name, out = sys.argv[1], sys.argv[2]; M = Engine(look=sys.argv[3] if len(sys.argv) > 3 else 'look.pt', light=name); L = sorted(glob.glob('data/own/*.jpg')); L = [L[i] for i in np.random.default_rng(int(sys.argv[4]) if len(sys.argv) > 4 else 3).permutation(len(L))[:36]]; H = []; t = 0
for p in L:
    im, _ = load_image(p); a = time.time(); c = M.analyze(im); t += time.time()-a; k = shrink(im, 300); d = (M.corrected(f32(k), c)*255).astype(np.uint8); v = np.full((404, 302, 3), 255, np.uint8)
    if k.shape[0] > k.shape[1]: k, d = [cv2.resize(x, (150, 200), interpolation=cv2.INTER_AREA) for x in (k, d)]; v = np.full((204, 302, 3), 255, np.uint8); v[:200, :150] = k; v[:200, 151:301] = d
    else: k, d = [cv2.resize(x, (150, round(150*x.shape[0]/x.shape[1])), interpolation=cv2.INTER_AREA) for x in (k, d)]; v = np.full((204, 302, 3), 255, np.uint8); v[:k.shape[0], :150] = k; v[:k.shape[0], 151:301] = d
    cv2.putText(v, ' '.join('%+.2f' % x for x in c['light'][:5])+' shadow%.2f faces%d' % (c['shadow'], c['faces']), (2, 201), 0, .33, (200, 0, 0), 1); H.append(v)
cv2.imwrite(out, cv2.cvtColor(np.vstack([np.hstack(H[i:i+6]) for i in range(0, 36, 6)]), cv2.COLOR_RGB2BGR)); print('analysis s', t/36)
