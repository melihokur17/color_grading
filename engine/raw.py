"""Prefer the camera's finished JPEG. When only a thumbnail is available, develop the sensor data with LibRaw."""
import io, math, re, struct
import cv2, numpy as np
from PIL import Image
HEADS = (b'FUJIFILMCCD-RAW', b'IIRO', b'IIRS', b'MMOR', b'IIU\0'); NEXT = re.compile(rb'\xff[^\x00\xff\xd0-\xd7]')

def _tags(b, t, directory=None):
    """First directory of the TIFF block at t: {tag: (type, count, position of the value)}, and the way to read its numbers."""
    e = '<' if b[t:t+2] == b'II' else '>'
    try:
        d = directory if directory is not None else t+struct.unpack_from(e+'I', b, t+4)[0]
        n = struct.unpack_from(e+'H', b, d)[0]
        return {k: (y, c, p) for k, y, c, p in ((*struct.unpack_from(e+'HHI4x', b, d+2+i*12), d+10+i*12) for i in range(min(n, 200)))}, e
    except struct.error: return {}, e
def is_raw(b):
    if b[:15].startswith(HEADS) or b[4:12] == b'ftypcrx ': return True
    if b[:4] not in (b'II*\0', b'MM\0*'): return False
    if b[8:10] == b'CR': return True
    T, e = _tags(b, 0); short = lambda k: struct.unpack_from(e+('H' if T[k][0] == 3 else 'I'), b, T[k][2])[0] if k in T else 0
    return 0xC612 in T or (0x010F in T and (0x014A in T or bool(short(0x00FE) & 1) or short(0x0106) in (32803, 34892)))      # an ordinary TIFF photo has none of these
def _jpeg(b, i):
    """The JPEG that starts at i: (width, height, end, does it know which way is up), or None if it is not a picture that can be shown."""
    p, w, h, up = i+2, 0, 0, False
    while p+2 <= len(b):
        if b[p] != 0xFF: return None
        m = b[p+1]
        if m == 0xFF: p += 1; continue
        p += 2
        if m == 0xD9: return (w, h, p, up) if w else None      # often the last two bytes of the file
        if m == 1 or 0xD0 <= m <= 0xD7: continue
        if p+8 > len(b): return None
        n = b[p] << 8 | b[p+1]
        if m < 0xC0 or n < 2: return None
        if 0xC0 <= m <= 0xCF and m not in (0xC4, 0xC8, 0xCC):
            if m > 0xC2 or b[p+2] != 8 or b[p+7] not in (1, 3): return None      # this is the sensor data itself
            h, w = struct.unpack_from('>HH', b, p+3)
        if m == 0xE1 and b[p+2:p+6] == b'Exif': up = up or 0x0112 in _tags(b, p+8)[0]
        p += n
        if m == 0xDA:
            q = NEXT.search(b, p)
            if not q: return None
            p = q.start()
def _exif(b, t, upright=False):
    """A small note for the JPEG with what only the RAW file knows: which way is up, camera and date."""
    T, e = _tags(b, t); L, more = [], b''; at = 8+2+4
    for k in (0x010F, 0x0110, 0x0112, 0x0132):
        if k == 0x0112 and upright: continue
        if k in T and (k == 0x0112 or T[k][0] == 2): L.append(k)
    at += 12*len(L); o = struct.pack('<2sHIH', b'II', 42, 8, len(L))
    for k in L:
        y, c, p = T[k]
        if k == 0x0112: o += struct.pack('<HHIHH', k, 3, 1, struct.unpack_from(e+'H', b, p)[0], 0); continue
        c = min(c, 64); start = p if c <= 4 else t+struct.unpack_from(e+'I', b, p)[0]
        v = bytes(x if x < 128 else 63 for x in b[start:start+c].ljust(c, b'\0'))
        if c <= 4: o += struct.pack('<HHI', k, 2, c)+v.ljust(4, b'\0')
        else: o += struct.pack('<HHII', k, 2, c, at+len(more)); more += v
    o = b'Exif\0\0'+o+b'\0\0\0\0'+more; return b'\xff\xe1'+struct.pack('>H', len(o)+2)+o
def jpeg_inside(b):
    """RAW file -> its largest JPEG as bytes, or None if there is none that is large enough to use."""
    best, i = None, b.find(b'\xff\xd8\xff')
    while i >= 0:
        j = _jpeg(b, i)
        if j and (not best or j[0]*j[1] > best[1][0]*best[1][1]): best = (i, j)
        i = b.find(b'\xff\xd8\xff', j[2] if j else i+3)
    if not best or max(best[1][:2]) < 1000: return None
    i, (_, _, end, up) = best; t = b.find(b'CMT1', 0, 100_000)+4 if b[4:12] == b'ftypcrx ' else 0
    return b[i:end] if up or b[:4] == b'FUJI' else b[i:i+2]+_exif(b, t)+b[i+2:end]

def _lens(b, tags, order):
    """DNG OpcodeList3 uses big endian even in a little-endian TIFF. Ignore invalid or unsupported notes."""
    u32 = lambda p: struct.unpack_from(order+'I', b, p)[0]
    try:
        kind, count, pos = tags.get(0x014A, (4, 0, 0))  # SubIFDs
        dirs = [tags]
        if kind in (4, 13) and 0 < count <= 32:
            start = pos if count == 1 else u32(pos)
            dirs.extend(_tags(b, 0, u32(start+4*i))[0] for i in range(count))
        for d in dirs:
            if 0xC74E not in d: continue
            kind, size, pos = d[0xC74E]
            if kind != 7 or not 4 <= size <= 1048576: continue
            p = u32(pos); end = p+size
            if end > len(b): continue
            n = struct.unpack_from('>I', b, p)[0]; p += 4
            out = {}
            for _ in range(min(n, 64)):
                if p+16 > end: break
                op, length = struct.unpack_from('>I8xI', b, p); p += 16
                if p+length > end: break
                if op == 3 and length == 56:
                    values = struct.unpack_from('>7d', b, p)
                elif op == 1 and length in (68, 164) and struct.unpack_from('>I', b, p)[0]*48+20 == length:
                    # One distortion map for RGB. Use green when the file gives a separate map for each channel.
                    values = struct.unpack_from('>6d', b, p+(52 if length == 164 else 4))+struct.unpack_from('>2d', b, p+length-16)
                else:
                    p += length
                    continue
                if all(math.isfinite(x) and abs(x) <= 100 for x in values) and all(0 <= x <= 1 for x in values[-2:]):
                    out[op] = values
                p += length
            if out.get(1, ())[:6] == (1, 0, 0, 0, 0, 0): del out[1]
            if out: return out
    except struct.error: pass
    return {}

def _correct_lens(rgb, ops):
    """Map output pixels to the sensor in strips to bound temporary arrays for large drone photos."""
    h, w = rgb.shape[:2]
    if not ops or max(h, w) >= 32767: return rgb  # OpenCV remap limit
    out = np.empty_like(rgb) if 1 in ops else rgb
    x = np.arange(w, dtype=np.float32)
    def center(v):
        cx, cy = v[-2]*w, v[-1]*h
        return cx, cy, math.hypot(max(cx, w-cx), max(cy, h-cy))
    for y in range(0, h, 128):
        yy = np.arange(y, min(y+128,h), dtype=np.float32)[:, None]
        strip = out[y:y+128]
        sx, sy = x, yy
        if 1 in ops:
            a, b, c, d, t, u, _, _ = ops[1]
            cx, cy, m = center(ops[1])
            dx, dy = (x-cx)/m, (yy-cy)/m
            r = dx*dx+dy*dy
            scale = np.clip(a+r*(b+r*(c+r*d)), .5, 1.5)
            sx = np.clip(cx+m*(scale*dx+2*t*dx*dy+u*(r+2*dx*dx)), 0, w-1)
            sy = np.clip(cy+m*(scale*dy+2*u*dx*dy+t*(r+2*dy*dy)), 0, h-1)
            cv2.remap(rgb, sx, sy, cv2.INTER_LINEAR, dst=strip, borderMode=cv2.BORDER_REPLICATE)
        if 3 in ops:
            a, b, c, d, e, _, _ = ops[3]
            cx, cy, m = center(ops[3])
            r = np.minimum(1, ((sx-cx)**2+(sy-cy)**2)/(m*m))
            gain = np.clip(1+r*(a+r*(b+r*(c+r*(d+r*e)))), .25, 4)**(1/2.2)
            strip[:] = np.minimum(255, strip*gain[...,None]+.5)
    return out

def _camera_color(rgb, thumb):
    """Approximate the camera preview's channel means with a smooth curve that keeps black and white fixed."""
    def mean(im):
        return np.clip(np.array(cv2.mean(im)[:3])/255, .01, .99)
    a, b = mean(rgb), mean(thumb)
    gain = np.clip(b*(1-a)/(a*(1-b)), .65, 1.45)
    v = np.arange(256)[:,None]/255
    lut = np.rint(255*v*gain/(1+(gain-1)*v)).astype(np.uint8)
    cv2.LUT(rgb, lut.reshape(256, 1, 3), dst=rgb)

def develop_raw(b, max_mp):
    """Decode a RAW that has no usable JPEG. Check dimensions before unpacking the sensor."""
    import rawpy
    tags, order = _tags(b, 0)
    dng = 0xC612 in tags
    thumb = None
    with rawpy.RawPy() as raw:
        raw.open_buffer(io.BytesIO(b))
        s = raw.sizes
        if (s.raw_width*s.raw_height > max_mp*1e6 or s.width*s.height > max_mp*1e6
                or min(s.width,s.height) < 16 or max(s.width,s.height) > 30*min(s.width,s.height)):
            raise ValueError('Unsupported RAW dimensions')
        if dng:
            try:
                t = raw.extract_thumb()
                if t.format == rawpy.ThumbFormat.JPEG:
                    with Image.open(io.BytesIO(t.data), formats=['JPEG']) as im:
                        if 480 <= max(im.size) < 1000: thumb = np.asarray(im.convert('RGB'))
            except (rawpy.LibRawError, OSError, ValueError): pass
        rgb = raw.postprocess(use_camera_wb=True, demosaic_algorithm=rawpy.DemosaicAlgorithm.LINEAR,
                              output_color=rawpy.ColorSpace.sRGB, user_flip=0 if dng else None)
    if dng:
        rgb = _correct_lens(rgb, _lens(b, tags, order))
        if thumb is not None: _camera_color(rgb, thumb)
        # Lens coordinates are defined before orientation. Reflect sensor rows/columns before transposing.
        if s.flip & 2: rgb = rgb[::-1]
        if s.flip & 1: rgb = rgb[:,::-1]
        if s.flip & 4: rgb = rgb.transpose(1,0,2)
    return np.ascontiguousarray(rgb), _exif(b, 0, upright=True)[4:]
