"""Training of LookNet. Content: Open Images (ordinary photos). Look: only our own formulas (parametric, designed, film_like) and blends of them. No look made by anybody else."""
import os, sys, time, json, math; H = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [H, H+'/../engine']
import numpy as np, torch, torch.nn.functional as F, color as R
from look_data import t_oklab, t_rgb, t_lut, GRID, parametric, designed, film_like
from look_net import LookNet
torch.set_num_threads(int(os.environ.get('THREADS', 8))); torch.manual_seed(0); rng = np.random.default_rng(0)
STEP, B, KM, ARM = int(os.environ.get('STEPS', 9000)), 12, 12, float(os.environ.get('LR', 1.2e-3)); NAME = os.environ.get('NAME', 'looknet')
U = np.concatenate([np.load(p)['im'] for p in sorted((R.ROOT/'data').glob('plain*.npz'))]); nT = len(U)-300; U = torch.from_numpy(U); UE = U[:nT]
Uk = F.interpolate(U.permute(0, 3, 1, 2).float()/255, size=(64, 64), mode='area')                     # [N,3,64,64]
par = torch.from_numpy(parametric(3000, 1)); DS, FL = torch.from_numpy(designed(10000)), torch.from_numpy(film_like(6000)); mono, monoF = torch.arange(len(DS)) % 20 == 0, torch.arange(len(FL)) % 12 == 0; GM, fB = torch.cat([DS[~mono], FL[~monoF]]), torch.cat([DS[mono], FL[monoF]]); I = torch.tensor(GRID); Io = t_oklab(I.reshape(-1, 3)).view(17, 17, 17, 3)
def merge(a, b): return t_lut(a.reshape(len(a), -1, 3), b).view_as(a)                             # first a, then b
def strength(l, s): return t_rgb(t_oklab(l)*s+Io*(1-s)).clamp(0, 1)
def look(n):
    r = torch.rand(n); p = par[torch.randint(len(par), (n,))]; b = fB[torch.randint(len(fB), (n,))]; s = lambda a, c: (a+(c-a)*torch.rand(n)).view(-1, 1, 1, 1, 1)
    m, m2 = GM[torch.randint(len(GM), (n,))], GM[torch.randint(len(GM), (n,))]; c = lambda x: x.view(-1, 1, 1, 1, 1)
    l = torch.where(c(r < .22), strength(p, s(.5, 1.3)), torch.where(c(r < .52), strength(m, s(.45, 1.1)), torch.where(c(r < .82), merge(strength(m, s(.4, 1)), strength(p, s(.3, .9))), merge(strength(m, s(.3, .7)), strength(m2, s(.3, .7))))))
    return torch.where((torch.rand(n) < .05).view(-1, 1, 1, 1, 1), b, l)
# content similarity: lets us sample photos of the same kind together
sig = t_oklab(Uk[:nT].permute(0, 2, 3, 1).reshape(nT, 8, 8, 8, 8, 3).mean((2, 4))[:, ::2].reshape(nT, -1, 3)).flatten(1); sig = (sig-sig.mean(0))*torch.tensor([1., 4., 4.]).repeat(sig.shape[1]//3)
KNN = torch.cat([torch.cdist(sig[i:i+400], sig).topk(80, largest=False).indices for i in range(0, nT, 400)])
def shake(x):  # small exposure / white balance changes in every photo before the look
    n = len(x); e = torch.exp2(torch.randn(n, 1, 1, 1)*.18); w = torch.exp(torch.randn(n, 3, 1, 1)*.03); return ((x.clamp(0, 1)**2.2*e*w).clamp(0, 1))**(1/2.2)
def sample(L, k, similar):
    n = len(L); ix = torch.randint(nT, (n, k))
    for i in range(n):
        if similar[i]: ix[i] = KNN[torch.randint(nT, (1,)), torch.randperm(80)[:k]]
    x = shake(Uk[ix.flatten()]); x = torch.where((torch.rand(n*k) < .5).view(-1, 1, 1, 1), x.flip(3), x); y = t_lut(x.permute(0, 2, 3, 1).reshape(n, -1, 3), L).view(n, k, 64, 64, 3); return t_oklab(y).permute(0, 1, 4, 2, 3), ix
def query(L, m=3, px=700, ix=None):
    n = len(L); q = torch.randint(nT, (n, m)) if ix is None else ix; p = torch.randint(128*128, (n, m, px)); x = UE[q].view(n, m, -1, 3).gather(2, p[..., None].expand(-1, -1, -1, 3)).reshape(n, m*px, 3).float()/255; return x, t_lut(x, L)
WEIGHT = torch.tensor([1., 2., 2.])*100
def loss(x, y, res):
    """res: [B,h,17,17,17,3] Oklab residual -> [B,h] mean color difference (roughly dE)"""
    b, h = res.shape[:2]; o, t = t_oklab(x), t_oklab(y); d = t_lut(x.repeat_interleave(h, 0), res.flatten(0, 1)).view(b, h, -1, 3); return ((((o[:, None]+d-t[:, None])*WEIGHT)**2).sum(-1)+.25).sqrt().mean(-1)
def build_basis(K=96):
    with torch.no_grad(): A = torch.cat([t_oklab(look(400).view(400, -1, 3)).view(400, 17, 17, 17, 3)-Io for _ in range(8)])
    n = torch.histogramdd(U[:nT, ::5, ::5].reshape(-1, 3).float()/255*16, bins=[17]*3, range=[-.5, 16.5]*3).hist; w = ((n/n.sum())**.5+2e-3); w = (w/w.max()).clamp(min=.03)[..., None]*torch.tensor([1., 2., 2.])
    X = (A*w).flatten(1); _, S, V = torch.pca_lowrank(X, q=K, center=False, niter=4); print('explained by basis', round(float((S**2).sum()/(X**2).sum()), 4)); return ((V.T*(S[:, None]/len(X)**.5)).view(K, 17, 17, 17, 3)/w).flatten(1)
if __name__ == '__main__':
    t0 = time.time(); M = LookNet(build_basis()); print('parameters M', sum(p.numel() for p in M.parameters())/1e6, 'content', nT, 'looks', len(par)+len(DS)+len(FL), 'preparation s', round(time.time()-t0))
    if os.environ.get('WARMUP'):
        d = torch.load(R.ROOT/'models'/os.environ['WARMUP'], weights_only=True)['model']; full = d['basis'].shape == M.basis.shape and os.environ.get('FULL'); print('warm-up', 'full' if full else 'body', M.load_state_dict({k: v for k, v in d.items() if full or k not in ('basis', 'out.weight', 'out.bias')}, strict=False).missing_keys)
    with torch.no_grad(): w = M.out.weight.view(M.heads, M.K, -1); w[1:] += torch.randn_like(w[1:])*(w[0].std()*.15+2e-4); M.out.bias.view(M.heads, M.K)[1:] += torch.randn(M.heads-1, M.K)*.02      # heads that start from zero would stay equal forever, this breaks the symmetry
    opt = torch.optim.AdamW(M.parameters(), ARM, weight_decay=.02, betas=(.9, .98)); sch = torch.optim.lr_scheduler.LambdaLR(opt, lambda i: min(1, i/300)*(.03+.97*.5*(1+math.cos(math.pi*min(1, i/STEP))))); ema = {k: v.clone() for k, v in M.state_dict().items()}; slide = []; t0 = time.time()
    follow, first = R.ROOT/'models'/f'{NAME}_resume.pt', 0
    if follow.exists(): d = torch.load(follow, weights_only=True); M.load_state_dict(d['model']); opt.load_state_dict(d['opt']); sch.load_state_dict(d['sch']); ema, first = d['ema'], d['step']; torch.manual_seed(first); rng = np.random.default_rng(first); print('goes on from step', first, flush=True)
    for i in range(first, STEP):
        with torch.no_grad():
            L = look(B); k = int(rng.choice([1, 2, 3, 4, 5, 6, 8, 12], p=[.17, .12, .17, .14, .15, .09, .1, .06])); bz_ = torch.rand(B) < .45; o, ix = sample(L, k, bz_); q = torch.randint(nT, (B, 3)); q[:, 0] = torch.where(torch.rand(B) < .5, KNN[ix[:, 0], torch.randint(80, (B,))], q[:, 0]); x, y = query(L, ix=q)
        e = loss(x, y, M.residual(M(o, torch.ones(B, k, dtype=torch.bool)))); m0 = e[:, 0]; width = torch.minimum(m0.detach(), e[:, 1:].amin(1)); total = (m0+.6*width+.04*e[:, 1:].mean(1)).mean()
        opt.zero_grad(); total.backward(); torch.nn.utils.clip_grad_norm_(M.parameters(), 1.); opt.step(); sch.step(); slide.append((float(m0.mean()), float(torch.minimum(m0, e[:, 1:].amin(1)).mean())))
        if i % 10 == 0:
            d = min(.995, i/(i+200)); [ema[a].lerp_(v, (1-d)*3 if d > .9 else 1-d) if v.is_floating_point() else None for a, v in M.state_dict().items()]
        if i in (50, 200) or (i+1) % 500 == 0: a = np.array(slide[-500:]).mean(0); print(f'{i+1:6d}  one {a[0]:.3f}  best of three {a[1]:.3f}  {(time.time()-t0)/(i+1-first)*1000:.0f} ms/step', flush=True); torch.save({'model': ema, 'step': i+1}, R.ROOT/'models'/f'{NAME}.pt'); torch.save({'model': M.state_dict(), 'opt': opt.state_dict(), 'sch': sch.state_dict(), 'ema': ema, 'step': i+1}, follow)
    json.dump(slide[::20], open(R.ROOT/'experiments'/'results'/f'{NAME}_curve.json', 'w'))
