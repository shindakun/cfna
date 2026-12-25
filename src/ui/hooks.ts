import { createContext } from 'preact';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'preact/hooks';
import type { GameModel } from './model';
import { parseRoute, routeHash } from './routes';
import type { Route } from './routes';
import type { GameHandle, Services, Unsubscribe } from './services';

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (services === null) throw new Error('The services are missing.');
  return services;
}

/** Draws the component again when the source changes. Returns the count of changes. */
export function useSource(subscribe: (listener: () => void) => Unsubscribe): number {
  const [count, setCount] = useState(0);
  useLayoutEffect(
    () =>
      subscribe(() => {
        setCount((before) => before + 1);
      }),
    [subscribe],
  );
  return count;
}

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = (): void => {
      setMatches(list.matches);
    };
    update();
    list.addEventListener('change', update);
    return () => {
      list.removeEventListener('change', update);
    };
  }, [query]);
  return matches;
}

/** Design section 13.1: the layout changes at 720 px. */
export const useWide = (): boolean => useMedia('(min-width: 720px)');

export function useRoute(): [Route, (route: Route, replace?: boolean) => void] {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const update = (): void => {
      setRoute(parseRoute(location.hash));
    };
    addEventListener('hashchange', update);
    return () => {
      removeEventListener('hashchange', update);
    };
  }, []);
  const go = useCallback((next: Route, replace = false) => {
    if (next.page === 'unknown') return;
    if (replace) {
      history.replaceState(null, '', routeHash(next));
      setRoute(next);
    } else location.hash = routeHash(next);
  }, []);
  return [route, go];
}

export function go(route: Exclude<Route, { page: 'unknown' }>): void {
  location.hash = routeHash(route);
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs one action at a time and keeps the error text for the screen. */
export function useAction(): {
  readonly busy: boolean;
  readonly error: string | null;
  readonly run: (work: () => Promise<unknown>) => Promise<boolean>;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);
  const run = useCallback(async (work: () => Promise<unknown>) => {
    // A double tap must not seal orders two times.
    if (active.current) return false;
    active.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (caught) {
      setError(errorText(caught));
      return false;
    } finally {
      active.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

export type Loaded<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly value: T }
  | { readonly state: 'failed'; readonly error: string };

/** Loads a value again when `key` changes. */
export function useLoaded<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [result, setResult] = useState<Loaded<T>>({ state: 'loading' });
  useEffect(() => {
    let current = true;
    load().then(
      (value) => {
        if (current) setResult({ state: 'ready', value });
      },
      (error: unknown) => {
        if (current) setResult({ state: 'failed', error: errorText(error) });
      },
    );
    return () => {
      current = false;
    };
    // `key` names all the inputs of `load`.
  }, [key]);
  return result;
}

export function useModel(game: GameHandle): GameModel {
  const subscribe = useCallback((listener: () => void) => game.subscribe(listener), [game]);
  useSource(subscribe);
  return game.model;
}

/** The local time. It changes each half minute, so a waiting time ends on the screen too. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}
