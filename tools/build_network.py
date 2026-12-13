#!/usr/bin/env python3
"""
Build data/network.json for the Tube Time Machine.

Inputs (tools/raw/):
  tfl_lines.json, tfl_stations.json  Oliver O'Brien / Tube Creature, CC BY-NC
                                     (derived from OpenStreetMap, ODbL)
  tfl_station_depths_FOI-0493-2223.csv  TfL FOI release of platform levels
  river_thames_simp.json              OS Open Data (OGL), via Tube Creature
History: tools/history.py (hand-curated).

Run:  python3 tools/build_network.py
"""
import csv, json, math, os, re, sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import history as H

RAW = os.path.join(HERE, "raw")
OUT = os.path.join(HERE, "..", "data")

SKIP_LINES = {"Thameslink 6tph line", "Tramlink", "Crossrail 2", "IFS Cloud Cable Car", "National Rail"}
UNDERGROUND = {"Bakerloo", "Central", "Circle", "District", "Hammersmith & City", "Jubilee",
               "Metropolitan", "Northern", "Piccadilly", "Victoria", "Waterloo & City"}

# National Rail ids used by some Overground labels
NR_ALIAS = {
    "910GHROW": "Harrow & Wealdstone", "910GKTON": "Kenton", "910GSKENTON": "South Kenton",
    "910GNWEMBLY": "North Wembley", "910GWMBY": "Wembley Central", "910GSTNBGPK": "Stonebridge Park",
    "910GHARLSDN": "Harlesden", "910GWLSDJHL": "Willesden Junction", "910GKENSLG": "Kensal Green",
    "910GQPRK": "Queen's Park", "910GRICHMND": "Richmond", "910GKEWGRDN": "Kew Gardens",
    "910GGNRSBRY": "Gunnersbury", "910GKENOLYM": "Kensington (Olympia)", "910GWBRMPTN": "West Brompton",
}

def dist_m(a, b):
    """a, b = (lon, lat)"""
    kx = math.cos(math.radians(51.5)) * 111320.0
    return math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110540.0)

def proj_on_polyline(pt, coords):
    """Distance from pt to polyline and the arc-length position of the foot."""
    kx = math.cos(math.radians(51.5)) * 111320.0; ky = 110540.0
    px, py = pt[0] * kx, pt[1] * ky
    best = (1e18, 0.0); acc = 0.0
    for i in range(len(coords) - 1):
        ax, ay = coords[i][0] * kx, coords[i][1] * ky
        bx, by = coords[i + 1][0] * kx, coords[i + 1][1] * ky
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
        qx, qy = ax + t * dx, ay + t * dy
        d = math.hypot(px - qx, py - qy)
        if d < best[0]:
            best = (d, acc + t * math.sqrt(L2))
        acc += math.sqrt(L2)
    return best

def cumlen(coords):
    out = [0.0]
    for i in range(1, len(coords)):
        out.append(out[-1] + dist_m(coords[i - 1], coords[i]))
    return out

# ------------------------------------------------------------------ load
lines_fc = json.load(open(os.path.join(RAW, "tfl_lines.json")))
stations_fc = json.load(open(os.path.join(RAW, "tfl_stations.json")))

st_by_id = {}
st_by_name = defaultdict(list)
for f in stations_fc["features"]:
    p = f["properties"]
    if p["name"] in H.STATION_DROP:
        continue
    rec = dict(id=p["id"], name=p["name"], ll=tuple(f["geometry"]["coordinates"]), zone=p.get("zone"),
               occ=defaultdict(list), data_lines={l["name"] for l in p["lines"]})
    st_by_id[p["id"]] = rec
    st_by_name[p["name"]].append(rec)

def sid_name(sid):
    if sid is None:
        return None
    if sid in st_by_id:
        return st_by_id[sid]["name"]
    return NR_ALIAS.get(sid)

def nearest_station(name, coords, line=None):
    cands = st_by_name.get(name, [])
    if not cands:
        return None
    # Several stations can share a name (e.g. Edgware Road, Stratford): prefer one on this line.
    on_line = [s for s in cands if line in s["data_lines"]]
    cands = on_line or cands
    return min(cands, key=lambda s: min(dist_m(s["ll"], coords[0]), dist_m(s["ll"], coords[-1]),
                                         proj_on_polyline(s["ll"], coords)[0]))

def find_section(line, a, b):
    best = None
    for s in H.SECTIONS:
        if s["line"] != line or a not in s["st"] or b not in s["st"]:
            continue
        gap = abs(s["st"].index(a) - s["st"].index(b))
        key = (gap, s["open"])
        if best is None or key < best[0]:
            best = (key, s)
    return best[1] if best else None

def prefix_rule(table, line, fid):
    if (line, fid) in table:
        return table[(line, fid)]
    best = None
    for (l, pre), v in table.items():
        if l == line and fid.startswith(pre) and (best is None or len(pre) > len(best[0])):
            best = (pre, v)
    return best[1] if best else None

def overground_name(fid):
    for name, pres in H.OVERGROUND_2024.items():
        if any(fid.startswith(p) for p in pres):
            return name
    return None

# ------------------------------------------------------------- depths
def load_depths():
    rows = list(csv.reader(open(os.path.join(RAW, "tfl_station_depths_FOI-0493-2223.csv"), encoding="utf-8", errors="replace")))
    cols = ["Bakerloo", "Central", "District", "Hammersmith & City", "Jubilee", "Metropolitan",
            "Northern", "Piccadilly", "Victoria", "Waterloo & City"]
    fix = {"Bromley By Bow": "Bromley-by-Bow", "Earls Court": "Earl's Court", "Harrow On The Hill": "Harrow-on-the-Hill",
           "Heathrow Airport Terminal 1, 2 & 3": "Heathrow Terminals 2 & 3", "Kensington ( Olympia )": "Kensington (Olympia)",
           "King's Cross St Pancras": "King's Cross St. Pancras", "Queens Park": "Queen's Park",
           "Shepherd's Bush  (Central)": "Shepherd's Bush", "Shepherd's Bush Market (Hammersmith & City)": "Shepherd's Bush Market",
           "St James's Park": "St. James's Park", "St John's Wood": "St. John's Wood", "St Pauls'": "St. Paul's",
           "Totteridge": "Totteridge & Whetstone", "Hammersmith  (District)": "Hammersmith|D",
           "Hammersmith": "Hammersmith|H", "Edgware Road (Bakerloo)": "Edgware Road|B",
           "Edgware Road (Circle, District, H & C)": "Edgware Road|C"}
    out = {}
    for r in rows[2:]:
        if not r or not r[0].strip() or not re.match(r"^-?[\d.]+$", (r[1] or "").strip()):
            continue
        raw = re.sub(r"\s+$", "", r[0])
        name = raw.strip()
        name = fix.get(raw.rstrip(), fix.get(name, name))
        branch = None
        m = re.match(r"(.*) (City|Charing X) Branch$", name)
        if m:
            name, branch = m.group(1), ("city" if m.group(2) == "City" else "cx")
        ground = float(r[1])
        lv = {}
        for i, c in enumerate(cols):
            vals = [v.strip() for v in r[2 + 2 * i: 4 + 2 * i] if v and v.strip()]
            vals = [float(v) - 100.0 for v in vals if re.match(r"^-?[\d.]+$", v)]
            if vals:
                lv[c] = round(sum(vals) / len(vals), 1)
        key = name if branch is None else f"{name}|{branch}"
        out[key] = dict(ground=ground, lv=lv)
    return out

DEPTH = load_depths()

# Indicative Elizabeth line platform levels (m above/below sea level), estimated
# by Diamond Geezer from Crossrail's published cross-section. Marked as estimates.
EST_LEVEL = {"Paddington|Elizabeth line": 5, "Bond Street|Elizabeth line": -3, "Tottenham Court Road|Elizabeth line": 2,
             "Farringdon (Rail)|Elizabeth line": -15, "Liverpool Street|Elizabeth line": -23, "Whitechapel|Elizabeth line": -14,
             "Canary Wharf|Elizabeth line": -19, "Woolwich|Elizabeth line": -7}

FALLBACK = {"Circle": ["Hammersmith & City", "District", "Metropolitan"],
            "Hammersmith & City": ["Metropolitan", "Circle", "District"],
            "Metropolitan": ["Hammersmith & City", "District"],
            "District": ["Hammersmith & City", "Metropolitan", "Piccadilly"],
            "Piccadilly": ["District"], "Jubilee": [], "Bakerloo": []}

def platform_level(st, line, fid):
    """(level m ODN, estimated?) for a station on a data line, or (None, False)."""
    name = st["name"]
    if line == "Elizabeth line":
        v = EST_LEVEL.get(f"{name}|{line}")
        return (v, True) if v is not None else (None, False)
    if line not in UNDERGROUND:
        return (None, False)
    keys = [name]
    if name in ("Hammersmith",):
        keys = ["Hammersmith|D" if "District" in st["data_lines"] else "Hammersmith|H"]
    if name == "Edgware Road":
        keys = ["Edgware Road|B" if "Bakerloo" in st["data_lines"] else "Edgware Road|C"]
    if name in ("Euston", "Camden Town", "Kennington") and line == "Northern":
        cx = fid.startswith("HighBKenn") or fid.startswith("WaterlooKenn")
        keys = [f"{name}|{'cx' if cx else 'city'}", f"{name}|{'city' if cx else 'cx'}"]
    elif name in ("Euston", "Camden Town", "Kennington"):
        keys = [f"{name}|city", f"{name}|cx"]  # the FOI rows are split by Northern branch (Victoria is on Euston's City row)
    for k in keys:
        d = DEPTH.get(k)
        if not d:
            continue
        for l in [line] + FALLBACK.get(line, []):
            if l in d["lv"]:
                return (d["lv"][l], False)
    return (None, False)

def ground_level(st):
    for k in (st["name"], st["name"] + "|D", st["name"] + "|B", st["name"] + "|city"):
        if k in DEPTH:
            return DEPTH[k]["ground"]
    return None

# ------------------------------------------------------------- features
features = []
unresolved = []
for f in lines_fc["features"]:
    fid = f["properties"]["id"]
    g = f["geometry"]
    if g["type"] != "LineString":
        continue
    coords = [tuple(c[:2]) for c in g["coordinates"]]
    occ_all = []
    labels = []
    for l in f["properties"]["lines"]:
        name = l["name"]
        if name in SKIP_LINES:
            continue
        a_name, b_name = sid_name(l.get("start_sid")), sid_name(l.get("end_sid"))
        occ = None
        rule = prefix_rule(H.FEATURE_RULES, name, fid)
        if rule is not None:
            occ = list(rule)
        elif name == "London Overground":
            opened = l.get("opened")
            if opened is None or opened >= 9000:
                continue
            named = overground_name(fid)
            end = l.get("closed")
            if named:
                occ = [("overground", opened, 2024), (named, 2024, end)]
            else:
                occ = [("overground", opened, end)]
        elif name in UNDERGROUND:
            if l.get("opened", 0) >= 9000:
                continue
            s = find_section(name, a_name, b_name) if a_name and b_name else None
            if s:
                occ = s["occ"] or [(H.DATA_LINE[name], s["open"], s["close"])]
            elif l.get("opened"):
                occ = [(H.DATA_LINE[name], l["opened"], l.get("closed"))]
            else:
                unresolved.append((fid, name, a_name, b_name))
                continue
        else:
            unresolved.append((fid, name, a_name, b_name))
            continue
        occ = [o for o in occ if o[0] is not None]
        if not occ:
            continue
        occ_all.extend(occ)
        labels.append(dict(line=name, a=a_name, b=b_name, occ=occ))
    extra = None
    for pre, v in H.EXTRA_OCC.items():
        if fid.startswith(pre):
            extra = v
    if extra and labels:
        occ_all.extend(extra)
        stops = next((v for pre, v in getattr(H, "EXTRA_STOPS", {}).items() if fid.startswith(pre)), None)
        a_, b_ = (labels[0]["a"], labels[0]["b"]) if stops is None else (list(stops) + [None, None])[:2]
        labels.append(dict(line="London Overground", a=a_, b=b_, occ=extra, extra=True))
    if not occ_all:
        continue
    features.append(dict(id=fid, coords=coords, labels=labels))

if unresolved:
    print(f"!! {len(unresolved)} unresolved labels:")
    for u in unresolved:
        print("   ", u)

# ------------------------------------------- stations: who serves them, when
for ft in features:
    for lab in ft["labels"]:
        for nm in (lab["a"], lab["b"]):
            if not nm:
                continue
            st = nearest_station(nm, ft["coords"], lab["line"])
            if st is None:
                continue
            lvl, est = platform_level(st, lab["line"], ft["id"]) if not lab.get("extra") else (None, False)
            for (ident, a, b) in lab["occ"]:
                st["occ"][ident].append((a, b))
                if lvl is not None:
                    st.setdefault("pl", set()).add((ident, a, b, lvl, 1 if est else 0))

# Lines without endpoint labels (e.g. Elizabeth central section): attach
# stations that sit on the line and belong to that data line.
for ft in features:
    for lab in ft["labels"]:
        if lab["a"] or lab.get("extra"):
            continue
        for st in st_by_id.values():
            if lab["line"] not in st["data_lines"]:
                continue
            d, _ = proj_on_polyline(st["ll"], ft["coords"])
            if d < 120:
                lvl, est = platform_level(st, lab["line"], ft["id"])
                for (ident, a, b) in lab["occ"]:
                    st["occ"][ident].append((a, b))
                    if lvl is not None:
                        st.setdefault("pl", set()).add((ident, a, b, lvl, 1 if est else 0))

# Lost routes
extra_stations = []
lost_features = []
for L in H.LOST:
    # the stops, with any hand-drawn bends between them; stop_at[i] is where stop i sits in coords
    coords, stop_at = [], []
    for i, s in enumerate(L["stops"]):
        stop_at.append(len(coords))
        coords.append((s[2], s[1]))
        coords += [(lon, lat) for (lat, lon) in L.get("via", {}).get(i, [])]
    lost_features.append(dict(id=L["id"], coords=coords, occ=L["occ"], stops=L["stops"], depth=L.get("depth"), stop_at=stop_at))
    for (name, lat, lon, op, cl) in L["stops"]:
        if name is None:  # a junction with other track, not a station
            continue
        if op is None:
            cands = [s for s in st_by_name.get(name, []) if dist_m(s["ll"], (lon, lat)) < 600]
            if cands:
                st = min(cands, key=lambda s: dist_m(s["ll"], (lon, lat)))
                for (ident, a, b) in L["occ"]:
                    st["occ"][ident].append((a, b))
                continue
            op, cl = min(o[1] for o in L["occ"]), max((o[2] or 9999) for o in L["occ"])
        existing = [s for s in extra_stations if s["name"] == name]
        rec = existing[0] if existing else dict(id="X_" + re.sub(r"\W+", "", name), name=name, ll=(lon, lat), zone=None,
                                                occ=defaultdict(list), data_lines=set(), ghost=True)
        for (ident, a, b) in L["occ"]:
            a2, b2 = max(a, op), min(b or 9999, cl or 9999)
            if a2 < b2:
                rec["occ"][ident].append((a2, b2 if b2 < 9999 else None))
        if not existing:
            extra_stations.append(rec)

for (name, lat, lon, ident, op, cl) in H.GHOSTS:
    extra_stations.append(dict(id="G_" + re.sub(r"\W+", "", name), name=name, ll=(lon, lat), zone=None,
                               occ={ident: [(op, cl)]}, data_lines=set(), ghost=True))

def merge(iv):
    iv = sorted(((a, b if b is not None else 9999) for a, b in iv))
    out = []
    for a, b in iv:
        if out and a <= out[-1][1]:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return [[a, None if b >= 9999 else b] for a, b in out]

old_names = defaultdict(list)
for (name, until, old) in H.OLD_NAMES:
    if old != name:
        old_names[name].append([until, old])

stations_out = []
for st in list(st_by_id.values()) + extra_stations:
    occ = {}
    floor = H.STATION_OPEN.get(st["name"])
    for ident, iv in st["occ"].items():
        iv2 = []
        for a, b in iv:
            if floor and not st.get("ghost"):
                a = max(a, floor)
            if b is None or a < b:
                iv2.append((a, b))
        if iv2:
            occ[ident] = merge(iv2)
    if not occ:
        continue
    rec = dict(id=st["id"], n=st["name"], ll=[round(st["ll"][0], 5), round(st["ll"][1], 5)], o=occ)
    if st.get("zone"):
        rec["z"] = st["zone"]
    if st.get("ghost"):
        rec["ghost"] = 1
    olds = old_names.get(st["id"]) or old_names.get(st["name"])  # an id key targets one of several same-name stations
    if olds:
        rec["old"] = sorted(olds)
    gl = ground_level(st)
    if gl is not None:
        rec["g"] = gl
    lv = {}
    for dl in sorted(st["data_lines"]):
        v, est = platform_level(st, dl, "")
        if v is not None:
            lv[H.DATA_LINE.get(dl, dl)] = [v, 1] if est else v
    if lv:
        rec["lv"] = lv
    if st.get("pl"):
        floor2 = floor if (floor and not st.get("ghost")) else None
        pls = []
        for (ident, a, b, lvl, est) in sorted(st["pl"], key=lambda t: (t[3], t[0], t[1])):
            if floor2:
                a = max(a, floor2)
            if b is not None and a >= b:
                continue
            pls.append([ident, a, b, lvl] + ([1] if est else []))
        # merge same identity+level intervals
        merged = []
        for e in pls:
            for m in merged:
                if m[0] == e[0] and m[3] == e[3] and (m[2] is None or e[1] <= m[2]) and (e[2] is None or m[1] <= e[2]):
                    m[1] = min(m[1], e[1]); m[2] = None if (m[2] is None or e[2] is None) else max(m[2], e[2]); break
            else:
                merged.append(e)
        rec["pl"] = merged
    stations_out.append(rec)

# ------------------------------------------------- per-vertex track levels
def vertex_levels(coords, anchors):
    """anchors: list of (arc_pos, level). Linear interpolation along arc."""
    if not anchors:
        return None
    anchors = sorted(anchors)
    cl = cumlen(coords)
    out = []
    for s in cl:
        if s <= anchors[0][0]:
            v = anchors[0][1]
        elif s >= anchors[-1][0]:
            v = anchors[-1][1]
        else:
            for i in range(len(anchors) - 1):
                (s0, v0), (s1, v1) = anchors[i], anchors[i + 1]
                if s0 <= s <= s1:
                    v = v0 if s1 == s0 else v0 + (v1 - v0) * (s - s0) / (s1 - s0)
                    break
        out.append(round(v, 1))
    return out

# Surface routes that carry an "Elizabeth line" label from the TfL Rail years. Anchoring them to that line's platform
# level would sink them to Liverpool Street's deep Elizabeth platforms (-23 m); they run at street level.
SURFACE_ROUTES = {"LivStBeth", "StratBethLink", "CrossrailEast1"}

def apply_tunnel_levels():
    """history.py TUNNEL_LEVELS: set ft["tl"], the levels of tunnels no platform level covers, adding a point to the
    track (on its own line, so its shape is unchanged) wherever the profile bends between two of them."""
    by_id = {ft["id"]: ft for ft in features}
    for spec in H.TUNNEL_LEVELS:
        pieces = [by_id[i] for i in spec["path"]]          # KeyError: TUNNEL_LEVELS names track that isn't there
        # walk the pieces end to end, turning round any that are stored the other way
        parts, flips = [], []
        for k, ft in enumerate(pieces):
            c = list(ft["coords"])
            if k:
                end = parts[-1][-1]
                flip = dist_m(c[-1], end) < dist_m(c[0], end)
            elif len(pieces) > 1:
                ends = (pieces[1]["coords"][0], pieces[1]["coords"][-1])
                flip = min(dist_m(c[0], e) for e in ends) < min(dist_m(c[-1], e) for e in ends)
            else:
                flip = False
            if flip:
                c = c[::-1]
            assert not k or dist_m(c[0], parts[-1][-1]) < 30, f"TUNNEL_LEVELS: {spec['path']} don't join up"
            parts.append(c); flips.append(flip)
        path = [p for c in parts for p in c]
        anchors = []
        for a in spec["at"]:
            d, pos = proj_on_polyline((a[1], a[0]), path)
            assert d < 60, f"TUNNEL_LEVELS: {a} is {d:.0f} m off {spec['path']}"
            pos += a[3] if len(a) > 3 else 0
            anchors.append((min(max(pos, 0.0), cumlen(path)[-1]), a[2]))
        # a point at each anchor that hasn't one within a few metres
        for pos, _ in anchors:
            at = 0
            for c in parts:
                cl = cumlen([p for q in parts for p in q])[at:at + len(c)]
                i = next((i for i in range(len(c) - 1) if cl[i] + 3 < pos < cl[i + 1] - 3), None)
                if i is not None:
                    t = (pos - cl[i]) / (cl[i + 1] - cl[i])
                    c.insert(i + 1, tuple(c[i][k] + (c[i + 1][k] - c[i][k]) * t for k in (0, 1)))
                    break
                at += len(c)
        lv = vertex_levels([p for c in parts for p in c], anchors)
        at = 0
        for ft, c, flip in zip(pieces, parts, flips):
            part = lv[at:at + len(c)]; at += len(c)
            ft["coords"] = c[::-1] if flip else c
            ft["tl"] = part[::-1] if flip else part

def feature_levels(ft):
    if "tl" in ft:
        return (ft["tl"], True)                            # TUNNEL_LEVELS: all estimates
    if ft["id"] in SURFACE_ROUTES:
        return (None, False)
    best = None
    for lab in ft["labels"]:
        if lab.get("extra"):
            continue
        anchors = []
        est = False
        names = [n for n in (lab["a"], lab["b"]) if n]
        cands = []
        for n in names:
            s = nearest_station(n, ft["coords"], lab["line"])
            if s:
                cands.append(s)
        if not names:
            for s in st_by_id.values():
                if lab["line"] in s["data_lines"] and proj_on_polyline(s["ll"], ft["coords"])[0] < 150:
                    cands.append(s)
        for s in cands:
            v, e = platform_level(s, lab["line"], ft["id"])
            if v is None:
                continue
            est = est or e
            d, pos = proj_on_polyline(s["ll"], ft["coords"])
            anchors.append((pos, v))
        if anchors:
            lv = vertex_levels(ft["coords"], anchors)
            score = (lab["line"] in UNDERGROUND, -min(lv))
            if best is None or score > best[0]:
                best = (score, lv, est)
    return (best[1], best[2]) if best else (None, False)

def r5(c):
    return [round(c[0], 5), round(c[1], 5)]

def orient(coords, lv):
    # consistent direction so parallel line offsets don't swap sides
    a, b = coords[0], coords[-1]
    flip = (b[0] < a[0]) if abs(b[0] - a[0]) >= abs(b[1] - a[1]) else (b[1] < a[1])
    if flip:
        coords = coords[::-1]
        lv = lv[::-1] if lv else lv
    return coords, lv

apply_tunnel_levels()

feat_out = []
for ft in features:
    occ = []
    for lab in ft["labels"]:
        for o in lab["occ"]:
            o = [o[0], o[1], o[2]]
            if o not in occ:
                occ.append(o)
    lv, est = feature_levels(ft)
    coords, lv = orient(ft["coords"], lv)
    rec = dict(id=ft["id"], c=[r5(c) for c in coords], o=occ)
    if lv:
        rec["lv"] = lv
        if est:
            rec["est"] = 1
    feat_out.append(rec)

# where pieces of track meet only some of the others (history.py JOINS): each named piece gets the ids it runs on to
joins = {fid: v for (_, fid), v in getattr(H, "JOINS", {}).items()}
for fid, v in joins.items():
    assert all(fid in joins.get(o, []) for o in v), f"JOINS isn't symmetric at {fid}"
for rec in feat_out:
    if rec["id"] in joins:
        rec["joins"] = joins.pop(rec["id"])
assert not joins, f"JOINS names track that isn't in the data: {sorted(joins)}"

st_lookup = {s["n"]: s for s in stations_out}
for lf in lost_features:
    coords = lf["coords"]
    lv = None
    if lf.get("depth") == "tube":
        anchors = []
        cl = cumlen(coords)
        for i, (name, lat, lon, op, cl_) in enumerate(lf["stops"]):
            s = st_lookup.get(name)
            if s and s.get("lv"):
                vals = [v if not isinstance(v, list) else v[0] for v in s["lv"].values()]
                anchors.append((cl[lf["stop_at"][i]], min(vals)))
        lv = vertex_levels(coords, anchors) if anchors else None
    coords, lv = orient(coords, lv)
    rec = dict(id=lf["id"], c=[r5(c) for c in coords], o=[list(o) for o in lf["occ"]], lost=1)
    if lv:
        rec["lv"] = lv
        rec["est"] = 1
    feat_out.append(rec)

lines_out = {}
for k, v in H.LINES.items():
    lines_out[k] = dict(names=v["names"], color=v["color"], group=H.GROUP[k])

river = json.load(open(os.path.join(RAW, "river_thames_simp.json")))
river_polys = []
for f in river["features"]:
    g = f["geometry"]
    polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
    for poly in polys:
        rings = []
        for ring in poly:
            r = [r5(c) for c in ring[::2]]
            if r[0] != r[-1]:
                r.append(r[0])
            if len(r) >= 4:
                rings.append(r)
        if rings:
            river_polys.append(rings)

network = dict(
    generated="build_network.py",
    attribution=[
        "Track and station geometry: Oliver O'Brien, Tube Creature (CC BY-NC), derived from © OpenStreetMap contributors (ODbL)",
        "Platform levels: Transport for London, FOI-0493-2223",
        "Opening dates: compiled for this project from public sources",
    ],
    lines=lines_out, features=feat_out, stations=stations_out,
    events=[[y, t] for y, t in H.EVENTS],
)
os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "network.json"), "w") as fh:
    json.dump(network, fh, separators=(",", ":"), ensure_ascii=False)
with open(os.path.join(OUT, "thames.json"), "w") as fh:
    json.dump(dict(type="FeatureCollection", features=[dict(type="Feature", properties={}, geometry=dict(type="MultiPolygon", coordinates=river_polys))]), fh, separators=(",", ":"))

nf = len(feat_out); ns = len(stations_out)
print(f"features {nf}, stations {ns}, size {os.path.getsize(os.path.join(OUT, 'network.json'))//1024} KB")
print("features with levels:", sum(1 for f in feat_out if "lv" in f))
print("stations with levels:", sum(1 for s in stations_out if "lv" in s))
