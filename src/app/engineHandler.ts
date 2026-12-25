import {
  Echelon,
  type EnemyContact,
  type GameState,
  MAP_RECORD_BYTES,
  MAP_VERSION,
  MarchMode,
  type Order,
  OrderType,
  type Side,
  type TheatreMap,
  dateOf,
  decodeMap,
  describeOrderIssue,
  deserialize,
  encodeOrders,
  findMap,
  neighbourIndex,
  pathPlan,
  planPath,
  reachableHexes,
  registerMap,
  resolveWindow,
  sortedValues,
  turnIndex,
  validateOrders,
  viewFor,
  visibleEvents,
  windowLength,
} from '../engine/index';
import { verifyInThread } from '../proto/verifier';
import type { WindowInput } from '../proto/index';
import type { GameView, ScenarioInfo } from '../ui/model';
import type { ReviewedOrder, Route, RouteRequest } from '../ui/planning';
import type { Ending, ReplayData } from '../ui/replay';
import type {
  EngineCall,
  EngineCalls,
  EngineRequest,
  EngineResponse,
  Position,
} from './engineProtocol';
import {
  TEST_SCENARIO,
  allScenarios,
  engineRules,
  ordersFromBytes,
  protoSide,
  windowOrders,
} from './rulesPort';

const DAYS_PER_WEEK = 7;

/** Runs the calls of the engine worker. It has no worker API, so a test can call it in Node. */

type Handlers = {
  [K in EngineCall]: (
    argument: EngineCalls[K]['argument'],
  ) => EngineCalls[K]['result'] | Promise<EngineCalls[K]['result']>;
};

const HANDLERS: Handlers = {
  registerMap(bytes) {
    const map = decodeMap(bytes);
    registerMap(map);
    return map.id.slice();
  },
  scenarios: () => allScenarios().map(describeScenario),
  initial: (setup) => engineRules.initial(setup),
  resolve: (input) => engineRules.resolve(input),
  view: ({ state, side }) => gameView(deserialize(state), side),
  mapFile(state) {
    allScenarios();
    return encodeMapFile(findMap(deserialize(state).map));
  },
  encodeOrders: (orders) => encodeOrders({ orders }),
  decodeOrders: (bytes) => ordersFromBytes(bytes).orders,
  reachable: ({ at, unit, mode }) => reachableHexes(stateAt(at), unit, mode),
  route: ({ at, request }) => findRoute(stateAt(at), request),
  review: ({ at, seat, orders }) => review(stateAt(at), seat, orders),
  replay: ({ input, side }) => replay(input, side),
  verify: (checks) => verifyInThread(checks),
  ending: (state) => ending(deserialize(state)),
};

const KEPT_STATES = 3;
const states = new Map<string, GameState>();

/** The questions of one position come one after the other, so the worker keeps the last states. */
function stateAt({ key, state }: Position): GameState {
  const known = states.get(key);
  if (known) return known;
  const decoded = deserialize(state);
  states.set(key, decoded);
  for (const old of [...states.keys()].slice(0, -KEPT_STATES)) states.delete(old);
  return decoded;
}

/** Joins the path of the player and the cheapest path to the next hex. */
function findRoute(state: GameState, { unit, mode, path, to }: RouteRequest): Route | null {
  const start = state.units.get(unit);
  if (!start || start.hex < 0) return null;
  const from = path.reduce(
    (hex, direction) => (hex < 0 ? hex : neighbourIndex(state.map, hex, direction)),
    start.hex,
  );
  if (from < 0) return null;
  const leg = planPath(state, unit, from, to, mode);
  // The days of a leg count from a new day. The measure of the full path gives the true day.
  const full = leg && pathPlan(state, unit, [...path, ...leg.path], mode);
  return full && { path: full.path, days: full.days };
}

function review(state: GameState, seat: number, orders: readonly Order[]): ReviewedOrder[] {
  const issues = new Map(
    validateOrders(state, seat, { orders }).map((issue) => [issue.index, issue]),
  );
  return orders.map((order, index) => {
    const issue = issues.get(index) ?? issues.get(-1);
    const isMove = order.type === OrderType.Move && order.path.length > 0;
    const plan =
      isMove && !issue
        ? pathPlan(state, order.unit, order.path, order.mode ?? MarchMode.Tactical)
        : null;
    return { order, issue: issue ? describeOrderIssue(issue) : null, days: plan?.days ?? null };
  });
}

/** Resolves a window again. The events that the side cannot see stay in the worker. */
function replay(input: WindowInput, side: Side): ReplayData {
  const before = deserialize(input.state);
  const { state: after, events } = resolveWindow(before, windowOrders(input), input.seed);
  const seen = visibleEvents(events, after, side);
  const views = { before: gameView(before, side), after: gameView(after, side) };
  // The newest record of a contact wins.
  const contacts = new Map<number, EnemyContact>();
  for (const event of seen) {
    const unit = event.type === 'unit-sighted' ? before.units.get(event.unit) : undefined;
    if (event.type !== 'unit-sighted' || !unit) continue;
    const { id, kind, nation, echelon } = unit;
    const { hex, day, identified } = event;
    contacts.set(id, {
      unit: id,
      hex,
      day,
      kind,
      nation,
      echelon: identified ? echelon : Echelon.Battalion,
      identified,
      current: false,
    });
  }
  for (const view of [views.before, views.after]) {
    for (const contact of view.side.enemyContacts) contacts.set(contact.unit, contact);
  }
  return {
    window: input.window,
    ...views,
    contacts: [...contacts.values()],
    events: seen.map((event) =>
      // The number of a unit that nobody saw tells more than the hex.
      event.type === 'control-changed' ? { ...event, unit: 0 } : event,
    ),
  };
}

function ending(state: GameState): Ending | null {
  if (windowLength(state.calendar) > 0) return null;
  const units = sortedValues(state.units);
  const formations = sortedValues(state.formations);
  return {
    seats: sortedValues(state.seats).map(({ id }) => ({
      seat: id,
      units: units.filter((unit) => unit.owner === id && unit.hex >= 0).length,
      formations: formations.filter((formation) => formation.owner === id).length,
    })),
  };
}

export async function handleRequest(request: EngineRequest): Promise<EngineResponse> {
  const { id } = request;
  try {
    // The request type ties the argument to the call. TypeScript loses the tie on the index.
    const handler = HANDLERS[request.call] as (
      argument: EngineRequest['argument'],
    ) => Promise<EngineCalls[EngineCall]['result']>;
    return { id, ok: true, result: await handler(request.argument) };
  } catch (error) {
    return { id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** The buffers of a response that can move to the page without a copy. */
export function transferables(response: EngineResponse): ArrayBuffer[] {
  if (!response.ok) return [];
  const { result } = response;
  if (result instanceof Uint8Array) return ownBuffer(result);
  return result !== null && 'state' in result
    ? [...ownBuffer(result.state), ...ownBuffer(result.hash)]
    : [];
}

/** A view on a part of a buffer must not move, because the other parts go with it. */
function ownBuffer(bytes: Uint8Array): ArrayBuffer[] {
  const { buffer, byteLength } = bytes;
  return buffer instanceof ArrayBuffer && buffer.byteLength === byteLength ? [buffer] : [];
}

function describeScenario(scenario: ReturnType<typeof allScenarios>[number]): ScenarioInfo {
  const names = new Map(scenario.commands.map((command) => [command.id, command.name]));
  return {
    id: scenario.id,
    name: scenario.name,
    start: dateOf(scenario.startDay),
    days: scenario.endDay - scenario.startDay,
    units: scenario.units.length,
    invented: scenario.id === TEST_SCENARIO,
    seatLists: scenario.seatLists.map((list) =>
      list.map((seat) => ({
        side: protoSide(seat.side),
        commander: seat.commanderInChief,
        commands: seat.commands.map((id) => names.get(id) ?? `Command ${id}`),
      })),
    ),
  };
}

function gameView(state: GameState, side: Side): GameView {
  const { calendar, map } = state;
  const windowDays = Math.max(0, windowLength(calendar));
  return {
    side: viewFor(state, side),
    date: dateOf(calendar.dayIndex),
    windowDays,
    week: turnIndex(calendar) + 1,
    weeks: Math.ceil((calendar.endDay - calendar.startDay) / DAYS_PER_WEEK),
    over: windowDays === 0,
    cols: map.cols,
    rows: map.rows,
  };
}

/** Writes a map as a file in the format of design section 6.4. The map view reads this format. */
export function encodeMapFile(map: TheatreMap): Uint8Array {
  const count = map.cols * map.rows;
  const bytes = new Uint8Array(10 + count * MAP_RECORD_BYTES);
  const header = new DataView(bytes.buffer);
  bytes.set([0x43, 0x46, 0x4e, 0x41]);
  header.setUint16(4, MAP_VERSION, true);
  header.setUint16(6, map.cols, true);
  header.setUint16(8, map.rows, true);
  const layers = [
    map.terrain,
    map.elevation,
    map.escarpment,
    map.watercourse,
    map.road,
    map.track,
    map.rail,
    map.flags,
  ];
  layers.forEach((layer, byte) => {
    for (let i = 0; i < count; i++) bytes[10 + i * MAP_RECORD_BYTES + byte] = layer[i]!;
  });
  return bytes;
}
