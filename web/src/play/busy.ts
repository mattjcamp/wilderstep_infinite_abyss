/**
 * Tiny "something is loading" store for /play. Screens mark a named
 * piece of work busy while they wait on the network (a map change, a
 * fight starting), and <LoadingNotice> shows while anything is busy.
 *
 * Each key clears itself after SAFETY_MS, so a load that never reports
 * back can't leave "Loading…" on screen forever.
 */

import { useSyncExternalStore } from "react";

const SAFETY_MS = 20_000;

const busy = new Map<string, ReturnType<typeof setTimeout>>();
const subs = new Set<() => void>();
let snapshot = false;

function emit() {
  const next = busy.size > 0;
  if (next === snapshot) return;
  snapshot = next;
  subs.forEach((fn) => fn());
}

export function setBusy(key: string, on: boolean): void {
  const t = busy.get(key);
  if (t) clearTimeout(t);
  if (on) busy.set(key, setTimeout(() => setBusy(key, false), SAFETY_MS));
  else busy.delete(key);
  emit();
}

export function isBusy(): boolean {
  return snapshot;
}

function subscribe(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

/** True while any piece of /play work is loading. */
export function useBusy(): boolean {
  return useSyncExternalStore(subscribe, isBusy, () => false);
}
