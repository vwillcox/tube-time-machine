"""Accounts, password hashes and session tokens for the Tube Time Machine demo. Standard library only.

Everything lives in one folder (TT_DATA, default /data; a Docker volume):
    users.json    the accounts: password hash, last day it works, a per-account session id
    secret.key    signs session cookies (made on first use; delete it to sign everyone out)
    signins.log   who signed in and when, one JSON line each
"""
import base64, contextlib, datetime, fcntl, hashlib, hmac, json, os, re, secrets, time
from pathlib import Path

NAME_RE = re.compile(r'[a-z0-9][a-z0-9._@-]{0,63}')
MIN_PASSWORD = 10          # for passwords you choose yourself; generated ones are longer
MAX_PASSWORD = 256
# scrypt, 16 MB and about a quarter of a second a try (one of OWASP's recommended settings)
SCRYPT_N, SCRYPT_R, SCRYPT_P = 2 ** 14, 8, 5
PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'   # no i, l, o, 0 or 1 to mistake for each other
LOG_LIMIT = 1_000_000


def data_dir():
    return Path(os.environ.get('TT_DATA', '/data'))


def today():
    return datetime.datetime.now(datetime.timezone.utc).date()


def _b64(b):
    return base64.urlsafe_b64encode(b).decode().rstrip('=')


def _unb64(s):
    return base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))


# ---------------------------------------------------------------- passwords
def _scrypt(password, salt, n, r, p):
    return hashlib.scrypt(password.encode('utf-8'), salt=salt, n=n, r=r, p=p, maxmem=64 * 1024 * 1024, dklen=32)


def hash_password(password):
    salt = secrets.token_bytes(16)
    return f'scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${_b64(salt)}${_b64(_scrypt(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P))}'


def verify_password(password, stored):
    try:
        kind, n, r, p, salt, want = stored.split('$')
        if kind != 'scrypt':
            return False
        return hmac.compare_digest(_scrypt(password, _unb64(salt), int(n), int(r), int(p)), _unb64(want))
    except (ValueError, TypeError):
        return False


def generate_password():
    return '-'.join(''.join(secrets.choice(PASSWORD_ALPHABET) for _ in range(4)) for _ in range(3))


# ---------------------------------------------------------------- accounts
def normalise_name(name):
    return (name or '').strip().lower()


def _write_private(path, text):
    """Replace a file in one step, readable by us alone, so a reader never sees half of it."""
    tmp = path.with_name(f'.{path.name}.{os.getpid()}.{secrets.token_hex(4)}')
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


_cache = (None, {})


def load_users():
    """{name: account}. Re-read only when the file has changed (tt-user runs as another process)."""
    global _cache
    path = data_dir() / 'users.json'
    try:
        st = path.stat()
    except FileNotFoundError:
        return {}
    stamp = (str(path), st.st_ino, st.st_mtime_ns, st.st_size)
    if _cache[0] != stamp:
        _cache = (stamp, json.loads(path.read_text(encoding='utf-8'))['users'])
    return _cache[1]


@contextlib.contextmanager
def edit_users():
    """Change accounts: yields a fresh {name: account}, and saves it if the block finishes without an error."""
    d = data_dir()
    d.mkdir(parents=True, exist_ok=True)
    with open(d / 'users.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        path = d / 'users.json'
        users = json.loads(path.read_text(encoding='utf-8'))['users'] if path.exists() else {}
        yield users
        _write_private(path, json.dumps({'version': 1, 'users': users}, indent=1, sort_keys=True))


def new_session_id():
    return secrets.token_hex(12)


def account_problem(account, on=None):
    """None if the account works today, else 'disabled' or 'expired'. `expires` is the last day it works (UTC)."""
    if account.get('disabled'):
        return 'disabled'
    expires = account.get('expires')
    if expires and (on or today()) > datetime.date.fromisoformat(expires):
        return 'expired'
    return None


def expiry_timestamp(account):
    """The moment the account stops working, as a Unix time, or None if it never does."""
    if not account.get('expires'):
        return None
    day = datetime.date.fromisoformat(account['expires']) + datetime.timedelta(days=1)
    return int(datetime.datetime(day.year, day.month, day.day, tzinfo=datetime.timezone.utc).timestamp())


# ---------------------------------------------------------------- session tokens
def secret_key():
    path = data_dir() / 'secret.key'
    try:
        key = path.read_bytes()
    except FileNotFoundError:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f'.secret.{os.getpid()}.{secrets.token_hex(4)}')
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as f:
            f.write(secrets.token_bytes(32))
        try:
            os.link(tmp, path)              # fails if someone else made it first; theirs then wins
        except FileExistsError:
            pass
        finally:
            os.unlink(tmp)
        key = path.read_bytes()
    if len(key) < 32:
        raise RuntimeError(f'{path} is damaged: delete it and restart (everyone will have to sign in again)')
    return key


def _sign(payload, key):
    return _b64(hmac.new(key, payload.encode(), hashlib.sha256).digest())


def make_token(name, account, lifetime, now=None):
    """A signed cookie value. It ends after `lifetime` seconds, or when the account does if that's sooner."""
    now = int(now if now is not None else time.time())
    end = now + int(lifetime)
    account_end = expiry_timestamp(account)
    if account_end is not None:
        end = min(end, account_end)
    payload = _b64(json.dumps({'u': name, 's': account['sid'], 'e': end}, separators=(',', ':')).encode())
    return f'{payload}.{_sign(payload, secret_key())}', end - now


def read_token(token, now=None):
    """(name, account) for a cookie that is genuine, in date, and whose account still works; else None.
    Removing, disabling or resetting an account changes or drops its session id, which ends its sessions at once."""
    if not token or len(token) > 600:
        return None
    payload, _, signature = token.partition('.')
    if not hmac.compare_digest(signature.encode(), _sign(payload, secret_key()).encode()):
        return None
    try:
        claim = json.loads(_unb64(payload))
        name, sid, end = claim['u'], claim['s'], claim['e']
    except (ValueError, KeyError, TypeError):
        return None
    if (now if now is not None else time.time()) >= end:
        return None
    account = load_users().get(name)
    if not account or account.get('sid') != sid or account_problem(account):
        return None
    return name, account


# ---------------------------------------------------------------- the sign-in log
def record_signin(name):
    path = data_dir() / 'signins.log'
    try:
        if path.exists() and path.stat().st_size > LOG_LIMIT:
            os.replace(path, path.with_suffix('.log.1'))
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        with os.fdopen(fd, 'a', encoding='utf-8') as f:
            f.write(json.dumps({'t': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'), 'user': name}) + '\n')
    except OSError as e:                       # never stop someone signing in because the log can't be written
        print(f'could not write the sign-in log: {e}', flush=True)


def last_signins():
    """{name: ISO time of the latest sign-in}."""
    out = {}
    for path in (data_dir() / 'signins.log.1', data_dir() / 'signins.log'):
        try:
            for line in path.read_text(encoding='utf-8').splitlines():
                with contextlib.suppress(ValueError, KeyError):
                    row = json.loads(line)
                    out[row['user']] = row['t']
        except FileNotFoundError:
            pass
    return out
