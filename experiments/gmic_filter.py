"""Picks 80 looks from the G'MIC archive for the exam. The part called "train" is no longer used: the model learns only from our own formulas."""
import numpy as np, torch, sys; sys.path.insert(0, 'experiments'); from look_data import t_oklab, GRID
Z = np.load('data/looks.npz'); G = np.load('data/gmic_lut.npz'); ok = lambda l: t_oklab(torch.from_numpy(l.astype(np.float32)/65535)[:, ::2, ::2, ::2].reshape(len(l), -1, 3))
I = t_oklab(torch.tensor(GRID)[::2, ::2, ::2].reshape(1, -1, 3)); w = torch.exp(-.5*(I[0, :, 1:].norm(dim=1)/.10)**2)*torch.tensor([1.]); w = (w/w.sum())[None, :, None]; dz = lambda x: ((x-I)*w.sqrt()*torch.tensor([1., 2., 2.])).flatten(1)
g = dz(ok(G['lut'])); t = dz(torch.cat([ok(Z['film'][Z['film_test'] | Z['film_broken']]), ok(Z['expert'])])); s = g.norm(dim=1); d = torch.cdist(g, t).amin(1); good = (s > .02) & (s < .75) & (d > .035); print('all', len(g), 'too weak/extreme', int(((s <= .02) | (s >= .75)).sum()), 'similar to exam', int((d <= .035).sum()))
D = torch.cdist(g, g); pick = []
for i in torch.nonzero(good).ravel().tolist():
    if not pick or float(D[i, pick].amin()) > .012: pick.append(i)
pick = np.array(pick); r = np.random.default_rng(3); te = r.choice(pick, 80, replace=False); grad = np.array([i for i in pick if i not in set(te) and float(D[i, te].amin()) > .035]); print('unique', len(pick), 'train', len(grad), 'exam', len(te), 'strength median', float(s[grad].median()), 'film/param strength', float(dz(ok(Z['film'])).norm(dim=1).median()), float(dz(ok(Z['par'])).norm(dim=1).median()), 'expert', float(dz(ok(Z['expert'])).norm(dim=1).median())); np.savez('data/gmic_pick.npz', train=G['lut'][grad], exam=G['lut'][te])
