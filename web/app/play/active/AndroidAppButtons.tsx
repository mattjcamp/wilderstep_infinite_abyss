"use client";

/**
 * Android-only side-column buttons: Fullscreen / Exit fullscreen and
 * Install. Rendered by PhoneControlPanel; on anything that isn't
 * Android `useAndroidApp()` returns null and the panel keeps its usual
 * contents, so iPhone, iPad and desktop are unchanged.
 *
 * These are plain click buttons (not TouchButton): Chrome only lets a
 * page go fullscreen or show the install dialog from a real user
 * gesture, and a touch *pointerdown* (what TouchButton fires on) isn't
 * one — a tap's click is.
 */

import { useEffect, useState } from "react";
import {
  canRequestFullscreen,
  hasInstallPrompt,
  isAndroid,
  isInstalledApp,
  promptInstall,
  setUpAndroidInstall,
  subscribeInstall,
} from "@/util/androidApp";
import { enterFullscreen, exitFullscreen, isFullscreen } from "@/util/fullscreen";

export interface AndroidApp {
  /** Show the fullscreen toggle (supported, and not the installed app). */
  fullscreenOk: boolean;
  fullscreen: boolean;
  /** An install prompt is waiting. */
  canInstall: boolean;
}

/** Null until mounted, and always null off Android. */
export function useAndroidApp(): AndroidApp | null {
  const [app, setApp] = useState<AndroidApp | null>(null);

  useEffect(() => {
    if (!isAndroid()) return;
    // Measured before the player goes fullscreen (see isInstalledApp).
    const installed = !isFullscreen() && isInstalledApp();
    if (!installed) setUpAndroidInstall();
    const fullscreenOk = !installed && canRequestFullscreen();

    const update = () =>
      setApp({
        fullscreenOk,
        fullscreen: isFullscreen(),
        canInstall: !installed && hasInstallPrompt(),
      });
    update();

    const unsubscribe = subscribeInstall(update);
    document.addEventListener("fullscreenchange", update);
    document.addEventListener("webkitfullscreenchange", update);
    return () => {
      unsubscribe();
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("webkitfullscreenchange", update);
    };
  }, []);

  return app;
}

const BTN =
  "flex h-9 w-full select-none items-center justify-center rounded-lg border border-parchment/30 bg-ink/70 px-1 font-display text-[13px] text-parchment shadow-lg active:bg-ember/50";

/** Grid cells for the phone side column (each spans both columns). */
export function AndroidAppButtons({ app }: { app: AndroidApp }) {
  return (
    <>
      {app.fullscreenOk ? (
        <button
          type="button"
          className={`${BTN} col-span-2`}
          onClick={() => {
            try {
              if (isFullscreen()) exitFullscreen();
              else enterFullscreen(); // also locks landscape on Android
            } catch {
              /* ignore */
            }
          }}
        >
          {app.fullscreen ? "✕ Exit fullscreen" : "⛶ Fullscreen"}
        </button>
      ) : null}
      {app.canInstall ? (
        <button
          type="button"
          className={`${BTN} col-span-2`}
          onClick={() => {
            void promptInstall();
          }}
        >
          ⤓ Install
        </button>
      ) : null}
    </>
  );
}
