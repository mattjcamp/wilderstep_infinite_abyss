"use client";

/**
 * "Loading…" notice for slow transitions (mostly phones on a network).
 * Waits a moment before appearing so quick transitions don't flash it,
 * fades in, pulses gently while waiting, and fades out when done.
 * Never blocks taps (pointer-events: none).
 */

import { useEffect, useState } from "react";

/** Don't show for waits shorter than this. */
const SHOW_DELAY_MS = 250;

export function LoadingNotice({
  visible,
  text = "Loading…",
}: {
  visible: boolean;
  text?: string;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!visible) {
      setShown(false);
      return;
    }
    const t = setTimeout(() => setShown(true), SHOW_DELAY_MS);
    return () => clearTimeout(t);
  }, [visible]);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center"
      aria-live="polite"
      aria-hidden={!shown}
    >
      <div
        className={`rounded-lg border border-parchment/20 bg-ink/85 px-5 py-2 shadow-xl transition-opacity duration-300 ${shown ? "opacity-100" : "opacity-0"}`}
      >
        <span className={`font-display text-lg tracking-wide text-parchment ${shown ? "animate-pulse" : ""}`}>
          {text}
        </span>
      </div>
    </div>
  );
}
