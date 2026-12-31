import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mergeModel } from "../data_model/merge";
import { storyInputFromModule, type StoryInput } from "../story/derive";
import {
  adventureChecks, adventureGraph, alsoIn, goalText, linksFromBeats, linkedRefs, newBeat,
  normalizeAdventure, openings, recordOf, stepsOf, withBeatName, withFinale, withGoalKind, withOpensAfter, withoutBeats, type Adventure,
} from "./adventure";
import { questsFromAdventures } from "./beats";

type Rec = Record<string, unknown>;
const ROOT = path.join(process.cwd(), "public/modules");
const read = (m: string, f: string): Rec | null => {
  const p = path.join(ROOT, m, `${f}.json`);
  return fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf8")) as Rec) : null;
};
const merged = (m: string, f: string) => mergeModel(f, read("default", f), read(m, f)) as Rec;

const FIND: Rec = { id: "find_bob", name: "Find Bob", description: "Bob is gone.", steps: [{ id: "s", kind: "meet", npc_id: "bob", meet_dialog: "You came!" }] };
const SLAY: Rec = { id: "slay", name: "Slay", description: "End it.", main_quest: true, start_triggers: [{ kind: "quest_done", quest_id: "find_bob" }], steps: [{ id: "s", kind: "kill", encounter_id: "ogre", map_id: "town", count: 2 }] };

function small(over: Partial<StoryInput> = {}): StoryInput {
  const cell = (x: Rec = {}) => ({ id: "grass", walkable: true, ...x });
  return {
    maps: [{ id: "town", name: "Town", grid: [[cell({ npc: "ann", quest: "find_bob" }), cell({ dungeon: "cave" }), cell()]] }],
    npcs: [{ id: "ann", name: "Ann" }, { id: "bob", name: "Bob" }],
    quests: [FIND, SLAY],
    items: [], spawns: [], lore: [{ id: "tale", name: "A Tale" }],
    encounters: [{ id: "ogre", name: "The Ogre", monsters: ["ogre"] }],
    dungeons: [{ id: "cave", name: "Cave", prisoner_npc: "bob", levels: [{}] }],
    start: { map_id: "town", col: 2, row: 0 },
    ...over,
  };
}
const adventure = (over: Rec = {}): Adventure =>
  normalizeAdventure({ id: "a", name: "A", kind: "main", premise: "An ogre took Bob.", beats: [FIND, SLAY], cast: [], ...over });
const messages = (a: Adventure, input: StoryInput, all = [a]) => adventureChecks(a, all, adventureGraph(input, all), input).map((c) => c.message);

describe("adventures", () => {
  it("finds nothing missing in a complete adventure", () => {
    expect(messages(adventure({ cast: [{ ref: "npc:ann" }, { ref: "npc:bob" }, { ref: "dungeon:cave" }] }), small())).toEqual([]);
  });

  it("asks for the words of someone the party meets", () => {
    const find = (over: Rec) => messages(adventure({ beats: [{ ...FIND, steps: [{ id: "s", kind: "meet", npc_id: "bob" }], ...over }, SLAY] }), small());
    const ask = "Find Bob: write what Bob says when met.";
    expect(find({})).toContain(ask);
    // Ann gives it on the map, so the start dialog is hers, not Bob's.
    expect(find({ start_dialog: "Find my Bob." })).toContain(ask);
    const ungiven = small();
    ungiven.maps[0] = { id: "town", name: "Town", grid: [[{ id: "grass", npc: "ann" }]] } as never;
    const a = adventure({ beats: [{ ...FIND, steps: [{ id: "s", kind: "meet", npc_id: "bob" }], start_dialog: "You came!" }, SLAY] });
    expect(messages(a, ungiven)).not.toContain(ask);
  });

  it("names what is missing", () => {
    const input = small();
    expect(messages(adventure({ premise: "", beats: [] }), input)).toEqual([
      "No premise yet: what is wrong in the world?", "No beats yet: the party has nothing to do.",
    ]);
    expect(messages(adventure({ beats: [SLAY], cast: [{ ref: "npc:bob" }] }), small({ quests: small().quests.slice(1) })).join()).toContain("Bob is held prisoner in Cave");
    expect(messages(adventure({ beats: [FIND, { ...SLAY, main_quest: undefined }] }), input).join()).toContain("No beat ends this adventure");
    expect(messages(adventure({ cast: [{ ref: "npc:zed" }, { ref: "lore:tale" }] }), input)).toEqual([
      "zed is linked but doesn't exist any more.", "A Tale isn't placed anywhere the party can read it.",
    ]);
  });

  it("keeps the text of fields it no longer has in the premise, once", () => {
    const old = {
      premise: "The Skull is gone.", stakes: "The dead rise", opening: "A rumor", ending: "", levels: "1-3",
      villain: { name: "The Orc King", goal: "The town", npc: "npc:bob", fight: "enc:ogre" }, cast: [{ ref: "npc:bob", role: "witness" }],
    };
    const a = adventure(old);
    expect(a.premise).toBe("The Skull is gone.\n\nStakes: The dead rise\nVillain: The Orc King. Wants: The town\nOpening: A rumor\nParty levels: 1-3");
    expect(a.cast).toEqual([{ ref: "npc:bob", role: "witness" }, { ref: "enc:ogre", role: "boss" }]);
    expect(Object.keys(a)).not.toEqual(expect.arrayContaining(["villain"]));
    expect(normalizeAdventure(a as unknown as Rec)).toEqual(a);
    expect(old.cast).toHaveLength(1);
  });

  it("flags a beat used twice", () => {
    const a = adventure({ kind: "side" });
    const b = adventure({ id: "b", name: "B", cast: [{ ref: "npc:ann" }] });
    expect(messages(a, small(), [a, b])).toEqual(["Find Bob has the same id (find_bob) as a beat of B.", "Slay has the same id (slay) as a beat of B."]);
    expect(alsoIn("npc:ann", a, [a, b]).map((x) => x.id)).toEqual(["b"]);
  });

  it("offers the records its beats involve, once", () => {
    const input = small();
    const a = adventure({ cast: [{ ref: "npc:ann" }] });
    expect(linksFromBeats(a, adventureGraph(input, [a]), input).sort()).toEqual(["dungeon:cave", "enc:ogre", "map:town", "npc:bob"]);
  });

  it("puts goals and openings in words", () => {
    const input = small();
    const g = adventureGraph(input, []);
    expect(input.quests.map((q) => goalText(stepsOf(q)[0], input))).toEqual(["Meet Bob", "Defeat The Ogre ×2 in Town"]);
    expect(input.quests.map((q) => openings(q.id as string, q, g, input))).toEqual([["Ann asks"], ["After Find Bob"]]);
  });

  it("makes a new beat that opens after the last one", () => {
    const q = newBeat("Find Bob", adventure(), [adventure()]);
    expect(q).toMatchObject({ id: "find_bob_2", start_triggers: [{ kind: "quest_done", quest_id: "slay" }] });
    expect(withOpensAfter(q, "slay", false).start_triggers).toBeUndefined();
    expect(withOpensAfter(q, "slay", true).start_triggers).toHaveLength(1);
    expect(withGoalKind({ id: "s", name: "S", kind: "kill", encounter_id: "ogre", count: 2 }, "meet")).toEqual({ id: "s", name: "S", kind: "meet" });
    // A place to reach that becomes a fight stays where it was.
    const here = { id: "s", name: "S", location_kind: "map", map_id: "town" };
    const held = { id: "s", name: "S", npc_id: "bob", dungeon_id: "cave", dungeon_level: 2, location_kind: "dungeon", meet_dialog: "Hi." };
    expect(withGoalKind({ ...held, kind: "meet" }, "free")).toEqual({ ...held, kind: "free" });
    expect(withGoalKind({ ...here, kind: "discover", col: 1, row: 2 }, "kill")).toEqual({ ...here, kind: "kill", positions: [{ col: 1, row: 2 }] });
    // A dungeon to explore that becomes a fight is still that dungeon.
    expect(withGoalKind({ id: "s", name: "S", kind: "reach", dungeon_id: "cave" }, "kill")).toEqual({ id: "s", name: "S", kind: "kill", location_kind: "dungeon", dungeon_id: "cave" });
  });

  it("renames a beat with its one goal, unless the goal has its own name", () => {
    const beat = (step: string) => ({ id: "x", name: "Old", steps: [{ id: "s", name: step }] });
    expect(withBeatName(beat("Old"), "New")).toEqual({ ...beat("New"), name: "New" });
    expect(withBeatName(beat("Mine"), "New")).toEqual({ ...beat("Mine"), name: "New" });
  });

  it("asks where the lore of a goal is read", () => {
    const beats = [FIND, { ...SLAY, steps: [{ id: "s", kind: "read_lore", lore_id: "tale" }] }];
    const missing = "A Tale isn't placed anywhere the party can read it.";
    expect(messages(adventure({ beats }), small())).toContain(missing);
    expect(messages(adventure({ beats }), small({ items: [{ id: "book", name: "Book", lore: "tale" }] }))).not.toContain(missing);
  });

  it("deletes beats, leaving no link to a deleted one", () => {
    const all = [adventure(), adventure({ id: "b", beats: [] })] as unknown as Rec[];
    const ids = (as: Rec[]) => as.map((a) => (a.beats as Rec[]).map((b) => b.id));
    const left = withoutBeats(all, new Set(["find_bob"]));
    expect(ids(left)).toEqual([["slay"], []]);
    expect((left[0].beats as Rec[])[0].start_triggers).toBeUndefined();
  });

  it("has one ending in the module", () => {
    const flags = (as: Rec[]) => (as[0].beats as Rec[]).map((b) => b.main_quest);
    const all = [adventure()] as unknown as Rec[];
    expect(flags(withFinale(all, "find_bob", true))).toEqual([true, undefined]);
    expect(flags(withFinale(all, "find_bob", false))).toEqual([undefined, true]);
    expect(flags(withFinale(all, "slay", false))).toEqual([undefined, undefined]);
  });

  it("keeps fields it doesn't know", () => {
    expect(normalizeAdventure({ id: "a", board: { cards: [] } })).toMatchObject({ board: { cards: [] }, name: "a", beats: [], cast: [] });
  });
});

describe("The Crystal Skull's adventures.json", () => {
  const data = Object.fromEntries(["maps", "npcs", "items", "encounters", "spawns", "dungeons", "lore"].map((f) => [f, merged("the-crystal-skull", f)]));
  const file = read("the-crystal-skull", "adventures")?.adventures as Rec[];
  const input = storyInputFromModule({ ...data, quests: { quests: questsFromAdventures(file) }, party: read("the-crystal-skull", "party") });
  const all = file.map(normalizeAdventure);

  it("links only to records that exist, and names each beat once", () => {
    for (const a of all) {
      for (const ref of linkedRefs(a)) expect(recordOf(ref, input), ref).toBeTruthy();
    }
    const beats = all.flatMap((a) => a.beats.map((b) => b.id));
    expect(new Set(beats).size).toBe(beats.length);
  });

  it("has nothing missing", () => {
    const g = adventureGraph(input, all);
    expect(all.flatMap((a) => adventureChecks(a, all, g, input).map((c) => `${a.name}: ${c.message}`))).toEqual([]);
  });
});
