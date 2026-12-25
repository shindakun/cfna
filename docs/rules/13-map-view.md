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
| `marks.ts` | name plates, leader lines, flashes |
| `quad.ts` | the square of all instanced layers |
| `errors.ts` | `MapViewError` |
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
| 4 | leader lines | 1 when a name or marker stands away |
| 5 | counters | 1 when units exist |
| 6 | name plates of far markers | 1 at far zoom |
| 7 | selection ring | 1 when a hex is selected |
| 8 | names | 1 |
| 9 | flashes | 1 while a flash shows |
| 10 | keyboard cursor | 1 while the cursor shows |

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

Rivers and the canal follow hexsides in the data. The drawn line is smooth.
`watercourseChains` joins the hexsides into lines from one end or junction to
the next. `smoothLine` applies a filter (1, 2, 1) to the points: 4 passes for a
river and 40 for the canal. The ends stay. No point moves more than 0.3 hex
(river) or 0.55 hex (canal) from its hexside. The rules use the hexsides.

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

With units on the map, `avoidCounters` moves the names at far and middle zoom.
It runs at each zoom step of one third of an octave and after each change of
the units. Important names choose first. Each name has 23 positions: beside its
symbol, on the four sides, and at three distances in six directions. A name
takes the first position with no counter, plate or other name. A name that
stands away has a leader line to its place. A minor name with no free position
does not show. A key name (rank 75 or more) always shows. While units move, a
name keeps its position when that position is still good.

At near zoom a name in a hex with units moves below the counters, and the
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
X brigade, XX division, XXX corps, XXXX army. A battery has the mark of a
company.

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
  relations never mix. Markers of different relations move apart, up to 44
  pixels. A marker that stands away has a leader line to its hex.
- A plate shows the name of the formation (`formationLabel`). A marker with
  more formations shows the largest one and the number of others, for example
  `7 Armd +2`. Large markers place their plates first: below, above, right,
  left. A plate that would cover a marker or a plate does not show.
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
| arrow keys | move the cursor by one hex, `onCursor` |
| Shift and arrow keys | pan by 120 pixels |
| `+` or `=`, `-` | zoom by 1.4 about the cursor, or about the centre |
| Enter, Space | `onPick` for the cursor hex |
| context menu key, Shift+F10 | `onContext` for the cursor hex |
| click, tap | `onPick` |
| right click, long press of 500 ms | `onContext` |
| mouse move | `onHover` |

- The cursor has a bracket at each corner of the hex, in white with a blue
  edge. The selection ring is a full yellow line. At far zoom the cursor has a
  radius of 13 pixels or more.
- The first arrow key starts at the last picked or selected hex. When that hex
  is off the screen, it starts at the middle of the screen.
- The map moves when the cursor is less than 64 pixels from the edge.
- The cursor goes away when the canvas loses the focus or a pointer presses.
- The view ignores a key event with `defaultPrevented`.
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

### 8.1 First view

The app can call `setView`, `focus` or `fitHexes`. Before that, and before the
player moves the map, the view chooses:

- When the whole theatre has 5 pixels per hex or more, it shows the whole
  theatre. This is the case at 1280 by 800.
- Else it shows the middle 80 percent of the units of the player's side, at 20
  pixels per hex or less. The theatre fills the screen height. With no units it
  uses the places. A portrait phone then has no thin strip.

`fitHexes(hexes)` shows all hexes with a margin of 48 pixels, at 72 pixels per
hex or less.

### 8.2 Replay

`moveUnits(moves, durationMs)` gives the units new hexes at once and slides the
counters on the GPU. The layout runs one time at the start and one time at the
end. At far zoom the markers slide from old to new places. The promise resolves
at the end, or when the next `moveUnits`, `setUnits` or `dispose` stops it.
With reduced motion the counters jump.

`flash(hex, kind)` shows a mark for one second. The shape names the kind:
contact is a burst, stop is an octagon with a bar, control is two rings. With
reduced motion the mark does not move.

## 9. Rendering policy

- The view draws a frame only after a change. A test checks this.
- The device pixel ratio has a limit of 2.
- After a lost WebGL context the renderer uploads all data again. A test checks
  the same pixel before and after.
- `onViewChange` starts only from a frame, never inside a call of the app.
- `dispose` frees geometry, textures, programs, listeners and the observer.
- The constructor starts the compiler for all eight shader programs with
  `WebGLRenderer.compileAsync`. three.js 0.188.0 asks
  `KHR_parallel_shader_compile` for the end of the work. No frame starts before
  the end. The program cache of three.js looks at the presence of a `position`
  attribute, so the compile step uses the same kind of geometry as the layer. A
  test checks that no program comes later.
- `onReady` fires one time for each `setMap`, one frame after the first frame
  with the map.
- With no WebGL 2 context `createMapView` throws `MapViewError` with the code
  `webgl-unavailable` and a text for the player.

## 10. Measured performance

Machine: the development PC with an NVIDIA RTX 3070, Chromium of Playwright
1.66.1, build output, 2026-12-25. Viewport: 390 by 844 CSS pixels at ratio 2.
Units: 3,000. Builds and tests of other programs ran at the same time, so the
numbers for the CPU are high and vary.

No physical phone is available. The CPU throttle does not slow the GPU. The
target for a mid-range phone is therefore not proven.

Frame interval in milliseconds: median, 95th percentile and maximum of 89
frames.

| Zoom, px per hex | Pan, no throttle | Zoom, no throttle | Pan, CPU 6x slower | Zoom, CPU 6x slower |
|---|---|---|---|---|
| 1.7 | 16.7, 16.9, 17.0 | 16.7, 16.8, 17.5 | 16.7, 16.9, 17.0 | 16.7, 16.9, 66.7 |
| 14 | 16.7, 16.9, 17.0 | 16.7, 16.9, 17.2 | 16.7, 16.8, 17.0 | 16.7, 50.2, 166.6 |
| 36 | 16.7, 16.9, 17.3 | 16.6, 16.9, 17.2 | 16.7, 16.8, 17.0 | 16.7, 49.9, 133.2 |
| 90 | 16.7, 16.9, 17.1 | 16.7, 16.9, 33.4 | 16.7, 16.9, 17.0 | 16.7, 16.8, 66.6 |

The browser limits the rate to 60 frames per second. With the 6x throttle a
zoom has single long frames when the zoom crosses a step, because the markers,
the plates and the names get a new layout. Before the plates and the name
layout these frames took 33 ms. A pan makes no layout.

| Item | No throttle | CPU 4x | CPU 6x |
|---|---|---|---|
| script time for one frame | 0.1 to 0.2 ms | 0.7 to 1.0 ms | 1.5 to 2.1 ms |
| frame with GPU wait | 5.6 to 7.2 ms | 6.5 to 9.1 ms | 8.0 to 9.7 ms |
| `setUnits` with 3,000 units, and one frame | 22 to 28 ms | 68 to 114 ms | 125 to 162 ms |
| `moveUnits` with 300 of 3,000 units: longest frame | 17 ms | 17 to 67 ms | 17 to 133 ms |

Start of the map, median of 5 new browsers. "Waits" is the view as it is.
"Forced" draws the first frame at once and does not wait for the compiler
(`?sync`).

| Item | Waits, no throttle | Forced, no throttle | Waits, CPU 6x | Forced, CPU 6x |
|---|---|---|---|---|
| constructor | 533 ms | 558 ms | 603 ms | 661 ms |
| `setMap` | 457 ms | 444 ms | 2,210 ms | 1,980 ms |
| `setMap` to `onReady` | 701 ms | 769 ms | 2,811 ms | 3,265 ms |
| longest block of the page | 1,008 ms | 1,285 ms | 2,644 ms | 3,956 ms |

- The five runs at 6x go from 1,822 to 3,746 ms. The earlier build gave 2,389
  ms at 6x on a less busy machine. These numbers do not show a faster start in
  total. They show shorter blocks.
- Most of the constructor time is `getContext` of the browser.
- With the throttle, `setMap` takes most of the time. It builds the textures
  and the label layout on the page thread.

| Item | Value |
|---|---|
| draw calls | 5 to 7, and one more for each of paths, selection, cursor and flash |
| triangles | 38,600 to 44,500 |
| textures, estimate | 14.5 to 19.4 MB |
| vertex data | 2.0 to 2.1 MB |

The estimate adds the bytes of each texture and its mip levels. The canvas
buffers are not in it. The text atlas doubles when the plates fill it.

## 11. The lab page

`npm run dev`, then `/cfna/render-lab.html`. Add `?bare` to hide the controls.
`tests/e2e/render.spec.ts` uses this page. The page is an input of the Vite
build, so the site serves it too. No page of the game links to it. Add `?first`
to start with no units, and `?sync` to force the first frame. `window.lab.store`
opens the game store, so that a test can use the IndexedDB of a real browser.

## 12. Known limits

- With thousands of units on the coast road, some far markers have no plate and
  some minor names do not show. A nearer zoom shows them.
- During a move at middle and near zoom, a moving counter covers the stack at
  its new hex. The stack takes its final form at the end.
- A stack of more than 9 units has counters below 26 pixels at 90 pixels per
  hex. The label does not show there.
- An overlay and the highlight fill the whole hex, so they also tint the strip
  of sea in a coast hex.
- The map file has no watercourse on one hexside near the mouth of the eastern
  Nile branch and on one near Port Said. The drawn lines have a gap there.
- Text uses the fonts of the device. No font file ships.
