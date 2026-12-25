"""Shrinks the part of PST50 that has an answer key to 960 px. Usage: prepare_data.py <downloaded folder>
Source: huggingface.co/datasets/zrgong/PST50 (CC BY 4.0)"""
import sys, cv2
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
src, dst = Path(sys.argv[1]), Path(__file__).parent.parent/'data'/'pst50'
def job(a):
    k, on, i = a
    im = cv2.imread(str(src/k/f'{on}{i}.png'), cv2.IMREAD_COLOR)
    h, w = im.shape[:2]; s = 960/max(h, w)
    out = dst/k/f'{i:02d}.png'; out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out), cv2.resize(im, (round(w*s), round(h*s)), interpolation=cv2.INTER_AREA)); return (h, w)
jobs = [(k, on, i) for k, on in (('content_709','in'),('paired_style','tar'),('paired_gt','gt')) for i in range(1, 51)]
with ThreadPoolExecutor(6) as ex: print(set(ex.map(job, jobs)))
