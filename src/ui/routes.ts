/** The routes of the app. The app has no router library: the URL hash holds the route. */

export type GamePage = 'map' | 'mail';

export type Route =
  | { readonly page: 'home' }
  | { readonly page: 'new' }
  | { readonly page: 'open' }
  | { readonly page: 'settings' }
  | { readonly page: 'credits' }
  | { readonly page: 'about' }
  | { readonly page: 'game'; readonly gameId: string; readonly view: GamePage }
  /** A message link. Design section 12.1. `fragment` is the full hash. */
  | { readonly page: 'message'; readonly fragment: string }
  | { readonly page: 'unknown' };

const SIMPLE = ['new', 'open', 'settings', 'credits', 'about'] as const;
const MESSAGE = '#m=';

/** Reads the hash of the page URL. `#m=` is for messages only. All other routes start with `#/`. */
export function parseRoute(hash: string): Route {
  if (hash.startsWith(MESSAGE)) return { page: 'message', fragment: hash };
  if (hash === '' || hash === '#' || hash === '#/') return { page: 'home' };
  if (!hash.startsWith('#/')) return { page: 'unknown' };
  const [page, gameId = '', view = '', ...rest] = hash.slice(2).split('/');
  if (page === 'game') {
    if (!/^[0-9a-f]{32}$/.test(gameId) || rest.length > 0) return { page: 'unknown' };
    if (view === '') return { page: 'game', gameId, view: 'map' };
    return view === 'mail' ? { page: 'game', gameId, view } : { page: 'unknown' };
  }
  const simple = SIMPLE.find((name) => name === page);
  return simple && gameId === '' ? { page: simple } : { page: 'unknown' };
}

export function routeHash(route: Exclude<Route, { page: 'unknown' }>): string {
  switch (route.page) {
    case 'home':
      return '#/';
    case 'message':
      return route.fragment;
    case 'game':
      return `#/game/${route.gameId}${route.view === 'mail' ? '/mail' : ''}`;
    default:
      return `#/${route.page}`;
  }
}
