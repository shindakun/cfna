import { expect, test } from 'vitest';
import { runGolden } from './golden';

/**
 * To write the fixture again: npx vitest run src/engine/golden.test.ts -u
 * Do this only when the rules or the state format change on purpose.
 */
test('the golden games give the recorded hashes', async () => {
  const record = runGolden();
  expect(record.games.map((game) => game.dayHashes.length)).toEqual([21, 21, 7, 14]);
  await expect(`${JSON.stringify(record, null, 2)}\n`).toMatchFileSnapshot('./golden.fixture.json');
});
