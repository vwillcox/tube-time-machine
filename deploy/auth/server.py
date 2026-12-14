"""The sign-in service for the Tube Time Machine demo. Standard library only.

It is never exposed to the internet itself: Caddy (deploy/Caddyfile) passes /auth/* through to it. The app is open to
everyone; signing in is for the usage page. (/auth/check is there for putting the whole app behind sign-in again.)

    GET  /auth/login     the sign-in page
    POST /auth/login     check a name and password, set the session cookie
    POST /auth/logout    end the session
    GET  /auth/me        {"user": ..., "expires": ...} for the app's account button, or 401
    GET  /auth/check     204 if the session is good; otherwise a redirect to the sign-in page, or 401
    POST /auth/beat      the app saying it is still in use (stats.py), for the usage page; no sign-in needed
    GET  /auth/stats     the usage page, for admin logins (tt-user admin NAME); /auth/stats.json its numbers
    GET  /auth/health    for Docker

Settings (environment): TT_DATA (/data), TT_PORT (8000), TT_SESSION_DAYS (7), TT_COOKIE_SECURE (auto|true|false),
TT_STATS_DAYS (90).
"""
import base64, collections, hashlib, html, http.server, ipaddress, json, os, threading, time, urllib.parse
from pathlib import Path

import stats, store

HERE = Path(__file__).resolve().parent
SESSION_SECONDS = int(float(os.environ.get('TT_SESSION_DAYS', '7')) * 86400)
COOKIE_SECURE = os.environ.get('TT_COOKIE_SECURE', 'auto').lower()
MARKER = 'tt_demo'           # readable by the page: tells the app it is behind sign-in (js/demo.js)
MAX_BODY = 4096
HASHING = threading.BoundedSemaphore(4)        # each check takes 16 MB: never run more than a few at once
DUMMY_HASH = store.hash_password(store.generate_password())     # checked for unknown names, so they take as long


def network_of(address):
    """Who a try is counted against: an IPv4 address, or an IPv6 /64 (one visitor usually has the whole of one,
    so counting single addresses would let them start afresh with every try)."""
    try:
        a = ipaddress.ip_address(address)
    except ValueError:
        return address
    if a.version == 4:
        return str(a)
    if a.ipv4_mapped:
        return str(a.ipv4_mapped)
    return f'{ipaddress.IPv6Address(int(a) >> 64 << 64)}/64'


class Limiter:
    """Locks out repeated wrong tries. A try is counted before the password is checked (so a burst sent all at
    once can't slip through) and forgiven if it turns out to be right."""
    RULES = (('pair', 5), ('ip', 20), ('name', 50))   # wrong tries allowed in the window
    WINDOW = 15 * 60
    MAX_KEYS = 50000

    def __init__(self):
        self.tries = collections.OrderedDict()
        self.lock = threading.Lock()

    def _keys(self, ip, name):
        ip = network_of(ip)
        return {'pair': ('pair', ip, name), 'ip': ('ip', ip), 'name': ('name', name)}

    def begin(self, ip, name, now=None, public=False):
        """0 if this try may go ahead (and counts it), else the seconds to wait. A public login's password is
        published, so guessing it needs no stopping: it skips the name-wide rule, which would only let anyone
        lock it for everyone."""
        now = time.monotonic() if now is None else now
        keys = self._keys(ip, name)
        rules = [r for r in self.RULES if not (public and r[0] == 'name')]
        with self.lock:
            wait = 0
            for kind, limit in rules:
                times = self.tries.get(keys[kind])
                while times and now - times[0] >= self.WINDOW:
                    times.popleft()
                if times and len(times) >= limit:
                    wait = max(wait, int(self.WINDOW - (now - times[0])) + 1)
            if wait:
                return wait
            for kind, _ in rules:
                self.tries.setdefault(keys[kind], collections.deque()).append(now)
                self.tries.move_to_end(keys[kind])
            while len(self.tries) > self.MAX_KEYS:
                self.tries.popitem(last=False)
            return 0

    def succeeded(self, ip, name):
        keys = self._keys(ip, name)
        with self.lock:
            self.tries.pop(keys['pair'], None)
            for kind in ('ip', 'name'):
                if self.tries.get(keys[kind]):
                    self.tries[keys[kind]].pop()


LIMITER = Limiter()


def safe_next(value):
    """Where to go after signing in: a path on this site and nowhere else."""
    if value == '/auth/stats':
        return value
    if not value or len(value) > 512 or not value.startswith('/') or value.startswith('//') or value.startswith('/auth/'):
        return '/'
    if '\\' in value or any(ord(c) < 0x21 or ord(c) > 0x7e for c in value):
        return '/'
    return value


# ---------------------------------------------------------------- the sign-in page
PAGE = (HERE / 'login.html').read_text(encoding='utf-8')
SCRIPT = PAGE.split('<script>', 1)[1].split('</script>', 1)[0]
PAGE_CSP = ("default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; "
            f"script-src 'sha256-{base64.b64encode(hashlib.sha256(SCRIPT.encode()).digest()).decode()}'; "
            "img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")

# the usage page: fixed HTML whose script fetches /auth/stats.json
STATS_PAGE = (HERE / 'stats.html').read_bytes()
STATS_SCRIPT = STATS_PAGE.decode('utf-8').split('<script>', 1)[1].split('</script>', 1)[0]
STATS_CSP = ("default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; "
             f"script-src 'sha256-{base64.b64encode(hashlib.sha256(STATS_SCRIPT.encode()).digest()).decode()}'; "
             "connect-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")


def page(next_path='/', username='', error='', notice=''):
    fill = {
        'next': html.escape(urllib.parse.quote(next_path, safe='')),
        'username': html.escape(username),
        'message': (f'<p class="msg error" role="alert">{html.escape(error)}</p>' if error
                    else f'<p class="msg" role="status">{html.escape(notice)}</p>' if notice else ''),
        'focus_name': '' if username else 'autofocus',
        'focus_password': 'autofocus' if username else '',
    }
    out = PAGE
    # one pass, so nothing typed into a field is ever treated as a placeholder
    parts = out.split('{{')
    out = parts[0] + ''.join(fill[p.split('}}', 1)[0]] + p.split('}}', 1)[1] for p in parts[1:])
    return out.encode('utf-8')


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = 'tt-auth'
    sys_version = ''
    protocol_version = 'HTTP/1.1'
    timeout = 30

    # -------------------------------------------------- plumbing
    def log_message(self, *args):       # Caddy keeps the access log; we print sign-ins ourselves
        pass

    def parse_request(self):
        if not super().parse_request():
            return False
        # A proxy may send different visitors' requests down one connection. A body we didn't read would be taken
        # for the next request, and its answer for the answer to someone else's (a 2xx there means "signed in").
        # So a connection that carried a body, of any method, is never used again.
        if self.headers.get('Transfer-Encoding') or any(v.strip() != '0' for v in self.headers.get_all('Content-Length') or ()):
            self.close_connection = True
        return True

    def send(self, status, body=b'', content_type='text/plain; charset=utf-8', headers=()):
        self.send_response(status)
        if status != 204:
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(body)))
        # no-transform: a CDN in front (Cloudflare's Rocket Loader) must not rewrite the sign-in page's script
        self.send_header('Cache-Control', 'no-store, no-transform')
        if self.close_connection:
            self.send_header('Connection', 'close')
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD' and status != 204:
            self.wfile.write(body)

    def redirect(self, location, status=303, headers=()):
        self.send(status, headers=(('Location', location), *headers))

    def send_page(self, status=200, headers=(), **fields):
        self.send(status, page(**fields), 'text/html; charset=utf-8', (('Content-Security-Policy', PAGE_CSP), *headers))

    @property
    def secure(self):
        if COOKIE_SECURE in ('true', '1', 'yes'):
            return True
        if COOKIE_SECURE in ('false', '0', 'no'):
            return False
        return self.headers.get('X-Forwarded-Proto', '').split(',')[0].strip() == 'https'

    @property
    def cookie_name(self):
        # the __Host- prefix makes the browser insist the cookie is Secure, for this host alone and every path
        return '__Host-tt_session' if self.secure else 'tt_session'

    def cookies(self, token, max_age):
        flags = f'Path=/; Max-Age={max_age}; SameSite=Lax' + ('; Secure' if self.secure else '')
        return (('Set-Cookie', f'{self.cookie_name}={token}; {flags}; HttpOnly'),
                ('Set-Cookie', f'{MARKER}={"1" if max_age else ""}; {flags}'))

    def session(self):
        """(name, account) if the request carries a good session cookie."""
        for header in self.headers.get_all('Cookie') or ():
            for part in header.split(';'):
                k, _, v = part.strip().partition('=')
                if k == self.cookie_name:
                    who = store.read_token(v)
                    if who:
                        return who
        return None

    def client(self):
        return (self.headers.get('X-Client-IP') or self.client_address[0])[:64]

    def same_origin(self):
        """Refuse forms posted from other sites."""
        site = self.headers.get('Sec-Fetch-Site')
        if site:
            return site in ('same-origin', 'none')
        origin = self.headers.get('Origin')
        if origin is None:
            return True
        return urllib.parse.urlsplit(origin).netloc.lower() == (self.headers.get('Host') or '').lower()

    def form(self):
        try:
            length = int(self.headers.get('Content-Length', ''))
        except ValueError:
            length = -1
        if not 0 <= length <= MAX_BODY or self.headers.get('Transfer-Encoding'):
            return None
        data = self.rfile.read(length).decode('utf-8', 'replace')
        try:
            return {k: v[0] for k, v in urllib.parse.parse_qs(data, max_num_fields=10).items()}
        except ValueError:
            return None

    # -------------------------------------------------- routes
    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(url.query)
        if url.path == '/auth/check':
            return self.check()
        if url.path == '/auth/login':
            to = safe_next(query.get('next', ['/'])[0])
            if self.session():
                return self.redirect(to)
            return self.send_page(next_path=to, notice='You have signed out.' if 'signedout' in query else '')
        if url.path == '/auth/me':
            who = self.session()
            if not who:
                return self.send(401, b'{"error":"signed out"}', 'application/json')
            name, account = who
            return self.send(200, json.dumps({'user': name, 'expires': account.get('expires'),
                                              'public': bool(account.get('public'))}).encode(), 'application/json')
        if url.path in ('/auth/stats', '/auth/stats.json'):
            return self.usage(url.path.endswith('.json'), query)
        if url.path == '/auth/health':
            return self.send(200, b'ok')
        self.send(404, b'Not found')

    do_HEAD = do_GET

    def usage(self, as_json, query):
        who = self.session()
        if not who:
            if as_json:
                return self.send(401, b'{"error":"signed out"}', 'application/json')
            return self.redirect('/auth/login?next=' + urllib.parse.quote('/auth/stats', safe=''), 302)
        if not who[1].get('admin') or who[1].get('public'):
            if as_json:
                return self.send(403, b'{"error":"not an admin login"}', 'application/json')
            return self.send(403, 'This login can’t see the usage page.'.encode())
        if not as_json:
            return self.send(200, STATS_PAGE, 'text/html; charset=utf-8', (('Content-Security-Policy', STATS_CSP),))
        try:
            tz = int(query.get('tz', ['0'])[0])
        except ValueError:
            tz = 0
        body = json.dumps(stats.summary(query.get('period', ['7d'])[0], tz), separators=(',', ':'))
        self.send(200, body.encode(), 'application/json')

    def beat(self, form):
        # the app is open to everyone (deploy/Caddyfile): a visitor who hasn't signed in is counted as stats.NO_LOGIN
        who = self.session()
        visit = form.get('v', '')
        try:
            active = int(form.get('a', ''))
        except ValueError:
            active = -1
        if not stats.VISIT_RE.fullmatch(visit) or not 0 <= active <= 10 ** 7:
            return self.send(400, b'Not understood')
        stats.beat(who[0] if who else stats.NO_LOGIN, visit, active, self.headers, network_of(self.client()))
        self.send(204)

    def check(self):
        if self.session():
            return self.send(204)
        method = self.headers.get('X-Forwarded-Method', 'GET')
        mode = self.headers.get('Sec-Fetch-Mode')
        wants_page = mode == 'navigate' if mode else 'text/html' in self.headers.get('Accept', '')
        if method in ('GET', 'HEAD') and wants_page:
            to = safe_next(self.headers.get('X-Forwarded-Uri', '/'))
            return self.redirect('/auth/login' + ('' if to == '/' else '?next=' + urllib.parse.quote(to, safe='')), 302)
        self.send(401, b'Sign in first')

    def do_POST(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path not in ('/auth/login', '/auth/logout', '/auth/beat'):
            return self.send(404, b'Not found')
        form = self.form()
        if form is None:
            return self.send(413, b'Too much sent')
        if not self.same_origin():
            return self.send(403, b'That form was sent from another site')
        if url.path == '/auth/beat':
            return self.beat(form)
        if url.path == '/auth/logout':
            return self.redirect('/auth/login?signedout=1', headers=self.cookies('', 0))
        self.login(form, safe_next(urllib.parse.parse_qs(url.query).get('next', ['/'])[0]))

    def login(self, form, to):
        name = store.normalise_name(form.get('username'))[:64]
        password = form.get('password', '')[:store.MAX_PASSWORD]
        ip = self.client()
        if not name or not password:
            return self.send_page(400, next_path=to, username=name, error='Enter your name and password.')
        account = store.load_users().get(name)
        wait = LIMITER.begin(ip, name, public=bool(account and account.get('public')))
        if wait:
            minutes = (wait + 59) // 60
            print(f'locked out: {name!r} from {ip}', flush=True)
            return self.send_page(429, (('Retry-After', str(wait)),), next_path=to, username=name,
                                  error=f'Too many wrong tries. Wait {minutes} minute{"s" if minutes != 1 else ""} and try again.')
        if form.get('comment'):
            # the hidden field (login.html) that only a bot fills in: refused like a wrong password, and counted
            print(f'bot refused (filled the hidden field): {name!r} from {ip}', flush=True)
            return self.send_page(401, next_path=to, username=name, error='That name and password don’t match.')
        if not HASHING.acquire(timeout=10):
            return self.send_page(503, next_path=to, username=name, error='Busy just now. Try again in a moment.')
        try:
            right = store.verify_password(password, account['hash'] if account else DUMMY_HASH)
        finally:
            HASHING.release()
        if not account or not right:
            print(f'wrong name or password: {name!r} from {ip}', flush=True)
            return self.send_page(401, next_path=to, username=name, error='That name and password don’t match.')
        LIMITER.succeeded(ip, name)
        # only someone who knows the password is told the account has ended
        problem = store.account_problem(account)
        if problem:
            print(f'{problem} account tried: {name!r} from {ip}', flush=True)
            why = 'Your demo access has ended.' if problem == 'expired' else 'This login has been switched off.'
            return self.send_page(403, next_path=to, username=name, error=why + ' Ask whoever invited you if you’d like more time.')
        token, max_age = store.make_token(name, account, SESSION_SECONDS)
        store.record_signin(name)
        stats.record_signin(name, self.headers)
        print(f'signed in: {name!r} from {ip}', flush=True)
        self.redirect(to, headers=self.cookies(token, max_age))


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64


def main():
    port = int(os.environ.get('TT_PORT', '8000'))
    store.secret_key()                    # make it now, and fail at start rather than at the first sign-in
    users = store.load_users()
    print(f'sign-in service on :{port}, {len(users)} account(s)' + ('' if users else ' (add one: tt-user add NAME)'), flush=True)
    Server((os.environ.get('TT_BIND', '0.0.0.0'), port), Handler).serve_forever()


if __name__ == '__main__':
    main()
