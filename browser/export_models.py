"""Packs the three trained models and the built-in looks into one file for the browser version: numbers with 16 bits, half the size."""
import json, struct, sys; from pathlib import Path; import numpy as np, torch
K = Path(__file__).resolve().parent.parent
def _varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1; r |= (c & 127) << s; s += 7
        if c < 128: return r, i
def _message(b):
    """Fields of a protobuf message, enough to read the weights of an ONNX file without another package."""
    i, o = 0, []
    while i < len(b):
        k, i = _varint(b, i); f, w = k >> 3, k & 7
        if w == 2: n, i = _varint(b, i); v = b[i:i+n]; i += n
        elif w == 0: v, i = _varint(b, i)
        else: n = 4 if w == 5 else 8; v = b[i:i+n]; i += n
        o.append((f, v))
    return o
def yunet(path):
    """Weights of the convolutions in the order in which they run: {'0.w': ..., '0.b': ...}. The part that finds eyes and mouth is not needed."""
    get = lambda m, k: next(v for f, v in m if f == k); g = _message(get(_message(Path(path).read_bytes()), 7)); T, o, i = {}, {}, 0
    for f, v in g:
        if f == 5: t = _message(v); T[get(t, 8).decode()] = np.frombuffer(next((x for q, x in t if q == 9), b''), '<f4') if get(t, 2) == 1 else None
    for f, v in g:
        if f == 1 and get(m := _message(v), 4) == b'Conv':
            n = [x.decode() for q, x in m if q == 1]
            if i < 47: o[f'{i}.w'], o[f'{i}.b'] = T[n[1]], T[n[2]]; i += 1
    return o
def pack():
    d = torch.load(K/'models'/'look.pt', weights_only=True); A = {f'look.{k}': v.numpy() for k, v in d.get('model', d).items()}
    A |= {f'light.{k}': v.numpy() for k, v in torch.load(K/'models'/'light.pt', weights_only=True).items()}; A |= {f'yunet.{k}': v for k, v in yunet(K/'models'/'yunet.onnx').items()}
    for p in sorted((K/'app'/'presets').glob('*/residual.npz')): A[f'preset.{p.parent.name}'] = np.load(p)['residual']
    L, B, at = {}, [], 0
    for k, v in A.items():
        full = k.startswith(('light', 'yunet')); x = v.astype('<f4' if full else '<f2').tobytes(); x += b'\0'*(-len(x) % 4); L[k] = ['f4' if full else 'f2', list(v.shape), at]; B.append(x); at += len(x)
    h = json.dumps(L, separators=(',', ':')).encode(); h += b' '*(-len(h) % 4); return struct.pack('<I', len(h))+h+b''.join(B)
if __name__ == '__main__': x = pack(); Path(sys.argv[1]).write_bytes(x); print(len(x)/1e6, 'MB')
