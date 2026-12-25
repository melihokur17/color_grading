"""Light correction: a small network estimates the exposure, white balance and contrast of the photo; then local shadow lifting. The photo is not redrawn, only brightness and color change."""
import torch, torch.nn as nn
from look_net import stats
SCALE = torch.tensor([1.2, .30, .15, .45, .45, .10, .40])      # exposure (EV), warmth, tint, gamma, contrast, black, saturation: limits of the largest change
M1 = torch.tensor([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]]); M2 = torch.tensor([[.2104542553, .7936177850, -.0040720468], [1.9779984951, -2.4285922050, .4505937099], [.0259040371, .7827717662, -.8086757660]]); I1, I2 = torch.linalg.inv(M1), torch.linalg.inv(M2)
def linear(x): return torch.where(x <= .04045, x/12.92, ((x.clamp(min=0)+.055)/1.055)**2.4)
def push(l, k):
    """Raises or lowers linear light by a factor k; black stays black, white stays white, the sky does not clip, snow does not turn gray."""
    return torch.where(k > 1, l*k/(1+(k-1)*l.clamp(min=0)**1.5), l*k/(1+(k-1)*l**3))
def correct(x, t):
    """x: [B,M,3] sRGB, t: [B,7] -> Oklab [B,M,3]. No change when t = 0."""
    ev, warm, tint, ga, con, black, sat = [t[:, i, None] for i in range(7)]; k = torch.stack([ev*.6931+warm*.5+tint*.5, ev*.6931-tint*.5, ev*.6931-warm*.5+tint*.5], -1); y = push(linear(x), torch.exp(k))
    o = ((y@M1.T).clamp(min=1e-9)**(1/3))@M2.T; L = o[..., 0].clamp(1e-4, 1); L = ((L-black)/(1-black)).clamp(min=1e-4); L = L**torch.exp(-ga); L = L+con*(L-.5)*4*L*(1-L)*.9; L = L.clamp(0, 1)
    return torch.cat([L[..., None], o[..., 1:]*torch.exp(sat)[..., None]], -1)
class LightNet(nn.Module):
    def __init__(s, d=160):
        super().__init__(); c = lambda i, o: nn.Sequential(nn.Conv2d(i, o, 3, 2, 1), nn.GroupNorm(8, o), nn.GELU())
        s.enc = nn.Sequential(c(3, 24), c(24, 48), c(48, 96), c(96, 128)); s.f = nn.Sequential(nn.Linear(256+56, d), nn.LayerNorm(d), nn.GELU(), nn.Dropout(.1), nn.Linear(d, d), nn.GELU(), nn.Linear(d, 7)); nn.init.zeros_(s.f[-1].weight); nn.init.zeros_(s.f[-1].bias)
    def forward(s, o):
        """o: [B,3,64,64] Oklab"""
        f = s.enc(torch.cat([(o[:, :1]-.5)*2, o[:, 1:]*8], 1)).flatten(2); return torch.tanh(s.f(torch.cat([f.mean(2), f.amax(2), stats(o)], 1)))*SCALE
