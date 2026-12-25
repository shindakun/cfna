# Rules 13: Map View

This file states how `src/render` draws the map. `docs/DESIGN.md` section 13 is
the authority. `src/render/api.ts` is the contract with the app.

## 1. Structure

| File | Content |
|---|---|
| `index.ts` | `createMapView` |
| `view.ts` | joins layers, camera, input and frames |
| `geometry.ts` | world space, screen picking math, hex corners |
| `camera.ts` | pan, zoom, limits |
| `gestures.ts` | pointer events to tap, drag, pinch, long press, fling |
| `input.ts` | canvas events and keys |
| `fields.ts` | smooth shore, relief and sea depth from the hex data |
| `patterns.ts` | terrain marks |
| `terrain.ts` | terrain, grid, overlays, highlight |
| `ribbon.ts`, `mapLines.ts` | roads, rail, rivers, canal, escarpments |
| `places.ts`, `labelLayout.ts`, `labels.ts` | symbols and names |
| `counterLayout.ts`, `counterAtlas.ts`, `units.ts` | counters |
| `paths.ts` | paths, arrow heads, selection ring |
| `palette.ts` | colours |
| `lab.ts`, `labTypes.ts` | the page `render-lab.html` |

`geometry`, `camera`, `gestures`, `labelLayout`, `counterLayout`, `places` and
`fields` use no DOM. Unit tests cover them.

## 2. World space

One world unit is one hex width (10 km). x grows to the east. y grows to the
north. The centre of hex (0, 0) is the origin. Rows are 0.866 units apart.

`ViewState` uses offset coordinates. The view on hex (141, 77) has the centre
141, 77. Between two rows the half-hex shift changes linearly.

Picking uses math only: screen point, world point, cube rounding, hex. The
canvas size in CSS pixels goes into the math. The device pixel ratio does not.

## 3. Techniques

The view uses `WebGLRenderer` and own shaders. All layers are flat. The render
order decides what is on top. No layer uses the depth buffer.

| Order | Layer | Draw calls |
|---|---|---|
| 0 | terrain, overlay, highlight, grid | 1 |
| 1 | rivers, escarpments, rail, roads | 1 |
| 2 | place symbols | 1 |
| 3 | paths | 1 when paths exist |
| 4 | counters | 1 when units exist |
| 5 | selection ring | 1 when a hex is selected |
| 6 | names | 1 |

### 3.1 Terrain

The terrain is one rectangle. The fragment shader finds the hex of each pixel
and reads the hex data from a 227 by 129 texture.

The alternative was an instanced mesh of 29,283 hexes with one flat colour
each. This table gives milliseconds for one frame of 390 by 844 CSS pixels at
ratio 2. The software renderer is SwiftShader. It shows the relative cost.

| Zoom, px per hex | Rectangle, software | Instances, software | Both, RTX 3070 |
|---|---|---|---|
| 1.7 | 28 | 321 | 0.3 |
| 7.6 | 112 | 290 | 0.3 |
| 36 | 113 | 252 | 0.2 to 0.3 |
| 90 | 105 | 240 | 0.2 to 0.3 |

The rectangle also permits a smooth shore, relief, patterns and overlays with
no more geometry.

- `buildFields` makes a texture with 5 samples in each hex width. It holds
  land, relief shade, height and distance from land.
- The shoreline is the middle value of the land field. The centre of each land
  hex is land and the centre of each sea hex is sea. A test checks all hexes.
- The light comes from the north-west. Rough, hill, mountain and escarpment
  hexes get small extra relief. It is decoration, not data.
- Class borders bend a little and blend over 0.2 hex. The class at a hex
  centre never changes. The grid shows the exact hex.
- The grid fades in between 9 and 26 pixels per hex. The patterns fade in
  between 15 and 34.

### 3.2 Lines

A line is a strip of triangles. The vertex shader sets its width in CSS pixels.
All map lines are in one mesh. A line with two ends in a hex makes one curve
through the hex. Other counts make straight lines to the centre.

| Line | Style |
|---|---|
| road | red with a dark edge |
| railway | black with cross ties. It runs 0.13 hex south of a road on the same hexside |
| track | brown dashes. The map file has no track yet |
| river | blue with dark banks |
| canal | light blue with wide dark banks |
| escarpment | brown crest with teeth that point to the low side |

The file does not name the canal. The canal is the watercourse that touches
both Port Said and Suez.

The low side of an escarpment is the lower elevation band. For equal bands the
mean of each hex and its neighbours decides. For equal means the line has no
teeth.

### 3.3 Names

A canvas atlas holds each symbol and each name at the device resolution. The
shader puts each one on whole device pixels. The text has a constant size, so
it stays sharp at each zoom. An HTML overlay needs a style change for each
label in each frame, and elements beside the canvas of the app. The atlas needs
one draw call and no DOM. The HTML overlay was not built or measured.

`placeLabels` runs one time for each map. It steps through 24 zoom steps. At
each step it adds names in order of importance where space is free. A name then
stays at all nearer zooms. A pan changes nothing, so no name blinks. The
position beside the symbol with the least land below the text wins. A name
never crosses the edge of the map.

Below 24 pixels per hex a formation marker hides the minor names that it
covers. In a hex with units the name moves below the counters. At near zoom the
symbol moves above them.

The view adds names of seas and countries. They are decoration.

## 4. Palette

| Terrain | Colour | Mark at near zoom |
|---|---|---|
| sea | `#a9cdcf` to `#6d9fb0` by distance | lines along the shore |
| coast | `#efe0b4` | none, dark shoreline |
| flat desert | `#ead29c` | none |
| stony desert | `#d9bf90` | small stones |
| sand sea | `#f0c878` | dune curves |
| salt marsh | `#b7c3b8` | water lines and reeds |
| rough | `#c7a273` | broken angles |
| hills | `#bf9a68` | round tops |
| mountains | `#a37a55` | sharp peaks |
| escarpment edge | `#d3b27f` | teeth on the hexside |
| cultivated | `#bcc47c` | crop rows |
| urban | `#a08d84` | blocks |
| delta | `#8fb364` | palms |
| wadi | `#cdb88c` | dashed bed |

All colours are sRGB values. The shaders write them with no conversion.

| Nation | Counter | Nation | Counter |
|---|---|---|---|
| de | `#5b6870` | nz | `#2b2f38` |
| it | `#3f7350` | in | `#7a4a86` |
| uk | `#b4573d` | za | `#2a7f86` |
| us | `#66702f` | pl | `#a8324c` |
| fr | `#2f5f9e` | gr | `#8fc3e0` |
| au | `#8a5a2b` | other | `#e9e2d2` |

A test checks a contrast of 4.5 or more between counter and text.

## 5. Counters

A counter shows the symbol, the echelon mark, the label, the nation code and a
strength bar. The label and the nation code show when the counter is 37 CSS
pixels wide or more.

| Relation | Shape | Border | Mark |
|---|---|---|---|
| own seat | square | wide, yellow | yellow corner at the top left |
| same side | square | thin, cream | none |
| enemy | square with cut corners | wide, red | none |

A selected counter has a white ring. The shape and the corner mark work with no
colour.

Symbols: infantry cross, armour oval, artillery dot, anti-tank angle, anti-air
dome, reconnaissance slash, engineer bridge, supply line, headquarters filled
band and staff, air propeller. Echelons: I company, II battalion, III regiment,
X brigade, XX division, XXX corps.

The first unit of a hex in the `setUnits` list is the top of the stack.

## 6. Levels of detail

| Level | Pixels per hex | Counters |
|---|---|---|
| far | below 24 | markers of 25 pixels with a unit count |
| middle | 24 to 59 | one counter for each hex, blank counters behind it, a count |
| near | 60 and more | every counter, in a small square in the hex |

- A far marker stands for one formation. Units more than 6 hexes from the
  middle of their formation get a second marker.
- Markers of one relation that are closer than 27 pixels become one marker. The
  relations never mix. Markers of different relations move apart.
- A marker shows the most frequent kind and nation, the highest echelon of its
  units and the mean strength.
- The counters change only when the level changes, or at a zoom step of one
  third of an octave at the far level.

## 7. Overlays

`setOverlay(kind, values)` takes one byte for each hex. `api.ts` does not state
the meaning of the values. The view uses these:

| Kind | Values |
|---|---|
| control | 0 none, 1 Axis (stripes), 2 Allies (dots), as in the engine |
| supply | 0 none, 1 poor (red, stripes) to 255 full (green) |
| air-range | 0 out of range, 1 to 255 stronger tint |
| weather | 0 clear, 1 hot (dots), 2 sandstorm (waves), 3 rain (slant lines) |

`setHighlight` lightens the hexes and draws a line round the group.

| Path style | Line |
|---|---|
| move | solid blue |
| attack | wide solid red |
| supply | green dashes |
| preview | white dots |

## 8. Input

| Input | Result |
|---|---|
| drag | pan, then a glide |
| wheel, trackpad pinch | zoom about the pointer |
| two fingers | zoom about their centre, and pan |
| double click, double tap | zoom in by 2 |
| arrow keys | pan by 120 pixels |
| `+` or `=`, `-` | zoom by 1.4 about the centre |
| click, tap | `onPick` |
| right click, long press of 500 ms | `onContext` |
| mouse move | `onHover` |

- A move of more than 4 pixels (mouse) or 10 pixels (touch) is a drag. A drag
  gives no pick.
- The first click of a double click gives a pick at once.
- At near zoom the counter under the pointer is the first id of the pick.
- At far zoom a click on a marker picks the hex of a unit in that marker. The
  context event always uses the exact hex.
- A pointer off the map gives no pick and no context event.
- With reduced motion, moves have no animation and no glide.
- The view sets `touch-action: none`, and `tabindex` 0 when the canvas has none.

The far limit shows the whole theatre. The near limit is 12 hexes across the
screen, held between 96 and 160 pixels per hex. A phone therefore goes nearer
than 12 hexes: at 390 pixels, 12 hexes give 32 pixels per hex. Design 13.1 asks
for touch targets of 44 pixels.

## 9. Rendering policy

- The view draws a frame only after a change. A test checks this.
- The device pixel ratio has a limit of 2.
- After a lost WebGL context the renderer uploads all data again. A test checks
  the same pixel before and after.
- `onViewChange` starts only from a frame, never inside a call of the app.
- `dispose` frees geometry, textures, programs, listeners and the observer.

## 10. Measured performance

Machine: the development PC with an NVIDIA RTX 3070, Chromium of Playwright
1.66.1, build output, 2026-12-25. Viewport: 390 by 844 CSS pixels at ratio 2.
Units: 3,000. Other programs ran at the same time.

No physical phone was measured. The CPU throttle does not slow the GPU. The
target for a mid-range phone is therefore not proven.

Frame interval in milliseconds, median and 95th percentile of 89 frames:

| Zoom, px per hex | Pan, no throttle | Zoom, no throttle | Pan, CPU 6x slower | Zoom, CPU 6x slower |
|---|---|---|---|---|
| 1.7 | 16.7, 16.8 | 16.7, 16.8 | 16.7, 16.8 | 16.7, 16.8 |
| 14 | 16.7, 16.8 | 16.7, 16.8 | 16.7, 16.7 | 16.7, 16.9 |
| 36 | 16.7, 16.8 | 16.7, 16.8 | 16.7, 16.8 | 16.7, 16.8 |
| 90 | 16.7, 16.8 | 16.7, 16.8 | 16.7, 16.8 | 16.7, 16.8 |

The browser limits the rate to 60 frames per second. With the 6x throttle a
zoom has single frames of 33 ms when the level of detail changes. The first
pan at 1.7 has one long frame (117 ms with no throttle, 367 ms with 6x). It
follows a block of 120 forced frames.

| Item | No throttle | CPU 4x | CPU 6x |
|---|---|---|---|
| script time for one frame | 0.1 to 0.3 ms | 0.1 to 0.6 ms | 0.3 to 1.1 ms |
| frame with GPU wait | 0.7 to 1.9 ms | 0.8 to 2.8 ms | 2.2 to 3.1 ms |
| `setUnits` with 3,000 units, and one frame | 9 to 24 ms | 40 ms | 64 to 98 ms |
| `setMap` | 180 to 250 ms | 825 ms | 1,516 ms |
| `setMap` to the first frame | 270 to 755 ms | 1,459 ms | 2,389 ms |

The shader compiler takes most of the time between `setMap` and the first frame.

| Item | Value |
|---|---|
| draw calls | 5, or 7 with paths and a selection |
| triangles | 40,000 to 46,500 |
| textures, estimate | 14.3 MB |
| vertex data | 2.2 MB |

The estimate adds the bytes of each texture and its mip levels. The canvas
buffers are not in it.

## 11. The lab page

`npm run dev`, then `/cfna/render-lab.html`. Add `?bare` to hide the controls.
`tests/e2e/render.spec.ts` uses this page. The page is an input of the Vite
build, so the site serves it too. No page of the game links to it.

## 12. Known limits

- `UnitSprite` has no name or echelon of the formation. A far marker cannot
  show them.
- With thousands of units on the coast road, the far view is dense. Key names
  such as Tobruk and Bardia then cover parts of markers.
- A stack of more than 9 units has counters below 26 pixels at 90 pixels per
  hex. The label does not show there.
- An overlay and the highlight fill the whole hex, so they also tint the strip
  of sea in a coast hex.
- The canal follows hexsides, as in the map file. It is not straight.
- The keyboard moves the map but cannot pick a hex.
- Text uses the fonts of the device. No font file ships.
