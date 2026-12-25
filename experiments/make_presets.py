"""The built-in looks that ship with the app. Our own design; the cover photo is in the public domain (LICENSES.md). Every look has three variants.
make_presets.py overview.jpg cover_photo.jpg [more photos for the overview]"""
import sys, json; sys.path.insert(0, 'engine'); from engine import *; from describe import describe, OK17, option_names
D = lambda a: np.array([np.cos(np.radians(a)), np.sin(np.radians(a))], np.float32)       # Oklab hue angle: 25 red, 60 orange, 95 yellow, 140 green, 195 teal, 250 blue, 305 purple, 350 pink
def make(con=0, brightness=0, faded=0, peak=0, sat=0, shadow=None, bright=None, overall=None, band=()):
    L, a = OK17[:, 0].copy(), OK17[:, 1:].copy(); C = np.hypot(*a.T); h = np.arctan2(a[:, 1], a[:, 0]); L = np.maximum(L, 1e-5)**np.exp(-.62*brightness); L = L+con*(L-.52)*4*L*(1-L); L = np.clip(L, 0, 1); dh, dc, dl = np.zeros_like(C), np.zeros_like(C), np.zeros_like(C)
    for center, width, shift, ks, kl in band: w = np.exp(-.5*(np.angle(np.exp(1j*(h-np.radians(center))))/np.radians(width))**2); dh += w*np.radians(shift); dc += w*ks; dl += w*kl*np.minimum(C/.12, 1)
    L = np.clip(L+dl, 0, 1); C2 = C*np.exp(sat+dc) if sat > -5 else C*0; h2 = h+dh; ab = np.stack([C2*np.cos(h2), C2*np.sin(h2)], 1); w = L[:, None]; ab *= 1-.25*np.clip(np.abs(w-.5)*2, 0, 1)**4
    if shadow: ab += (1-w)**1.6*np.clip(w/.12, 0, 1)*shadow[1]*D(shadow[0])
    if bright: ab += w**1.8*np.clip((1.06-w)/.25, .25, 1)*bright[1]*D(bright[0])
    if overall: ab += np.clip(w/.2, 0, 1)*overall[1]*D(overall[0])
    L = faded+(1-faded-peak)*L; return (np.concatenate([L[:, None], ab], 1)-OK17).astype(np.float32)
T = [('golden-hour', 'Golden hour', dict(con=.05, brightness=.06, faded=.02, shadow=(60, .012), bright=(80, .040), overall=(75, .012), sat=.05, band=[(140, 28, -14, -.1, 0), (250, 30, -6, -.25, 0)]), dict(bright=(65, .055), con=.12), dict(faded=.07, con=-.08)),
 ('cinema', 'Cinema', dict(con=.22, shadow=(215, .042), bright=(65, .030), sat=-.06, band=[(250, 32, -22, .05, -.02), (140, 30, 16, -.25, -.02)]), dict(shadow=(205, .06), con=.3), dict(con=.08, faded=.05, shadow=(225, .03))),
 ('old-film', 'Old film', dict(con=.06, faded=.09, peak=.04, sat=-.22, shadow=(150, .016), bright=(90, .034), band=[(250, 30, -25, -.2, 0), (25, 25, 8, .1, 0)]), dict(shadow=(30, .02), bright=(75, .04)), dict(faded=.13, sat=-.38)),
 ('pastel', 'Pastel', dict(con=-.12, brightness=.30, faded=.07, sat=-.22, bright=(350, .012), shadow=(280, .016), band=[(140, 30, 10, -.15, .02), (250, 30, -10, .05, .03)]), dict(bright=(60, .018), shadow=(20, .012)), dict(shadow=(230, .024), bright=(200, .010))),
 ('clean', 'Clean and bright', dict(con=.14, brightness=.26, sat=.06, bright=(250, .005), band=[(95, 20, -4, -.18, .02), (60, 20, 0, -.05, .02)]), dict(con=.24, sat=.16), dict(brightness=.36, con=.04, sat=-.06)),
 ('summer', 'Summer holiday', dict(con=.16, brightness=.12, sat=.24, bright=(85, .012), shadow=(230, .010), band=[(235, 32, -14, .12, 0), (140, 28, -6, .05, 0)]), dict(bright=(70, .026), sat=.3), dict(con=.26, brightness=.02)),
 ('sunset', 'Sunset', dict(con=.10, shadow=(310, .036), bright=(48, .044), sat=.04, band=[(250, 34, 26, -.05, 0), (140, 30, -24, -.3, 0)]), dict(shadow=(280, .05), bright=(30, .046)), dict(faded=.06, con=0, bright=(70, .042))),
 ('forest', 'Deep forest', dict(con=.14, brightness=-.10, faded=.025, sat=-.20, shadow=(165, .026), bright=(100, .016), band=[(130, 32, 14, -.10, -.05), (95, 22, 10, -.2, -.02)]), dict(shadow=(190, .034), brightness=-.18), dict(faded=.07, con=.02, brightness=0)),
 ('winter', 'Winter morning', dict(con=.04, brightness=.10, faded=.04, sat=-.32, shadow=(248, .036), bright=(235, .012)), dict(shadow=(265, .045), sat=-.2), dict(brightness=-.08, con=.18)),
 ('coffee', 'Coffee', dict(con=.05, brightness=-.04, faded=.05, peak=.02, sat=-.38, shadow=(50, .024), bright=(75, .034), band=[(250, 40, 0, -.7, 0), (140, 34, -26, -.45, -.02)]), dict(con=.2, faded=.02, brightness=-.1), dict(brightness=.1, faded=.08)),
 ('neon-night', 'Neon night', dict(con=.26, brightness=-.06, sat=.18, shadow=(285, .062), bright=(345, .018), band=[(95, 26, -30, .05, 0), (140, 30, 34, -.05, 0), (250, 30, 14, .15, 0)]), dict(shadow=(215, .06), bright=(330, .03)), dict(shadow=(320, .055), con=.14, faded=.04)),
 ('black-and-white', 'Black and white', dict(con=.24, sat=-9), dict(con=.42, brightness=-.08), dict(con=.02, faded=.08, bright=(80, .012)))]
if __name__ == '__main__':
    covers = [load_image(n)[0] for n in sys.argv[2:]]; S = []
    for i, (k, name, p, *var) in enumerate(T):
        A = np.stack([make(**p)]+[make(**{**p, **v}) for v in var]).reshape(3, 17, 17, 17, 3); row = []
        for j, im in enumerate(covers):
            x = f32(shrink(im, 900)); x = np.clip(x, 0, 1); L = [(Engine.get_lut(None, a, make_recipe())) for a in A]; row += [(apply_lut(x, l)*255).astype(np.uint8) for l in (L if j == 0 else L[:1])]
            if j == 0: raw = (x*255).astype(np.uint8)
        d = ROOT/'app'/'presets'/k; d.mkdir(exist_ok=True); w = row[0]; h_, w_ = w.shape[:2]; e = min(w_, int(h_*4/3)); o = (w_-e)//2; save_image(shrink(w[:, o:o+e], 640), d/'cover.jpg', quality=90); np.savez(d/'residual.npz', residual=A.astype(np.float16)); (d/'info.json').write_text(json.dumps({'id': k, 'name': name, 'order': i, 'description': describe(A[0]), 'examples': []})); print(name, '|', describe(A[0]), '|', option_names(A)); S.append(np.hstack([shrink(z, 300) for z in [raw]+row])); cv2.putText(S[-1], name, (6, 20), 0, .6, (255, 255, 0), 2)
    cv2.imwrite(sys.argv[1], cv2.cvtColor(np.vstack(S), cv2.COLOR_RGB2BGR), [1, 88])
