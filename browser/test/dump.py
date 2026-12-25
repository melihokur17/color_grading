"""Right answers from the Python engine for browser/test/compare.mjs. Usage: dump.py folder photo.jpg ... (3 or more photos)"""
import json, sys; from pathlib import Path; import numpy as np
K = Path(__file__).resolve().parents[2]; sys.path[:0] = [str(K/'engine'), str(K/'app')]
from engine import *; from core import find_faces; from describe import describe, option_names; from example import crop_border; from phrases import parse
O = Path(sys.argv[1]); O.mkdir(parents=True, exist_ok=True); M = Engine(); J = {'photos': []}; w = lambda n, x: (O/n).write_bytes(np.ascontiguousarray(x).tobytes()); IM = [load_image(p, 2400)[0] for p in sys.argv[2:]]
R = [{}, {'strength': .7, 'option': 1}, {'strength': 1.3, 'warmth': .4, 'tint': -.3, 'brightness': .3, 'contrast': .5, 'vibrance': .4, 'fade': .2, 'option': 2}, {'warmth': -.5, 'brightness': -.4, 'contrast': -.5, 'vibrance': -.6, 'skin': .3}, {'vibrance': -1.}, {'correction': .4, 'vignette': .6}]
t = M.extract_look([shrink(x, 900) for x in IM[:3]]); one = M.extract_look([shrink(IM[0], 900)]); w('look3.f4', t['residual']); w('look1.f4', one['residual']); J['spread'] = t['spread']; J['describe'] = [describe(a) for a in t['residual']]; J['names'] = option_names(t['residual']); J['describe1'] = [describe(a) for a in one['residual']]; J['names1'] = option_names(one['residual'])
for i, im in enumerate(IM):
    w(f'{i}.rgb', im); c = M.analyze(im); h = shrink(im, 1000); w(f'{i}.corrected.f4', M.corrected(f32(h), c)); L = []
    for j, r in enumerate(R): r = make_recipe(r); w(f'{i}.lut{j}.f4', M.get_lut(t['residual'][r['option']], r, c))
    w(f'{i}.out.rgb', M.process(im, c, t['residual'][0], make_recipe(R[5]))); x = im[:, :600]; s = np.full((x.shape[0]+500, x.shape[1], 3), 18, np.uint8); s[220:220+x.shape[0]] = x; s[60:90, 40:300] = 240; w(f'{i}.screen.rgb', s); d = crop_border(s)
    J['photos'].append({'width': im.shape[1], 'height': im.shape[0], 'faces': [[float(v) for v in f[:5]] for f in find_faces(shrink(im, 1280))], 'light': c['light'].tolist(), 'shadow': float(c['shadow']), 'skin': c['skin_m'].tolist(), 'screen': [s.shape[1], s.shape[0]], 'crop': [d.shape[1], d.shape[0]], 'same': crop_border(im).shape == im.shape})
J['recipes'] = R; J['say'] = []
import re; T = [a for a, _ in eval('['+re.search(r'CASES = \[(.*?)\]\n    for', (K/'app'/'phrases.py').read_text(encoding='utf-8'), re.S)[1]+']')]
for m in T+['warmer, but less contrast and no grain', 'make the corners brighter', 'way too green!', 'much more colorful please', 'a bit darker then a bit cooler', 'make it look like an old photo but less yellow', 'too little light', 'faces are too red', 'remove everything', 'reset the warmth']:
    for r in ({}, {'warmth': .9, 'grain': .4, 'fade': .5, 'vibrance': -.7, 'skin': .5, 'strength': 1.45, 'vignette': .3, 'option': 2, 'correction': 0.}): r = make_recipe(r); y, s, a = parse(m, r); J['say'].append([m, r, y, s, a])
(O/'answers.json').write_text(json.dumps(J)); print(len(IM), 'photos', len(J['say']), 'sentences')
