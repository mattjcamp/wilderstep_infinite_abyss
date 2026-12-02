/**
 * Android-only app helpers for /play: fullscreen + orientation lock,
 * "is this the installed app?", and the Install (beforeinstallprompt)
 * flow. Everything is feature-detected and wrapped in try/catch, and
 * nothing here does anything unless the browser is Android — iPhone,
 * iPad and desktop are untouched.
 */

import { isDemoBuild } from "./demoBuild";

export function isAndroidUa(userAgent: string): boolean {
  return /Android/.test(userAgent);
}

export function isAndroid(): boolean {
  try {
    return typeof navigator !== "undefined" && isAndroidUa(navigator.userAgent);
  } catch {
    return false;
  }
}

/** True when the page can actually go fullscreen (API present and not
 *  blocked — e.g. an iframe without allowfullscreen). */
export function canRequestFullscreen(): boolean {
  try {
    if (typeof document === "undefined") return false;
    return (
      typeof document.documentElement.requestFullscreen === "function" &&
      document.fullscreenEnabled !== false
    );
  } catch {
    return false;
  }
}

/** Running as an installed app (launched from the home screen). Check
 *  this while NOT in API fullscreen: some Chrome versions also match
 *  `display-mode: fullscreen` during element fullscreen. */
export function isInstalledApp(): boolean {
  try {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return (
      window.matchMedia("(display-mode: fullscreen)").matches ||
      window.matchMedia("(display-mode: standalone)").matches
    );
  } catch {
    return false;
  }
}

type LockableOrientation = ScreenOrientation & {
  lock?: (o: string) => Promise<void>;
  unlock?: () => void;
};

/** Best-effort landscape lock — only works while fullscreen. */
export function lockLandscape(): void {
  try {
    const o = (typeof screen !== "undefined" ? screen.orientation : undefined) as
      | LockableOrientation
      | undefined;
    void o?.lock?.("landscape")?.catch?.(() => {});
  } catch {
    /* unsupported */
  }
}

export function unlockOrientation(): void {
  try {
    const o = (typeof screen !== "undefined" ? screen.orientation : undefined) as
      | LockableOrientation
      | undefined;
    o?.unlock?.();
  } catch {
    /* unsupported */
  }
}

// ── Install prompt ─────────────────────────────────────────────────

/** Chrome's BeforeInstallPromptEvent (not in TS's DOM lib). */
export interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

let deferredPrompt: InstallPromptEvent | null = null;
let listening = false;
const subscribers = new Set<() => void>();
const notify = () => subscribers.forEach((fn) => fn());

/** Start catching beforeinstallprompt / appinstalled. Module-level, so
 *  an event that fires while the game is remounting isn't lost. */
function ensureInstallListeners(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  try {
    window.addEventListener("beforeinstallprompt", (e) => {
      try {
        e.preventDefault();
      } catch {
        /* ignore */
      }
      deferredPrompt = e as InstallPromptEvent;
      notify();
    });
    window.addEventListener("appinstalled", () => {
      deferredPrompt = null;
      notify();
    });
  } catch {
    /* ignore */
  }
}

export function subscribeInstall(fn: () => void): () => void {
  ensureInstallListeners();
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}

export function hasInstallPrompt(): boolean {
  return deferredPrompt !== null;
}

/** Show Chrome's install dialog. The stored event is single-use, so it
 *  is dropped whatever the user picks. */
export async function promptInstall(): Promise<void> {
  const e = deferredPrompt;
  deferredPrompt = null;
  notify();
  if (!e) return;
  try {
    await e.prompt();
  } catch {
    /* ignore */
  }
}

// ── Manifest + service worker (Android only) ───────────────────────

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/**
 * Link the web app manifest and register the pass-through service
 * worker, both under `<base>/play/`. Done from script (not a <link> in
 * the page head) so iPhone's Add to Home Screen and desktop Chrome
 * never see the manifest — their behaviour stays exactly as before.
 */
export function setUpAndroidInstall(): void {
  // Demo builds (itch.io) run in itch's frame — no install there.
  if (typeof document === "undefined" || isDemoBuild) return;
  ensureInstallListeners();
  try {
    if (!document.querySelector('link[rel="manifest"]')) {
      const link = document.createElement("link");
      link.rel = "manifest";
      link.href = `${BASE}/play/manifest.webmanifest`;
      document.head.appendChild(link);
    }
  } catch {
    /* ignore */
  }
  try {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .register(`${BASE}/play/sw.js`, { scope: `${BASE}/play/` })
        .catch(() => {});
    }
  } catch {
    /* ignore */
  }
}
