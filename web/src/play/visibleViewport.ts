/**
 * Touch / mobile play only: size the game to the *visible* part of the
 * screen (what's left after the browser's toolbars), not 100vh.
 *
 * Pure helpers — the React side lives in app/play/active/PlayViewport.tsx.
 * Nothing here runs on desktop: the hook that calls these is gated on
 * the touch UI.
 */

/** Fired on `window` (debounced, after layout settles) whenever the
 *  visible viewport changes size. The Phaser hosts listen for it and
 *  refresh their Scale.FIT sizing. */
export const VIEWPORT_CHANGED_EVENT = "wilderstep:viewport-changed";

export interface VisibleViewport {
  width: number;
  height: number;
  /** Offset of the visible area inside the layout viewport (iOS shifts
   *  it when a toolbar or the keyboard slides in). */
  top: number;
  left: number;
}

type ViewportWindow = Pick<Window, "innerWidth" | "innerHeight"> & {
  visualViewport?: Pick<VisualViewport, "width" | "height" | "offsetTop" | "offsetLeft"> | null;
};

/** The visible area: `visualViewport` when the browser has it, else
 *  the window's inner size. Rounded to whole CSS pixels. */
export function readVisibleViewport(win: ViewportWindow): VisibleViewport {
  const vv = win.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    return {
      width: Math.round(vv.width),
      height: Math.round(vv.height),
      top: Math.max(0, Math.round(vv.offsetTop)),
      left: Math.max(0, Math.round(vv.offsetLeft)),
    };
  }
  return { width: win.innerWidth, height: win.innerHeight, top: 0, left: 0 };
}

export function sameViewport(a: VisibleViewport | null, b: VisibleViewport | null): boolean {
  if (!a || !b) return a === b;
  return a.width === b.width && a.height === b.height && a.top === b.top && a.left === b.left;
}

/** iPhone running Chrome, Firefox or Edge (all WebKit wrappers with
 *  their own toolbars and no Home Screen full-screen). False for iPhone
 *  Safari, iPad, Android and desktop. */
export function isIphoneNonSafari(userAgent: string): boolean {
  return /\biPhone\b/.test(userAgent) && /\b(CriOS|FxiOS|EdgiOS)\//.test(userAgent);
}

/** localStorage key for "don't show the Safari note again". */
export const SAFARI_NOTE_DISMISSED_KEY = "wilderstep.safariNoteDismissed";
