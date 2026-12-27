import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mergeModel } from "../data_model/merge";
import { storyInputFromModule, type StoryInput } from "../story/derive";
import {
  adventureChecks, adventureGraph, alsoIn, goalText, linksFromBeats, linkedRefs, looseQuests, newBeatQuest,
  normalizeAdventure, openings, recordOf, stepsOf, withGoalKind, withOpensAfter, type Adventure,
} from "./adventure";

type Rec = Record<string, unknown>;
const ROOT = path.join(process.cwd(), "public/modules");
const read = (m: string, f: string): Rec | null => {
  const p = path.join(ROOT, m, `${f}.json`);
  return fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf8")) as Rec) : null;
};
const merged = (m: string, f: string) => mergeModel(f, read("default", f), read(m, f)) as Rec;

function small(over: Partial<StoryInput> = {}): StoryInput {
  const cell = (x: Rec = {}) => ({ id: "grass", walkable: true, ...x });
  return {
    maps: [{ id: "town", name: "Town", grid: [[cell({ npc: "ann", quest: "find_bob" }), cell({ dungeon: "cave" }), cell()]] }],
    npcs: [{ id: "ann", name: "Ann" }, { id: "bob", name: "Bob" }],
    quests: [
      { id: "find_bob", name: "Find Bob", description: "Bob is gone.", steps: [{ id: "s", kind: "meet", npc_id: "bob" }] },
      { id: "slay", name: "Slay", description: "End it.", start_triggers: [{ kind: "quest_done", quest_id: "find_bob" }], steps: [{ id: "s", kind: "kill", encounter_id: "ogre", map_id: "town", count: 2 }] },
    ],
    items: [], spawns: [], lore: [{ id: "tale", name: "A Tale" }],
    encounters: [{ id: "ogre", name: "The Ogre", monsters: ["ogre"] }],
    dungeons: [{ id: "cave", name: "Cave", prisoner_npc: "bob", levels: [{}] }],
    start: { map_id: "town", col: 2, row: 0 },
    ...over,
  };
}
const adventure = (over: Rec = {}): Adventure =>
  normalizeAdventure({ id: "a", name: "A", kind: "main", premise: "An ogre took Bob.", villain: { name: "Ogre", fight: "enc:ogre" }, beats: [{ quest: "find_bob" }, { quest: "slay" }], cast: [], ...over });
const messages = (a: Adventure, input: StoryInput, all = [a]) => adventureChecks(a, all, adventureGraph(input, all), input).map((c) => c.message);

describe("adventures", () => {
  it("finds nothing missing in a complete adventure", () => {
    expect(messages(adventure({ cast: [{ ref: "npc:ann" }, { ref: "npc:bob" }, { ref: "dungeon:cave" }] }), small())).toEqual([]);
  });

  it("names what is missing", () => {
    const input = small();
    expect(messages(adventure({ premise: "", villain: undefined, beats: [] }), input)).toEqual([
      "No premise yet: what is wrong in the world?", "No villain yet.", "No beats yet: the party has nothing to do.",
    ]);
    expect(messages(adventure({ villain: { name: "Ogre" } }), input)).toContain("Ogre has no fight.");
    expect(messages(adventure({ beats: [{ quest: "find_bob" }] }), input).join()).toContain("isn't on a map, and no beat sends the party to it");
    expect(messages(adventure({ beats: [{ quest: "slay" }], cast: [{ ref: "npc:bob" }] }), small({ quests: small().quests.slice(1) })).join()).toContain("Bob is held prisoner in Cave");
    expect(messages(adventure({ beats: [{ quest: "gone" }, { quest: "slay" }] }), input)).toContain('Beat "gone" doesn\'t exist any more.');
    expect(messages(adventure({ cast: [{ ref: "npc:zed" }, { ref: "lore:tale" }] }), input)).toEqual([
      "zed is linked but doesn't exist any more.", "A Tale isn't placed anywhere the party can read it.",
    ]);
  });

  it("doesn't ask a side adventure for a villain, and flags a beat used twice", () => {
    const a = adventure({ kind: "side", villain: undefined });
    const b = adventure({ id: "b", name: "B", cast: [{ ref: "npc:ann" }] });
    expect(messages(a, small(), [a, b])).toEqual(["Find Bob is also a beat of B.", "Slay is also a beat of B."]);
    expect(alsoIn("npc:ann", a, [a, b]).map((x) => x.id)).toEqual(["b"]);
  });

  it("offers the records its beats involve, once", () => {
    const input = small();
    const a = adventure({ cast: [{ ref: "npc:ann" }] });
    expect(linksFromBeats(a, adventureGraph(input, [a]), input).sort()).toEqual(["dungeon:cave", "map:town", "npc:bob"]);
  });

  it("puts goals and openings in words", () => {
    const input = small();
    const g = adventureGraph(input, []);
    expect(input.quests.map((q) => goalText(stepsOf(q)[0], input))).toEqual(["Meet Bob", "Defeat The Ogre ×2 in Town"]);
    expect(input.quests.map((q) => openings(q.id as string, q, g, input))).toEqual([["Ann asks"], ["After Find Bob"]]);
  });

  it("makes a new beat that opens after the last one", () => {
    const input = small();
    const q = newBeatQuest("Find Bob", adventure(), input.quests);
    expect(q).toMatchObject({ id: "find_bob_2", start_triggers: [{ kind: "quest_done", quest_id: "slay" }] });
    expect(withOpensAfter(q, "slay", false).start_triggers).toBeUndefined();
    expect(withOpensAfter(q, "slay", true).start_triggers).toHaveLength(1);
    expect(withGoalKind({ id: "s", name: "S", kind: "kill", encounter_id: "ogre", count: 2 }, "meet")).toEqual({ id: "s", name: "S", kind: "meet" });
  });

  it("keeps fields it doesn't know", () => {
    expect(normalizeAdventure({ id: "a", board: { cards: [] } })).toMatchObject({ board: { cards: [] }, name: "a", beats: [], cast: [] });
  });
});

describe("The Crystal Skull's adventures.json", () => {
  const data = Object.fromEntries(["maps", "npcs", "quests", "items", "encounters", "spawns", "dungeons", "lore"].map((f) => [f, merged("the-crystal-skull", f)]));
  const input = storyInputFromModule({ ...data, party: read("the-crystal-skull", "party") });
  const all = (read("the-crystal-skull", "adventures")?.adventures as Rec[]).map(normalizeAdventure);

  it("links only to records that exist, and uses every quest once", () => {
    for (const a of all) {
      for (const ref of linkedRefs(a)) expect(recordOf(ref, input), ref).toBeTruthy();
      for (const b of a.beats) expect(input.quests.some((q) => q.id === b.quest), b.quest).toBe(true);
    }
    expect(looseQuests(input.quests, all)).toEqual([]);
    const beats = all.flatMap((a) => a.beats.map((b) => b.quest));
    expect(new Set(beats).size).toBe(beats.length);
  });

  it("has nothing missing", () => {
    const g = adventureGraph(input, all);
    expect(all.flatMap((a) => adventureChecks(a, all, g, input).map((c) => `${a.name}: ${c.message}`))).toEqual([]);
  });
});
