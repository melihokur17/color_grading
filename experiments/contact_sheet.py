"""Contact sheet: contact_sheet.py output.jpg columns width files..."""
import sys, cv2, numpy as np
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
def make_sheet(out, cols, w, L, et=None):
    h = int(w*.75)
    def f(p):
        im = cv2.imread(str(p), cv2.IMREAD_REDUCED_COLOR_4 if w <= 400 else cv2.IMREAD_COLOR); s = min(w/im.shape[1], h/im.shape[0]); im = cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
        k = np.full((h, w, 3), 245, np.uint8); y, x = (h-im.shape[0])//2, (w-im.shape[1])//2; k[y:y+im.shape[0], x:x+im.shape[1]] = im
        t = Path(p).stem; cv2.putText(k, t, (4, 14), 0, .45, (0, 0, 0), 3, cv2.LINE_AA); cv2.putText(k, t, (4, 14), 0, .45, (255, 255, 255), 1, cv2.LINE_AA); return k
    with ThreadPoolExecutor(8) as ex: T = list(ex.map(f, L))
    while len(T) % cols: T.append(np.full((h, w, 3), 245, np.uint8))
    cv2.imwrite(str(out), np.vstack([np.hstack(T[i:i+cols]) for i in range(0, len(T), cols)]), [cv2.IMWRITE_JPEG_QUALITY, 88])
if __name__ == '__main__': make_sheet(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4:])
