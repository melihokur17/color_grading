"""Training of the light network: ordinary photos are damaged at random (dark, faded, color cast) and the network learns to undo it. A part is left undamaged, so it also learns to leave a good photo alone."""
import os, sys, glob, time; H = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [H, H+'/../engine']
import numpy as np, torch, torch.nn.functional as F
from look_data import t_oklab, t_rgb
from light_net import LightNet, correct
from color import ROOT
torch.set_num_threads(int(os.environ.get('THREADS', 3))); NAME, STEP = os.environ.get('NAME', 'light1'), int(os.environ.get('STEPS', 3500)); torch.manual_seed(0); CLEAN = .15
X = np.concatenate([np.load(p)['im'] for p in sorted(glob.glob(str(ROOT/'data'/'plain*.npz')))]); X = torch.from_numpy(X)
def measure():
    o = torch.cat([t_oklab(X[i:i+400, ::4, ::4].float().reshape(-1, 1024, 3)/255) for i in range(0, len(X), 400)]); L = o[..., 0]; q = torch.quantile(L, torch.tensor([.02, .98]), dim=1); m = L.mean(1); r = o[..., 1:].mean(1).norm(dim=-1)
    good = (q[1] > .88) & (q[0] < .33) & (m > .47) & (m < .76) & (r < .035); night = (m < .42) & (q[1] > .72); return good, night
def damage(x, r=None):
    """x: [B,M,3] sRGB 0..1. Mistakes a camera could make."""
    B = len(x); n = lambda s: torch.randn(B, 1, 1)*s; ev = n(.75); si, to = n(.13), n(.05); g = torch.cat([ev*.6931+si+to, ev*.6931-to, ev*.6931-si+to], 2)
    l = torch.where(x <= .04045, x/12.92, ((x+.055)/1.055)**2.4)*torch.exp(g); a = .75; l = torch.where(l < a, l, a+(1-a)*torch.tanh((l-a)/(1-a))); o = t_oklab(torch.where(l <= .0031308, l*12.92, 1.055*l.clamp(min=1e-7)**(1/2.4)-.055)); L = o[..., :1]
    L = .5+(L-.5)*torch.exp(n(.18)-.05); L = L.clamp(0, 1)**torch.exp(n(.12)); p = (torch.rand(B, 1, 1) < .35)*torch.rand(B, 1, 1)*.16; L = p+(1-p)*L; o = torch.cat([L, o[..., 1:]*torch.exp(n(.18)-.05)], 2); y = t_rgb(o).clamp(0, 1); y = (y*255).round()/255
    return torch.where(torch.rand(B, 1, 1) < CLEAN, x, y)
def sample(i, s):
    x = X[i].float().permute(0, 3, 1, 2)/255; k = int(torch.randint(88, 129, (1,))); a, b = [int(torch.randint(0, 129-k, (1,))) for _ in range(2)]; x = F.interpolate(x[:, :, a:a+k, b:b+k], size=(64, 64), mode='area'); return x.flip(3) if torch.rand(1) < .5 else x
def step_loss(m, x, night=None):
    B = len(x); y = x.flatten(2).transpose(1, 2); z = damage(y); z = z if night is None else torch.where(night[:, None, None], y, z); o = t_oklab(z); t = m(o.transpose(1, 2).view(B, 3, 64, 64)); j = torch.randint(0, 4096, (512,)); d = correct(z[:, j], t)-t_oklab(y[:, j]); ta = o[:, j]-t_oklab(y[:, j]); w = torch.tensor([1., 2.2, 2.2]); f = lambda d: ((d*w)**2).sum(-1).mean(1).add(1e-4).sqrt()
    return f(d), f(ta), t
if __name__ == '__main__':
    N = len(X)-300; good, night = measure(); print('good', int(good.sum()), 'night', int(night.sum()), 'all', len(X), flush=True); I1, I2 = [torch.nonzero(q[:N]).ravel() for q in (good, night)]; SI = N+torch.nonzero(good[N:]).ravel(); pick = lambda I, n: I[torch.randint(0, len(I), (n,))]; m = LightNet(); E = {k: v.clone() for k, v in m.state_dict().items()}; op = torch.optim.AdamW(m.parameters(), 2e-3, weight_decay=.02); sc = torch.optim.lr_scheduler.OneCycleLR(op, 2e-3, STEP, pct_start=.1); t0 = time.time(); q = []
    for a in range(1, STEP+1):
        k, ta, t = step_loss(m, sample(torch.cat([pick(I1, 36), pick(I2, 4)]), 64), torch.arange(40) >= 36); L = k.mean()+.002*(t/torch.tensor([1.2, .3, .15, .45, .45, .1, .4])).pow(2).mean(); op.zero_grad(); L.backward(); nn = torch.nn.utils.clip_grad_norm_(m.parameters(), 1.); op.step(); sc.step(); q.append((float(k.mean()), float(ta.mean())))
        with torch.no_grad(): b = min(.998, a/(a+10)); [E[n].lerp_(v, 1-b) for n, v in m.state_dict().items()]
        if a % 400 == 0 or a == STEP:
            m2 = LightNet(); m2.load_state_dict(E); m2.eval(); torch.save(E, ROOT/'models'/f'{NAME}.pt'); s = torch.get_rng_state(); torch.manual_seed(9)
            with torch.inference_mode(): v = [step_loss(m2, sample(SI, 64)) for _ in range(6)]
            torch.set_rng_state(s); k, ta = torch.cat([x[0] for x in v]), torch.cat([x[1] for x in v]); c = ta < .005; print(f'{a:5d} train {np.mean(q[-300:], 0).round(4)}  exam damaged {float(ta[~c].mean()):.4f} -> {float(k[~c].mean()):.4f}   clean {float(ta[c].mean()):.4f} -> {float(k[c].mean()):.4f}  {1000*(time.time()-t0)/a:.0f} ms', flush=True)
