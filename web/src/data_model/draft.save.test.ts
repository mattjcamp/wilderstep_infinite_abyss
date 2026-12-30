/**
 * What Save and Discard rely on: overlapping writes, drafts too big for
 * localStorage, and clearing a draft only if nobody edited it since.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  discardAllDraftsFor,
  discardDraft,
  draftWorkSettled,
  hasDraft,
  hasUnstoredDrafts,
  listDraftKeys,
  loadDraft,
  saveAudioDraft,
  saveDraft,
  takeDraft,
} from "./draft";

let full = false;
beforeEach(() => {
  full = false;
  const store = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      get length() {
        return store.size;
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (full) throw new Error("QuotaExceededError");
        store.set(k, v);
      },
      removeItem: (k: string) => void store.delete(k),
    },
  };
});
afterEach(() => {
  discardAllDraftsFor("m");
  delete (globalThis as { window?: unknown }).window;
});

describe("drafts under Save and Discard", () => {
  it("keeps the last of two overlapping writes, and reads wait for it", async () => {
    void saveDraft("m", "maps", { maps: "a".repeat(200000) });
    void saveDraft("m", "maps", { maps: "b" });
    expect(await loadDraft("m", "maps")).toEqual({ maps: "b" });
    await draftWorkSettled();
    expect(await loadDraft("m", "maps")).toEqual({ maps: "b" });
  });

  it("a discard beats a write still on its way", async () => {
    void saveDraft("m", "maps", { maps: [] });
    discardDraft("m", "maps");
    await draftWorkSettled();
    expect(hasDraft("m", "maps")).toBe(false);
  });

  it("holds a draft in memory when storage is full", async () => {
    await saveDraft("m", "maps", { v: 1 });
    full = true;
    await saveDraft("m", "maps", { v: 2 });
    expect(hasUnstoredDrafts()).toBe(true);
    expect(await loadDraft("m", "maps")).toEqual({ v: 2 });
    expect(listDraftKeys()).toEqual([{ moduleId: "m", modelKey: "maps" }]);
    (await takeDraft("m", "maps"))!.clear();
    expect(hasUnstoredDrafts()).toBe(false);
    expect(hasDraft("m", "maps")).toBe(false);
  });

  it("doesn't clear a draft edited while it was being saved", async () => {
    await saveDraft("m", "maps", { v: 1 });
    const taken = await takeDraft("m", "maps");
    void saveDraft("m", "maps", { v: 2 });
    expect(taken!.clear()).toBe(false);
    expect(await loadDraft("m", "maps")).toEqual({ v: 2 });
  });

  it("doesn't mistake a damaged draft for an empty one", async () => {
    window.localStorage.setItem("drafts/m/party", "gz1:not-gzip");
    await expect(takeDraft("m", "party")).rejects.toThrow();
    expect(await loadDraft("m", "party")).toBeNull();
  });

  it("the soundtrack draft is not a module's", async () => {
    await saveAudioDraft({ tracks: [] });
    expect(listDraftKeys()).toEqual([]);
  });
});
