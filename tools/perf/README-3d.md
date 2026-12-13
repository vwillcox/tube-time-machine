# 3D depth view: performance notes and changelog

The 3D view is `js/depth3d.js` (ground, block, tunnels, stations, labels, cut), `js/trains3d.js` (live trains and the
chase camera), `js/terrain.js` (terrain heights, tile stitching) and the 3D parts of `js/slice.js` (geology bands,
the Thames test, re-levelled deep track).

## How to measure

```sh
node tools/perf/bench3d.mjs --runs 3 --save NAME              # desktop + phone-like, medians of 3 runs
node tools/perf/bench3d.mjs --runs 3 --compare baseline       # before → after table
node tools/perf/bench3d.mjs --only orbit --profiles desktop --runs 1 --cpuprofile DIR
node tools/perf/bench3d.mjs --shots DIR                       # PNG screenshots of fixed areas × camera presets
node tools/perf/bench3d.mjs --diff DIR_BEFORE DIR_AFTER       # pixel diff of the WebGL image, and of the labels
```

- **desktop**: 1440×900, real GPU (RTX 5060 Ti through ANGLE/OpenGL), vsync and frame cap off, so a frame interval is
  the true cost of a frame and `renders/s` is throughput.
- **phone**: 390×844 at 3× (pixel ratio capped at 2 by the app), touch input, CPU throttled 4×, vsync on (60 Hz).
- Frame intervals come from a requestAnimationFrame tick; `js` is the time spent in rAF callbacks in that frame;
  `gpu` is EXT_disjoint_timer_query_webgl2 time per `renderer.render`; `calls`/`tris` are `renderer.info.render`;
  `busy` is main-thread task time per second of wall time (CDP Performance.getMetrics); `alloc` is the sum of JS heap
  growth between 50 ms samples (a lower bound on allocation rate).
- Map tiles and terrain come from the internet, and other helpers run headless Chromium at the same time, so open and
  area times are noisy: compare medians of 3 runs.
- Screenshots: `-gl.png` is read straight from the WebGL drawing buffer (premultiplied, over black), so it compares
  the 3D image alone; `-labels.json` lists the labels shown and where; the plain `.png` is the whole page.

Results are in `tools/perf/results/3d-*.json` (all runs and medians) and `3d-*.md` (tables).
The baseline (`3d-baseline.*`) is 3 desktop runs and 1 phone run of the code before these changes (a 2026-11-18
budget cut stopped it early); `3d-baseline.json` was rebuilt from its log.

## Changelog

Desktop = 1440×900 uncapped; phone = 390×844, mobile, CPU ÷4. Frame times are ms per frame (p50 / p95 / max);
"js" is the 3D page's own script time per drawn frame; "calls" is draw calls per frame.

### 1. Render on demand (js/depth3d.js `invalidate`, `_kick`, `_tick`, `_camMotion`; js/trains3d.js `setAt`)
The loop drew every frame forever (≈235–390 frames/s uncapped, 100% busy, 37–58 MB/s of garbage, even with nothing
moving), and that flood of GPU work also stalled the 2D map's own work when switching areas. Now a frame is drawn
only when something changed: the camera (the loop runs while OrbitControls eases out, until a step is under
0.02 px), a flight (`_fly` now runs inside the loop), trains (while positions keep coming, and while following),
the highlight's pulse (≈30 frames/s), walls turning, or any setter (each calls `invalidate()`). Labels are placed
only when the camera or the content changed, write only the style properties that changed, and use the canvas
size from `resize()` (no forced layout). Hover uses a cached canvas rect and the latest pointer event. Hidden view
(ResizeObserver size 0) draws nothing.

| | before | after |
|---|---|---|
| desktop idle | 235–390 renders/s, busy 100%, 37–58 MB/s alloc | **0 renders/s, busy 0.2–4%, 0 MB/s** |
| phone idle | 59 renders/s, busy 83% | **0 renders/s, busy 3%** |
| phone orbit js | 13.3 ms | 8.2 ms |
| phone pan p95 | 33.3 ms | 16.8 ms |

### 2. One mesh per material (js/depth3d.js `tubeData`, `Merge`, `_lines`, `_stations`, `_shafts`, `_part`, `_cutDiscs`)
Every tunnel run, station top, platform, shaft and cut-face disc was its own mesh (547 draw calls in Central London,
1 328 for the whole network); stations made new geometries and materials on every update and never freed them.
Now: one merged mesh per line material (its tunnels plus its platforms, so see-through glass for the followed line
still covers both), one for the station tops, one for the shafts, two for the cut discs (white rings; line colours
as vertex colours). Tubes are built straight into typed arrays by `tubeData` (the same vertices and winding as
`THREE.TubeGeometry`, checked to 0 difference, ≈4× faster) and cached per run; a feature's runs in the area are
cached too (`runCache`); `update()` skips a rebuild when year, lines, stretch and size are unchanged.
Hover picking no longer ray-casts hundreds of meshes' triangles: `_pick` tests the tunnels' centre lines as
cylinders (box first) and the stations' tops, platforms and shafts as vertical cylinders; it agrees with three's
Raycaster on 842 of 844 hits (2 at tunnel edges), the cut is respected, and it takes ≈0.05 ms.

| | before | after |
|---|---|---|
| desktop orbit (Central London) | p50 5–7 ms, js 4.5 ms, gpu 2.1–2.7 ms, 547 calls | p50 4.9 ms, **js 0.7 ms, gpu 0.7 ms, 35 calls** |
| desktop year change | many long frames | p50 0.2 ms, p95 1.1 ms, 0 long |
| desktop whole network | 1 328 calls (phone run) | 38 calls |
| live trains (≈45, big area) | 921 calls | 33 calls, p95 4.3 ms |

### 3. Ground texture reuse (js/depth3d.js `_buildGround`) and Thames test (js/slice.js `inThames`)
Each vertical-stretch step made a new 19 MB ground texture (uploaded again, the old one never freed); now the
texture and material are kept while the picture is the same. `inThames` checks each river polygon's box before
its point-in-polygon test (the same answer; most polygons are far away).

| | before | after |
|---|---|---|
| desktop stretch slider | p50 133 ms, 22 long frames | p50 17 ms (vsync), p95 17.6, 1 long frame |
| phone stretch slider | p95 850 ms, max 1 067 ms, 25 long frames | p95 133 ms, max 183 ms, 22 long frames (still rebuilds per step: see "Left") |

### Final run (`3d-final.*`, 1 run each) against the baseline

| scenario | desktop before → after | phone before → after |
|---|---|---|
| idle | 235–390 renders/s, 100% busy → 0 renders/s, 0.2% busy | 59 renders/s, 83% busy → 0, 3% busy |
| orbit | p95 ≈10–39 ms, 547 calls → p95 9.7 ms, 35 calls, js 0.7 ms | p95 33.4, js 13.3 ms, 281 calls → p95 16.7, js 3.2 ms, 24 calls |
| cut toggles | max 194–320 ms → 17.8 ms | p95 267 ms, 95 long → p95 16.7, 0 long |
| year change | — → p95 1.1 ms | p95 250 ms, 92 long → p95 33 ms, 2 long |
| live (≈45 trains) | 921 calls → 33 calls, p95 4.3 ms | p50 83 / p95 267 ms, 702 calls → p50 16.7 / p95 16.8 ms, 33 calls |
| chase camera | 104 calls → 28 calls | p95 66.7 ms → 16.7 ms |
| whole network | — → 38 calls | p50 83 / p95 183 ms, 1 328 calls → p50 16.7 / p95 16.8 ms, 28 calls |
| area switch build | 1.3–6.7 s → 1.15–1.9 s | 1.6–4.0 s → 1.1–2.5 s |
| open 3D (first full frame) | 3.3–5.6 s → 2.2 s; reopen 0.43 s | 5.0 s → 3.8 s; reopen 2.9 s → 0.9 s |

### Left (not done)
- Stretch / tunnel-size sliders still rebuild every tube per input step (phone: ~120–150 ms each). Coalesce steps to
  one rebuild per frame or on release, or stretch on the GPU (world `scale.y`) while dragging and rebuild once after.
- Catmull-Rom `getPoint` dominates what's left of rebuilds: sample each curve once and reuse for all sizes.
- Preload the 3D modules (js/main.js, not mine): `requestIdleCallback(() => import('./depth3d.js'))` after boot would
  take the 0.4–1.6 s import out of opening the 3D view.
- Adaptive pixel ratio (phone GPU ≈5–7 ms a frame at DPR 2: not needed yet).
- Swap the box cars in js/trains3d.js for js/stock3d.js models (pools in `_alloc` take any geometry: one
  InstancedMesh per model id and car part, the same matrices).

### 4. The cut plane never rebuilds shaders (js/depth3d.js `_applyCut`, `clip`; js/trains3d.js `_sync`)
Turning the cut on or off changed every material's number of clipping planes, so every shader was rebuilt
(≈200–320 ms frozen). Now every material always has the one plane, which sits far below everything when there is
no cut.

| | before | after |
|---|---|---|
| desktop cut toggles | max 194–320 ms, 18 long frames | max 17.8 ms, 0 long frames |

### Screenshots
`--shots` of areas 0, 1 and 6 × above / oblique / side / under, plus cut, see-through and 1930, desktop and phone,
before and after, are pixel-identical (0.000%–0.16% of pixels differ by more than 8 levels) except shots that also
differ between two runs of the old code (desktop a0-oblique, phone a0-above, phone a1-side: up to 6%, where one
capture misses the opaque tunnels). Labels: the same labels in every shot, none moved by more than 1.5 px
(positions are now rounded to half pixels).
Follow-up (quiet machine, `DIAG=1 node tools/perf/bench3d.mjs --shots DIR --profiles phone`): drawing the very
same, unchanged scene twice in a row often gives two different images in the phone profile. That happens with the
merged tunnels hidden too, and in shots with only the tunnels, and also with GPU timer queries off. So the
instability isn't in the merged meshes or the update check: it is in the headless phone-profile GPU path, and it
showed up in the old code's base1 run as well (the Waterloo & City drawn red in phone a1-side, solid tunnels missing in
desktop a0-oblique). A probe without the bench's recorder drew the same scene identically every time. Not fixed.
Next: check the phone shots in a real (headed) browser.

Earlier note: in the after runs that same "opaque tunnels missing" capture came up more often (phone a0-cut-oblique
in 2 of 2 runs, phone a0-under in 1 of 2). A probe repeating the shots' exact sequence found all 18 line meshes
present, and every one inside the view drawn, with 0 page errors, so it could not be reproduced on demand. The old
code did the same in 1 of 2 runs. Re-run `--shots` with no other Chromiums on the machine to tell a real bug from GPU
contention.

### 5. The first follow of a model: no stall (js/trains3d.js warm-up, js/stock3d.js, js/depth3d.js `_glassMat`)
Shader programs, the full-detail model and its geometry are made ready in idle steps soon after trains turn up, with
programs linked off the main thread (KHR_parallel_shader_compile); the close-up waits for them. Phone profile, click
→ 2 s: a 350-1083 ms frame → none over 16.8 ms. Details, numbers and checks: `README.md`, changelog 8;
`node tools/perf/follow.mjs --ab DIR` measures it.
