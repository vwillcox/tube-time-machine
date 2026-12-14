"""Tests for the demo's sign-in service. From this folder: python3 -m unittest -v test_auth"""
import contextlib, datetime, http.client, io, json, os, socket, tempfile, threading, time, unittest, urllib.parse

_tmp = tempfile.TemporaryDirectory()
os.environ['TT_DATA'] = _tmp.name
os.environ['TT_COOKIE_SECURE'] = 'auto'

import manage, server, stats, store  # noqa: E402  (they read the environment as they load)


def run(*argv, stdin=None):
    out, err = io.StringIO(), io.StringIO()
    import sys
    old = sys.stdin
    if stdin is not None:
        sys.stdin = io.StringIO(stdin)
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = manage.main(list(argv))
    finally:
        sys.stdin = old
    return code, out.getvalue(), err.getvalue()


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.Server(('127.0.0.1', 0), server.Handler)
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        stats.close()
        stats._pruned = 0
        for f in os.listdir(_tmp.name):
            os.unlink(os.path.join(_tmp.name, f))
        server.LIMITER.tries.clear()
        self.quiet = contextlib.redirect_stdout(io.StringIO())
        self.quiet.__enter__()
        self.addCleanup(self.quiet.__exit__, None, None, None)

    def add(self, name='alice', password='correct horse battery', *extra):
        code, _, err = run('add', name, '--password-stdin', *extra, stdin=password + '\n')
        self.assertEqual(code, 0, err)
        return password

    def request(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        h = dict(headers or {})
        if body is not None:
            body = urllib.parse.urlencode(body)
            h.setdefault('Content-Type', 'application/x-www-form-urlencoded')
        c.request(method, path, body, h)
        r = c.getresponse()
        data = r.read().decode()
        c.close()
        return r, data

    def sign_in(self, name='alice', password='correct horse battery', path='/auth/login', headers=None):
        return self.request('POST', path, {'username': name, 'password': password}, headers)

    def cookie(self, response):
        for k, v in response.getheaders():
            if k == 'Set-Cookie' and 'tt_session=' in v:
                return v.split(';')[0]
        return None

    def check(self, cookie=None, **headers):
        h = {k.replace('_', '-'): v for k, v in headers.items()}
        if cookie:
            h['Cookie'] = cookie
        return self.request('GET', '/auth/check', headers=h)[0]


class SignIn(Base):
    def test_right_password_gives_a_session(self):
        self.add()
        r, _ = self.sign_in()
        self.assertEqual((r.status, r.getheader('Location')), (303, '/'))
        cookie = self.cookie(r)
        self.assertEqual(self.check(cookie).status, 204)
        me, body = self.request('GET', '/auth/me', headers={'Cookie': cookie})
        self.assertEqual((me.status, json.loads(body)), (200, {'user': 'alice', 'expires': None, 'public': False}))

    def test_name_is_not_case_sensitive(self):
        self.add()
        self.assertEqual(self.sign_in(' Alice ')[0].status, 303)

    def test_wrong_password_and_unknown_name_answer_alike(self):
        self.add()
        a, page_a = self.sign_in(password='nope nope nope')
        b, page_b = self.sign_in(name='mallory', password='nope nope nope')
        self.assertEqual((a.status, b.status), (401, 401))
        self.assertIsNone(self.cookie(a))
        self.assertEqual(page_a.replace('alice', 'X'), page_b.replace('mallory', 'X'))

    def test_what_is_typed_is_escaped(self):
        _, body = self.sign_in(name='"><script>alert(1)</script>{{next}}', password='x')
        self.assertNotIn('<script>alert', body)
        self.assertIn('&quot;&gt;&lt;script&gt;', body)
        self.assertIn('{{next}}', body)

    def test_cookie_flags(self):
        self.add()
        r, _ = self.sign_in()
        plain = [v for k, v in r.getheaders() if k == 'Set-Cookie']
        self.assertTrue(plain[0].startswith('tt_session=') and 'HttpOnly' in plain[0] and 'SameSite=Lax' in plain[0])
        self.assertNotIn('Secure', plain[0])
        self.assertTrue(plain[1].startswith('tt_demo=1') and 'HttpOnly' not in plain[1])
        r, _ = self.sign_in(headers={'X-Forwarded-Proto': 'https'})
        secure = [v for k, v in r.getheaders() if k == 'Set-Cookie']
        self.assertTrue(secure[0].startswith('__Host-tt_session=') and '; Secure' in secure[0] and 'Path=/' in secure[0])
        self.assertNotIn('Domain', secure[0])
        self.assertEqual(self.check(secure[0].split(';')[0], X_Forwarded_Proto='https').status, 204)

    def test_next_stays_on_this_site(self):
        self.add()
        for given, want in (('/index.html?a=1', '/index.html?a=1'), ('//evil.example', '/'), ('https://evil.example', '/'),
                            ('/\\evil.example', '/'), ('/\t/evil.example', '/'), ('/auth/logout', '/'), ('/a\r\nSet-Cookie: x=1', '/')):
            r, _ = self.sign_in(path='/auth/login?next=' + urllib.parse.quote(given, safe=''))
            self.assertEqual(r.getheader('Location'), want, given)

    def test_forms_from_other_sites_are_refused(self):
        self.add()
        for headers in ({'Sec-Fetch-Site': 'cross-site'}, {'Sec-Fetch-Site': 'same-site'}, {'Origin': 'https://evil.example'}, {'Origin': 'null'}):
            self.assertEqual(self.sign_in(headers=headers)[0].status, 403, headers)
        self.assertEqual(self.sign_in(headers={'Origin': f'http://127.0.0.1:{self.port}'})[0].status, 303)

    def test_oversized_form(self):
        self.assertEqual(self.request('POST', '/auth/login', {'username': 'a', 'password': 'x' * 10000})[0].status, 413)

    def test_page_policy_allows_its_own_script_only(self):
        r, body = self.request('GET', '/auth/login')
        self.assertIn("script-src 'sha256-", r.getheader('Content-Security-Policy'))
        self.assertEqual(r.getheader('Cache-Control'), 'no-store, no-transform')
        self.assertIn('action="/auth/login?next=%2F"', body)

    def test_a_bot_that_fills_the_hidden_field_is_refused(self):
        self.add()
        self.assertIn('name="comment"', self.request('GET', '/auth/login')[1])
        r, body = self.request('POST', '/auth/login', {'username': 'alice', 'password': 'correct horse battery', 'comment': 'hi'})
        self.assertEqual(r.status, 401)
        self.assertIsNone(self.cookie(r))
        self.assertIn('don’t match', body)
        r, _ = self.request('POST', '/auth/login', {'username': 'alice', 'password': 'correct horse battery', 'comment': ''})
        self.assertEqual(r.status, 303)


class PublicLogin(Base):
    """tt-user add NAME --public: a login whose password is published (only bots are kept out)."""
    def test_short_password_allowed_only_for_a_public_login(self):
        self.assertEqual(run('add', 'demo', '--password-stdin', stdin='demo\n')[0], 1)
        self.add('demo', 'demo', '--public')
        self.assertEqual(self.sign_in('demo', 'demo')[0].status, 303)
        self.assertEqual(run('reset', 'demo', '--password-stdin', stdin='demo2\n')[0], 0)
        self.assertEqual(self.sign_in('demo', 'demo2')[0].status, 303)

    def test_me_says_public_and_list_shows_it(self):
        self.add()
        self.add('demo', 'demo', '--public')
        for name, password, public in (('demo', 'demo', True), ('alice', 'correct horse battery', False)):
            cookie = self.cookie(self.sign_in(name, password)[0])
            r, body = self.request('GET', '/auth/me', headers={'Cookie': cookie})
            self.assertIs(json.loads(body)['public'], public)
        _, out, _ = run('list')
        rows = {line.split()[0]: line.split() for line in out.splitlines()[1:]}
        self.assertEqual((rows['demo'][1], rows['alice'][1]), ('public', 'active'))

    def test_nobody_can_lock_a_public_login_for_everyone(self):
        self.add('demo', 'demo', '--public')
        for i in range(60):    # wrong tries from many visitors, past the name-wide limit of 50
            self.sign_in('demo', 'wrong', headers={'X-Client-IP': f'198.51.100.{i}'})
        self.assertEqual(self.sign_in('demo', 'demo', headers={'X-Client-IP': '203.0.113.5'})[0].status, 303)
        # one visitor still gets five tries
        for _ in range(5):
            self.sign_in('demo', 'wrong', headers={'X-Client-IP': '192.0.2.1'})
        self.assertEqual(self.sign_in('demo', 'demo', headers={'X-Client-IP': '192.0.2.1'})[0].status, 429)

    def test_named_logins_keep_the_name_wide_lockout(self):
        self.add()
        for i in range(50):
            self.sign_in(password='wrong wrong wrong', headers={'X-Client-IP': f'198.51.100.{i}'})
        self.assertEqual(self.sign_in(headers={'X-Client-IP': '203.0.113.5'})[0].status, 429)


class Sessions(Base):
    def setUp(self):
        super().setUp()
        self.add()
        self.c = self.cookie(self.sign_in()[0])

    def test_no_cookie(self):
        page = self.check(Accept='text/html,*/*', X_Forwarded_Uri='/?x=1')
        self.assertEqual((page.status, page.getheader('Location')), (302, '/auth/login?next=%2F%3Fx%3D1'))
        self.assertEqual(self.check(Sec_Fetch_Mode='navigate').getheader('Location'), '/auth/login')
        self.assertEqual(self.check(Accept='*/*').status, 401)
        self.assertEqual(self.check(Sec_Fetch_Mode='cors', Accept='text/html').status, 401)
        self.assertEqual(self.check(X_Forwarded_Method='POST', Accept='text/html').status, 401)
        self.assertEqual(self.request('GET', '/auth/me')[0].status, 401)

    def test_tampering(self):
        name, value = self.c.split('=', 1)
        payload, sig = value.split('.')
        for bad in (f'{name}={payload}.{sig[:-2]}AA', f'{name}={payload}x.{sig}', f'{name}={payload}', f'{name}=', f'{name}=é.é',
                    f'{name}={payload}.é'):
            self.assertIn(self.check(bad.encode('latin-1').decode('latin-1')).status, (401,), bad)

    def test_session_runs_out(self):
        name, account = 'alice', store.load_users()['alice']
        token, _ = store.make_token(name, account, 10, now=time.time() - 11)
        self.assertIsNone(store.read_token(token))

    def test_removing_disabling_or_resetting_ends_sessions(self):
        for command in (('disable', 'alice'), ('reset', 'alice'), ('remove', 'alice')):
            with self.subTest(command[0]):
                if command[0] != 'disable':
                    run('remove', 'alice')
                    self.add()
                    self.c = self.cookie(self.sign_in()[0])
                self.assertEqual(self.check(self.c).status, 204)
                self.assertEqual(run(*command)[0], 0)
                self.assertEqual(self.check(self.c).status, 401)

    def test_a_new_login_with_an_old_name_does_not_revive_sessions(self):
        run('remove', 'alice')
        self.add()
        self.assertEqual(self.check(self.c).status, 401)

    def test_new_secret_signs_everyone_out(self):
        os.unlink(os.path.join(_tmp.name, 'secret.key'))
        self.assertEqual(self.check(self.c).status, 401)

    def test_sign_out(self):
        r, _ = self.request('POST', '/auth/logout', {}, {'Cookie': self.c})
        self.assertEqual((r.status, r.getheader('Location')), (303, '/auth/login?signedout=1'))
        cleared = [v for k, v in r.getheaders() if k == 'Set-Cookie']
        self.assertTrue(all('Max-Age=0' in v for v in cleared) and len(cleared) == 2)
        self.assertEqual(self.request('POST', '/auth/logout', {}, {'Sec-Fetch-Site': 'cross-site'})[0].status, 403)

    def test_already_signed_in_skips_the_page(self):
        r, _ = self.request('GET', '/auth/login?next=%2Findex.html', headers={'Cookie': self.c})
        self.assertEqual((r.status, r.getheader('Location')), (303, '/index.html'))


class Expiry(Base):
    def set_end(self, day):
        with store.edit_users() as users:
            users['alice']['expires'] = day.isoformat()

    def test_works_on_its_last_day_and_not_after(self):
        self.add('alice', 'correct horse battery', '--days', '14')
        self.assertEqual(store.load_users()['alice']['expires'], (store.today() + datetime.timedelta(days=14)).isoformat())
        self.set_end(store.today())
        r, _ = self.sign_in()
        self.assertEqual(r.status, 303)
        cookie = self.cookie(r)
        self.set_end(store.today() - datetime.timedelta(days=1))
        self.assertEqual(self.check(cookie).status, 401)
        r, body = self.sign_in()
        self.assertEqual(r.status, 403)
        self.assertIn('access has ended', body)
        self.assertNotIn('access has ended', self.sign_in(password='wrong wrong wrong')[1])

    def test_cookie_never_outlives_the_login(self):
        self.add()
        self.set_end(store.today())
        _, seconds = store.make_token('alice', store.load_users()['alice'], 30 * 86400)
        self.assertLessEqual(seconds, 86400)

    def test_extend(self):
        self.add('alice', 'correct horse battery', '--days', '2')
        self.assertEqual(run('extend', 'alice', '--days', '3')[0], 0)
        self.assertEqual(store.load_users()['alice']['expires'], (store.today() + datetime.timedelta(days=5)).isoformat())
        run('extend', 'alice', '--forever')
        self.assertIsNone(store.load_users()['alice']['expires'])


class Lockout(Base):
    def test_five_wrong_tries_then_wait_even_with_the_right_password(self):
        self.add()
        for _ in range(5):
            self.assertEqual(self.sign_in(password='wrong wrong wrong')[0].status, 401)
        r, body = self.sign_in()
        self.assertEqual(r.status, 429)
        self.assertGreater(int(r.getheader('Retry-After')), 800)
        self.assertIn('Too many wrong tries', body)

    def test_lockout_is_per_visitor(self):
        self.add()
        for _ in range(6):
            self.sign_in(password='wrong wrong wrong', headers={'X-Client-IP': '203.0.113.9'})
        self.assertEqual(self.sign_in(headers={'X-Client-IP': '198.51.100.7'})[0].status, 303)

    def test_one_visitor_trying_many_names(self):
        for i in range(20):
            self.assertEqual(self.sign_in(f'guess{i}', 'wrong wrong wrong')[0].status, 401)
        self.assertEqual(self.sign_in('guess99', 'wrong wrong wrong')[0].status, 429)

    def test_right_password_forgives(self):
        self.add()
        for _ in range(3):
            for _ in range(4):
                self.sign_in(password='wrong wrong wrong')
            self.assertEqual(self.sign_in()[0].status, 303)

    def test_ipv6_is_counted_by_network(self):
        self.assertEqual(server.network_of('2001:db8:1:2:3:4:5:6'), server.network_of('2001:db8:1:2::99'))
        self.assertNotEqual(server.network_of('2001:db8:1:2::1'), server.network_of('2001:db8:1:3::1'))
        self.assertEqual(server.network_of('::ffff:203.0.113.9'), '203.0.113.9')
        self.add()
        for i in range(5):
            self.assertEqual(self.sign_in(password='wrong wrong wrong', headers={'X-Client-IP': f'2001:db8::{i}'})[0].status, 401)
        self.assertEqual(self.sign_in(headers={'X-Client-IP': '2001:db8::beef'})[0].status, 429)

    def test_window_passes(self):
        lim = server.Limiter()
        for _ in range(5):
            self.assertEqual(lim.begin('ip', 'a', now=100.0), 0)
        self.assertGreater(lim.begin('ip', 'a', now=101.0), 0)
        self.assertEqual(lim.begin('ip', 'a', now=100.0 + lim.WINDOW), 0)

    def test_a_burst_cannot_slip_through(self):
        self.add()
        results = []
        threads = [threading.Thread(target=lambda: results.append(self.sign_in(password='wrong wrong wrong')[0].status)) for _ in range(12)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(sorted(results).count(401), 5, results)
        self.assertEqual(sorted(results).count(429), 7, results)


class Framing(Base):
    """Caddy may send many visitors' requests down one connection. A body we don't read must never be taken for the
    next request: its answer would then be read as the answer to someone else's (a "200" there means "signed in")."""

    def raw(self, data):
        with socket.create_connection(('127.0.0.1', self.port), timeout=5) as s:
            s.sendall(data)
            out = b''
            while True:
                try:
                    chunk = s.recv(65536)
                except (socket.timeout, ConnectionResetError):
                    break
                if not chunk:
                    break
                out += chunk
            return out

    def test_a_body_is_never_read_as_a_second_request(self):
        hidden = b'GET /auth/health HTTP/1.1\r\nHost: x\r\n\r\n'
        for method, path in (('GET', '/auth/me'), ('HEAD', '/auth/me'), ('GET', '/auth/check'), ('GET', '/auth/login'),
                             ('GET', '/nowhere'), ('POST', '/nowhere'), ('PUT', '/auth/me'), ('DELETE', '/auth/check'),
                             ('OPTIONS', '/auth/login')):
            for framing in (b'Content-Length: %d\r\n\r\n%s' % (len(hidden), hidden),
                            b'Transfer-Encoding: chunked\r\n\r\n%x\r\n%s\r\n0\r\n\r\n' % (len(hidden), hidden)):
                with self.subTest(method=method, path=path, framing=framing[:17]):
                    out = self.raw(f'{method} {path} HTTP/1.1\r\nHost: x\r\n'.encode() + framing)
                    self.assertEqual(out.count(b'HTTP/1.1 '), 1, out)

    def test_kept_alive_when_there_is_no_body(self):
        two = b'GET /auth/health HTTP/1.1\r\nHost: x\r\n\r\nGET /auth/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'
        self.assertEqual(self.raw(two).count(b'HTTP/1.1 200'), 2)


class Commands(Base):
    def test_generated_password_works_and_only_its_hash_is_kept(self):
        code, out, _ = run('add', 'bob')
        self.assertEqual(code, 0)
        password = out.split('Password: ')[1].split()[0]
        self.assertRegex(password, r'^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$')
        with open(os.path.join(_tmp.name, 'users.json')) as f:
            self.assertNotIn(password, f.read())
        self.assertEqual(self.sign_in('bob', password)[0].status, 303)

    def test_mistakes_are_explained_and_change_nothing(self):
        self.add()
        for argv in (('add', 'alice'), ('add', 'bad name'), ('add', 'x', '--days', '0'), ('add', 'x', '--until', 'tomorrow'),
                     ('add', 'x', '--until', '2001-01-01'), ('remove', 'nobody'), ('extend', 'alice')):
            code, _, err = run(*argv)
            self.assertEqual(code, 1, argv)
            self.assertTrue(err.startswith('tt-user: '), err)
        self.assertEqual(run('add', 'y', '--password-stdin', stdin='short\n')[0], 1)
        self.assertEqual(list(store.load_users()), ['alice'])

    def test_list_shows_state_and_last_sign_in(self):
        self.add()
        self.add('bob')
        run('disable', 'bob')
        self.sign_in()
        _, out, _ = run('list')
        rows = {line.split()[0]: line.split() for line in out.splitlines()[1:]}
        self.assertEqual(rows['alice'][1], 'active')
        self.assertEqual(rows['bob'][1], 'disabled')
        self.assertEqual(rows['bob'][-1], 'never')
        self.assertNotEqual(rows['alice'][-1], 'never')

    def test_files_are_private(self):
        self.add()
        self.sign_in()
        for f in ('users.json', 'secret.key', 'signins.log', 'stats.db'):
            self.assertEqual(os.stat(os.path.join(_tmp.name, f)).st_mode & 0o077, 0, f)

    def test_a_usage_file_made_by_something_else_is_made_private(self):
        stats.close()
        path = os.path.join(_tmp.name, 'stats.db')
        os.close(os.open(path, os.O_WRONLY | os.O_CREAT, 0o644))
        os.chmod(path, 0o644)
        self.add()
        self.sign_in()
        self.assertEqual(os.stat(path).st_mode & 0o077, 0)

    def test_admin(self):
        self.add()
        self.add('demo', 'demo', '--public')
        self.assertEqual(run('admin', 'alice')[0], 0)
        self.assertTrue(store.load_users()['alice']['admin'])
        _, out, _ = run('list')
        self.assertIn('admin', {line.split()[0]: line.split()[1] for line in out.splitlines()[1:]}['alice'])
        code, _, err = run('admin', 'demo')
        self.assertEqual(code, 1, 'a public login must never see the usage page')
        self.assertIn('public', err)
        self.assertEqual(run('admin', 'alice', '--off')[0], 0)
        self.assertNotIn('admin', store.load_users()['alice'])


IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
VISIT = '0123456789abcdef0123456789abcdef'


class Usage(Base):
    def setUp(self):
        super().setUp()
        self.add()
        self.add('boss', 'the boss password')
        run('admin', 'boss')
        self.alice = self.cookie(self.sign_in(headers={'CF-IPCountry': 'GB', 'CF-Region': 'England', 'CF-IPCity': 'London'})[0])
        self.boss = self.cookie(self.sign_in('boss', 'the boss password')[0])

    def beat(self, cookie, visit=VISIT, active=0, **headers):
        h = {k.replace('_', '-'): v for k, v in headers.items()}
        if cookie:
            h['Cookie'] = cookie
        return self.request('POST', '/auth/beat', {'v': visit, 'a': active}, h)[0]

    def summary(self, cookie=None, query=''):
        r, body = self.request('GET', '/auth/stats.json' + query, headers={'Cookie': cookie or self.boss})
        return r, (json.loads(body) if r.status == 200 else body)

    def test_a_beat_makes_a_visit_with_its_place_and_device(self):
        r = self.beat(self.alice, CF_IPCountry='GB', CF_Region='England', CF_IPCity='London', User_Agent=IPHONE)
        self.assertEqual(r.status, 204)
        self.assertEqual(self.beat(self.alice, active=5).status, 204)
        _, d = self.summary()
        self.assertEqual(len(d['online']), 1)
        v = d['online'][0]
        self.assertEqual((v['user'], v['where'], v['device']), ('alice', {'country': 'GB', 'region': 'England', 'city': 'London'}, 'iPhone · Safari'))
        self.assertEqual(v['active'], 5)
        self.assertEqual((d['totals']['visits'], d['totals']['signins'], d['location_detail']), (1, 2, 'city'))
        self.assertEqual(d['countries'][0]['country'], 'GB')
        logins = {l['user']: l for l in d['logins']}
        self.assertEqual((logins['alice']['visits'], logins['alice']['state'], logins['boss']['state']), (1, 'active', 'admin'))
        self.assertIsNotNone(logins['alice']['last_signin'])
        self.assertEqual(d['daily'][-1]['visits'], 1)

    def test_beats_need_this_site_and_sense(self):
        self.assertEqual(self.beat(self.alice, Sec_Fetch_Site='cross-site').status, 403)
        self.assertEqual(self.beat(None, Sec_Fetch_Site='cross-site').status, 403)
        self.assertEqual(self.beat(self.alice, visit='not-a-visit').status, 400)
        self.assertEqual(self.beat(None, active=-1).status, 400)
        self.assertEqual(self.summary()[1]['totals']['visits'], 0)

    def test_a_visitor_who_has_not_signed_in_is_counted(self):
        self.assertEqual(self.beat(None, CF_IPCountry='FR', User_Agent=IPHONE).status, 204)
        self.assertEqual(self.beat(None, active=5).status, 204)
        _, d = self.summary()
        v = d['online'][0]
        self.assertEqual((v['user'], v['where']['country'], v['active']), (stats.NO_LOGIN, 'FR', 5))
        logins = {l['user']: l for l in d['logins']}
        self.assertEqual((logins[stats.NO_LOGIN]['state'], logins[stats.NO_LOGIN]['visits']), ('open', 1))
        # and a signed-in visitor can't take over a visit started without a login, or the other way round
        self.assertEqual(self.beat(self.alice, active=8).status, 204)
        self.assertEqual(self.summary()[1]['online'][0]['active'], 5)
        self.assertEqual(self.beat(self.alice, visit='a' * 32).status, 204)
        self.assertEqual(self.beat(None, visit='a' * 32, active=8).status, 204)
        self.assertEqual({v['user']: v['active'] for v in self.summary()[1]['online']}, {stats.NO_LOGIN: 5, 'alice': 0})

    def test_only_admins_see_the_usage_page(self):
        r, _ = self.request('GET', '/auth/stats')
        self.assertEqual((r.status, r.getheader('Location')), (302, '/auth/login?next=%2Fauth%2Fstats'))
        self.assertEqual(self.request('GET', '/auth/stats', headers={'Cookie': self.alice})[0].status, 403)
        self.assertEqual(self.request('GET', '/auth/stats.json')[0].status, 401)
        self.assertEqual(self.summary(self.alice)[0].status, 403)
        r, body = self.request('GET', '/auth/stats', headers={'Cookie': self.boss})
        self.assertEqual(r.status, 200)
        self.assertIn('<h1>Usage</h1>', body)
        csp = r.getheader('Content-Security-Policy')
        self.assertIn("connect-src 'self'", csp)
        self.assertIn("script-src 'sha256-", csp)
        self.assertNotIn('unsafe-inline', csp.split('script-src')[1].split(';')[0])
        self.assertEqual(r.getheader('Cache-Control'), 'no-store, no-transform')

    def test_signing_in_can_lead_to_the_usage_page(self):
        r, _ = self.sign_in('boss', 'the boss password', path='/auth/login?next=%2Fauth%2Fstats')
        self.assertEqual(r.getheader('Location'), '/auth/stats')
        self.assertEqual(server.safe_next('/auth/stats/../logout'), '/')

    def test_time_never_goes_past_the_visit_or_backwards(self):
        t = 1_800_000_000
        h = {}
        self.assertTrue(stats.beat('alice', VISIT, 0, h, 'n', now=t))
        stats.beat('alice', VISIT, 30, h, 'n', now=t + 30)
        stats.beat('alice', VISIT, 99999, h, 'n', now=t + 60)
        stats.beat('alice', VISIT, 5, h, 'n', now=t + 90)
        d = stats.summary('all', now=t + 90)
        self.assertEqual(d['recent'][0]['active'], 70)
        self.assertEqual(d['recent'][0]['last'], t + 90)

    def test_nobody_can_add_to_someone_elses_visit(self):
        t = 1_800_000_000
        stats.beat('alice', VISIT, 0, {}, 'n', now=t)
        self.assertFalse(stats.beat('bob', VISIT, 50, {}, 'n', now=t + 60))
        self.assertEqual(stats.summary('all', now=t + 60)['recent'][0]['active'], 0)

    def test_new_visits_are_limited_for_each_visitor(self):
        t = 1_800_000_000
        made = [stats.beat('demo', f'{i:032x}', 0, {}, 'one', now=t) for i in range(stats.NEW_VISITS_PER_HOUR + 1)]
        self.assertEqual(made.count(True), stats.NEW_VISITS_PER_HOUR)
        self.assertTrue(stats.beat('demo', 'f' * 32, 0, {}, 'another', now=t))
        self.assertTrue(stats.beat('demo', 'e' * 32, 0, {}, 'one', now=t + 3600))
        self.assertTrue(stats.beat('demo', f'{0:032x}', 20, {}, 'one', now=t + 30), 'an existing visit carries on')

    def test_old_visits_are_deleted(self):
        t = 1_800_000_000
        stats.beat('alice', 'a' * 32, 0, {}, 'n', now=t - stats.KEEP_SECONDS - 10)
        stats._pruned = 0
        stats.beat('alice', 'b' * 32, 0, {}, 'n', now=t)
        self.assertEqual([v['started'] for v in stats.summary('all', now=t)['recent']], [t])

    def test_days_are_the_viewers(self):
        t = 1_800_000_000 // 86400 * 86400 + 23 * 3600 + 1800        # 23:30 UTC
        stats.beat('alice', VISIT, 0, {}, 'n', now=t)
        utc = stats.summary('today', 0, now=t)
        self.assertEqual((utc['totals']['visits'], utc['daily'][-1]['visits']), (1, 1))
        bst = stats.summary('today', 60, now=t)                         # 00:30 the next day in London in summer
        self.assertEqual((bst['totals']['visits'], bst['daily'][-1]['visits']), (1, 1))
        self.assertEqual(bst['daily'][-1]['day'], time.strftime('%Y-%m-%d', time.gmtime(t + 3600)))
        later = stats.summary('today', 60, now=t + 3600 * 24)
        self.assertEqual((later['totals']['visits'], later['daily'][-2]['visits']), (0, 1))

    def test_place_and_device(self):
        latin1 = lambda s: s.encode('utf-8').decode('latin-1')      # noqa: E731  (how http.server hands UTF-8 over)
        self.assertEqual(stats.place({'CF-IPCountry': 'ch', 'CF-IPCity': latin1('Zürich')}), ('CH', None, 'Zürich'))
        self.assertEqual(stats.place({'CF-IPCountry': 'XX'}), (None, None, None))
        self.assertEqual(stats.place({'CF-IPCountry': 'T1'})[0], 'T1')
        self.assertEqual(stats.place({'CF-IPCity': 'São%20Paulo'})[2], 'São Paulo')
        self.assertEqual(stats.place({'CF-IPCity': 'x\x00y\n'})[2], 'xy')
        self.assertEqual(stats.device(IPHONE), 'iPhone · Safari')
        self.assertEqual(stats.device('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) '
                                      'Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'), 'Windows · Edge')
        self.assertEqual(stats.device('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) '
                                      'Chrome/131.0.0.0 Mobile Safari/537.36'), 'Android phone · Chrome')
        self.assertEqual(stats.device(None), 'Other')


if __name__ == '__main__':
    unittest.main()
