/**
 * Draft storage: the editor's unsaved changes. Every edit lands here
 * (localStorage) at once, so it survives moving between pages and
 * closing the tab. The Save button in the editor's left toolbar writes
 * them to the module's files and removes them; Discard just removes
 * them (see editor/saveChanges.ts).
 *
 * Storage key shapes:
 *   drafts/<moduleId>/<modelKey>     -> per-model overlay JSON
 *   drafts/<moduleId>/module.json    -> per-module manifest (special-cased
 *                                       modelKey value "module.json")
 *   drafts/_index                    -> global modules index draft
 *   drafts/_audio                    -> soundtrack catalog draft
 *
 * When a draft exists, it *replaces* the source file at display time.
 *
 * **Too big for the browser.** When localStorage refuses a write (its
 * quota is full), the draft is held in memory instead, so the editor
 * keeps working and Save still writes it. It is lost if the page is
 * closed first: see {@link hasUnstoredDrafts}.
 *
 * **Compression.** Stored payloads run through {@link compressJson} /
 * {@link decompressJson} — gzip wrapped in a `gz1:`-prefixed base64
 * string. Repetitive JSON (especially `maps.json` with thousands of
 * uniform cells) compresses to ~1% of its raw size, which buys
 * roughly two orders of magnitude of localStorage headroom and
 * keeps multi-MB module drafts fitting comfortably inside the
 * browser's per-origin quota. The read path auto-detects legacy
 * uncompressed payloads (drafts written before this codec landed)
 * and passes them through, so there's no flag day.
 *
 * **Async surface.** Because gzip is exposed via the WHATWG
 * Compression Streams API (Promise-based), `loadDraft` / `saveDraft`
 * / `loadIndexDraft` / `saveIndexDraft` return promises. The
 * existence-and-key-only helpers (`hasDraft`, `discardDraft`,
 * `listDraftKeys`, etc.) stay synchronous — they don't touch the
 * value payload.
 *
 * This module is intentionally tiny — it doesn't know about model
 * shapes, only about persistence. All shape-aware logic lives in the
 * editor components and the source/loader.
 */

import { compressJson, decompressJson } from "./compress";

const DRAFT_PREFIX = "drafts";

/** Special "model key" used for the per-module manifest (module.json). */
export const MANIFEST_KEY = "module.json";

/** Single global key for the modules index. Not scoped to any module. */
const INDEX_KEY = `${DRAFT_PREFIX}/_index`;

/** The soundtrack catalog, shared by every module. */
const AUDIO_KEY = `${DRAFT_PREFIX}/_audio`;

function key(moduleId: string, modelKey: string): string {
  return `${DRAFT_PREFIX}/${moduleId}/${modelKey}`;
}

/** Drafts localStorage had no room for, by storage key (encoded). */
const inMemory = new Map<string, string>();
/** Bumped on every write or discard of a key, so a slow write can tell
 *  it has been overtaken and Save can tell a draft changed under it. */
const revisions = new Map<string, number>();
/** Writes still being compressed, by storage key. Reads wait for them. */
const writes = new Map<string, Promise<void>>();
/** Edits still on their way into storage. */
const working = new Set<Promise<unknown>>();

const bump = (k: string): number => {
  const n = (revisions.get(k) ?? 0) + 1;
  revisions.set(k, n);
  return n;
};

/** Window event sent whenever a draft is written or removed. */
export const DRAFTS_CHANGED = "wilderstep:drafts-changed";

export function notifyDraftsChanged(): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(new Event(DRAFTS_CHANGED));
}

/** Register an edit that will end in a draft write, so Save and
 *  Discard wait for it. Returns the same promise. */
export function trackDraftWork<T>(work: Promise<T>): Promise<T> {
  working.add(work);
  const done = () => void working.delete(work);
  work.then(done, done);
  return work;
}

/** Resolves once every edit made so far has reached its draft. */
export async function draftWorkSettled(): Promise<void> {
  while (working.size) await Promise.allSettled([...working]);
}

function readRaw(k: string): string | null {
  return inMemory.get(k) ?? window.localStorage.getItem(k);
}

async function write(k: string, data: unknown): Promise<void> {
  if (typeof window === "undefined") return;
  const mine = bump(k);
  const writing = (async () => {
    const encoded = await compressJson(data);
    if (revisions.get(k) !== mine) return; // a later edit or a discard won
    try {
      window.localStorage.setItem(k, encoded);
      inMemory.delete(k);
    } catch {
      inMemory.set(k, encoded);
    }
    notifyDraftsChanged();
  })();
  writes.set(k, writing);
  const done = () => void (writes.get(k) === writing && writes.delete(k));
  writing.then(done, done);
  await trackDraftWork(writing);
}

function remove(k: string): void {
  if (typeof window === "undefined") return;
  bump(k);
  writes.delete(k);
  inMemory.delete(k);
  window.localStorage.removeItem(k);
  notifyDraftsChanged();
}

async function read<T>(k: string): Promise<T | null> {
  if (typeof window === "undefined") return null;
  try {
    await writes.get(k);
    const raw = readRaw(k);
    return raw === null ? null : await decompressJson<T>(raw);
  } catch {
    return null;
  }
}

/** True when some drafts are held in memory only (the browser's storage
 *  is full), so closing the page would lose them. */
export function hasUnstoredDrafts(): boolean {
  return inMemory.size > 0;
}

/** Read the draft for a model, or null if none / unavailable. Returns
 *  null on any storage / decode failure so callers can treat
 *  "no draft" and "draft is corrupt" identically (the caller's
 *  fallback to the on-disk source matches both shapes). */
export function loadDraft<T = unknown>(moduleId: string, modelKey: string): Promise<T | null> {
  return read<T>(key(moduleId, modelKey));
}

/** A draft as Save needs it: its content, and `clear`, which removes
 *  the draft unless it was edited since it was read (returning whether
 *  it did). Throws when the stored draft can't be decoded, so Save
 *  never mistakes a damaged draft for an empty one. */
export async function takeDraft(moduleId: string, modelKey: string): Promise<{ content: unknown; clear: () => boolean } | null> {
  if (typeof window === "undefined") return null;
  const k = key(moduleId, modelKey);
  const raw = readRaw(k);
  if (raw === null) return null;
  const revision = revisions.get(k);
  const content = await decompressJson<unknown>(raw);
  return {
    content,
    clear: () => {
      if (revisions.get(k) !== revision || readRaw(k) !== raw) return false;
      remove(k);
      return true;
    },
  };
}

/** Write the draft for a model. Overwrites any existing draft. The
 *  payload is gzip-compressed first (see module docstring); when two
 *  writes overlap the later call wins. */
export function saveDraft(moduleId: string, modelKey: string, data: unknown): Promise<void> {
  return write(key(moduleId, modelKey), data);
}

/** Remove the draft for a model — next read falls back to the source. */
export function discardDraft(moduleId: string, modelKey: string): void {
  remove(key(moduleId, modelKey));
}

/** True if a draft is currently stored. Cheap — checks key presence
 *  without decompressing the payload. */
export function hasDraft(moduleId: string, modelKey: string): boolean {
  if (typeof window === "undefined") return false;
  return readRaw(key(moduleId, modelKey)) !== null;
}

// ── Module index draft (single global file) ─────────────────────────

/** Read the modules-index draft, or null if none. */
export function loadIndexDraft<T = unknown>(): Promise<T | null> {
  return read<T>(INDEX_KEY);
}

/** Write the modules-index draft. Overwrites any existing draft. */
export function saveIndexDraft(data: unknown): Promise<void> {
  return write(INDEX_KEY, data);
}

/** Remove the modules-index draft. */
export function discardIndexDraft(): void {
  remove(INDEX_KEY);
}

/** True if a modules-index draft is currently stored. */
export function hasIndexDraft(): boolean {
  if (typeof window === "undefined") return false;
  return readRaw(INDEX_KEY) !== null;
}

// ── Soundtrack catalog draft (public/audio/index.json, one per game) ─

export function loadAudioDraft<T = unknown>(): Promise<T | null> {
  return read<T>(AUDIO_KEY);
}

export function saveAudioDraft(data: unknown): Promise<void> {
  return write(AUDIO_KEY, data);
}

export function discardAudioDraft(): void {
  remove(AUDIO_KEY);
}

export function hasAudioDraft(): boolean {
  if (typeof window === "undefined") return false;
  return readRaw(AUDIO_KEY) !== null;
}

/** Every draft storage key, wherever it is held. */
function draftStorageKeys(): string[] {
  const keys = new Set(inMemory.keys());
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (k?.startsWith(`${DRAFT_PREFIX}/`)) keys.add(k);
  }
  return [...keys];
}

/** List every (moduleId, modelKey) pair with a current draft. Lightweight
 *  enough to call on render. */
export function listDraftKeys(): Array<{
  moduleId: string;
  modelKey: string;
}> {
  if (typeof window === "undefined") return [];
  const out: Array<{ moduleId: string; modelKey: string }> = [];
  for (const k of draftStorageKeys()) {
    if (k === INDEX_KEY || k === AUDIO_KEY) continue;
    const rest = k.slice(DRAFT_PREFIX.length + 1);
    // Split at the LAST slash: model keys never contain one, but
    // QUALIFIED module ids do (`@matt/sunken-keep`). A first-slash
    // split mis-parsed `@matt/sunken-keep/module.json` into
    // moduleId "@matt" + modelKey "sunken-keep/module.json", which
    // silently dropped those drafts from publish payloads.
    const slash = rest.lastIndexOf("/");
    if (slash < 0) continue;
    out.push({
      moduleId: rest.slice(0, slash),
      modelKey: rest.slice(slash + 1),
    });
  }
  return out;
}

/** Remove every draft for a given module — manifest + every per-model
 *  overlay. Used when deleting a module so its in-browser state is
 *  cleaned up. Does NOT touch the global modules-index draft.
 *  Returns the number of entries removed. */
export function discardAllDraftsFor(moduleId: string): number {
  if (typeof window === "undefined") return 0;
  const mine = draftStorageKeys().filter((k) => k.startsWith(`${DRAFT_PREFIX}/${moduleId}/`));
  mine.forEach(remove);
  return mine.length;
}

/** Trigger a browser download of the given JSON data as `<fileName>`. */
export function downloadJson(fileName: string, data: unknown): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
