"""Puts the browser version together: the interface of app/web, the engine in JavaScript and the models, as plain files that any web server can serve.
Usage: .venv/bin/python browser/build.py [empty folder]   (default: browser/site, replaced on each build). To try it: python3 -m http.server 8090 --directory browser/site
Tests: browser/test/page.mjs (the page in Chrome), browser/test/dump.py and compare.mjs (the same numbers as the Python engine)."""
import hashlib, io, json, re, shutil, sys; from pathlib import Path
B = Path(__file__).resolve().parent; K = B.parent; sys.path.insert(0, str(B)); from export_models import pack
from PIL import Image
OWN = {'api.js', 'where.js'}      # these take the place of the files with the same name in app/web/js
def replace(t, *pairs):
    for a, b in pairs:
        assert t.count(a) == 1, f'{t.count(a)} times instead of once: {a[:80]}'
        t = t.replace(a, b)
    return t
def join(folder, first='worker'):
    """The engine as one file. Safari loads the parts of a worker past the offline store, so in several files it would not open without internet."""
    done, out = set(), []; wanted = re.findall(r"^import \{ (.*) \} from '\./(\w+)\.js';", '\n'.join(p.read_text(encoding='utf-8') for p in folder.glob('*.js')), re.M)
    def add(name):
        if name in done: return
        done.add(name); c = (folder/f'{name}.js').read_text(encoding='utf-8')
        for n in re.findall(r"^import .* from '\./(\w+)\.js';", c, re.M): add(n)
        c = re.sub(r"^import \* as (\w+) from '\./(\w+)\.js';", r'const \1 = parts.\2;', c, flags=re.M)
        c = re.sub(r"^import (\{.*\}) from '\./(\w+)\.js';", lambda m: f"const {m[1].replace(' as ', ': ')} = parts.{m[2]};", c, flags=re.M)
        given = sorted({*re.findall(r'^export (?:async )?(?:const|function|class) (\w+)', c, re.M), *(x.split(' as ')[0] for names, file in wanted if file == name for x in names.split(', '))}); c = re.sub(r'^export (?=(async |const|function|class))', '', c, flags=re.M)
        assert not re.search(r'^(import|export)\b', c, re.M), name
        out.append(f'// ---- {name}.js\nparts.{name} = (() => {{\n{c}\nreturn {{ {", ".join(given)} }};\n}})();\n')
    add(first); return '/** All files of browser/src that work in the background, put together by build.py. */\nconst parts = {};\n'+''.join(out)
def build(site):
    # Only the dedicated, ignored build directory is disposable. A typo in
    # an optional output path must never remove an existing project or home.
    if site.is_symlink():
        raise ValueError('Choose a build folder that is not a symlink.')
    if site.exists() and any(site.iterdir()):
        if site.resolve() != B/'site':
            raise ValueError('Choose an empty output folder or omit it to rebuild browser/site.')
        shutil.rmtree(B/'site')
    for d in ('js', 'engine', 'looks'): (site/d).mkdir(parents=True)
    W, S = K/'app'/'web', B/'src'
    for p in W.iterdir():
        if p.suffix in ('.css', '.svg', '.png'): shutil.copy(p, site)
    for p in (W/'js').glob('*.js'): shutil.copy(S/p.name if p.name in OWN else p, site/'js')
    shutil.copy(W/'js'/'raw.js', site/'engine')      # used by both, the page and the worker
    for p in S.glob('*.js'):
        if p.name not in OWN | {'sw.js'}: shutil.copy(p, site/'engine')
    h = (W/'index.html').read_text(encoding='utf-8'); nav = re.search(r'      <nav class="screens".*?</nav>\n', h, re.S)[0]
    h = replace(h, (nav, ''), ('<p class="small with-mouse">You can also drag and drop or paste.</p>', '<p class="small with-mouse">You can also drag and drop or paste.</p>\n      <p class="small">Your photos stay on this device. Nothing is uploaded. <a style="color: inherit" href="licenses.txt">Licenses</a></p>'), ('accept="image/*,video/*,.mkv"', 'accept="image/*,video/*"')); (site/'index.html').write_text(h, encoding='utf-8')
    (site/'licenses.txt').write_text('\n\n'.join((K/f).read_text(encoding='utf-8') for f in ('LICENSE', 'LICENSES.md', 'models/YuNet-LICENSE.txt', 'browser/raw/LibRaw.txt')), encoding='utf-8')
    m = json.loads((W/'manifest.webmanifest').read_text(encoding='utf-8')); m.update(id='./', start_url='./', scope='./'); (site/'manifest.webmanifest').write_text(json.dumps(m, indent=2), encoding='utf-8')
    L = sorted((json.loads(p.read_text(encoding='utf-8')) for p in (K/'app'/'presets').glob('*/info.json')), key=lambda b: b['order'])
    for b in L: im = Image.open(K/'app'/'presets'/b['id']/'cover.jpg'); im.thumbnail((360, 360), Image.LANCZOS); im.save(site/'looks'/f'{b["id"]}.jpg', quality=86)
    (site/'looks.json').write_text(json.dumps([{k: b[k] for k in ('id', 'name', 'description')} for b in L]), encoding='utf-8'); (site/'models.bin').write_bytes(pack())
    digest = lambda F: hashlib.sha1(b''.join(p.relative_to(site).as_posix().encode()+p.read_bytes() for p in sorted(F))).hexdigest()[:10]
    # Two versions: photos are studied again only when the engine changes, the stored app is replaced when anything changes.
    for p in (B/'raw').glob('decoder.*'): shutil.copy(p, site/'engine')
    v = digest([site/'models.bin', *(site/'engine').iterdir()]); (site/'engine'/'version.js').write_text(f"export const VERSION = '{v}';\n")
    one = join(site/'engine'); [p.unlink() for p in (site/'engine').glob('*.js') if p.name != 'version.js']; (site/'engine'/'worker.js').write_text(one, encoding='utf-8')
    F = [p for p in site.rglob('*') if p.is_file()]; names = ['./', *sorted(p.relative_to(site).as_posix()+(f'?{v}' if p.name in ('models.bin', 'looks.json') else '') for p in F if p.name != 'index.html')]
    (site/'sw.js').write_text(replace((S/'sw.js').read_text(encoding='utf-8'), ('@VERSION@', digest(F)), ("'@FILES@'", json.dumps(names))), encoding='utf-8'); return sum(p.stat().st_size for p in F)
if __name__ == '__main__': o = Path(sys.argv[1]) if len(sys.argv) > 1 else B/'site'; print(o, round(build(o)/1e6, 1), 'MB')
