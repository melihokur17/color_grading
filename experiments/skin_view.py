"""Skin protection: same photo, same look, protection off | on; also measures how far the skin color shifts."""
import sys; sys.path[:0] = ['engine', 'experiments']; from engine import *; from look_view import G
M = Engine(look=sys.argv[1]); H = []; T = {0.: [], 1.: []}; w = 330
for name in sys.argv[3:]:
    im, _ = load_image(f'data/own/{name}.jpg'); c = M.analyze(im); d = M.corrected(f32(shrink(im, 900)), c); yz = find_faces((d*255).astype(np.uint8)); f = max(yz, key=lambda q: q[2]*q[3]); x0, y0 = max(0, int(f[0]-f[2]*.9)), max(0, int(f[1]-f[3]*.6)); e = int(max(f[2], f[3])*2.4); kr = lambda z: cv2.resize(z[y0:y0+e, x0:x0+e], (w, w), interpolation=cv2.INTER_AREA if e > w else cv2.INTER_CUBIC); s = [kr(d)]; K = list(zip(c['skin_m'], c['skin_s']))
    p = kr(d).reshape(-1, 3); tw = skin_weight(oklab(p), K) > .6
    for g in ('teal gloom', 'blue night', 'warm desert'):
        a = M.extract_look([load_image(f'data/look_examples/tar{i}.jpg')[0] for i in G[g]])['residual'][0]
        for t in (0., 1.):
            y = kr(np.clip(apply_lut(d, M.get_lut(a, make_recipe({'skin': t, 'strength': 1.4}), c)), 0, 1)); s.append(y); o0, o1 = oklab(p[tw]).mean(0), oklab(np.clip(y.reshape(-1, 3), 0, 1)[tw]).mean(0); T[t].append((np.degrees(np.arctan2(o1[2], o1[1])-np.arctan2(o0[2], o0[1])), np.hypot(*o1[1:])/np.hypot(*o0[1:])))
    H.append(np.hstack(s))
cv2.imwrite(sys.argv[2], (np.clip(np.vstack(H), 0, 1)*255).astype(np.uint8)[..., ::-1], [1, 88])
for t, v in T.items(): v = np.array(v); print('protection', t, 'hue shift degrees', np.abs(v[:, 0]).mean().round(1), 'max', np.abs(v[:, 0]).max().round(1), 'saturation ratio', v[:, 1].mean().round(2), v[:, 1].min().round(2))
