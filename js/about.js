// About, sources and licences.

export const EXTERNAL_MAPS = [
  { title: "Today's Tube map (TfL)", url: 'https://tfl.gov.uk/maps/track/tube', note: 'personal use' },
  { title: "Beck's 1933 map and later maps: London Transport Museum collection", url: 'https://www.ltmuseum.co.uk/collections/collections-online' },
  { title: 'A history of the Tube map (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Tube_map' },
  { title: 'Buy historic map prints: London Transport Museum shop', url: 'https://shop.ltmuseum.co.uk/' },
  { title: 'Historic OS maps of London (National Library of Scotland)', url: 'https://maps.nls.uk/geo/explore/' },
];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function aboutHTML(net, maps) {
  const rows = maps.slice().sort((a, b) => a.year - b.year).map((m) =>
    `<tr><td>${m.year}</td><td>${esc(m.title)}${m.overlay ? ' <span title="Lined up on the live map">📍</span>' : ''}</td><td>${esc(m.credit)}</td><td>${esc(m.license)}${m.source ? ` · <a href="${m.source}" target="_blank" rel="noopener">source</a>` : ''}</td></tr>`).join('');
  return `
  <h2>Tube Time Machine</h2>
  <p>A personal, non-commercial project for exploring how London's underground railways grew, how they were mapped, and how deep they go.
  It is not affiliated with or endorsed by Transport for London.</p>

  <h3>Ways to explore</h3>
  <ul>
    <li><b>Map</b>: drag the timeline (or press ▶) to watch the network grow from 1863. Fade modern London in and out, lay historic maps over the top, or squeeze the geography into a diagram.</li>
    <li><b>3D depth</b>: orbit the tunnels in 3D, look at them from above or side-on, see through the ground, and cut London open.</li>
    <li><b>Map archive</b>: cross-fade or swipe between public-domain maps from 1867 onwards.</li>
    <li><b>The future</b>: past today, the timeline shows extensions being discussed, as dotted lines in the year their sources say they could open. Click one for its status and sources. These are proposals, not plans: the dates are estimates that often slip, and the routes are indicative.</li>
  </ul>

  <h3>Which maps can be used, and why</h3>
  <p>In the UK an anonymous work stays in copyright for 70 years after it was published, and a named author's work for 70 years after they died.</p>
  <ul>
    <li><b>Free to use here:</b> the maps in the archive below are out of copyright. Most are anonymous company maps from before 1955. <b>F. H. Stingemore</b> died in 1954, so his 1920s Underground maps became public domain in the UK on 1 January 2025. <b>MacDonald Gill</b> died in 1947, so the 'Wonderground' map is public domain. The 1946 Railway (London Plan) Committee map is Crown copyright, which has expired.</li>
    <li><b>Not free:</b> <b>Harry Beck</b>'s 1933 diagram and every Tube map since are still protected. Beck died in 1974, so his maps stay in copyright until the end of 2044, and TfL owns the current design and its trademarks. TfL says any use of its map needs a licence through its partner, Pindar Creative, <i>"no matter how you'd like to use it"</i>: <a href="https://tfl.gov.uk/info-for/business-and-advertisers/map-licensing" target="_blank" rel="noopener">TfL map licensing</a>. TfL's online map PDFs are for personal use only.</li>
    <li><b>Historic maps under licence:</b> the <a href="https://ltmuseum.co.uk/image-licensing" target="_blank" rel="noopener">London Transport Museum image licensing team</a> licenses historic map images, including Beck's, and the museum shop sells prints. The David Rumsey Map Collection shares many maps under CC BY-NC-SA.</li>
    <li><b>So instead:</b> the coloured network in this app is <b>drawn from scratch</b> from open data, with a hand-compiled history of every opening and closure. It is not a copy of any TfL map. The "diagram" slider is our own distortion of real geography, not Beck's design.</li>
    <li><b>Your own maps:</b> load a scan or licensed copy under <i>Add your own map</i>. It stays in your browser and is never uploaded.</li>
  </ul>

  <h3>Data</h3>
  <ul>
    <li>Track and station positions: Oliver O'Brien, <a href="https://github.com/oobrien/vis" target="_blank" rel="noopener">Tube Creature</a> data (CC BY-NC), derived from © OpenStreetMap contributors (ODbL).</li>
    <li>Opening, closure and line history: compiled for this project from Wikipedia, the London Transport Museum and Douglas Rose's <i>The London Underground: A Diagrammatic History</i>. Years only, with a few simplifications.</li>
    <li>Platform depths: Transport for London, Freedom of Information release FOI-0493-2223 (platform and ground levels for every Underground station). Tunnel depths <b>between</b> stations are interpolated, so treat them as approximate. Elizabeth line depths are <b>estimates</b> (dashed). TfL has not published them.</li>
    <li>Other tunnels: the Thames Tunnel and its approaches, the DLR's tunnels to Bank, Greenwich and Woolwich Arsenal, and the Elizabeth line's tunnels at Heathrow and from Stepney Green towards Stratford are <b>rough estimates</b> (dashed): a few published depths, gradients and engineering figures, with tunnel mouths from © OpenStreetMap contributors, joined by straight lines. The DLR and Overground stations on these tunnels, and the Elizabeth line's Heathrow stations, are not given platform depths. The rest of the DLR and Overground is shown at street level, including the partly covered line from Shadwell to Whitechapel. The open stretches of the Elizabeth line to Abbey Wood (past Custom House, through Silvertown and beyond Plumstead) are at street level, with its tunnel mouths also from © OpenStreetMap contributors. Sources for each figure are listed in <code>tools/history.py</code>.</li>
    <li>Ground heights: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a>, using Environment Agency LIDAR (Open Government Licence) for London.</li>
    <li>Geology on the cut face is a <b>simplified illustration</b> of central London's layers (gravels, London Clay, Lambeth Group, Thanet Sand, Chalk). Real boundaries vary by tens of metres.</li>
    <li>Base maps: OpenFreeMap vector styles, © OpenMapTiles, © OpenStreetMap contributors. No key needed. The ground image in the 3D view is a render of the base map you have chosen, plus any overlay.</li>
    <li>Optional historic OS maps: National Library of Scotland, served by MapTiler. This is the only part that needs a key. Enter your own free non-commercial MapTiler key in the panel. It is stored only in your browser and sent only to MapTiler. If you host this site publicly, restrict the key's allowed origins in your MapTiler dashboard.</li>
    <li>River Thames outline: OS Open Data (OGL), via Tube Creature.</li>
    <li>Proposed extensions: checked for this project on 29 November 2026 from TfL, GOV.UK, council and Wikipedia pages, and news reports. Opening dates are as each source states them. Routes are indicative, drawn for this project, and not traced from any TfL map.</li>
  </ul>

  <h3>The archive</h3>
  <table><thead><tr><th>Year</th><th>Map</th><th>By</th><th>Licence</th></tr></thead><tbody>${rows}</tbody></table>
  <p class="note">📍 = lined up on the live map by hand from matching stations. Early maps were not drawn to scale, so expect some wobble.</p>
  ${document.documentElement.hasAttribute('data-demo') ? VISITS : ''}`;
}

// only on the hosted demo (deploy/), which counts visits for its usage page (js/demo.js, deploy/auth/stats.py)
const VISITS = `
  <h3>Visits</h3>
  <p>Whoever runs this site can see when it is used, for how long, roughly where from (town and country, worked out by Cloudflare from your connection) and on what kind of device. It sets no cookies, keeps no addresses and nothing that says who you are.</p>
  `;
