/** Save and Discard end to end, against a stand-in for the save server. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftWorkSettled, hasDraft, hasIndexDraft, loadDraft, loadIndexDraft, saveDraft, saveIndexDraft } from "@/data_model/draft";
import type { PublishItem } from "@/data_model/publishClient";
import { loadSpriteDraft, saveSpriteDraft } from "@/data_model/spriteDraft";
import { discardChanges, listChanges, modulesToDelete, saveChanges } from "./saveChanges";

const PNG = "data:image/png;base64,AAAA";
let sent: PublishItem[] = [];
let refuse: (i: PublishItem) => boolean = () => false;
let duringSave: () => void = () => undefined;
const disk = { modules: [{ id: "default" }, { id: "a" }, { id: "b" }] };

beforeEach(() => {
  sent = [];
  refuse = () => false;
  duringSave = () => undefined;
  const store = new Map<string, string>();
  const localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", { localStorage, dispatchEvent: () => true });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const json = (body: unknown) => new Response(JSON.stringify(body));
    if (String(url).endsWith("/publish")) {
      sent = (JSON.parse(String(init!.body)) as { items: PublishItem[] }).items;
      duringSave();
      return json({ results: sent.map((item) => (refuse(item) ? { ok: false, item, error: "no" } : { ok: true, item })) });
    }
    if (String(url).endsWith("/modules/index.json")) return json(disk);
    const manifest = /modules\/(\w+)\/module\.json/.exec(String(url));
    if (manifest && disk.modules.some((m) => m.id === manifest[1])) return json({ id: manifest[1], title: manifest[1] });
    return new Response("", { status: 404 });
  });
});
afterEach(() => vi.unstubAllGlobals());

const kinds = () => sent.map((i) => i.kind).sort();

describe("saveChanges", () => {
  it("writes everything changed in the module and nothing else", async () => {
    await saveDraft("a", "maps", { maps: [] });
    await saveDraft("a", "story", { cards: [] });
    await saveDraft("a", "module.json", { id: "a" });
    await saveDraft("b", "maps", { maps: [] });
    saveSpriteDraft("a", "map/x.png", PNG);
    expect(listChanges("a").map((c) => c.label)).toEqual(["1 sprite", "Maps", "Module settings", "Storyboard"]);
    expect(await saveChanges("a", null)).toEqual([]);
    expect(kinds()).toEqual(["manifest", "model", "model", "sprite"]);
    expect(listChanges("a")).toEqual([]);
    expect(hasDraft("b", "maps")).toBe(true);
  });

  it("keeps what the server refused, and says so", async () => {
    await saveDraft("a", "maps", { maps: [] });
    await saveDraft("a", "npcs", { npcs: [] });
    refuse = (i) => i.kind === "model" && i.modelKey === "maps";
    expect(await saveChanges("a", null)).toEqual(["a: Maps: no"]);
    expect(listChanges("a").map((c) => c.label)).toEqual(["Maps"]);
  });

  it("keeps an edit made while saving", async () => {
    await saveDraft("a", "maps", { maps: [] });
    duringSave = () => void saveDraft("a", "maps", { maps: [{ id: "new" }] });
    await saveChanges("a", null);
    await draftWorkSettled();
    expect(await loadDraft("a", "maps")).toEqual({ maps: [{ id: "new" }] });
  });

  it("ignores drafts of screens that no longer exist", async () => {
    await saveDraft("a", "quests", { quests: [] });
    expect(listChanges("a")).toEqual([]);
    expect(await saveChanges("a", null)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("lists a new module when it is saved from inside, and leaves other deletions alone", async () => {
    await saveDraft("fresh", "module.json", { id: "fresh" });
    await saveIndexDraft({ modules: [{ id: "default" }, { id: "a" }, { id: "fresh" }] }); // b deleted
    expect(await modulesToDelete()).toEqual(["b"]);
    await saveChanges("fresh", null);
    expect(kinds()).toEqual(["index", "manifest"]);
    const index = sent.find((i) => i.kind === "index") as { content: typeof disk };
    expect(index.content.modules.map((m) => m.id)).toEqual(["default", "a", "b", "fresh"]);
    expect(hasIndexDraft()).toBe(true); // b's deletion still waits
  });

  it("deletes removed modules from the module list", async () => {
    await saveIndexDraft({ modules: [{ id: "default" }, { id: "a" }] });
    await saveChanges(null, null);
    expect(sent.at(-1)).toEqual({ kind: "delete-module", moduleId: "b" });
    expect(hasIndexDraft()).toBe(false);
  });
});

describe("discardChanges", () => {
  it("drops one module's changes", async () => {
    await saveDraft("a", "maps", { maps: [] });
    await saveDraft("b", "maps", { maps: [] });
    saveSpriteDraft("a", "map/x.png", PNG);
    await discardChanges("a");
    expect(listChanges("a")).toEqual([]);
    expect(loadSpriteDraft("a", "map/x.png")).toBeNull();
    expect(hasDraft("b", "maps")).toBe(true);
  });

  it("removes a module that was never saved", async () => {
    await saveDraft("fresh", "module.json", { id: "fresh" });
    await saveIndexDraft({ modules: [...disk.modules, { id: "fresh" }] });
    await discardChanges("fresh");
    expect(await loadIndexDraft()).toBeNull();
    expect(listChanges(null)).toEqual([]);
  });
});
