"""Library of looks (LUTs) for training. Look = 17^3 sRGB->sRGB map. The training/test split is made here."""
import os, sys; sys.path.insert(0, os.path.dirname(__file__))
import numpy as np, torch, torch.nn.functional as F, color as R
g = np.linspace(0, 1, 17, dtype=np.float32); GRID = np.stack(np.meshgrid(g, g, g, indexing='ij'), -1)
TM1, TM2 = torch.tensor(R.M1), torch.tensor(R.M2); TI1, TI2 = torch.linalg.inv(TM1), torch.linalg.inv(TM2)
def t_oklab(x):
    l = torch.where(x <= .04045, x/12.92, ((x.clamp(min=0)+.055)/1.055)**2.4); l = l@TM1.T.to(x); return (l.sign()*(l.abs()+1e-9)**(1/3))@TM2.T.to(x)
def t_rgb(o):
    l = ((o@TI2.T.to(o))**3)@TI1.T.to(o); return torch.where(l <= .0031308, l*12.92, 1.055*l.clamp(min=1e-7)**(1/2.4)-.055)
def t_lut(x, lut):
    """x: [B,M,3] sRGB, lut: [B,17,17,17,C] -> [B,M,C]"""
    v = lut.permute(0, 4, 1, 2, 3); y = F.grid_sample(v, (x.flip(-1)*2-1)[:, None, None], mode='bilinear', padding_mode='border', align_corners=True); return y[:, :, 0, 0].transpose(1, 2)
def parametric(n, seed=0, intensity=1.):
    """Random looks of the kind a person could make: curve, fade, split toning, warmth, saturation, shifting hue bands."""
    r = np.random.default_rng(seed); o0 = R.oklab(GRID.reshape(-1, 3)); C = np.empty((n, 17, 17, 17, 3), np.float32); h0 = np.arctan2(o0[:, 2], o0[:, 1]); c0 = np.hypot(o0[:, 1], o0[:, 2])
    for i in range(n):
        s = intensity; L = o0[:, 0].copy(); ko = np.exp(r.normal(0, .22*s)); pv = r.uniform(.45, .7); L = pv+(L-pv)*ko+r.normal(0, .05*s)
        if r.random() < .5: k = r.uniform(0, 1.1*s); L = L+k*.12*np.sin(2*np.pi*np.clip(L, 0, 1))*r.choice([-1, 1], p=[.75, .25])
        if r.random() < .45: a = r.uniform(0, .16*s); L = a+(1-a)*np.maximum(L, 0)
        if r.random() < .3: a = r.uniform(0, .12*s); L = np.minimum(L, 1)*(1-a)
        sat = np.exp(r.normal(-.05, .3*s)); h, c = h0.copy(), c0*sat
        if r.random() < .6:
            for m in np.arange(6)*np.pi/3+r.uniform(0, 1): w = np.exp(-.5*(np.angle(np.exp(1j*(h0-m)))/.42)**2); h += w*r.normal(0, .16*s); c *= np.exp(w*r.normal(0, .25*s)); L += w*np.minimum(c0/.15, 1)*r.normal(0, .03*s)
        ab = np.stack([c*np.cos(h), c*np.sin(h)], 1); w = np.clip(L, 0, 1)[:, None]
        direction = lambda b: b*np.array([np.cos(t_ := r.uniform(0, 2*np.pi)), np.sin(t_)])
        ab += np.array([r.normal(0, .010*s), r.normal(0, .022*s)])
        if r.random() < .75: ab += (1-w)**r.uniform(1, 3)*direction(abs(r.normal(0, .035*s)))+w**r.uniform(1, 3)*direction(abs(r.normal(0, .03*s)))
        if r.random() < .5: k = r.uniform(0, .8); ab *= 1-k*np.clip((np.abs(w-.5)*2), 0, 1)**3
        C[i] = np.clip(R.inverse_oklab(np.concatenate([L[:, None], ab], 1).astype(np.float32)), 0, 1).reshape(17, 17, 17, 3)
    return C
def designed(n, seed=7):
    """Random looks built the way colorists and film simulations work: a curve per color channel, lift/gamma/gain wheels, mixed channels, hues pulled together, tinted black and white. Only formulas, no look of anybody else."""
    r = np.random.default_rng(seed); G = GRID.reshape(-1, 3); C = np.empty((n, 17, 17, 17, 3), np.float32); W = np.array([.299, .587, .114], np.float32); lin = lambda x: np.where(x <= .04045, x/12.92, ((np.maximum(x, 0)+.055)/1.055)**2.4); srgb = lambda x: np.where(x <= .0031308, x*12.92, 1.055*np.maximum(x, 1e-7)**(1/2.4)-.055)
    cast = lambda s: r.normal(0, 1.3*s)*np.array([1, 0, -1])/2**.5*1.2+r.normal(0, .6*s)*np.array([1, -2, 1])/6**.5*1.2          # warm-cool more often than green-pink, as in real edits
    def curves(x):         # black point, white point, bend and contrast, mostly shared, partly different for every channel
        a, b, g, k = r.normal(0, .035)+cast(.035), 1-abs(r.normal(0, .04))+cast(.035), np.exp(r.normal(0, .16)+cast(.12)), r.normal(.35, .45)+cast(.22)
        y = np.clip(x, 0, 1)**g; y = y+k*(y-.5)*2*y*(1-y); return a+(b-a)*y
    def wheels(x):         # shadows, middle and lights get their own color
        t = lambda s: cast(s)+r.normal(0, .3*s); return np.maximum(x*(1+t(.09))+t(.045)*(1-x), 0)**np.exp(-t(.16))
    def channels(x):       # like a film that sees colors differently; gray stays gray
        m = np.eye(3)+r.normal(0, r.uniform(.04, .16), (3, 3)); return srgb(np.maximum(lin(x)@(m/m.sum(1, keepdims=True)).T, 0))
    def shoulder(x):       # soft lights and soft shadows of film
        e, p = np.exp(r.normal(.1, .3)), r.uniform(1.1, 1.7); y = lin(np.clip(x, 0, 1))*e*2; y = y**p/(y**p+.6); return srgb(y/(((e*2)**p)/((e*2)**p+.6)))
    def pull(x):           # hues move toward one or two main colors, the others fade
        o = R.oklab(np.clip(x, 0, 1).astype(np.float32)); c, h = np.hypot(o[:, 1], o[:, 2]), np.arctan2(o[:, 2], o[:, 1]); a = r.uniform(-np.pi, np.pi); A = [a, a+np.pi+r.normal(0, .5)][:r.integers(1, 3)]; d = np.stack([np.angle(np.exp(1j*(m-h))) for m in A]); j = np.abs(d).argmin(0); d = d[j, np.arange(len(h))]
        h = h+d*r.uniform(.1, .7)*np.exp(-.5*(d/1.1)**2); c = c*(1-r.uniform(0, .7)*np.clip(np.abs(d)/1.6, 0, 1)); return R.inverse_oklab(np.stack([o[:, 0], c*np.cos(h), c*np.sin(h)], 1).astype(np.float32))
    def saturation(x): y = (x@W)[:, None]; return y+(x-y)*np.exp(r.normal(-.12, .3))
    def tint(x):           # shadows and lights in two colors
        y = np.clip(x@W, 0, 1)[:, None]; a, b = (v-(v@W) for v in (cast(1), cast(1))); return x+a/np.linalg.norm(a)*abs(r.normal(0, .07))*(1-y)**r.uniform(1, 3)+b/np.linalg.norm(b)*abs(r.normal(0, .06))*y**r.uniform(1, 3)
    steps = [curves, wheels, channels, shoulder, pull, saturation, tint]; chance = np.array([.55, .4, .4, .3, .35, .45, .4])
    for i in range(n):
        while True:
            x = G; use = [s for s, c in zip(steps, r.random(7) < chance) if c] or [curves]
            for s in r.permutation(len(use)): x = np.clip(use[s](x), -.2, 1.2)
            if i % 20 == 0: v = r.dirichlet((3, 5, 2)); x = tint(curves(np.repeat(x@v[:, None], 3, 1)))        # every 20th is black and white
            x = np.clip(x, 0, 1); d = np.sqrt((((R.oklab(x.astype(np.float32))-R.oklab(G))*[1, 2, 2])**2).sum(1).mean())
            if (.03 < d < .34 or i % 20 == 0) and np.isfinite(x).all(): break
        C[i] = x.reshape(17, 17, 17, 3)
    return C
def film_like(n, seed=9):
    """Random films from the physics of film: three layers that see overlapping colors, an S-curve of density for each, dyes that also darken their neighbors, a base with its own tint. The numbers are random, no real film is copied."""
    r = np.random.default_rng(seed); G = GRID.reshape(-1, 3); C = np.empty((n, 17, 17, 17, 3), np.float32); wc, gm = np.array([1, 0, -1])/2**.5, np.array([1, -2, 1])/6**.5; cast = lambda s: r.normal(0, 1.5*s)*wc+r.normal(0, .7*s)*gm
    lin = np.where(G <= .04045, G/12.92, ((G+.055)/1.055)**2.4); srgb = lambda x: np.where(x <= .0031308, x*12.92, 1.055*np.maximum(x, 1e-7)**(1/2.4)-.055)
    def mix(s, sign): m = np.eye(3)+sign*np.abs(r.normal(0, s, (3, 3)))*(1-np.eye(3)); return m/m.sum(1, keepdims=True)
    for i in range(n):
        while True:
            see, dye, top = mix(r.uniform(.02, .12), r.choice([-1, 1], p=[.6, .4])), mix(r.uniform(.02, .15), r.choice([-1, 1], p=[.6, .4])), r.uniform(1.6, 3.2); steep, speed = np.exp(r.normal(.38, .2)+cast(.07)), r.normal(0, .12)+cast(.05); base, cap = np.abs(r.normal(0, .02))+np.maximum(cast(.018), -.02), np.maximum(top+cast(.12), .8)
            def develop(x): e = np.log10(np.maximum(x@see.T, 0)+.0015); d = cap/(1+np.exp(2.3*steep*(e+.95+speed))); return 10**-(np.maximum(d@dye.T, 0)+base)
            y = develop(lin); w = develop(np.ones((1, 3))).max(); gray = float(np.exp(r.normal(0, .22))*.18); a = float(develop(np.full((1, 3), .18)).mean())/w; k = np.clip(np.log(gray)/np.log(max(a, 1e-3)), .45, 1.8); x = np.clip(srgb((y/w)**k*r.uniform(.88, 1)), 0, 1); lift = max(0, r.normal(.0, .035)); x = lift+(1-lift)*x
            if i % 12 == 0: x = np.repeat((x@r.dirichlet((3, 5, 2)))[:, None], 3, 1)*(1+cast(.03))
            x = np.clip(x, 0, 1); d = np.sqrt((((R.oklab(x.astype(np.float32))-R.oklab(G))*[1, 2, 2])**2).sum(1).mean())
            if (.03 < d < .34 or i % 12 == 0) and np.isfinite(x).all(): break
        C[i] = x.reshape(17, 17, 17, 3)
    return C
def film():
    z = np.load(R.ROOT/'data'/'film_lut.npz', allow_pickle=False); name = [str(a) for a in z['name']]; X = (z['lut']/65535.).astype(np.float32)
    stem = lambda a: a.split('/')[-1].replace('.png', '').rstrip('+-_ 0123456789').split(' ++')[0].split(' --')[0].rstrip('+- ')
    sb = np.array([a.startswith('Black') for a in name]); r = np.random.default_rng(5); ks = sorted({stem(a) for a in name if a.startswith('Color') and 'Creative' not in a}); held = set(r.choice(ks, len(ks)//5, replace=False))
    test = np.array([('Creative' in a) or ('Ilford' in a) or (stem(a) in held) for a in name]); broken = np.array(['ColorNegative' in a or 'IR 400' in a for a in name]); return X, name, sb, test, broken
def expert():
    import cv2
    V = R.ROOT/'data'/'pst50'; k = lambda d, i: cv2.resize(R.read(V/d/f'{i:02d}.png'), (384, 216), interpolation=cv2.INTER_AREA).reshape(-1, 3); C = []
    for i in range(1, 51): l = R.match_colors(k('content_709', i), k('paired_gt', i)); C.append(R.apply_lut(GRID.reshape(1, -1, 3), l)[0].reshape(17, 17, 17, 3))
    return np.stack(C)
if __name__ == '__main__':
    import time; t = time.time(); P = parametric(3000, 1); X, name, sb, te, bz = film(); U = expert()
    np.savez(R.ROOT/'data'/'looks.npz', par=(P*65535).astype(np.uint16), expert=(U*65535).astype(np.uint16), film=(X*65535).astype(np.uint16), film_sb=sb, film_test=te, film_broken=bz, film_name=name)
    x = torch.rand(2, 500, 3); I = torch.tensor(GRID)[None].repeat(2, 1, 1, 1, 1); print('identity LUT error', float((t_lut(x, I)-x).abs().max()), 'oklab', float((t_rgb(t_oklab(x))-x).abs().max()))
    print('film train', int((~te & ~bz & ~sb).sum()), 'film test color', int((te & ~bz & ~sb).sum()), 'expert', len(U), 'time', round(time.time()-t))
