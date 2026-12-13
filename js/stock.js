// Rolling stock: what kind of train runs on each line, for the live-train card
// ("2009 Stock · 8 cars · in service since 2009"). The data is data/stock.json: the fleets in
// passenger service in late 2026, with builders, depots, a fact per line and sources.
//
// Call loadStock() once (it fetches once and caches); stockFor() and stockText() then answer
// synchronously. If the file hasn't loaded or failed to load they return null and ''.
// Only today's fleets are listed: for an earlier year you get those of them already running
// then (or null), never the trains they replaced.

let data = null;
let loading = null;

/** Fetch data/stock.json once. Resolves to the data, or null if it couldn't be loaded. */
export async function loadStock() {
  if (data) return data;
  if (!loading) {
    loading = fetch(new URL('../data/stock.json', import.meta.url))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        data = d && d.lines && d.types ? d : null;
        if (!data) loading = null;   // let a later call try again
        return data;
      })
      .catch(() => { loading = null; return null; });
  }
  return loading;
}

const asOfYear = () => parseInt(data.asOf, 10) || 2026;
const uniq = (a) => [...new Set(a.filter((x) => x != null && x !== ''))];
const same = (a) => (a.length && a.every((x) => x != null && x === a[0]) ? a[0] : null);

/** A line's fleets with their type details filled in. Follows 'see' for historic ids. */
function lineFleets(lineId, seen = new Set()) {
  const entry = data.lines[lineId];
  if (!entry || seen.has(lineId)) return [];
  seen.add(lineId);
  if (entry.see) {
    const byType = new Map();
    for (const id of entry.see) {
      for (const f of lineFleets(id, seen)) {
        const prev = byType.get(f.type);
        if (!prev) byType.set(f.type, { ...f, depots: [...f.depots] });
        else {
          if (f.introduced != null && (prev.introduced == null || f.introduced < prev.introduced)) prev.introduced = f.introduced;
          prev.depots = uniq([...prev.depots, ...f.depots]);
        }
      }
    }
    return [...byType.values()];
  }
  return (entry.fleets || []).map((f) => {
    const t = data.types[f.type] || {};
    const sources = uniq([...(t.sources || []), ...(entry.sources || [])]);
    return {
      type: f.type,
      name: t.name || f.type,
      short: t.short || t.name || f.type,
      aka: t.aka || null,
      cars: f.cars ?? null,
      formation: f.formation || null,
      introduced: f.introduced ?? null,
      firstService: f.firstService ?? null,
      status: f.status || 'in service',
      expected: f.expected || null,
      builder: t.builder || null,
      topSpeedKmh: t.topSpeedKmh ?? null,
      depots: entry.depots || [],
      note: f.note || t.note || null,
      source: sources[0] || null,
      sources,
    };
  });
}

const carsText = (f) => (f.cars ? `${f.cars} cars` : f.formation || '');

/**
 * What runs on a line in a given year: { name, cars, introduced, builder, note, source, ... }
 * or null. With more than one fleet, name is a combined label ("Class 378 and 710/3") and
 * fleets lists each one; cars and topSpeedKmh are null unless every fleet agrees.
 * Fields: line, via (ids followed for a historic line), name, cars, carsText, introduced (year
 * on this line; earliest if several), firstService, builder, topSpeedKmh, depots, note,
 * uncertain, operator, source, sources, fleets[], upcoming[] (trains still in testing).
 */
export function stockFor(lineId, year = 2026) {
  if (!data) return null;
  const entry = data.lines[lineId];
  if (!entry) return null;
  const y = Number.isFinite(Number(year)) ? Number(year) : asOfYear();
  const all = lineFleets(lineId);
  const now = y >= asOfYear();
  const running = all.filter((f) => f.status !== 'testing');
  const fleets = running.filter((f) => (f.introduced ?? asOfYear()) <= y);
  if (!fleets.length) return null;
  const upcoming = now ? all.filter((f) => f.status === 'testing') : [];
  const one = fleets.length === 1 ? fleets[0] : null;

  let cars = same(fleets.map((f) => f.cars));
  let cText = one ? carsText(one) : '';
  if (!one) {
    const n = fleets.map((f) => f.cars);
    if (n.every((c) => c)) {
      const lo = Math.min(...n), hi = Math.max(...n);
      cText = lo === hi ? `${lo} cars` : `${lo}–${hi} cars`;
    }
  }
  const known = fleets.map((f) => f.introduced).filter((v) => v != null);
  const sources = uniq([...(entry.sources || []), ...fleets.flatMap((f) => f.sources)]);
  const name = one ? one.name
    : entry.label && now && fleets.length === running.length ? entry.label
    : fleets.map((f) => f.short).join(' / ');

  return {
    line: lineId,
    via: entry.see ? [...entry.see] : null,
    name,
    cars,
    carsText: cText,
    introduced: known.length ? Math.min(...known) : null,
    firstService: one ? one.firstService : null,
    builder: uniq(fleets.map((f) => f.builder)).join(' / ') || null,
    topSpeedKmh: same(fleets.map((f) => f.topSpeedKmh)),
    depots: uniq(fleets.flatMap((f) => f.depots)),
    note: entry.note || (one && one.note) || null,
    uncertain: entry.uncertain || null,
    operator: entry.operator || null,
    source: sources[0] || null,
    sources,
    fleets,
    upcoming,
  };
}

/** One line of text for the train card, e.g. "2009 Stock · 8 cars · in service since 2009", or ''. */
export function stockText(lineId, year = 2026) {
  const s = stockFor(lineId, year);
  if (!s) return '';
  const parts = [s.name];
  if (s.carsText) parts.push(s.carsText);
  if (s.fleets.length === 1) {
    const since = s.firstService ?? s.introduced;
    if (since) parts.push(`in service since ${since}`);
  }
  for (const u of s.upcoming) parts.push(u.expected ? `new ${u.name} due ${u.expected}` : `new ${u.name} in testing`);
  return parts.join(' · ');
}
