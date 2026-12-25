"""Ordinary photos from the Open Images validation set (CC BY 2.0): only small copies are kept -> data/plain.npz"""
import sys, csv, random, numpy as np, cv2, urllib.request, time
from pathlib import Path; from concurrent.futures import ThreadPoolExecutor
def f(i):
    for _ in range(2):
        try:
            b = urllib.request.urlopen(f'https://open-images-dataset.s3.amazonaws.com/validation/{i}.jpg', timeout=12).read(); im = cv2.imdecode(np.frombuffer(b, np.uint8), cv2.IMREAD_REDUCED_COLOR_2)
            h, w = im.shape[:2]; s = 128/min(h, w); im = cv2.resize(im, (max(128, round(w*s)), max(128, round(h*s))), interpolation=cv2.INTER_AREA)
            full = cv2.resize(im, (128, 128), interpolation=cv2.INTER_AREA); return i, cv2.cvtColor(full, cv2.COLOR_BGR2RGB)
        except Exception: pass
    return None
if __name__ == '__main__':
    ids = [(r['ImageID'], r['License']) for r in csv.DictReader(open(sys.argv[1], encoding='utf8'))]; ids = [i for i, l in ids if 'by/2.0' in l]; random.seed(0); random.shuffle(ids)
    n, seconds = int(sys.argv[2]), float(sys.argv[3]); start = int(sys.argv[4]) if len(sys.argv) > 4 else 0; ids = ids[start:]; extra = f'_{start}' if start else ''; t0 = time.time(); R = []
    with ThreadPoolExecutor(48) as ex:
        for k in range(0, n, 480):
            R += [x for x in ex.map(f, ids[k:k+480]) if x]
            if time.time()-t0 > seconds: break
    np.savez_compressed(Path(__file__).resolve().parent.parent/'data'/f'plain{extra}.npz', im=np.stack([x[1] for x in R]), id=[x[0] for x in R]); print(len(R), round(time.time()-t0))
