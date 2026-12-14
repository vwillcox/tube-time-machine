#!/usr/bin/env python3
"""tt-user: add, remove and change logins for the Tube Time Machine demo.

    tt-user add alice                 a login that doesn't end, with a password made for you
    tt-user add bob --days 14         works today and for the next 14 days
    tt-user add carol --until 2026-12-31
    tt-user list
    tt-user reset alice               new password; signs alice out everywhere
    tt-user extend bob --days 7       7 more days (or --until DATE, or --forever)
    tt-user disable alice / enable alice
    tt-user remove alice
    tt-user admin alice               alice may open the usage page, /auth/stats (--off to undo)

Add --password-stdin to `add` or `reset` to choose the password yourself (one line on standard input).

    tt-user add demo --public --password-stdin    a login you publish (e.g. in a README) to keep out only bots:
                                                  any password length; nobody can lock the name for everyone;
                                                  the app clears its saved progress each day at midnight (UK)
Changes take effect at once; nothing needs restarting.
"""
import argparse, datetime, sys

import store


class Problem(Exception):
    pass


def parse_end(args, current=None):
    """The last day the login works, from --days / --until / --forever; `current` is what it is now."""
    if getattr(args, 'forever', False):
        return None
    if args.until:
        try:
            day = datetime.date.fromisoformat(args.until)
        except ValueError:
            raise Problem(f'{args.until!r} is not a date like 2026-12-31')
        if day < store.today():
            raise Problem(f'{args.until} has already gone')
        return day.isoformat()
    if args.days is not None:
        if args.days < 1:
            raise Problem('--days must be 1 or more')
        start = max(store.today(), datetime.date.fromisoformat(current)) if current else store.today()
        return (start + datetime.timedelta(days=args.days)).isoformat()
    return current


def describe_end(expires):
    if not expires:
        return 'no end date'
    day = datetime.date.fromisoformat(expires)
    return f'works until the end of {day.day} {day:%B %Y} (UTC)'


def read_password(args, public=False):
    if not args.password_stdin:
        return store.generate_password(), True
    password = sys.stdin.readline().rstrip('\r\n')
    shortest = 1 if public else store.MIN_PASSWORD     # a published password guards nothing: any length will do
    if not shortest <= len(password) <= store.MAX_PASSWORD:
        raise Problem(f'a password needs {shortest} to {store.MAX_PASSWORD} characters')
    return password, False


def existing(users, name):
    if name not in users:
        raise Problem(f'there is no login called {name}')
    return users[name]


def cmd_add(args):
    name = store.normalise_name(args.name)
    if not store.NAME_RE.fullmatch(name):
        raise Problem('a name can use a-z, 0-9 and . _ - @, up to 64 characters (an email address is fine)')
    password, made = read_password(args, args.public)
    with store.edit_users() as users:
        if name in users:
            raise Problem(f'{name} already exists (use reset or extend)')
        users[name] = {'hash': store.hash_password(password), 'sid': store.new_session_id(),
                       'created': store.today().isoformat(), 'expires': parse_end(args), 'disabled': False}
        if args.public:
            users[name]['public'] = True
        end = users[name]['expires']
    print(f'Added {name}{" (public)" if args.public else ""}: {describe_end(end)}.')
    if made:
        print(f'Password: {password}\n(It is shown only now: only a scrambled copy is kept.)')


def cmd_reset(args):
    name = store.normalise_name(args.name)
    password, made = read_password(args, store.load_users().get(name, {}).get('public', False))
    with store.edit_users() as users:
        account = existing(users, name)
        account['hash'] = store.hash_password(password)
        account['sid'] = store.new_session_id()
    print(f'{name} has a new password and has been signed out everywhere.')
    if made:
        print(f'Password: {password}')


def cmd_extend(args):
    name = store.normalise_name(args.name)
    if not (args.days is not None or args.until or args.forever):
        raise Problem('say how long: --days N, --until YYYY-MM-DD or --forever')
    with store.edit_users() as users:
        account = existing(users, name)
        account['expires'] = parse_end(args, account.get('expires'))
        end = account['expires']
    print(f'{name}: {describe_end(end)}.')


def set_disabled(args, disabled):
    name = store.normalise_name(args.name)
    with store.edit_users() as users:
        account = existing(users, name)
        account['disabled'] = disabled
        if disabled:
            account['sid'] = store.new_session_id()
    print(f'{name} is {"switched off and signed out" if disabled else "switched on"}.')


def cmd_admin(args):
    name = store.normalise_name(args.name)
    with store.edit_users() as users:
        account = existing(users, name)
        if args.off:
            account.pop('admin', None)
        else:
            if account.get('public'):
                raise Problem(f'{name} is a public login: anyone who reads its password could see the usage page')
            account['admin'] = True
    print(f'{name} {"can no longer" if args.off else "can now"} open the usage page (/auth/stats).')


def cmd_remove(args):
    name = store.normalise_name(args.name)
    with store.edit_users() as users:
        existing(users, name)
        del users[name]
    print(f'Removed {name}.')


def cmd_list(args):
    users = store.load_users()
    if not users:
        print('No logins yet. Add one: tt-user add NAME')
        return
    seen = store.last_signins()
    width = max(4, *map(len, users))
    print(f'{"NAME":{width}}  {"STATE":8}  {"LAST DAY":10}  LAST SIGN-IN (UTC)')
    for name in sorted(users):
        a = users[name]
        state = store.account_problem(a) or ('admin' if a.get('admin') else 'public' if a.get('public') else 'active')
        last = seen.get(name, '')[:16].replace('T', ' ') or 'never'
        print(f'{name:{width}}  {state:8}  {a.get("expires") or "-":10}  {last}')


def main(argv=None):
    p = argparse.ArgumentParser(prog='tt-user', description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='command', required=True)

    def command(name, fn, takes_name=True):
        c = sub.add_parser(name)
        c.set_defaults(fn=fn)
        if takes_name:
            c.add_argument('name')
        return c

    def end_options(c, forever=False):
        g = c.add_mutually_exclusive_group()
        g.add_argument('--days', type=int)
        g.add_argument('--until')
        if forever:
            g.add_argument('--forever', action='store_true')

    c = command('add', cmd_add); end_options(c); c.add_argument('--password-stdin', action='store_true')
    c.add_argument('--public', action='store_true')
    c = command('reset', cmd_reset); c.add_argument('--password-stdin', action='store_true')
    end_options(command('extend', cmd_extend), forever=True)
    command('disable', lambda a: set_disabled(a, True))
    command('enable', lambda a: set_disabled(a, False))
    command('remove', cmd_remove)
    command('admin', cmd_admin).add_argument('--off', action='store_true')
    command('list', cmd_list, takes_name=False)
    args = p.parse_args(argv)
    try:
        args.fn(args)
    except Problem as e:
        print(f'tt-user: {e}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
