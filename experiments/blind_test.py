"""Pages for a blind test: examples + corrected photo + methods (shuffled, unnamed). The key goes to a separate file.
blind_test.py model.pt output_folder key.json"""
import sys, json; sys.path[:0] = ['engine', 'experiments']; from engine import *
G = {'a': (8, 12, 2, 34), 'b': (13, 23, 41, 43), 'c': (30, 16, 47, 39), 'd': (27, 48, 11), 'e': (20, 26, 25), 'f': (15, 29, 28, 42), 'g': (1, 4, 36, 19), 'h': (35, 14, 45, 50)}
FO1 = ['usa_058', 'usa_024', 'lycia_011', 'usa_065', 'y2026_014', 'usa_108', 'usa_014', 'lycia_037', 'usa_087', 'usa_152', 'y2026_048', 'usa_111', 'lycia_020', 'usa_190', 'y2026_030', 'usa_042']
FO2 = ['y2026_036', 'usa_107', 'usa_000', 'usa_028', 'lycia_059', 'usa_139', 'lycia_056', 'lycia_044', 'usa_189', 'lycia_048', 'usa_135', 'usa_142', 'y2026_079', 'usa_112', 'y2026_062', 'usa_049']      # second test: photos never looked at while tuning
FO = FO2 if len(sys.argv) > 5 else FO1
M = Engine(look=sys.argv[1]); out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True); r = np.random.default_rng(int(sys.argv[4]) if len(sys.argv) > 4 else 7); A = {}; f = iter(FO)
def fit(x, w, h): s = min(w/x.shape[1], h/x.shape[0]); x = cv2.resize(x, (int(x.shape[1]*s), int(x.shape[0]*s)), interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC); y = np.full((h, w, 3), 255, np.uint8); a, b = (h-x.shape[0])//2, (w-x.shape[1])//2; y[a:a+x.shape[0], b:b+x.shape[1]] = x; return y
def label(x, t): x = np.pad(x, ((34, 6), (4, 4), (0, 0)), constant_values=255); cv2.putText(x, t, (8, 25), 0, .8, (0, 0, 0), 2); return x
for g, no in G.items():
    o = [load_image(f'data/look_examples/tar{i}.jpg')[0] for i in no]; a = M.extract_look(o, False)['residual'][0]; a2 = M.extract_look(o)['residual'][0]
    for j in range(2):
        name = next(f); im, _ = load_image(f'data/own/{name}.jpg'); c = M.analyze(im); d = M.corrected(f32(shrink(im, 900)), c); Y = {'raw1.0': apply_lut(d, M.get_lut(a, make_recipe(), c)), 'raw1.3': apply_lut(d, M.get_lut(a, make_recipe({'strength': 1.3}), c)), 'new': apply_lut(d, M.get_lut(a2, make_recipe(), c)), 'new1.35': apply_lut(d, M.get_lut(a2, make_recipe({'strength': 1.35}), c))}; s = list(Y); r.shuffle(s); n = f'{g}{j+1}'; A[n] = dict(zip('ABCD', s)); u8 = lambda x: (np.clip(x, 0, 1)*255).astype(np.uint8)
        top = np.hstack([label(fit(x, 300, 200), f'example {i+1}') for i, x in enumerate(o)]+[label(fit(u8(d), 300, 200), 'photo')]); portrait = d.shape[0] > d.shape[1]; bottom = [label(fit(u8(Y[k]), 480 if portrait else 760, 640 if portrait else 560), h) for h, k in zip('ABCD', s)]; bottom = np.hstack(bottom) if portrait else np.vstack([np.hstack(bottom[:2]), np.hstack(bottom[2:])]); w = max(top.shape[1], bottom.shape[1]); cv2.imwrite(str(out/f'{n}.jpg'), np.vstack([np.pad(x, ((0, 0), (0, w-x.shape[1]), (0, 0)), constant_values=255) for x in (top, bottom)])[..., ::-1], [1, 90])
json.dump(A, open(sys.argv[3], 'w')); print(len(A))
