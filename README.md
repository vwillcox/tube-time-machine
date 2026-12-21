# Tube Time Machine

A non-commercial web app that shows the London Underground growing from 1863 to today, how deep its tunnels run,
and how it has been mapped over the years. Drag the timeline and the network grows and shrinks over a map of
London; switch to 3D and the tunnels sit at their real depths under the streets. It is a static site: plain HTML,
CSS and JavaScript modules, with no build step and no server code. It is an unofficial fan project, not affiliated
with or endorsed by Transport for London (TfL).

## Live demo

**https://underground.talktech.info**

Sign in with the name `demo` and the password `demo`.

This login is public on purpose. It is only there to keep bots and crawlers out, not to keep people out. Because it
is shared, the app clears your saved progress in that browser (passport, postcards, your own line) the first time it
opens after midnight, UK time.

## What it does

- **Map**: a timeline from 1863 to today, with a play button. Every opening and closure is placed by year. Past
  today it runs on to 2050, showing proposed extensions with their sources. Closed lines can show as faint ghosts.
- **3D depth**: the tunnels at their real depths under a 3D block of London, with real ground heights. Orbit, look
  from above or from the side, stretch the depths, see through the ground, show station shafts and cut the ground
  open to see the tunnels side-on against a simplified geology.
- **Cross-sections**: draw a line across London, or pick a ready-made slice, to see how deep the tunnels under it run.
- **Map archive**: 22 out-of-copyright maps from 1867 to 1946. Cross-fade or swipe between them, or let them follow the
  timeline. Thirteen of them can also be laid over the live map, lined up with the streets.
- **Map styles**: light, colour, dark and vintage base maps; fade modern London out; and a slider that morphs real
  geography into a Tube-diagram look.
- **Live trains** (optional): where the trains are right now, estimated from TfL's arrival predictions, in 2D and in
  3D, with a train card and a chase camera that follows a train.
- **Station search**: find a station by its name today or any former name.
- **Explore** (the launcher of extra features):
  - Play: Name the stations, Guess the year, Cab ride (ride any line from the front of the train, in any year:
    through a real world of tunnels, stations, points and open country built as the train goes, past the ghost
    stations and closed branches on the way, or in X-ray to see the tunnels through the ground), Build your own line.
  - Explore: Journey through time, Then & now, Story tours, Station of the day, Departure boards, Records & stats,
    Rolling stock gallery (3D models of the trains), Ghost View (films of disused stations).
  - You: Tube passport (stamps and badges for exploring), Postcard from the past, Make a time-lapse.

## Using it

- Pick a view with the **Map**, **3D depth** and **Map archive** tabs at the top. The panel holds the controls for
  the view you are on. Press **Explore** for the extra features.
- Links remember where you are: `#y=1908` sets the year, and `&m=depth` or `&m=archive` opens that view, for example
  `#y=1908&m=depth`.
- **Old Ordnance Survey maps** (optional): the National Library of Scotland's georeferenced OS maps are served by
  MapTiler and need a key. Get a free non-commercial key at cloud.maptiler.com and paste it into the panel (Old maps,
  More options). The key is kept only in your browser's localStorage and sent only to MapTiler. It is never part of
  this repository or the server.
- **Add your own map**: load a scan or a licensed copy of a map you own. It stays in your browser; drag the four
  corner pins to line it up.
- **Live trains**: switch on "Show live trains" and pick a line. Nothing is asked of TfL until you do. It works
  without a key; if TfL asks the app to slow down, a free TfL app key from api-portal.tfl.gov.uk raises the limit.
  That key is also kept only in your browser and sent only to TfL. Running locally, `#live=sample:northern` replays
  recorded TfL data instead (samples exist for victoria, central, northern, district, elizabeth, mildmay and dlr).
- The app keeps map tiles, fonts and terrain in your browser's cache (a service worker, `sw.js`), so places you have
  visited load faster next time. This only works over HTTPS or on localhost.

## Run it on your own computer

You need Python 3. From the project folder:

```sh
python3 -I tools/serve.py 8765
```

Then open http://127.0.0.1:8765/.

`tools/serve.py` is a small static server that only listens on 127.0.0.1 and sends `Cache-Control: no-cache` with
every file. Plain `python3 -m http.server` sends no caching headers, so browsers guess, and can reuse old cached
JavaScript modules alongside new ones. While files change that breaks the views that load later, such as 3D.

### Tests

- `node tools/test/smoke.mjs` opens every view and Explore feature in headless Chromium, on desktop and phone, and
  reports errors. It needs Node.js, a `chromium` on your PATH, and the server above running.
- `cd deploy/auth && python3 -m unittest test_auth` tests the demo's sign-in service.

## Self-hosting A: any static host

There is nothing to build. Upload these, keeping the folder layout (about 35 MB):

```
index.html  sw.js  ATTRIBUTION.md
css/  js/  data/  img/  models/
maps/*.jpg  maps/overlay/  maps/thumbs/
```

This is the same list that `deploy/web.Dockerfile` and `tools/package_demo.py` use. Add `tools/live/samples/`
(about 14 MB) only if you want the recorded live-train replay.

- Serve `.glb` files as `model/gltf-binary`, `.js` as `text/javascript`, `.webp` as `image/webp` and `.json` as
  `application/json`.
- Use HTTPS. The browser cache (service worker) and some browser features only work on a secure page.
- Visitors' browsers fetch these directly from third parties, who see their address as for any website that uses
  them: base maps from OpenFreeMap, ground heights from AWS Terrain Tiles, fonts from Google Fonts, MapLibre GL JS
  from unpkg and three.js from jsDelivr. Only if the visitor switches them on: live trains from TfL, films from
  YouTube (youtube-nocookie.com) and old OS maps from MapTiler.
- If you host it publicly, keep it free (see Licence below) and ask people with a MapTiler key to restrict its
  allowed origins in the MapTiler dashboard.

## Self-hosting B: the passworded Docker demo

This is how the live demo runs. Full instructions are in [deploy/README.md](deploy/README.md). In short:

- Two containers. **web** is Caddy: it serves the app, gets the HTTPS certificate and asks about every request.
  **auth** is a small sign-in service in standard-library Python (`deploy/auth/`). Only web is reachable from outside.
- Each person gets their own login. Logins are kept in a Docker volume and managed with `tt-user`:

  ```sh
  docker compose exec auth tt-user add alice --days 14    # prints Alice's password, once
  docker compose exec auth tt-user list
  docker compose exec auth tt-user reset alice            # new password, signs her out
  docker compose exec auth tt-user disable alice          # or enable, extend, remove
  ```

- Wrong passwords lock out a name from one address, a whole address, and (after fifty tries from anywhere) a name.
- It needs Docker Engine 25 or newer with Compose. From a clone of this repository:

  ```sh
  cd deploy
  cp .env.example .env
  nano .env                      # your domain, or the settings for running behind your own proxy
  docker compose up -d --build
  ```

  Or run `python3 tools/package_demo.py` to pack just the app and `deploy/` into
  `dist/tube-time-machine-demo.tar.gz`, and copy that to the server.

- **Never put it online over plain HTTP**: passwords would travel unencrypted.

### A published login

To publish a login on purpose, as the live demo does, add it with `--public`:

```sh
echo demo | docker compose exec -T auth tt-user add demo --public --password-stdin
```

A public login may have a short password, and the name-wide lockout does not apply to it, so wrong tries from many
places can't lock it for everyone (each visitor still gets five). Because it is shared, the app clears its saved
progress in each browser the first time it opens after midnight, UK time. Switch it off with
`docker compose exec auth tt-user disable demo`. Other logins need a password of at least 10 characters if you choose
it yourself.

### Behind Cloudflare or your own proxy

Use set-up B in `deploy/.env.example`. [deploy/mac-cloudflare.env](deploy/mac-cloudflare.env) is a worked example:
Cloudflare, then Nginx Proxy Manager on another machine, then the demo.

- `TRUSTED_PROXIES` must list the address your proxy's requests arrive from. If Cloudflare proxies the site, it must
  also list Cloudflare's IP ranges (www.cloudflare.com/ips). Otherwise the lockout sees every visitor as the proxy,
  and one person's wrong guesses can lock everybody out. After a sign-in, `docker compose logs auth` shows the
  address it saw: it should be your own.
- The proxy must pass on the `Host` header and each visitor's address in `X-Forwarded-For`. Caddy and Cloudflare
  Tunnel do this already; nginx needs telling (see deploy/README.md).
- Nothing in front may cache the demo's files: no "cache everything" rules, and "Cache Assets" off in Nginx Proxy
  Manager. A cache would hand the app to people who haven't signed in. The demo sends
  `Cache-Control: private, no-cache, no-transform`.

## Rebuilding the data

You don't need these to run the app; the built files are in `data/` and `models/`.

- `python3 tools/build_network.py` builds `data/network.json` and `data/thames.json` from `tools/raw/` and the
  hand-made history in `tools/history.py`. It also needs TfL's platform-depths file, which isn't in this repository:
  download it from [FOI-0493-2223](https://tfl.gov.uk/corporate/transparency/freedom-of-information/foi-request-detail?referenceId=FOI-0493-2223)
  and save it as `tools/raw/tfl_station_depths_FOI-0493-2223.csv`.
- `python3 -I tools/build_future.py` builds `data/future.json` (proposed extensions).
- `tools/stock/` builds the 3D train models with Blender (`tools/stock/build.py`, then `tools/stock/optimize.py`).
- `tools/georef.py` and `tools/warp_tps.py` line the old maps up with the streets. The original scans they start from
  are not in this repository; the web copies are in `maps/`.
- `tools/perf/` holds browser benchmarks (see `tools/perf/README.md`), and `tools/live/` the scripts that recorded
  the live-train samples.

## Licence and credits

- **The code is MIT-licensed** (see [LICENSE](LICENSE)): the HTML, CSS, JavaScript, Python and the Docker set-up.
- **The data is not, and it is non-commercial only.** The track and station positions come from Oliver O'Brien's
  Tube Creature data, which is licensed CC BY-NC (derived from OpenStreetMap, ODbL). So any copy of the app with
  this data must stay free and non-commercial. The maps, data and other third-party material keep their own
  licences, listed in ATTRIBUTION.md.
- Every data source, licence and link is listed in [ATTRIBUTION.md](ATTRIBUTION.md): OpenStreetMap, OpenFreeMap,
  OS Open Data, AWS Terrain Tiles, TfL Open Data ("Powered by TfL Open Data"), the TfL Freedom of Information release
  of platform depths, the National Library of Scotland, and the public-domain archive maps.
- The archive maps are out of copyright in the UK. Harry Beck's maps are in copyright until the end of 2044, and TfL owns the
  current Tube map design, so neither is included. The network drawn here is original, made from open data, and is
  not a copy of any TfL map.
- The 3D trains are this project's own models, with no logos or lettering.
- Not affiliated with or endorsed by Transport for London.
