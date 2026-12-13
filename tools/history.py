"""
Curated history of the London Underground network (and the TfL lines that now
share its map), used by build_network.py to date every piece of track.

All dates are years. A section lists stations in route order; any pair of
stations in a section gets that section's dates (the pair with the smallest gap
wins, so a later direct link does not inherit an older roundabout route).

`occ` lists what was *shown* on the track over time as (identity, from, to).
Identity None means "not part of the network then". If `occ` is omitted the
section is shown as its present-day line from `open` to `close`.

Sources: opening dates from Wikipedia's line and station articles, the London
Transport Museum and Douglas Rose's "The London Underground: A Diagrammatic
History". Years only; a few complicated changes are simplified (noted inline).
"""

# ---------------------------------------------------------------- identities
# id: (display name over time, colour)
LINES = {
    "metropolitan": dict(names=[(1863, "Metropolitan Railway"), (1933, "Metropolitan line")], color="#9B0058"),
    "district":     dict(names=[(1868, "Metropolitan District Railway"), (1933, "District line")], color="#00782A"),
    "circle":       dict(names=[(1949, "Circle line")], color="#FFD300"),
    "hammersmith":  dict(names=[(1990, "Hammersmith & City line")], color="#F3A9BB"),
    "central":      dict(names=[(1900, "Central London Railway"), (1937, "Central line")], color="#DC241F"),
    "bakerloo":     dict(names=[(1906, "Baker Street & Waterloo Railway"), (1910, "Bakerloo Tube"), (1933, "Bakerloo line")], color="#B36305"),
    "piccadilly":   dict(names=[(1906, "Great Northern, Piccadilly & Brompton Railway"), (1910, "Piccadilly Tube"), (1933, "Piccadilly line")], color="#003688"),
    "csl":          dict(names=[(1890, "City & South London Railway")], color="#3d3d3d"),
    "ccehr":        dict(names=[(1907, "Charing Cross, Euston & Hampstead Railway"), (1910, "Hampstead Tube")], color="#6b6b6b"),
    "northern":     dict(names=[(1924, "Morden–Edgware line"), (1937, "Northern line")], color="#000000"),
    "gncr":         dict(names=[(1904, "Great Northern & City Railway")], color="#8a6b3f"),
    "waterloo":     dict(names=[(1898, "Waterloo & City Railway"), (1994, "Waterloo & City line")], color="#95CDBA"),
    "victoria":     dict(names=[(1968, "Victoria line")], color="#0098D4"),
    "jubilee":      dict(names=[(1979, "Jubilee line")], color="#A0A5A9"),
    "eastlondon":   dict(names=[(1990, "East London line")], color="#EE7C0E"),
    "dlr":          dict(names=[(1987, "Docklands Light Railway")], color="#00A4A7"),
    "overground":   dict(names=[(2007, "London Overground")], color="#EE7C0E"),
    "lioness":      dict(names=[(2024, "Lioness line (Overground)")], color="#F1B41C"),
    "mildmay":      dict(names=[(2024, "Mildmay line (Overground)")], color="#437EC1"),
    "windrush":     dict(names=[(2024, "Windrush line (Overground)")], color="#E0352D"),
    "weaver":       dict(names=[(2024, "Weaver line (Overground)")], color="#9B2A60"),
    "suffragette":  dict(names=[(2024, "Suffragette line (Overground)")], color="#5BBD72"),
    "liberty":      dict(names=[(2024, "Liberty line (Overground)")], color="#6E6E6E"),
    "tflrail":      dict(names=[(2015, "TfL Rail")], color="#2B3990"),
    "elizabeth":    dict(names=[(2022, "Elizabeth line")], color="#6950A1"),
}

# Which group a line belongs to, for the layer toggles.
GROUP = {k: "tube" for k in LINES}
for k in ("dlr",):
    GROUP[k] = "dlr"
for k in ("overground", "lioness", "mildmay", "windrush", "weaver", "suffragette", "liberty"):
    GROUP[k] = "overground"
for k in ("tflrail", "elizabeth"):
    GROUP[k] = "elizabeth"

# data line name -> present-day identity
DATA_LINE = {
    "Bakerloo": "bakerloo", "Central": "central", "Circle": "circle", "District": "district",
    "Hammersmith & City": "hammersmith", "Jubilee": "jubilee", "Metropolitan": "metropolitan",
    "Northern": "northern", "Piccadilly": "piccadilly", "Victoria": "victoria",
    "Waterloo & City": "waterloo", "East London": "eastlondon", "DLR": "dlr",
    "London Overground": "overground", "Elizabeth line": "elizabeth",
}

def met_then(line_id, until, open_):
    """Shown as the Metropolitan until `until`, then as its own line."""
    return [("metropolitan", open_, until), (line_id, until, None)]

def csl(open_):
    return [("csl", open_, 1924), ("northern", 1924, None)]

def cce(open_):
    return [("ccehr", open_, 1924), ("northern", 1924, None)]

S = []
def sec(line, open_, stations, close=None, occ=None):
    S.append(dict(line=line, open=open_, close=close, st=stations, occ=occ))

# ------------------------------------------------------------- Metropolitan
sec("Metropolitan", 1863, ["Baker Street", "Great Portland Street", "Euston Square", "King's Cross St. Pancras", "Farringdon"])
sec("Metropolitan", 1865, ["Farringdon", "Barbican", "Moorgate"])
sec("Metropolitan", 1875, ["Moorgate", "Liverpool Street"])
sec("Metropolitan", 1876, ["Liverpool Street", "Aldgate"])
sec("Metropolitan", 1868, ["Baker Street", "Finchley Road"])          # St John's Wood Railway (to Swiss Cottage 1868, Finchley Rd 1879)
sec("Metropolitan", 1880, ["Finchley Road", "Wembley Park"])          # non-stop pair; the stopping tracks below show Willesden Green 1879, Harrow 1880
sec("Metropolitan", 1880, ["Wembley Park", "Preston Road", "Northwick Park", "Harrow-on-the-Hill"])
sec("Metropolitan", 1885, ["Harrow-on-the-Hill", "North Harrow", "Pinner"])
sec("Metropolitan", 1887, ["Pinner", "Northwood Hills", "Northwood", "Moor Park", "Rickmansworth"])
sec("Metropolitan", 1889, ["Rickmansworth", "Chorleywood", "Chalfont & Latimer", "Chesham"])
sec("Metropolitan", 1892, ["Chalfont & Latimer", "Amersham"])
sec("Metropolitan", 1904, ["Harrow-on-the-Hill", "West Harrow", "Rayners Lane", "Eastcote", "Ruislip Manor", "Ruislip", "Ickenham", "Hillingdon", "Uxbridge"])
sec("Metropolitan", 1925, ["Moor Park", "Croxley", "Watford"])

# ---------------------------------------------------- Hammersmith & City
HC = lambda y: met_then("hammersmith", 1990, y)
sec("Hammersmith & City", 1864, ["Hammersmith", "Goldhawk Road", "Shepherd's Bush Market", "Wood Lane", "Latimer Road", "Ladbroke Grove", "Westbourne Park", "Royal Oak", "Paddington"], occ=HC(1864))
sec("Hammersmith & City", 1863, ["Paddington", "Edgware Road", "Baker Street", "Great Portland Street", "Euston Square", "King's Cross St. Pancras", "Farringdon"], occ=HC(1863))
sec("Hammersmith & City", 1865, ["Farringdon", "Barbican", "Moorgate"], occ=HC(1865))
sec("Hammersmith & City", 1875, ["Moorgate", "Liverpool Street"], occ=HC(1875))
sec("Hammersmith & City", 1884, ["Liverpool Street", "Aldgate East", "Whitechapel"], occ=HC(1884))
sec("Hammersmith & City", 1936, ["Whitechapel", "Stepney Green", "Mile End", "Bow Road", "Bromley-by-Bow", "West Ham", "Plaistow", "Upton Park", "East Ham", "Barking"], occ=HC(1936))

# ------------------------------------------------------------------ Circle
# Before the Circle got its own name and colour (1949) the "Inner Circle" was
# drawn as Metropolitan (north/west, which it built) or District (south side).
def circ(y, pre):
    return [(pre, y, 1949), ("circle", 1949, None)]
sec("Circle", 1863, ["Edgware Road", "Baker Street", "Great Portland Street", "Euston Square", "King's Cross St. Pancras", "Farringdon"], occ=circ(1863, "metropolitan"))
sec("Circle", 1865, ["Farringdon", "Barbican", "Moorgate"], occ=circ(1865, "metropolitan"))
sec("Circle", 1875, ["Moorgate", "Liverpool Street"], occ=circ(1875, "metropolitan"))
sec("Circle", 1876, ["Liverpool Street", "Aldgate"], occ=circ(1876, "metropolitan"))
sec("Circle", 1882, ["Aldgate", "Tower Hill"], occ=circ(1882, "metropolitan"))   # Met to its Tower of London terminus, 25 Sep 1882
sec("Circle", 1868, ["Edgware Road", "Paddington", "Bayswater", "Notting Hill Gate", "High Street Kensington", "Gloucester Road", "South Kensington"], occ=circ(1868, "metropolitan"))
sec("Circle", 1868, ["South Kensington", "Sloane Square", "Victoria", "St. James's Park", "Westminster"], occ=circ(1868, "district"))
sec("Circle", 1870, ["Westminster", "Embankment", "Temple", "Blackfriars"], occ=circ(1870, "district"))
sec("Circle", 1871, ["Blackfriars", "Mansion House"], occ=circ(1871, "district"))
sec("Circle", 1884, ["Mansion House", "Cannon Street", "Monument", "Tower Hill"], occ=circ(1884, "district"))
sec("Circle", 2009, ["Hammersmith", "Goldhawk Road", "Shepherd's Bush Market", "Wood Lane", "Latimer Road", "Ladbroke Grove", "Westbourne Park", "Royal Oak", "Paddington", "Edgware Road"])

# ---------------------------------------------------------------- District
sec("District", 1868, ["Gloucester Road", "South Kensington", "Sloane Square", "Victoria", "St. James's Park", "Westminster"])
sec("District", 1870, ["Westminster", "Embankment", "Temple", "Blackfriars"])
sec("District", 1871, ["Blackfriars", "Mansion House"])
sec("District", 1884, ["Mansion House", "Cannon Street", "Monument", "Tower Hill", "Aldgate East", "Whitechapel"])
sec("District", 1869, ["Gloucester Road", "Earl's Court", "West Brompton"])
sec("District", 1871, ["High Street Kensington", "Earl's Court"])
sec("District", 1871, ["Edgware Road", "Paddington", "Bayswater", "Notting Hill Gate", "High Street Kensington"])
sec("District", 1872, ["Kensington (Olympia)", "Earl's Court"])
sec("District", 1874, ["Earl's Court", "West Kensington", "Barons Court", "Hammersmith"])
sec("District", 1877, ["Hammersmith", "Ravenscourt Park", "Stamford Brook", "Turnham Green", "Gunnersbury", "Kew Gardens", "Richmond"])
sec("District", 1879, ["Turnham Green", "Chiswick Park", "Acton Town", "Ealing Common", "Ealing Broadway"])
sec("District", 1880, ["West Brompton", "Fulham Broadway", "Parsons Green", "Putney Bridge"])
sec("District", 1889, ["Putney Bridge", "East Putney", "Southfields", "Wimbledon Park", "Wimbledon"])
sec("District", 1902, ["Whitechapel", "Stepney Green", "Mile End", "Bow Road", "Bromley-by-Bow", "West Ham", "Plaistow", "Upton Park", "East Ham", "Barking"])
sec("District", 1932, ["Barking", "Upney", "Becontree", "Dagenham Heathway", "Dagenham East", "Elm Park", "Hornchurch", "Upminster Bridge", "Upminster"])  # steam trains ran 1902-05

# ----------------------------------------------------------------- Central
sec("Central", 1900, ["Shepherd's Bush", "Holland Park", "Notting Hill Gate", "Queensway", "Lancaster Gate", "Marble Arch", "Bond Street", "Oxford Circus", "Tottenham Court Road", "Holborn", "Chancery Lane", "St. Paul's", "Bank"])
sec("Central", 1908, ["Shepherd's Bush", "White City"])
sec("Central", 1912, ["Bank", "Liverpool Street"])
sec("Central", 1920, ["White City", "East Acton", "North Acton", "West Acton", "Ealing Broadway"])
sec("Central", 1946, ["Liverpool Street", "Bethnal Green", "Mile End", "Stratford"])
sec("Central", 1947, ["Stratford", "Leyton", "Leytonstone"])
sec("Central", 1947, ["Leytonstone", "Snaresbrook", "South Woodford", "Woodford"])
sec("Central", 1947, ["Leytonstone", "Wanstead", "Redbridge", "Gants Hill", "Newbury Park"])
sec("Central", 1947, ["North Acton", "Hanger Lane", "Perivale", "Greenford"])
sec("Central", 1948, ["Newbury Park", "Barkingside", "Fairlop", "Hainault"])
sec("Central", 1948, ["Hainault", "Grange Hill", "Chigwell", "Roding Valley", "Woodford"])
sec("Central", 1948, ["Woodford", "Buckhurst Hill", "Loughton"])
sec("Central", 1948, ["Greenford", "Northolt", "South Ruislip", "Ruislip Gardens", "West Ruislip"])
sec("Central", 1949, ["Loughton", "Debden", "Theydon Bois", "Epping"])

# ---------------------------------------------------------------- Northern
sec("Northern", 1890, ["Borough", "Elephant & Castle", "Kennington", "Oval", "Stockwell"], occ=csl(1890))
sec("Northern", 1900, ["Borough", "London Bridge", "Bank", "Moorgate"], occ=csl(1900))
sec("Northern", 1900, ["Stockwell", "Clapham North", "Clapham Common"], occ=csl(1900))
sec("Northern", 1901, ["Moorgate", "Old Street", "Angel"], occ=csl(1901))
sec("Northern", 1907, ["Angel", "King's Cross St. Pancras", "Euston"], occ=csl(1907))
sec("Northern", 1907, ["Charing Cross", "Leicester Square", "Tottenham Court Road", "Goodge Street", "Warren Street", "Euston", "Mornington Crescent", "Camden Town", "Chalk Farm", "Belsize Park", "Hampstead", "Golders Green"], occ=cce(1907))
sec("Northern", 1907, ["Camden Town", "Kentish Town", "Tufnell Park", "Archway"], occ=cce(1907))
sec("Northern", 1914, ["Charing Cross", "Embankment"], occ=cce(1914))
sec("Northern", 1923, ["Golders Green", "Brent Cross", "Hendon Central"], occ=cce(1923))
sec("Northern", 1924, ["Hendon Central", "Colindale", "Burnt Oak", "Edgware"])
sec("Northern", 1924, ["Euston", "Camden Town"])
sec("Northern", 1926, ["Embankment", "Waterloo", "Kennington"])
sec("Northern", 1926, ["Clapham Common", "Clapham South", "Balham", "Tooting Bec", "Tooting Broadway", "Colliers Wood", "South Wimbledon", "Morden"])
sec("Northern", 1939, ["Archway", "Highgate", "East Finchley"])
sec("Northern", 1940, ["East Finchley", "Finchley Central", "West Finchley", "Woodside Park", "Totteridge & Whetstone", "High Barnet"])
sec("Northern", 1941, ["Finchley Central", "Mill Hill East"])

# ---------------------------------------------------------------- Bakerloo
sec("Bakerloo", 1906, ["Baker Street", "Regent's Park", "Oxford Circus", "Piccadilly Circus", "Charing Cross", "Embankment", "Waterloo", "Lambeth North", "Elephant & Castle"])
sec("Bakerloo", 1907, ["Baker Street", "Marylebone", "Edgware Road"])
sec("Bakerloo", 1913, ["Edgware Road", "Paddington"])
sec("Bakerloo", 1915, ["Paddington", "Warwick Avenue", "Maida Vale", "Kilburn Park", "Queen's Park"])
sec("Bakerloo", 1915, ["Queen's Park", "Kensal Green", "Willesden Junction"])
sec("Bakerloo", 1917, ["Willesden Junction", "Harlesden", "Stonebridge Park"])
sec("Bakerloo", 1917, ["Stonebridge Park", "Wembley Central", "North Wembley", "South Kenton", "Kenton", "Harrow & Wealdstone"],
    occ=[("bakerloo", 1917, 1982), ("bakerloo", 1984, None)])

# -------------------------------------------------------------- Piccadilly
sec("Piccadilly", 1906, ["Hammersmith", "Barons Court", "Earl's Court", "Gloucester Road", "South Kensington", "Knightsbridge", "Hyde Park Corner", "Green Park", "Piccadilly Circus", "Leicester Square", "Covent Garden", "Holborn", "Russell Square", "King's Cross St. Pancras", "Caledonian Road", "Holloway Road", "Arsenal", "Finsbury Park"])
sec("Piccadilly", 1932, ["Finsbury Park", "Manor House", "Turnpike Lane", "Wood Green", "Bounds Green", "Arnos Grove"])
sec("Piccadilly", 1933, ["Arnos Grove", "Southgate", "Oakwood", "Cockfosters"])
sec("Piccadilly", 1932, ["Hammersmith", "Turnham Green", "Acton Town", "Ealing Common"])
sec("Piccadilly", 1903, ["Ealing Common", "North Ealing", "Park Royal", "Alperton", "Sudbury Town", "Sudbury Hill", "South Harrow"],
    occ=[("district", 1903, 1932), ("piccadilly", 1932, None)])
sec("Piccadilly", 1910, ["South Harrow", "Rayners Lane", "Eastcote", "Ruislip Manor", "Ruislip", "Ickenham", "Hillingdon", "Uxbridge"],
    occ=[("district", 1910, 1933), ("piccadilly", 1933, None)])
sec("Piccadilly", 1883, ["Acton Town", "South Ealing", "Northfields", "Boston Manor", "Osterley", "Hounslow East", "Hounslow Central", "Hounslow West"],
    occ=[("district", 1883, 1964), ("piccadilly", 1933, None)])
sec("Piccadilly", 1975, ["Hounslow West", "Hatton Cross"])
sec("Piccadilly", 1977, ["Hatton Cross", "Heathrow Terminals 2 & 3"])
sec("Piccadilly", 1986, ["Hatton Cross", "Heathrow Terminal 4", "Heathrow Terminals 2 & 3"])
sec("Piccadilly", 2008, ["Heathrow Terminals 2 & 3", "Heathrow Terminal 5"])

# ---------------------------------------------------------------- Victoria
sec("Victoria", 1968, ["Walthamstow Central", "Blackhorse Road", "Tottenham Hale", "Seven Sisters", "Finsbury Park", "Highbury & Islington", "King's Cross St. Pancras", "Euston", "Warren Street"])
sec("Victoria", 1969, ["Warren Street", "Oxford Circus", "Green Park", "Victoria"])
sec("Victoria", 1971, ["Victoria", "Pimlico", "Vauxhall", "Stockwell", "Brixton"])

# ----------------------------------------------------------------- Jubilee
JUB = lambda y: [("metropolitan", y, 1939), ("bakerloo", 1939, 1979), ("jubilee", 1979, None)]
sec("Jubilee", 1932, ["Wembley Park", "Kingsbury", "Queensbury", "Canons Park", "Stanmore"], occ=JUB(1932))
sec("Jubilee", 1880, ["Wembley Park", "Neasden", "Dollis Hill", "Willesden Green"], occ=JUB(1880))
sec("Jubilee", 1879, ["Willesden Green", "Kilburn", "West Hampstead", "Finchley Road"], occ=JUB(1879))
sec("Jubilee", 1939, ["Finchley Road", "Swiss Cottage", "St. John's Wood", "Baker Street"], occ=[("bakerloo", 1939, 1979), ("jubilee", 1979, None)])
sec("Jubilee", 1979, ["Baker Street", "Bond Street", "Green Park"])
sec("Jubilee", 1999, ["Green Park", "Westminster", "Waterloo", "Southwark", "London Bridge", "Bermondsey", "Canada Water", "Canary Wharf", "North Greenwich", "Canning Town", "West Ham", "Stratford"])

sec("Waterloo & City", 1898, ["Waterloo", "Bank"])

SECTIONS = S

# ------------------------------------------------- per-feature-id rules
# For lines whose history is easier to express per piece of track.
ELL = [("metropolitan", 1884, 1990), ("eastlondon", 1990, 2007), ("overground", 2010, 2024), ("windrush", 2024, None)]
OVERGROUND_2024 = {
    "lioness": ["EustonSpur", "BakerlooDC", "WatfordJ"],
    "mildmay": ["NorthLonLine", "WestLonLine", "WestBrompton", "ClaphamJunctionCombo", "Olympia", "DistRichmond"],
    "windrush": ["EastLon", "CrystalPSpur", "NewCrossSpur", "SouthLonLine", "ShoreditchRetained"],
    "weaver": ["LeaValleyLine", "ChingfordSpur", "EnfieldTownSpur", "LivStBeth"],
    "suffragette": ["Goblin", "BarkingExt"],
    "liberty": ["EmersonParkPMPM"],
}

FEATURE_RULES = {
    # East London line: Metropolitan trains from 1884, own line 1990-2007, Overground 2010.
    ("East London", "NewCrossSpur"): [("metropolitan", 1884, 1990), ("eastlondon", 1990, 2007)],
    ("East London", "ShoreditchOld"): [("metropolitan", 1913, 1990), ("eastlondon", 1990, 2006)],
    ("East London", "ShoreditchRetained"): [("metropolitan", 1913, 1990), ("eastlondon", 1990, 2006)],
    # Elizabeth line and its forerunner TfL Rail
    ("Elizabeth line", "CrossrailEast"): [("tflrail", 2015, 2022), ("elizabeth", 2022, None)],
    ("Elizabeth line", "LivStBeth"): [("tflrail", 2015, 2022)],
    ("Elizabeth line", "StratBethLink"): [("tflrail", 2015, 2022)],
    ("Elizabeth line", "CrossrailCentral"): [("elizabeth", 2022, None)],
    ("Elizabeth line", "AbbeyWoodSpur"): [("elizabeth", 2022, None)],
    ("Elizabeth line", "StratStepLink"): [("elizabeth", 2022, None)],
    ("Elizabeth line", "PaddLink"): [("elizabeth", 2022, None)],
    ("Elizabeth line", "PaddStockley"): [("tflrail", 2018, 2022), ("elizabeth", 2022, None)],
    ("Elizabeth line", "HeathrowSpur"): [("tflrail", 2018, 2022), ("elizabeth", 2022, None)],
    ("Elizabeth line", "CrossrailT5"): [("tflrail", 2020, 2022), ("elizabeth", 2022, None)],  # TfL Rail switched from T4 to T5 in May 2020
    ("Elizabeth line", "CrossrailWest"): [("tflrail", 2019, 2022), ("elizabeth", 2022, None)],
    ("Elizabeth line", "ReadingExtension"): [("tflrail", 2019, 2022), ("elizabeth", 2022, None)],
    ("Elizabeth line", "CrossrailPadOver"): [],
    # Croxley Rail Link (cancelled) and odd stubs
    ("Metropolitan", "MetCroxleyExtension"): [],
    ("Metropolitan", "WatfordJShared"): [],
    ("Metropolitan", "MetWatfordStub"): [("metropolitan", 1925, None)],
    ("Northern", "BatterseaExtension"): [("northern", 2021, None)],
    # Paddington (H&C) to Edgware Road: Circle trains only since the extension to Hammersmith, 13 Dec 2009; before that
    # they used the Praed Street station (Wikipedia, "Paddington tube station (Circle and Hammersmith & City lines)", checked 2026-11-18)
    ("Circle", "CircHamWest9"): [("circle", 2009, None)],
    # North Acton to the Ealing / West Ruislip junction: Central trains to Ealing Broadway from 3 Aug 1920, long before the
    # Greenford branch (Wikipedia, "North Acton tube station", checked 2026-11-18). Its label names Hanger Lane, floored below.
    ("Central", "CentralMain7A"): [("central", 1920, None)],
    # West of Earl's Court: the District's tracks to West Brompton opened through the site 12 Apr 1869 (PiccDistS2 runs to where
    # that branch leaves), and its branch to Addison Road (Kensington (Olympia)) 1 Feb 1872 (PiccDistSAC runs to where that
    # leaves); only the line on to Hammersmith is 9 Sep 1874 (Wikipedia, "Earl's Court tube station", checked 2026-11-18).
    # Their labels name West Kensington, floored below.
    ("District", "PiccDistS2"): [("district", 1869, None)],
    ("District", "PiccDistSAC"): [("district", 1872, None)],
    ("London Overground", "BatterseaParkSpur"): [],
    # DLR
    ("DLR", "TowerGatewaySpur"): [("dlr", 1987, None)],
    ("DLR", "BankLewisham1"): [("dlr", 1991, None)],
    ("DLR", "BankLewishamAC"): [("dlr", 1991, None)],
    ("DLR", "BankLewishamB"): [("dlr", 1999, None)],
    ("DLR", "BankLewishamC"): [("dlr", 1999, None)],
    ("DLR", "BankLewishamD"): [("dlr", 1999, None)],
    ("DLR", "BankLewishamE"): [("dlr", 1999, None)],
    ("DLR", "BankLewishamF"): [("dlr", 1999, None)],
    ("DLR", "BankLewisham"): [("dlr", 1987, None)],
    ("DLR", "PoplarStratford"): [("dlr", 1987, None)],
    ("DLR", "WIQChord"): [("dlr", 1987, None)],
    ("DLR", "WfBeckton1"): [("dlr", 1987, None)],
    ("DLR", "WfBeckton"): [("dlr", 1994, None)],
    ("DLR", "CanningToKGV"): [("dlr", 2005, None)],
    ("DLR", "KGVtoWoolwich"): [("dlr", 2009, None)],
    ("DLR", "CanningTownDLRHLLink"): [("dlr", 2011, None)],
    ("DLR", "JubDLR"): [("dlr", 2011, None)],
    ("DLR", "WestHamDLR"): [("dlr", 2011, None)],
    ("DLR", "StratInt"): [("dlr", 2011, None)],
}

# Bakerloo ran to Watford Junction over what is now the Lioness line, 1917-1982.
EXTRA_OCC = {
    "WatfordJSpur": [("bakerloo", 1917, 1982)],
    "WatfordJShared": [("bakerloo", 1917, 1982)],
    "EastLonOld": ELL,  # pre-2010 history of the Overground's East London core
    # track the Windrush shares with the Mildmay: Dalston (Canonbury curve) to Highbury & Islington,
    # and the last stretch into Clapham Junction from the South London line
    "NorthLonLineF": [("windrush", 2024, None)],
    "NorthLonLineGA": [("windrush", 2024, None)],
    "ClaphamJunctionCombo": [("windrush", 2024, None)],
}
# The stations an EXTRA_OCC line calls at on that piece of track (source names; up to two).
# Without an entry it's the piece's own end stations, which can be wrong for a line that only passes through.
EXTRA_STOPS = {
    "NorthLonLineF": ["Highbury & Islington (Rail)", "Canonbury"],
    "NorthLonLineGA": ["Canonbury"],          # the Canonbury curve: Windrush trains don't call at Dalston Kingsland
    "ClaphamJunctionCombo": ["Clapham Junction"],   # nor at Imperial Wharf
}

# Where several pieces of one line's track meet at a single point, the ways a train can run on from one to another.
# (data line, piece id): the pieces it runs on to. A piece named here runs on only to the ones it lists, of those
# named here; where it meets any other track it joins as before. Must be symmetric (build_network.py checks).
# Kennington sits "at the junction of the Charing Cross and Bank branches to the north and the Morden and Battersea
# Power Station branches to the south": "Bank branch trains all run to or from Morden"; "Charing Cross branch trains
# generally run to or from Battersea Power Station" (the extension's tunnels leave the Charing Cross branch's
# reversing loop) and some, at peak hours and all night on the Night Tube, to or from Morden. Two branches on the same
# side would be a reversal (passengers change between the branches by cross-platform passages)
# (Wikipedia, "Kennington tube station" and "Northern line extension to Battersea", checked 2026-11-18).
JOINS = {
    ("Northern", "WaterlooKenn"): ["EdgeMordenK", "BatterseaExtension"],   # Charing Cross branch (from Waterloo)
    ("Northern", "EdgeMordenJ"): ["EdgeMordenK"],                          # Bank branch (from Elephant & Castle, Borough)
    ("Northern", "EdgeMordenK"): ["WaterlooKenn", "EdgeMordenJ"],          # to Oval and Morden
    ("Northern", "BatterseaExtension"): ["WaterlooKenn"],                  # to Nine Elms and Battersea Power Station
}

# --------------------------------- tunnels with no platform levels to go on
# The FOI release covers only the Underground, so these tunnels are levelled by hand. All of them are ESTIMATES (drawn
# dashed): a few published depths, joined by straight lines. Nothing here is a survey.
#   path: pieces of track that make one profile, end to end
#   at:   (lat, lon, level in m above sea level[, metres to move the point along the path]). Positive is towards the end
#         of the path's last piece. level = ground height there - published depth.
# Ground heights: the FOI file's "ground level outside station" where it has the station, otherwise AWS Terrain Tiles
# (https://registry.opendata.aws/terrain-tiles/). Where each tunnel begins and ends (the portals): OpenStreetMap ways
# tagged tunnel=yes (https://www.openstreetmap.org/copyright), read 2026-11-29.
# NOT levelled, for want of any published depth: Shadwell to Whitechapel on the East London line (cut-and-cover, mostly
# covered, but left on the surface).
TUNNEL_LEVELS = [
    # The Thames Tunnel. "Running at a depth of 75 ft (23 m) below the river surface measured at high tide"
    # (https://en.wikipedia.org/wiki/Thames_Tunnel). High water taken as Trinity High Water, 11.4 ft = 3.5 m above
    # Ordnance Datum (Port of London Act 1968 s.89, https://assets.publishing.service.gov.uk/media/662b69bafee48e2ee6b81e65/Marked_up_Port_of_London_Act_1968__16_January_2024_.pdf):
    # 3.5 - 23 = -19.5 under the middle of the river. "The tunnel itself was begun at the depth of 63 feet" (19.2 m) in
    # the Rotherhithe shaft (https://www.british-history.ac.uk/old-new-london/vol2/pp128-137), ground 2: -17.2.
    # ASSUMED: the Wapping end is level with the Rotherhithe end.
    dict(path=["EastLonOld3"], at=[(51.50431, -0.05588, -17.2), (51.50268, -0.05401, -19.5), (51.50104, -0.05214, -17.2)]),
    # Its approaches have no published depth. ASSUMED: a steady climb from the Thames Tunnel to the street at Shadwell
    # (ground 11; left on the surface beyond), and from Rotherhithe to the portal north of Surrey Quays.
    dict(path=["EastLonOld2"], at=[(51.50431, -0.05588, -17.2), (51.51171, -0.05689, 11.0)]),
    dict(path=["EastLonOld4", "EastLonOld5"], at=[(51.50101, -0.05211, -17.2), (51.49482, -0.04870, 3.5), (51.49330, -0.04764, 2.0)]),

    # DLR to Bank. "This put the platform 41.4m under street level" (https://onecitylondon.com/article/time-to-get-lost-facts-about-bank-station/),
    # ground 14: -27.4. "Up the 1 in 17 gradient to Royal Mint Street Junction" (https://www.squarewheels.org.uk/rly/DLRgenPhots/):
    # from the portal (ground 12.7) at 1 in 17, Bank's depth is reached 682 m in. ASSUMED: level from there to Bank.
    dict(path=["BankLewisham1"], at=[(51.51230, -0.08700, -27.4), (51.51073, -0.07030, -27.4, -682),
                                     (51.51073, -0.07030, 12.7), (51.51086, -0.06926, 12.3)]),

    # DLR under the Thames to Greenwich. Cutty Sark: "the platforms are 20 metres (66 ft) below street level"
    # (https://en.wikipedia.org/wiki/Cutty_Sark_for_Maritime_Greenwich_DLR_station, citing the DLR official handbook),
    # ground 4.3: -15.7. ASSUMED: straight lines from there to the two portals. No figure was found for Island Gardens or
    # the river crossing itself, which may well be deeper than this draws it.
    dict(path=["BankLewishamA", "BankLewishamB", "BankLewishamC"],
         at=[(51.49172, -0.01495, 3.8), (51.49055, -0.01459, 3.9), (51.48176, -0.01072, -15.7),
             (51.47813, -0.01370, 7.4), (51.47804, -0.01547, 6.3)]),

    # DLR to Woolwich Arsenal. "The tunnel runs as deep as 35 metres under the Thames" (https://tunnelbuilder.com/News/DLR-Completes-Tunnel-Extension-to-Woolwich.aspx);
    # a 5.5% descent from the north, about 35 m for most of the drive, then a 1 in 20 climb from about 1.3 km of the
    # 1.8 km (https://www.tunnelsandtunnelling.com/analysis/delivering-the-dlr-extension/ and
    # https://www.tunnelsandtunnelling.com/analysis/dlr-dives-safely-under-the-thames/). So: down 35 m at 5.5% from the
    # portal by King George V (640 m), and the last 500 m climbing 25 m, which leaves Woolwich Arsenal about 10 m down.
    # Ground: 9.8 at Woolwich Arsenal, 7.3 and -0.1 where the deep stretch starts and ends.
    dict(path=["KGVtoWoolwich"], at=[(51.49029, 0.06940, -0.2), (51.49081, 0.07565, -27.7), (51.49936, 0.07383, -35.1),
                                     (51.50181, 0.06602, 3.5), (51.50195, 0.06218, 3.8)]),

    # Elizabeth line to Abbey Wood: in the open from the Victoria Dock portal past Custom House to the Connaught Tunnel,
    # through Silvertown, and from the Plumstead portal to Abbey Wood ("Custom House: above ground", "Abbey Wood: above
    # ground", https://diamondgeezer.blogspot.com/2024/01/how-deep-is-crossrail.html; where each tunnel begins and ends,
    # OpenStreetMap as above). Open stretches are at ground height. Tunnel levels are the platform estimates this piece
    # already had (Canary Wharf -19, Woolwich -7, and the values between them at the River Lea, the Connaught Tunnel and
    # under the Thames), now joined by straight lines to ground at each portal. ASSUMED: the shape of those climbs.
    dict(path=["AbbeyWoodSpur"], at=[
        (51.51776, -0.04481, -19.0), (51.50628, -0.01747, -19.0), (51.51056, 0.00886, -15.8),     # Canary Wharf, River Lea
        (51.50967, 0.02195, 2.0), (51.50990, 0.02670, 2.0), (51.50923, 0.03578, 2.4),              # Victoria Dock portal, Custom House
        (51.50876, 0.03738, 4.4), (51.50678, 0.04002, -11.9), (51.50446, 0.04149, 3.6),            # Connaught Tunnel
        (51.50321, 0.04290, 1.6), (51.50172, 0.04790, 1.5), (51.50070, 0.05617, 2.1),              # Silvertown, North Woolwich portal
        (51.49802, 0.06428, -8.5), (51.49179, 0.07081, -7.0),                                      # under the Thames, Woolwich
        (51.49035, 0.09656, 3.1), (51.49109, 0.12041, 1.3)]),                                      # Plumstead portal, Abbey Wood

    # Elizabeth line, Stepney Green junction to Pudding Mill Lane:"the eastbound tunnel is approximately 20-25 m deep"
    # (Crossrail Learning Legacy, interface NR/19, https://learninglegacy.crossrail.co.uk/wp-content/uploads/2023/05/C305-DSJ-C2-RGN-CRG03-50405-Rev-2.0-I-and-M-Close-Out-Report-for-Stepney-Green-to-Pudding-Mill-Lane-NR-19.pdf).
    # 25 m used at the Bow viaducts (ground 10.6): -14.4. The junction end meets CrossrailCentral's -14. ASSUMED: a steady
    # climb from Bow to the street at the end of this piece (the portal itself is just beyond it).
    dict(path=["StratStepLink"], at=[(51.51776, -0.04481, -14.0), (51.52820, -0.01950, -14.4), (51.53390, -0.01429, 8.1)]),

    # Heathrow (Heathrow Express tunnels, used by the Elizabeth line): "constructed at a depth of about 20m in London
    # Clay", Central Terminal Area station "at depth 24m", with 600 m of trough and cut-and-cover at the north end
    # (https://www.issmge.org/uploads/publications/6/10/2002_031.pdf). Ground 23 at Terminal 4 and the central area (FOI),
    # then 23.6, 26 and 29 northwards, and 32.5 at the portal. Terminal 4's own platforms: no figure, so the tunnels'
    # 20 m is used.
    dict(path=["HeathrowSpur"], at=[(51.45866, -0.44543, 3.0), (51.47250, -0.45500, -1.0), (51.47656, -0.44793, 3.6),
                                    (51.48441, -0.45034, 6.0), (51.49247, -0.45190, 6.0), (51.49719, -0.45183, 9.0),
                                    (51.50245, -0.44995, 32.5), (51.50591, -0.44352, 32.8)]),
    # Terminal 5: rail and Piccadilly platforms are in the one station (https://en.wikipedia.org/wiki/Heathrow_Terminal_5_station),
    # ASSUMED at one level: the FOI's Piccadilly level, 10.3. Straight to the central-area tunnels' depth where they meet.
    dict(path=["CrossrailT5"], at=[(51.47255, -0.49008, 10.3), (51.47163, -0.45811, -1.0)]),
]

# --------------------------------------------- track no longer on the map
# Hand-drawn (approximate) geometry for closed or transferred routes.
# Each: id, identity occupancy, list of (name, lat, lon, opened, closed), and optionally
# via={i: [(lat, lon), ...]}: bends to draw after stop i, so a route needn't run dead straight.
LOST = [
    # APPROXIMATE path: south from Holborn under Kingsway, then east beneath the Aldwych to the
    # station on the Strand at Surrey Street. Traced from street geography, not a survey.
    dict(id="Aldwych", occ=[("piccadilly", 1907, 1994)], depth="tube", stops=[
        ("Holborn", 51.51740, -0.12010, None, None), ("Aldwych", 51.51210, -0.11590, 1907, 1994)],
        via={0: [(51.5162, -0.1196), (51.5150, -0.1191), (51.5138, -0.1186), (51.5130, -0.1180), (51.5124, -0.1170)]}),
    # APPROXIMATE path of the C&SLR's original tunnels: north from Borough under Borough High Street,
    # under the Thames just upstream of London Bridge, to King William Street near Monument.
    dict(id="KingWilliamSt", occ=[("csl", 1890, 1900)], depth="tube", stops=[
        ("Borough", 51.50110, -0.09430, None, None), ("King William Street", 51.51090, -0.08710, 1890, 1900)],
        via={0: [(51.5028, -0.0927), (51.5043, -0.0910), (51.5057, -0.0893), (51.5072, -0.0884), (51.5089, -0.0879), (51.5101, -0.0874)]}),
    dict(id="JubileeCharingX", occ=[("jubilee", 1979, 1999)], depth="tube", stops=[
        ("Green Park", 51.50670, -0.14280, None, None), ("Charing Cross", 51.50800, -0.12470, None, None)]),
    dict(id="SouthActon", occ=[("district", 1905, 1959)], stops=[
        ("Acton Town", 51.50280, -0.28010, None, None), ("South Acton", 51.49970, -0.27000, 1905, 1959)]),
    dict(id="Ongar", occ=[("central", 1949, 1994)], stops=[
        ("Epping", 51.69370, 0.11390, None, None), ("North Weald", 51.72120, 0.15920, 1949, 1994),
        ("Blake Hall", 51.70780, 0.20010, 1949, 1981), ("Ongar", 51.71110, 0.24340, 1949, 1994)]),
    dict(id="NorthernCity", occ=[("gncr", 1904, 1913), ("metropolitan", 1913, 1937), ("northern", 1937, 1975)], depth="tube", stops=[
        ("Moorgate", 51.51860, -0.08860, None, None), ("Old Street", 51.52630, -0.08730, None, None),
        ("Essex Road", 51.54070, -0.09630, 1904, 1975), ("Highbury & Islington", 51.54600, -0.10400, None, None),
        ("Drayton Park", 51.55270, -0.10550, 1904, 1975)]),
    # Drayton Park-Finsbury Park closed Oct 1964; its Finsbury Park platforms went to the Victoria line.
    dict(id="NorthernCityFP", occ=[("gncr", 1904, 1913), ("metropolitan", 1913, 1937), ("northern", 1937, 1964)], depth="tube", stops=[
        ("Drayton Park", 51.55270, -0.10550, None, None), ("Finsbury Park", 51.56464, -0.10634, None, None)]),
    dict(id="MetAylesbury", occ=[("metropolitan", 1892, 1961)], stops=[
        ("Amersham", 51.67410, -0.60760, None, None), ("Great Missenden", 51.70350, -0.70860, 1892, 1961),
        ("Wendover", 51.76160, -0.74760, 1892, 1961), ("Stoke Mandeville", 51.78780, -0.78400, 1892, 1961),
        ("Aylesbury", 51.81370, -0.81500, 1892, 1961)]),
    dict(id="MetVerney", occ=[("metropolitan", 1894, 1936)], stops=[
        ("Aylesbury", 51.81370, -0.81500, None, None), ("Waddesdon", 51.84330, -0.87580, 1897, 1936),
        ("Quainton Road", 51.86590, -0.92680, 1894, 1936), ("Granborough Road", 51.89960, -0.93350, 1894, 1936),
        ("Winslow Road", 51.92860, -0.93900, 1894, 1936), ("Verney Junction", 51.96010, -0.93730, 1894, 1936)]),
    dict(id="Brill", occ=[("metropolitan", 1899, 1935)], stops=[
        ("Quainton Road", 51.86590, -0.92680, None, None), ("Waddesdon Road", 51.85540, -0.95790, 1899, 1935),
        ("Westcott", 51.84680, -0.98110, 1899, 1935), ("Wotton", 51.84220, -1.00590, 1899, 1935),
        ("Wood Siding", 51.83160, -1.03200, 1899, 1935), ("Brill", 51.82150, -1.05050, 1899, 1935)]),
    # St Mary's curve: the East London Railway's link to the Met and District just east of St Mary's, first used 3 Mar 1884;
    # Met and DR trains from 1 Oct 1884; the DR left the ELR 31 Jul 1905, the Met after 2 Dec 1906; Met through trains again
    # from 31 Mar 1913; passenger services withdrawn 18 Nov 1939, then empty stock only until walled off Jan 2008 (Wikipedia,
    # "St Mary's tube station" and "East London line", checked 2026-11-18). Shown as Met only, as the ELR itself is drawn.
    # APPROXIMATE path, not a survey: leaves the District ~110 m east of St Mary's, swings round to join the ELR south of
    # Whitechapel. Its two ends are junctions (name None), not stations.
    dict(id="StMarysCurve", occ=[("metropolitan", 1884, 1906), ("metropolitan", 1913, 1939)], stops=[
        (None, 51.51843, -0.06337, None, None), (None, 51.51799, -0.05766, None, None)],
        via={0: [(51.51862, -0.06250), (51.51873, -0.06150), (51.51874, -0.06050), (51.51865, -0.05950), (51.51850, -0.05880), (51.51830, -0.05820)]}),
]

# --------------------------------------- closed stations on surviving track
GHOSTS = [
    # name, lat, lon, identity, opened, closed
    # positions from each station's Wikipedia infobox (checked 2026-11-17: all within 30 m of their line's track)
    ("British Museum", 51.51750, -0.12280, "central", 1900, 1933),
    ("Wood Lane", 51.51000, -0.22420, "central", 1908, 1947),
    ("Down Street", 51.50450, -0.14740, "piccadilly", 1907, 1932),
    ("Brompton Road", 51.49760, -0.16760, "piccadilly", 1906, 1934),
    ("York Road", 51.53950, -0.12190, "piccadilly", 1906, 1932),
    ("South Kentish Town", 51.54528, -0.14167, "ccehr", 1907, 1924),
    ("City Road", 51.52972, -0.09750, "csl", 1901, 1922),
    ("Lord's", 51.53000, -0.16917, "metropolitan", 1868, 1939),
    ("Marlborough Road", 51.53666, -0.17593, "metropolitan", 1868, 1939),
    ("Swiss Cottage (Met)", 51.54366, -0.17520, "metropolitan", 1868, 1940),
    ("St Mary's", 51.51801, -0.06476, "district", 1884, 1938),  # Wikipedia's 51.51778,-0.06458 is 28 m off the track; snapped onto it
    ("Tower of London", 51.51000, -0.07667, "metropolitan", 1882, 1884),
]

# --------------------------------------------- station opening overrides
# Stations that opened later than the track they sit on (infill stations).
STATION_OPEN = {
    "Pimlico": 1972, "Tower Hill": 1884, "Wood Lane": 2008, "Langdon Park": 2007, "Pudding Mill Lane": 1996,
    "Highgate": 1941, "Goldhawk Road": 1914, "Royal Oak": 1871, "Westbourne Park": 1866,
    "Latimer Road": 1868, "Earl's Court": 1871, "Barons Court": 1905, "Stamford Brook": 1912,
    "Northfields": 1908, "Hillingdon": 1923, "West Harrow": 1913, "Rayners Lane": 1906,
    "Eastcote": 1906, "Ruislip Manor": 1912, "Ickenham": 1905, "Kensal Green": 1916,
    "South Kenton": 1933, "Upminster Bridge": 1934, "Elm Park": 1935, "Kingsbury": 1932,
    "Queensbury": 1934, "Northwood Hills": 1933, "North Harrow": 1915, "Moor Park": 1910,
    "Dollis Hill": 1909, "Wembley Park": 1894, "Preston Road": 1908, "Northwick Park": 1923,
    "Heathrow Terminal 4": 1986, "White City": 1947, "North Acton": 1923, "Bermondsey": 1999,
    "Hounslow Central": 1886, "Hounslow West": 1884, "Hounslow East": 1909, "Osterley": 1934,
    "Park Royal": 1931, "Boston Manor": 1883, "Covent Garden": 1907, "Hyde Park Corner": 1906,
    "Chorleywood": 1889, "Neasden": 1880, "Swiss Cottage": 1939, "St. John's Wood": 1939,
    "Island Gardens": 1987, "Southwark": 1999, "Mornington Crescent": 1907, "Harlesden": 1917,
    "Willesden Junction": 1915, "Battersea Power Station": 2021, "Nine Elms": 2021,
    "Barking Riverside": 2022, "Imperial Wharf": 2009, "Shepherd's Bush (Rail)": 2008,
    "Hackney Wick": 2007, "Shoreditch High Street": 2010,
    "West Acton": 1923, "Finchley Road": 1879,
    "Hanger Lane": 1947,  # opened 30 Jun 1947 (Wikipedia, "Hanger Lane tube station", checked 2026-11-18); its track from North Acton is 1920
    "West Kensington": 1874,  # opened 9 Sep 1874 (Wikipedia, "West Kensington tube station", checked 2026-11-18); track from Earl's Court is 1869/1872
    "Canary Wharf": 1991, "Canning Town (DLR)": 1998, "Canada Water (Rail)": 1999,  # infills on older DLR / ELL track
}
STATION_DROP = {"Watford Vicarage Road", "Cassiobridge"}

# Famous former names: (station name or station id, until_year, old name)
OLD_NAMES = [
    ("Barbican", 1910, "Aldersgate Street"), ("Barbican", 1924, "Aldersgate"), ("Barbican", 1968, "Aldersgate & Barbican"),
    ("Euston Square", 1909, "Gower Street"),
    # Great Portland Street: Portland Road 1863, Great Portland Street 1 Mar 1917, Great Portland Street & Regent's Park 1923,
    # Great Portland Street again 1933 (Wikipedia, "Great Portland Street tube station", checked 2026-11-18); by id, as the name comes back
    ("940GZZLUGPS", 1917, "Portland Road"), ("940GZZLUGPS", 1923, "Great Portland Street"),
    ("940GZZLUGPS", 1933, "Great Portland Street & Regent's Park"),
    # Paddington: the H&C station opened 1863 as Paddington (Bishop's Road), renamed Paddington 10 Sep 1933; the Praed Street
    # station dropped "Praed Street" 11 Jul 1947 (Wikipedia, "Paddington tube station (Circle and Hammersmith & City lines)" and
    # "Paddington tube station (Bakerloo, Circle and District lines)", checked 2026-11-18); by id, as there are three Paddingtons
    ("940GZZLUPAH", 1933, "Paddington (Bishop's Road)"), ("940GZZLUPAC", 1947, "Paddington (Praed Street)"),
    # Embankment: the District's Charing Cross 1870; the Bakerloo's deep-level station opened 1906 as Embankment, became
    # Charing Cross (Embankment) 6 Apr 1914; whole station Charing Cross 1915, Charing Cross Embankment 4 Aug 1974,
    # Embankment 12 Sep 1976 (Wikipedia, "Embankment tube station", checked 2026-11-18); "/" joins two halves' names, as at Charing Cross
    ("Embankment", 1906, "Charing Cross"), ("Embankment", 1914, "Charing Cross / Embankment"),
    ("Embankment", 1915, "Charing Cross / Charing Cross (Embankment)"), ("Embankment", 1974, "Charing Cross"),
    ("Embankment", 1976, "Charing Cross Embankment"),
    # Farringdon: opened 1863 as Farringdon Street, renamed Farringdon & High Holborn 26 Jan 1922, Farringdon 21 Apr 1936
    # (Wikipedia, "Farringdon station", checked 2026-11-18); by id, so the Elizabeth line's Farringdon (Rail) keeps its name
    ("940GZZLUFCN", 1922, "Farringdon Street"), ("940GZZLUFCN", 1936, "Farringdon & High Holborn"),
    # Charing Cross: the Bakerloo's Trafalgar Square opened 1906; the Hampstead tube's station opened 22 Jun 1907 as Charing Cross,
    # became Charing Cross (Strand) 6 Apr 1914 and Strand 9 May 1915; the two were joined as Charing Cross 1 May 1979
    # (Wikipedia, "Charing Cross tube station", checked 2026-11-18)
    ("Charing Cross", 1907, "Trafalgar Square"), ("Charing Cross", 1914, "Trafalgar Square / Charing Cross"),
    ("Charing Cross", 1915, "Trafalgar Square / Charing Cross (Strand)"),
    ("Charing Cross", 1979, "Trafalgar Square / Strand"),  # Bakerloo / Northern halves
    ("Green Park", 1933, "Dover Street"),
    ("Arsenal", 1932, "Gillespie Road"), ("St. Paul's", 1937, "Post Office"),
    ("Queensway", 1946, "Queen's Road"), ("Fulham Broadway", 1952, "Walham Green"),
    ("Acton Town", 1910, "Mill Hill Park"),
    # Oakwood: Enfield West 13 Mar 1933, Enfield West (Oakwood) 3 May 1934, Oakwood 1 Sep 1946 (Wikipedia, "Oakwood tube station", checked 2026-11-18)
    ("Oakwood", 1934, "Enfield West"), ("Oakwood", 1946, "Enfield West (Oakwood)"),
    # Archway: Highgate 1907, Archway (Highgate) 11 Jun 1939, Highgate (Archway) 19 Jan 1941, Archway Dec 1947
    # (Wikipedia, "Archway tube station", checked 2026-11-18)
    ("Archway", 1939, "Highgate"), ("Archway", 1941, "Archway (Highgate)"), ("Archway", 1947, "Highgate (Archway)"),
    ("Lambeth North", 1917, "Westminster Bridge Road"),
    ("Warren Street", 1908, "Euston Road"), ("Moorgate", 1924, "Moorgate Street"),
    ("Tower Hill", 1946, "Mark Lane"), ("Monument", 1884, "Eastcheap"),
    ("Kennington", 1890, "Kennington"), ("Shepherd's Bush Market", 2008, "Shepherd's Bush"),
    ("Hounslow West", 1925, "Hounslow Barracks"), ("Edgware Road", 1907, "Edgware Road"),
    ("Brent Cross", 1976, "Brent"), ("Chalfont & Latimer", 1915, "Chalfont Road"),
    # Neasden: Kingsbury & Neasden 1880, Neasden & Kingsbury 1910, Neasden 1932 (Wikipedia, "Neasden tube station", checked 2026-11-18)
    ("Neasden", 1910, "Kingsbury & Neasden"), ("Neasden", 1932, "Neasden & Kingsbury"),
    ("Mansion House", 1871, "Mansion House"),
    # Ladbroke Grove: Notting Hill 1864, Notting Hill (Ladbroke Road) 1869, Notting Hill & Ladbroke Grove 1880,
    # Ladbroke Grove (North Kensington) 1 Jun 1919, Ladbroke Grove 1938 (Wikipedia, "Ladbroke Grove tube station", checked 2026-11-18)
    ("Ladbroke Grove", 1869, "Notting Hill"), ("Ladbroke Grove", 1880, "Notting Hill (Ladbroke Road)"),
    ("Ladbroke Grove", 1919, "Notting Hill & Ladbroke Grove"), ("Ladbroke Grove", 1938, "Ladbroke Grove (North Kensington)"),
    # Bank: the Waterloo & City's terminus opened 8 Aug 1898 as City; the first station called Bank (C&SLR) opened 25 Feb 1900
    # (Wikipedia, "Bank and Monument stations", checked 2026-11-18)
    ("Bank", 1900, "City"), ("Bank", 1940, "Bank"),
    ("Goodge Street", 1908, "Tottenham Court Road"),  # (the Hampstead tube's "Oxford Street" joined the Central's Tottenham Court Road)
    ("Cutty Sark", 1999, "Cutty Sark"), ("Elverson Road", 1999, "Elverson Road"),
    # Heathrow: Heathrow Central 16 Dec 1977, Heathrow Central Terminals 1, 2, 3 from 3 Sep 1983, Heathrow Terminals 1, 2, 3
    # 6 Oct 1986, Heathrow Terminals 2 & 3 Jan 2016 (Wikipedia, "Heathrow Terminals 2 & 3 tube station", checked 2026-11-18)
    ("Heathrow Terminals 2 & 3", 1983, "Heathrow Central"), ("Heathrow Terminals 2 & 3", 1986, "Heathrow Central Terminals 1, 2, 3"),
    ("Heathrow Terminals 2 & 3", 2016, "Heathrow Terminals 1, 2, 3"),
    ("Aldwych", 1915, "Strand"), ("Tooting Bec", 1950, "Trinity Road (Tooting Bec)"), ("Bromley-by-Bow", 1967, "Bromley"),
    ("Kensington (Olympia)", 1946, "Kensington (Addison Road)"),
    ("Surrey Quays", 1911, "Deptford Road"), ("Surrey Quays", 1989, "Surrey Docks"),
    # Hounslow Central: opened 1 Apr 1886 as Heston & Hounslow, renamed 1 Dec 1925 (Wikipedia, "Hounslow Central tube station",
    # checked 2026-11-18); Hounslow East: opened 2 May 1909 as Hounslow Town, renamed 1 Dec 1925 (Wikipedia, "Hounslow East
    # tube station", checked 2026-11-18)
    ("Hounslow Central", 1925, "Heston & Hounslow"), ("Hounslow East", 1925, "Hounslow Town"),
    # Boston Manor: opened 1 May 1883 as Boston Road, renamed 11 Dec 1911 (Wikipedia, "Boston Manor tube station", checked 2026-11-18)
    # Northfields: Northfield (Ealing) 16 Apr 1908, Northfields & Little Ealing 11 Dec 1911, Northfields 18 Dec 1932
    # (Wikipedia, "Northfields tube station", checked 2026-11-18)
    ("Boston Manor", 1911, "Boston Road"),
    ("Northfields", 1911, "Northfield (Ealing)"), ("Northfields", 1932, "Northfields & Little Ealing"),
    # Alperton: opened 28 Jun 1903 as Perivale-Alperton, renamed 7 Oct 1910 (Wikipedia, "Alperton tube station", checked 2026-11-18)
    # Park Royal: opened 6 Jul 1931 as Park Royal, Park Royal (Hanger Hill) 1 Mar 1936, Park Royal again 1947
    # (Wikipedia, "Park Royal tube station", checked 2026-11-18); by id, as the name comes back
    ("Alperton", 1910, "Perivale-Alperton"),
    ("940GZZLUPKR", 1936, "Park Royal"), ("940GZZLUPKR", 1947, "Park Royal (Hanger Hill)"),
    # Chiswick Park: Acton Green 1879, Chiswick Park & Acton Green Mar 1887, Chiswick Park 1 Mar 1910 (Wikipedia, "Chiswick Park
    # tube station", checked 2026-11-18). Ealing Common: Ealing Common 1879, Ealing Common & West Acton 1886, Ealing Common
    # again 1 Mar 1910 (Wikipedia, "Ealing Common tube station", checked 2026-11-18); by id, as the name comes back.
    # Ravenscourt Park: Shaftesbury Road until 1 Mar 1888 (Wikipedia, "Ravenscourt Park tube station", checked 2026-11-18)
    ("Chiswick Park", 1887, "Acton Green"), ("Chiswick Park", 1910, "Chiswick Park & Acton Green"),
    ("940GZZLUECM", 1886, "Ealing Common"), ("940GZZLUECM", 1910, "Ealing Common & West Acton"),
    ("Ravenscourt Park", 1888, "Shaftesbury Road"),
    # Putney Bridge: Putney Bridge & Fulham 1880, Putney Bridge & Hurlingham 1 Sep 1902, Putney Bridge 1932 (Wikipedia, "Putney
    # Bridge tube station", checked 2026-11-18). West Kensington: opened 9 Sep 1874 as North End (Fulham), renamed 1877
    # (Wikipedia, "West Kensington tube station", checked 2026-11-18)
    ("Putney Bridge", 1902, "Putney Bridge & Fulham"), ("Putney Bridge", 1932, "Putney Bridge & Hurlingham"),
    ("West Kensington", 1877, "North End (Fulham)"),
    # Bayswater: Bayswater 1868, Bayswater (Queen's Road) & Westbourne Grove 1 Nov 1926, Bayswater (Queen's Road) 1933,
    # Bayswater (Queensway) 1946 with the suffix "gradually dropped" (no year, so not modelled) (Wikipedia, "Bayswater tube
    # station", checked 2026-11-18); by id, as the name comes back
    ("940GZZLUBWT", 1926, "Bayswater"), ("940GZZLUBWT", 1933, "Bayswater (Queen's Road) & Westbourne Grove"),
    ("940GZZLUBWT", 1946, "Bayswater (Queen's Road)"),
    # Gloucester Road: opened 1 Oct 1868 as Brompton (Gloucester Road), "Brompton" dropped 1907 (Wikipedia, "Gloucester Road
    # tube station", checked 2026-11-18). Westminster: opened 24 Dec 1868 as Westminster Bridge, renamed 1907 (Wikipedia,
    # "Westminster tube station", checked 2026-11-18)
    ("Gloucester Road", 1907, "Brompton (Gloucester Road)"), ("Westminster", 1907, "Westminster Bridge"),
    # Whitechapel: the District's station opened 6 Oct 1884 as Whitechapel (Mile End), renamed Whitechapel 13 Nov 1901
    # (Wikipedia, "Whitechapel station", checked 2026-11-18); by id, as the East London's Whitechapel kept its name.
    # St Mary's: St Mary's (Whitechapel) 3 Mar 1884, St Mary's (Whitechapel Road) 26 Jan 1923, closed 1 May 1938
    # (Wikipedia, "St Mary's tube station", checked 2026-11-18)
    ("940GZZLUWPL", 1901, "Whitechapel (Mile End)"),
    ("St Mary's", 1923, "St Mary's (Whitechapel)"), ("St Mary's", 1938, "St Mary's (Whitechapel Road)"),
    # West Ham: West Ham 1901, West Ham (Manor Road) 11 Feb 1924, West Ham again 1 Jan 1969 (Wikipedia, "West Ham station",
    # checked 2026-11-18); by id, as the name comes back. Dagenham East: Dagenham until 1949 (Wikipedia, "Dagenham East tube
    # station", checked 2026-11-18). Dagenham Heathway: Heathway 12 Sep 1932 until 1 May 1949 (Wikipedia, "Dagenham Heathway
    # tube station", checked 2026-11-18)
    ("940GZZLUWHM", 1924, "West Ham"), ("940GZZLUWHM", 1969, "West Ham (Manor Road)"),
    ("Dagenham East", 1949, "Dagenham"), ("Dagenham Heathway", 1949, "Heathway"),
    # Kilburn: Kilburn & Brondesbury 24 Nov 1879 until 25 Sep 1950 (Wikipedia, "Kilburn tube station", checked 2026-11-18).
    # Willesden Green: Willesden Green 1879, Willesden Green & Cricklewood 1 Jun 1894, Willesden Green again 1938
    # (Wikipedia, "Willesden Green tube station", checked 2026-11-18); by id, as the name comes back
    ("Kilburn", 1950, "Kilburn & Brondesbury"),
    ("940GZZLUWIG", 1894, "Willesden Green"), ("940GZZLUWIG", 1938, "Willesden Green & Cricklewood"),
    # Harrow-on-the-Hill: opened 2 Aug 1880 as Harrow, renamed 1 Jun 1894 (Wikipedia, "Harrow-on-the-Hill station", checked
    # 2026-11-18). Northwick Park: Northwick Park & Kenton 28 Jun 1923 until 15 Mar 1937 (Wikipedia, "Northwick Park tube
    # station", checked 2026-11-18). Canons Park: Canons Park (Edgware) 10 Dec 1932, suffix dropped 1933 (Wikipedia, "Canons
    # Park tube station", checked 2026-11-18)
    ("Harrow-on-the-Hill", 1894, "Harrow"), ("Northwick Park", 1937, "Northwick Park & Kenton"),
    ("Canons Park", 1933, "Canons Park (Edgware)"),
    # Moor Park: Sandy Lodge 9 May 1910, Moor Park & Sandy Lodge 18 Oct 1923, Moor Park 25 Sep 1950 (Wikipedia, "Moor Park
    # tube station", checked 2026-11-18). Croxley: Croxley Green 2 Nov 1925 until 23 May 1949 (Wikipedia, "Croxley tube
    # station", checked 2026-11-18)
    ("Moor Park", 1923, "Sandy Lodge"), ("Moor Park", 1950, "Moor Park & Sandy Lodge"),
    ("Croxley", 1949, "Croxley Green"),
    # Chorleywood: Chorley Wood Jul 1889, Chorley Wood & Chenies Nov 1915, Chorley Wood again 1934, Chorleywood 1965
    # (Wikipedia, "Chorleywood station", checked 2026-11-18). Amersham: Amersham 1892, Amersham & Chesham Bois 12 Mar 1922,
    # Amersham again 1937 (Wikipedia, "Amersham station", checked 2026-11-18); by id, as the name comes back
    ("Chorleywood", 1915, "Chorley Wood"), ("Chorleywood", 1934, "Chorley Wood & Chenies"), ("Chorleywood", 1965, "Chorley Wood"),
    ("940GZZLUAMS", 1922, "Amersham"), ("940GZZLUAMS", 1937, "Amersham & Chesham Bois"),
    # Lord's: St. John's Wood Road 13 Apr 1868, St. John's Wood 1 Apr 1925, Lord's 11 Jun 1939, closed Nov 1939
    # (Wikipedia, "Lord's tube station", checked 2026-11-18)
    ("Lord's", 1925, "St. John's Wood Road"), ("Lord's", 1939, "St. John's Wood"),
    # Waddesdon: opened 1 Jan 1897 as Waddesdon Manor, "Manor" dropped 1 Oct 1922 (Wikipedia, "Waddesdon railway station",
    # checked 2026-11-18); the Brill Tramway's Waddesdon became Waddesdon Road 1 Oct 1922 (Wikipedia, "Waddesdon Road
    # railway station", checked 2026-11-18)
    ("Waddesdon", 1922, "Waddesdon Manor"), ("Waddesdon Road", 1922, "Waddesdon"),
    # Marylebone: opened 27 Mar 1907 as Great Central, renamed 15 Apr 1917 (Wikipedia, "Marylebone tube station", checked 2026-11-18)
    # Wembley Central: Wembley for Sudbury 1 Nov 1910 until 5 Jul 1948 (Wikipedia, "Wembley Central station", checked 2026-11-18)
    ("Marylebone", 1917, "Great Central"), ("Wembley Central", 1948, "Wembley for Sudbury"),
    # Hatch End: Pinner & Hatch End 1 Jan 1897, Hatch End (for Pinner) 1 Feb 1920, Hatch End 11 Jun 1956 (Wikipedia, "Hatch End
    # railway station", checked 2026-11-18). Bushey: Bushey & Oxhey from c. 1912 until 6 May 1974 (Wikipedia, "Bushey railway
    # station", checked 2026-11-18)
    ("Hatch End", 1920, "Pinner & Hatch End"), ("Hatch End", 1956, "Hatch End (for Pinner)"),
    ("Bushey", 1974, "Bushey & Oxhey"),
    # Clapham North: opened 3 Jun 1900 as Clapham Road, renamed 13 Sep 1926 (Wikipedia, "Clapham North tube station", checked
    # 2026-11-18). Highbury & Islington: the GN&CR's station opened 28 Jun 1904 as Highbury, renamed 20 Jul 1922 (Wikipedia,
    # "Highbury & Islington station", checked 2026-11-18)
    ("Clapham North", 1926, "Clapham Road"), ("Highbury & Islington", 1922, "Highbury"),
    # Shadwell (East London): Shadwell & St. George-in-the-East 1 Jul 1900, back to Shadwell 1918 (Wikipedia, "Shadwell railway
    # station", checked 2026-11-18); by id, as the DLR's Shadwell kept its name. New Cross Gate: the former L&CR station, called
    # New Cross until 9 Jul 1923 (Wikipedia, "New Cross Gate railway station", checked 2026-11-18)
    ("910GSHADWEL", 1900, "Shadwell"), ("910GSHADWEL", 1918, "Shadwell & St. George-in-the-East"),
    ("New Cross Gate", 1923, "New Cross"),
    # Crossharbour: Crossharbour 1987, Crossharbour & London Arena 1994-2006, then Crossharbour again (Wikipedia, "Crossharbour
    # DLR station", checked 2026-11-18); by id, as the name comes back
    ("940GZZDLCLA", 1994, "Crossharbour"), ("940GZZDLCLA", 2006, "Crossharbour & London Arena"),
]

EVENTS = [
    (1863, "The world's first underground railway opens: the Metropolitan Railway, Paddington to Farringdon, steam-hauled."),
    (1864, "The Hammersmith & City Railway opens over open fields to Hammersmith."),
    (1868, "The Metropolitan District Railway opens from South Kensington to Westminster."),
    (1876, "The Metropolitan reaches Aldgate."),
    (1880, "The Metropolitan heads out of town to Harrow, the first step towards 'Metro-land'."),
    (1884, "The Inner Circle is completed, and trains run under the river to the East London Railway."),
    (1890, "The City & South London Railway opens: the world's first deep-level electric tube."),
    (1892, "The Metropolitan reaches Aylesbury, 38 miles from Baker Street."),
    (1898, "The Waterloo & City Railway ('The Drain') opens."),
    (1900, "The Central London Railway opens: the 'Twopenny Tube'."),
    (1906, "The Bakerloo and Piccadilly tubes open, built with American money by Charles Yerkes's UERL."),
    (1907, "The Hampstead Tube opens to Golders Green, then fields that soon become suburbs."),
    (1908, "The companies agree joint 'UNDERGROUND' branding and the first combined map is issued."),
    (1913, "The Metropolitan takes over the Great Northern & City Railway."),
    (1917, "Bakerloo trains reach Watford Junction."),
    (1924, "The Hampstead and City & South London tubes are joined at Camden Town: the future Northern line."),
    (1926, "The tube reaches Morden, the most southerly station."),
    (1933, "London Transport is formed, and Harry Beck's diagram map is published."),
    (1939, "War interrupts the New Works Programme. The Bakerloo takes over the Stanmore branch."),
    (1940, "The Northern line reaches High Barnet. Many stations become air-raid shelters."),
    (1946, "Post-war expansion: the Central line heads east to Stratford."),
    (1948, "The Central line's Hainault loop and West Ruislip extensions open."),
    (1949, "The Circle line appears on the map in its own colour."),
    (1961, "Metropolitan trains stop running beyond Amersham."),
    (1968, "The Victoria line opens, the first new tube across central London for 60 years."),
    (1977, "The Piccadilly line reaches Heathrow."),
    (1979, "The Jubilee line opens, taking over the Bakerloo's Stanmore branch."),
    (1987, "The Docklands Light Railway opens."),
    (1990, "The Hammersmith & City and East London lines get their own colours."),
    (1994, "The Aldwych branch and the Epping–Ongar line close."),
    (1999, "The Jubilee line extension opens to Stratford with landmark stations."),
    (2007, "London Overground is born; the East London line closes for rebuilding."),
    (2009, "The Circle line stops being a circle and becomes a 'tea-cup' via Hammersmith."),
    (2010, "The East London line reopens as part of the Overground."),
    (2015, "TfL Rail takes over Liverpool Street–Shenfield; the Overground adds lines to Enfield, Cheshunt and Chingford."),
    (2021, "The Northern line extension opens to Battersea Power Station."),
    (2022, "The Elizabeth line opens through central London."),
    (2024, "The six Overground lines get names: Lioness, Mildmay, Windrush, Weaver, Suffragette and Liberty."),
]
