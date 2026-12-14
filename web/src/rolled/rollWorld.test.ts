import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { deriveStoryGraph, type StoryInput } from "../story/derive";
import { normalizePatterns } from "../story/ideas";
import { readStage } from "./stage";
import { rollWorld, ROLLED_TAG } from "./rollWorld";
import { castRoll, rollMap, unrollMap } from "./castRoll";

const pats = normalizePatterns(JSON.parse(readFileSync(path.resolve(__dirname, "../story/__fixtures__/patterns.json"), "utf8")));

const grid = (w: number, h: number, put: Record<string, Record<string, unknown>>) =>
  Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => ({ id: "grass", ...(put[`${c},${r}`] ?? {}) })));
const input: StoryInput = {
  start: { map_id: "ov", col: 0, row: 0 },
  maps: [
    { id: "ov", name: "Overview", tags: ["Overview"], grid: grid(6, 2, { "1,0": { id: "cave_entrance" }, "2,0": { id: "cave_entrance" }, "5,0": { id: "cave_entrance" }, "0,1": { link: { map_id: "town" } } }) },
    {
      id: "town", name: "Stonekeep", tags: ["Town"],
      grid: grid(5, 2, { "0,0": { npc: "a" }, "1,0": { npc: "b" }, "2,0": { npc: "c" }, "3,0": { npc: "d" }, "4,0": { board: "nb" }, "0,1": { id: "object_signpost" }, "4,1": { link: { map_id: "ov" } } }),
    },
  ],
  npcs: ["a", "b", "c", "d"].map((id) => ({ id, name: null, sprite: "person/person_male_villager_normal.png" })),
  quests: [{ id: "mine", name: "My Hand-made Quest", start_triggers: [{ kind: "game_start" }], steps: [] }],
  items: [],
  encounters: [
    { id: "rats", name: "Rats", area: "dungeon", level: 1, monsters: ["rat"], monster_party_tile: "rat" },
    { id: "ogre", name: "Ogre", area: "dungeon", level: 5, monsters: ["ogre"], monster_party_tile: "ogre" },
  ],
  spawns: [], dungeons: [], lore: [],
};
const stage = readStage({ maps: input.maps as never, npcs: input.npcs as never, questIds: [], start: input.start });
const frags = [
  ...["Wenna", "Maren", "Tobin", "Corrin", "Ash", "Brokk"].map((text) => ({ kind: "name", name_kind: "Person", text })),
  ...["Saltmere", "Greywater Hollow"].map((text) => ({ kind: "name", name_kind: "Place", text })),
];
const premise = normalizePatterns([{
  id: "P103", name: "Raiders", shape: "[warlord] strikes from [stronghold] in [raids], and [victims] live in fear",
  roles: [{ name: "warlord", kinds: ["creature"] }, { name: "stronghold", kinds: ["dungeon"] }, { name: "raids", kinds: ["event"] }, { name: "victims", kinds: ["person"] }],
  starts_from: "", fits_when: [], adds: [{ from: "warlord", rel: "lives in", to: "stronghold" }, { from: "warlord", rel: "caused", to: "raids" }, { from: "victims", rel: "fears", to: "warlord" }],
  prompts: {}, fragments: [],
}])[0];
const patterns = [...pats, premise];

describe("rollWorld", () => {
  const r = rollWorld(input, stage, patterns, frags, { seed: "test" });

  it("is the same for the same seed, and differs across seeds", () => {
    expect(rollWorld(input, stage, patterns, frags, { seed: "test" })).toEqual(r);
    const others = ["a", "b", "c", "d", "e"].map((seed) => JSON.stringify(rollWorld(input, stage, patterns, frags, { seed }).story));
    expect(new Set(others).size).toBeGreaterThan(1);
  });

  it("starts from the premise, with a main quest to defeat its antagonist", () => {
    expect(r.premise).toBe("P103");
    const main = r.quests.find((q) => q.main_quest)!;
    expect(main.name).toMatch(/^Defeat /);
    expect(main.tags).toEqual([ROLLED_TAG]);
    expect(r.story.strings.some((s) => s.from === `quest:${main.id}` && s.rel === "defeat")).toBe(true);
  });

  it("casts stage townsfolk for people, and names them", () => {
    const victims = r.story.strings.find((s) => s.rel === "fears")!;
    expect(victims.from).toMatch(/^npc:[abcd]$/);
    expect(r.npcNames[victims.from.slice(4)]).toBeTruthy();
  });

  it("never touches the module's own quests, and gives a valid world", () => {
    expect(r.quests.some((q) => q.id === "mine")).toBe(false);
    expect(r.ok).toBe(true);
    const g = deriveStoryGraph({ ...input, quests: r.quests, lore: r.lore, npcs: input.npcs.map((n) => ({ ...n, name: r.npcNames[String(n.id)] ?? n.name })) }, r.story);
    expect(g.checks.some((c) => /shares nothing with/.test(c.message))).toBe(false);
  });

  it("names event, secret and power cards from the Names tab, falling back to the role", () => {
    const named = [
      ...frags,
      ...["The Black Tide", "The Drowning Year", "The Salt Plague"].map((text) => ({ kind: "name", name_kind: "Event", text })),
      ...["The Hidden Ledger", "The Second Bell"].map((text) => ({ kind: "name", name_kind: "secret", text })),
    ];
    const events = (fr: typeof frags) => ["a", "b", "c", "d", "e", "f"].flatMap((seed) => rollWorld(input, stage, patterns, fr, { seed }).story.cards.filter((c) => c.kind === "event").map((c) => c.label));
    expect(events(frags).length).toBeGreaterThan(0);
    expect(events(frags).every((l) => /^The (Raids|[A-Z]\w+)$/.test(l))).toBe(true);
    for (const l of events(named)) expect(["The Black Tide", "The Drowning Year", "The Salt Plague"]).toContain(l);
  });

  it("doesn't apply one pattern twice while another still fits", () => {
    for (const seed of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
      const used = rollWorld(input, stage, patterns, frags, { seed }).log.filter((l) => l.startsWith("Idea ")).map((l) => l.split(" ")[1]);
      expect(new Set(used).size, seed).toBe(used.length);
    }
  });

  it("says so when there's no premise to start from", () => {
    const none = rollWorld(input, stage, pats.filter((p) => !!p.starts_from), frags, { seed: "x" });
    expect(none.ok).toBe(false);
    expect(none.log[0]).toMatch(/No premise/);
  });
});

describe("castRoll", () => {
  const r = rollWorld(input, stage, patterns, frags, { seed: "test" });
  const c = castRoll(r, input, stage, "test");
  const main = c.quests.find((q) => q.main_quest)!;
  const step = (main.steps as Array<Record<string, unknown>>)[0];
  const lair = c.dungeons.find((d) => d.id === step.dungeon_id)!;

  it("puts the antagonist's lair on the farthest site, with its fight on the bottom floor", () => {
    expect(c.mapEdits).toContainEqual({ map: "ov", col: 5, row: 0, patch: { dungeon: lair.id, show_link_placard: true } });
    expect(String(lair.description)).toMatch(/^The lair of /);
    for (const d of c.dungeons) expect(String(d.description)).not.toMatch(/\?$/);
    expect(step).toMatchObject({ kind: "kill", location_kind: "dungeon", dungeon_level: 3, count: 1 });
    const enc0 = c.encounters.find((e) => e.id === step.encounter_id)!;
    expect(enc0).toBeTruthy();
  });

  it("keeps every rolled dungeon at a starting party's tiers (no hard or boss floors)", () => {
    expect(lair.difficulty).toBe("normal");
    for (const d of c.dungeons) {
      expect(["easy", "normal"]).toContain(d.difficulty);
      for (const l of d.levels as Array<Record<string, unknown>>) expect(l.difficulty).toBeUndefined();
    }
    const enc = c.encounters.find((e) => e.id === step.encounter_id)!;
    expect(enc).toMatchObject({ weight: 0, tags: [ROLLED_TAG], monsters: ["ogre"] });
  });

  it("makes the drawn cards real on the board", () => {
    expect(c.story.cards.some((x) => x.kind === "dungeon" || x.kind === "place")).toBe(false);
    expect(c.story.strings.some((s) => s.to === `enc:${step.encounter_id}` && s.rel === "defeat")).toBe(true);
  });

  it("gives every quest an objective", () => {
    for (const q of c.quests) expect((q.steps as unknown[]).length).toBe(1);
  });

  it("only edits free sites and lore spots", () => {
    for (const e of c.mapEdits) {
      if ("dungeon" in e.patch) expect(stage.dungeonSites.some((s) => s.map === e.map && s.col === e.col && s.row === e.row)).toBe(true);
      if ("lore" in e.patch) expect(stage.loreSpots.some((s) => s.map === e.map && s.col === e.col && s.row === e.row)).toBe(true);
    }
  });

  it("is the same for the same seed", () => {
    expect(castRoll(r, input, stage, "test")).toEqual(c);
  });

  it("opens a spare dungeon on a free site when the lair is the story's only place", () => {
    // A premise whose only place is the lair, and a side quest with no
    // place of its own: it needs somewhere other than the lair to go.
    const lone = normalizePatterns([{
      id: "PX", name: "Lone lair", shape: "[beast] waits in [den]",
      roles: [{ name: "beast", kinds: ["creature"] }, { name: "den", kinds: ["dungeon"] }],
      starts_from: "", fits_when: [], adds: [{ from: "beast", rel: "lives in", to: "den" }], prompts: {}, fragments: [],
    }])[0];
    const roll = rollWorld(input, stage, [lone], frags, { seed: "lone", ideas: 0 });
    roll.quests.push({ id: "odd_job", name: "Odd job", tags: [ROLLED_TAG], boards: ["nb"], steps: [] });
    const names = [...frags, { kind: "name", name_kind: "Place", text: "The Sunk Steps" }];
    const cast = castRoll(roll, input, stage, "lone", { fragments: names as never });
    const job = cast.quests.find((q) => q.id === "odd_job")!;
    const st = (job.steps as Array<Record<string, unknown>>)[0];
    expect(st).toMatchObject({ kind: "reach", dungeon_id: "sunk_steps" });
    expect(cast.dungeons.map((d) => d.name)).toEqual(expect.arrayContaining(["The Sunk Steps"]));
    expect(cast.dungeons.find((d) => d.id === "sunk_steps")!.difficulty).not.toBe("hard");
  });
});

describe("rolling and unrolling a map", () => {
  const map = { id: "t", grid: [[{ id: "g", npc: "a", quest: "mine" }, { id: "object_book" }, { id: "cave_entrance" }]] };
  it("puts back only the cells a roll changed, keeping the module's own fields", () => {
    const rolled = rollMap(map, [
      { map: "t", col: 0, row: 0, patch: { quest: "rolled_q" } },
      { map: "t", col: 1, row: 0, patch: { lore: "rolled_l" } },
      { map: "t", col: 2, row: 0, patch: { dungeon: "rolled_d" } },
    ]);
    expect((rolled.grid as Array<Array<Record<string, unknown>>>)[0][2].dungeon).toBe("rolled_d");
    expect(unrollMap(rolled)).toEqual(map);
  });
  it("undoes an older roll (no remembered cells) by its rolled ids", () => {
    const legacy = { id: "t", rolled: true, grid: [[{ id: "g", npc: "a" }, { id: "object_book", lore: "rolled_l" }, { id: "cave_entrance", dungeon: "rolled_d" }]] };
    expect(unrollMap(legacy, new Set(["rolled_l", "rolled_d"]))).toEqual({ id: "t", grid: [[{ id: "g", npc: "a" }, { id: "object_book" }, { id: "cave_entrance" }]] });
  });
});
