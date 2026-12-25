import type { Notice } from '../ui/services';

/** Starts the service worker and tells the player about a new version. */

const CHECK_INTERVAL = 3_600_000;

export async function startOffline(base: string, notify: (notice: Notice) => void): Promise<void> {
  // A dynamic import fails when the server has a new build and no cache holds the old one.
  window.addEventListener('vite:preloadError', () => {
    notify({
      id: 'reload',
      text: 'A part of the app did not load. Your games are safe. Reload the page.',
      action: { label: 'Reload', run: reload },
    });
  });
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  const { serviceWorker } = navigator;
  // The first worker of a new device takes control of this page. That is not an update.
  let hadController = serviceWorker.controller !== null;
  let requested = false;
  serviceWorker.addEventListener('controllerchange', () => {
    if (requested) reload();
    else if (hadController) {
      notify({
        id: 'reload',
        text: 'A new version of the app started in another tab. Reload this tab.',
        action: { label: 'Reload', run: reload },
      });
    }
    hadController = true;
  });

  const registration = await serviceWorker.register(`${base}sw.js`, {
    scope: base,
    updateViaCache: 'none',
  });
  const offer = (): void => {
    if (!registration.waiting || !serviceWorker.controller) return;
    notify({
      id: 'update',
      text: 'A new version of the app is ready.',
      action: {
        label: 'Update now',
        run: () => {
          requested = true;
          registration.waiting?.postMessage('start-update');
        },
      },
    });
  };
  offer();
  registration.addEventListener('updatefound', () => {
    registration.installing?.addEventListener('statechange', offer);
  });

  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < CHECK_INTERVAL) return;
    lastCheck = Date.now();
    registration.update().catch(() => undefined);
  });
}

function reload(): void {
  location.reload();
}
