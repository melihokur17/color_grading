"""RAW files of cameras (RAF, CR2, CR3, NEF, ARW, DNG, ORF, RW2, PEF ...). They are not developed here: every camera also puts a finished JPEG into them,
with its own colors. This finds the largest one. The same steps are in browser/src/raw.js."""
import re, struct
HEADS = (b'FUJIFILMCCD-RAW', b'IIRO', b'IIRS', b'MMOR', b'IIU\0'); NEXT = re.compile(rb'\xff[^\x00\xff\xd0-\xd7]')

def _tags(b, t):
    """First directory of the TIFF block at t: {tag: (type, count, position of the value)}, and the way to read its numbers."""
    e = '<' if b[t:t+2] == b'II' else '>'
    try: d = t+struct.unpack_from(e+'I', b, t+4)[0]; n = struct.unpack_from(e+'H', b, d)[0]; return {k: (y, c, p) for k, y, c, p in ((*struct.unpack_from(e+'HHI', b, d+2+i*12), d+10+i*12) for i in range(min(n, 200)))}, e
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
    while p+4 <= len(b):
        if b[p] != 0xFF: return None
        m = b[p+1]
        if m == 0xFF: p += 1; continue
        p += 2
        if m == 0xD9: return (w, h, p, up) if w else None
        if m == 1 or 0xD0 <= m <= 0xD7: continue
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
def _exif(b, t):
    """A small note for the JPEG with what only the RAW file knows: which way is up, camera and date."""
    T, e = _tags(b, t); L, more = [], b''; at = 8+2+4
    for k in (0x010F, 0x0110, 0x0112, 0x0132):
        if k in T and (k == 0x0112 or T[k][0] == 2): L.append(k)
    at += 12*len(L); o = struct.pack('<2sHIH', b'II', 42, 8, len(L))
    for k in L:
        y, c, p = T[k]
        if k == 0x0112: o += struct.pack('<HHIHH', k, 3, 1, struct.unpack_from(e+'H', b, p)[0], 0); continue
        c = min(c, 64); v = b[p:p+c] if c <= 4 else b[t+struct.unpack_from(e+'I', b, p)[0]:][:c]; v = bytes(x if x < 128 else 63 for x in v.ljust(c, b'\0'))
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
