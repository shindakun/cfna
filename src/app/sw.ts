import { cachePrefix, planFor, staleCaches } from './offline';
import type { OfflineManifest } from './offline';

/** The service worker. The build writes it to sw.js at the root of the app. */

/** The part of the worker API that this file uses. The project types cover the page only. */
interface Lifetime extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchLike extends Event {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
interface Scope {
  readonly CFNA_OFFLINE: OfflineManifest;
  readonly registration: ServiceWorkerRegistration;
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: Lifetime) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchLike) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
}

const worker = globalThis as unknown as Scope;
const { version, files } = worker.CFNA_OFFLINE;
const { scope } = worker.registration;
const prefix = cachePrefix(scope);
const cacheName = prefix + version;
const known = new Set(files);
const address = (path: string): string => new URL(path, scope).href;

worker.addEventListener('install', (event) => {
  // `reload` goes past the HTTP cache. One missing file stops the install, so no mix can occur.
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) =>
        cache.addAll(files.map((path) => new Request(address(path), { cache: 'reload' }))),
      ),
  );
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(staleCaches(names, prefix, cacheName).map((name) => caches.delete(name))),
      )
      .then(() => worker.clients.claim()),
  );
});

// The new version waits until the player starts it from the notice in the page.
worker.addEventListener('message', (event) => {
  if (event.data === 'start-update') void worker.skipWaiting();
});

worker.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const plan = planFor(request.url, scope, known);
  if (plan.from === 'network') return;
  const found =
    plan.from === 'any'
      ? caches.match(request)
      : caches.open(cacheName).then((cache) => cache.match(address(plan.path)));
  event.respondWith(found.then((response) => response ?? fetch(request)));
});
