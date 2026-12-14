"""Who uses the demo, for how long and roughly where from: the numbers behind the usage page (/auth/stats).
Standard library only.

No cookie of its own. While the app is in front and in use, js/demo.js sends POST /auth/beat every half minute with
a random number for this page load (kept in the page's memory, never stored) and how many seconds it has been in
use, and the session cookie if the visitor has signed in. One page load is one visit. Visitors who haven't signed
in are all counted under NO_LOGIN.

Kept in TT_DATA/stats.db (SQLite): login names, times, a rough device ("iPhone · Safari") and the country, region
and city Cloudflare works out from the visitor's address (CF-IPCountry always; cf-region and cf-ipcity only if the
zone has the "Add visitor location headers" Managed Transform switched on). Never the address itself. Anything
older than TT_STATS_DAYS (90) is deleted.
"""
import collections, contextlib, datetime, os, re, sqlite3, statistics, threading, time, urllib.parse

import store

KEEP_SECONDS = int(float(os.environ.get('TT_STATS_DAYS', '90')) * 86400)
ONLINE_SECONDS = 75            # beats come every 30 s while someone is using the app
NEW_VISITS_PER_HOUR = 60       # per visitor address: a public login lets anyone in, so no one may fill the file
MAX_VISITS = 500_000
VISIT_RE = re.compile(r'[0-9a-f]{32}')
# who a visit belongs to when the visitor hasn't signed in (the app is open to everyone). Never a login's name:
# those are always lower case (store.normalise_name).
NO_LOGIN = 'No login'
PERIODS = ('today', '7d', '30d', 'all')

SCHEMA = """
CREATE TABLE IF NOT EXISTS visits (
    id TEXT PRIMARY KEY,            -- the page load's random number
    user TEXT NOT NULL,
    started INTEGER NOT NULL,       -- Unix times
    last INTEGER NOT NULL,
    active INTEGER NOT NULL,        -- seconds in front and in use
    country TEXT, region TEXT, city TEXT, device TEXT
);
CREATE INDEX IF NOT EXISTS visits_started ON visits (started);
CREATE INDEX IF NOT EXISTS visits_last ON visits (last);
CREATE TABLE IF NOT EXISTS signins (
    t INTEGER NOT NULL, user TEXT NOT NULL, country TEXT, region TEXT, city TEXT, device TEXT
);
CREATE INDEX IF NOT EXISTS signins_t ON signins (t);
"""

_lock = threading.RLock()
_db = None
_pruned = 0
_starts = collections.OrderedDict()      # visitor network -> times of the visits it started lately


def _open():
    global _db
    if _db is None:
        path = store.data_dir() / 'stats.db'
        path.parent.mkdir(parents=True, exist_ok=True)
        # readable by us alone, even if something else made the file; SQLite gives its journal files the same permissions
        os.close(os.open(path, os.O_WRONLY | os.O_CREAT, 0o600))
        os.chmod(path, 0o600)
        db = sqlite3.connect(path, check_same_thread=False, isolation_level=None, timeout=5)
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('PRAGMA synchronous=NORMAL')
        db.executescript(SCHEMA)
        _db = db
    return _db


def close():
    global _db
    with _lock:
        if _db is not None:
            _db.close()
            _db = None
        _starts.clear()


# ---------------------------------------------------------------- what a request says about its visitor
def _text(value, limit=60):
    """A header value fit to show: Cloudflare sends place names as UTF-8, which http.server reads as Latin-1."""
    if not value:
        return None
    try:
        value = value.encode('latin-1').decode('utf-8')
    except UnicodeError:
        pass
    if '%' in value:
        value = urllib.parse.unquote(value)
    value = ''.join(c for c in value if c.isprintable()).strip()[:limit]
    return value or None


def place(headers):
    """(country code, region, city) from Cloudflare's headers; None for anything it didn't say.
    XX means Cloudflare doesn't know; T1 is Tor."""
    country = (headers.get('CF-IPCountry') or '').strip().upper()
    if not re.fullmatch(r'[A-Z][A-Z0-9]', country) or country == 'XX':
        country = None
    return country, _text(headers.get('CF-Region')), _text(headers.get('CF-IPCity'))


def device(ua):
    """A rough "iPhone · Safari" from the User-Agent."""
    ua = ua or ''
    if 'iPad' in ua:
        kind = 'iPad'
    elif 'iPhone' in ua:
        kind = 'iPhone'
    elif 'Android' in ua:
        kind = 'Android phone' if 'Mobile' in ua else 'Android tablet'
    elif 'CrOS' in ua:
        kind = 'Chromebook'
    elif 'Windows' in ua:
        kind = 'Windows'
    elif 'Macintosh' in ua:
        kind = 'Mac'
    elif 'Linux' in ua:
        kind = 'Linux'
    else:
        kind = 'Other'
    for mark, name in (('Edg', 'Edge'), ('OPR/', 'Opera'), ('SamsungBrowser', 'Samsung Internet'), ('Firefox/', 'Firefox'),
                       ('FxiOS', 'Firefox'), ('CriOS', 'Chrome'), ('Chrome/', 'Chrome'), ('Safari/', 'Safari')):
        if mark in ua:
            return f'{kind} · {name}'
    return kind


# ---------------------------------------------------------------- recording
def record_signin(name, headers, now=None):
    try:
        with _lock:
            _open().execute('INSERT INTO signins VALUES (?, ?, ?, ?, ?, ?)',
                            (int(now if now is not None else time.time()), name, *place(headers), device(headers.get('User-Agent'))))
    except sqlite3.Error as e:              # never stop someone signing in because the stats can't be written
        print(f'could not record the sign-in for the usage page: {e}', flush=True)


def _may_start(network, now):
    times = _starts.get(network)
    while times and now - times[0] >= 3600:
        times.popleft()
    if times and len(times) >= NEW_VISITS_PER_HOUR:
        return False
    _starts.setdefault(network, collections.deque()).append(now)
    _starts.move_to_end(network)
    while len(_starts) > 50000:
        _starts.popitem(last=False)
    return True


def _prune(db, now):
    global _pruned
    if now - _pruned < 3600:
        return
    _pruned = now
    db.execute('DELETE FROM visits WHERE last < ?', (now - KEEP_SECONDS,))
    db.execute('DELETE FROM signins WHERE t < ?', (now - KEEP_SECONDS,))


def beat(name, visit, active, headers, network, now=None):
    """Note that `name`'s page load `visit` has been in use for `active` seconds. False if it was refused."""
    now = int(now if now is not None else time.time())
    try:
        with _lock:
            db = _open()
            _prune(db, now)
            row = db.execute('SELECT user, started FROM visits WHERE id = ?', (visit,)).fetchone()
            if row:
                if row[0] != name:
                    return False
                # never more time in use than the visit has lasted, and never less than was said before
                db.execute('UPDATE visits SET last = ?, active = MAX(active, ?) WHERE id = ?',
                           (now, min(active, now - row[1] + 10), visit))
                return True
            if not _may_start(network, now) or db.execute('SELECT COUNT(*) FROM visits').fetchone()[0] >= MAX_VISITS:
                return False
            db.execute('INSERT INTO visits VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                       (visit, name, now, now, min(active, 10), *place(headers), device(headers.get('User-Agent'))))
            return True
    except sqlite3.Error as e:
        print(f'could not record a visit for the usage page: {e}', flush=True)
        return False


# ---------------------------------------------------------------- the usage page's numbers
def _where(row):
    return {'country': row[0], 'region': row[1], 'city': row[2]}


def summary(period='7d', tz_minutes=0, now=None):
    """Everything the usage page shows. `tz_minutes` is the viewer's offset from UTC (60 for British Summer Time),
    so that "today" and the days of the chart are theirs."""
    now = int(now if now is not None else time.time())
    period = period if period in PERIODS else '7d'
    off = max(-14 * 60, min(14 * 60, int(tz_minutes))) * 60
    midnight = (now + off) // 86400 * 86400 - off
    since = {'today': midnight, '7d': midnight - 6 * 86400, '30d': midnight - 29 * 86400, 'all': now - KEEP_SECONDS}[period]
    first_day = midnight - 29 * 86400

    with _lock:
        db = _open()
        q = lambda sql, *args: db.execute(sql, args).fetchall()      # noqa: E731
        online = q('SELECT user, started, last, active, country, region, city, device FROM visits '
                   'WHERE last >= ? ORDER BY started', now - ONLINE_SECONDS)
        visits = q('SELECT user, active, country, region, city, device FROM visits WHERE started >= ?', since)
        signins = q('SELECT COUNT(*) FROM signins WHERE t >= ?', since)[0][0]
        daily = q('SELECT (started + ?) / 86400, COUNT(*), COUNT(DISTINCT user), SUM(active) FROM visits '
                  'WHERE started >= ? GROUP BY 1', off, first_day)
        daily_signins = dict(q('SELECT (t + ?) / 86400, COUNT(*) FROM signins WHERE t >= ? GROUP BY 1', off, first_day))
        recent = q('SELECT user, started, last, active, country, region, city, device FROM visits ORDER BY started DESC LIMIT 50')
        per_user = {r[0]: r[1:] for r in q('SELECT user, COUNT(*), SUM(active) FROM visits WHERE started >= ? GROUP BY user', since)}
        # SQLite fills the other columns from the row that has the MAX
        last_seen = {r[0]: r[1:] for r in q('SELECT user, MAX(last), country, region, city FROM visits GROUP BY user')}
        last_signin = dict(q('SELECT user, MAX(t) FROM signins GROUP BY user'))
        detail = q('SELECT MAX(country IS NOT NULL), MAX(region IS NOT NULL OR city IS NOT NULL) FROM '
                   '(SELECT country, region, city FROM visits WHERE started >= ? UNION ALL '
                   ' SELECT country, region, city FROM signins WHERE t >= ?)', first_day, first_day)[0]

    places, countries, devices = {}, {}, {}
    for user, active, country, region, city, dev in visits:
        for table, key in ((places, (country, region, city)), (countries, country), (devices, dev or 'Other')):
            entry = table.setdefault(key, [0, set(), 0])
            entry[0] += 1
            entry[1].add(user)
            entry[2] += active
    actives = [v[1] for v in visits]

    # sign-ins from before the usage page existed are in the old log
    for name, iso in store.last_signins().items():
        if name not in last_signin:
            with contextlib.suppress(ValueError):
                last_signin[name] = int(datetime.datetime.fromisoformat(iso).timestamp())
    accounts = store.load_users()
    logins = []
    for name in sorted(set(accounts) | set(per_user) | set(last_seen)):
        account = accounts.get(name)
        state = 'open' if name == NO_LOGIN else 'removed' if account is None else store.account_problem(account) or (
            'admin' if account.get('admin') else 'public' if account.get('public') else 'active')
        n, active = per_user.get(name, (0, 0))
        seen = last_seen.get(name)
        logins.append({'user': name, 'state': state, 'expires': account and account.get('expires'),
                       'last_signin': last_signin.get(name), 'visits': n, 'active': active or 0,
                       'last_seen': seen[0] if seen else None, 'where': _where(seen[1:]) if seen else None})

    by_day = {r[0]: r[1:] for r in daily}
    first = (first_day + off) // 86400           # the viewer's days, numbered as if they were UTC days
    return {
        'now': now,
        'period': period,
        'since': since,
        'keep_days': KEEP_SECONDS // 86400,
        'location_detail': 'city' if detail[1] else 'country' if detail[0] else 'none',
        'online': [{'user': r[0], 'started': r[1], 'last': r[2], 'active': r[3], 'where': _where(r[4:7]), 'device': r[7]}
                   for r in online],
        'totals': {'signins': signins, 'visits': len(visits), 'logins': len({v[0] for v in visits}),
                   'active': sum(actives), 'median_active': int(statistics.median(actives)) if actives else 0},
        'daily': [{'day': time.strftime('%Y-%m-%d', time.gmtime(d * 86400)), 'visits': by_day.get(d, (0, 0, 0))[0],
                   'logins': by_day.get(d, (0, 0, 0))[1], 'active': by_day.get(d, (0, 0, 0))[2] or 0,
                   'signins': daily_signins.get(d, 0)}
                  for d in range(first, first + 30)],
        'countries': sorted(({'country': k, 'visits': v[0], 'logins': len(v[1]), 'active': v[2]} for k, v in countries.items()),
                            key=lambda p: (-p['visits'], -p['active'])),
        'places': sorted(({**_where(k), 'visits': v[0], 'logins': len(v[1]), 'active': v[2]} for k, v in places.items()),
                         key=lambda p: (-p['visits'], -p['active'])),
        'devices': sorted(({'device': k, 'visits': v[0], 'logins': len(v[1]), 'active': v[2]} for k, v in devices.items()),
                          key=lambda p: (-p['visits'], -p['active'])),
        'logins': logins,
        'recent': [{'user': r[0], 'started': r[1], 'last': r[2], 'active': r[3], 'where': _where(r[4:7]), 'device': r[7],
                    'online': r[2] >= now - ONLINE_SECONDS} for r in recent],
    }
