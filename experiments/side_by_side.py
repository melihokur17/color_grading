"""Large raw | corrected comparison of chosen photos: side_by_side.py light.pt output.jpg name..."""
import sys; sys.path.insert(0, 'engine'); from engine import *
M = Engine(light=sys.argv[1]); H = []
for a in sys.argv[3:]:
    im, _ = load_image(f'data/own/{a}.jpg'); c = M.analyze(im); k = shrink(im, 620); d = (M.corrected(f32(k), c)*255).astype(np.uint8); v = np.full((620, 1250 if k.shape[1] > 500 else 940, 3), 255, np.uint8); v[:k.shape[0], :k.shape[1]] = k; v[:k.shape[0], k.shape[1]+4:2*k.shape[1]+4] = d; H.append(cv2.resize(v, (1100, 620*1100//v.shape[1]), interpolation=cv2.INTER_AREA)); print(a, c['light'].round(2), float(c['shadow']))
while len(H) % 2: H.append(np.full_like(H[0], 255))
m = max(x.shape[0] for x in H); H = [np.pad(x, ((0, m-x.shape[0]), (0, 0), (0, 0)), constant_values=255) for x in H]
cv2.imwrite(sys.argv[2], cv2.cvtColor(np.vstack([np.hstack(H[i:i+2]) for i in range(0, len(H), 2)]), cv2.COLOR_RGB2BGR), [1, 88])
