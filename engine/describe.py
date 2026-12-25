"""Describes a look in plain English: a name and a description from measurable features of the LUT residual."""
import numpy as np
from core import grid, oklab
GRID17 = grid(17); OK17 = oklab(GRID17); C17 = np.hypot(OK17[:, 1], OK17[:, 2])
# How often colors occur in ordinary photos: medium lightness and low saturation are more common.
WEIGHT = np.exp(-.5*((OK17[:, 0]-.58)/.24)**2)*np.exp(-.5*(C17/.07)**2); WEIGHT /= WEIGHT.sum(); GRAY = np.array([i*17*17+i*17+i for i in range(17)])
def feature(residual):
    d = np.asarray(residual).reshape(-1, 3); y = OK17+d; C = np.hypot(y[:, 1], y[:, 2]); g = y[GRAY]; L = OK17[GRAY, 0]; r = (C17 > .05) & (C17 < .16); i = lambda v: float(np.interp(v, L, g[:, 0])); w = WEIGHT*(OK17[:, 0] < .42); h = WEIGHT*(OK17[:, 0] > .75)
    return {'warm': float((WEIGHT[:, None]*d)[:, 1:].sum(0)@[.35, .94]), 'pink': float((WEIGHT*d[:, 1]).sum()), 'light': float((WEIGHT*d[:, 0]).sum()), 'contrast': (i(.78)-i(.38))/.40-1, 'black': i(.12)-.12, 'vivid': float(np.log((WEIGHT*r*C).sum()/(WEIGHT*r*C17).sum()+1e-6)), 'shadow': (w[:, None]*d).sum(0)[1:]/w.sum(), 'highlight': (h[:, None]*d).sum(0)[1:]/h.sum()}
def color_name(v):
    c = float(np.hypot(*v)); a = np.degrees(np.arctan2(v[1], v[0])) % 360
    if c < .013: return None
    return next(n for s, n in ((20, 'pink'), (50, 'red'), (80, 'orange'), (112, 'golden'), (165, 'green'), (225, 'teal'), (285, 'blue'), (325, 'purple'), (361, 'pink')) if a < s)
def describe(residual):
    f = feature(residual); s = []
    if f['vivid'] < -1.3: s.append((9, 'black and white'))
    else:
        if abs(f['warm']) > .008: s.append((abs(f['warm'])/.012, 'warm' if f['warm'] > 0 else 'cool'))
        g, p = color_name(f['shadow']), color_name(f['highlight'])
        if g and p and g != p: s.append((2.2, f'shadows {g}, highlights {p}'))
        elif g and np.hypot(*f['shadow']) > 1.6*np.hypot(*f['highlight']): s.append((1.6, f'shadows {g}'))
        if f['vivid'] < -.16: s.append((-f['vivid']/.16, 'calm colors'))
        if f['vivid'] > .12: s.append((f['vivid']/.12, 'vivid colors'))
    if f['black'] > .045: s.append((f['black']/.045, 'faded blacks'))
    if f['contrast'] > .12: s.append((f['contrast']/.12, 'punchy'))
    if f['contrast'] < -.12: s.append((-f['contrast']/.12, 'soft'))
    if f['light'] > .035: s.append((f['light']/.035, 'bright'))
    if f['light'] < -.035: s.append((-f['light']/.035, 'dark'))
    s = [t for _, t in sorted(s, reverse=True)[:3]] or ['barely touches the photo']; t = ', '.join(s); return t[0].upper()+t[1:]
DIFF = [('warm', .010, 'Warmer', 'Cooler'), ('light', .030, 'Brighter', 'Darker'), ('contrast', .11, 'Punchier', 'Softer'), ('vivid', .15, 'More vivid', 'Calmer'), ('black', .035, 'More faded', 'Deeper'), ('pink', .011, 'Pinker', 'Greener')]
def option_names(residuals):
    """Names for the three suggestions: the first is 'Best match', the others are named after how they differ most from the first."""
    F = [feature(a) for a in residuals]; A = ['Best match']
    for f in F: f['vivid'] = max(f['vivid'], -1.4)
    for f in F[1:]:
        if f['vivid'] <= -1.3 < F[0]['vivid'] and 'Black and white' not in A: A.append('Black and white'); continue
        s = sorted(((abs(f[k]-F[0][k])/o, p if f[k] > F[0][k] else n) for k, o, p, n in DIFF), reverse=True); A.append(next((n for _, n in s if n not in A), 'Another take'))
    return A
