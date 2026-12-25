"""Old and new skin setting side by side: skin_compare.py old_engine.py output.jpg photo:example,example,example ..."""
import sys, importlib.util; sys.path[:0] = ['engine', 'experiments']; import engine as Y; from engine import *
sp = importlib.util.spec_from_file_location('old', sys.argv[1]); E = importlib.util.module_from_spec(sp); E.__file__ = Y.__file__
src = open(sys.argv[1]).read(); exec(compile(src, Y.__file__, 'exec'), E.__dict__); me, my = E.Engine(), Y.Engine(); R = []
for z in sys.argv[3:]:
    name, no = z.split(':'); im = load_image(f'data/own/{name}.jpg')[0]; c = my.analyze(im); d = my.corrected(f32(shrink(im, 620)), c); o = [load_image(f'data/look_examples/tar{i}.jpg')[0] for i in no.split(',')]; ae, ay = me.extract_look(o)['residual'][0], my.extract_look(o)['residual'][0]
    K = list(zip(c['skin_m'], c['skin_s'])); p = [d, apply_lut(d, me.get_lut(ae, make_recipe(), c)), apply_lut(d, my.get_lut(ay, make_recipe(), c))]; w = skin_weight(oklab(d.reshape(-1, 3)), K); w = w*(w > .5); f = lambda x: (lambda q: ((q[:, 0]*w).sum()/w.sum(), (np.hypot(q[:, 1], q[:, 2])/q[:, 0].clip(.05)*w).sum()/w.sum()))(oklab(x.reshape(-1, 3)))
    print(name, ' '.join('L%.2f S%.3f' % f(x) for x in p)); x = np.hstack(p); h = 420; R.append(cv2.resize(x, (int(x.shape[1]*h/x.shape[0]), h), interpolation=cv2.INTER_AREA))
w = max(x.shape[1] for x in R); cv2.imwrite(sys.argv[2], (np.vstack([np.pad(x, ((0, 6), (0, w-x.shape[1]), (0, 0))) for x in R])[..., ::-1]*255).clip(0, 255).astype(np.uint8), [1, 92])
