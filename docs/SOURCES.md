# Sources

This file lists each source of CFNA data. Each entry gives the URL, the
version, the licence, the date of reading and what the source supplies.

## Credits that the app must show

Three data sets need attribution. The app shows these lines on a credits
screen:

- Place positions: GeoNames, https://www.geonames.org/, CC BY 4.0. Changed.
- Soil: SoilGrids, ISRIC World Soil Information, https://soilgrids.org/,
  CC BY 4.0. Changed.
- Land use in 1940: HYDE 3.2.1, Klein Goldewijk and others (2017), CC BY 3.0,
  https://doi.org/10.17026/dans-25g-gez3. Changed.

"Changed" means that CFNA moved the data to a hex grid. The other data sets
need no attribution. CFNA lists them here.

## 1. Geographic data

All dates of reading are 2026-12-25. `tools/map/sources.ts` holds the exact
download addresses and the SHA-256 of each file. Raw files do not enter the
repo.

### Natural Earth, 1:10m

- Version: 5.1.2, tag `v5.1.2` of
  https://github.com/nvkelso/natural-earth-vector (GeoJSON files).
- Licence: public domain. Read at
  https://www.naturalearthdata.com/about/terms-of-use/. The page states that
  all versions of the raster and vector data are in the public domain.
- Supplies: land, minor islands, lakes, rivers and the Suez Canal, playas, the
  Nile Delta region. Modern roads and railways guide the routes.

### ETOPO 2022, 15 arc-seconds

- Publisher: NOAA National Centers for Environmental Information.
- DOI: https://doi.org/10.25921/fd45-gt74.
- Licence: CC0 1.0. Read in the NOAA metadata record behind the DOI.
- Download: NOAA CoastWatch ERDDAP, data set `ETOPO_2022_v1_15s`,
  https://coastwatch.pfeg.noaa.gov/erddap/griddap/ETOPO_2022_v1_15s.html. The
  request covers 8.5 E to 33.5 E and 27.5 N to 38.5 N. The format is DAP2
  binary with 32-bit floats. The ERDDAP page adds a note: the data may be used
  and redistributed for free, and it has no warranty.
- Supplies: elevation bands, relief, escarpment hexsides.

### SoilGrids, WRB most probable class

- Publisher: ISRIC World Soil Information.
- Version: the layer `MostProbable` of the map service `wrb`. The publisher's
  note at https://files.isric.org/soilgrids/latest/data/wrb/00_README gives
  the original classes the date 2017.
- Licence: CC BY 4.0. Read at
  https://docs.isric.org/globaldata/soilgrids/.
- Class numbers: https://files.isric.org/soilgrids/latest/data/wrb/MostProbable.rat.json
- Supplies: salt marsh, stony desert, and part of the sand sea rule.
- Class definitions: FAO, Lecture notes on the major soils of the world,
  https://www.fao.org/4/y1899e/y1899e02.htm. It describes Arenosols of desert
  areas and inland dunes, shallow Leptosols over hard rock, and Solonchaks
  with a high content of soluble salts.

### USGS surficial geology of Africa

- Title: Surficial geology of Africa (geo7_2ag), part of Open-File Report
  97-470A, version 2.0, June 2002.
- URL: https://www.sciencebase.gov/catalog/item/60d0ff26d34e86b938aab404 and
  https://pubs.usgs.gov/publication/ofr97470A.
- Licence: the USGS states that data that it authors or produces is in the
  U.S. public domain
  (https://www.usgs.gov/faqs/are-usgs-reportspublications-copyrighted). The
  metadata of this layer gives "None" for access and use constraints.
- Limit: the report page states that the coastline and the country boundaries
  in the database contain proprietary property of ESRI. CFNA does not use
  those lines. It uses only the polygons of class `Qe` (Holocene), and only on
  a hex grid. The coastline of CFNA comes from Natural Earth.
- The metadata names a printed map as the source of the layer: Carte
  geologique internationale de l'Afrique, 1987 to 1990.
- Supplies: Holocene deposits, a part of the sand sea rule.

### HYDE 3.2.1, baseline, 1940

- Authors: Klein Goldewijk, Beusen, Doelman, Stehfest. September 2017.
- URL: https://doi.org/10.17026/dans-25g-gez3, file `HYDE3_2_1-baseline.zip`.
  The tool reads two members of the ZIP file: `cropland1940AD.asc` and
  `uopp_1940AD.asc`.
- Licence: two statements exist. The archive page gives CC0 1.0. The file
  `readme_release_HYDE3.2.1.txt` gives CC BY 3.0. CFNA obeys the stricter one,
  CC BY 3.0.
- Supplies: cultivated land and urban land in 1940. HYDE is a model.

### GeoNames

- Version: country files LY, EG, TN, MT, GR and IT of 2026-12-25 from
  https://download.geonames.org/export/dump/.
- Licence: CC BY 4.0. Read at
  https://download.geonames.org/export/dump/readme.txt.
- Supplies: the position and the modern name of each place and region in
  `data/map/features.json`. `positionSource` gives the GeoNames record number.
  The build does not read the country files.

## 2. History sources for the map

`data/map/features.json` names these ids in `evidence`. The evidence for a
place is that the source names it. CFNA uses facts only. It copies no text and
no map. All were read on 2026-12-25. The reading was a text search for places,
roads and railways. It was not a full reading.

| Id | Source | Supplies |
|---|---|---|
| `playfair1` | Playfair and others, The Mediterranean and Middle East, Volume I, HMSO, 1954. https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/ | Places, airfields and the defences of Bardia and Tobruk. Chapter 1: the railway from Alexandria. Chapter 6: the escarpment, the Sand Sea, the Qattara Depression. Chapter 19: the roads and railways of Cyrenaica |
| `howe` | Howe, Northwest Africa: Seizing the Initiative in the West, U.S. Army. https://www.ibiblio.org/hyperwar/USA/USA-MTO-NWA/ | Chapters 15, 17, 20, 27, 34: places and roads of Tunisia |
| `wiki-wdc` | https://en.wikipedia.org/wiki/Western_Desert_campaign | Places, the Via Balbia, the road from Sollum to Sidi Barrani |
| `wiki-via-balbia` | https://en.wikipedia.org/wiki/Libyan_Coastal_Highway, https://en.wikipedia.org/wiki/Via_della_Vittoria, https://it.wikipedia.org/wiki/Via_Balbia, https://de.wikipedia.org/wiki/Libysche_K%C3%BCstenstra%C3%9Fe | The two ends of the Via Balbia, the inner road from Barce to Lamluda, the date of the Via della Vittoria |
| `wiki-libya-rail` | https://en.wikipedia.org/wiki/Italian_Libya_Railways, https://en.wikipedia.org/wiki/Railway_stations_in_Libya | The five railways of Libya and their stations |
| `desert-railway` | Judd, The Desert Railway. https://www.nzsappers.org.nz/wp-content/uploads/2020/04/The-Desert-Railway.pdf (first 60 pages) | Places on the Western Desert railway |
| `qattara-rail` | https://qattara.it/files/foto/download/it/255_Storia-della-Ferrovia-del-Deserto-Occidentale.pdf | Dates of the railway extension |
| `wiki-raf-luqa` and other airfield ids | The Wikipedia pages RAF Luqa, RAF Hal Far, RAF Ta Kali, RAF Castel Benito, Maleme Airport, Heraklion International Airport, Comiso Airport, Catania-Fontanarossa Airport | Use of the airfield in the war |
| `natural-earth-roads`, `natural-earth-railroads` | Natural Earth, see section 1 | A modern road or railway passes the place |

The Wikipedia pages are secondary sources. M9 replaces them with published
history where it can.

## 3. Movement rules

The engine agent of M3 read these sources on 2026-12-25. `docs/rules/03-movement.md`
states which number comes from which source. All other movement numbers are
initial values for tuning in M9.

| Source | Address | Supplies |
| --- | --- | --- |
| U.S. War Department, FM 101-10 (June 1941), paragraph 38 | https://ibiblio.org/hyperwar/USA/ref/FM/PDFs/FM101-10.pdf | March rates of foot troops, trucks and armoured cars; time to climb |
| U.S. War Department, TM-E 30-451 (1945), chapter 6 section 6 | https://lonesentry.com/manuals/tme30/ch6sec6.html | Daily distance of motorised and armoured divisions |
| U.S. War Department, TM-E 30-451 (1945), chapter 4 | https://ibiblio.org/hyperwar/Germany/HB/HB-4.html | Width of a division defence sector; basis of the stacking limit |
| A. Toppe and others, Desert Warfare: German Experiences in World War II | https://www.ibiblio.org/hyperwar/USA/CSI/CSI-Desert/toppe.asp.html | Movement in dunes, escarpment crossings, salt marsh, visibility |
| I. S. O. Playfair, The Mediterranean and Middle East, volume I, chapter XV | https://ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-15.html | Distance of desert patrols, used as a plausibility check |

U.S. government works are in the public domain. CFNA takes facts from these
texts and copies no text.

## 4. Sources that CFNA did not use

- HYDE 3.3 (CC BY 4.0): the download server asks for a browser check.
- GSDS30, a 30 m map of sand dunes, https://zenodo.org/records/10441041
  (CC BY 4.0): the server refused the download tool. The file list also shows
  no tile that starts at 30 E. M9 can use it for dune belts.
- The NZETC text of the New Zealand official history: the server refused the
  download tool.
