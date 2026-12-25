"""kernel.c -> src/kernel.js. Only needed after a change in kernel.c: the result is in the repo.
Needs a C compiler for WebAssembly: pip install ziglang, then: python browser/build_kernel.py"""
import base64, subprocess, sys, tempfile; from pathlib import Path
B = Path(__file__).resolve().parent
with tempfile.TemporaryDirectory() as t:
    o = Path(t)/'kernel.wasm'
    subprocess.run([sys.executable, '-m', 'ziglang', 'cc', '--target=wasm32-freestanding', '-mcpu=generic+simd128', '-O3', '-nostdlib', '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,-z,stack-size=4096', str(B/'kernel.c'), '-o', str(o)], check=True)
    b = o.read_bytes()
(B/'src'/'kernel.js').write_text(f"/** Made from kernel.c by build_kernel.py: {len(b)} bytes of WebAssembly. Do not edit by hand. */\nexport const KERNEL = '{base64.b64encode(b).decode()}';\n"); print(len(b), 'bytes')
