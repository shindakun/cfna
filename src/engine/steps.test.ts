import { expect, test } from 'vitest';
import { createGame } from './scenario';
import { hashState } from './serialize';
import { DAY_STEPS, type StepContext, groundMovement } from './steps';
import { buildTestScenario } from './testScenario';

test('the steps have the sequence of design section 8.5', () => {
  expect(DAY_STEPS.map((step) => step.name)).toEqual([
    'weather',
    'air',
    'sea',
    'supplyDistribution',
    'groundMovement',
    'reserveReaction',
    'combat',
    'retreatAndPursuit',
    'upkeep',
    'engineering',
  ]);
});

// A milestone that adds a rule removes its step from this test.
test('the other steps have no rules yet', () => {
  const state = createGame(buildTestScenario(), { seatCount: 2 });
  const before = hashState(state);
  const context: StepContext = {
    state,
    seed: new Uint8Array(32),
    day: 0,
    map: () => {
      throw new Error('A step used the map.');
    },
    emit: () => {
      throw new Error('A step gave an event.');
    },
  };
  for (const step of DAY_STEPS) if (step !== groundMovement) step(context);
  expect(hashState(state)).toEqual(before);
});
