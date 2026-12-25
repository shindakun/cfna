import { expect, test } from 'vitest';
import * as engine from './index';

test('the index has the interface of design section 5.4', () => {
  const names = [
    'createGame',
    'validateOrders',
    'resolveWindow',
    'viewFor',
    'serialize',
    'deserialize',
    'hashState',
  ] as const;
  for (const name of names) expect(engine[name]).toBeTypeOf('function');
});
