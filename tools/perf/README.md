# Performance: 2D map, timeline, UI, live trains, boot

`bench.mjs` measures the app's key interactions in headless Chromium through `tools/cdp.mjs`, on two profiles:

| profile | viewport | GPU | frame cap | CPU |
|---|---|---|---|---|
| desktop | 1440×900 @1x | real GPU (ANGLE/GL) | none (`uncapped`: rAF runs flat out, so frame times are the true cost) | full speed |
| phone | 390×844 @3x, touch, mobile viewport | real GPU | vsync (60 Hz) | ÷4 (`cpuSlowdown: 4`, roughly a mid-range phone) |

```sh
node tools/perf/bench.mjs                                  # every scenario, both profiles, median of 3 runs
node tools/perf/bench.mjs --only play,scrub --profiles desktop --runs 5
node tools/perf/bench.mjs --save NAME                      # tools/perf/results/NAME.json and NAME.md
node tools/perf/bench.mjs --compare baseline               # "before → after" in every cell
node tools/perf/bench.mjs --only play --cpuprofile         # + a .cpuprofile in results/ and the top functions by self time
node tools/perf/bench.mjs --only play --trace              # + a Chrome trace (DevTools > Performance > Load profile)
```

The app must already be served on http://127.0.0.1:8765/ (`tools/serve.py`). Base-map tiles come from the internet, so
boot and fly include network time. Other sessions on this machine also run Chromium: compare medians, not single runs.

## Scenarios

| name | what it does |
|---|---|
| boot | cold first visit in a fresh profile, then a warm second visit: first WebGL draw, app booted (`window.__tt`), map idle; long tasks and TBT up to idle |
| fly | `flyTo` Heathrow, `flyTo` Stratford, a pan, a zoom out and back in (about 10 s) |
| play | 1863 → 2026, a year every 170 ms through the play loop's own `state.year += 1; render()` (without its 1.5 s pauses on milestones) |
| scrub | the year slider dragged fast: an `input` event every 8 ms, 1863 → 2050 → 1863 |
| hover | real mouse moves over about 60 stations in central London at zoom 13.4 (desktop only) |
| live | `#live=sample:victoria`, then `__tt.live.useSamples('northern', {speed: 4})`: 6 s still, then a 2 s pan (never calls TfL) |
| base | Colour, Dark, Vintage, Light base maps, each to idle |
| overlay | four historic overlays in turn, each to idle, then none |
| future | 2026 → 2050 and back to 2030 a year every 170 ms, then "Show proposed extensions" on and off |
| search | types three station names into the search box and presses Enter; each flies there |
| panel | the side panel shut and opened three times |

## Columns

- `fps`, `p50/p95/p99/max`: frame intervals (ms) from a requestAnimationFrame loop while the scenario runs.
  On desktop (no vsync) they are the cost of each frame; on the phone they're multiples of 16.7 ms.
- `over16`: frames over 17.7 ms (16.7 ms plus 1 ms of vsync jitter): dropped frames. `over50`: frames over 50 ms.
- `longTasks`, `tbt`: main-thread tasks over 50 ms (PerformanceObserver), and the sum of their time over 50 ms.
- `scriptMs`: main-thread JavaScript time during the scenario (CDP `Performance.getMetrics`, ScriptDuration delta).
- `heapMB`: JS heap in use at the end.
- boot: `FirstDraw` (first WebGL draw call on the map), `AppReady` (boot finished), `Idle` (map idle after that),
  all in ms since navigation start; `KB` is what the page itself transferred (tiles load in workers and aren't counted).

Other files here: `inclusive.mjs` (total time per function in a .cpuprofile) and `children.mjs` (where one function's
time goes), e.g. `node tools/perf/children.mjs results/desktop-scrub.cpuprofile "update  map2d.js"`; `follow.mjs`
(the first follow of a live sample train in 3D, fresh page each time, `--ab DIR` as here; see 8).

`--ab DIR` measures before and after under the same machine load: every run measures twice, in alternating order,
once with the files as they are and once with any file under DIR (e.g. `DIR/js/map2d.js`) served in place of the
project's (CDP request interception). Use it: with several Chromiums running on this machine, absolute numbers
drift by 2× within minutes. `--no-follow` switches off "Match the timeline year" (historic overlays following the
year), which the new panel turned on by default after the baseline was taken.

## Changelog

Baseline (`results/baseline.md`, before any change) was taken at 09:03-09:21 on 2026-11-18, under load 5-7.

### 1. The year change does only what the year changed (2026-11-18)

Profile of a year step (desktop, scrub): `render()` 1.66 s of 8.4 s, of which `map2d.update` 1.0 s, mostly
`setData` (a 377 KB `JSON.stringify` of the lines on the main thread, then a worker re-index and a reload of every
tile on screen), for every year, though the lines only change in 89 of the 188 years and the stations in 110.
Then `buildLegend` 0.2 s (a `flatMap` over all 539 features per line, per frame), `writeHash` 0.14 s,
`countStations`/`lengthKm` 0.15 s.

- `js/network.js`: change years ("epochs") worked out once; `linesGeoJSON`/`stationsGeoJSON` hand back the same
  object while nothing changes; `countStations`, `lengthKm`, `activeLineIds` cached per epoch and groups;
  `firstYear(id)` cached. Checked identical to a fresh computation for every year 1855-2055, 4 group sets, 2 morphs,
  ghosts on/off (9,648 cases).
- `js/map2d.js` `update()`: `setData` only for a new object; ghost junctions only when their content differs.
  The base-style switch records what the new sources were given.
- `js/main.js` `render()`/`buildLegend()`: text and HTML written only when changed; `stopPlay()` leaves the
  button alone if it already says Play (the slider calls it on every move); `writeHash()` at most every 200 ms,
  trailing (Chrome throttles a page that rewrites its URL over 200 times in 10 s, which a long scrub did);
  `startPlay()` works out next year's ghosts in idle time.

A/B, desktop, overlays not following, median of 4 pairs (load ~20):

| | frames >16.7 ms | >50 ms | long tasks | max ms | script ms | fps |
|---|---:|---:|---:|---:|---:|---:|
| play 1863→2026 | 255 → 31 | 16 → 0.5 | 6 → 0.5 | 122 → 48 | 3942 → 1638 | 343 → 911 |
| scrub | 196 → 65 | 26 → 2 | 7.5 → 0.5 | 89 → 60 | 4351 → 1992 | 61 → 117 |

### 2. Boot: everything fetched side by side (index.html head)

Modules were discovered one level at a time (main.js, then its imports, then theirs) and the data files only once
every module had run, one after another (network.json, then maps.json, then future.json). `modulepreload` for the
module graph and `preload as=fetch` for the four data files start all of it at ~30 ms; `preconnect` to
tiles.openfreemap.org. (They sit after the import map, which must come before any module load.)

### Final A/B (all of 1-4, overlays following as by default; `results/final-ab.md`, median of 2 pairs, load 7-10)

| | desktop before → after | phone before → after |
|---|---|---|
| boot to idle, cold / warm (ms) | 2111 → 1750 / 2593 → 1621 | 2297 → 2488 / 2286 → 2528 (noise: TBT and script unchanged) |
| play: frames > 16.7 ms, > 50 ms | 66 → 14, 2 → 0 | 84 → 88, 7.5 → 17 (see note) |
| play: script ms, long tasks | 2553 → 1494, 3 → 0 | 4681 → 3273, 5 → 8.5 |
| scrub: fps, frames > 50 ms | 69 → 114, 2.5 → 4.5 | 24 → 47, 103 → 4.5 |
| scrub: script ms, TBT | 3640 → 2166, 28 → 2 | 9180 → 4300, 357 → 7.5 |
| future 2026-2050: frames > 16.7 ms, script ms | 70 → 12, 1391 → 182 | 61.5 → 0, 2152 → 385 |
| live: frames > 16.7 ms | 9 → 1 | 10 → 18 |

Note on phone play: over 4 pairs (with `results/play-follow-ab.md`), dropped frames went 52-88 → 27-41 in 3 of 4
pairs and main-thread script fell by a third, but frames over 50 ms rose (4-9 → 9-25) while long tasks didn't, so
they aren't main-thread JavaScript. Not resolved: next step is a `--trace` of phone play to see whether they are GPU
uploads (the overlay copies) or raster.

### 4. Historic overlays following the years: small copies while moving (js/main.js `followOverlay`, js/map2d.js `setOverlay`)

With "Match the timeline year" on (the new default), playing 1863 → 2026 switches overlay 13 times, and each full
map (up to 3662×2866 px, ~40 MB as a texture) was uploaded in one frame: desktop play max 209 ms, ~10 frames > 50 ms.
Now, while playing or while the year changes quickly (< 400 ms apart), the follow overlay uses the 1024 px copy in
`maps/overlay/sm/` (same shape, same corners). 400 ms after the year comes to rest, or play stops, it is replaced
by the full map in place (`ImageSource.updateImage`, after decoding it in the background, so the old picture stays
up until then and the map never blanks). A map picked by hand is always full size. If a small copy fails to load, the
full one is used.

### 3. Live trains: no push without a visible change (js/live.js `_draw`)

The trains went to the map 20 times a second (30 following) whether or not anything moved. A push is now skipped
when no train has moved a third of a pixel and no heading, fade, selection or label has changed (the hover tip is
still refreshed). With 80 Northern line trains at 4× it saves little (one moving train is enough to push); it saves
most at real speed, zoomed out, or on quiet lines.

### 5. Search pulse: no map repaints (js/map2d.js `_pulseAt`, css/app.css `.search-pulse`)

The ring that pulses round a found station was a circle layer whose radius and opacity were set from a
requestAnimationFrame loop about 30 times a second, so the map repainted at 30 Hz for as long as a station was shown
(about 18% of the main thread on the phone profile) and was never idle. It is now an HTML marker: two rings that grow
(scale 1 → 2.3, ease-out) and fade over 1.8 s, half a beat apart, in CSS keyframes on transform and opacity only, so
the compositor runs them. The marker moves with the station (years, diagram morph), takes the ring's size from the
same zoom stops as the layers (`HL_STOPS`), hides whenever the ring layer is hidden (the name game, the 3D capture),
and is not shown with prefers-reduced-motion (the old pulse was transparent then too).
Measured with Oxford Circus found and nothing moving: 0 map `render` events in 2 s, down from about 60.

### 6. Phone play: the frames over 50 ms (traced; GPU-side changes kept, main thread is the limit)

`--trace` of phone play: the GPU process's main thread is busy 26% of the time and never runs a task over 30 ms, so
the frames over 50 ms aren't GPU uploads or raster. They are main-thread animation frames of 34-50 ms (under the 50 ms
long-task line, so not counted as long tasks, yet three vsyncs long): MapLibre `_render` runs every frame during play
(11.1 s of 30 s at 4× slowdown, about 8 ms a frame: `renderLayer`/`draw` 5.3 s, `coveringTiles` 0.9 s, placement
1.2 s), and in a year-step frame the app's `render()` (2.5 s in all: `map2d.update` 1.7 s with `setData` 0.7 s and
`ghosts.junctionsGeoJSON` 0.6 s; `writeHash` 0.5 s) lands on top of it.

Kept, because they are safe and cut GPU fill and bandwidth on a real phone, though they are neutral in headless
(A/B, 5 pairs, load 17-20: script 3971 → 3977 ms, frames > 16.7 ms 212 → 197, > 50 ms 18 → 22, all within noise):
- `preserveDrawingBuffer` off on the main map. Its only reader, `_capture()` (the 3D ground), draws the canvas in
  the same task as `m.redraw()`, before the buffer is presented; checked non-blank at 2560 px.
- The map's `pixelRatio` capped at 2 when `devicePixelRatio` is above 2 (2.25× fewer pixels on a 3× phone).
  `_capture()` now sizes itself from `m.getPixelRatio()`.
- No `backdrop-filter` on the floating panels on phones (`max-width: 760px` or `pointer: coarse`): the panels are
  94% opaque, so the blur showed on 6% of their pixels, yet each was re-blurred every frame the map moved.

Tried and dropped: `fadeDuration: 0` (no symbol fade, so the map stops repainting after each `setData`): worse
(A/B, 4 pairs: frames > 50 ms 17 → 34.5, p99 58 → 142 ms), as every label is placed in a single frame.
Next: the year-step frame itself. Two things would help: running the year step outside the animation frame, and
sending all the line data once, with each feature's from/to years, so that a year change is a filter or a feature
state rather than a `setData`.

### 7. Phone play: a year step sends only what changed (js/map2d.js `_send`, js/ghosts.js `junctionsGeoJSON`, js/main.js `render`/`writeHash`)

The year-step frame (6) was `map2d.update` (`setData`: `JSON.stringify` of the 377 KB lines and 76 KB stations, then
a worker re-parse, at every change of line or station "epoch"), `ghosts.junctionsGeoJSON` (a year's ghosts, `_build`,
worked out in the frame for every new year), and `writeHash` (`history.replaceState` for nearly every year).

- **Slots** (`Map2D._send`). The lines and stations sources hold a fixed list of features: for each piece of track, as
  many as it ever carries at once (`_layLines`, 667 in all), and one per station. A year's collection from the
  network fills them in order (`_fillLines` knows each feature's piece by its coordinate array, `_fillStations` by
  id), and a year step sends only the properties that changed, with `updateData` (MapLibre keeps them in place, in
  order). An empty slot keeps its shape and gets `hide: 1`, which every layer on the two sources filters out
  (`SHOWN`, also in `_theme` and `setHighlight`), so the map gets exactly the year's features, properties and order,
  as before. Shapes are never sent in a year step (MapLibre's worker-message `serialize` walks every coordinate: a
  first version that emptied the coordinates of unused slots spent ~240 ms of a phone play there). A new morph, or a
  collection laid out some other way, sends everything again with `setData`. The base-style switch hands the new
  sources the slots as they are. Checked against the year's own collection (properties compared without key order,
  which MapLibre ignores) through 1,500 random steps, jumps, railway sets, ghosts and morphs: 3,000 checks, 0 differences.
- **Ghost junctions** (`Ghosts.junctionsGeoJSON`): one object per line epoch, station epoch, railways and morph (the
  same as the per-year result for every year 1850-2060, 5 railway sets, 2 morphs: 2,110 checks), so `_build` runs only
  when something changes, and `render()` works out next year's in idle time whenever the year moves on by one
  (play, and the bench, which doesn't go through `startPlay`; that one's idle call went).
- **`writeHash`**: while renders come less than 400 ms apart it waits until they've rested 400 ms (a milestone's
  1.5 s pause, the end of play or of a drag); otherwise as before (at most every 200 ms; a quiz still writes nothing).

CPU profile, phone play (2 pairs, load 1-4): `map2d.update` 1011-1071 → 432-449 ms (`setData` 462-493 → 3 ms,
`updateData` +125 ms); `junctionsGeoJSON` inside the frame 345 → 10 ms (the rest runs in idle callbacks);
`writeHash` 175-183 → 7-10 ms.

A/B (`results/stutter-phone-ab.md`, `results/stutter-desktop-ab.md`; load 4-5), each pair before → after:

| | pairs | frames > 16.7 ms | > 50 ms | p99 ms | script ms |
|---|---:|---|---|---|---|
| phone play | 4 | 17, 23, 70, 86 → 6, 6, 12, 15 | 8, 13, 12, 14 → 5, 4, 6, 6 | 33-50 → 16.8 | 2369-3077 → 2025-2057 |
| desktop play | 3 | 2, 2, 4 → 2, 1, 1 | 0 → 0 | 3.8-4.2 → 4.0-4.2 | 1270-1284 → 1172-1184 |
| desktop scrub | 3 | 1, 1, 3 → 1, 0, 0 | 0 → 0 | 12.8-14.7 → 12.8-14.8 | 1309-1392 → 932-948 |

Phone `max` went 200 → 300 ms (median). A trace shows these few long frames (250-430 ms, about four per play, in
both versions, at the same years with or without the old maps following) are gaps in which every thread is idle:
no task, no GPU work, just no frame. Probably headless frame scheduling, not the page; still to explain.

### 8. 3D: following a train never stalls; 2D: a year step rebuilds only the stations that changed (2026-11-18)

**The chase-camera stall.** Measured (GL calls timed, CPU profile) on the first follow of a model, fresh page: the click
built three new shader programs (the LOD1 material, which nothing had drawn while every train was a far-off box car,
and LOD0's two: paint/metal/glass share one, glow), each linked synchronously (`getProgramInfoLog` waiting: ~48 ms
desktop); the full-detail model's parse and conversion ran in the same task (`carGeometry` ~44 ms on the phone
profile, `toFloat` calling `getComponent` per component); and the warm-up render drew the whole scene twice.
Buffer uploads were negligible (`bufferData` 0.2-0.4 ms in all); there are no textures. Phone: one 90-150 ms task.

- `js/trains3d.js`: as soon as trains of a model turn up, idle steps (`_soon`: one an idle period, only while the 3D
  view is on screen, nothing once done) compile the three programs with `renderer.compile()` (one material a step),
  let KHR_parallel_shader_compile link them in the GPU process, check `isReady()` in later steps and then look up their
  uniforms; then fetch the model's full-detail version and put its geometry on the GPU (a render into a 1×1 target of
  meshes with an invisible material: buffers uploaded, nothing drawn); LOD1 geometry too. `compile()` uses the
  clipping state the last draw left (the halo's: none), which is why `compileAsync` built the wrong programs: each step
  first "draws" an empty mesh with our clipping plane into the 1×1 target, so the programs are the very ones drawn
  later (checked: no `linkProgram` from the click to 4 s after). A full-detail pool is drawn only once all that is
  done; until then the close-up is LOD1, so a click before the warm-up ends costs nothing either. Pool geometries get
  the model's bounding sphere (not worked out again on the first draw). The old synchronous `_warm` is gone;
  `tt-lod0-nowarm` still switches all of this off.
- `js/stock3d.js`: `toFloat` reads the (interleaved, quantized) arrays directly with three's own denormalize
  arithmetic; the index goes to `mergeGeometries` as it is (no `Array.from`); each car is converted in an idle period
  of its own. Every attribute, index, group and bound checked identical to the old code for all 15 models × 2 LODs
  (2.3 M values).
- `js/depth3d.js` `_glassMat`: `needsUpdate` only when `transparent` changes (opacity and depthWrite are set per draw);
  every line material was marked changed on each follow, so all their programs were looked up again in that frame.

`follow.mjs --ab` (results/follow-first-follow-ab.json; fresh page per run, the click is `live.follow`, as the card's
Follow button). Frames over 17.7 / 34 / 50 ms, max, long tasks, click → 2 s:

| | victoria (2009) | central (1992) | district (S7) |
|---|---|---|---|
| phone before | 2 / 1 / 1, max 350, 1 long task | 2 / 1 / 1, max 1083, 1 | 2 / 1 / 1, max 350, 1 |
| phone after | **0 / 0 / 0, max 16.8, 0** | **0 / 0 / 0, max 16.8, 0** | **0 / 0 / 0, max 16.8, 0** |
| desktop before (uncapped) | 4 / 3 / 1, max 52.8, 1 | 7 / 2 / 1, max 69.7, 1 | 5 / 5 / 0, max 43.1, 0 |
| desktop after (uncapped) | 5 / 4 / 0, max 48.8, 0 | 6 / 3 / 0, max 41.5, 0 | 3 / 2 / 0, max 40.8, 0 |

The warm-up phase itself (5 s from the first trains) has no frame over 17.7 ms on the phone and no long task. The
desktop frames over 34 ms that are left come every ~250 ms of the swoop, before and after alike: a trace shows the
main thread waiting for the commit while a raster worker's DOM raster (the chase caption) waits on a GPU process
flooded by the uncapped WebGL frames; no script. At 60 Hz (`--capped`, results/follow-first-follow-capped.json) every
before run has a 50 ms frame ~65 ms after the click; after, the click → 2 s maximum is 33.4 ms in 4 of 6 runs, and
a frame of 50-67 ms in 2 of the 4 central runs (~100-130 ms after the click, no long task: the same commit and raster waits).
Pictures (SwiftShader, sample trains frozen): the whole area differs from before only in passport's random card;
closer in and in the chase view, after differs from before less than two runs of the old code differ from each other
(0.5-0.7% of pixels against 2.1-2.8%: where trains settle); the full-detail close-up shows the same model and tunnel.

**Year step, 2D.** `Network.stationsGeoJSON` built all 484 stations' features again in each of the 110 station
epochs of a play. `js/network.js`: each station's own change years are known (`_stOwn`); its feature is kept with
the span of years it holds for and only worked out again once the year leaves it (all of them again for other
railways, morph or ghosts), so an epoch step rebuilds a handful. A kept feature is the same object, and
`js/map2d.js` `_send` now skips a slot whose properties and geometry are the very objects it sent (nothing to
compare). Checked: 11,460 collections (plays both ways, 3,000 random jumps, 5 railway sets, 3 morphs, ghosts on and
off) the same JSON as the old algorithm; the map canvas pixel-identical (AE 0) at 1863, 1900, 1950, 2026, after
plays to 1950, 2026 and 1935, a jump back, and with the Overground off (the page differs only in passport's random
"Next stop?" card). Per play 1863 → 2026 (phone profile, 3 A/B pairs; desktop 1 pair):

| ms per play | phone before → after | desktop before → after |
|---|---|---|
| `stationsGeoJSON` | 126-134 → 20-23 | 32 → 6 |
| `_send('stations')` (of which MapLibre `updateData` ~46) | 82-85 → 58-64 | 22 → 13 |
| `map2d.update` in all | 403-410 → 270-286 | 105 → 69 |

### 9. 3D trains: x-ray ghosts in the train's own shape, every stock at its real size (js/trains3d.js, 2026-11-18)

See README-3d.md (Trains: Real sizes, In the tunnel, The x-ray pass). The ghost of a model train is its LOD1 cars again
(`ghostMaterial()`, one more draw per model part, sharing geometry and instance matrices), so the box ghost's matrix
upload for every car is gone (box cars' ghosts share the box cars' matrices). Its program is compiled in the idle
warm-up with the others (checked, Victoria and District samples: 21 programs before the click, the same 21 for 5 s
after; the ghost's `isReady()` before the click).

A/B (files of the old trains3d.js served in place, alternating; load 3-20). `follow.mjs --ab`, 2 pairs, victoria
(2009) and district (S7); frames over 34 / 50 ms, click → 2 s:

| | desktop before | desktop after | phone before | phone after |
|---|---|---|---|---|
| victoria | 2 / 0, 2 / 0 (max 47.9, 41.2) | 2 / 0, 0 / 0 (max 39.5, 31.5) | 0 / 0, 0 / 0 (max 16.8) | 0 / 0, 0 / 0 (max 16.8, 33.3) |
| district | 0 / 0, 2 / 0 (max 24.6, 48.5) | 2 / 0, 0 / 0 (max 44.3, 23.8) | 0 / 0, 0 / 0 (max 16.8) | 0 / 0, 0 / 0 (max 16.8) |

The x-ray view (scratch script: Northern samples, the camera 20 radii beside and 10 above the train nearest the middle,
so the trains near it are model cars seen through the ground; GPU timer query, 4 s, 2 pairs): desktop GPU 0.30 ms a
render before, 0.29-0.32 after; phone 1.37-1.43 before, 1.35-1.40 after, every frame 16.7 ms both. More triangles
(desktop 281 k → 416 k, phone 247 k → 398 k), as many draws (31-35). `bench3d.mjs --only live,chase`: live the same
(desktop 0.38-0.41 ms GPU; phone 2.2-2.3), chase desktop 0.52 → 0.36 ms GPU, phone 5.2 → 5.0, no frame over 34 ms
on the phone either way.

### 10. 3D: shared track is one tunnel; station interiors (js/depth3d.js, js/stations3d.js, 2026-11-18)

See README-3d.md (Shared track: one tunnel; Station interiors). Lines sharing a feature were side-by-side tubes,
one per line, offset by 2.3 radii (a mesh per line); now each feature is one tunnel on its centre line, banded in its
lines' colours, and all shared track in the area is **one mesh** (plus a glass twin that draws an empty range unless
a train on it is followed). Fewer vertices and triangles (Central London 160 k → 141 k triangles), about as many
draws (a line whose track is all shared has no mesh of its own now; the shared mesh and its twin are two).

All A/B: the old depth3d.js, trains3d.js and main.js served in place (CDP interception), alternating, same machine
load. Build and year step (scratch `measure.mjs`: median of 3 full tunnel rebuilds, of 9 year changes in 3D with
`update`; draws and triangles from the oblique preset):

| | desktop before → after | phone before → after |
|---|---|---|
| Central London: rebuild (ms) | 24.7 → 20.1 | 97 → 81 |
| Central London: year step (ms) | 5.1 → 5.0 | 19.2 → 17.9 |
| Central London: draws | 30 → 32 | 24 → 24 |
| King's Cross: rebuild / year / draws | 4.7 / 1.3 / 22 → 4.2 / 1.1 / 21 | 19.2 / 5.0 / 16 → 15.3 / 3.9 / 15 |
| Whole network: rebuild / year / draws | 83.8 / 11.5 / 29 → 71.3 / 11.2 / 31 | 331 / 48.6 / 28 → 294 / 47.9 / 30 |

A first version gave each set of lines its own mesh and material: 39 draws in Central London, 46 for the whole
network. One mesh with a per-vertex `lid` (its lines) and a `glassLine` uniform brought that back to 32 and 31; the
shared mesh is kept as it is across year steps that don't change it (`_sharedSig`).

`bench3d.mjs` (scratch copy with the same interception; `--only orbit,year,live,chase`, 1 run each): desktop the same
within noise (orbit GPU 0.59 → 0.60 ms, 35 → 37 draws; live 0.39 → 0.43; chase 0.37 → 0.37); phone orbit GPU
6.82 → 6.67 ms, year p95 33.3 → 16.8 ms, chase GPU 5.41 → 4.92 ms, live 2.97 → 2.90; every phone frame p99 16.8 ms in
orbit, live and chase. `follow.mjs --ab` (district, victoria): phone 0 / 0 / 0 frames over 17.7 / 34 / 50 ms before
and after, max 16.8 ms; desktop district max 109.6 ms and 2 long tasks before, 40.9 ms and none after; victoria 37 →
45 ms max, no long task either way. Sample District trains followed on shared track: 22 → 22 programs (23 → 23 with
the final code) from before the click to 4 s after, every material carrying the District (shared mesh included) glass.

**Station interiors** (switch on; off costs nothing: the module isn't loaded and nothing is built). Switching on
(first time: loading js/stations3d.js too) Central London 45 ms desktop, 134 ms phone; King's Cross 3 / 12 ms; whole
network 40 / 175 ms. With them on, a full rebuild of Central London 35.5 / 150 ms, a year step 6.0 / 26.6 ms (max 14.9
/ 68 ms: a year that opens or closes many stations' platforms), whole network year 17.3 / 72.5 ms. Each station's
boxes are kept for its set of open platforms (before that cache, a Central London year step with them on was 16 ms
desktop, 63 ms phone). The interiors of the areas pictured are 3,000 (Hampstead) to 18,800 (Baker Street) vertices;
Central London's add 24 k triangles; one draw.
`bench3d` with them on: desktop orbit 0.60 ms GPU, 37 draws; phone orbit GPU 6.71 ms, every frame 16.7 ms (p99 16.8);
phone year scrub p95 33.4, p99 50 ms (off: 16.8 / 33.4); live unchanged.

### 11. 2D: lines side by side keep their sides through junctions (js/network.js, 2026-11-18)

Each line's `off` used to be its place in LINE_ORDER, centred on the piece of track, so it jumped wherever the
number of lines changed, and the bundle came out mirrored on pieces drawn the other way round (a crossing).
Now `bundleTopology` (once) joins piece ends within 12 m, finds the through pairs at each joint and gives every
piece a flip so "right" is the same side on both sides of a joint; `bundleOffsets` (once per line epoch and set of
railways) settles each pair of lines' side per shared run from where they part, then relaxes the offsets towards
the same line's offset on the next pieces, at least 1 apart. Crossings of lines that run together (check script,
1880/1900/1950/1980/2026): 1-6 a year → 0; mean step at a joint 0.073 → 0.043 line widths (2026).
Cost: first call (joints + flips) 15 ms desktop, 22-25 ms phone, at boot. In the page, `linesGeoJSON` over every
year 1863-2026 (89 epochs): phone 31 → 97 ms in all (max 2.4 ms a year), desktop about 0.15 → 0.6 ms an epoch.
`bench --ab` at load 2 (an earlier, 2× slower version of the offsets): frame times unchanged on both profiles
(phone play p95/p99 16.8/16.8 both; scrub p95 33.3 both); phone play scriptMs 1976 → 2196, scrub 3011 → 3390.
A second run with the final code was at load 27 and is noise. Not done: tapering the remaining steps (0.3-0.7 line
widths where a long single-line piece meets a bundle, e.g. the Met at Baker Street), which needs short end pieces
and changes to map2d's slots.
