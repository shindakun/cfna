# Rules 02: Units, stacking, seats

This file states the unit model, the stacking limit and the rules for seats.
`docs/DESIGN.md` sections 7 and 8 are the authority. The code is in
`src/engine/units.ts`, `scenario.ts`, `scenarioFile.ts` and `orders.ts`.

"Initial value" marks a CFNA design choice. M9 tunes it.

## 1. Unit

A unit has an identity record (`Unit`) and a condition record
(`UnitCondition`). Rules file 00 section 5 lists the identity fields.

| Condition field | Range | Use |
|---|---|---|
| mobility | class id | rules file 03 sets the rates |
| strength | 0 to 100 | percent of full strength. M4 computes it from personnel and equipment |
| cohesion | 0 to 100 | M4 uses it. No M3 rule reads it |
| fatigue | 0 to 100 | a forced march adds to it. M4 gives it effects and recovery |

The state holds the condition records in section 200. A unit with no record has
the default: the mobility of its kind, strength 100, cohesion 100, fatigue 0.

### 1.1 Mobility classes

| Id | Class | Default for these kinds |
|---|---|---|
| 1 | foot | infantry |
| 2 | motorised: trucks and towed guns | headquarters, artillery, anti-tank, anti-aircraft, engineer, supply |
| 3 | armoured car | reconnaissance |
| 4 | tracked | armour |

A scenario can name a different class for a unit. Example: motorised infantry.

### 1.2 Formations

Formations are a tree: army, corps, division, brigade or regiment. A unit
belongs to one formation. A unit can serve with a different formation
(`attachedTo`). M3 has no attach order. A rule that needs the formation of a
unit uses the attachment first.

## 2. Stacking

Each unit has a stacking size:

| Unit | Points |
|---|---|
| headquarters, company, battery | 1 |
| battalion | 3 |
| larger than a battalion | 9 |

One hex holds 48 points of one side. That is a division of 16 battalions.
Units of two sides never share a hex.

The basis: TM-E 30-451 gives a German division in defence a sector of 6,600 to
11,000 yards (6 to 10 km). One hex is 10 km wide. The points and the count of 16
are initial values.

The limit applies at all times: at the start of a scenario and after each beat
of movement. Rules file 03 section 5.3 states who enters a full hex first.

## 3. Seats and commands

A game has 2 to 10 seats. Each seat has one side. Each side has one
commander-in-chief seat.

### 3.1 How a scenario deals commands

- The scenario has one table of commands. A command names formations, single
  units and staff functions.
- The scenario has one seat list for each seat count that it supports. A seat
  list gives each command to one seat of the same side.
- A unit takes the seat of the command that names it. If no command names it,
  it takes the seat of the nearest formation up the tree that a command names.
- `createGame` refuses a scenario when a command has no seat, or when a
  formation has no command.

A seat can hold a command that has no units, for example the air service.

### 3.2 Orders by seat

A seat gives orders only to the units that it owns. Two orders belong to the
commander-in-chief only: transfer and battle week.

### 3.3 Transfer

`TransferOrder` moves a formation to a different seat of the same side.

- Only the commander-in-chief can give it. The formation can belong to any seat
  of the side.
- The transfer takes effect after the last day-step of the window. The new
  owner gives orders for the next window. The old owner's orders for the open
  window stay valid.
- The transfer includes the formation, its subordinate formations and all units
  that serve with them, when they have the same owner as the named formation.
  A part that a different seat holds stays with that seat.
- Standing orders stay in force.
- The command names of the seats do not change.

A seat can transfer a formation and one of its parts to two different seats in
one window. The part goes to its own target. The result does not depend on the
order of the two transfers.

### 3.4 Battle week

`BattleWeekOrder` declares the next week a battle week (design 8.2).

- Only a commander-in-chief can give it. One of the two sides is enough.
- It is legal only in the last window of a week, and only when the scenario has
  a next week.
- A normal week has one window, so that window is the last one.
- The declaration is public. Both sides see the event.

## 4. Order checks

`validateOrders` gives a code for each illegal order.
`describeOrderIssue` gives the text for the player.

| Code | Meaning |
|---|---|
| `unknown-seat` | the game has no such seat |
| `unknown-order-type` | the build does not know the order |
| `unknown-unit`, `unknown-formation` | the subject does not exist, or the formation is on the other side |
| `not-owner` | a different seat owns the unit |
| `duplicate-order` | the subject has an order of this type in the same set |
| `unit-off-map` | the unit is not on the map |
| `bad-march-mode`, `bad-posture`, `bad-direction` | the value does not exist |
| `path-too-long`, `path-leaves-map` | the path is not usable |
| `terrain-forbidden` | the unit cannot enter a hex of the path |
| `hexside-forbidden` | a cliff or a river without a road blocks a step |
| `not-commander-in-chief` | the order belongs to the commander-in-chief |
| `bad-target-seat` | the seat of a transfer is not on the same side |
| `already-owner` | the seat already owns the formation |
| `not-last-window` | a battle week needs the last window of a week |
| `no-next-week` | the scenario ends with this week |

## 5. Scenario files

`data/scenarios/*.json` holds the scenarios. The app reads the file and gives
the parsed JSON to `parseScenario`. The engine reads no files. A wrong file
throws a `ScenarioError` that names the place, for example
`units[4].kind: "tank" is not one of: headquarters, infantry, ...`.

| Key | Content |
|---|---|
| `format` | 1 |
| `id`, `name` | text |
| `map` | `sha256` of `theatre.bin`, `cols`, `rows` |
| `start` | date, for example `1940-09-09` |
| `weeks` | count of weekly turns |
| `formations` | `id`, `name`, `side`, `nation`, `echelon`, `parent`, `headquarters` |
| `units` | `id`, `name`, `kind`, `echelon`, `formation`, `hex`, and as options `mobility`, `posture`, `strength`, `cohesion`, `fatigue` |
| `commands` | `id`, `name`, `side`, `formations`, `units`, `functions` |
| `seatLists` | one list for each seat count: `side`, `chief`, `commands` |
| `control` | boxes: `side`, `cols` and `rows`, each with the first and the last number |

- `hex` is `[col, row]`, or null for a unit that starts off the map.
- `parent` and `headquarters` are 0 when there is none.
- An unknown key is an error.
- `parseScenario` checks the shape of the file. `createGame` checks the rules:
  ids, tree, seats, terrain and stacking. `createGame` needs the map.
  The app calls `registerMap` first.
- A box sets the control of its land hexes. A later box wins over an earlier
  one. A unit controls its own hex.

`m3-frontier.json` is a test scenario. Its unit names are generic. It is not a
historical order of battle.
