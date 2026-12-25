/** The rules of the offline cache, without the worker API. See docs/rules/14-ui.md section 5. */

/** The build plugin in vite.config.ts writes this object at the top of sw.js. */
export interface OfflineManifest {
  /** A hash of all files of the build. */
  readonly version: string;
  /** Paths below the scope, with the query. The empty path is the page. */
  readonly files: readonly string[];
}

/** Other projects can share the origin, so the name holds the path of the app. */
export function cachePrefix(scope: string): string {
  return `cfna:${new URL(scope).pathname}:`;
}

export type Plan =
  /** Answer with this path from the cache of this version. */
  | { readonly from: 'current'; readonly path: string }
  /** An open page of the version before this one can ask for its own files. */
  | { readonly from: 'any' }
  /** Not a file of this app. The browser does the request. */
  | { readonly from: 'network' };

export function planFor(requestUrl: string, scope: string, files: ReadonlySet<string>): Plan {
  const url = new URL(requestUrl);
  const root = new URL(scope);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) {
    return { from: 'network' };
  }
  const path = url.pathname.slice(root.pathname.length);
  // The page answers for the scope only. A build at v/<rules version>/ has its own worker.
  if (path === '' || path === 'index.html') return { from: 'current', path: '' };
  const file = path + url.search;
  if (files.has(file)) return { from: 'current', path: file };
  return path.startsWith('assets/') || path.startsWith('map/')
    ? { from: 'any' }
    : { from: 'network' };
}

/**
 * The caches to delete when a version starts. The cache before the new one stays, because an open
 * tab can still run the old page. `names` comes in the order of creation.
 */
export function staleCaches(names: readonly string[], prefix: string, current: string): string[] {
  const old = names.filter((name) => name.startsWith(prefix) && name !== current);
  return old.slice(0, -1);
}
