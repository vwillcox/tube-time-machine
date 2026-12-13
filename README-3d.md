# The 3D depth view: trains and sliders

How the live trains are drawn in the 3D view (`js/depth3d.js`, `js/trains3d.js`), and how the stretch and
tunnel-size sliders stay smooth.

## Trains (`js/trains3d.js`)

- **Real rolling stock.** Each train is drawn with the model of the stock its line runs in the year shown
  (`modelIdFor(line, year)` in `js/stock3d.js`: 2009 Stock on the Victoria, S7 on the sub-surface lines, the
  1972 Stock on the Victoria before 2009, and so on). The tooltip and the chase camera's caption name it.
- **Period sub-surface stock** (`tools/stock/period.py`, mapped in `ERAS`): the A60/A62 Stock (Metropolitan
  1961–2009, until stock.json's S8; East London 1977–2007), C69/C77 (Circle and H&C 1970 on), D78 (District 1980 on;
  East London 1985–87) and the O and P Stock (1937–81), in their original liveries (unpainted aluminium; train red).
  O and P also stands in for the sub-surface lines' earlier electric stock back to 1906, and for the District's R Stock.
  Years and sizes are English Wikipedia's (article named beside each figure); the fronts are read off photographs.
- **One draw per model and part.** Every model has one `InstancedMesh` for its cab cars and one for its middle cars
  (LOD1, about 750 to 1250 triangles a car), whichever lines use it (S8 and S7 share one), and one more for each
  part's x-ray ghost. A frame with one line's trains is 2 draws for the cars, 2 for their ghosts and 1 for the markers
  (plus 5 for box cars, and their ghosts, while any are far enough off to be boxes).
- **Matrices.** Each car's matrix is worked out once for a unit box car, from its front and back on the track
  (`this.G`, not drawn: picking and the models use it; box cars copy it). `_modelCar` turns it into the model's frame:
  the model's +X (forward) runs along the track, +Z (right) is the box's −x, and the rear cab is turned round.
- **Real sizes.** Every model is drawn at one scale across (`STOCK_C`: 0.44 tunnel radii per metre), so each keeps its
  real size against the others: a deep-tube car (2.87-2.89 m high, 2.6-2.7 m wide) is 1.27 radii high, an S7
  (3.68 × 2.92 m) 1.62, the Elizabeth line's 345 (3.76 m) 1.65. The sizes are the models' own: tools/stock/specs.py
  builds each car to the published height and width (Wikipedia infoboxes, TfL rolling-stock data sheets); the two
  Victorian trains' (met1863, csl1890) are read off photographs (historic.py). Lengthways every model is stretched alike
  too: a 16 m car (`CAR_M`) is `CAR_R` (3) radii long, longer and shorter ones in proportion (never shorter than real).
- **In the tunnel.** Every line's tunnels are the same round tube (10-sided, radius `1.85 × tubeScale`; depth3d.js
  draws the sub-surface lines' cut-and-cover boxes as tubes too), so `STOCK_C` is set for the biggest stock to fit in
  one. `fitStock` places each model from its own cross-section (the widest point every 5 cm of height): it keeps left
  of the axis by up to `KEEP_LEFT` (0.2 radii) while its body stays within `CLEAR` (0.93 radii) of the axis and its
  wheels and shoes within `CLEAR_GEAR` (1), on the rail height that leaves it most room. Tube trains keep left 0.2 with
  their rail 0.58-0.60 radii below the axis; S7 0.08 (rail 0.84 down); the Aventras and Electrostars 0.14-0.16; the DLR
  0.17. A model that didn't fit even in the middle would be drawn smaller; none needs to. It's all in tunnel radii, so it
  holds at any tunnel size (the slider included). The full-detail close-up uses its LOD1 pool's numbers.
- **The x-ray pass** (a pale ghost where something solid, its own tunnel mostly, hides a train) draws model trains in
  their own shape: each LOD1 part's ghost is a second `InstancedMesh` on the same geometry and instance matrices, with
  `ghostMaterial()`: pale in the line's colour (fading trains towards it, as before), shaded by how squarely a face meets
  the eye, windows and lamps lit warm (sharp-edged from the `glow` attribute), and the dark parts (bogies, underframe,
  frames, from the vertex colours) faint, so close up it's the body that shows. Box cars keep the box ghost (`xray`,
  `xwin`, sharing the box cars' matrices). Ghosts draw only the instances before the followed train's. Model trains
  are drawn after the ghosts (they're in the transparent list at `renderOrder` 7, but fully opaque), so a ghost never
  shows over a train that's in plain view. The ghost's program is compiled in the same idle warm-up (`_programs`).
- **Fades and tints.** A per-car `iTint` attribute (rgb: the line's colour, a: how faded) gives model trains a
  faint glow in their line's colour (`LINE_GLOW`) and makes fading or stale trains paler. They're slimmer too.
- **Lit windows and lamps** glow through stock3d's own shader (its `glow` attribute and `setStockGlow`).
- **Off the track.** Live positions between stations on different branches are a straight line, which can be far from
  any track. A followed train that far off is drawn at the nearest point of its line's track, so the chase carries on.
- **Services with their own stock** (`SERVICE_STOCK` in `js/stock3d.js`): the District's Edgware Road trains were C77
  Stock, 1978 to 2013. The cab ride passes the route's calls to `modelIdFor`; live trains only run in today's year.
- **Close up.** While the chase camera is within `LOD0_NEAR` radii of the train it follows, that train is
  drawn from the full-detail model (LOD0: 8 to 11k triangles a car; 4 materials, so 8 draws).
  The work is done ahead of time, in idle periods while the 3D view is on screen. As soon as a model's trains
  appear, an idle queue (`_soon`, `_idleNext`, `_onIdle`, one step per idle period, stopping when empty) runs
  three steps. `_programs` compiles the LOD1, ghost and LOD0 programs, after a 1×1 dummy draw that sets our clip plane,
  then waits on `isReady()`. `_prep` fetches the LOD0 model, and `_upload` puts its geometry on the GPU. A LOD0
  pool is only drawn once it's ready; until then the close-up uses LOD1. The click to follow does no compiling or
  parsing (see tools/perf/README.md section 8). `localStorage['tt-lod0-nowarm'] = '1'` turns this off (A/B).
- **Cab ride** (`js/features/cabride.js`) uses the same warm-up for its own train before the ride starts, and draws
  each frame with `Depth3D.drawNow()` from its own loop (it stops when paused or closed). While riding, every line
  group is built (put back after) and only the tunnel being ridden is left out, with the line's platform discs on the
  route: `cutTunnel()` zeroes their triangles once at the start and puts them back after (it relies on depth3d's
  `lineMeshes`, `sharedMeshes`, the `lid` attribute and platform discs coming last in each index buffer). The line's
  other branches stay in view, and the other lines glow more in their colours, with a lighter fog
  (`_see`). The warm-up's one-pixel render covers the whole area, so no tunnel compiles
  a shader when it first comes into view. What the ride passes under, over and beside (other lines' tunnel centre
  lines within 25 m in plan, depths centre to centre from the data) is worked out once per ride (`_passes`) and said
  in the caption as it comes up (`_pass`, from the HUD's 5-a-second update; nothing is searched per frame).
  - **So the view is never blank.** The track bed and platforms run on past both ends of the route, and the 3D view's
    station markers and shafts that the ride runs through are cut out with the tunnel (put back after): at a surface
    station the cab was inside the white marker. Other lines' tunnels that the data puts on top of the ridden one can
    still fill part of the view (Finsbury Park). On a phone on its side the station card is small, bottom left.
  - **Stand-in trains.** Where the model never ran that line that year (`standsIn` in `js/stock3d.js`: the 1938 Stock
    for the 1906 tubes), the ride's title says "stand-in train".
  - **Which rides are offered** comes from the data's track, put right by `SERVICES` in `cabride.js` (sources in the
    comment there; the DLR's is a list of named services, since end-to-end ways in its track are mostly not services).
    Not offered because the data can't make it: the DLR's Stratford–Island Gardens before 1994. TfL Rail's western
    trains end at Acton Main Line in the data, and the picker and end card say they ran on to Paddington.
  - **While riding** ← and / are swallowed (they'd change the year or open search under the ride), the address stays at
    the year and view the ride found (so a reload returns there), and a pasted `#y=…` link ends the ride.
- **Far off.** A model train whose cars would be under `LOD_PX` (12) CSS pixels long on screen is drawn as box
  cars in its livery's average colour instead (about 80 triangles a car rather than 1000), so a view of the whole
  network costs no more than it did with box cars. Box cars are one size whatever the stock (at a few pixels it
  doesn't show). The followed train is always a model.
- **Loading is lazy.** `stock3d.js` (and its glTF loader) is only imported once trains turn up, and a model only
  fetched when a train needs it. Until it's loaded (or if it fails), the train is drawn as box cars with lamps.
  Models stay loaded for the session; `dispose()` releases them.
- `localStorage['tt-box-trains'] = '1'` draws every train as box cars (for A/B benchmarks: `bench3d.mjs --boxes`).
- Our materials are copies of stock3d's, so the cut's clipping plane never touches anyone else's.

## Stretch and tunnel-size sliders (`js/depth3d.js`)

Rebuilding the ground, the block and every tunnel takes 90 to 230 ms a step on a phone, so dragging the sliders
was jerky. Now:

- **While a slider is dragged**, nothing is rebuilt. The stretch is applied on the GPU as `world.scale.y`
  (the built stretch is still `E`; `shownE` is what's shown), and the tunnel size as a `tubeGrow` uniform that moves
  tunnels, platforms and stations out along their normals (exact for a tube's radius). Labels, the on-screen ruler,
  the chase camera and train picking all allow for `world.scale.y`. Trains resize at once.
- **When it's let go** (`pointerup`, `pointercancel` or `change`, or after 300 ms without input when the pointer
  isn't down, as for keys or scripts), everything is rebuilt once, in the next animation frame. However many
  releases or steps come in, there's at most one rebuild a frame.
- After the release the picture is pixel for pixel the same as a full rebuild.
- During a drag the tunnels look a little oval (stretch) until the slider is let go. Station interiors (below) don't
  grow with the tunnels during a drag; they're rebuilt to fit on release.

## Shared track: one tunnel (`js/depth3d.js` `update`, `banded`)

Where the data has several lines on one track (a feature whose `o` has more than one line open in the year shown:
Circle, Hammersmith & City and Metropolitan between Baker Street and King's Cross; District and Piccadilly to Barons
Court; and so on), they're drawn as **one tunnel on the track's centre line**, not side by side. Every tunnel runs on
its feature's own points, so tunnels meet where features meet, at stations and junctions.

- **Colours.** A shared tunnel is in **bands** of its lines' colours in turn (`BAND`: 2 of its segments, about 8 tunnel
  radii, ~90 m at the default size), the rings doubled where bands meet so each stops sharply. Bands show every line
  from any side and from afar (they read as dashes at area scale), where stripes along the tube would show only the
  ones facing the camera. Lines are in `LINE_ORDER`.
- **One mesh for all shared track** in the area (`sharedMaterials`, `_lines`): coloured per vertex, glowing in its
  vertices' colours as a line's material does in its own, growing with the tunnel-size slider like the rest. Each
  vertex carries the indices of its tunnel's lines (`lid`, up to 4; the data never has more than 3 on one feature).
  So shared track costs one draw, however many sets of lines there are. Estimated shared track (rare) keeps a
  material for its set of lines (`'circle+district~'`, `_mat`).
- **Glass.** Following a train turns its line's tunnels to glass, shared tunnels that carry it included. The shared
  mesh has a glass twin on the same buffers: a uniform (`glassLine`) makes the solid one leave out the parts carrying
  the followed line and the twin draw only those, see-through (opacity `GLASS`, no depth write). While nothing is
  followed the twin draws an empty range, so its program is built with the area's first frame: the click compiles
  nothing (checked: the same program count before the click and 4 s after).
- **Platform discs** of lines at one level of a station are one disc in slices of their colours, in the shared mesh
  (they used to be coincident discs that z-fought).
- **Cut face.** A shared tunnel crossing the cut is one disc, its fill in slices of its lines' colours, with one label
  naming them all (`Circle / Hammersmith & City / Metropolitan · 9 m`). The hover tip names them all too.
- **Trains** (`trains3d.js` `_line`) snap to the same centre line (`_runPts(run, 0)`), so every line's trains on a
  shared stretch run in its one tunnel, keeping left (`KEEP_LEFT`), so trains going opposite ways pass side by side.
  `visRuns` has a shared tunnel once for each of its lines, in a row, with `lines` (all of them): picking and cut
  discs take it once.

## Whole network and surface track (`js/depth3d.js` `_wholeBox`, `_runs`, `flatData`)

- **Whole network** (`AREAS` in main.js: `bbox: 'network'`) is all the track open in the year shown, in every group,
  plus a margin, rounded out to 0.05° (cached per line epoch): out to Reading and Shenfield today, to Brill and
  Verney Junction in the 1890s–1930s. When the years rest (Play pauses on each event's year) the block grows or
  shrinks to fit, keeping the old one on show till the new one is built; 21 sizes in all, 1863–2050. A block bigger
  than the old fixed one (58 × 35 km) keeps to about 16,000 ground points (at most 240 across), and the texture is
  capped at 2560 px as before, so it's no heavier on a phone.
- **Surface track** (features with no `lv`) is drawn as a low, wide band lying level on the ground in the line's
  colour (`flatData`: the same rings as a tube, so banding, picking and cut discs work alike), not a round tunnel. It
  gets a point about every grid cell along long stretches, so it follows the ground rather than cutting through hills;
  trains and the cab ride follow the same points. Still at ground + 1.5 m: the data has no viaduct or embankment
  heights, so none are made up.

## Station interiors (`js/stations3d.js`, the "Station interiors" switch)

An illustration, at real depths. The data gives each station's ground level and each line's platform level
(`pl`); it doesn't give platform layouts, halls, escalators or stairs, so every station is drawn by the same rules
and the switch's note says so ("Platforms at their real depths. The layout ... is illustrative, not the real
station."). Nothing station-specific is invented.

- **Platforms** at each line's platform level, two to a line (one each side of the track), along the line's tunnel
  where it passes nearest the station (`nearTrack`: direction and place), `PLAT_R` (16) tunnel radii long, at least
  120 m: about as long as a drawn train. Lines on the same shared track at the same level share them; their track-edge
  strips are in the lines' colours (in turn, as the tunnel's bands). A footbridge with stairs crosses to the far one.
- **Ticket hall** at the station's dot, oriented along the nearest track: just under the street, or on it where every
  platform is under 6 m down.
- **The way down**, alongside the near platform, towards the hall: **stairs** for platforms up to `STAIRS_MAX`
  (**10 m**) below the street (or above it), **escalators** deeper (a stepped deck, three lanes between balustrades), in
  flights of at most `FLIGHT_MAX` (15 m) with landings between, zig-zagging. A flight runs at 30° at true scale (1×
  stretch); stretched, its run is 0.7 × the stretch × its rise, so it looks about 55° rather than sprawling.
- **Cost.** Built only while the switch is on (the module is only loaded then), for the stations in the area, as one
  mesh in one vertex-coloured material (one draw), clipped by the cut (`this.clip`). Each station's boxes are kept for
  its set of open platforms (`_intCache`, emptied with the tunnels when the area, stretch or tunnel size change), so a
  year step builds only the stations whose platforms changed and merges. Switched off, nothing is built or kept.
  While on, the old platform discs and station shafts give way to it.
- **Default off** (remembered in `localStorage['tt-interiors']`; "Reset" turns it off): it adds a few thousand to
  tens of thousands of triangles and some ms to each rebuild, and at area scale it's mostly hidden under the ground; it's
  for looking closely at a station.

## Testing

- `node tools/perf/bench3d.mjs --only live,chase,exag,tube --profiles desktop,phone` (sample trains only).
  The slider scenarios now end with a release (`change`) and report it as `x.release` (the drags end where they
  started, so nothing needs rebuilding then; a real release costs one rebuild, as one step used to).
- Other helpers' headless runs load the machine: compare models with box cars in back-to-back runs
  (`--boxes --save boxes`, then `--compare boxes`) rather than with an old baseline.
- Headless GPU screenshots in the phone profile are flaky: use `gpu: false` (SwiftShader) for pictures, and the GPU
  only for timing.
- Sample trains: `#live=sample:victoria`, or `__tt.live.useSamples('district', { speed: 4 })`. Never start real TfL
  polling from tests.
