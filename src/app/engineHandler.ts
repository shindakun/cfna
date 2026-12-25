import {
  MAP_RECORD_BYTES,
  MAP_VERSION,
  type Side,
  type TheatreMap,
  dateOf,
  decodeMap,
  deserialize,
  findMap,
  registerMap,
  turnIndex,
  viewFor,
  windowLength,
} from '../engine/index';
import type { GameView, ScenarioInfo } from '../ui/model';
import type {
  EngineCall,
  EngineCalls,
  EngineRequest,
  EngineResponse,
  ResolvedState,
} from './engineProtocol';
import { allScenarios, engineRules, protoSide, resolveInput } from './rulesPort';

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
  resolve: (input): ResolvedState => resolveInput(input),
  view: ({ state, side }) => gameView(state, side),
  mapFile(state) {
    allScenarios();
    return encodeMapFile(findMap(deserialize(state).map));
  },
};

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
  return 'state' in result ? [...ownBuffer(result.state), ...ownBuffer(result.hash)] : [];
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
    seatLists: scenario.seatLists.map((list) =>
      list.map((seat) => ({
        side: protoSide(seat.side),
        commander: seat.commanderInChief,
        commands: seat.commands.map((id) => names.get(id) ?? `Command ${id}`),
      })),
    ),
  };
}

function gameView(bytes: Uint8Array, side: Side): GameView {
  const state = deserialize(bytes);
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
