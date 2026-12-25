import { expect, test } from 'vitest';
import { RULES_VERSION } from './version';

test('the rules version is 1', () => {
  expect(RULES_VERSION).toBe(1);
});
