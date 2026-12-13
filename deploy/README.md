# The passworded demo

Tube Time Machine behind a sign-in page, on your own server, with Docker. Each person gets their own login, which
you can end on a date, switch off or remove.

Two containers: **web** (Caddy: serves the app, handles HTTPS, and asks about every request) and **auth** (the
sign-in service in `auth/`, standard-library Python). Only web is reachable from outside. The logins are kept in a
Docker volume.

## Set it up

On this machine, in the project folder:

```sh
python3 tools/package_demo.py        # makes dist/tube-time-machine-demo.tar.gz
scp dist/tube-time-machine-demo.tar.gz you@your-server:
```

On the server (it needs Docker Engine 25 or newer with Compose):

```sh
tar xzf tube-time-machine-demo.tar.gz
cd tube-demo/deploy
cp .env.example .env
nano .env                            # your domain, or the settings for running behind your own proxy
docker compose up -d --build
docker compose exec auth tt-user add alice --days 14
```

The last line prints Alice's password. Send it with the address. It is shown only once.

`.env.example` describes three set-ups: Caddy getting the certificate itself, sitting behind a reverse proxy or
tunnel you already run, and a try-out on one machine. **Never put it online over plain HTTP:** passwords would
travel unencrypted. Behind your own proxy or CDN, don't let it cache the demo's files: it would serve them to
people who haven't signed in.

### Behind your own proxy

Use set-up B in `.env.example`. Your proxy must pass each visitor's address on in `X-Forwarded-For`, or the lockout
counts everyone as one visitor and one person's wrong guesses can lock everybody out. Caddy and Cloudflare Tunnel do
this already. nginx needs telling:

```nginx
location / {
    proxy_pass http://127.0.0.1:8780;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

Then sign in once, run `docker compose logs auth`, put the address it shows in `TRUSTED_PROXIES` and run
`docker compose up -d`. Sign in again: the log should now show your own address. Check it again after
`docker compose down`, which can give the network a new address.

### Behind Cloudflare

If Cloudflare proxies the site (the orange cloud) in front of your own proxy, `TRUSTED_PROXIES` must also list
Cloudflare's address ranges, or every visitor arriving through one Cloudflare server counts as one for the lockout.
`mac-cloudflare.env` is a worked example (Cloudflare → Nginx Proxy Manager on another machine → Docker Desktop on
a Mac); the ranges are at <https://www.cloudflare.com/ips/>.

- The demo marks everything `no-transform` and `private`, so Cloudflare neither rewrites nor caches it. Don't add a
  "Cache Everything" rule for it.
- To stop bots before they reach the sign-in page, add a WAF custom rule: hostname equals your demo's name and
  URI path equals `/auth/login`, action **Managed Challenge**. People see a brief check at most; scripts don't get
  through. Bot Fight Mode and "Block AI bots" also help, but they apply to the whole zone.

## Logins

Run these in `tube-demo/deploy`. Changes take effect at once, including on people already signed in.

| To do this | Run |
| --- | --- |
| Add someone (no end date) | `docker compose exec auth tt-user add alice` |
| Add someone for 14 days | `docker compose exec auth tt-user add alice --days 14` |
| Add someone until a date | `docker compose exec auth tt-user add alice --until 2026-12-31` |
| See everyone, and when they last signed in | `docker compose exec auth tt-user list` |
| New password (signs them out) | `docker compose exec auth tt-user reset alice` |
| More time | `docker compose exec auth tt-user extend alice --days 7` |
| Switch off / back on | `docker compose exec auth tt-user disable alice` / `enable alice` |
| Remove | `docker compose exec auth tt-user remove alice` |

To choose a password yourself (at least 10 characters), add `-T` after `exec` and `--password-stdin`:

```sh
read -rs PW && echo "$PW" | docker compose exec -T auth tt-user add alice --password-stdin
```

A name can be an email address. A login with an end date works until the end of that day, UTC.

### A public login

To keep out only bots, publish one login (in a README, on a poster) and mark it public:

```sh
echo demo | docker compose exec -T auth tt-user add demo --public --password-stdin
```

A public login can have a short password, and wrong tries from many places can't lock it for everyone (each
visitor still gets five). Everyone who uses it keeps their own progress in their own browser, and the app clears
it the first time it opens after midnight, UK time. Named logins keep theirs. Switch it off with
`tt-user disable demo`.

Bots that fill in every field of a form are refused by a hidden field on the sign-in page (logged as
`bot refused`). For more, see "Behind Cloudflare" below.

## What visitors get

- A sign-in page; they stay signed in for 7 days (`SESSION_DAYS` in `.env`).
- An account button in the app: who they are, when their access ends, and **Sign out**.
- Five wrong passwords lock that name, from that address, for 15 minutes. Twenty from one address lock the address.
  Fifty for one name, from anywhere, lock that name. (An IPv6 "address" here means its /64 network.)

Signing out clears the cookie in that browser. If a device is lost, or you think someone has copied a login,
use `tt-user reset` or `disable`: either ends every session for that name at once.

## Updating

Package and copy as above, then on the server, from the folder that holds `tube-demo`:

```sh
rm -rf tube-demo/js tube-demo/css tube-demo/data tube-demo/models tube-demo/maps    # so removed files go
tar xzf tube-time-machine-demo.tar.gz
cd tube-demo/deploy && docker compose up -d --build
```

Your `.env` and the logins are left as they are.

## Looking after it

- **Logs:** `docker compose logs auth` shows sign-ins, wrong tries and lockouts, with visitors' addresses.
  `docker compose logs web` is the access log. Both are capped in size. Addresses are personal data: don't keep or
  share the logs longer than you need.
- **Someone is locked out:** wait 15 minutes, or `docker compose restart auth` (clears all lockouts).
- **Everyone shows the same 172.x address in the logs:** the lockout then counts them as one visitor. Behind your own
  proxy, set `TRUSTED_PROXIES` in `.env`. (Docker can also do this to IPv6 visitors if its network has no IPv6.)
- **Backup:** `docker compose cp auth:/data ./logins-$(date +%F-%H%M)` copies the accounts (password hashes, not
  passwords) and the key that signs sessions. Keep it private.
- **Restore** (on a new server, set the demo up first). Put your backup folder's name in place of `logins-…`:

  ```sh
  docker compose down
  docker run --rm -v tube-demo_users:/data -v "$PWD/logins-…:/backup:ro" python:3.13-alpine \
    sh -c 'cp /backup/* /data/ && chown 10001:10001 /data/*'
  docker compose up -d
  ```

  Don't copy the files back with `docker compose cp`: they would belong to the wrong user and the sign-in service
  would not start.
- **Sign everyone out:** `docker compose exec auth rm /data/secret.key && docker compose restart auth`
- **Check the sign-in service** on this machine before packaging: `cd deploy/auth && python3 -m unittest test_auth`
- **Check the whole demo** in a headless browser, from the project folder:
  `node tools/test/smoke.mjs --url https://your.address/ --login name:password`

## Before you invite people

- **Keep it free.** The track and station data is CC BY-NC, so the demo must stay non-commercial.
- **It is not TfL's.** The sign-in page and the app say so; keep it that way.
- Visitors' browsers fetch base maps, terrain, fonts, libraries and (only if they switch them on) live trains and
  films directly from OpenFreeMap, AWS, Google Fonts, unpkg, jsDelivr, TfL and YouTube. Those services see their
  address, as for any website that uses them.
- Old Ordnance Survey maps need a MapTiler key that each person types in themselves; it stays in their browser.
