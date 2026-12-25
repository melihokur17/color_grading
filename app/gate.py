"""Who may connect? The browser on this computer, or the account owner's own devices over Tailscale. Every request that is not certain is refused."""
import json, subprocess
from urllib.parse import urlsplit
def _ts(*a):
    try: r = subprocess.run(['tailscale', *a], capture_output=True, text=True, timeout=5); return json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else {}
    except (OSError, ValueError, subprocess.TimeoutExpired): return {}
class Gate:
    def __init__(s, port):
        s.local = {f'localhost:{port}', f'127.0.0.1:{port}'}; s.remote = s.owner = s.phone = None
        for site, web in (_ts('serve', 'status', '--json').get('Web') or {}).items():
            if (web.get('Handlers', {}).get('/') or {}).get('Proxy') in (f'http://127.0.0.1:{port}', f'http://localhost:{port}'):
                d = _ts('status', '--json')
                try: s.owner = d['User'][str(d['Self']['UserID'])]['LoginName']; s.remote = site[:-4] if site.endswith(':443') else site; s.phone = f'https://{s.remote}/'
                except KeyError: s.owner = s.remote = None
    def block(s, method, b):
        """b: request headers. None if allowed, otherwise the reason."""
        h = (b.get('host') or '').lower(); ts = b.get('tailscale-user-login'); proxy = ts or b.get('x-forwarded-for') or b.get('x-forwarded-host')
        if h in s.local:
            if proxy: return 'address'
        elif s.remote and h == s.remote.lower():
            if not ts or ts.lower() != s.owner.lower(): return 'account'
        else: return 'address'
        # Another site must not send requests through a browser that is open.
        if b.get('sec-fetch-site') in ('cross-site', 'same-site') and not (method == 'GET' and b.get('sec-fetch-mode') == 'navigate'): return 'source'
        o = b.get('origin')
        if o and urlsplit(o).netloc.lower() != h: return 'source'
        if method not in ('GET', 'HEAD') and not o and b.get('sec-fetch-site') != 'same-origin' and b.get('x-color-grading') != '1': return 'source'
        return None
