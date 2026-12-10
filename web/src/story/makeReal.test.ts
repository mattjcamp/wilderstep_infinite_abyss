import { describe, expect, it } from "vitest";
import { deriveStoryGraph, normalizeAnnotations, type StoryInput } from "./derive";
import { planMakeReal } from "./makeReal";

const input: StoryInput = {
  start: { map_id: "town", col: 0, row: 0 },
  maps: [{ id: "town", name: "Willowbrook", grid: [[{ id: "g" }]] }],
  npcs: [{ id: "guild_master", name: "Other" }],
  quests: [{ id: "q", name: "The Quest", main_quest: true, start_triggers: [{ kind: "game_start" }], steps: [{ kind: "kill", encounter_id: "king" }] }],
  items: [], encounters: [{ id: "king", name: "The Orc King" }], spawns: [], dungeons: [], lore: [],
};
const story = normalizeAnnotations({
  cards: [
    { id: "card:guild_master", kind: "person", label: "The Guild Master", note: "Runs the thieves." },
    { id: "card:vault", kind: "place", label: "The Vault" },
    { id: "card:theft", kind: "event", label: "The Theft" },
  ],
  strings: [
    { id: "s1", from: "card:guild_master", to: "enc:king", rel: "serves" },
    { id: "s2", from: "card:guild_master", to: "card:vault", rel: "guards" },
  ],
  written: ["string:s1", "card:card:guild_master"],
});

describe("planMakeReal", () => {
  it("turns a drawn person into an unplaced NPC and moves its strings", () => {
    const p = planMakeReal(story.cards[0], story, input);
    expect(p.model).toBe("npcs");
    expect(p.record).toMatchObject({ id: "guild_master_2", name: "The Guild Master", personal_history: "Runs the thieves.", dialogs: [] });
    expect(p.cardId).toBe("npc:guild_master_2");
    expect(p.story.cards.map((c) => c.id)).toEqual(["card:vault", "card:theft"]);
    expect(p.story.strings[0]).toMatchObject({ from: "npc:guild_master_2", to: "enc:king" });
    expect(p.story.strings[1]).toMatchObject({ from: "npc:guild_master_2", to: "card:vault" });
    expect(p.story.written).toEqual(["string:s1", "card:npc:guild_master_2"]);
    // On the board, the NPC shows as a real card, flagged as not placed.
    const g = deriveStoryGraph({ ...input, npcs: [...input.npcs, p.record] }, p.story);
    const n = g.nodes.find((x) => x.id === "npc:guild_master_2")!;
    expect(n.flags).not.toContain("drawn");
    expect(n.flags).not.toContain("missing");
    expect(g.checks.some((c) => c.message.includes("The Guild Master isn't placed on any map"))).toBe(true);
  });

  it("keeps a record with no strings on the board", () => {
    const lone = normalizeAnnotations({ cards: [{ id: "card:hermit", kind: "person", label: "The Hermit" }], strings: [] });
    const p = planMakeReal(lone.cards[0], lone, input);
    expect(p.story.pins).toEqual(["npc:hermit"]);
    const g = deriveStoryGraph({ ...input, npcs: [...input.npcs, p.record] }, normalizeAnnotations(JSON.parse(JSON.stringify(p.story))));
    expect(g.nodes.some((n) => n.id === "npc:hermit")).toBe(true);
  });

  it("makes a blank map from the module's first tile", () => {
    const p = planMakeReal(story.cards[1], story, input, { id: "grass", name: "Grass", walkable: true });
    expect(p.record).toMatchObject({ id: "vault", name: "The Vault", width: 24, height: 18 });
    expect((p.record.grid as unknown[][])[17][23]).toEqual({ id: "grass", name: "Grass", walkable: true });
  });

  it("refuses kinds with no record of their own", () => {
    expect(() => planMakeReal(story.cards[2], story, input)).toThrow(/lore piece/);
  });
});
