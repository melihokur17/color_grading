"""Basic guarantees of the engine: identity LUT, joining strips, black and white, limits."""
import sys, time; sys.path.insert(0, 'engine'); from engine import *
im, ex = load_image('data/own/usa_014.jpg'); r0 = make_recipe()
class Bare(Engine):
    def __init__(s): s.lock = threading.Lock()
M = Bare(); h, w = im.shape[:2]; c = {'light': np.zeros(7, np.float32), 'a': np.zeros((8, 8), np.float16), 'b': np.full((8, 8), .2, np.float16), 'shadow': 0., 'skin_m': np.zeros((0, 3), np.float32), 'skin_s': np.zeros((0, 3, 3), np.float32)}
L = M.get_lut(None, r0, c); print('identity LUT', float(np.abs(L-GRID33.reshape(33, 33, 33, 3)).max())); print('identity light', float(np.abs(M._light_lut(c['light'])-GRID33.reshape(33, 33, 33, 3)).max()))
t = time.time(); y = M.process(im, c, None, r0); print('whole chain, untouched: largest difference', int(np.abs(y.astype(int)-im).max()), 'mean', float((y.astype(float)-im).mean().round(3)), 's', round(time.time()-t, 2))
c['shadow'] = .5; c['a'] = np.random.rand(40, 60).astype(np.float16)*.2; full = M.corrected(f32(im), c); par = np.concatenate([M.corrected(f32(im[a:b]), c, None, (a, b), (h, w)) for a, b in ((0, 300), (300, 700), (700, h))]); print('strip joining error', float(np.abs(full-par).max()))
for k, v in [('warmth', 1), ('warmth', -1), ('tint', 1), ('tint', -1), ('brightness', 1), ('brightness', -1), ('contrast', 1), ('contrast', -1), ('vibrance', 1), ('vibrance', -1), ('fade', 1)]:
    L = M.get_lut(None, make_recipe({k: v}), c); gray = L[range(33), range(33), range(33)]; print(f'{k:9s}{v:+d} gray rises {bool((np.diff(gray@LUMA) > -1e-4).all())} range {L.min():.3f} {L.max():.3f} mid gray {gray[16].round(3)}')
print(make_recipe({'strength': 9, 'option': 7, 'x': 1, 'skin': None, 'brightness': float('nan'), 'grain': '1'}))
