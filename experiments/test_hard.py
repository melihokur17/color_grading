"""Hard files: large, small, gray, 16 bit, transparent, CMYK, rotated, HEIC, wide gamut, panorama."""
import tempfile, sys, io, time, glob, resource; sys.path.insert(0, 'engine'); from engine import *; import PIL.Image as P
M = Engine(); r = np.random.default_rng(0); im0 = load_image('data/own/lycia_011.jpg')[0]
def b(im, f, **k): x = io.BytesIO(); im.save(x, f, **k); return x.getvalue()
p = P.fromarray(im0); ex = P.Exif(); ex[0x0112] = 6; ex[0x010F] = 'Camera'; inner = open('/usr/share/color/icc/ghostscript/a98.icc', 'rb').read() if glob.glob('/usr/share/color/icc/ghostscript/a98.icc') else None
D = {'small 20x30': b(p.resize((20, 30)), 'PNG'), 'gray': b(p.convert('L'), 'JPEG'), '16 bit gray': b(P.fromarray((np.asarray(p.convert('L')).astype(np.uint16)*257)), 'PNG'), 'transparent': b(p.convert('RGBA').resize((400, 300)), 'PNG'), 'palette': b(p.convert('P'), 'PNG'), 'CMYK': b(p.convert('CMYK'), 'JPEG'), 'rotated': b(p, 'JPEG', exif=ex), 'HEIC': b(p.resize((1200, 900)), 'HEIF'), 'webp': b(p, 'WEBP'), 'panorama': b(p.resize((6000, 500)), 'JPEG'), 'tall strip': b(p.resize((100, 2900)), 'PNG'), 'single color': b(P.new('RGB', (800, 600), (12, 12, 12)), 'PNG'), 'white': b(P.new('RGB', (800, 600), 'white'), 'PNG')}
t = p.convert('RGBA').resize((400, 300)); t.paste((0, 0, 0, 0), (0, 0, 400, 150)); D['transparent top'] = b(t, 'PNG', icc_profile=inner) if inner else b(t, 'PNG'); mp = io.BytesIO(); p.save(mp, 'MPO', save_all=True, append_images=[p]); D['mpo'] = mp.getvalue()
if inner: D['AdobeRGB'] = b(p, 'JPEG', icc_profile=inner)
A = np.load('app/presets/cinema/residual.npz')['residual'][0].astype(np.float32); R = make_recipe({'grain': .3, 'vignette': .4})
for name, v in D.items():
    t = time.time(); im, e = load_image(v); c = M.analyze(im); y = M.process(im, c, A, R); save_image(y, tempfile.gettempdir()+'/hard.jpg', e); z = P.open(tempfile.gettempdir()+'/hard.jpg'); print(f'{name:12s} {im.shape} {time.time()-t:.1f} s  orient {z.getexif().get(0x0112)} camera {z.getexif().get(0x010F)} mean {im.mean():.0f}->{y.mean():.0f} light {c["light"][:3].round(2)} g{float(c["shadow"]):.2f} nan {bool(np.isnan(c["light"]).any())} memory {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1e6:.1f} GB'); assert y.shape == im.shape
for k in (b'%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 50 50\nshowpage\n', b(p.resize((20, 1500)), 'PNG'), b(P.new('L', (12000, 9000)), 'PNG'), b'', b'\xff\xd8\xff', b(p, 'JPEG')[:5000]):
    try: load_image(k); print('opened?!')
    except OpenFailed as e: print('rejected:', e)
