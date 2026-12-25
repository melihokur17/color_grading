"""LookNet: predicts 3 candidate looks (17^3 LUTs) from k example photos. About 3.3M parameters, milliseconds on a CPU."""
import torch, torch.nn as nn
SIZE = 64
def stats(o, n=16):
    """o: [N,3,H,W] Oklab -> hand-picked summary: lightness quantiles, mean and spread of color in 6 lightness zones."""
    x = o.flatten(2); L = x[:, 0]; q = torch.quantile(L, torch.linspace(.01, .99, n).to(L), dim=1).T
    m = torch.linspace(.08, .95, 6).to(L); w = torch.exp(-.5*((L[..., None]-m)/.1)**2)+1e-5; s = w.sum(1); p = s/s.sum(1, keepdim=True)
    ab = x[:, 1:].transpose(1, 2); mu = torch.einsum('nmk,nmc->nkc', w, ab)/s[..., None]; m2 = torch.einsum('nmk,nmc->nkc', w, ab**2)/s[..., None]; sd = (m2-mu**2).clamp(min=1e-8).sqrt()
    aq = torch.quantile(ab, torch.tensor([.02, .1, .5, .9, .98]).to(L), dim=1).permute(1, 0, 2).flatten(1)
    return torch.cat([q, p, mu.flatten(1)*8, sd.flatten(1)*8, aq*6], 1)            # 16+6+12+12+10 = 56
class Residual(nn.Module):
    def __init__(s, d): super().__init__(); s.a = nn.Sequential(nn.LayerNorm(d), nn.Linear(d, d*2), nn.GELU(), nn.Linear(d*2, d))
    def forward(s, x): return x+s.a(x)
class LookNet(nn.Module):
    def __init__(s, basis, heads=3, d=320):
        super().__init__(); s.register_buffer('basis', basis); K = basis.shape[0]; s.heads, s.K = heads, K
        c = lambda i, o: nn.Sequential(nn.Conv2d(i, o, 3, 2, 1), nn.GroupNorm(8, o), nn.GELU())
        s.enc = nn.Sequential(c(3, 32), c(32, 64), nn.Conv2d(64, 64, 3, 1, 1, groups=64), nn.Conv2d(64, 96, 1), nn.GELU(), c(96, 128), c(128, 192))
        s.inp = nn.Linear(192*2+56, d); s.f1 = nn.Sequential(Residual(d), Residual(d)); s.attn = nn.Linear(d, 4); s.merge = nn.Linear(d*6+3, d); s.f2 = nn.Sequential(Residual(d), Residual(d), Residual(d)); s.out = nn.Linear(d, heads*K); nn.init.zeros_(s.out.weight); nn.init.zeros_(s.out.bias)
        s.n = nn.LayerNorm(d)
    def forward(s, o, mask):
        """o: [B,k,3,64,64] Oklab, mask: [B,k] -> coefficients [B,heads,K]"""
        B, k = mask.shape; x = o.flatten(0, 1); y = torch.cat([(x[:, :1]-.5)*2, x[:, 1:]*8], 1); f = s.enc(y).flatten(2); z = s.f1(s.inp(torch.cat([f.mean(2), f.amax(2), stats(x)], 1))).view(B, k, -1)
        m = mask[..., None].float(); n = m.sum(1); mu = (z*m).sum(1)/n; sd = (((z-mu[:, None])**2*m).sum(1)/n+1e-6).sqrt()
        a = s.attn(z).masked_fill(~mask[..., None], -1e4).softmax(1); at = torch.einsum('bkq,bkd->bqd', a, z).flatten(1); lk = torch.log(n)
        return s.out(s.n(s.f2(s.merge(torch.cat([mu, sd, at, lk, 1/n, n.sqrt()/3], 1))))).view(B, s.heads, s.K)
    def residual(s, coefs): return (coefs@s.basis).unflatten(-1, (17, 17, 17, 3))         # Oklab residual, [...,17,17,17,3]
