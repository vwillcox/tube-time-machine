"""Build data/future.json: extensions and new lines being discussed for TfL's rail network.

Run from the project folder:  python3 -I tools/build_future.py

Each proposal's "possible" opening is copied as its source states it (text, who, when). "year" is
only where the timeline places it, read from that text by one fixed rule: a single year stays as it
is; "early 2030s" -> 2032, "2030s" -> 2035; a range starts at its first year. No stated date ->
null, and the proposal then shows only with "Show proposed extensions", never on the timeline.

Routes are indicative: smooth curves through the proposed station sites (and a few waypoints where
a route follows existing track), not traced from any TfL map. Coordinates of stations already on
the app's network come from data/network.json; new sites are approximate (to about 100-200 m),
from Wikipedia and the promoters' published descriptions.
"""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHECKED = '2026-11-29'

net = json.loads((ROOT / 'data' / 'network.json').read_text())
KNOWN = {}
for s in net['stations']:
    KNOWN.setdefault(s['n'], s['ll'])


def st(name, ll=None, net_name=None):
    """A station: on the app's network already (coordinates from network.json), or a new site."""
    if ll is None:
        ll = KNOWN[net_name or name]
        return {'n': name, 'll': [round(ll[0], 5), round(ll[1], 5)], 'existing': True}
    return {'n': name, 'll': [round(ll[0], 5), round(ll[1], 5)]}


def smooth(pts, per=8):
    """Centripetal-ish Catmull-Rom through pts ([lon, lat]), per points between each pair."""
    if len(pts) < 3:
        return [[round(x, 5), round(y, 5)] for x, y in pts]
    P = [pts[0]] + pts + [pts[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per):
            t = k / per
            t2, t3 = t * t, t * t * t
            out.append([
                0.5 * ((2 * p1[c]) + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)
                for c in (0, 1)])
    out.append(list(pts[-1]))
    return [[round(x, 5), round(y, 5)] for x, y in out]


def route(*legs):
    """legs: lists of stations and bare [lon, lat] waypoints -> list of smooth lines."""
    return [smooth([p['ll'] if isinstance(p, dict) else p for p in leg]) for leg in legs]


# ---------------------------------------------------------------- the proposals
E_AND_C = st('Elephant & Castle')
BURGESS = st('Burgess Park', [-0.0760, 51.4870])
OKR = st('Old Kent Road', [-0.0590, 51.4812])
NXG = st('New Cross Gate')
LEWISHAM = st('Lewisham')
ble = [E_AND_C, BURGESS, OKR, NXG, LEWISHAM]

hayes = [LEWISHAM, st('Ladywell', [-0.0191, 51.4562]), st('Catford Bridge', [-0.0247, 51.4446]),
         st('Lower Sydenham', [-0.0335, 51.4248]), st('New Beckenham', [-0.0353, 51.4168]),
         st('Clock House', [-0.0404, 51.4086]), st('Elmers End', [-0.0496, 51.3985]),
         st('Eden Park', [-0.0263, 51.3901]), st('West Wickham', [-0.0144, 51.3814]), st('Hayes', [0.0105, 51.3762])]
beck = [hayes[4], st('Beckenham Junction', [-0.0259, 51.4113])]

GALLIONS = st('Gallions Reach')
dlr = [GALLIONS, st('Beckton Riverside', [0.0835, 51.5088]), st('Thamesmead', [0.1140, 51.5013])]

wlo = [st('Hendon', [-0.2385, 51.5800]), st('Brent Cross West', [-0.2215, 51.5665]),
       st('Neasden', [-0.2490, 51.5527]), st('Harlesden', [-0.2560, 51.5372]),
       st('Old Oak Common Lane', [-0.2490, 51.5228]), st('Acton Central'), st('South Acton'),
       # by Brentford's stadium, about 300 m from Kew Bridge station (TfL consultation's description and indicative map)
       st('Lionel Road', [-0.2900, 51.4909]),
       st('Brentford', [-0.3096, 51.4876]), st('Syon Lane', [-0.3248, 51.4818]),
       st('Isleworth', [-0.3366, 51.4749]), st('Hounslow', [-0.3622, 51.4620])]
wlo_line = wlo[:7] + [[-0.2800, 51.4945], wlo[7], [-0.2955, 51.4899]] + wlo[8:]   # round by Kew, on the existing freight curves

ooc = [st('Old Oak Common', [-0.2475, 51.5253])]

c2e = [st('Abbey Wood'), st('Belvedere', [0.1525, 51.4921]), st('Erith', [0.1752, 51.4816]),
       st('Slade Green', [0.1905, 51.4678]), st('Dartford', [0.2194, 51.4474]),
       st('Stone Crossing', [0.2637, 51.4513]), st('Greenhithe', [0.2808, 51.4504]),
       st('Swanscombe', [0.3096, 51.4491]), st('Ebbsfleet International', [0.3209, 51.4430])]

cr2_core = [st('Wimbledon'), st('Clapham Junction'), st("King's Road Chelsea", [-0.1690, 51.4874]),
            st('Victoria'), st('Tottenham Court Road'), st('Euston St. Pancras', [-0.1300, 51.5295]),
            st('Angel'), st('Dalston', [-0.0752, 51.5470]), st('Seven Sisters'), st('Turnpike Lane'),
            st('Alexandra Palace', [-0.1201, 51.5983]), st('New Southgate', [-0.1430, 51.6141])]
cr2_lea = [cr2_core[7], [-0.0640, 51.5700], st('Tottenham Hale')]

nle = [st('Battersea Power Station'), [-0.1560, 51.4730], st('Clapham Junction')]

mlx = [st('Croxley'), st('Cassiobridge', [-0.4253, 51.6486]), st('Watford Vicarage Road', [-0.4049, 51.6497]),
       st('Watford High Street'), st('Watford Junction')]

P = [
    {
        'id': 'ble-lewisham', 'name': 'Bakerloo line extension to Lewisham', 'line': 'bakerloo', 'group': 'tube',
        'status': 'safeguarded',
        'possible': {'year': 2040, 'text': '2040', 'by': 'TfL estimate (FOI response, October 2026), subject to funding, planning and consultation'},
        'event': 'Bakerloo line reaches Lewisham via the Old Kent Road (proposed, not funded)',
        'summary': 'Tunnels from Elephant & Castle under the Old Kent Road to New Cross Gate and Lewisham, with two new stations on the Old Kent Road. '
                   'The route has been safeguarded since 2021, but it has no funding yet and TfL has moved its next consultation to later in 2027.',
        'stations': ble, 'route': route(ble),
        'sources': [
            {'title': 'TfL: Bakerloo line extension', 'url': 'https://tfl.gov.uk/corporate/about-tfl/how-we-work/planning-for-the-future/bakerloo-line-extension'},
            {'title': 'GOV.UK: Bakerloo line extension safeguarding directions', 'url': 'https://www.gov.uk/government/publications/bakerloo-line-extension-safeguarding-guidance'},
            {'title': 'London Now (Nov 2026): consultation delayed, TfL estimates 2040', 'url': 'https://www.london-now.co.uk/news/26723167.bakerloo-line-extension-lewisham-delayed-tfl/'},
        ],
    },
    {
        'id': 'ble-hayes', 'name': 'Bakerloo line beyond Lewisham, to Hayes and Beckenham Junction', 'line': 'bakerloo', 'group': 'tube',
        'status': 'proposed',
        'possible': {'year': None, 'text': 'no date', 'by': 'TfL is still to consult on whether to go beyond Lewisham (consultation due later in 2027)'},
        'summary': 'A possible second phase taking over the National Rail line from Lewisham through Catford to Hayes, with a branch to Beckenham Junction. '
                   'It is one of three options TfL plans to consult on; no decision has been made.',
        'stations': hayes[1:] + beck[1:], 'route': route(hayes, beck),
        'sources': [
            {'title': 'London Now (Nov 2026): the three options TfL will consult on', 'url': 'https://www.london-now.co.uk/news/26723167.bakerloo-line-extension-lewisham-delayed-tfl/'},
            {'title': 'Wikipedia: Bakerloo line extension', 'url': 'https://en.wikipedia.org/wiki/Bakerloo_line_extension'},
        ],
    },
    {
        'id': 'dlr-thamesmead', 'name': 'DLR extension to Beckton Riverside and Thamesmead', 'line': 'dlr', 'group': 'dlr',
        'status': 'funded in principle',
        'possible': {'year': 2032, 'text': 'early 2030s', 'by': 'TfL consultation, 2026 (construction could start by 2029, subject to a funding agreement and powers)'},
        'event': 'DLR could cross the Thames to Thamesmead (government backing agreed in principle)',
        'summary': 'A branch from Gallions Reach to a new station at Beckton Riverside, then in tunnel under the Thames to Thamesmead town centre. '
                   'The government backed it in the November 2025 Budget, subject to a business case; TfL plans to apply for powers in early 2027.',
        'stations': dlr[1:], 'route': route(dlr),
        'sources': [
            {'title': 'TfL Have Your Say: Extending the DLR to Beckton Riverside and Thamesmead', 'url': 'https://haveyoursay.tfl.gov.uk/dlr-extension-consultation-3'},
            {'title': 'TfL: Potential DLR extension', 'url': 'https://tfl.gov.uk/corporate/about-tfl/how-we-work/planning-for-the-future/dlr-extension'},
        ],
    },
    {
        'id': 'wlo', 'name': 'West London Orbital (Hendon to Hounslow)', 'line': 'overground', 'group': 'overground',
        'status': 'consulted',
        'possible': {'year': 2035, 'text': 'around 2035', 'by': "TfL consultation FAQ, 2026: passenger services on the current programme's assumptions; construction is not yet funded"},
        'event': 'West London Orbital could link Hendon and Hounslow (consulted, not funded)',
        'summary': 'A new Overground service on freight lines from Hendon and Brent Cross West through Neasden, Harlesden and Old Oak to Acton, Lionel Road, Brentford and Hounslow, with four new stations. '
                   'TfL consulted on it from 23 September to 18 November 2026 and aims to report back in early 2027; money for construction has not been found.',
        'stations': wlo, 'route': route(wlo_line),
        'sources': [
            {'title': 'TfL Have Your Say: West London Orbital', 'url': 'https://haveyoursay.tfl.gov.uk/west-london-orbital'},
            {'title': 'TfL Have Your Say: West London Orbital FAQs (timetable)', 'url': 'https://haveyoursay.tfl.gov.uk/west-london-orbital/widgets/150494/faqs'},
            {'title': 'Wikipedia: West London Orbital', 'url': 'https://en.wikipedia.org/wiki/West_London_Orbital'},
        ],
    },
    {
        'id': 'eliz-ooc', 'name': 'Elizabeth line station at Old Oak Common', 'line': 'elizabeth', 'group': 'elizabeth',
        'status': 'under construction',
        'possible': {'year': 2036, 'text': 'with HS2, May 2036 to October 2039', 'by': 'UK Government, HS2 reset statement, 19 May 2026 (first HS2 services); no separate Elizabeth line date'},
        'event': 'Old Oak Common could open with HS2: an Elizabeth line interchange (window May 2036 to Oct 2039)',
        'summary': 'A new interchange on the existing Elizabeth line, built as part of the HS2 station at Old Oak Common. '
                   "The government's 2026 reset expects HS2's first trains from Old Oak Common between May 2036 and October 2039.",
        'stations': ooc, 'route': [],
        'sources': [
            {'title': 'GOV.UK: HS2 reset (oral statement, 19 May 2026)', 'url': 'https://www.gov.uk/government/speeches/hs2-reset'},
            {'title': 'Wikipedia: Old Oak Common railway station', 'url': 'https://en.wikipedia.org/wiki/Old_Oak_Common_railway_station'},
        ],
    },
    {
        'id': 'c2e', 'name': 'Elizabeth line to Ebbsfleet (C2E)', 'line': 'elizabeth', 'group': 'elizabeth',
        'status': 'proposed',
        'possible': {'year': None, 'text': 'no date', 'by': 'TfL says it has no current plans to go beyond Abbey Wood'},
        'summary': 'Local councils in Kent and Bexley want Elizabeth line trains to run on from Abbey Wood along the North Kent line to Dartford and Ebbsfleet. '
                   'A business case went to the government in 2021, but it is not funded.',
        'stations': c2e[1:], 'route': route(c2e),
        'sources': [
            {'title': 'Wikipedia: Crossrail (extension to Ebbsfleet and Gravesend)', 'url': 'https://en.wikipedia.org/wiki/Crossrail#To_Ebbsfleet_and_Gravesend'},
            {'title': 'London Now (Oct 2026): why the Elizabeth line ends at Abbey Wood', 'url': 'https://www.london-now.co.uk/news/26673908.elizabeth-line-ends-abbey-wood-not-dartford/'},
            {'title': 'IanVisits: Elizabeth line to Ebbsfleet could cost £3.2 billion', 'url': 'https://www.ianvisits.co.uk/articles/elizabeth-line-to-ebbsfleet-extension-could-cost-3-2-billion-55570/'},
        ],
    },
    {
        'id': 'crossrail2', 'name': 'Crossrail 2', 'line': 'crossrail2', 'color': '#D6336C', 'lineName': 'Crossrail 2 (no official colour)', 'group': 'elizabeth',
        'status': 'safeguarded',
        'possible': {'year': None, 'text': 'no date', 'by': 'Paused since 2020; the route stays safeguarded'},
        'summary': 'A south-west to north-east railway under central London from Wimbledon to Tottenham Hale and New Southgate, via Clapham Junction, Victoria, Tottenham Court Road, Euston and Dalston. '
                   'Work stopped in 2020; a stop at Tooting Broadway or Balham was also consulted on.',
        'stations': cr2_core + [cr2_lea[-1]], 'route': route(cr2_core, cr2_lea),
        'sources': [
            {'title': 'GOV.UK: Crossrail 2 safeguarding directions', 'url': 'https://www.gov.uk/government/consultations/crossrail-2-safeguarding-directions'},
            {'title': 'Wikipedia: Crossrail 2', 'url': 'https://en.wikipedia.org/wiki/Crossrail_2'},
        ],
    },
    {
        'id': 'nle-clapham', 'name': 'Northern line to Clapham Junction', 'line': 'northern', 'group': 'tube',
        'status': 'proposed',
        'possible': {'year': None, 'text': 'no date', 'by': 'Wandsworth Council feasibility work only; no TfL project'},
        'summary': 'Taking the Battersea branch on to Clapham Junction. The 2021 tunnels left room for it and Wandsworth Council found it feasible, but there is no funded scheme.',
        'stations': [nle[-1]], 'route': route(nle),
        'sources': [
            {'title': 'Wikipedia: Northern line extension to Battersea', 'url': 'https://en.wikipedia.org/wiki/Northern_line_extension_to_Battersea'},
            {'title': 'Time Out: Northern line to Clapham Junction study', 'url': 'https://www.timeout.com/london/news/the-northern-line-extension-to-clapham-junction-just-got-a-step-closer-to-being-built-112524'},
        ],
    },
    {
        'id': 'mlx', 'name': 'Metropolitan line to Watford Junction (Croxley link)', 'line': 'metropolitan', 'group': 'tube',
        'status': 'shelved',
        'possible': {'year': None, 'text': 'no date', 'by': 'Approved in 2013, stalled in 2018; councils now study a Watford-Croxley link'},
        'summary': 'A link from Croxley over a disused railway to Watford High Street and Watford Junction, with two new stations. '
                   'It was approved, then stopped over rising costs in 2018. The county council now calls it cancelled and is looking at other uses for the old railway.',
        'stations': mlx[1:3], 'route': route(mlx),
        'sources': [
            {'title': 'Wikipedia: Croxley Rail Link', 'url': 'https://en.wikipedia.org/wiki/Croxley_Rail_Link'},
            {'title': 'Three Rivers District Council: Metropolitan line extension', 'url': 'https://www.threerivers.gov.uk/services/transport-and-streets/metropolitan-line-extension'},
            {'title': 'Hertfordshire County Council: Watford to Croxley Link', 'url': 'https://www.hertfordshire.gov.uk/services/highways-roads-and-pavements/roadworks-and-road-closures/major-roadwork-projects/watford-to-croxley-link.aspx'},
        ],
    },
]

for p in P:
    p['checked'] = CHECKED
    p['route_note'] = 'indicative route'

(ROOT / 'data' / 'future.json').write_text(json.dumps(P, indent=1, ensure_ascii=False) + '\n')
print(f'wrote {len(P)} proposals, {sum(len(p["stations"]) for p in P)} stations')
