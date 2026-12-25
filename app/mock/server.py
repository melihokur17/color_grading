"""Mock server for trying the interface. Imitates all endpoints of API.md with artificial images.

    ../../.venv/bin/python server.py [--port 8131] [--photos 3] [--own 2]

Extra endpoints for tests (not in the real server):
    POST /mock/settings {"latency": {"lut": 400}, "error": {"options": "..."}, "closed": true, "ready": false}
    GET  /mock/log      list of recent requests
"""
import argparse, base64, io, itertools, json, mimetypes, re, subprocess, tempfile, threading, time, zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import numpy as np
from PIL import Image, ImageDraw, ImageOps

WEB = Path(__file__).resolve().parent.parent / "web"
N = 33
DEFAULT = {"option": 0, "strength": 1.0, "correction": 1.0, "warmth": 0, "tint": 0, "brightness": 0, "contrast": 0, "vibrance": 0,
           "fade": 0, "skin": 1.0, "grain": 0, "vignette": 0}
WEIGHTS = np.array([.2126, .7152, .0722])

lock = threading.RLock()
counter = itertools.count(1)
files, photos, looks, jobs, videos = {}, {}, {}, {}, {}
log = []
save_format = {"format": "JPEG"}
setting = {"latency": {}, "error": {}, "closed": False, "ready": True}


class ApiError(Exception):
    def __init__(self, code, text):
        super().__init__(text)
        self.code, self.text = code, text


# ---------------------------------------------------------------- artificial images

def landscape(seed, width=1500, height=1000):
    """Sky, sun, hills and a skin-colored face: light, color and skin can be tested in one picture."""
    r = np.random.default_rng(seed)
    y, x = np.mgrid[0:height, 0:width].astype(np.float32)
    v, u = y / height, x / width
    top, bottom = r.uniform([.25, .42, .62], [.45, .60, .85]), r.uniform([.75, .70, .62], [.92, .84, .80])
    im = top + (bottom - top) * np.clip(v * 1.6, 0, 1)[..., None]
    gx, gy = r.uniform(.2, .8), r.uniform(.15, .4)
    dist = np.hypot(u - gx, (v - gy) * height / width)
    im += np.exp(-(dist / .10) ** 2)[..., None] * np.array([.5, .42, .25])
    for i in range(4):
        horizon = .48 + i * .13 + .05 * np.sin(u * r.uniform(4, 11) + r.uniform(0, 6)) + .02 * np.sin(u * r.uniform(20, 40))
        color = r.uniform([.12, .24, .14], [.42, .48, .30]) * (1 - i * .17)
        mask = np.clip((v - horizon) * height / 2, 0, 1)[..., None]
        im = im * (1 - mask) + (color * (1.25 - .5 * v[..., None])) * mask
    short = min(width, height)
    pil = Image.fromarray((np.clip(im, 0, 1) * 255).astype(np.uint8))
    d = ImageDraw.Draw(pil)
    cx, cy, rr = int(width * r.uniform(.3, .7)), int(height * .62), int(short * .11)
    clothes = tuple(int(k) for k in r.uniform(40, 200, 3))
    d.ellipse([cx - rr * 1.9, cy + rr * .9, cx + rr * 1.9, cy + rr * 5], fill=clothes)
    d.ellipse([cx - rr * 1.15, cy - rr * 1.45, cx + rr * 1.15, cy + rr], fill=(52, 38, 32))
    d.ellipse([cx - rr * .85, cy - rr * 1.05, cx + rr * .85, cy + rr * 1.05], fill=(214, 168, 142))
    im = np.asarray(pil).astype(np.float32) / 255
    im += r.normal(0, .012, (height, width, 1))
    return Image.fromarray((np.clip(im * r.uniform(.62, 1.0), 0, 1) * 255).astype(np.uint8))


def correct(im):
    """Simple gamma instead of the light correction."""
    x = np.asarray(im).astype(np.float32) / 255
    mean = np.median(x @ WEIGHTS)
    g = np.clip(np.log(.5) / np.log(max(mean, .02)), .6, 1.5)
    return Image.fromarray((x ** g * 255 + .5).astype(np.uint8))


# ---------------------------------------------------------------- color

def look_color(seed):
    r = np.random.default_rng(seed + 100)
    warm = r.uniform(-.09, .11)  # keep it natural: mostly on the warm-cool axis, little green-pink
    return {"gain": np.array([1 + warm, 1 + r.uniform(-.015, .015), 1 - warm]), "base": r.uniform(0, .05) + r.uniform(0, .03, 3), "vivid": r.uniform(.6, 1.15), "curve": r.uniform(0, .5)}


def grade(c, look, rec):
    """c: (..., 3) sRGB 0..1. Everything that goes into the LUT."""
    x = c.copy()
    if look:
        t = look["color"]
        z = x * t["gain"]
        z = z + t["curve"] * (z - .5) * z.clip(0, 1) * (1 - z.clip(0, 1)) * 2
        L = (z @ WEIGHTS)[..., None]
        z = (L + (z - L) * t["vivid"]) * (1 - t["base"]) + t["base"]
        x = x + (z - x) * [.6, 1.0, 1.5][int(rec["option"]) % 3] * rec["strength"]
    x = x * (1 + rec["warmth"] * np.array([.18, .02, -.2])) * (1 + rec["tint"] * np.array([.06, -.1, .06]))
    x = np.clip(x, 0, 1) ** (2 ** (-rec["brightness"] * .8))
    x = .5 + (x - .5) * (1 + rec["contrast"] * .5)
    L = (x @ WEIGHTS)[..., None]
    x = L + (x - L) * (1 + rec["vibrance"] * .8)
    x = x * (1 - .22 * rec["fade"]) + .12 * rec["fade"]
    return np.clip(x, 0, 1)


def build_lut(look, rec):
    e = np.linspace(0, 1, N)
    b, g, r = np.meshgrid(e, e, e, indexing="ij")
    c = grade(np.stack([r, g, b], -1), look, rec)
    return np.concatenate([(c * 255 + .5).astype(np.uint8), np.full((N, N, N, 1), 255, np.uint8)], -1)


def apply_lut(x, lut):
    t = lut[..., :3].astype(np.float32) / 255
    k = np.clip(x, 0, 1) * (N - 1)
    a = np.minimum(k.astype(int), N - 2)
    f = k - a
    c = np.zeros_like(x)
    for i, j, l in itertools.product((0, 1), repeat=3):
        w = np.abs(1 - i - f[..., 0]) * np.abs(1 - j - f[..., 1]) * np.abs(1 - l - f[..., 2])
        c += w[..., None] * t[a[..., 2] + l, a[..., 1] + j, a[..., 0] + i]
    return c


def render(raw, flat, look, rec):
    """The four steps from the API document; exact except for grain, to compare with the preview."""
    a, b = (np.asarray(i).astype(np.float32) / 255 for i in (raw, flat))
    c = apply_lut(a + (b - a) * rec["correction"], build_lut(look, rec))
    height, width = c.shape[:2]
    long = max(width, height)
    v, u = np.mgrid[0:height, 0:width].astype(np.float32)
    d = np.hypot(((u + .5) / width - .5) * width / long, ((v + .5) / height - .5) * height / long) / .7071
    s = np.clip((d - .35) / .7, 0, 1)
    c *= (1 - .55 * rec["vignette"] * s * s * (3 - 2 * s))[..., None]
    if rec["grain"]:
        L = (c @ WEIGHTS)[..., None]
        c += np.random.default_rng(0).normal(0, 1, (height, width, 1)) * .09 * rec["grain"] * (1 - np.abs(2 * L - 1) * .6)
    return Image.fromarray((np.clip(c, 0, 1) * 255 + .5).astype(np.uint8))


# ---------------------------------------------------------------- records

def put(path, im, fmt="JPEG"):
    b = io.BytesIO()
    im.save(b, fmt, **({"quality": 95, "subsampling": 0} if fmt == "JPEG" else {}))
    files[path] = (b.getvalue(), "image/jpeg" if fmt == "JPEG" else "image/png")
    return path


def shrink(im, long):
    im = im.copy()
    im.thumbnail((long, long), Image.LANCZOS)
    return im


def add_photo(im, name, fmt="JPEG"):
    im = ImageOps.exif_transpose(im).convert("RGB")
    no = f"f{next(counter)}"
    raw = shrink(im, 1600)
    flat = correct(raw)
    f = {"id": no, "name": name, "width": im.width, "height": im.height, "faces": 1,
         "raw": put(f"/file/{no}/raw", raw, fmt), "corrected": put(f"/file/{no}/corrected", flat, fmt),
         "thumb": put(f"/file/{no}/thumb", shrink(im, 240))}
    photos[no] = {"record": f, "full": im, "raw": raw, "corrected": flat}
    return f


def make_clip(im):
    """Two seconds of the camera moving slowly over a picture, with sound, as an MP4."""
    from imageio_ffmpeg import get_ffmpeg_exe
    with tempfile.TemporaryDirectory() as d:
        im.resize((960, 540)).save(f"{d}/a.png")
        subprocess.run([get_ffmpeg_exe(), "-v", "error", "-loop", "1", "-t", "2", "-r", "25", "-i", f"{d}/a.png", "-f", "lavfi", "-t", "2", "-i", "sine", "-vf",
                        "crop=640:360:x='t*40':y=90:exact=1,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709",
                        "-c:v", "libx264", "-crf", "12", "-g", "15", "-bf", "0", "-c:a", "aac", "-movflags", "+faststart", f"{d}/a.mp4"], check=True)
        return Path(f"{d}/a.mp4").read_bytes()


def add_video(name, size):
    """Any file is accepted; the content is always artificial. The small copy is ready after latency "clip" ms."""
    no = f"v{next(counter)}"
    full = landscape(next(counter), 960, 540)
    first = full.crop((40, 90, 680, 450))  # second 1
    files[f"/file/{no}/preview.mp4"] = (make_clip(full), "video/mp4")
    r = {"id": no, "name": Path(name).stem, "width": 1920, "height": 1080, "faces": 1, "duration": 2.0, "second": 1.0, "size": size,
         "raw": put(f"/file/{no}/raw", first), "corrected": put(f"/file/{no}/corrected", correct(first)), "thumb": put(f"/file/{no}/thumb", shrink(first, 240))}
    videos[no] = photos[no] = {"record": r, "full": full, "raw": first, "corrected": correct(first), "at": time.time()}
    return r


def video_record(v):
    done = min(1, (time.time() - v["at"]) * 1000 / max(1, setting["latency"].get("clip", 300)))
    return {**v["record"], "preview": f"/file/{v['record']['id']}/preview.mp4" if done >= 1 else None, "progress": round(done, 2), "error": setting["error"].get("clip")}


def save_video(job_id, v, name):
    """Takes latency "save_step" ms for each tenth."""
    j = jobs[job_id]
    for i in range(10):
        time.sleep(setting["latency"].get("save_step", 60) / 1000)
        if j["status"] == "stopped":
            return
        j.update(progress=(i + 1) / 10, left=9 - i)
    j.update(status="done", results=[{"url": f"/file/{v['record']['id']}/preview.mp4", "name": name, "size": 1000}])


def look_record(t):
    hint = None if t["preset"] or len(t["examples"]) >= 5 else f"{len(t['examples'])} examples. A few more photos with a similar mood would give a better result."
    return {"id": t["id"], "name": t["name"], "preset": t["preset"], "cover": t["examples"][0]["url"] if t["examples"] else t["cover"],
            "examples": t["examples"], "hint": hint}


def add_look(name, images, preset=False):
    no = f"t{next(counter)}"
    t = {"id": no, "name": name, "preset": preset, "examples": [], "color": look_color(sum(map(ord, name))), "order": itertools.count(0)}
    t["cover"] = put(f"/file/{no}/cover", shrink(render(images[0], images[0], t, DEFAULT), 240))
    looks[no] = t
    if not preset:
        add_example(t, images)
    return t


def add_example(t, images):
    for im in images:
        n = next(t["order"])
        t["examples"].append({"n": n, "url": put(f"/file/{t['id']}/example{n}", shrink(im.convert("RGB"), 240))})


def process_batch(job_id, ids, look, rec):
    i = jobs[job_id]
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as z:
        for no in ids:
            time.sleep(setting["latency"].get("batch_step", 150) / 1000)
            f = photos.get(no)
            if f:
                url = put(f"/file/{job_id}/{no}.jpg", render(f["raw"], f["corrected"], look, rec))
                z.writestr(f["record"]["name"], files[url][0])
                i["results"].append({"photo": no, "url": url})
            i["completed"] += 1
    files[f"/file/{job_id}.zip"] = (buffer.getvalue(), "application/zip")
    i.update(status="done", zip=f"/file/{job_id}.zip")


SAY = [("warm", "warmth", .26, "Made it a bit warmer."), ("cool", "warmth", -.26, "Made it a bit cooler."),
       ("bright", "brightness", .26, "Made it a bit brighter."), ("dark", "brightness", -.26, "Made it a bit darker."), ("vivid", "vibrance", .26, "Made the colors more vivid."),
       ("faded", "fade", .26, "Faded it a bit."), ("hard", "contrast", .2, "Made the contrast stronger."), ("faces", "skin", 1, "Kept the faces natural."),
       ("grain", "grain", .3, "Added some film grain.")]


def say(rec, text):
    flat = text.lower()
    rec, reply = dict(rec), []
    for word, field, step, phrase in SAY:
        if word in flat:
            bottom = 0 if field in ("fade", "grain", "skin") else -1
            rec[field] = round(float(np.clip(rec[field] + step, bottom, 1)), 3)
            reply.append(phrase)
    if not reply:
        return {"recipe": rec, "reply": "I did not understand that. Try something like “warmer” or “a bit darker”.", "understood": False}
    return {"recipe": rec, "reply": " ".join(reply), "understood": True}


# ---------------------------------------------------------------- http

def split_form(body, kind):
    """multipart/form-data -> (fields, [(name, bytes)])"""
    limit = b"--" + re.search(r'boundary="?([^";]+)', kind).group(1).encode()
    field, files_in = {}, []
    for p in body.split(limit)[1:-1]:
        head, _, content = p[2:].partition(b"\r\n\r\n")
        head, content = head.decode("utf-8", "replace"), content[:-2]
        name = re.search(r'[; ]name="([^"]*)"', head).group(1)
        filename = re.search(r'filename="([^"]*)"', head)
        if filename:
            files_in.append((filename.group(1), content))
        else:
            field[name] = content.decode()
    return field, files_in


def open_image(name, data):
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
        return im
    except Exception:
        raise ApiError(415, f"“{name}” could not be opened. Try a JPEG, PNG or WebP photo.")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def send(self, data, kind, code=200, extra=()):
        part = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range") or "")
        if part and code == 200:  # without this the browser cannot jump inside a video
            a, b, total = int(part[1]), int(part[2] or len(data) - 1), len(data)
            data, code, extra = data[a:b + 1], 206, [*extra, ("Content-Range", f"bytes {a}-{min(b, total - 1)}/{total}")]
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def json(self, obj, code=200):
        self.send(json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8", code)

    def process(self):
        path = unquote(urlparse(self.path).path)
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        try:
            if path.startswith("/mock/"):
                if path == "/mock/settings":
                    setting.update(json.loads(body))
                    return self.json(setting)
                return self.json(log[-400:])
            if setting["closed"]:
                self.close_connection = True
                return self.connection.close()
            if path.startswith("/api/"):
                p = path[5:].split("/")
                record = {"at": time.time(), "method": self.command, "path": path}
                if "json" in (self.headers.get("Content-Type") or ""):
                    record["body"] = json.loads(body)
                log.append(record)
                wait = setting["latency"].get(p[0], 0)
                if isinstance(wait, list):  # latencies used one after another
                    wait = wait.pop(0) if wait else 0
                time.sleep(wait / 1000)
                if p[0] in setting["error"]:
                    raise ApiError(500, setting["error"][p[0]])
                with lock:
                    result = self.api(self.command, p, body)
                return self.send(result, "application/octet-stream") if isinstance(result, bytes) else self.json(result)
            if path in files:
                data, kind = files[path]
                return self.send(data, kind)
            target = (WEB / ("index.html" if path in ("/", "/video") else path.lstrip("/"))).resolve()
            if WEB in target.parents and target.is_file():
                kind = {".js": "text/javascript", ".webmanifest": "application/manifest+json"}.get(target.suffix) or mimetypes.guess_type(target.name)[0]
                return self.send(target.read_bytes(), kind or "application/octet-stream")
            raise ApiError(404, "Not found.")
        except ApiError as h:
            self.json({"error": h.text}, h.code)
        except (BrokenPipeError, ConnectionResetError):
            pass

    do_GET = do_POST = do_PATCH = do_DELETE = process

    def api(self, m, p, body):
        kind = self.headers.get("Content-Type") or ""
        endpoint = p[0]
        if endpoint == "status":
            return {"ready": setting["ready"], "version": "1"}
        if endpoint == "looks":
            if len(p) == 1 and m == "GET":
                return [look_record(t) for t in looks.values()]
            if len(p) == 1:
                field, files_in = split_form(body, kind)
                if not 1 <= len(files_in) <= 20:
                    raise ApiError(400, "Between 1 and 20 example photos are needed.")
                return look_record(add_look(field["name"], [open_image(*d).convert("RGB") for d in files_in]))
            t = looks.get(p[1])
            if not t or t["preset"]:
                raise ApiError(404, "This look was not found.")
            if len(p) == 2 and m == "PATCH":
                t["name"] = json.loads(body)["name"]
            elif len(p) == 2 and m == "DELETE":
                del looks[p[1]]
                return {}
            elif len(p) == 3:
                add_example(t, [open_image(*d) for d in split_form(body, kind)[1]])
            elif m == "DELETE":
                t["examples"] = [o for o in t["examples"] if o["n"] != int(p[3])]
            return look_record(t)
        query = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
        if endpoint == "room":
            if int(query["size"]) > 8e9:
                raise ApiError(413, "A video cannot be larger than 8 GB.")
            return {}
        if endpoint == "frames":
            if body[:4] == b"junk":
                raise ApiError(400, "This file could not be opened as a video.")
            images = [landscape(200 + i, 480, 270) for i in range(3)]
            return {"frames": [base64.b64encode(files[put(f"/file/frame{i}", x)][0]).decode() for i, x in enumerate(images)]}
        if endpoint == "videos":
            if len(p) == 1:
                return [video_record(v) for v in reversed(videos.values())] if m == "GET" else video_record(videos[add_video(query["name"], len(body))["id"]])
            if m == "DELETE":
                videos.pop(p[1], None), photos.pop(p[1], None)
                return {}
            if m == "POST":
                setting["error"].pop("clip", None)
            return video_record(videos[p[1]])
        if endpoint == "photos":
            if m == "GET":
                return [f["record"] for f in reversed(photos.values()) if "at" not in f]
            if m == "DELETE":
                photos.pop(p[1], None)
                return {}
            return [add_photo(open_image(*d), d[0]) for d in split_form(body, kind)[1]]
        if endpoint == "job":
            if p[1] not in jobs:
                raise ApiError(404, "This job was not found.")
            if m == "DELETE":
                jobs[p[1]]["status"] = "stopped"
            return jobs[p[1]]
        g = json.loads(body)
        rec = {**DEFAULT, **g.get("recipe", {})}
        if endpoint == "say":
            return say(rec, g["text"])
        look = looks.get(g["look"]) if g.get("look") else None
        if g.get("look") and not look:
            raise ApiError(404, "This look no longer exists.")
        if endpoint == "batch":
            no = f"job{next(counter)}"
            jobs[no] = {"status": "running", "completed": 0, "total": len(g["photos"]), "zip": None, "results": [], "error": None}
            threading.Thread(target=process_batch, args=(no, g["photos"], look, rec), daemon=True).start()
            return {"job": no}
        f = photos.get(g["photo"])
        if not f:
            raise ApiError(404, "This photo no longer exists.")
        if endpoint == "save-video":
            no = f"job{next(counter)}"
            jobs[no] = {"status": "running", "progress": 0, "left": None, "results": [], "error": None}
            threading.Thread(target=save_video, args=(no, f, f"{f['record']['name']} - {look['name'] if look else 'corrected'}.mp4"), daemon=True).start()
            return {"job": no}
        if endpoint == "lut":
            return build_lut(look, rec).tobytes()
        if endpoint == "options" and not look:
            return {"options": [], "recipe": DEFAULT}
        if endpoint == "options":
            raw, flat = shrink(f["raw"], 360), shrink(f["corrected"], 360)
            names = [("Light", "A small touch, close to the photo."), ("Balanced", "Shows the look, stays natural."), ("Strong", "Applies the look all the way.")]
            return {"options": [{"option": i, "name": a, "description": b, "url": put(f"/file/{g['photo']}/{g['look']}/{i}", render(raw, flat, look, {**DEFAULT, "option": i}))}
                                  for i, (a, b) in enumerate(names)], "recipe": {**DEFAULT, "option": 1}}
        if endpoint == "save":
            stem = Path(f["record"]["name"]).stem
            url = put(f"/file/{g['photo']}/save{next(counter)}.jpg", render(f["raw"], f["corrected"], look, rec), save_format["format"])
            return {"url": url, "name": f"{stem}_{look['name'] if look else 'corrected'}.jpg"}
        raise ApiError(404, "Not found.")


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--port", type=int, default=8131)
    a.add_argument("--photos", type=int, default=0, help="number of photos at the start")
    a.add_argument("--videos", type=int, default=0, help="number of videos at the start")
    a.add_argument("--own", type=int, default=0, help="number of own looks at the start")
    a.add_argument("--png", action="store_true", help="serve lossless previews")
    s = a.parse_args()
    save_format["format"] = "PNG" if s.png else "JPEG"
    own = ["Summer evening", "Foggy mornings and long roads", "Old town", "Old film"]
    for i in range(s.own):
        add_look(own[i % 4], [landscape(70 + i * 9 + j, 480, 360) for j in range(3 + i * 4)])
    for i, name in enumerate(["Golden hour", "Sea", "Winter", "Cinema", "Night", "Earth", "Spring", "Black tea"]):
        add_look(name, [landscape(40 + i, 480, 360)], preset=True)
    sizes = [(1500, 1000), (1000, 1500), (1200, 1200), (2400, 600), (500, 2000)]
    for i in range(s.photos):
        small = s.photos > 10
        width, height = sizes[i % (3 if small else 5)]
        add_photo(landscape(i, *((width // 2, height // 2) if small else (width, height))), f"DSCF{1040 + i}.jpg", "PNG" if s.png else "JPEG")
    for i in range(s.videos):
        add_video(f"DJI_{10 + i}.mp4", 461_000_000)
    server = ThreadingHTTPServer(("127.0.0.1", s.port), Handler)
    print(f"http://127.0.0.1:{s.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
