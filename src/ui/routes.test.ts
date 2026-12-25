import { describe, expect, it } from 'vitest';
import { parseRoute, routeHash } from './routes';
import type { Route } from './routes';

const gameId = '0123456789abcdef0123456789abcdef';

describe('the router', () => {
  it.each<[string, Route]>([
    ['', { page: 'home' }],
    ['#', { page: 'home' }],
    ['#/', { page: 'home' }],
    ['#/new', { page: 'new' }],
    ['#/settings', { page: 'settings' }],
    [`#/game/${gameId}`, { page: 'game', gameId, view: 'map' }],
    [`#/game/${gameId}/mail`, { page: 'game', gameId, view: 'mail' }],
    ['#m=abc_-', { page: 'message', fragment: '#m=abc_-' }],
    ['#m=', { page: 'message', fragment: '#m=' }],
  ])('reads %s', (hash, route) => {
    expect(parseRoute(hash)).toEqual(route);
  });

  it.each(['#/game/12', `#/game/${gameId}/other`, `#/game/${gameId}/mail/x`, '#/none', '#x'])(
    'does not know %s',
    (hash) => {
      expect(parseRoute(hash)).toEqual({ page: 'unknown' });
    },
  );

  it('writes each route in a form that it reads again', () => {
    const routes: Exclude<Route, { page: 'unknown' }>[] = [
      { page: 'home' },
      { page: 'open' },
      { page: 'about' },
      { page: 'credits' },
      { page: 'game', gameId, view: 'mail' },
      { page: 'game', gameId, view: 'map' },
      { page: 'message', fragment: '#m=AAAA' },
    ];
    for (const route of routes) expect(parseRoute(routeHash(route))).toEqual(route);
  });
});
