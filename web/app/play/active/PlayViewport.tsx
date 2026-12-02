"use client";

/**
 * Mobile / touch play: keep the game inside the visible part of the
 * screen, and (iPhone Chrome / Firefox / Edge only) suggest Safari.
 *
 * Both are touch-only: PlayHost passes `enabled = touchUi`, which is
 * false on desktop, so desktop play is unchanged.
 */

import { useEffect, useState } from "react";
import {
  SAFARI_NOTE_DISMISSED_KEY,
  VIEWPORT_CHANGED_EVENT,
  isIphoneNonSafari,
  readVisibleViewport,
  sameViewport,
  type VisibleViewport,
} from "@/play/visibleViewport";

/** Wait this long after the last resize / scroll event before
 *  re-measuring, so a toolbar animation doesn't thrash Phaser. */
const DEBOUNCE_MS = 120;
/** iOS reports the old size for a moment after a rotation; measure
 *  once more after it has settled. */
const ORIENTATION_SETTLE_MS = 450;

/**
 * The visible viewport (px), tracked while `enabled`. Returns null when
 * disabled or before the first measurement — callers fall back to their
 * CSS sizing (100dvh) then.
 *
 * While enabled it also locks the page itself: no scroll, no rubber-band
 * bounce. Fires VIEWPORT_CHANGED_EVENT on `window` after each change
 * has been laid out so the Phaser games can refresh their scale.
 */
export function useVisibleViewport(enabled: boolean): VisibleViewport | null {
  const [vp, setVp] = useState<VisibleViewport | null>(null);

  useEffect(() => {
    if (!enabled) {
      setVp(null);
      return;
    }

    // Page lock: overflow hidden + no overscroll bounce on <html> and
    // <body>. Restored on unmount so other pages are unaffected.
    const html = document.documentElement;
    const body = document.body;
    const prev = {
      htmlOverflow: html.style.overflow,
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
    };
    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";

    let last: VisibleViewport | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    let raf = 0;

    const measure = () => {
      const next = readVisibleViewport(window);
      // iOS can leave the document scrolled after a toolbar change
      // even with overflow hidden; snap it back.
      if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
      if (sameViewport(last, next)) return;
      last = next;
      setVp(next);
      // Two frames: React commits the new size, then layout runs —
      // only then does Phaser see the new parent box.
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => {
          window.dispatchEvent(new Event(VIEWPORT_CHANGED_EVENT));
        });
      });
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(measure, DEBOUNCE_MS);
    };
    const onOrientation = () => {
      schedule();
      clearTimeout(settleTimer);
      settleTimer = setTimeout(measure, ORIENTATION_SETTLE_MS);
    };

    measure();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", schedule);
    vv?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", onOrientation);
    // Entering / leaving fullscreen (Android) resizes the visible area.
    document.addEventListener("fullscreenchange", onOrientation);

    return () => {
      clearTimeout(timer);
      clearTimeout(settleTimer);
      cancelAnimationFrame(raf);
      vv?.removeEventListener("resize", schedule);
      vv?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", onOrientation);
      document.removeEventListener("fullscreenchange", onOrientation);
      html.style.overflow = prev.htmlOverflow;
      html.style.overscrollBehavior = prev.htmlOverscroll;
      body.style.overflow = prev.bodyOverflow;
      body.style.overscrollBehavior = prev.bodyOverscroll;
    };
  }, [enabled]);

  return vp;
}

/** Refresh a Phaser game's Scale.FIT sizing whenever the visible
 *  viewport changes. Returns the unsubscribe. (FIT mode → refresh();
 *  resize() is for RESIZE mode.) */
export function refreshOnViewportChange(getGame: () => { scale: { refresh(): unknown } } | null): () => void {
  const onChange = () => {
    getGame()?.scale.refresh();
  };
  window.addEventListener(VIEWPORT_CHANGED_EVENT, onChange);
  return () => window.removeEventListener(VIEWPORT_CHANGED_EVENT, onChange);
}

/** True on iPhone Chrome / Firefox / Edge when the note hasn't been
 *  dismissed. False during SSR / first paint. */
export function useSafariNote(enabled: boolean): [boolean, () => void] {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!enabled || !isIphoneNonSafari(navigator.userAgent)) {
      setShow(false);
      return;
    }
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(SAFARI_NOTE_DISMISSED_KEY) === "1";
    } catch {
      /* storage unavailable — show it; dismissal just won't stick */
    }
    setShow(!dismissed);
  }, [enabled]);
  const dismiss = () => {
    setShow(false);
    try {
      window.localStorage.setItem(SAFARI_NOTE_DISMISSED_KEY, "1");
    } catch {
      /* storage unavailable */
    }
  };
  return [show, dismiss];
}

/** One-line note above the game (its own grid row, so it never covers
 *  the map or the controls). */
export function SafariNote({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div
      role="note"
      className="flex items-center gap-2 border-b border-parchment/15 bg-ink/95 py-1 pl-3 pr-1 font-display text-xs leading-snug text-parchment/85"
    >
      <span className="min-w-0 flex-1">
        For the best fullscreen experience on iPhone, open Wilderstep in Safari.
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-parchment/30 bg-ink/70 text-sm text-parchment active:bg-ember/50"
      >
        ✕
      </button>
    </div>
  );
}
