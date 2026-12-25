"""View how well looks are captured: each row is one group of examples; examples on the left, then for each photo corrected | deviation | option 0,1,2."""
import sys; sys.path[:0] = ['engine', 'experiments']; from engine import *; import color as R
G = {'warm desert': (8, 12, 2, 34), 'teal gloom': (13, 23, 41, 43), 'green vintage': (30, 16, 47, 39), 'blue night': (27, 48, 11), 'dusty pink': (20, 26, 25), 'dark coffee': (15, 29, 28, 42)}
lab = lambda x: cv2.cvtColor(x.reshape(-1, 1, 3).astype(np.float32), cv2.COLOR_RGB2LAB).reshape(-1, 3)
def deviation(ex, a=4):
    oi = np.load('data/plain.npz')['im'][:400, ::4, ::4]; f = lambda P: (np.mean([p.mean(0) for p in P], 0), np.mean([np.cov(p.T) for p in P], 0)+(np.cov(np.array([p.mean(0) for p in P]).T, bias=True) if len(P) > 1 else 0)); m0, c0 = f([lab(f32(x)) for x in oi]); m1, c1 = f([lab(f32(cv2.resize(x, (64, 64), interpolation=cv2.INTER_AREA))) for x in ex]); w = len(ex)/(len(ex)+a); T = R.mkl_T(c0, c1)
    X = lab(GRID33); Y = X+w*((X-m0)@T.T+m1-X); return np.clip(R.inverse_lab(Y.astype(np.float32)), 0, 1).reshape(33, 33, 33, 3).astype(np.float32)
if __name__ == '__main__':
    M = Engine(look=sys.argv[1]); F = [load_image(f'data/own/{a}.jpg')[0] for a in sys.argv[3:]]; C = [M.analyze(x) for x in F]; W = 230; S = []; pad = lambda x: np.pad(x, ((0, W-x.shape[0]), (0, W-x.shape[1]), (0, 0)), constant_values=255)
    for name, g in G.items():
        o = [load_image(f'data/look_examples/tar{i}.jpg')[0] for i in g]; t = M.extract_look(o); s = np.full((W, W, 3), 255, np.uint8); L0 = deviation(o)
        for i, x in enumerate(o[:4]): x = cv2.resize(x, (W//2-2, W//2-2), interpolation=cv2.INTER_AREA); s[i//2*W//2:i//2*W//2+W//2-2, i%2*W//2:i%2*W//2+W//2-2] = x
        row = [s]
        for x, c in zip(F, C): d = M.corrected(f32(shrink(x, W)), c); row += [pad((np.clip(y, 0, 1)*255).astype(np.uint8)) for y in [d, apply_lut(d, L0)]+[apply_lut(d, M.get_lut(a, make_recipe(), c)) for a in t['residual']]]
        S.append(np.hstack(row)); print(name, 'spread', round(t['spread'], 3), [round(float(np.linalg.norm(a, axis=-1).mean()), 3) for a in t['residual']])
    cv2.imwrite(sys.argv[2], cv2.cvtColor(np.vstack(S), cv2.COLOR_RGB2BGR), [1, 88])
