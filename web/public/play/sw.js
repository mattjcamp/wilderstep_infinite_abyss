/*
 * Wilderstep service worker — exists only so Android Chrome treats the
 * game as installable. It caches NOTHING: every request goes straight
 * to the network exactly as if there were no worker, so a new deploy is
 * picked up immediately and a stale cache can never hold the game back.
 *
 * Placeholder used in `npm run dev` and builds without the cache. The
 * main-site build (`npm run build:pages`) replaces this file in out/play/
 * with the download-cache worker (scripts/write-pages-sw.mjs). Android
 * install registration (src/util/androidApp.ts) uses the same path, scoped to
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
