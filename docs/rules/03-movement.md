# Rules 03: Movement

This file states ground movement, contact, control and spotting.
`docs/DESIGN.md` sections 8 and 12.7 are the authority. The code is in
`src/engine/marchTable.ts`, `movement.ts`, `zones.ts`, `control.ts`,
`spotting.ts` and `planning.ts`.

"Initial value" marks a CFNA design choice. M9 tunes it.

## 1. Scale

One movement point is one minute of march. A hex costs the minutes that a
column needs for 10 km. A unit has a number of march minutes for each day-step.
One day-step has 4 pulses. One pulse has 6 beats. A beat is 1/24 of the march
minutes of the day. It is not a clock hour.

A unit saves the minutes that it did not use. It needs more than one beat, or
more than one day, for a slow hex. A unit enters at most one hex in a beat. No
hex costs less than one beat of the fastest mode.

## 2. March modes and rates

| Id | Mode | Conduct |
|---|---|---|
| 1 | tactical | the unit moves ready to fight, off the road. A road or a track lets it cross a hexside and gives the cost of flat desert |
| 2 | march | the unit moves in column and uses roads and tracks |
| 3 | forced | a march with more hours. It adds fatigue |

March minutes in a day-step:

| Class | Tactical | March | Forced |
|---|---|---|---|
| foot | 360 | 360 | 480 |
| motorised | 240 | 480 | 600 |
| armoured car | 240 | 480 | 600 |
| tracked | 240 | 360 | 456 |

Results on a road and on flat desert, in km for one day:

| Class | March, road | Forced, road | Tactical, flat desert | Documented range |
|---|---|---|---|---|
| foot | 24 | 32 | 14 | 12 to 15 miles (19 to 24 km) for a division, 15 to 20 miles for smaller units [1]; 20 miles (32 km) normal, 10 to 15 miles near the combat zone [2] |
| motorised | 192 | 240 | 51 | 90 to 150 miles (145 to 241 km); 30 miles (48 km) near the combat zone [2] |
| tracked | 116 | 147 | 51 | 60 to 90 miles (97 to 145 km) [2] |

The armoured car uses the hours and the road rate of the motorised class. FM
101-10 gives it 200 miles a day [1]. The limit of 24 beats in a day permits 240
km (149 miles). The armoured car is faster off the road.

The Long Range Desert Group covered 4,300 miles in 45 days in early 1941 [4].
That is 95 miles (154 km) a day over long distances.

## 3. Cost of a step

A step costs the minutes of the hex that the unit enters.

### 3.1 Terrain

Minutes for 10 km. A dash means that the class cannot enter without a road or a
track.

| Terrain | Foot | Motorised | Armoured car | Tracked |
|---|---|---|---|---|
| flat desert | 250 | 47 | 37 | 47 |
| coast | 250 | 60 | 48 | 52 |
| stony desert | 300 | 70 | 56 | 56 |
| rough | 350 | 120 | 95 | 80 |
| escarpment edge | 300 | 90 | 70 | 65 |
| hills | 350 | 160 | 130 | 120 |
| mountains | 480 | - | - | - |
| cultivated | 270 | 80 | 70 | 60 |
| urban | 250 | 60 | 50 | 60 |
| delta | 300 | 120 | 110 | 100 |
| salt marsh | 400 | 240 | 240 | 240 |
| sand sea | 480 | 2400 | 2400 | 2400 |
| wadi | 400 | 140 | 120 | 90 |
| sea, impassable flag | - | - | - | - |

No class enters the sea or an impassable hex, also with a road.

Sources:

- Foot, flat desert: 1.5 miles an hour across country [1]. 10 km takes 249
  minutes.
- Motorised, flat desert: 8 miles an hour across country [1]. 10 km takes 47
  minutes.
- Armoured car, flat desert: 10 miles an hour across country [1]. 37 minutes.
- Tracked, flat desert: the rate of trucks. The slowest element sets the rate
  of a column [1], and a tank battalion has trucks. FM 101-10 gives 15 miles an
  hour for tanks alone.
- Sand sea, vehicles: Toppe reports 1 to 2 km in a day across big dunes [3]. At
  2 km a day, 10 km takes 5 days of 480 minutes.
- Salt marsh: Toppe reports fords that carried vehicles, and dry marshes that
  gave no obstacle [3]. The hex is slow, not closed. The numbers are initial
  values.
- All other numbers are initial values.

### 3.2 Roads, tracks and rail

A road or a track helps when it crosses the hexside of the step.

| Line | Foot | Motorised | Armoured car | Tracked |
|---|---|---|---|---|
| road, march or forced | 150 | 25 | 25 | 31 |
| track, march or forced | 200 | 36 | 31 | 40 |
| road or track, tactical | flat desert cost ||||

- Foot on a road: 2.5 miles an hour [1]. 10 km takes 149 minutes.
- Motorised on a road: 16 miles an hour for a motorised division [2]. 10 km
  takes 23 minutes. The table has 25, the smallest cost that the beat permits.
- Tracked on a road: 12 miles an hour for an armoured division [2]. 31 minutes.
- Track costs are initial values between the road and the desert.
- A step on a road or a track has no terrain cost, no climb cost and no ban
  from a hexside.
- A railway carries a unit over a river and over an escarpment. It gives no
  other help. M5 adds rail transport.

### 3.3 Hexsides

| Hexside | Without road, track or railway |
|---|---|
| escarpment | vehicles cannot cross. Foot units pay 120 minutes more (initial value) |
| river or canal | no unit can cross. M6 adds bridges |

Toppe reports that Halfaya Pass was the only point where tanks could cross the
heights near the coast, over more than 30 km [3]. The escarpment hexsides of the
map end inland. Vehicles go around them.

The map file has one bit for "wadi or river". The map of M3 has rivers and
canals only. A wadi hexside needs its own bit or rule when the map gets one.

### 3.4 Climb

A step off the road to a higher elevation band costs 1 minute for each 5 m of
climb. This is 1 hour for each 1,000 feet [1]. The height of a band is its middle:

| Band | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| m | -25 | 25 | 75 | 125 | 175 | 225 | 275 | 350 | 450 | 550 | 700 | 900 | 1125 | 1375 | 1750 | 2000 |

A step down has no effect.

## 4. Move orders

A move order has a path and a march mode. The path starts at the hex of the
unit.

- The order stays in force until the unit ends its path. It can last many
  windows. The engine removes the finished steps from the path.
- A new move order replaces the old one. The unit keeps its saved minutes when
  the first step has the same direction. If not, it loses them.
- An empty path cancels the move.
- The check of an order covers the full path: terrain and hexsides. Enemy units
  do not make an order illegal.
- The engine checks each step again when the unit makes it. If the step is not
  legal any more, or the unit is off the map, the engine cancels the order and
  gives a `move-cancelled` event. A rule that moves a unit in a different way,
  for example a retreat, must cancel the order (`cancelMove`).
- Units with no move order stay in their hex.

## 5. The beat

All units of both sides move together. Each beat has these parts:

1. Each marching unit gets the minutes of one beat.
2. A unit with enough minutes for its next hex tries to enter it.
3. The rules of 5.1 to 5.3 remove tries. A removed unit stays in its hex.
4. All other units enter their hexes at the same time.
5. Control changes (section 7).
6. The contact check (section 6.2).

All tests in parts 1 to 3 use the positions at the start of the beat. No rule
uses the side, the seat or the sequence of the units.

### 5.1 Enemy in the next hex

A unit cannot enter a hex that held an enemy at the start of the beat. If the
enemy is still there at the end of the beat, the unit stops for the day
(`enemy-in-path`). If the enemy left, the unit can enter in the next beat.

This rule also covers two enemies that try to change places: both stop.

### 5.2 Two enemies enter one hex

When units of both sides try to enter one empty hex in the same beat, none of
them enters. All of them stop for the day (`meeting`). The hex stays empty
between them.

### 5.3 Full hex

When a hex has no room for all friendly units that try to enter, the unit that
arrived first in the beat goes first. The arrival is the unused part of the
beat: more unused minutes, as a fraction of the beat, is earlier. A draw breaks
a tie (purpose `EntryPriority` = 300, ids: unit id, beat of the day 0 to 23).
Each unit enters if it still fits.

A unit that does not enter keeps its old hex. It can fill that hex, so the
engine repeats the test until nothing changes. A unit that waits tries again in
the next beat. It gives one `move-delayed` event in a day.

## 6. Contact

### 6.1 Zones of influence

A unit influences the 6 adjacent hexes. The posture sets the level.

| Level | Units |
|---|---|
| full | infantry, armour, reconnaissance, anti-tank, engineer, with posture assault, probe, hold or hold at all costs |
| light | the same kinds with posture screen or fall back if pressed; artillery and anti-aircraft with any posture |
| none | headquarters, supply, a unit with strength 0 |

A zone does not cross a river or an escarpment hexside without a road, a track
or a railway. It does not go into the sea.

### 6.2 Effects

- **Contact stops movement.** A moving unit stops for the rest of the day when
  it comes into a full enemy zone. It does not matter which unit moved.
- **No move from zone to zone.** A unit in a full enemy zone cannot enter
  another hex in a full enemy zone. It stops for the day (`enemy-zone`). The
  order stays in force and the unit tries again on the next day.
- **Disengagement.** A unit in a full enemy zone can leave to a hex that is not
  in one. The step costs 60 minutes more (initial value).
- **Screens delay.** To enter a hex in a light enemy zone, and not in a full
  one, costs 60 minutes more (initial value). The unit does not stop.

60 minutes is one pulse of a motorised unit in tactical mode.

### 6.3 Hooks for later milestones

- M4 reads adjacency and posture for combat. The `contact` event names the
  march mode, so that M4 can give a column a penalty.
- M4 adds the attack order. Until then an assault posture gives a full zone and
  no combat. Two enemies in contact stay in place.
- M4 adds the reaction of reserves, retreat and fall back if pressed.
- M5 changes the march minutes of a unit with a shortage. `dayMinutes` in
  `marchTable.ts` is the one place. M6 adds breakdown and weather.

## 7. Hex control

Each land hex belongs to one side or to none.

1. A unit that enters a hex takes it at once.
2. After the 4 pulses, a side takes each land hex that is in its full zone, when
   no enemy unit is in the hex and no enemy zone covers it.
3. A hex keeps its owner in all other cases.

`controlOverlay(state)` gives one byte for each hex: 0 none, 1 Axis, 2 Allies.
The map view takes this array for the control overlay.

Both sides see all of the control data in M3. A trail of control can show an
enemy move that nobody saw. M10 gives each side its own view of control.

## 8. Fatigue

A unit that marches in forced mode for one beat or more adds 10 fatigue for that
day (initial value). The maximum is 100. The field has no effect in M3. M4 adds
the effects and the recovery.

## 9. Spotting

The engine makes an observation at the start of the scenario and after each
pulse.

- Each unit sees the adjacent hexes. It identifies each enemy unit there.
- A reconnaissance unit also sees 2 hexes away, when the hex is open: coast,
  flat desert, stony desert, salt marsh or escarpment edge. It does not identify
  the enemy there.

The ranges are initial values. Toppe reports that heat made observation over
more than 1 km almost impossible in the interior [3]. A range of 1 or 2 hexes
is the work of patrols, not of sight from the hex centre.

A contact record holds the last hex, the day of the last sighting and
`identified`. An identified contact stays identified. The record gives the kind
and the nation of the unit. The echelon of a contact that is not identified is
an estimate: battalion.

The side loses a contact when it sees the last known hex and the enemy unit is
not there. Other contacts stay, with their old day.

`viewFor` gives the contacts of one side. `visibleEvents` gives the events that
one side can see. The turn replay uses it.

## 10. Events

Each movement event has `day`, `pulse` (0 to 3) and `beat` (0 to 5).

| Event | Data |
|---|---|
| `unit-moved` | unit, from, to, mode |
| `contact` | unit, hex, mode, enemies |
| `move-stopped` | unit, hex, toward, reason: `contact`, `enemy-in-path`, `meeting`, `enemy-zone` |
| `move-delayed` | unit, hex, toward, reason: `stacking` |
| `move-completed` | unit, hex |
| `move-cancelled` | unit, hex, reason: `illegal-step`, `off-map` |
| `control-changed` | from, to, hexes, unit (0 for the change after the pulses) |
| `unit-sighted` | side that sees, unit, hex, identified |
| `contact-lost` | side, unit, last hex |

The change of control after the pulses has pulse 3 and beat 5.
`formation-transferred`, `battle-week-declared`, `move-ordered` and
`order-rejected` have the day only.

## 11. State

| Section | Content |
|---|---|
| 200 | condition of each unit |
| 300 | saved march minutes of each unit that has them |
| 301 | sightings: for each enemy unit that a side knows, hex, day, identified |

## 12. Planning

`planPath` finds the path with the lowest cost. `reachableHexes` gives the hexes
for the days left in the next window. Both use the cost of section 3 and the
saved minutes. Both ignore enemy units and the stacking limit. With no enemy and
no full hex, a unit arrives on the day that the plan states.

`days` is the day-step of arrival. 1 is the first day of the next window. A plan
from a waypoint counts from a new day. `pathPlan` measures a complete path, so
the screen can join the parts and get the correct day.

## 13. Measured time

`movement.perf.test.ts` puts 3,000 units on the theatre map. 2,992 of them have a
move order. Machine: the development PC, Node 26, 2026-12-25. No phone was
measured.

| Work | Median |
|---|---|
| `resolveWindow`, 7 days, 21,881 steps | 445 ms |
| `planPath`, Tripoli area to El Alamein, march | 1.9 ms |
| `planPath`, 10 to 30 hexes | 0.5 ms |
| `reachableHexes`, 7,589 hexes | 6.1 ms |

The first plan of a mobility class also makes its cost table.

## 14. Sources

1. FM 101-10, Staff Officers' Field Manual, Organization, Technical, and
   Logistical Data, U.S. War Department, 15 June 1941, paragraph 38.
   https://ibiblio.org/hyperwar/USA/ref/FM/PDFs/FM101-10.pdf
2. TM-E 30-451, Handbook on German Military Forces, U.S. War Department, 1945.
   Chapter VI section VI (march speeds and distances):
   https://lonesentry.com/manuals/tme30/ch6sec6.html. Chapter IV (width of
   sectors): https://ibiblio.org/hyperwar/Germany/HB/HB-4.html
3. Toppe, Desert Warfare: German Experiences in World War II, Combat Studies
   Institute. https://www.ibiblio.org/hyperwar/USA/CSI/CSI-Desert/toppe.asp.html
4. Playfair and others, The Mediterranean and Middle East, Volume I, chapter XV.
   https://ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-15.html
