"""Is it memorizing? Same measurement on training looks and unseen looks; also a mix with the deviation method."""
import os, sys; os.environ['THREADS'] = '6'
import train as E, exam, torch, numpy as np
M = exam.load(sys.argv[1]); Z = E.Z; T = {'film train': E.fR, 'film exam': E.fl[torch.from_numpy(E.te & ~E.sb & ~E.bz)], 'param train': E.par[:100], 'param new': torch.from_numpy(E.np.clip(__import__('look_data').parametric(100, 777), 0, 1)), 'expert': torch.from_numpy(Z['expert'].astype(np.float32)/65535)}
with torch.inference_mode():
    for name, L in T.items():
        torch.manual_seed(5); L = L[torch.randperm(len(L))[:50]]; s = []
        for k in (1, 4, 8): e = []; [(o := E.sample(L, k, torch.zeros(len(L), dtype=torch.bool))[0], q := E.query(L), e.append(E.loss(*q, M.residual(M(o, torch.ones(len(L), k, dtype=torch.bool)))))) for _ in range(3)]; e = torch.stack(e); s.append((float(e[..., 0].mean()), float(e.amin(-1).mean())))
        q = E.query(L); print(f'{name:14s} untouched {float(E.loss(*q, torch.zeros(len(L), 1, 17, 17, 17, 3)).mean()):.2f}', *['k one %.2f three %.2f |' % x for x in s])
