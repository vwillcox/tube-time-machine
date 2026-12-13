# Attribution

Tube Time Machine is a personal, non-commercial project. It is not affiliated with or endorsed by Transport for London (TfL). Because the track and station data is licensed CC BY-NC, the whole project must stay non-commercial.

The MIT licence in `LICENSE` covers the code only. The data, maps and other third-party material in this repository (including `data/network.json`, `data/thames.json`, `tools/raw/`, `maps/` and `tools/live/samples/`) keep the licences listed in this file.

## Data

| Data | Source | Licence | Link |
| --- | --- | --- | --- |
| Track and station positions | Oliver O'Brien, Tube Creature data, derived from OpenStreetMap | CC BY-NC; OpenStreetMap data under ODbL | https://github.com/oobrien/vis |
| River Thames outline | OS Open Data, via Tube Creature | Open Government Licence (OGL) | https://github.com/oobrien/vis/tree/master/tubecreature/data |
| Platform depths | TfL Freedom of Information release FOI-0493-2223 (not in the public repository: download it from the link into `tools/raw/tfl_station_depths_FOI-0493-2223.csv` to rebuild the data) | TfL FOI disclosure | https://tfl.gov.uk/corporate/transparency/freedom-of-information/foi-request-detail?referenceId=FOI-0493-2223 |
| Elizabeth line depths | Estimates, based on a Crossrail cross-section as described by Diamond Geezer | Estimates, not official | https://diamondgeezer.blogspot.com/2024/01/how-deep-is-crossrail.html |
| Other tunnel depths (Thames Tunnel and approaches, DLR tunnels, Elizabeth line at Heathrow and Stepney–Stratford) | Rough estimates from a few published figures (Crossrail Learning Legacy, an ISSMGE paper on Heathrow Express, Tunnels and Tunnelling, Tunnelbuilder, Port of London Act 1968, British History Online, Wikipedia and others); each is listed beside its value in `tools/history.py` (`TUNNEL_LEVELS`) | Figures only; estimates, not official | see `tools/history.py` |
| Tunnel mouths for those tunnels and for the Elizabeth line to Abbey Wood | OpenStreetMap ways tagged `tunnel=yes`, read 2026-11-29 | ODbL, © OpenStreetMap contributors | https://www.openstreetmap.org/copyright |
| Opening, closure and line history | Compiled by hand for this project (`tools/history.py`) from Wikipedia, the London Transport Museum and Douglas Rose's *The London Underground: A Diagrammatic History* | Facts only (years), simplified | |
| Ground heights | AWS Terrain Tiles (terrarium), using Environment Agency LIDAR for London | OGL for the LIDAR | https://registry.opendata.aws/terrain-tiles/ |
| Base maps and 3D ground image | OpenFreeMap vector styles, using OpenMapTiles schema and OpenStreetMap data | © OpenMapTiles, © OpenStreetMap contributors (ODbL) | https://www.openstreetmap.org/copyright |
| Historic OS maps (optional) | National Library of Scotland, served by MapTiler with the user's own key | See NLS terms | https://maps.nls.uk/projects/api/ |

Notes: tunnel depths between stations are interpolated. The geology on the cut face is a simplified illustration. Apart from the estimated tunnels above, the DLR and Overground are shown at street level.

## Live trains (TfL Open Data)

Powered by TfL Open Data.

Contains OS data © Crown copyright and database rights 2016.

Geomni UK Map data © and database rights [2019].

- Source: the TfL Unified API (https://api.tfl.gov.uk), the `/Line/{id}/Arrivals` and `/Line/{id}/Status` endpoints. Nothing is requested until the user switches Live trains on.
- Licence: free for any use, with attribution, under TfL's Transport Data Service terms: https://tfl.gov.uk/corporate/terms-and-conditions/transport-data-service
- An optional TfL app key, which the user gets for free from https://api-portal.tfl.gov.uk/, raises the request limit. The key is kept in the user's browser and sent only to TfL.
- Train positions are estimated by the app from TfL's arrival predictions, which are about a minute old when they arrive. They are not TfL's own positions and may be wrong.
- Recorded samples of the feed in `tools/live/samples/` are used for testing and demos.
- Use of TfL data does not imply that TfL endorses this project, and the project is not affiliated with TfL.

## Future proposals

Past today, the timeline shows extensions and new lines that are being discussed (`data/future.json`, built by `tools/build_future.py`). Checked on 29 November 2026.

- These are proposals, not plans. Most are unfunded, and some are paused or shelved.
- Each possible opening date is given as its source states it, with who said it and when. Where no credible source gives a date, none is shown, and the proposal appears only with "Show proposed extensions". Dates like these often slip.
- Routes are indicative: smooth curves through the proposed station sites, drawn for this project. They are not traced from any TfL map or consultation drawing. Station sites are approximate.
- Summaries are written for this project.
- Sources: TfL (tfl.gov.uk, including FOI responses) and TfL's consultations (haveyoursay.tfl.gov.uk); GOV.UK (Bakerloo line extension and Crossrail 2 safeguarding; HS2 reset statement, 19 May 2026); Wikipedia; Three Rivers District Council; Hertfordshire County Council; and reporting by London Now, IanVisits and Time Out. Each proposal's own links are in its card in the app and in `data/future.json`.
- Crossrail 2 has no official colour: the app uses its own.

## Ghost station videos

Ghost View (`js/features/ghostview.js`, list in `data/ghost-videos.json`) embeds films of disused stations,
tunnels and closed track from YouTube. They are not hosted, copied or downloaded here: each plays from
YouTube's privacy-enhanced player (youtube-nocookie.com), and only after you pick it. All rights stay with
their creators, who are credited by channel name beside every film, with a link to watch it on YouTube.
Every entry was checked on 2026-11-29 against YouTube's public oEmbed endpoint (it exists, its title and
channel are as listed, and its owner allows embedding). The "Above ground today" button is a plain link to
Google Maps Street View; no Google API or key is used. The explorer figure is this project's own drawing.

## Libraries and fonts

- MapLibre GL JS 4.7.1, from unpkg.
- three.js 0.169.0, from jsDelivr.
- Fraunces and Inter, from Google Fonts.

CARTO is no longer used.

## Map copyright

In the UK an anonymous work is protected for 70 years after publication, and a named author's work for 70 years after death.

- F. H. Stingemore died in 1954. His maps entered the UK public domain on 1 January 2025.
- MacDonald Gill died in 1947. His maps are public domain.
- Harry Beck died in 1974. His maps stay in copyright until the end of 2044.
- TfL owns the current Tube map design and trademarks, and licenses them through Pindar Creative: https://tfl.gov.uk/info-for/business-and-advertisers/map-licensing. TfL's online map PDFs are for personal use only.
- London Transport Museum image licensing: https://ltmuseum.co.uk/image-licensing
- The network drawn in this app is original, made from open data. It is not a copy of any TfL map.

## Archive maps

Listed from `data/maps.json`. The web copies are in `maps/`; the original downloads (from the source links below) are not in the public repository. All 22 are in the app. The 13 that are lined up on the live map as overlays have their control points in `tools/georef_points.json`, `tools/warp_points.json` and `tools/georef_out/`. The 1913 and 1914 scans: Source gallica.bnf.fr / BnF.

| Year | Title | Credit | Licence | Source | Downloaded |
| --- | --- | --- | --- | --- | --- |
| 1867 | Metropolitan Railway and its extensions | Kell Brothers for the Metropolitan Railway | Public domain | [source](https://commons.wikimedia.org/wiki/File:Metropolitan_Railway_Map%2C_c_1867.jpg) | yes |
| 1888 | District Railway county map | Metropolitan District Railway guide | Public domain | [source](https://commons.wikimedia.org/wiki/File:DISTRICT%281888%29_p027_-_District_Railway_County_Map.jpg) | yes |
| 1897 | District Railway miniature map of London | Metropolitan District Railway | Public domain | [source](https://commons.wikimedia.org/wiki/File:The_District_Railway_Miniature_Map_of_London%2C_1897.png) | yes |
| 1897 | London's underground railways (Meyers Konversations-Lexikon) | Meyers Konversations-Lexikon | Public domain | [source](https://commons.wikimedia.org/wiki/File:London_Subway_-_Meyers_Konversations-Lexikon_Bd._16_1897.jpg) | yes |
| 1899 | Central London railway termini | J. G. Bartholomew | Public domain | [source](https://commons.wikimedia.org/wiki/File:Railway_Map_of_Central_London_1899.png) | yes |
| 1905 | Railways in central London (Royal Commission on London Traffic) | Royal Commission on London Traffic | Public domain | [source](https://commons.wikimedia.org/wiki/File:Map_of_Railways_in_Central_London%2C_1905.jpg) | yes |
| 1906 | 'London's Latest Tube' advert for the Piccadilly | Great Northern, Piccadilly & Brompton Railway | Public domain | [source](https://commons.wikimedia.org/wiki/File:London%27s_Latest_Tube_%281906_advert%29.jpg) | yes |
| 1907 | Baedeker's map of London | Karl Baedeker | Public domain | [source](https://commons.wikimedia.org/wiki/File:Baedeker_London_1907.jpg) | yes |
| 1908 | The first joint 'UNDERGROUND' map | Underground Electric Railways of London | Public domain | [source](https://commons.wikimedia.org/wiki/File:Tube_map_1908.jpg) | yes |
| 1908 | UNDERGROUND map (second printing) | Underground Electric Railways of London | Public domain | [source](https://commons.wikimedia.org/wiki/File:Tube_map_1908-2.jpg) | yes |
| 1908 | Brief guide to London: railway map | D. H. Evans & Co. | Public domain (no known restrictions) | [source](https://commons.wikimedia.org/wiki/File:Brief_guide_to_London_%281908%29_%2814776382024%29.jpg) | yes |
| 1913 | Underground: what to see and how to see it | Electric Railway House (BnF Gallica scan) | Public domain | [source](https://commons.wikimedia.org/wiki/File:Map_of_London._Underground._Electric_railways._What_to_see_and_how_to_see_it._Stations_everywhere..._-_btv1b8459247b_%281_of_2%29.jpg) | yes |
| 1914 | Underground map of London | Johnson, Riddle & Co. (BnF Gallica scan) | Public domain | [source](https://commons.wikimedia.org/wiki/File:Underground_map_of_London_-_btv1b8459859m.jpg) | yes |
| 1915 | Baedeker's railway map of central London | Karl Baedeker | Public domain | [source](https://commons.wikimedia.org/wiki/File:Railway_Map_of_Central_London%2C_1915.jpg) | yes |
| 1915 | 'Wonderground' map of London Town | MacDonald Gill (d. 1947) | Public domain | [source](https://commons.wikimedia.org/wiki/File:Wonderground_Map_of_London_Town.jpg) | yes |
| 1920 | London's tubes (Electric Railway Journal) | Electric Railway Journal | Public domain (no known restrictions) | [source](https://commons.wikimedia.org/wiki/File:Electric_railway_journal_%281920%29_%2814757920221%29.jpg) | yes |
| 1926 | Underground map by F. H. Stingemore | F. H. Stingemore (d. 1954) | Public domain in the UK since 2025 | [source](https://commons.wikimedia.org/wiki/File:Tube_map_1926.jpg) | yes |
| 1928 | Bacon's pocket map of London | G. W. Bacon & Co. | Public domain | [source](https://commons.wikimedia.org/wiki/File:Bacons-Pocket-London-46.jpg) | yes |
| 1928 | 'Wonderground' map (1928 reissue) | MacDonald Gill (d. 1947) | CC0 / public domain | [source](https://commons.wikimedia.org/wiki/File:Leslie_MacDonald_Gill%27s_famous_%E2%80%98Wonderground%E2%80%99_map_of_London.jpg) | yes |
| 1934 | Bacon's map of London | G. W. Bacon & Co. | Public domain | [source](https://commons.wikimedia.org/wiki/File:London_map_-_Bacon_-_1934.jpg) | yes |
| 1935 | Map of London tube stations | Edward Stanford Ltd | Public domain | [source](https://commons.wikimedia.org/wiki/File:Map_of_London_tube_stations_-_1935_-_Edward_Stanford_Ltd.jpg) | yes |
| 1946 | Proposed new railways (Railway (London Plan) Committee) | Ministry of War Transport | Crown copyright expired | [source](https://commons.wikimedia.org/wiki/File:Report_to_the_Minister_of_War_Transport_21_January_1946_Map_2.png) | yes |

## Rolling stock models

The 3D trains in `models/stock/` (shown in the Rolling stock gallery and used by the 3D views) are this
project's own interpretations, generated from scratch in Blender by `tools/stock/`. Their proportions come
from published dimensions (car lengths, widths and heights in TfL rolling stock data sheets and public
references), and their colours from public photographs. They carry no logos, roundels, TfL trademarks or
New Johnston lettering, and are not official models of any train.
