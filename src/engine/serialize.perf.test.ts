import { expect, test } from 'vitest';
import { decodeMap, mapRef } from './map';
import { OrderType } from './orders';
import { createGame } from './scenario';
import { cloneState, hashState, serialize } from './serialize';
import { buildMapFile, buildTestScenario } from './testScenario';
import { type GameState, Side } from './types';

/** The full grid of design section 4 with 3,000 units, 600 formations and 1,500 standing moves. */
function largeState(): GameState {
  const map = decodeMap(buildMapFile({ cols: 227, rows: 128 }, () => [2, 0, 0, 0, 0, 0, 0, 0]));
  const state = createGame(buildTestScenario(), { seatCount: 10 });
  state.map = mapRef(map);
  state.control = new Uint8Array(227 * 128).fill(Side.Axis);
  const unit = state.units.get(3)!;
  const formation = state.formations.get(2)!;
  for (let id = 1000; id < 4000; id++) {
    const hex = (id * 7919) % (227 * 128);
    state.units.set(id, { ...unit, id, name: `Synthetic Battalion ${id}`, hex });
    if (id < 1600) state.formations.set(id, { ...formation, id, name: `Synthetic Brigade ${id}` });
    if (id % 2)
      state.standing.push({ type: OrderType.Move, unit: id, path: [0, 0, 1, 2, 3, 0, 0] });
  }
  return state;
}

function median(action: () => unknown): number {
  const times = Array.from({ length: 21 }, () => {
    const start = performance.now();
    action();
    return performance.now() - start;
  });
  return times.sort((a, b) => a - b)[10]!;
}

// The limit is far above the measured time. It stops a change of order of magnitude only.
test('a state with 3,000 units hashes in time', () => {
  const state = largeState();
  const size = serialize(state).length;
  const write = median(() => serialize(state));
  const hash = median(() => hashState(state));
  const clone = median(() => cloneState(state));
  console.info(
    `${size} bytes. Median: serialize ${write.toFixed(2)} ms, ` +
      `serialize and hash ${hash.toFixed(2)} ms, clone ${clone.toFixed(2)} ms.`,
  );
  expect(hash).toBeLessThan(250);
});
