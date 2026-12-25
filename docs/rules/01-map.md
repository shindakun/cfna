# Rules 01: Map

This file states the grid, the file formats and the derivation of the terrain.
`docs/DESIGN.md` sections 4 and 6 are the authority.
`docs/SOURCES.md` lists the source of each data set and its licence.

## 1. Grid

The module `tools/map/grid.ts` holds these formulas. It is pure. It imports
nothing. M2 can move it into `src/`.

| Item | Value |
|---|---|
| Map box | 9.0 E to 33.0 E, 28.0 N to 38.0 N, WGS 84 |
| Hex | 10 km centre to centre, pointy-top |
| Columns | 227 (column 0 is the west edge) |
| Rows | 129 (row 0 is the north edge) |
| Hexes | 29,283 |
| Storage | odd-r offset: odd rows shift east by half a hex |

The design says about 128 rows. 128 rows leave a strip of 6 to 9 km open at
28.0 N. Row 128 closes it. Only small notches between the lowest hex corners
stay open. The deepest one is 0.6 km.

### 1.1 Projection

The projection is equirectangular. The standard parallel is 32 N. The earth
radius is 6371 km. The code uses these rounded constants, so that each
computer gets the same numbers:

- `KM_PER_DEG_LAT = 111.194927` (6371 * pi / 180)
- `KM_PER_DEG_LON = 94.298646` (6371 * pi / 180 * cos 32)
- `ROW_KM = 8.660254` (10 * sqrt(3) / 2)

Map coordinates are kilometres. `x` grows east from 9.0 E. `y` grows south
from 38.0 N.

```
x = (lon - 9) * KM_PER_DEG_LON
y = (38 - lat) * KM_PER_DEG_LAT
```

The scale is true east to west only at 32 N. At 38 N, 10 km on the map is
9.3 km on the ground. At 28 N it is 10.4 km. The scale is true north to south.

### 1.2 Hex to coordinates

```
x = 10 * (col + 0.5 * (row mod 2))
y = ROW_KM * row
lon = 9 + x / KM_PER_DEG_LON
lat = 38 - y / KM_PER_DEG_LAT
```

The centre of hex (0, 0) is at 9.0 E, 38.0 N.

### 1.3 Coordinates to hex

```
r = y / ROW_KM
q = x / 10 - r / 2
s = -q - r
```

Round q, r and s to integers. Then recompute the value with the largest
rounding error from the other two, so that q + r + s = 0. Then:

```
row = r
col = q + (r - (r mod 2)) / 2
```

These formulas use floating point. Use them for display and for tools. Rules
use integer hex coordinates only.

### 1.4 Directions and hexsides

One number names a direction and the hexside that it crosses.

| Bit | Side | Even row (col, row) | Odd row (col, row) |
|---|---|---|---|
| 0 | east | +1, 0 | +1, 0 |
| 1 | north-east | 0, -1 | +1, -1 |
| 2 | north-west | -1, -1 | 0, -1 |
| 3 | west | -1, 0 | -1, 0 |
| 4 | south-west | -1, +1 | 0, +1 |
| 5 | south-east | 0, +1 | +1, +1 |

The opposite side is `(side + 3) mod 6`. The file stores each hexside in both
hexes. The two bits always agree. No hexside bit points out of the grid.

## 2. Files

### 2.1 public/map/theatre.bin

Little-endian. The size is 10 + 227 * 129 * 8 = 234,274 bytes.

Header, 10 bytes: the ASCII text `CFNA`, then three unsigned 16-bit integers:
version (1), columns (227), rows (129).

Then one record of 8 bytes for each hex. Records go west to east, then north
to south. The record index is `row * 227 + col`.

| Byte | Content |
|---|---|
| 0 | terrain id |
| 1 | elevation band, 0 to 15 |
| 2 | escarpment hexsides, bits 0 to 5 |
| 3 | wadi or river hexsides, bits 0 to 5 |
| 4 | road, bits 0 to 5 |
| 5 | track, bits 0 to 5 |
| 6 | railway, bits 0 to 5 |
| 7 | flags |

A road, track or rail bit means that the line crosses that hexside.

Flag bits: 0 port, 1 airfield, 2 water source, 3 town, 4 fortress,
5 impassable. Bits 6 and 7 are 0 in every field that uses bits.

Terrain ids:

| Id | Terrain | Id | Terrain |
|---|---|---|---|
| 0 | sea | 7 | hills |
| 1 | coast | 8 | mountains |
| 2 | flat desert | 9 | escarpment edge |
| 3 | stony desert | 10 | cultivated |
| 4 | sand sea | 11 | urban |
| 5 | salt marsh | 12 | delta |
| 6 | rough | 13 | wadi |

### 2.2 public/map/theatre.json

| Key | Content |
|---|---|
| `version` | 1, the same number as in `theatre.bin` |
| `cols`, `rows`, `hexKm` | 227, 129, 10 |
| `projection` | type, standard parallel, earth radius, origin, the three constants, layout |
| `features` | one entry for each place |
| `names` | one label for each place and each region |

A feature has `id`, `name`, `kinds`, `col`, `row`, `lon`, `lat`,
`portKgPerDay`, `airfieldSize` and `waterKgPerDay`. The last three are null.
M5, M7 and M9 fill them. `kinds` holds one or more of `port`, `airfield`,
`town`, `fortress`, `water` and `named`. `named` sets no flag.

A name has `id`, `name`, `kind` (`place` or `region`), `col` and `row`. A place
also has `modernName`, the GeoNames spelling.

### 2.3 data/map/features.json

This is the hand-authored input. It holds `sources`, `places`, `routes` and
`regions`. Each place names the GeoNames record of its position and one or
more sources of evidence. Each route is an ordered list of place ids.

## 3. Terrain

The tool samples each hex. The raster cells are 0.01 degrees. A hex holds
about 95 cells. The elevation cells are 15 arc-seconds. A hex holds about 520.

The first rule that applies sets the terrain. The limits are CFNA design
choices. `LIMITS` in `tools/map/classify.ts` holds them.

| Order | Terrain | Rule | Data |
|---|---|---|---|
| 1 | sea | land covers less than 20 % of the hex | Natural Earth land, minor islands, lakes |
| 2 | urban | built-up area in 1940 covers 5 % or more | HYDE 3.2.1 |
| 3 | coast | land covers less than 80 % | Natural Earth |
| 4 | delta | the Nile Delta polygon covers 50 % or more | Natural Earth regions |
| 5 | salt marsh | Solonchak soil, or a playa, covers 50 % or more | SoilGrids, Natural Earth playas |
| 6 | mountains | relief is 500 m or more | ETOPO 2022 |
| 7 | hills | relief is 250 m or more | ETOPO 2022 |
| 8 | cultivated | cropland in 1940 covers 25 % or more | HYDE 3.2.1 |
| 9 | escarpment edge | the hex has an escarpment hexside | ETOPO 2022 |
| 10 | sand sea | Arenosol soil on Holocene deposits covers 50 % or more, in a group of 30 hexes or more | SoilGrids and USGS |
| 11 | rough | relief is 120 m or more | ETOPO 2022 |
| 12 | stony desert | Leptosol soil covers 50 % or more | SoilGrids |
| 13 | flat desert | all other land | |

- Relief is the height between the 5th and the 95th percentile of the land
  cells in the hex.
- Lakes count as water.
- Solonchaks have a high content of soluble salts. Arenosols include the soils
  of desert sands and dunes. Leptosols are shallow soils over hard rock.
  `docs/SOURCES.md` lists the definitions.
- No rule gives `wadi`. No open source of wadis is verified.

### 3.1 Result

| Terrain | Hexes | Terrain | Hexes |
|---|---|---|---|
| sea | 14,978 | hills | 737 |
| coast | 624 | mountains | 874 |
| flat desert | 3,495 | escarpment edge | 955 |
| stony desert | 4,996 | cultivated | 928 |
| sand sea | 1,132 | urban | 54 |
| salt marsh | 124 | delta | 222 |
| rough | 164 | wadi | 0 |

### 3.2 Elevation bands

The band comes from the mean height of the land cells. Sea hexes have band 0.
On land, band 0 is below sea level.

| Band | Metres | Band | Metres |
|---|---|---|---|
| 0 | below 0 | 8 | 400 to 499 |
| 1 | 0 to 49 | 9 | 500 to 599 |
| 2 | 50 to 99 | 10 | 600 to 799 |
| 3 | 100 to 149 | 11 | 800 to 999 |
| 4 | 150 to 199 | 12 | 1000 to 1249 |
| 5 | 200 to 249 | 13 | 1250 to 1499 |
| 6 | 250 to 299 | 14 | 1500 to 1999 |
| 7 | 300 to 399 | 15 | 2000 and more |

### 3.3 Escarpment hexsides

The tool draws 5 parallel profiles from hex centre to hex centre. The profiles
cover 4.8 km of the hexside. On each profile it finds the largest height
change within 2.5 km. The hexside is an escarpment when the median change is
90 m or more.

Two cases have no escarpment bit: a hex with mountain relief, and a pair of
hexes that both have hill relief. The terrain states the slope there.

The file does not say which side is higher. Compare the elevation bands. The
bands of the two hexes can be equal.

### 3.4 Rivers

The river bits come from Natural Earth. The tool moves each line to the
nearest hex corners and joins them along hexsides. The lines are the Nile, the
Rosetta Branch, the Damietta Branch and the Suez Canal.

## 4. Roads, rail and places

The tool finds the cheapest land path between each two places of a route. A
path stays near the straight line. Most roads and the Egyptian railway also
prefer hexes that a modern line of Natural Earth crosses. That guide shows
the modern alignment, not the alignment of 1940.

The road field holds main roads only. The track field is empty. The map shows
one state. It has no dates.

A place on a small cape can fall in a sea hex. It moves to the adjacent hex
with the most land. Four places move: Valletta, Bizerte, Augusta, Hammamet.

La Goulette carries the port flag of Tunis. The centre of Tunis is not beside
a sea hex.

## 5. How to rebuild

```
$env:TEMP = 'Z:\tmp'; $env:TMP = 'Z:\tmp'
node tools/map/build.mjs
```

The tool needs Node 26. It needs no package. It downloads 214 MB one time to
the folder in `CFNA_GEO_CACHE`. The default is `Z:\cache\cfna-geo`. Set the
variable on a computer that has no drive Z:. The tool checks the SHA-256 of
each file on each run. It stops when a checksum is wrong.

The tool writes the two files in `public/map/`. It writes four pictures to
`tools/map/out/`. Git ignores that folder. Look at the pictures after each
change.

| Command | Result |
|---|---|
| `npx vitest run tools/map` | tests of the grid, the readers and the finished files |
| the same with `CFNA_GEO_TEST=1` | also rebuilds the map and compares each byte |

## 6. Known gaps for M9

Terrain:

- Wadis: no hex and no hexside.
- Qattara Depression: the north part is salt marsh. The rest of the floor is
  flat desert, stony desert or sand. Playfair calls the depression almost
  impassable. No hex has the impassable flag.
- Smaller sand areas and narrow dune belts are flat or stony desert. The
  limit of 30 hexes removes them.
- Stony desert covers 4,996 hexes. SoilGrids is a model of soil.
  Shallow soil over rock is only an indication of a stony surface. Compare it
  with going maps of the period.
- Cultivated land comes from the HYDE model of 1940. Compare it with maps of
  the period.
- Lake Mariut, Lake Manzala and the other delta lagoons are delta or coast.

Features:

- Port capacity, airfield size and water yield: all null.
- Water sources: none.
- Tracks and secondary roads: none.
- Airfields: 12 only. Playfair also names airfields at Apollonia, Barce,
  Maraua, Soluch and El Magrun.
- Fortresses: Bardia and Tobruk only.
- Fort Capuzzo, Sofafi, Buerat, Similla and Belhamed: no verified position.
- The Tripoli to Garian railway stops at Azizia. It went on to Vertice 31.
- Railways of Tunisia and of the Nile Delta: none.

Dates:

- The Egyptian railway stops at Mersa Matruh, as in 1940. The line reached
  Misheifa in November 1941 and Capuzzo in March 1942. Belhamed came later.
- Italian engineers built the paved road from the frontier to Sidi Barrani
  from September to December 1940. The map shows it.
- The class of the road from Sidi Barrani to Mersa Matruh in 1940 has no
  verified source.
