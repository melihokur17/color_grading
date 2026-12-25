import sys, glob, cv2, numpy as np, time; sys.path.insert(0, 'engine'); from core import *
L = sorted(glob.glob('data/own/*.jpg'))[::7]; T = []; t = 0
for p in L:
    im = cv2.cvtColor(cv2.imread(p), cv2.COLOR_BGR2RGB); a = time.time(); y = find_faces(im); t += time.time()-a; K = skin_clusters(im.astype(np.float32)/255, y); s = 300/max(im.shape[:2]); k = cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA); w = skin_weight(oklab(k.reshape(-1, 3).astype(np.float32)/255), K).reshape(k.shape[:2])
    for f in y: cv2.rectangle(k, (int(f[0]*s), int(f[1]*s)), (int((f[0]+f[2])*s), int((f[1]+f[3])*s)), (0, 255, 0), 1)
    v = np.full((300, 604, 3), 255, np.uint8); v[:k.shape[0], :k.shape[1]] = k; v[:k.shape[0], 302:302+k.shape[1]] = (w[..., None]*255).astype(np.uint8); T.append(cv2.resize(v, (302, 150), interpolation=cv2.INTER_AREA))
while len(T) % 6: T.append(np.full_like(T[0], 255))
cv2.imwrite(sys.argv[1], cv2.cvtColor(np.vstack([np.hstack(T[i:i+6]) for i in range(0, len(T), 6)]), cv2.COLOR_RGB2BGR)); print(len(L), 'photos, face finding s/photo', t/len(L))
