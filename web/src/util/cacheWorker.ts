/**
 * Main site: turn on the game's download cache (out/play/sw.js — see
 * scripts/cache-worker.mjs) and, ~10 s later, ask it to download the
 * rest of the game in the background so later areas load from the
 * browser. Only in builds made with NEXT_PUBLIC_CACHE_SW=1
 * (`npm run build:pages`); never in `npm run dev`, where public/play/
 * sw.js is an empty placeholder. Best-effort: any failure just leaves
 * the game loading from the network as before.
 */

const ENABLED = process.env.NEXT_PUBLIC_CACHE_SW === "1";
const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const WARM_DELAY_MS = 10_000;

let started = false;

export function startCacheWorker(): void {
  if (!ENABLED || started || typeof navigator === "undefined") return;
  started = true;
  try {
    if (!("serviceWorker" in navigator)) return;
    void navigator.serviceWorker
      .register(`${BASE}/play/sw.js`, { scope: `${BASE}/play/` })
      .then(() => {
        const c = (navigator as Navigator & {
          connection?: { saveData?: boolean; effectiveType?: string };
        }).connection;
        if (c && (c.saveData || /2g/.test(c.effectiveType ?? ""))) return;
        window.setTimeout(() => {
          try {
            navigator.serviceWorker.controller?.postMessage("warm");
          } catch {
            /* ignore */
          }
        }, WARM_DELAY_MS);
      })
      .catch(() => {});
  } catch {
    /* unsupported */
  }
}
