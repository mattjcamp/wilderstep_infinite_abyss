/*
 * Wilderstep service worker — exists only so Android Chrome treats the
 * game as installable. It caches NOTHING: every request goes straight
 * to the network exactly as if there were no worker, so a new deploy is
 * picked up immediately and a stale cache can never hold the game back.
 *
 * Registered only on Android (see src/util/androidApp.ts), scoped to
 * the /play/ folder it lives in.
 */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Belt and braces: drop any cache a future/past version made.
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch (_) {
        /* ignore */
      }
      await self.clients.claim();
    })(),
  );
});

// Pass-through: not calling respondWith() hands the request back to the
// browser's normal network handling — no caching, no rewriting.
self.addEventListener("fetch", () => {});
