"""Makes 1600 px working copies of your own photos for the exam. The originals are only read.
prepare_own.py name=folder [name=folder ...]   for example: usa=~/Pictures/USA"""
import sys, json, hashlib
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from PIL import Image, ImageOps
Image.MAX_IMAGE_PIXELS = None
out = Path(__file__).resolve().parent.parent/'data'/'own'
K = {a: Path(b).expanduser() for a, b in (x.split('=', 1) for x in sys.argv[1:])}
def job(a):
    k, i, p = a
    try:
        im = Image.open(p); ex = im.getexif(); b = {'name': f'{k}_{i:03d}', 'source': str(p), 'size': im.size, 'model': str(ex.get(272, '')), 'software': str(ex.get(305, '')), 'icc': bool(im.info.get('icc_profile')), 'md5': hashlib.md5(p.read_bytes()).hexdigest()}
        if im.info.get('icc_profile'):
            from PIL import ImageCms; import io
            try: im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(im.info['icc_profile'])), ImageCms.createProfile('sRGB'), outputMode='RGB'); b['icc'] = 'converted'
            except Exception: b['icc'] = 'error'
        e2 = Image.open(p).getexif().get(274, 1); im = im.convert('RGB')
        im = {2: lambda x: ImageOps.mirror(x), 3: lambda x: x.rotate(180), 4: lambda x: ImageOps.flip(x), 6: lambda x: x.rotate(270, expand=True), 8: lambda x: x.rotate(90, expand=True)}.get(e2, lambda x: x)(im)
        im.thumbnail((1600, 1600), Image.LANCZOS); im.save(out/f'{k}_{i:03d}.jpg', quality=95, subsampling=0); return b
    except Exception as e: return {'error': f'{p}: {e}'}
if __name__ == '__main__':
    out.mkdir(parents=True, exist_ok=True); L = []
    for k, d in K.items(): L += [(k, i, p) for i, p in enumerate(sorted(q for q in d.rglob('*') if q.suffix.lower() in ('.jpg', '.jpeg', '.png', '.heic')))]
    with ProcessPoolExecutor(8) as ex: r = list(ex.map(job, L, chunksize=4))
    json.dump(r, open(out/'list.json', 'w'), ensure_ascii=False, indent=0)
    from collections import Counter
    print(len(r), Counter((x.get('name', 'error')[:4], x.get('model'), x.get('software'), x.get('icc')) for x in r).most_common(30)); print([x for x in r if 'error' in x][:3]); print('unique', len({x.get('md5') for x in r}))
