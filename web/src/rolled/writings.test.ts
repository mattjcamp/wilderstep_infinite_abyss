import { describe, expect, it } from "vitest";
import type { Fragment } from "../fragments/types";
import { layerRng } from "../worldgen/seed";
import { lowerThe, writeWritings, type WritingsInput } from "./writings";

const f = (id: string, kind: string, text: string, more: Partial<Fragment> = {}) => ({ id, kind, text, status: "Ready", ...more }) as Fragment;
const name = (kind: string, text: string, gender?: string) => f(`n_${text}`, "name", text, { name_kind: kind, ...(gender ? { gender } : {}) });

const base = (over: Partial<WritingsInput> = {}): WritingsInput => ({
  fragments: [
    name("Person", "Ash", "Female"), name("Person", "Brokk", "Male"),
    f("h1", "history", "{town} fed {npc} when {npc.he} came home.", { event_type: "Bargain", theme: "Undead" }),
    f("h2", "history", "The miners of {place} dug too deep.", { event_type: "Delving", theme: "Undead" }),
    f("l1", "lore", "Here we stopped.", { title: "Mine wall", lore_type: "Inscription", ties_to: "Delving" }),
    f("l2", "lore", "Lost: one hat.", { title: "Hat notice", lore_type: "Notice", ties_to: "Any" }),
    f("l3", "lore", "Here rested {item}.", { title: "Pedestal", lore_type: "Inscription", ties_to: "Theft", theme: "Deep Ones" }),
    f("cut", "lore", "Never shown.", { status: "Cut", ties_to: "Delving" }),
  ],
  story: { cards: [], strings: [] },
  town: "Stonekeep",
  dungeons: [{ id: "mine", name: "The Old Mine", style: "cavern", lair: false, quest: true }, { id: "lair", name: "The Black Stair", style: "dungeon", lair: true, quest: true }],
  taken: new Set(["Ash"]),
  labelOf: (id) => ({ "card:crown": "The Crown", "dungeon:mine": "The Old Mine", "dungeon:lair": "The Black Stair", "npc:x": "Edda" })[id],
  rand: layerRng("s", "cast", "writings"),
  ...over,
});
const texts = (w: ReturnType<typeof writeWritings>) => [...(w.history ?? []), ...Object.values(w.inDungeons).flat().flatMap((x) => x.paragraphs)].join("\n");

describe("writeWritings", () => {
  it("tells the past of the town with people the story doesn't use", () => {
    const w = writeWritings(base());
    expect(w.history?.[0]).toBe("Stonekeep fed Brokk when he came home.");
    expect(w.history?.[1]).toBe("The miners of the Old Mine dug too deep.");
  });

  it("leaves traces of that past in the dungeons, each text once", () => {
    const w = writeWritings(base());
    expect(w.inDungeons.mine[0]).toMatchObject({ title: "Mine wall", on: "stone" });
    const all = Object.values(w.inDungeons).flat().map((x) => x.title);
    expect(new Set(all).size).toBe(all.length);
    expect(texts(w)).not.toContain("Never shown");
  });

  it("never names the lair, even when it is the only dungeon", () => {
    const w = writeWritings(base({ dungeons: [{ id: "lair", name: "The Black Stair", style: "dungeon", lair: true, quest: true }] }));
    expect(texts(w)).not.toContain("Black Stair");
    expect(w.history).toHaveLength(1);
  });

  it("points nobody at a place with nothing to do, or a job the game doesn't have", () => {
    const b = base();
    const w = writeWritings({
      ...b, dungeons: b.dungeons.map((d) => ({ ...d, quest: d.lair })),
      fragments: [...b.fragments, f("l4", "lore", "REWARD for word of {npc}.", { title: "Reward", lore_type: "Notice", ties_to: "Bargain" })],
    });
    expect(texts(w)).not.toContain("Old Mine");
    expect(texts(w)).not.toContain("REWARD");
  });

  it("marks where the stolen thing was taken from", () => {
    const w = writeWritings(base({ story: {
      cards: [{ id: "card:crown", kind: "item", label: "The Crown" }, { id: "card:raid", kind: "event", label: "The Raid" }],
      strings: [{ id: "1", from: "card:raid", rel: "took", to: "card:crown" }, { id: "2", from: "card:raid", rel: "took from", to: "dungeon:mine" }],
    } }));
    expect(w.inDungeons.mine[0].paragraphs).toEqual(["Here rested the Crown."]);
  });

  it("records an event without its secrets or the lair", () => {
    const w = writeWritings(base({ story: {
      cards: [{ id: "card:raid", kind: "event", label: "The Raid" }],
      strings: [
        { id: "1", from: "npc:x", rel: "caused", to: "card:raid", hidden: { by_quest: "quest:q" } },
        { id: "2", from: "card:raid", rel: "took from", to: "dungeon:lair" },
        { id: "3", from: "card:raid", rel: "took", to: "npc:x" },
      ],
    } }));
    expect(w.accountOf("card:raid")).toEqual(["This is a true record of the Raid, set down so that it cannot be denied. It was then that Edda went missing."]);
  });

  it("writes nothing it has no text for", () => {
    const w = writeWritings(base({ fragments: [] }));
    expect(w.history).toBeNull();
    expect(texts(w)).toBe("");
  });

  it("lowers The inside a sentence only", () => {
    expect(lowerThe("The Ash Queen fled. The Tide rose in The Black Tide, The Seal lost.")).toBe("The Ash Queen fled. The Tide rose in the Black Tide, the Seal lost.");
  });
});
