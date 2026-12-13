// Tube passport: a stamp book for every station and decade you visit, badges for trying things out,
// a handful of secrets to stumble on, and the odd nudge towards something you haven't tried yet.
//
// Everything is kept in this browser (hub.store 'passport', saved a second after a change) and can be
// moved to another device as a short code. Listeners do O(1) work; the only timers run while a pop,
// a nudge or a short check is pending, so nothing ticks over while the app sits idle.

const KEY = 'passport';
const DAY = 864e5;
const today = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / DAY);   // a local day number
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const longDate = (d) => new Date(d * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const stampDate = (d) => { const x = new Date(d * DAY); return `${x.getUTCDate()}·${ROMAN[x.getUTCMonth()]}·${String(x.getUTCFullYear()).slice(2)}`; };
const hash = (s) => { let h = 7; for (let k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) | 0; return Math.abs(h); };
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// The stamp book's chapters: today's lines, with the companies that became them folded in.
const CHAPTERS = [
  ['bakerloo', 'Bakerloo', ['bakerloo']],
  ['central', 'Central', ['central']],
  ['circle', 'Circle', ['circle']],
  ['district', 'District', ['district']],
  ['hammersmith', 'Hammersmith & City', ['hammersmith']],
  ['jubilee', 'Jubilee', ['jubilee']],
  ['metropolitan', 'Metropolitan', ['metropolitan']],
  ['northern', 'Northern', ['northern', 'csl', 'ccehr', 'gncr']],
  ['piccadilly', 'Piccadilly', ['piccadilly']],
  ['victoria', 'Victoria', ['victoria']],
  ['waterloo', 'Waterloo & City', ['waterloo']],
  ['elizabeth', 'Elizabeth', ['elizabeth', 'tflrail']],
  ['overground', 'Overground', ['overground', 'eastlondon', 'lioness', 'mildmay', 'windrush', 'weaver', 'suffragette', 'liberty']],
  ['dlr', 'DLR', ['dlr']],
];
const DECADES = [];
for (let y = 1860; y <= 2020; y += 10) DECADES.push(String(y));
DECADES.push('f');   // the future: anything after today

const CATS = {
  stations: ['Collecting', '#b5442c'],
  time: ['Time travel', '#6b4fa0'],
  views: ['Ways of seeing', '#1f6f8b'],
  live: ['Live trains', '#2f8a4e'],
  play: ['Games & journeys', '#b9770e'],
  habits: ['Habits', '#3b4c86'],
  secret: ['Secrets', '#8a2846'],
};

// Glyphs drawn on a 24 × 24 grid, in white on the badge's enamel (class "f" is filled, the rest stroked).
const num = (t) => `<text x="12" y="16.3" text-anchor="middle" class="f pp-num">${t}</text>`;
const GLYPHS = {
  stamp: '<path d="M9 3h6v4.5a2.5 2.5 0 0 1-1.5 2.3V13H19v4H5v-4h5.5V9.8A2.5 2.5 0 0 1 9 7.5z"/><path d="M5 20.5h14"/>',
  n10: num('10'), n50: num('50'),
  drain: '<path d="M5 12h14"/><circle cx="4.8" cy="12" r="2.6" class="f"/><circle cx="19.2" cy="12" r="2.6" class="f"/>',
  ends: '<path d="M3.5 12h17M3.5 7v10M20.5 7v10"/><circle cx="9" cy="12" r="1.7" class="f"/><circle cx="15" cy="12" r="1.7" class="f"/>',
  change: '<rect x="8" y="4.5" width="8" height="15" rx="4"/><path d="M2.5 9H8M16 9h5.5M2.5 15H8M16 15h5.5"/>',
  deep: '<path d="M3 5.5h18"/><path d="M12 5.5V17M7.8 12.8 12 17l4.2-4.2"/><path d="M5 20.5h14" opacity=".6"/>',
  tag: '<path d="M3 5.5h10.5l7.5 6.5-7.5 6.5H3z"/><circle cx="7.5" cy="12" r="1.6" class="f"/>',
  ghost: '<path d="M6 20.5V11a6 6 0 0 1 12 0v9.5l-2-1.7-2 1.7-2-1.7-2 1.7-2-1.7z"/><circle cx="10" cy="11" r="1.2" class="f"/><circle cx="14" cy="11" r="1.2" class="f"/>',
  umbrella: '<path d="M3 12.5a9 9 0 0 1 18 0z"/><path d="M12 12.5v6a2 2 0 0 1-4 0"/>',
  house: '<path d="M4 11.5 12 5l8 6.5V20H4z"/><path d="M10 20v-5h4v5M16 7.6V5h2v4.3"/>',
  hourglass: '<path d="M6.5 3h11M6.5 21h11"/><path d="M8 3c0 5 8 5.5 8 9s-8 4-8 9M16 3c0 5-8 5.5-8 9s8 4 8 9"/>',
  ball: '<circle cx="12" cy="10.5" r="6.5"/><path d="M7.5 21h9l-1.6-3.6H9.1z"/><path d="M9.3 9a3.2 3.2 0 0 1 2.7-2" />',
  loop: '<path d="M10 8.5v7l5.5-3.5z" class="f"/><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M18.2 3.2v3.7h-3.7"/>',
  cube: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  tunnel: '<path d="M3 20v-8a9 9 0 0 1 18 0v8"/><path d="M7.5 20v-7.5a4.5 4.5 0 0 1 9 0V20M3 20h18"/>',
  diagram: '<path d="M3 18h6l6-12h6"/><circle cx="9" cy="18" r="1.8" class="f"/><circle cx="15" cy="6" r="1.8" class="f"/>',
  scissors: '<circle cx="6" cy="7" r="2.6"/><circle cx="6" cy="17" r="2.6"/><path d="M8.2 8.5 20 18M8.2 15.5 20 6"/>',
  layers: '<path d="M12 3.5 21 8.5l-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  book: '<path d="M5 4.5h10.5A3.5 3.5 0 0 1 19 8v12H8.5A3.5 3.5 0 0 1 5 16.5z"/><path d="M5 16.5A3.5 3.5 0 0 1 8.5 13H19"/>',
  train: '<rect x="5" y="3" width="14" height="14" rx="3.5"/><path d="M5 10h14M9 21l1.5-4M15 21l-1.5-4"/><circle cx="9" cy="13.5" r="1.1" class="f"/><circle cx="15" cy="13.5" r="1.1" class="f"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  quiz: '<path d="M4 4.5h16v11h-9.5L5.5 19.5v-4H4z"/><path d="M10 8.3a2.1 2.1 0 1 1 3 1.9c-.6.3-1 .7-1 1.3"/><circle cx="12" cy="13.2" r=".9" class="f"/>',
  star: '<path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-2.9-5.4 2.9 1.1-6-4.5-4.2 6.1-.8z"/>',
  ticket: '<path d="M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4z"/><path d="M14.5 7.8v8.4" stroke-dasharray="1.4 2"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  steam: '<path d="M9 21v-6.5h6V21M7.5 14.5h9"/><circle cx="10.5" cy="8.6" r="2.7"/><circle cx="15.3" cy="6.2" r="2.1"/><circle cx="18.8" cy="3.6" r="1.3"/>',
  owl: '<path d="M5.5 4.5 8.4 7.6M18.5 4.5l-2.9 3.1"/><path d="M5 9.5C5 16.5 8.5 21 12 21s7-4.5 7-11.5C19 8 17 6.5 12 6.5S5 8 5 9.5z"/><circle cx="9.3" cy="11.3" r="2"/><circle cx="14.7" cy="11.3" r="2"/><path d="M11.2 14.6 12 16.2l.8-1.6z" class="f"/>',
  ret: '<path d="M4 8.5h14l-3.5-3.5M20 15.5H6l3.5 3.5"/>',
  gap: '<path d="M3 13.5h7v7H3zM14 13.5h7v7h-7z"/><path d="M3.5 9h17" stroke-dasharray="2.6 2"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4"/>',
  spin: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l-3.6 2.4"/><path d="M3.4 6.2 5.6 4M20.6 6.2 18.4 4"/>',
  flag: '<path d="M6 21V3.5"/><path d="M6 4h11l-2.2 4L17 12H6"/>',
  crescent: '<path d="M15.5 3.8A8.5 8.5 0 1 0 20.2 15 6.8 6.8 0 0 1 15.5 3.8z"/>',
  guide: '<path d="M12 21V3.5"/><path d="M12 5h7l2 2.5-2 2.5h-7zM12 11.5H5l-2 2.5 2 2.5h7z"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c-3 3.2-3 13.8 0 17M12 3.5c3 3.2 3 13.8 0 17"/>',
  chart: '<path d="M4 3.5V20h16.5"/><path d="M7.5 15.5l3.5-4.2 3 2.6 5.2-6.6"/><circle cx="19.2" cy="7.3" r="1.3" class="f"/>',
  cab: '<rect x="5" y="3" width="14" height="15.5" rx="3.6"/><path d="M7.4 5.8h9.2v4.6H7.4zM8 18.5 6.2 21.2M16 18.5l1.8 2.7"/><circle cx="8.7" cy="14.6" r="1.15" class="f"/><circle cx="15.3" cy="14.6" r="1.15" class="f"/>',
  route: '<path d="M4 19.5c4.5 0 3.5-7.5 8-7.5s3.5-7.5 8-7.5"/><circle cx="4" cy="19.5" r="1.9" class="f"/><circle cx="12" cy="12" r="1.9" class="f"/><circle cx="20" cy="4.5" r="1.9" class="f"/>',
  daily: '<path d="M5 4.5h14v16H5z"/><path d="M5 8.5h14M9 2.8v3.4M15 2.8v3.4"/><circle cx="12" cy="14.6" r="3"/><circle cx="12" cy="14.6" r="1.1" class="f"/>',
  postcard: '<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><path d="M12.5 8v8M5 10h5M5 13h5M14.8 15.5h4.2"/><rect x="15" y="7.6" width="4" height="4.6" rx=".5"/>',
  pen: '<path d="M4.5 19.5l1-4.2L16 4.8l3.2 3.2L8.7 18.5z"/><path d="M14 6.8l3.2 3.2"/><path d="M3 21.5h18" opacity=".6"/>',
  clapper: '<path d="M3.5 10.5h17v9.5h-17z"/><path d="M3.5 10.5 4.6 6l15.3-2.2.6 3.9-17 2.8"/><path d="M8.6 5.4l1.9 4.1M13.6 4.7l1.9 4.1"/>',
  swipe: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M12 2.5v19"/><path d="M9 12H5.6m0 0 1.6-1.6M5.6 12l1.6 1.6M15 12h3.4m0 0-1.6-1.6m1.6 1.6-1.6 1.6"/>',
  reel: '<rect x="3" y="5" width="18" height="12.5" rx="2.2"/><path d="M10.2 8.6v5.3l4.6-2.65z" class="f"/><path d="M8.5 21h7M12 17.5V21"/>',
  pin: '<path d="M12 21.2s-6.8-6.4-6.8-11.4a6.8 6.8 0 0 1 13.6 0c0 5-6.8 11.4-6.8 11.4z"/><circle cx="12" cy="9.8" r="2.4"/>',
  stock: '<path d="M1.5 16.5v-5C1.5 8.6 3.6 7 6.5 7h11c2.9 0 5 1.6 5 4.5v5z"/><path d="M4.4 9.8h2.4v2.5H4.4zM9 9.8h2.4v2.5H9zM13.6 9.8H16v2.5h-2.4zM18.2 9.8h2.4v2.5h-2.4z"/><path d="M1 20.6h22"/><circle cx="4.8" cy="18.5" r="1.15" class="f"/><circle cx="7.9" cy="18.5" r="1.15" class="f"/><circle cx="16.1" cy="18.5" r="1.15" class="f"/><circle cx="19.2" cy="18.5" r="1.15" class="f"/>',
  board: '<rect x="2.5" y="6.5" width="19" height="10" rx="1.6"/><path d="M6 10h.01M8.4 10h.01M10.8 10h.01M13.2 10h.01M6 13.2h.01M8.4 13.2h.01M10.8 13.2h.01M13.2 13.2h.01M15.6 13.2h.01M18 13.2h.01"/><path d="M7 3v3.5M17 3v3.5"/>',
  due: '<rect x="2.5" y="8" width="13" height="9" rx="1.5"/><path d="M5.5 12.5h7"/><path d="M18.5 9.5a4 4 0 0 1 0 6M20.8 7.2a7.2 7.2 0 0 1 0 10.6"/>',
  season: '<rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><text x="12" y="18.8" text-anchor="middle" class="f pp-num">7</text>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.6"/><circle cx="12" cy="12" r="1.6" class="f"/>',
  rank: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10.2h6.5M7 13.8h10"/>',
};

// The badges. test(c) runs on the passport's counts (see ctx()); the rest are earned the moment they happen.
const BADGES = [
  { id: 'first-stamp', cat: 'stations', g: 'stamp', name: 'First Stamp', rule: 'Look at your first station.', test: (c) => c.nS >= 1 },
  { id: 'pocket-map', cat: 'stations', g: 'n10', name: 'Pocket Map', rule: 'Collect 10 station stamps.', goal: 10, prog: (c) => c.nS, test: (c) => c.nS >= 10 },
  { id: 'half-century', cat: 'stations', g: 'n50', name: 'Half Century', rule: 'Collect 50 station stamps.', goal: 50, prog: (c) => c.nS, test: (c) => c.nS >= 50 },
  { id: 'the-drain', cat: 'stations', g: 'drain', name: 'The Drain', rule: 'Collect both stations on the shortest line.', goal: 2, prog: (c) => c.chN('waterloo'), test: (c) => c.full.has('waterloo') },
  { id: 'end-to-end', cat: 'stations', g: 'ends', name: 'End to End', rule: 'Collect every station on one whole line (the shortest one doesn’t count).',
    test: (c) => [...c.full].some((id) => id !== 'waterloo' && id !== 'ghosts') },
  { id: 'change-here', cat: 'stations', g: 'change', name: 'Change Here', rule: 'Look at a station where five or more lines meet.' },
  { id: 'clay', cat: 'stations', g: 'deep', name: 'Down Among the Clay', rule: 'Find the station with the deepest platforms, over 50 m below the street.' },
  { id: 'alias', cat: 'stations', g: 'tag', name: 'Alias', rule: 'Look at a station in a year when it went by another name.' },
  { id: 'ghost-hunter', cat: 'stations', g: 'ghost', name: 'Ghost Hunter', rule: 'Visit 5 closed stations.', goal: 5, prog: (c) => c.nG, test: (c) => c.nG >= 5 },
  { id: 'lost-property', cat: 'stations', g: 'umbrella', name: 'Lost Property', rule: 'Visit every stop on the ghost-station tour.',
    goal: (c) => c.tourN, prog: (c) => c.tourGot, test: (c) => c.tourN > 0 && c.tourGot >= c.tourN },
  { id: 'metro-land', cat: 'stations', g: 'house', name: 'Metro-land', rule: 'Look at 3 Metropolitan stations with the clock set to the 1920s or 30s.',
    goal: 3, prog: (c) => c.nML, test: (c) => c.nML >= 3 },

  { id: 'decadent', cat: 'time', g: 'hourglass', name: 'Decadent', rule: 'Visit every decade from the 1860s to the 2020s.', goal: 17, prog: (c) => c.nD, test: (c) => c.nD >= 17 },
  { id: 'crystal-ball', cat: 'time', g: 'ball', name: 'Crystal Ball', rule: 'Travel to 2040 to see what might be built.' },
  { id: 'long-way', cat: 'time', g: 'loop', name: 'The Long Way Round', rule: 'Watch every year from 1863 to today in one unbroken play.' },

  { id: 'deep-level', cat: 'views', g: 'cube', name: 'Deep Level', rule: 'Open the 3D depth view.' },
  { id: 'tunnel-vision', cat: 'views', g: 'tunnel', name: 'Tunnel Vision', rule: 'Explore 3 different places in 3D.', goal: 3, prog: (c) => c.nA, test: (c) => c.nA >= 3 },
  { id: 'becks', cat: 'views', g: 'diagram', name: 'Beck’s Apprentice', rule: 'Slide the map all the way from geography to diagram.' },
  { id: 'cut-cover', cat: 'views', g: 'scissors', name: 'Cut and Cover', rule: 'Slice through the ground and see the tunnels in cross-section.' },
  { id: 'tracing', cat: 'views', g: 'layers', name: 'Tracing Paper', rule: 'See a historic map laid over modern London.' },
  { id: 'archivist', cat: 'views', g: 'book', name: 'Archivist', rule: 'Look at 5 maps in the map archive.', goal: 5, prog: (c) => c.nM, test: (c) => c.nM >= 5 },
  { id: 'ghost-stories', cat: 'views', g: 'reel', name: 'Ghost Stories', rule: 'Watch 3 films of ghost stations in Ghost View.', goal: 3, prog: (c) => c.nGV, test: (c) => c.nGV >= 3 },
  { id: 'location-scout', cat: 'views', g: 'pin', name: 'Location Scout', rule: 'Watch Ghost View films of 10 different places.', goal: 10, prog: (c) => c.nGP, test: (c) => c.nGP >= 10 },
  { id: 'stock-take', cat: 'views', g: 'stock', name: 'Stock Take', rule: 'Inspect 6 different trains in the rolling stock gallery.', goal: 6, prog: (c) => c.nSV, test: (c) => c.nSV >= 6 },
  { id: 'tour-guide', cat: 'views', g: 'guide', name: 'Tour Guide', rule: 'Watch a story tour to the end.', test: (c) => c.nTF >= 1 },
  { id: 'grand-tour', cat: 'views', g: 'globe', name: 'Grand Tour', rule: 'Watch every story tour to the end.',
    goal: (c) => c.toursN, prog: (c) => c.toursGot, test: (c) => c.toursN > 0 && c.toursGot >= c.toursN },
  { id: 'number-cruncher', cat: 'views', g: 'chart', name: 'Number Cruncher', rule: 'Follow 5 different records from Records & stats to the map.',
    goal: 5, prog: (c) => c.nRC, test: (c) => c.nRC >= 5 },
  { id: 'drivers-cab', cat: 'views', g: 'cab', name: "Driver's Cab", rule: 'Ride a line to the end of the line in the 3D cab ride.', test: (c) => c.nCR >= 1 },
  { id: 'route-knowledge', cat: 'views', g: 'route', name: 'Route Knowledge', rule: 'Ride 5 different lines to the end in the 3D cab ride.',
    goal: 5, prog: (c) => c.nCR, test: (c) => c.nCR >= 5 },
  { id: 'wish-you-were-here', cat: 'views', g: 'postcard', name: 'Wish You Were Here', rule: 'Save or share a postcard from the past.', test: (c) => c.nPC >= 1 },
  { id: 'deltiologist', cat: 'views', g: 'postcard', name: 'Deltiologist', rule: 'Make postcards from 5 different eras.', goal: 5, prog: (c) => c.nPC, test: (c) => c.nPC >= 5 },
  { id: 'then-and-now', cat: 'views', g: 'swipe', name: 'Then & Now', rule: 'Compare two years side by side with the Then & now swipe.', test: (c) => c.nCV >= 1 },
  { id: 'century-apart', cat: 'views', g: 'swipe', name: 'A Century Apart', rule: 'Compare two years at least 100 years apart.', test: (c) => c.cg >= 100 },
  { id: 'drawing-board', cat: 'play', g: 'pen', name: 'On the Drawing Board', rule: 'Build and save a line of your own.', test: (c) => c.yn >= 1 },
  { id: 'joined-up', cat: 'play', g: 'pen', name: 'Joined-Up Thinking', rule: 'Save a line of your own with 5 or more interchange stops.', test: (c) => c.yi >= 5 },
  { id: 'moving-pictures', cat: 'views', g: 'clapper', name: 'Moving Pictures', rule: 'Save or share a time-lapse video.', test: (c) => c.nTL >= 1 },
  { id: 'long-exposure', cat: 'views', g: 'clapper', name: 'The Long Exposure', rule: 'Make a time-lapse that runs all the way from 1863 to today.', test: (c) => c.tlFull },
  { id: 'daily-stop', cat: 'habits', g: 'daily', name: 'Daily Stop', rule: 'Open the Station of the day on its own day.', test: (c) => c.nSD >= 1 },
  { id: 'regular', cat: 'habits', g: 'daily', name: 'Regular', rule: 'Open the Station of the day on 7 different days.', goal: 7, prog: (c) => c.nSD, test: (c) => c.nSD >= 7 },
  { id: 'part-of-the-furniture', cat: 'habits', g: 'daily', name: 'Part of the Furniture', rule: 'Open the Station of the day on 30 different days.',
    goal: 30, prog: (c) => c.nSD, test: (c) => c.nSD >= 30 },

  { id: 'spotter', cat: 'live', g: 'train', name: 'Train Spotter', rule: 'Follow a live train across the map.' },
  { id: 'down-below', cat: 'live', g: 'eye', name: 'Down Below', rule: 'Ride along with a live train in the 3D view.' },
  { id: 'dot-matrix', cat: 'live', g: 'board', name: 'Dot Matrix', rule: 'Read the departure boards at 5 different stations.', goal: 5, prog: (c) => c.nBV, test: (c) => c.nBV >= 5 },
  { id: 'now-approaching', cat: 'live', g: 'due', name: 'Train Now Approaching', rule: 'Check a live departure board for the next train.' },

  { id: 'know-network', cat: 'play', g: 'quiz', name: 'Know Your Network', rule: 'Finish a round of the station-naming game.' },
  { id: 'full-marks', cat: 'play', g: 'star', name: 'Full Marks', rule: 'Name every station right in a round.' },
  { id: 'bon-voyage', cat: 'play', g: 'ticket', name: 'Bon Voyage', rule: 'Plan a journey with the time-travel journey planner.' },
  { id: 'time-traveller', cat: 'play', g: 'clock', name: 'Time Traveller', rule: 'Plan journeys on the 19th-, 20th- and 21st-century networks.',
    goal: 3, prog: (c) => c.nJC, test: (c) => c.nJC >= 3 },
  { id: 'steam-age', cat: 'play', g: 'steam', name: 'Steam Age', rule: 'Plan a journey before 1890, when every train underground was steam-hauled.' },
  { id: 'season-ticket', cat: 'play', g: 'season', name: 'Weekly Travelcard', rule: 'Play the daily quiz 7 days in a row.', goal: 7, prog: (c) => c.qk, test: (c) => c.qk >= 7 },
  { id: 'right-on-time', cat: 'play', g: 'target', name: 'Right on Time', rule: 'Score full marks in a round of Guess the Year: every year spot on.' },

  { id: 'night-owl', cat: 'habits', g: 'owl', name: 'Night Owl', rule: 'Explore the network after midnight.' },
  { id: 'return-ticket', cat: 'habits', g: 'ret', name: 'Return Ticket', rule: 'Come back on 3 different days.', goal: 3, prog: (c) => c.nDays, test: (c) => c.nDays >= 3 },

  { id: 'gap', cat: 'secret', secret: true, g: 'gap', name: 'Gap Minded', rule: 'You typed the famous words.', flavour: 'Consider it minded.',
    hint: 'Some words every Londoner knows by heart. Try typing them.' },
  { id: 'silent-film', cat: 'secret', secret: true, g: 'film', name: 'Silent Film', rule: 'You keyed in the old code.', flavour: 'Meanwhile, beneath London…',
    hint: 'Up, up, down, down… you know how it goes.' },
  { id: 'clockwatcher', cat: 'secret', secret: true, g: 'spin', name: 'Clockwatcher', rule: 'You wound up the clock in the corner.', flavour: 'Round and round the hands go.',
    hint: 'The clock in the corner keeps a secret. Be persistent.' },
  { id: 'opening-day', cat: 'secret', secret: true, g: 'flag', name: 'Opening Day', rule: 'You pressed play on 1863.', flavour: '10 January 1863: all aboard for Farringdon Street!',
    hint: 'Begin at the very beginning, then press play.' },
  { id: 'mornington', cat: 'secret', secret: true, g: 'crescent', name: 'Mornington Crescent!', rule: 'You made the winning move.', flavour: 'Well played. Nobody is quite sure of the rules either.',
    hint: 'Every panel-game fan knows the winning move.' },
];
const BY_ID = Object.fromEntries(BADGES.map((b) => [b.id, b]));

const RANKS = [
  [0, 'Day Tripper', 'Every great journey starts with a single stamp.'],
  [20, 'Off-Peak Wanderer', 'Pottering about while the trains are quiet.'],
  [60, 'Season Ticket', 'You know your way around now.'],
  [140, 'Platform Regular', 'The pigeons nod at you.'],
  [260, 'Line Walker', 'You could walk the tunnels blindfolded. Please don’t.'],
  [420, 'Network Legend', 'They should name a station after you.'],
];
const rankOf = (p) => { let r = 0; RANKS.forEach(([min], k) => { if (p >= min) r = k; }); return r; };

const KONAMI = ['arrowup', 'arrowup', 'arrowdown', 'arrowdown', 'arrowleft', 'arrowright', 'arrowleft', 'arrowright', 'b', 'a'];
const GAP_QUIPS = [
  'Between the train and the platform edge, and between 1863 and now.',
  'Thank you for minding it. The gap appreciates the attention.',
  'Also mind the 160-odd years between the first train and this one.',
];
const CONFETTI = ['#B36305', '#DC241F', '#FFD300', '#00782A', '#F3A9BB', '#A0A5A9', '#9B0058', '#1b1d22', '#003688', '#0098D4', '#95CDBA', '#6950A1', '#00A4A7', '#EE7C0E'];
const NUDGE_GAP = 4 * 60e3, NUDGE_MAX = 3;
const EMBLEM = '<path fill="currentColor" fill-rule="evenodd" d="M6 2H26A4 4 0 0 1 30 6V30H24V18A8 8 0 0 0 8 18V30H2V6A4 4 0 0 1 6 2ZM4.25 18A11.75 11.75 0 0 1 27.75 18H26.25A10.25 10.25 0 0 0 5.75 18Z"/>'
  + '<path d="M16 20.5V13.2M16 20.5H20.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="16" cy="20.5" r="2" fill="currentColor"/>';
const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="2.5" width="15" height="19" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/>'
  + '<path d="M9 13.6v-2.3a3 3 0 0 1 6 0v2.3M8.5 17.3h7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

/** The scalloped rim of a badge, on a 56 × 56 grid. */
const RIM = (() => {
  const n = 18, c = 28, r = 24.4, R = 29.2;
  let d = '';
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * 2 * Math.PI, a1 = ((k + 1) / n) * 2 * Math.PI, am = (a0 + a1) / 2;
    const p = (rad, a) => `${(c + rad * Math.cos(a)).toFixed(2)} ${(c + rad * Math.sin(a)).toFixed(2)}`;
    d += `${k ? 'L' : 'M'}${p(r, a0)}Q${p(R, am)} ${p(r, a1)}`;
  }
  return d + 'Z';
})();

/** Darker ink for pale line colours, so a stamp's name stays readable on the cream page. */
function inkOf(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#444';
  const v = parseInt(m[1], 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255;
  if ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.6) return '#' + m[1];
  const d = (x) => Math.round(x * 0.55).toString(16).padStart(2, '0');
  return `#${d(r)}${d(g)}${d(b)}`;
}

function medal(b, got) {
  const hidden = b.secret && !got;
  const glyph = hidden ? '<text x="12" y="17.6" text-anchor="middle" class="f pp-num pp-q">?</text>' : GLYPHS[b.g] || '';
  const fill = got ? CATS[b.cat][1] : 'var(--pp-locked)';
  return `<svg class="pp-medal${got ? ' is-got' : ''}" viewBox="0 0 56 56" aria-hidden="true" focusable="false"><path class="pp-rim" d="${RIM}"/>`
    + `<circle cx="28" cy="28" r="20.6" fill="${fill}"/><circle class="pp-inner" cx="28" cy="28" r="17.8"/><g class="pp-glyph" transform="translate(16 16)">${glyph}</g></svg>`;
}

export default function setup(hub) {
  hub.css('css/features/passport.css');
  const app = hub.app, net = app.net, S = net.stations;
  const $ = (s, r = document) => r.querySelector(s);
  const root = () => document.getElementById('app') || document.body;
  const ALL = new Set(Object.keys(net.lines).map((id) => net.group(id)));

  // ---------------------------------------------------------------- the stations, worked out once
  const indexById = new Map(S.map((s, i) => [s.id, i]));
  const closed = S.map((s) => Object.values(s.o).every((ivs) => ivs.every(([, b]) => b != null)));
  const chapters = CHAPTERS.map(([id, name, ids]) => ({
    id, name, color: net.color(ids[0]), members: S.flatMap((s, i) => (ids.some((k) => k in s.o) ? [i] : [])),
  }));
  chapters.push({ id: 'ghosts', name: 'Ghost stations', color: '#8a909b', ghost: true, members: S.flatMap((s, i) => (closed[i] ? [i] : [])) });
  const chIndex = Object.fromEntries(chapters.map((c, k) => [c.id, k]));
  const chOf = S.map(() => []);
  chapters.forEach((c, k) => c.members.forEach((i) => chOf[i].push(k)));
  const primaryColor = (i) => net.color(Object.keys(S[i].o).sort((a, b) => (net.order[a] ?? 99) - (net.order[b] ?? 99))[0]);
  const stationIdx = (name) => S.findIndex((s) => s.n === name);
  let tourCache = null;
  /** The ghost-station tour's stops, as station indices (from the tour in the side panel). */
  function tour() {
    if (tourCache) return tourCache;
    let labels = [];
    try { labels = window.__tt?.ghosts?.tour?.() || []; } catch {}
    if (!labels.length) return [];
    tourCache = labels.map((l) => {
      let best = -1, len = 0;
      S.forEach((s, i) => { if (closed[i] && l.startsWith(s.n) && s.n.length > len) { best = i; len = s.n.length; } });
      return best;
    }).filter((i) => i >= 0);
    return tourCache;
  }

  // ---------------------------------------------------------------- storage
  // gv / gp: Ghost View films and the places they show; sv: trains in the stock gallery; bv: stations whose
  // departure board was read; qk: the longest daily-quiz streak seen; tf: story tours watched to the end;
  // rc: records followed from Records & stats; cr: lines ridden to the end in the cab ride; sd: Station of the day
  // numbers opened on their own day; pc: postcard eras saved or shared; cv: Then & now year pairs; cg: widest gap compared;
  // yn / yi: lines of your own saved, and the most interchanges on one; tl: time-lapse year spans saved or shared
  const fresh = () => ({ v: 1, since: today(), s: {}, d: {}, b: {}, m: [], a: [], ml: [], jc: [], jn: 0, gn: 0, days: [], rk: 0, nud: [], nudAt: 0, tab: 'badges',
    gv: [], gp: [], sv: [], bv: [], qk: 0, tf: [], rc: [], cr: [], sd: [], pc: [], cv: [], cg: 0, yn: 0, yi: 0, tl: [] });
  let data = fresh();
  merge(hub.store.get(KEY, null), true);
  const counts = { nS: 0, nG: 0, ch: chapters.map(() => 0) };
  recount();

  /** Adds another passport into this one (a stored one, or one brought from another device). */
  function merge(x, own) {
    if (!x || typeof x !== 'object') return;
    const obj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
    const day = (v) => (Number.isFinite(v) && v > 0 && v < 1e6 ? Math.floor(v) : 0);
    const add = (into, k, v) => { if (v) into[k] = into[k] ? Math.min(into[k], v) : v; };
    for (const [id, v] of Object.entries(obj(x.s))) if (indexById.has(id)) add(data.s, id, day(v));
    for (const [k, v] of Object.entries(obj(x.d))) if (DECADES.includes(k)) add(data.d, k, day(v));
    for (const [id, v] of Object.entries(obj(x.b))) if (BY_ID[id]) add(data.b, id, day(v));
    const list = (k, ok, cap) => { if (Array.isArray(x[k])) data[k] = [...new Set([...data[k], ...x[k].filter(ok)])].slice(-cap); };
    const str = (v) => typeof v === 'string' && v.length < 80;
    list('m', str, 60); list('a', str, 12); list('ml', (v) => indexById.has(v), 60);
    list('jc', (v) => v === 19 || v === 20 || v === 21, 3); list('days', (v) => day(v) === v, 30);
    list('gv', str, 60); list('gp', str, 60); list('sv', str, 60); list('bv', str, 60); list('tf', str, 60); list('rc', str, 60); list('cr', str, 60);
    list('sd', (v) => Number.isInteger(v) && v > 0 && v < 1e6, 60); list('pc', str, 20); list('cv', str, 60); list('tl', str, 20);
    data.days.sort((a, b) => a - b);
    for (const k of ['jn', 'gn', 'qk', 'cg', 'yn', 'yi']) if (Number.isFinite(x[k])) data[k] = Math.max(data[k], Math.min(1e6, Math.floor(x[k])));
    if (day(x.since)) data.since = Math.min(data.since, day(x.since));
    if (own) {   // things that only matter on this device
      if (Number.isInteger(x.rk) && x.rk >= 0 && x.rk < RANKS.length) data.rk = x.rk;
      if (Array.isArray(x.nud)) data.nud = x.nud.filter((v) => typeof v === 'string').slice(-5);
      if (Number.isFinite(x.nudAt)) data.nudAt = x.nudAt;
      if (['badges', 'stations', 'decades'].includes(x.tab)) data.tab = x.tab;
    }
  }
  function recount() {
    counts.nS = 0; counts.nG = 0; counts.ch = chapters.map(() => 0);
    for (const id of Object.keys(data.s)) {
      const i = indexById.get(id);
      counts.nS++; if (closed[i]) counts.nG++;
      for (const k of chOf[i]) counts.ch[k]++;
    }
  }
  let saveT = 0;
  const write = () => { saveT = 0; hub.store.set(KEY, data); };
  function save(now) { clearTimeout(saveT); if (now) write(); else saveT = setTimeout(write, 1000); }
  const flush = () => { if (saveT) { clearTimeout(saveT); write(); } };
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  const portable = () => {
    const { v, since, s, d, b, m, a, ml, jc, jn, gn, days, gv, gp, sv, bv, qk, tf, rc, cr, sd, pc, cv, cg, yn, yi, tl } = data;
    return { app: 'tube-time-machine-passport', v, since, s, d, b, m, a, ml, jc, jn, gn, days, gv, gp, sv, bv, qk, tf, rc, cr, sd, pc, cv, cg, yn, yi, tl };
  };

  // ---------------------------------------------------------------- counting and earning
  const nBadges = () => BADGES.reduce((n, b) => n + (data.b[b.id] ? 1 : 0), 0);
  const points = () => counts.nS + 2 * Object.keys(data.d).length + BADGES.reduce((n, b) => n + (data.b[b.id] ? (b.secret ? 15 : 10) : 0), 0);
  function ctx() {
    const t = tour();
    let tours = [];   // the story tours there are (js/features/tours.js)
    try { tours = window.__tt?.tours?.ids?.() || []; } catch {}
    return {
      nS: counts.nS, nG: counts.nG, chN: (id) => counts.ch[chIndex[id]],
      full: new Set(chapters.filter((c, k) => c.members.length && counts.ch[k] >= c.members.length).map((c) => c.id)),
      tourN: t.length, tourGot: t.filter((i) => data.s[S[i].id]).length,
      nML: data.ml.length, nD: Object.keys(data.d).filter((k) => k !== 'f').length, nM: data.m.length, nA: data.a.length,
      nJC: data.jc.length, nDays: data.days.length,
      nGV: data.gv.length, nGP: data.gp.length, nSV: data.sv.length, nBV: data.bv.length, qk: data.qk,
      nTF: data.tf.length, toursN: tours.length, toursGot: tours.filter((id) => data.tf.includes(id)).length,
      nRC: data.rc.length, nCR: data.cr.length,
      nSD: data.sd.length, nPC: data.pc.length, nCV: data.cv.length, cg: data.cg,
      yn: data.yn, yi: data.yi, nTL: data.tl.length,
      tlFull: data.tl.some((k) => { const [a, b] = k.split('-').map(Number); return a <= app.YEAR_MIN && b >= app.YEAR_MAX; }),
    };
  }
  function evaluate(opts) {
    const c = ctx();
    for (const b of BADGES) if (!data.b[b.id] && b.test?.(c)) earn(b.id, opts);
    checkRank(opts);
  }
  function earn(id, { quiet } = {}) {
    if (data.b[id] || !BY_ID[id]) return;
    data.b[id] = today();
    save();
    if (!quiet) enqueue({ type: 'badge', id });
    checkRank({ quiet });
    refreshSoon();
  }
  function checkRank({ quiet } = {}) {
    const r = rankOf(points());
    if (r <= data.rk) return;
    data.rk = r; save();
    if (!quiet) enqueue({ type: 'rank', r });
  }
  function addTo(key, v, cap = 60) {
    if (!v || data[key].includes(v)) return;
    data[key].push(v);
    if (data[key].length > cap) data[key].shift();
    save(); evaluate(); refreshSoon();
  }

  // ---------------------------------------------------------------- what the app tells us
  let fresh1 = null;   // the station just stamped, for the station card's "Stamped!"
  hub.on('station', ({ i }) => {
    if (!S[i]) return;
    const id = S[i].id;
    if (!data.s[id]) {
      data.s[id] = today();
      counts.nS++; if (closed[i]) counts.nG++;
      for (const k of chOf[i]) counts.ch[k]++;
      fresh1 = { i, t: Date.now(), drawn: false };
      save(); evaluate(); refreshSoon();
    }
    // the search may jump the year to one when the station was open: look once it has
    setTimeout(() => stationChecks(i), 80);
  });
  function stationChecks(i) {
    const st = S[i], y = app.state.year;
    const lines = net.stationLines(st, y, ALL);
    if (lines.length >= 5) earn('change-here');
    if (st.g !== undefined && (st.pl || []).some(([, a, b, lv]) => a <= y && (b == null || y < b) && st.g - lv > 50)) earn('clay');
    if (net.stationName(st, y) !== st.n) earn('alias');
    if (y >= 1920 && y <= 1939 && lines.includes('metropolitan')) addTo('ml', st.id);
    if (st.n === 'Mornington Crescent') earn('mornington');
  }

  hub.on('station-card', ({ i, card }) => {
    const d = S[i] && data.s[S[i].id];
    if (!card || !d) return;
    const isFresh = fresh1 && fresh1.i === i && Date.now() - fresh1.t < 4000;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pp-cardstamp' + (isFresh && !fresh1.drawn ? ' is-new' : '');
    if (isFresh) fresh1.drawn = true;
    const col = primaryColor(i);
    b.style.setProperty('--c', col); b.style.setProperty('--k', inkOf(col));
    b.innerHTML = `<span>Passport</span><b>${isFresh ? 'Stamped!' : stampDate(d)}</b>`;
    b.title = `In your Tube passport since ${longDate(d)}. Open the passport.`;
    b.setAttribute('aria-label', `Stamped in your passport on ${longDate(d)}. Open the passport`);
    b.addEventListener('click', () => open('stations', { chapter: chapters[chOf[i][0]]?.id }));
    card.appendChild(b);
  });

  let lastYear = null, runFrom = 0, playBtn = null, woundBack = false;
  const isPlaying = () => {
    if (!playBtn?.isConnected) playBtn = document.getElementById('btn-play');
    return !!playBtn?.classList.contains('playing');
  };
  hub.on('render', ({ state }) => {
    const y = state.year;
    // a quiz round's year is a secret: no stamp, and no postmark naming the decade, until it's revealed. Nor do
    // years run through by the app count as visits (<html data-tt-sweep>: the quiz's reveal, a time-lapse being
    // recorded, a tour's years ticking over to its next stop)
    const { ttQuiz, ttSweep } = document.documentElement.dataset;
    if (y !== lastYear && ttQuiz !== 'round') { if (ttSweep === undefined) onYear(y, lastYear); lastYear = y; }
    if (state.morph >= 0.99 && !data.b.becks) earn('becks');
    if (state.mode === 'depth' && !data.b['deep-level']) earn('deep-level');
    scheduleCheck();
  });
  hub.on('mode', ({ mode }) => {
    if (mode === 'depth') {
      earn('deep-level');
      // already following a live train in 2D, then into 3D: the ride carries on down there
      if (!data.b['down-below']) { try { if (app.live?.status?.()?.following) earn('down-below'); } catch {} }
    }
    scheduleCheck();
  });
  function onYear(y, prev) {
    const k = y > app.YEAR_MAX ? 'f' : String(Math.floor(y / 10) * 10);
    if (DECADES.includes(k) && !data.d[k]) {
      data.d[k] = today();
      save(); postmark(k); evaluate(); refreshSoon();
    }
    if (y >= 2040) earn('crystal-ball');
    // pressing play from 1863, and watching right through to today without a break
    const playing = isPlaying();
    // (Play pressed on today goes back to 1863 by itself: that isn't pressing play on 1863)
    if (!playing) woundBack = false; else if (y === 1863) woundBack = true;
    if (playing && !woundBack && prev === 1863 && y === 1864) earn('opening-day');
    if (!playing) runFrom = 0;
    else if (y === 1863 || (y === 1864 && prev === 1863)) runFrom = 1863;
    else if (runFrom && prev !== null && y === prev + 1) { if (y >= app.YEAR_MAX) { runFrom = 0; earn('long-way'); } }
    else runFrom = 0;
  }

  // The clock has no event of its own: looked at a couple of seconds after the user does something.
  let checkT = 0;
  function scheduleCheck() { if (!checkT) checkT = setTimeout(clockCheck, 2000); }
  function clockCheck() {
    checkT = 0;
    if (new Date().getHours() < 5) earn('night-owl');
  }
  document.addEventListener('click', scheduleCheck, { capture: true, passive: true });
  document.addEventListener('change', scheduleCheck, { capture: true, passive: true });

  // other features
  let gameBusy = null;   // the id of the game being played (its sheet holds pops back until it closes or finishes)
  hub.on('feature-open', ({ id }) => { if (id === 'namegame') gameBusy = id; closeNudge(); });
  hub.on('game-started', ({ id }) => { gameBusy = typeof id === 'string' && id ? id : 'namegame'; });
  hub.on('game-finished', (d) => {
    gameBusy = null;
    if (d.id === 'quiz') {   // the guess-the-year quiz: {mode, score, total, streak}
      const k = Math.min(1e4, Math.floor(+d.streak || 0));
      if (k > data.qk) { data.qk = k; save(); }
      // only Guess the year (daily or free play): the other modes have no years to be spot on
      if ((d.mode === 'daily' || d.mode === 'free') && d.total > 0 && d.score >= d.total) earn('right-on-time');
      evaluate();
      return;
    }
    if (d.id && d.id !== 'namegame') return;
    data.gn++; save();
    earn('know-network');
    if (d.total > 0 && d.score >= d.total) earn('full-marks');
  });
  hub.on('journey-planned', (d) => {
    const y = +d.year;
    if (!Number.isFinite(y)) return;
    data.jn++;
    const c = y < 1900 ? 19 : y < 2000 ? 20 : 21;
    if (!data.jc.includes(c)) data.jc.push(c);
    save();
    earn('bon-voyage');
    if (y < 1890) earn('steam-age');
    evaluate();
  });
  // the app's own exact events (live.js, archive.js, main.js). 'overlay' fires on each change of old map while the
  // timeline plays, so its handler stays O(1): earn() returns at once when the badge is already in the passport
  hub.on('live-follow', ({ key, mode }) => { if (key) { earn('spotter'); if (mode === 'depth') earn('down-below'); } });
  hub.on('slice', () => earn('cut-cover'));
  hub.on('overlay', ({ id }) => { if (id) earn('tracing'); });
  hub.on('archive-map', ({ id, compare }) => { addTo('m', id); addTo('m', compare); });
  hub.on('area3d', ({ name }) => addTo('a', name, 12));
  // other features: Ghost View's films, the rolling stock gallery, departure boards
  const asKey = (v) => (v == null || v === '' ? '' : String(v).slice(0, 79));
  hub.on('ghost-video', ({ station, name, id }) => { addTo('gv', asKey(id)); addTo('gp', asKey(station ?? name)); });
  hub.on('stock-viewed', ({ id }) => addTo('sv', asKey(id)));
  hub.on('tour-finished', ({ id }) => addTo('tf', asKey(id)));
  // a nudge already up would sit on the tour's card, and on a phone so might a pop still showing
  hub.on('tour-started', () => { closeNudge(); if (onPhone() || innerHeight <= 500) closePop(); });
  hub.on('stats-viewed', ({ section, record }) => { if (section === 'records' && record) addTo('rc', asKey(record)); });
  hub.on('cab-ride', ({ line, finished }) => { if (finished) addTo('cr', asKey(line)); });
  hub.on('station-of-day', ({ day, today }) => { if (today && Number.isInteger(day) && day > 0) addTo('sd', day); });
  hub.on('postcard-made', ({ era }) => addTo('pc', asKey(era), 20));
  hub.on('compare-viewed', ({ then, now }) => {
    const a = Math.round(+then), b = Math.round(+now);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return;
    const gap = Math.abs(b - a);
    if (gap > data.cg) { data.cg = gap; save(); evaluate(); }
    addTo('cv', `${Math.min(a, b)}-${Math.max(a, b)}`);
  });
  hub.on('myline-saved', ({ interchanges }) => {
    data.yn = Math.min(1e6, data.yn + 1);
    const n = Math.round(+interchanges);
    if (Number.isFinite(n) && n > data.yi) data.yi = Math.min(999, n);
    save(); evaluate(); refreshSoon();
  });
  hub.on('timelapse-made', ({ from, to }) => {
    const a = Math.round(+from), b = Math.round(+to);
    if (Number.isFinite(a) && Number.isFinite(b)) addTo('tl', `${Math.min(a, b)}-${Math.max(a, b)}`, 20);
  });
  hub.on('board-viewed', ({ station, live }) => { if (live) earn('now-approaching'); addTo('bv', asKey(station)); });

  // ---------------------------------------------------------------- secrets
  let lastKey = -1e9, keys = [], typed = '';
  addEventListener('keydown', (e) => {
    lastKey = performance.now();
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) { typed = ''; keys = []; return; }
    const k = (e.key || '').toLowerCase();
    keys.push(k);
    if (keys.length > KONAMI.length) keys.shift();
    if (keys.length === KONAMI.length && keys.every((x, j) => x === KONAMI[j])) { keys = []; silentFilm(); }
    if (k.length !== 1) return;
    // space plays the timeline: while "mind the gap" is being typed, it's only a space
    if (k === ' ' && (typed.endsWith('mind') || typed.endsWith('mind the'))) e.preventDefault();
    typed = (typed + k).slice(-12);
    if (typed === 'mind the gap') { typed = ''; mindTheGap(); }
  }, true);

  let gapEl = null;
  function mindTheGap() {
    gapEl?.remove();
    const el = gapEl = document.createElement('div');
    el.className = 'pp-gap';
    el.setAttribute('role', 'status');
    el.innerHTML = `<b>Mind the gap</b><span>${esc(pick(GAP_QUIPS))}</span><i aria-hidden="true"></i>`;
    root().appendChild(el);
    setTimeout(() => { el.classList.add('is-out'); setTimeout(() => el.remove(), 400); }, 4800);
    earn('gap');
  }

  let film = null, filmT = 0;
  function silentFilm() {
    if (film) return endFilm();
    film = document.createElement('div');
    film.className = 'pp-film';
    film.setAttribute('aria-hidden', 'true');
    film.innerHTML = '<div class="pp-film-card"><small>— Chapter the First —</small><b>Meanwhile, beneath London…</b></div>';
    root().appendChild(film);
    root().classList.add('pp-silent');
    filmT = setTimeout(endFilm, 9000);
    earn('silent-film');
  }
  function endFilm() {
    clearTimeout(filmT);
    root().classList.remove('pp-silent');
    film?.remove(); film = null;
  }

  // the brand's clock: seven quick clicks wind it up (pointerdown, as quick taps on a phone can merge into fewer clicks)
  let clicks = 0, clickAt = 0;
  const brand = $('.brand-mark')?.closest('.brand') || $('.brand');
  brand?.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    const now = performance.now();
    clicks = now - clickAt < 1200 ? clicks + 1 : 1;
    clickAt = now;
    if (clicks < 7) return;
    clicks = 0;
    const mark = $('.brand-mark');
    if (mark && !reduced()) {
      mark.classList.remove('pp-spin');
      void mark.getBoundingClientRect();
      mark.classList.add('pp-spin');
      setTimeout(() => mark.classList.remove('pp-spin'), 2200);
    }
    earn('clockwatcher');
  });

  // a postmark thumps down by the year the first time a decade is visited
  let postEl = null, postT = 0;
  const quietUntil = Date.now() + 4000;   // nothing pops while the app is still settling in
  function postmark(k) {
    if (Date.now() < quietUntil) return;
    const yr = document.getElementById('year');
    const r = yr?.getBoundingClientRect();
    if (!r || !r.width) return;
    postEl?.remove(); clearTimeout(postT);
    const el = postEl = document.createElement('div');
    el.className = 'pp-postfly';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = `<span><small>Stamped</small><b>${k === 'f' ? 'Future' : k + 's'}</b></span>`;
    el.style.left = `${Math.round(Math.min(innerWidth - 90, r.left + Math.min(r.width, 130) - 8))}px`;
    el.style.top = `${Math.round(r.top - 46)}px`;
    document.body.appendChild(el);
    postT = setTimeout(() => { el.remove(); if (postEl === el) postEl = null; }, 1700);
  }

  // ---------------------------------------------------------------- unlock pops
  const queue = [];
  let popEl = null, popT = 0, pumpT = 0, hostEl = null;
  function host() {
    if (!hostEl?.isConnected) {
      hostEl = document.createElement('div');
      hostEl.className = 'pp-pops';
      hostEl.setAttribute('aria-live', 'polite');
      root().appendChild(hostEl);
    }
    return hostEl;
  }
  function enqueue(item) {
    queue.push(item);
    if (!pumpT && !popEl) pumpT = setTimeout(pump, Math.max(400, quietUntil - Date.now()));
  }
  const onPhone = () => innerWidth <= 760;
  // a phone's controls drawer takes the whole space above the timeline
  const drawerUp = () => onPhone() && !$('#app')?.classList.contains('panel-hidden');
  /** Not now: they're typing, playing a game, drawing a slice or choosing from a list. */
  function busy() {
    if (performance.now() - lastKey < 2500 || document.hidden) return true;
    // small screens have nowhere to put it beside the drawer, Ghost View or (on its side) a finished tour's card
    if (drawerUp() || ((onPhone() || innerHeight <= 500) && $('.gv-sheet'))) return true;
    if (innerHeight <= 500 && $('.tour-player')) return true;
    if (gameBusy) { if ($(`.hub-sheet[data-feature="${CSS.escape(gameBusy)}"]`)) return true; gameBusy = null; }
    if (document.documentElement.dataset.ttTour === 'on') return true;   // a story tour is playing (js/features/tours.js)
    if ($('.hub-sheet[data-busy]') || app.map2d?.slicing) return true;
    const drop = document.getElementById('search-drop');
    if (drop && !drop.hidden) return true;
    if (innerWidth <= 760 && $('#search.open')) return true;   // a phone's search box opens where the pops land
    const l = $('.hub-launch');
    return !!(l && !l.hidden);
  }
  function pump() {
    pumpT = 0;
    if (popEl || !queue.length) return;
    if (busy()) { pumpT = setTimeout(pump, 1200); return; }
    const item = queue.shift();
    // a flood (an import, say): show one, then sum up the rest
    if (queue.length > 2) {
      const n = queue.filter((q) => q.type === 'badge').length, rank = queue.filter((q) => q.type === 'rank').pop();
      queue.length = 0;
      if (n) queue.push({ type: 'many', n });
      if (rank) queue.push(rank);
    }
    showPop(item);
  }
  function showPop(item) {
    let med, kicker, title, text, cls = '';
    if (item.type === 'badge') {
      const b = BY_ID[item.id];
      med = medal(b, true); kicker = b.secret ? 'Secret found!' : 'Badge unlocked'; title = b.name; text = b.secret ? b.flavour : b.rule;
      if (b.secret) cls = ' is-secret';
    } else if (item.type === 'rank') {
      med = medal({ cat: 'secret', g: 'rank' }, true); kicker = 'New rank'; title = RANKS[item.r][1]; text = RANKS[item.r][2]; cls = ' is-rank';
    } else {
      med = medal({ cat: 'stations', g: 'stamp' }, true); kicker = 'And there’s more'; title = `${item.n} more badge${item.n > 1 ? 's' : ''}`; text = 'Open your passport to see them all.';
    }
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'pp-pop' + cls;
    el.innerHTML = `<span class="pp-pop-medal">${med}</span><span class="pp-pop-txt"><small>${kicker}</small><b>${esc(title)}</b><span>${esc(text)}</span></span><span class="pp-pop-go" aria-hidden="true">›</span>`;
    el.setAttribute('aria-label', `${kicker} ${title}. ${text} Open your passport.`);
    el.addEventListener('click', () => { closePop(); open('badges', { badge: item.id }); });
    el.addEventListener('pointerenter', () => clearTimeout(popT));
    el.addEventListener('pointerleave', () => { clearTimeout(popT); popT = setTimeout(closePop, 1800); });
    const prof = document.getElementById('profile');
    // up top when something already sits above the timeline: the cross-section profile, a tour's player, and on a
    // phone a bottom sheet or card ("up top" there is under the top bar and the search button: css)
    const low = onPhone() && !!$('.hub-sheet, .tour-player, #live-card:not([hidden]), #future-card:not([hidden])');
    host().classList.toggle('is-top', low || !!(prof && !prof.hidden) || !!document.documentElement.dataset.ttTour);
    if (onPhone()) closeNudge();   // they share the space there
    hostEl.appendChild(el);
    popEl = el;
    void el.getBoundingClientRect();
    el.classList.add('is-in');
    if (!reduced()) confetti(el, item.type === 'rank' ? 70 : 46);
    popT = setTimeout(closePop, 4800);
  }
  function closePop() {
    clearTimeout(popT);
    const el = popEl;
    if (!el) return;
    popEl = null;
    el.classList.remove('is-in');
    el.classList.add('is-out');
    setTimeout(() => el.remove(), reduced() ? 0 : 320);
    if (queue.length) pumpT = setTimeout(pump, 600);
    else maybeNudge();
  }
  // a phone's search results (and the keyboard) need the room: a pop gives way
  document.getElementById('search')?.addEventListener('focusin', () => { if (onPhone() || hostEl?.classList.contains('is-top')) closePop(); });
  // likewise for a sheet opened, or the controls drawer brought up, while one is showing
  hub.on('feature-open', () => { if (onPhone()) closePop(); });
  document.getElementById('btn-panel')?.addEventListener('click', () => { if (onPhone()) closePop(); });
  /** A one-second burst of confetti in the lines' colours, from the badge; the canvas goes once it's done. */
  function confetti(pop, n) {
    const W = 560, H = 420, dpr = Math.min(2, devicePixelRatio || 1);
    const c = document.createElement('canvas');
    c.className = 'pp-confetti';
    c.width = W * dpr; c.height = H * dpr;
    pop.parentNode.appendChild(c);
    const cr = c.getBoundingClientRect(), mr = pop.querySelector('.pp-pop-medal').getBoundingClientRect();
    const sx = cr.width ? W / cr.width : 1;
    const ox = (mr.left + mr.width / 2 - cr.left) * sx, oy = (mr.top + mr.height / 2 - cr.top) * sx;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    const parts = Array.from({ length: n }, () => {
      // mostly up and outwards, like a party popper
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, v = 6 + Math.random() * 7;
      return { x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: 4 + Math.random() * 4, h: 7 + Math.random() * 5,
        r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.5, c: pick(CONFETTI) };
    });
    let t0 = 0, last = 0;
    const frame = (t) => {
      if (!t0) t0 = last = t;
      const k = (t - t0) / 1000, dt = Math.min(3, (t - last) / 16.7);
      last = t;
      g.clearRect(0, 0, W, H);
      if (k > 1.05 || !c.isConnected) { c.remove(); return; }
      g.globalAlpha = Math.min(1, (1.05 - k) * 3);
      for (const p of parts) {
        p.vy += 0.32 * dt; p.vx *= 0.985; p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt;
        g.setTransform(dpr * Math.cos(p.r), dpr * Math.sin(p.r), -dpr * Math.sin(p.r), dpr * Math.cos(p.r), dpr * p.x, dpr * p.y);
        g.fillStyle = p.c;
        g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * (0.35 + 0.65 * Math.abs(Math.cos(p.r * 1.7))));
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- nudges: "have you tried…?"
  const feature = (re) => hub.features().find((f) => re.test(f.id));
  const openFeature = (f) => { hub.emit('feature-open', { id: f.id }); f.open(); };
  const toMap = () => (app.state.mode === 'map' ? null : app.setMode('map'));
  const showStation = (name, year) => {
    const i = stationIdx(name);
    if (i < 0) return;
    if (year) app.setYear(year);
    return Promise.resolve(toMap()).then(() => app.selectStation(i));
  };
  const NUDGES = {
    'deep-level': { text: 'Have you tried the 3D view? Dive under Hampstead and see how deep the tunnels really go.', go: () => app.setMode('depth') },
    becks: { text: 'Fancy a tidier map? Slide from geography to diagram, the trick Harry Beck pulled off in 1933.', label: 'Show me',
      go: () => { toMap(); const r = $('#rng-morph'); if (r) { r.value = r.max || 100; r.dispatchEvent(new Event('input', { bubbles: true })); } } },
    'ghost-hunter': { text: 'There are ghosts on the network. Pay a visit to Down Street, closed since 1932.',
      go: () => (window.__tt?.ghosts?.focus ? toMapThen(() => window.__tt.ghosts.focus('Down Street')) : showStation('Down Street')) },
    'crystal-ball': { text: 'Peek into the future: what might the network look like in 2040?', go: () => app.setYear(2040) },
    archivist: { text: 'Leaf through the map archive: real Underground maps, from 1867 onwards.', go: () => app.setMode('archive') },
    'cut-cover': { text: 'Slice through the ground under the Thames and see the tunnels in cross-section.',
      go: () => toMapThen(() => {
        const b = [...document.querySelectorAll('#slice-presets button')].find((x) => /thames/i.test(x.textContent));
        if (b) b.click(); else app.toast('Open the side panel and draw a slice through the ground.', 4000);
      }) },
    tracing: { text: 'Lay 1908’s map, the first joint “Underground” map, over modern London.',
      go: () => toMapThen(() => {
        const f = $('#opt-overlay-follow');
        if (f && !f.checked) { f.checked = true; f.dispatchEvent(new Event('change', { bubbles: true })); }
        app.setYear(1908);
      }) },
    'change-here': { text: 'Six lines meet at King’s Cross St. Pancras. Go and say hello.',
      go: () => showStation("King's Cross St. Pancras", app.state.year < 1970 || app.state.year > app.YEAR_MAX ? app.YEAR_MAX : 0) },
    clay: { text: 'Hampstead’s platforms are 59 m below the street, the deepest on the network. Take a look.', go: () => showStation('Hampstead') },   // as its card says
    'the-drain': { text: 'The shortest line has just two stations and a famous nickname. Can you collect both?', go: () => showStation('Waterloo') },
    'metro-land': { text: 'Set the clock to 1925 and wander out to Amersham, deep in Metro-land.', go: () => showStation('Amersham', 1925) },
    alias: { text: 'Plenty of stations have changed their names. Acton Town was Mill Hill Park until 1910: go and see.', go: () => showStation('Acton Town', 1900) },
    decadent: { text: () => `You’ve visited ${ctx().nD} of 17 decades. Press play from 1863 and watch the rest roll by.`, label: 'Play from 1863',
      go: () => { app.setYear(1863); setTimeout(() => document.getElementById('btn-play')?.click(), 250); } },
    spotter: { text: 'Switch on live trains in the side panel, then tap a train and follow it across London.', label: 'Show me',
      go: () => toMapThen(() => {
        const panel = $('#panel'), sec = $('#live-sec');
        if (panel?.classList.contains('collapsed')) $('#btn-panel')?.click();
        if (sec && !sec.classList.contains('is-open')) sec.querySelector('.acc-btn')?.click();   // the panel's accordion
        setTimeout(() => {
          sec?.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
          sec?.classList.add('pp-glow');
          setTimeout(() => sec?.classList.remove('pp-glow'), 2600);
        }, 150);
        app.toast('Switch on live trains, tap a train, then press Follow.', 5000);
      }) },
    'tunnel-vision': { text: 'In 3D, try somewhere new: Bank, King’s Cross or the Hampstead heights.', can: () => !!data.b['deep-level'],
      go: () => { app.setMode('depth'); app.toast('Pick an area in the side panel: Bank, King’s Cross, Hampstead…', 4500); } },
    'lost-property': { can: () => tour().length > 0 && counts.nG > 0,
      text: () => { const t = tour(), next = t.find((i) => !data.s[S[i].id]); return `The ghost-station tour has ${t.length} stops and you’ve seen ${t.length - t.filter((i) => !data.s[S[i].id]).length}.${next != null ? ` Next up: ${S[next].n}.` : ''}`; },
      go: () => { const next = tour().find((i) => !data.s[S[i].id]); if (next != null) toMapThen(() => window.__tt?.ghosts?.focus?.(S[next].n) ?? app.selectStation(next)); } },
    'know-network': { text: 'How many stations can you name? Try the naming game.', can: () => !!feature(/^namegame$|name.?game/), label: 'Play',
      go: () => openFeature(feature(/^namegame$|name.?game/)) },
    'bon-voyage': { text: 'Plan a journey on the 1900 network. How long did it take?', can: () => !!feature(/journey|planner/), label: 'Plan one',
      go: () => openFeature(feature(/journey|planner/)) },
    'ghost-stories': { text: 'Fancy a peek inside a ghost station? Ghost View has films of the platforms nobody uses any more.',
      can: () => !!feature(/^ghostview$/), label: 'Watch', go: () => openFeature(feature(/^ghostview$/)) },
    'stock-take': { text: 'Have a look round the rolling stock gallery: the trains that run under London, in 3D, to spin and compare.',
      can: () => !!feature(/^stockgallery$/), label: 'Have a look', go: () => openFeature(feature(/^stockgallery$/)) },
    'number-cruncher': { text: 'Which station is the deepest? Which one lasted barely two years? Records & stats has the answers.',
      can: () => !!feature(/^stats$/), label: 'Find out', go: () => openFeature(feature(/^stats$/)) },
    'drivers-cab': { text: "Take the driver's seat: ride any line through its tunnels in the 3D cab ride.",
      can: () => !!feature(/cab/), label: 'Ride', go: () => openFeature(feature(/cab/)) },
    'daily-stop': { text: 'There’s a new Station of the day every day: its names, its lines, and the year it opened.',
      can: () => !!feature(/^stationday$/), label: 'See today’s', go: () => openFeature(feature(/^stationday$/)) },
    'wish-you-were-here': { text: 'Send a postcard from the past: any year, any view, framed in the style of its day.',
      can: () => !!feature(/^postcard$/), label: 'Make one', go: () => openFeature(feature(/^postcard$/)) },
    'then-and-now': { text: 'Put two years side by side and drag between them with Then & now.',
      can: () => !!feature(/^compare$/), label: 'Compare', go: () => openFeature(feature(/^compare$/)) },
    'drawing-board': { text: 'Ever wanted a line of your own? Draw one on any year’s map, then share the link.',
      can: () => !!feature(/^myline$/), label: 'Draw one', go: () => openFeature(feature(/^myline$/)) },
    'moving-pictures': { text: 'Make a time-lapse: a short video of the network growing over your view, to save and share.',
      can: () => !!feature(/^timelapse$/), label: 'Make one', go: () => openFeature(feature(/^timelapse$/)) },
  };
  function toMapThen(fn) { return Promise.resolve(toMap()).then(fn); }
  const canNudge = (id) => { const n = NUDGES[id]; try { return !!n && (!n.can || n.can()); } catch { return false; } };
  const nudgeText = (id) => { const t = NUDGES[id].text; return typeof t === 'function' ? t() : t; };
  function runNudge(id) {
    hub.closeSheet();
    closeNudge();
    Promise.resolve().then(() => NUDGES[id].go()).catch((e) => console.error('[passport] nudge:', e));
  }

  let sessionNudges = 0, nudgeEl = null, nudgeT = 0, pending = null, waitT = 0;
  function maybeNudge(force) {
    if (!force) {
      if (sessionNudges >= NUDGE_MAX) return;
      if (Date.now() - data.nudAt < NUDGE_GAP) return;
      if (sessionNudges > 0 && Math.random() < 0.5) return;   // sometimes, not every time
    }
    const order = Object.keys(NUDGES).filter((id) => !data.b[id] && canNudge(id));
    let cands = order.filter((id) => !data.nud.includes(id));
    if (!cands.length) cands = order;
    if (!cands.length) return;
    const id = typeof force === 'string' && NUDGES[force] ? force : pick(cands.slice(0, 3));
    pending = { id, until: Date.now() + 60e3 };
    tryNudge();
  }
  function tryNudge() {
    waitT = 0;
    if (!pending) return;
    if (Date.now() > pending.until) { pending = null; return; }
    // never on top of something being read: a feature's sheet, a station, a cross-section, a train or a proposal
    if (popEl || busy() || $('.hub-sheet, .tour-player') || $('#search-card:not([hidden]), #profile:not([hidden]), #live-card:not([hidden]), #future-card:not([hidden])')) {
      waitT = setTimeout(tryNudge, 2500);
      return;
    }
    const { id } = pending;
    pending = null;
    showNudge(id);
  }
  function showNudge(id) {
    closeNudge();
    const b = BY_ID[id], n = NUDGES[id];
    const el = nudgeEl = document.createElement('aside');
    el.className = 'pp-nudge';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-label', 'A suggestion');
    el.innerHTML = `<span class="pp-nudge-stub">${medal(b, false)}</span><div class="pp-nudge-body"><small>Next stop? <em>${esc(b.name)} badge</em></small>`
      + `<p>${esc(nudgeText(id))}</p><div class="pp-nudge-acts"><button type="button" class="btn small primary" data-go>${esc(n.label || 'Take me there')}</button>`
      + '<button type="button" class="btn small" data-no>Not now</button></div></div>';
    el.querySelector('[data-go]').addEventListener('click', () => runNudge(id));
    el.querySelector('[data-no]').addEventListener('click', closeNudge);
    const later = () => { clearTimeout(nudgeT); nudgeT = setTimeout(closeNudge, 16000); };
    el.addEventListener('pointerenter', () => clearTimeout(nudgeT));
    el.addEventListener('pointerleave', later);
    el.addEventListener('focusin', () => clearTimeout(nudgeT));
    root().appendChild(el);
    void el.getBoundingClientRect();
    el.classList.add('is-in');
    later();
    sessionNudges++;
    data.nudAt = Date.now();
    data.nud = [...data.nud.filter((x) => x !== id), id].slice(-5);
    save();
  }
  function closeNudge() {
    clearTimeout(nudgeT);
    const el = nudgeEl;
    if (!el) return;
    nudgeEl = null;
    el.classList.remove('is-in');
    setTimeout(() => el.remove(), reduced() ? 0 : 260);
  }

  // ---------------------------------------------------------------- the passport sheet
  let sheet = null, tab = data.tab, refreshT = 0;
  const openCh = new Set();
  function open(which, opt = {}) {
    if (which) { tab = which; data.tab = which; save(); }
    if (opt.chapter) openCh.add(opt.chapter);
    closeNudge();
    if (app.state.mode === 'archive') app.setMode('map');   // sheets aren't shown over the archive
    sheet = hub.sheet({ id: 'passport', title: 'Tube passport', wide: true, onClose: () => { sheet = null; } });
    const s = sheet;
    s.el.classList.add('pp-sheet');
    s.body.innerHTML = '<div class="pp-head"></div><div class="pp-tabs" role="tablist" aria-label="Passport pages"></div><div class="pp-pane" role="tabpanel"></div>';
    drawFoot();
    s.el.addEventListener('click', onSheetClick);
    s.el.addEventListener('toggle', (e) => {
      const d = e.target.closest?.('details.pp-line');
      if (!d) return;
      if (d.open) { openCh.add(d.dataset.ch); fillChapter(d); } else openCh.delete(d.dataset.ch);
    }, true);
    drawAll();
    if (opt.badge) {
      const t = s.body.querySelector(`[data-badge="${opt.badge}"]`);
      if (t) { t.scrollIntoView({ block: 'center' }); t.classList.add('is-flash'); }
    }
    if (opt.chapter) s.body.querySelector(`details[data-ch="${opt.chapter}"]`)?.scrollIntoView({ block: 'start' });
  }
  function refreshSoon() {
    if (!sheet || refreshT) return;
    refreshT = setTimeout(() => {
      refreshT = 0;
      if (!sheet) return;
      const top = sheet.body.scrollTop;
      drawHead(); drawTabs();
      if (!sheet.body.querySelector('.pp-backup')) drawPane();
      sheet.body.scrollTop = top;
    }, 300);
  }
  const part = (c) => sheet.body.querySelector(c);
  function drawAll() { drawHead(); drawTabs(); drawPane(); }
  function drawHead() {
    const p = points(), r = rankOf(p), next = RANKS[r + 1];
    const frac = next ? (p - RANKS[r][0]) / (next[0] - RANKS[r][0]) : 1;
    part('.pp-head').innerHTML = `<div class="pp-cover"><svg class="pp-emblem" viewBox="0 0 32 32" aria-hidden="true">${EMBLEM}</svg>`
      + `<div class="pp-cover-txt"><small>Holder’s rank</small><b>${RANKS[r][1]}</b>`
      + `<span class="pp-meter" role="progressbar" aria-label="Progress to the next rank" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(frac * 100)}"><i style="transform:scaleX(${frac.toFixed(3)})"></i></span>`
      + `<span class="pp-next">${next ? `${next[0] - p} points to ${next[1]}` : 'Top of the network. Legendary.'}</span></div>`
      + `<div class="pp-points"><b>${p}</b><small>points</small></div></div>`;
  }
  function drawTabs() {
    const T = [['badges', 'badges', `${nBadges()}<small> / ${BADGES.length}</small>`], ['stations', 'stations', `${counts.nS}<small> / ${S.length}</small>`],
      ['decades', 'decades', `${Object.keys(data.d).length}<small> / ${DECADES.length}</small>`]];
    part('.pp-tabs').innerHTML = T.map(([id, label, n]) => `<button type="button" role="tab" id="pp-tab-${id}" aria-selected="${tab === id}" aria-controls="pp-pane" data-tab="${id}"><b>${n}</b><span>${label}</span></button>`).join('');
  }
  function drawPane() {
    const pane = part('.pp-pane');
    pane.id = 'pp-pane';
    pane.setAttribute('aria-labelledby', `pp-tab-${tab}`);
    if (tab === 'stations') drawStations(pane);
    else if (tab === 'decades') drawDecades(pane);
    else drawBadges(pane);
  }
  function drawFoot() {
    sheet.foot.hidden = false;
    sheet.foot.innerHTML = '<div class="pp-foot"><button type="button" class="pp-link" data-act="backup">Back up or move to another device…</button>'
      + '<button type="button" class="pp-link is-quiet" data-act="reset">Reset…</button></div>';
  }

  function drawBadges(pane) {
    const c = ctx();
    let h = '';
    for (const [cat, [label]] of Object.entries(CATS)) {
      const list = BADGES.filter((b) => b.cat === cat);
      const got = list.filter((b) => data.b[b.id]).length;
      h += `<section class="pp-cat"><h3>${label}<span>${got} / ${list.length}</span></h3><div class="pp-badges">${list.map((b) => badgeTile(b, c)).join('')}</div></section>`;
    }
    pane.innerHTML = h;
  }
  function badgeTile(b, c) {
    const got = data.b[b.id], hidden = b.secret && !got;
    let extra = '';
    if (got) extra = `<em>Earned ${longDate(got)}</em>`;
    else if (b.goal) {
      const goal = typeof b.goal === 'function' ? b.goal(c) : b.goal, v = Math.min(goal, b.prog(c));
      if (goal) extra = `<span class="pp-prog" aria-hidden="true"><i style="transform:scaleX(${(v / goal).toFixed(3)})"></i></span><em>${v} / ${goal}</em>`;
    }
    const tryIt = !got && canNudge(b.id) ? `<button type="button" class="pp-try" data-try="${b.id}">Try it <span aria-hidden="true">›</span></button>` : '';
    return `<div class="pp-badge${got ? ' is-got' : ''}${hidden ? ' is-hidden' : ''}" data-badge="${b.id}">${medal(b, !!got)}`
      + `<div><b>${esc(hidden ? '???' : b.name)}</b><small>${esc(hidden ? b.hint : b.rule)}</small>${extra}${tryIt}</div></div>`;
  }

  function stampHTML(i, color) {
    const st = S[i], col = color || primaryColor(i), d = data.s[st.id];
    const rot = ((hash(st.id) % 9) - 4) * 0.9;
    return `<button type="button" class="pp-stamp" data-st="${i}" style="--c:${col};--k:${inkOf(col)};--r:${rot.toFixed(1)}deg" title="${esc(st.n)}: stamped ${longDate(d)}. Show it on the map.">`
      + `<b>${esc(st.n)}</b><small>${stampDate(d)}</small></button>`;
  }
  function drawStations(pane) {
    const recent = Object.keys(data.s).slice(-8).reverse().map((id) => indexById.get(id));
    let h = recent.length
      ? `<h3 class="pp-h">Latest stamps</h3><div class="pp-page pp-recent">${recent.map((i) => stampHTML(i)).join('')}</div>`
      : '<p class="pp-empty">No stamps yet. Pick a station on the map, or search for one, and it’s stamped in here.</p>';
    h += '<h3 class="pp-h">Line by line</h3><div class="pp-lines">';
    chapters.forEach((ch, k) => {
      const n = counts.ch[k], N = ch.members.length;
      h += `<details class="pp-line${ch.ghost ? ' is-ghost' : ''}${n >= N ? ' is-done' : ''}" data-ch="${ch.id}" style="--c:${ch.color}"${openCh.has(ch.id) ? ' open' : ''}>`
        + `<summary><i class="pp-sw" aria-hidden="true"></i><b>${esc(ch.name)}</b><span class="pp-n">${n} / ${N}</span>`
        + `<span class="pp-bar" aria-hidden="true"><i style="transform:scaleX(${(n / N).toFixed(3)})"></i></span></summary><div class="pp-line-body"></div></details>`;
    });
    pane.innerHTML = h + '</div>';
    pane.querySelectorAll('details.pp-line[open]').forEach(fillChapter);
  }
  function fillChapter(det) {
    const ch = chapters[chIndex[det.dataset.ch]];
    if (!ch) return;
    const got = ch.members.filter((i) => data.s[S[i].id]).sort((a, b) => S[a].n.localeCompare(S[b].n));
    const left = ch.members.length - got.length;
    det.querySelector('.pp-line-body').innerHTML = `<div class="pp-page">${got.map((i) => stampHTML(i, ch.color)).join('') || '<p class="pp-empty">Not a single stamp yet.</p>'}</div>`
      + (left ? `<p class="pp-left">${left} still to collect. <button type="button" class="pp-link" data-show="${ch.id}">Show me one</button></p>`
        : '<p class="pp-left is-done">Every station collected. Splendid!</p>');
  }
  function drawDecades(pane) {
    let fe = [];
    try { fe = app.future?.events?.() || []; } catch {}
    const short = (t) => t.replace(/<[^>]*>/g, '').split(/: |; /)[0].replace(/\.$/, '');
    let h = '<div class="pp-posts">';
    for (const k of DECADES) {
      const got = data.d[k], fut = k === 'f';
      let year, cap;
      if (fut) { year = fe.find((e) => e[2] > app.YEAR_MAX)?.[2] || app.YEAR_MAX + 4; cap = 'Proposals and maybes, out to 2050'; }
      else {
        const e = net.events.find(([y]) => y >= +k && y < +k + 10);
        year = e ? e[0] : +k + 5;
        cap = e ? `${e[0]} · ${short(e[1])}` : `${net.countStations(+k + 5, ALL)} stations open`;
      }
      const rot = ((hash(k) % 11) - 5) * 0.8;
      h += `<button type="button" class="pp-post${got ? ' is-got' : ''}${fut ? ' is-future' : ''}" data-year="${year}" style="--r:${rot.toFixed(1)}deg" title="Go to ${year}">`
        + `<span class="pp-post-ring"><small>${got ? 'Visited' : 'Not yet'}</small><b>${fut ? 'Future' : k + 's'}</b><small>${got ? stampDate(got) : '· · ·'}</small></span>`
        + `<em>${esc(cap)}</em></button>`;
    }
    pane.innerHTML = h + '</div><p class="pp-note">Drag the timeline into a decade to stamp it, or tap a postmark to go there.</p>';
  }

  function showOnMap(i) {
    if (innerWidth <= 760) hub.closeSheet();   // on a phone the passport would cover the station and its card
    Promise.resolve(toMap()).then(() => app.selectStation(i)).catch(console.error);
  }
  function onSheetClick(e) {
    const t = e.target.closest('[data-tab],[data-st],[data-show],[data-year],[data-try],[data-act]');
    if (!t || !sheet) return;
    const d = t.dataset;
    if (d.tab) { tab = d.tab; data.tab = tab; save(); drawTabs(); drawPane(); sheet.body.querySelector(`#pp-tab-${tab}`)?.focus(); return; }
    if (d.st) { showOnMap(+d.st); return; }
    if (d.show) {
      const ch = chapters[chIndex[d.show]];
      const left = ch.members.filter((i) => !data.s[S[i].id]);
      if (left.length) showOnMap(pick(left));
      return;
    }
    if (d.year) { app.setYear(+d.year); return; }
    if (d.try) { runNudge(d.try); return; }
    if (d.act === 'backup') drawBackup();
    else if (d.act === 'back') { drawPane(); }
    else if (d.act === 'reset') {
      sheet.foot.innerHTML = '<div class="pp-foot is-confirm"><span>Wipe every stamp and badge on this device?</span>'
        + '<button type="button" class="btn small" data-act="keep">Keep them</button><button type="button" class="btn small primary" data-act="wipe">Wipe it</button></div>';
      sheet.foot.querySelector('[data-act="keep"]').focus();
    } else if (d.act === 'keep') drawFoot();
    else if (d.act === 'wipe') {
      data = fresh(); recount(); save(true);
      tab = 'badges'; openCh.clear(); drawFoot(); drawAll();
      app.toast('Your passport has been wiped clean. Happy travels!', 3500);
    } else if (d.act === 'copy') {
      const ta = sheet.body.querySelector('.pp-code[readonly]');
      const ok = () => say('Copied. Paste it into the passport on your other device.');
      navigator.clipboard?.writeText(ta.value).then(ok, () => { ta.select(); say('Select the code and copy it.'); }) ?? (ta.select(), say('Select the code and copy it.'));
    } else if (d.act === 'download') {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(portable())], { type: 'application/json' }));
      a.download = `tube-passport-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } else if (d.act === 'import') doImport(sheet.body.querySelector('.pp-code[data-in]').value);
  }
  const say = (msg) => { const m = sheet?.body.querySelector('.pp-msg'); if (m) m.textContent = msg; };
  async function drawBackup() {
    const pane = part('.pp-pane');
    pane.innerHTML = '<div class="pp-backup"><h3 class="pp-h">Take it with you</h3>'
      + '<p class="pp-note">Copy this code, or download the file, and add it to the passport on your other device. Stamps and badges are added together, never lost.</p>'
      + '<textarea class="pp-code" readonly rows="3" aria-label="Your passport code" spellcheck="false">Making your code…</textarea>'
      + '<div class="pp-row"><button type="button" class="btn small primary" data-act="copy">Copy code</button><button type="button" class="btn small" data-act="download">Download file</button></div>'
      + '<h3 class="pp-h">Bring one here</h3>'
      + '<textarea class="pp-code" data-in rows="3" aria-label="Paste a passport code" placeholder="Paste a passport code here" spellcheck="false"></textarea>'
      + '<div class="pp-row"><button type="button" class="btn small primary" data-act="import">Add to my passport</button>'
      + '<label class="btn small pp-file">Open a file…<input type="file" accept=".json,.txt,application/json,text/plain"></label></div>'
      + '<p class="pp-msg" role="status"></p><button type="button" class="pp-link" data-act="back">‹ Back to the passport</button></div>';
    pane.querySelector('input[type=file]').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (f) doImport(await f.text());
    });
    const code = await exportCode();
    const ta = pane.querySelector('.pp-code[readonly]');
    if (ta) ta.value = code;
  }
  async function doImport(text) {
    if (!text?.trim()) return say('Paste a code first.');
    try {
      const r = await importCode(text);
      say(r.s || r.b ? `Added ${r.s} station stamp${r.s === 1 ? '' : 's'} and ${r.b} badge${r.b === 1 ? '' : 's'}.` : 'Nothing new in that one: you already had it all.');
      drawHead(); drawTabs();
    } catch (e) {
      say('Sorry, that doesn’t look like a passport code.');
    }
  }

  // ---------------------------------------------------------------- export and import
  const b64 = (bytes) => { let s = ''; for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  async function exportCode() {
    const bytes = new TextEncoder().encode(JSON.stringify(portable()));
    if (window.CompressionStream) { try { return 'TTP1.' + b64(await pipe(bytes, new CompressionStream('deflate-raw'))); } catch {} }
    return 'TTP0.' + b64(bytes);
  }
  async function decode(text) {
    const t = text.trim();
    if (t.startsWith('{')) return JSON.parse(t);
    const m = /^TTP([01])\.([A-Za-z0-9_-]+)$/.exec(t.replace(/\s+/g, ''));
    if (!m) throw new Error('not a passport code');
    let bytes = unb64(m[2]);
    if (m[1] === '1') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  async function importCode(text) {
    const x = await decode(text);
    // every exported file and code says what it is: other JSON is turned away, not read as an empty passport
    if (!x || x.app !== 'tube-time-machine-passport') throw new Error('not a passport');
    const s0 = counts.nS, b0 = nBadges();
    merge(x, false);
    recount();
    evaluate({ quiet: true });
    data.rk = Math.max(data.rk, rankOf(points()));
    save(true);
    refreshSoon();
    return { s: counts.nS - s0, b: nBadges() - b0 };
  }

  // ---------------------------------------------------------------- start
  function blurb() {
    const r = RANKS[rankOf(points())][1];
    return counts.nS || nBadges() ? `${r} · ${counts.nS} stamp${counts.nS === 1 ? '' : 's'} · ${nBadges()}/${BADGES.length} badges` : 'Collect a stamp for every station and decade, and find the secret badges.';
  }
  hub.register({ id: 'passport', group: 'you', order: 10, title: 'Tube passport', icon: ICON, blurb, open: () => open() });

  // gold for the badges' rims, defined once
  if (!document.getElementById('pp-defs')) {
    document.body.insertAdjacentHTML('beforeend', '<svg id="pp-defs" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>'
      + '<linearGradient id="pp-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7e3a1"/><stop offset=".45" stop-color="#d4a640"/><stop offset="1" stop-color="#8a5f1c"/></linearGradient>'
      + '<linearGradient id="pp-steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e3e5ea"/><stop offset="1" stop-color="#9aa0aa"/></linearGradient></defs></svg>');
  }

  // a new day: a return visit
  const t = today();
  if (!data.days.includes(t)) { data.days = [...data.days, t].slice(-30); save(); }
  if (app.state) { lastYear = app.state.year; onYear(app.state.year, null); if (app.state.mode === 'depth') earn('deep-level'); }
  clockCheck();
  evaluate();

  // for tests and the curious
  if (window.__tt) {
    window.__tt.passport = {
      data: () => JSON.parse(JSON.stringify(data)), badges: () => BADGES.map((b) => b.id), points, rank: () => RANKS[rankOf(points())][1],
      earn: (id) => earn(id), open, nudge: (id) => { data.nudAt = 0; maybeNudge(id || true); }, exportCode, importCode,
      queue: () => queue.length, showing: () => !!popEl,
    };
  }
}
