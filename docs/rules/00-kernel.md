# 00 Kernel

The kernel is `src/engine`. This file states its conventions and formats.
Design sections 4 to 12 are the authority.

## 1. Hexes

The hexes are pointy-top. Row 0 is the north edge. Odd rows shift east by half
a hex (odd-r). Hex index = `row * cols + col`. The index names a hex in the
state, in events and in the map arrays.

Rules use axial coordinates: `r = row`, `q = col - (row - (row & 1)) / 2`.

### 1.1 Direction numbers

| Code | Direction  | Step (q, r) |
| ---- | ---------- | ----------- |
| 0    | east       | +1, 0       |
| 1    | north-east | +1, -1      |
| 2    | north-west | 0, -1       |
| 3    | west       | -1, 0       |
| 4    | south-west | -1, +1      |
| 5    | south-east | 0, +1       |

The opposite direction is `(code + 3) % 6`. Three things use these codes:

- the hexside bytes of `theatre.bin`: bit n is direction n.
- the steps of an order path.
- the engine functions.

### 1.2 Map file values

The design names the terrain types and flags but gives no numbers. The project
uses the order of the design lists.

Terrain (design 6.2): sea 0, coast 1, flat desert 2, stony desert 3, sand sea 4,
salt marsh 5, rough 6, hills 7, mountains 8, escarpment edge 9, cultivated 10,
urban 11, delta 12, wadi 13.

Flag bits (design 6.4): port 0, airfield 1, water 2, town 3, fortress 4,
impassable 5.

The header has 10 bytes. The map version is 1. The decoder rejects an unknown
terrain, an elevation above 15, a set bit 6 or 7 in bytes 2 to 7, and a wrong
file size.

### 1.3 Lines, rings, ranges

`line(a, b)` uses integers only. It moves each sample by a constant small offset
so that no tie occurs. `line(b, a)` is the reverse of `line(a, b)`. `ring` starts
at the east corner and runs counter-clockwise. `range` is in row order.

## 2. Integers

All rule values are integers. A fixed-point ratio has the scale 10,000:
`FIXED_ONE = 10000` is the ratio 1.

`mulDiv(a, b, divisor, rounding)` throws when `a * b` is above 2^53 - 1. Each
call names its rounding mode: `floor`, `ceil`, `trunc`, `halfAway`, `halfEven`.

Do not use the `/` operator in a rule. Use `divInt` or `mulDiv`.

## 3. Random draws

A draw is a pure function: `draw(seed, day, purpose, ...ids)`. It has no hidden
state. A new rule does not change the draws of other rules.

- `seed`: the 32-byte window seed.
- `day`: the day index.
- `purpose`: a registered number from `RandomPurpose`.
- `ids`: the subjects, for example attacker, defender, round. The order of the
  ids matters. Two draws with the same key give the same value, so give each
  draw its own ids.

The core is the ChaCha20 block function of RFC 8439. The seed is the key. The
words are `day`, `purpose`, the count of ids, then the ids. Zeros fill the last
group of 4 words. Each group before the last derives the next key (HChaCha20).
The last group makes a block of 16 result words. A draw takes the words in
sequence. When it needs more, bits 8 and up of the count word go up by 1.

- `draw` gives 32 bits.
- `drawInt` gives a uniform integer. It rejects the biased tail.
- `drawVariance(..., spread)` gives a percent from `100 - spread` to
  `100 + spread`. The mean is 100. Values near 100 are more frequent.

## 4. Binary format

| Type      | Encoding                                               |
| --------- | ------------------------------------------------------ |
| u8, u16, u32 | little-endian                                       |
| bool      | one byte, 0 or 1                                       |
| uvarint   | 7 bits in each byte, low bits first, 0 to 2^53 - 1     |
| svarint   | zigzag, then uvarint                                   |
| bytes     | uvarint length, then the bytes                         |
| string    | UTF-8 as bytes, no lone surrogate                      |
| list      | uvarint count, then the items                          |
| map       | uvarint count, then key and value, keys ascending      |

Each value has one encoding. The reader rejects long varints, keys that do not
ascend, short input and extra input. The error is a `DecodeError` with a stable
`code`.

## 5. State model

### 5.1 Records

| Record    | Content                                                       |
| --------- | ------------------------------------------------------------- |
| Seat      | side, commander-in-chief flag                                 |
| Command   | name, side, seat, staff functions                             |
| Formation | name, side, nation, echelon, parent, headquarters unit, owner |
| Unit      | name, side, nation, kind, echelon, formation, attachment, owner, hex, posture |
| Control   | one byte for each hex: 0 none, 1 Axis, 2 Allies               |
| Standing orders | orders in force, in canonical order                     |
| Condition | mobility, strength, cohesion, fatigue of a unit. Rules file 02 |
| March minutes | saved minutes of a unit with a move. Rules file 03          |
| Sighting  | last hex, day, identified, for a known enemy unit. Rules file 03 |

Ids are positive integers. Id 0 means "none". Seat ids are the exception: they
run from 0 to 9. An id never comes back after its entity is gone.
`nextUnitId` and `nextFormationId` hold the next free ids.

A unit off the map has hex -1.

The owner seat is on each formation and each unit. The scenario commands set it
at the start. The nearest command up the formation tree wins. A command can also
name a single unit. A transfer changes the owner fields.

The state names its map by the SHA-256 of the map file. It does not hold the map
data. The interface of design 5.4 has no map argument, so the app calls
`registerMap(map)` one time after the file loads. A rule gets the map from
`context.map()`. A missing map is an error. The engine can use only the map with
the correct hash, so the result stays a function of the state. `createGame`
and `validateOrders` also need the map from M3 on.

### 5.2 Calendar

Day 0 is 1940-09-09. `dateOf` and `dayIndexOf` convert without `Date`.

A turn has 7 days from the start day of the scenario. A normal turn is one
window. A battle week has windows of 2, 2 and 3 days. The last window stops at
the end day of the scenario. `battleWeek` applies to the current turn and
`nextBattleWeek` to the next turn. A battle week order sets `nextBattleWeek`
(rules file 02 section 3.4).

### 5.3 Growth

The records above hold identity and position only. A later milestone does not
change them. It adds a new map to `GameState`, with the entity id as key, and
one section for it. Examples: unit condition, tanks, loads, dumps, squadrons.

Two reasons support this:

- An old section keeps its bytes when a milestone adds data.
- A rule reads only the maps it needs.

## 6. State serialization

```
"CFNS"            4 bytes
format version    uvarint, now 1
section count     uvarint
each section:     tag uvarint, version uvarint, payload as bytes
```

| Tag | Section         | Required |
| --- | --------------- | -------- |
| 1   | meta            | yes      |
| 2   | calendar        | yes      |
| 3   | seats           | yes      |
| 4   | commands        | no       |
| 5   | formations      | no       |
| 6   | units           | no       |
| 7   | control         | yes      |
| 8   | standing orders | no       |
| 200 | unit condition  | no       |
| 300 | march minutes   | no       |
| 301 | sightings       | no       |

All sections have version 1, except section 8. Section 8 has version 2 since M3,
because a move has a march mode. The reader loads a version 1 move as a tactical
move.

Tags ascend. The kernel owns tags 1 to 99. Rules file NN owns the tags from
NN * 100 to NN * 100 + 99.

- An optional section with default content stays out of the bytes. A state from
  before the section existed loads with the default and keeps its hash.
- A section version lets a payload change. The reader gets the version and
  handles each older one. The writer always writes the newest one.
- An unknown tag is an error. The build is older than the state and cannot
  resolve it.

A state hash is the SHA-256 of these bytes. `resolveWindow` copies the state
through these bytes. A field that has no section is lost in the copy, so a
missing section shows at once in tests.

## 7. Orders

`Orders` is the change list of one seat for one window. The subject of an order
is a unit, a formation, or the number 1 when it has none. A subject has at most
one order of each type.

```
orders version    uvarint, now 2
group count       uvarint
each group:       type uvarint, order count uvarint, orders
each order:       subject id minus the previous subject id, then the body
```

Types and subject ids ascend, so the same orders always give the same bytes. An
unknown type fails with `unknown-order-type`.

| Type | Order       | Subject   | Body                                                  | Stays in force |
| ---- | ----------- | --------- | ----------------------------------------------------- | -------------- |
| 1    | move        | unit      | march mode, step count, then 3 directions in each byte | yes            |
| 2    | posture     | unit      | posture id                                            | no             |
| 3    | transfer    | formation | seat id, uvarint                                      | no             |
| 4    | battle week | 1         | empty                                                 | no             |

Version 1 had types 1 and 2 only, and a move had no march mode. `decodeOrders`
refuses version 1. A game from a different rules version cannot continue in this
build, so no version 1 orders can arrive.

A path byte is `d0 + 6 * d1 + 36 * d2`. The value 0 fills the last byte.
A path has 1024 steps or fewer.

A move stays in the standing orders. A new move replaces it. A move with an
empty path cancels it. A posture order changes the posture of the unit, and the
unit keeps that posture.

`validateOrders` gives one issue for each illegal order, with a stable code. The
engine accepts an order only from the seat with the authority: the owner of the
unit, or the commander-in-chief (rules file 02). `resolveWindow`
drops an illegal order and adds an `order-rejected` event. All clients drop the
same orders.

## 8. Scenarios

`createGame(scenario, options)` checks the scenario and builds the state. The
scenario has one table of commands. It has one seat list for each seat count,
and each seat list deals out all commands. A wrong scenario throws a
`ScenarioError`.

`parseScenario(json)` reads a scenario file. Rules file 02 section 5 states the
format. `createGame` checks the terrain and the stacking of each unit, so the app
calls `registerMap` first.

`buildTestScenario()` gives a small invented scenario: 20 by 12 hexes, 16 units,
28 days, and seat lists for 2, 3 and 10 seats. It also registers its map.

## 9. Window resolution

1. Copy the state.
2. Check the orders of each seat. Update the standing orders and postures.
3. For each day, run the 10 steps of `DAY_STEPS`, move the calendar on, and hash
   the state. After the last day, the transfers take effect before the hash.
4. Return the state, the events and one hash for each day.

The last day hash equals `hashState` of the new state. The window index goes up
before that hash. The steps are in `steps.ts` with the names of design 8.5. M3
has the rules of step 5. The other steps have no rules yet.

Events are not in the state. Each client makes them again.

## 10. Golden record

`golden.ts` plays four fixed games: 2 seats, 3 seats, 10 seats with a battle
week, and a crowded game on a random map with contacts, full hexes and draws. It uses no Node API. `golden.fixture.json` holds the results.

The golden test fails when a hash changes. If a change is correct, write the
fixture again and explain the change in the build log:

```
npx vitest run src/engine/golden.test.ts -u
```

## 11. How to add

### A state section

1. Add the field to `GameState` in `types.ts`.
2. Add its default to `blankState()` in `serialize.ts` and its start value to
   `createGame`. The compiler finds both places.
3. Add an entry to `SECTIONS`, in tag order, with `required: false`.
4. Read and write maps with `ByteReader.map` and `ByteWriter.map`.
5. Add the field to the round trip test.

### An order type

1. Add an id to `OrderType` and an interface to the `Order` union.
2. Add cases to `writeOrderBody`, `readOrderBody` and `checkOrder`. The compiler
   finds them.
3. If the order stays in force, add it to `staysInForce`. State how a seat
   cancels it.
4. Add a case to `applyOrders` in `resolve.ts` when the order acts at once.

`orderSubject` gives the subject id of each order type. Add a case for a type that
names a convoy or a squadron.

A change of an existing body raises `ORDERS_VERSION`. The standing orders use
the same bodies, so it also raises the version of section 8.

### A random purpose

Add a line to `RandomPurpose`. Rules file NN owns the ids from NN * 100 to
NN * 100 + 99. Do not change or use again an id. State the ids of the draw in
the rules file.

### A day-step rule

1. Write the rule in its own file. It takes the `StepContext`.
2. Call it from its step in `steps.ts`.
3. Iterate with `sortedKeys` or `sortedValues`.
4. Change only `context.state`. Add new events to `GameEvent` in `events.ts`.
5. Remove the step from the "no rules yet" test. Write the golden fixture again.
6. Raise `RULES_VERSION` when a build with the old rules is public. M3 raised it
   to 2, because the M2 build is on the public page.

## 12. Measured time

`serialize.perf.test.ts` measures a full grid of 29,056 hexes with 3,000 more
units, 600 more formations and 1,500 standing moves. Machine: the development
PC, Node 26, 2026-12-25. The state has 168,509 bytes. Median of 21 runs:

| Work               | Time    |
| ------------------ | ------- |
| serialize          | 5.8 ms  |
| serialize and hash | 7.4 ms  |
| copy               | 12.6 ms |

A window of 7 days hashes 7 times: about 52 ms. The state does not yet hold
tanks, loads or aircraft.
