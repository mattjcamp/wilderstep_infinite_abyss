import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { StaticModuleSource } from "../data_model/StaticModuleSource";
import { normalizeFragments } from "../fragments/types";
import { storyInputFromModule, type StoryInput } from "../story/derive";
import { normalizePatterns } from "../story/ideas";
import { castRoll, REWARD_ITEM_CAP, rewardItems, rollMap, unrollMap } from "./castRoll";
import { dialogFor, townSeats, unplacedTownsfolk } from "./people";
import { rollModule, rollNpcs, unrollNpcs, unrollStage } from "./rollModule";
import { ROLLED_TAG, type RollResult } from "./rollWorld";
import { readStage } from "./stage";
import { checkPlayable } from "./verify";

type Rec = Record<string, unknown>;
const pats = normalizePatterns(JSON.parse(readFileSync(path.resolve(__dirname, "../story/__fixtures__/patterns.json"), "utf8")));
const premise = normalizePatterns([{
  id: "P103", name: "Raiders", shape: "[warlord] strikes from [stronghold] in [raids], and [victims] live in fear",
  roles: [{ name: "warlord", kinds: ["creature"] }, { name: "stronghold", kinds: ["dungeon"] }, { name: "raids", kinds: ["event"] }, { name: "victims", kinds: ["person"] }],
  starts_from: "", fits_when: [], adds: [{ from: "warlord", rel: "lives in", to: "stronghold" }, { from: "warlord", rel: "caused", to: "raids" }, { from: "victims", rel: "fears", to: "warlord" }],
  prompts: {}, fragments: [],
}])[0];
const patterns = [...pats, premise];
const frags = [
  ...["Wenna", "Maren", "Tobin", "Corrin", "Ash", "Brokk", "Hilde", "Osric", "Reed", "Dagna"].map((text) => ({ kind: "name", name_kind: "Person", text })),
  ...["Saltmere", "Greywater Hollow", "Brinewick"].map((text) => ({ kind: "name", name_kind: "Place", text })),
];

const grid = (w: number, h: number, put: Record<string, Rec>) =>
  Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => ({ id: "grass", ...(put[`${c},${r}`] ?? {}) })));
/** A tiny stage: an overview with three entrances, and a town whose
 *  townsfolk are either placed or (unplaced) only records. */
const stageInput = (placed: boolean): StoryInput => ({
  start: { map_id: "town", col: 4, row: 4 },
  maps: [
    { id: "ov", name: "Overview", tags: ["Overview"], grid: grid(8, 3, { "1,0": { id: "cave_entrance" }, "4,1": { id: "cave_entrance" }, "7,2": { id: "cave_entrance" }, "0,2": { link: { map_id: "town" } } }) },
    {
      id: "town", name: "Stonekeep", tags: ["Town"],
      grid: grid(8, 6, {
        ...(placed ? { "1,1": { npc: "a" }, "3,1": { npc: "b" }, "5,1": { npc: "c" }, "1,3": { npc: "d" } } : {}),
        "6,3": { board: "nb" }, "0,0": { id: "object_signpost" }, "7,0": { id: "town_market_stall" }, "4,5": { link: { map_id: "ov" } },
      }),
    },
  ],
  npcs: [
    ...["a", "b", "c", "d"].map((id) => ({ id, name: null, sprite: "person/person_male_villager_normal.png", dialogs: [] })),
    { id: "shop", name: "Olga", sprite: "person/person_female_villager_poor.png", counter: "general" },
  ],
  quests: [], items: [],
  encounters: [
    { id: "rats", name: "Rats", area: "dungeon", level: 1, monsters: ["rat"], monster_party_tile: "rat" },
    { id: "ogre", name: "Ogre", area: "dungeon", level: 5, monsters: ["ogre"], monster_party_tile: "ogre" },
  ],
  spawns: [], dungeons: [], lore: [],
});
const tiles = [{ id: "grass", walkable: true }, { id: "town_market_stall", walkable: false }, { id: "object_signpost", walkable: true }, { id: "cave_entrance", walkable: true }];
const monsters = new Set(["rat", "ogre"]);
const seeds = Array.from({ length: 20 }, (_, i) => `seed${i}`);

describe("rollModule on a small stage", () => {
  const input = stageInput(true);
  const r = rollModule(input, patterns, frags, { seed: "test", tiles, monsters });

  it("is the same for the same seed", () => {
    expect(rollModule(input, patterns, frags, { seed: "test", tiles, monsters })).toEqual(r);
  });

  it("can be played through, every seed", () => {
    for (const seed of seeds) {
      const x = rollModule(input, patterns, frags, { seed, tiles, monsters });
      expect(x.playable.problems, seed).toEqual([]);
      expect(x.playable.ok, seed).toBe(true);
    }
  });

  it("plays the main quest as a chain: a plea, the lair, the villain", () => {
    const qs = r.cast.quests;
    const main = qs.find((q) => q.main_quest)!;
    const plea = qs.find((q) => String(q.id).endsWith("_plea"))!;
    const find = qs.find((q) => String(q.id).endsWith("_find"))!;
    expect(plea.start_triggers).toEqual([expect.objectContaining({ kind: "game_start" })]);
    expect((plea.steps as Rec[])[0]).toMatchObject({ kind: "meet" });
    expect(find.start_triggers).toEqual([{ kind: "quest_done", quest_id: plea.id }]);
    expect((find.steps as Rec[])[0]).toMatchObject({ kind: "reach", dungeon_id: (main.steps as Rec[])[0].dungeon_id, dungeon_level: 1 });
    expect(main.start_triggers).toEqual([{ kind: "quest_done", quest_id: find.id }]);
    expect(new Set([plea.storyline, find.storyline, main.storyline]).size).toBe(1);
    expect(r.playable.order.slice(0, 3)).toEqual([plea.id, find.id, main.id]);
    for (const q of qs) expect(q.rewards).toBeTruthy();
  });

  it("gives everyone in the story lines from it", () => {
    const victims = r.cast.story.strings.find((s) => s.rel === "fears")!;
    const id = victims.from.slice(4);
    const lines = (r.cast.npcEdits[id]?.dialogs ?? r.cast.npcs.find((n) => n.id === id)?.dialogs) as Array<{ text: string }>;
    expect(lines[0].text).toMatch(/^I am .+\. I fear /);
  });

  it("leaves no person only on the board", () => {
    expect(r.cast.story.cards.some((c) => c.kind === "person")).toBe(false);
  });

  it("applies to NPC records, and comes off again", () => {
    const rolled = rollNpcs(input.npcs, r.roll.npcNames, r.cast);
    expect(rolled.length).toBe(input.npcs.length + r.cast.npcs.length);
    expect(unrollNpcs(rolled)).toEqual(input.npcs);
    const maps = input.maps.map((m) => rollMap(m, r.mapEdits.filter((e) => e.map === m.id)));
    expect(maps.map((m) => unrollMap(m))).toEqual(input.maps);
  });
});

describe("rollModule on a stage whose townsfolk stand nowhere", () => {
  const input = stageInput(false);

  it("seats them in town first, then rolls a playable module", () => {
    for (const seed of seeds) {
      const r = rollModule(input, patterns, frags, { seed, tiles, monsters });
      const seated = r.mapEdits.filter((e) => ["a", "b", "c", "d"].includes(String(e.patch.npc)));
      expect(seated.length, seed).toBe(4);
      expect(r.stage.npcSpots.length).toBe(4);
      expect(r.playable.ok, `${seed}: ${r.playable.problems.join("; ")}`).toBe(true);
    }
  });
});

describe("castRoll side-quest objectives", () => {
  const input = stageInput(true);
  const stage = readStage({ maps: input.maps as never, npcs: input.npcs as never, questIds: [], start: input.start });
  // A hand-made roll: the antagonist and its lair, a beast to hunt, a
  // townsperson carried off, and one giver with two quests.
  const roll: RollResult = {
    seed: "x", premise: "P0", ok: true, log: [], checks: [], lore: [], npcNames: { a: "Ash", b: "Brokk" },
    quests: [
      { id: "main", name: "Defeat the Warlord", tags: [ROLLED_TAG], main_quest: true, start_triggers: [{ kind: "game_start" }], steps: [] },
      { id: "hunt", name: "Hunt: Ash", tags: [ROLLED_TAG], steps: [], boards: ["nb"] },
      { id: "save", name: "Rescue: Brokk", tags: [ROLLED_TAG], steps: [], boards: ["nb"] },
    ],
    story: {
      cards: [
        { id: "card:warlord", kind: "creature", label: "The Warlord" },
        { id: "card:beast", kind: "creature", label: "The Beast" },
        { id: "card:den", kind: "dungeon", label: "The Den" },
      ],
      strings: [
        { id: "1", from: "quest:main", to: "card:warlord", rel: "defeat" },
        { id: "2", from: "card:beast", to: "card:den", rel: "lives in" },
        { id: "3", from: "npc:a", to: "quest:hunt", rel: "gives" },
        { id: "4", from: "quest:hunt", to: "card:beast", rel: "defeat" },
        { id: "5", from: "npc:b", to: "card:beast", rel: "captive of" },
        { id: "6", from: "npc:a", to: "quest:save", rel: "gives" },
        { id: "7", from: "quest:save", to: "npc:b", rel: "meet" },
      ],
    },
  };
  const c = castRoll(roll, input, stage, "x");
  const q = (id: string) => c.quests.find((x) => x.id === id)!;

  it("hunts a foe on the bottom floor of its den", () => {
    const den = c.dungeons.find((d) => d.name === "The Den")!;
    expect(q("hunt").name).toBe("Defeat The Beast");
    expect((q("hunt").steps as Rec[])[0]).toMatchObject({ kind: "kill", dungeon_id: den.id, dungeon_level: (den.levels as unknown[]).length });
  });

  it("takes a captive out of town into their captor's dungeon, and makes finding them a rescue", () => {
    const den = c.dungeons.find((d) => d.name === "The Den")!;
    expect(den.prisoner_npc).toBe("b");
    expect(c.mapEdits).toContainEqual({ map: "town", col: 3, row: 1, patch: { npc: null } });
    expect(q("save").name).toBe("Rescue Brokk");
    expect((q("save").steps as Rec[])[0]).toMatchObject({ kind: "meet", npc_id: "b" });
  });

  it("gives one quest per giver's cell; the next goes on the board", () => {
    const onCell = c.mapEdits.filter((e) => e.map === "town" && e.col === 1 && e.row === 1 && "quest" in e.patch);
    expect(onCell).toHaveLength(1);
    const other = onCell[0].patch.quest === "hunt" ? q("save") : q("hunt");
    expect(other.boards).toEqual(["nb"]);
  });
});

describe("castRoll: a captor with two captives, and what givers say", () => {
  const input = stageInput(true);
  const stage = readStage({ maps: input.maps as never, npcs: input.npcs as never, questIds: [], start: input.start });
  // As rolled in play: one monster lives in two dungeons and holds two
  // townsfolk, and an idea named its rescue for the monster.
  const roll: RollResult = {
    seed: "x", premise: "P0", ok: true, log: [], checks: [], lore: [], npcNames: { a: "Ash", b: "Brokk", c: "Corrin", d: "Dagna" },
    quests: [
      { id: "main", name: "Defeat the Warlord", tags: [ROLLED_TAG], main_quest: true, start_triggers: [{ kind: "game_start" }], steps: [] },
      { id: "rescue_crawler", name: "Rescue Brine Crawler", tags: [ROLLED_TAG], boards: ["nb"], steps: [{ id: "m1", name: "Meet Brokk", kind: "meet", npc_id: "b" }] },
      { id: "search", name: "Search: Corrin", tags: [ROLLED_TAG], boards: ["nb"], steps: [{ id: "m2", name: "Meet Corrin", kind: "meet", npc_id: "c" }] },
    ],
    story: {
      cards: [
        { id: "card:warlord", kind: "creature", label: "The Warlord" },
        { id: "card:crawler", kind: "creature", label: "Brine Crawler" },
        { id: "card:steps", kind: "dungeon", label: "The Sunk Steps" },
        { id: "card:brinewick", kind: "dungeon", label: "Brinewick" },
      ],
      strings: [
        { id: "1", from: "quest:main", to: "card:warlord", rel: "defeat" },
        { id: "2", from: "card:crawler", to: "card:brinewick", rel: "lives in" },
        { id: "3", from: "card:crawler", to: "card:steps", rel: "lives in" },
        { id: "4", from: "npc:c", to: "card:crawler", rel: "captive of" },
        { id: "5", from: "npc:b", to: "card:crawler", rel: "captive of" },
        { id: "6", from: "npc:a", to: "npc:b", rel: "loves" },
        { id: "7", from: "npc:a", to: "quest:rescue_crawler", rel: "gives" },
        { id: "8", from: "quest:rescue_crawler", to: "npc:b", rel: "meet" },
        { id: "9", from: "npc:d", to: "quest:search", rel: "gives" },
        { id: "10", from: "quest:search", to: "npc:c", rel: "meet" },
      ],
    },
  };
  const plea = { kind: "dialog", text: "They took {npc}. Dragged them down into {place}. Will you?", line_type: "Rescue plea", speaker_role: "Any", mood: "Afraid", status: "Ready" };
  const c = castRoll(roll, input, stage, "x", { fragments: [plea] });
  const q = (id: string) => c.quests.find((x) => x.id === id)!;

  it("holds each captive in a different one of the captor's dungeons", () => {
    const held = c.dungeons.filter((d) => d.prisoner_npc).map((d) => [d.name, d.prisoner_npc]);
    expect(held.map(([, n]) => n).sort()).toEqual(["b", "c"]);
    expect(new Set(held.map(([d]) => d)).size).toBe(2);
  });

  it("names a rescue for the captive, never the captor", () => {
    expect(q("rescue_crawler").name).toBe("Rescue Brokk");
    expect(q("search").name).toBe("Rescue Corrin");
  });

  it("has the giver say who they are, what happened and what they want", () => {
    const prison = c.dungeons.find((d) => d.prisoner_npc === "b")!;
    const said = String(q("rescue_crawler").start_dialog);
    expect(said).toContain("I'm Ash.");
    expect(said).toContain("Brokk");
    expect(said).toContain(`They took Brokk. Dragged them down into ${String(prison.name)}. Will you?`);
    expect(String(q("rescue_crawler").end_dialog)).toContain("Brokk");
    // Freed before the quest was taken: surprise, then the same thanks.
    const done = String(q("rescue_crawler").done_dialog);
    expect(done.endsWith(String(q("rescue_crawler").end_dialog))).toBe(true);
    expect(done.length).toBeGreaterThan(String(q("rescue_crawler").end_dialog).length);
    // No fitting fragment for Dagna's: a built-in line, still filled.
    expect(String(q("search").start_dialog)).toMatch(/^I'm Dagna\. .*Corrin/);
    for (const x of c.quests) expect(String(x.start_dialog ?? "")).not.toMatch(/[{}]/);
  });
});

describe("rewardItems", () => {
  const items = [
    { id: "torch", category: "general", item_type: "torch", buy: 5 },
    { id: "potion", category: "potion", item_type: "potion", buy: 40 },
    { id: "plate", category: "armors", item_type: "plate", buy: 200 },
    { id: "key", category: "general", item_type: "key", buy: 10 },
    { id: "free", category: "general", item_type: "torch", buy: 0 },
    { id: "skull", category: "quest_items", item_type: "quest_item" },
  ];
  it("offers only cheap supplies under the cap: no gear, keys, quest items or free things", () => {
    expect(rewardItems(items, 25).map((x) => x.id)).toEqual(["torch"]);
    expect(rewardItems(items, 60).map((x) => x.id)).toEqual(["torch", "potion"]);
  });
});

describe("people", () => {
  const town = stageInput(true).maps[1];
  it("keep a hidden truth to themselves until its quest is done", () => {
    const story = { cards: [], strings: [
      { id: "s1", from: "npc:a", to: "enc:x", rel: "fears" },
      { id: "s2", from: "npc:a", to: "card:fire", rel: "caused", hidden: { by_quest: "quest:q" } },
    ] };
    const lines = dialogFor("npc:a", "Wenna", story, (id) => ({ "enc:x": "The Ogre", "card:fire": "The Fire" })[id]);
    expect(lines.map((l) => l.text).join(" ")).toMatch(/fear The Ogre/);
    expect(lines.map((l) => l.text).join(" ")).not.toMatch(/Fire/);
  });
  it("seats people on open, reachable cells, apart from each other", () => {
    let n = 0;
    const seats = townSeats(town, (id) => id !== "town_market_stall", () => ((n = (n * 9301 + 49297) % 233280) / 233280), 5);
    expect(seats).toHaveLength(5);
    const g = town.grid as Rec[][];
    for (const s of seats) {
      const cell = g[s.row][s.col];
      expect(cell.npc ?? cell.board ?? cell.link).toBeUndefined();
      expect(String(cell.id)).toBe("grass");
    }
  });
  it("finds townsfolk who are only records, not shopkeepers", () => {
    const m = stageInput(false);
    expect(unplacedTownsfolk(m.maps, m.npcs).map((n) => n.id)).toEqual(["a", "b", "c", "d"]);
  });
  it("speaks in the person's own voice", () => {
    const story = { cards: [{ id: "card:x", kind: "power" as const, label: "the Tide" }], strings: [
      { id: "1", from: "npc:a", to: "card:x", rel: "fears" },
      { id: "2", from: "npc:b", to: "npc:a", rel: "accuses" },
      { id: "3", from: "npc:a", to: "card:x", rel: "wants destroyed" },
    ] };
    const label = (id: string) => ({ "card:x": "the Tide", "npc:b": "Brokk" })[id];
    expect(dialogFor("npc:a", "Ash", story, label).map((l) => l.text)).toEqual(["I am Ash. I fear the Tide.", "I want the Tide destroyed.", "Brokk accuses me."]);
  });
});

describe("checkPlayable", () => {
  const base = {
    start: { map_id: "town" },
    maps: [
      { id: "town", grid: [[{ id: "g", npc: "a", link: { map_id: "ov" } }, { id: "g", board: "nb" }]] },
      { id: "ov", grid: [[{ id: "g", dungeon: "d" }, { id: "g" }]] },
      { id: "far", grid: [[{ id: "g", npc: "lost" }]] },
    ],
    npcs: [{ id: "a" }, { id: "lost" }],
    dungeons: [{ id: "d", levels: [{}, {}] }],
    encounters: [{ id: "boss", monsters: ["ogre"] }],
    monsters: new Set(["ogre"]),
  };
  const q = (id: string, step: Rec, extra: Rec = {}) => ({ id, name: id, start_triggers: [{ kind: "game_start" }], steps: [step], ...extra });

  it("walks a chain to the main quest", () => {
    const r = checkPlayable({ ...base, quests: [
      q("kill", { kind: "kill", encounter_id: "boss", dungeon_id: "d", dungeon_level: 2 }, { main_quest: true, start_triggers: [{ kind: "quest_done", quest_id: "meet" }] }),
      q("meet", { kind: "meet", npc_id: "a" }),
      q("side", { kind: "reach", dungeon_id: "d", dungeon_level: 1 }, { start_triggers: [], boards: ["nb"] }),
    ] });
    expect(r).toEqual({ ok: true, order: ["meet", "side", "kill"], problems: [] });
  });

  it("starts a quest when its lore can be read", () => {
    const maps = [{ ...base.maps[0], grid: [[...base.maps[0].grid[0], { id: "g", lore: "account" }]] }, ...base.maps.slice(1)];
    const reads = q("read", { kind: "reach", dungeon_id: "d", dungeon_level: 1 }, { main_quest: true, start_triggers: [{ kind: "read_lore", lore_id: "account" }] });
    expect(checkPlayable({ ...base, maps, quests: [reads] }).problems).toEqual([]);
    expect(checkPlayable({ ...base, quests: [reads] }).problems).toEqual([`"read" can never start.`]);
  });

  it("says what's unreachable or missing", () => {
    const r = checkPlayable({ ...base, quests: [
      q("meet", { kind: "meet", npc_id: "lost" }),
      q("kill", { kind: "kill", encounter_id: "boss", dungeon_id: "d", dungeon_level: 3 }, { main_quest: true, start_triggers: [{ kind: "quest_done", quest_id: "meet" }] }),
      q("odd", { kind: "kill", encounter_id: "nobody", dungeon_id: "d" }),
    ] });
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([
      `"meet" meets "lost", who stands nowhere the party can reach.`,
      `"kill" can never start.`,
      `"odd" fights a missing encounter "nobody".`,
    ]);
  });
});

// The real stage (Adventure Stage, rolled into A New Adventure): the
// Phase 2 "done when" — every roll plays through.
describe("rolling the real stage", () => {
  const PUB = path.resolve(__dirname, "../../public");
  const fetchStub = (async (url: string) => {
    const p = path.join(PUB, String(url).replace(/^.*?\/modules\//, "modules/"));
    if (!existsSync(p)) return { ok: false, status: 404, json: async () => null };
    return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(p, "utf8")) };
  }) as unknown as typeof fetch;

  const sideKind = (q: Rec) => {
    const st = (q.steps as Rec[])[0];
    return st.kind === "meet" && String(q.name).startsWith("Rescue") ? "rescue" : String(st.kind);
  };
  const sideKinds = new Set<string>();

  it("gives a playable module for 30 seeds in a row", async () => {
    let choices = 0;
    const openings = new Set<string>();
    const real = globalThis.fetch;
    globalThis.fetch = fetchStub;
    try {
      const m = await new StaticModuleSource(undefined, { preferDrafts: false }).load("new-adventure");
      const d = m.data as unknown as Record<string, Record<string, Rec[]>>;
      const data = unrollStage(storyInputFromModule(m.data as never));
      const pats = normalizePatterns((m.data as unknown as Rec).patterns);
      const fr = normalizeFragments(d.fragments?.fragments ?? []);
      const ids = new Set((d.monsters?.monsters ?? []).map((x) => String(x.id)));
      for (let i = 0; i < 30; i++) {
        const r = rollModule(data, pats, fr as never, { seed: `real${i}`, tiles: d.map_tiles?.map_tiles, monsters: ids });
        expect(r.playable.problems, `real${i}`).toEqual([]);
        expect(r.roll.ok, `real${i}`).toBe(true);
        for (const q of r.cast.quests) expect(q.tags).toEqual([ROLLED_TAG]);
        for (const q of r.cast.quests) if (!q.main_quest) sideKinds.add(sideKind(q));
        // Every quest a townsperson offers comes with their own words,
        // and a rescue is always of a person.
        const names = new Set([...r.cast.npcs, ...data.npcs].map((n) => String(n.name)).concat(Object.values(r.roll.npcNames)));
        for (const e of r.mapEdits.filter((x) => x.patch.quest)) {
          const q = r.cast.quests.find((x) => x.id === e.patch.quest)!;
          expect(String(q.start_dialog), `real${i} ${String(q.id)}`).toMatch(/^.*I'm \S/);
          expect(String(q.start_dialog)).not.toMatch(/[{}]/);
        }
        // Rolled quests that pay gold also hand over one modest item.
        const catalog = new Map((d.items?.items ?? []).map((x) => [String(x.id), x]));
        for (const q of r.cast.quests) {
          const rw = q.rewards as Rec;
          if (!(Number(rw?.gold) > 0)) continue;
          const items = rw.items as string[];
          expect(items, `real${i} ${String(q.id)}`).toHaveLength(1);
          const it = catalog.get(items[0])!;
          expect(Number(it.buy)).toBeGreaterThan(0);
          expect(Number(it.buy)).toBeLessThanOrEqual(REWARD_ITEM_CAP[2]);
          expect(["potion", "ammo", "general", "reagent"]).toContain(it.category);
        }
        for (const q of r.cast.quests) if (String(q.name).startsWith("Rescue ")) expect(names, `real${i} ${String(q.name)}`).toContain(String(q.name).slice(7));
        // The quest log has something to say about every quest, and a
        // quest that reveals a truth keeps it for the log.
        for (const q of r.cast.quests) expect(String(q.description ?? ""), `real${i} ${String(q.name)}`).not.toBe("");
        for (const q of r.cast.quests) if (/The truth:/.test(JSON.stringify(q))) expect(String(q.learned ?? ""), `real${i} ${String(q.name)}`).not.toBe("");
        openings.add(r.cast.log.find((l) => l.startsWith("Opening:")) ?? "");
        // A choice (Impossible choice) goes to two people, and finding
        // either one finishes it.
        for (const q of r.cast.quests.filter((x) => x.complete_on === "any")) {
          choices++;
          const steps = q.steps as Rec[];
          expect(steps.length, `real${i} ${String(q.name)}`).toBeGreaterThanOrEqual(2);
          for (const st of steps) expect(st.kind).toBe("meet");
          expect(String(q.start_dialog)).toMatch(/I'm \S/);
        }
      }
      expect(choices).toBeGreaterThan(0);
      // Adventures don't all open with a plea: the premises' Openings vary it.
      expect(openings.size).toBeGreaterThanOrEqual(3);
      // Side quests vary: fights, rescues and meetings, not one shape.
      expect([...sideKinds].sort()).toEqual(expect.arrayContaining(["kill", "rescue", "meet"]));
    } finally {
      globalThis.fetch = real;
    }
  });

  it("rolls a playable module onto a generated overview, and clears back to the drawn one", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = fetchStub;
    try {
      const m = await new StaticModuleSource(undefined, { preferDrafts: false }).load("new-adventure");
      const d = m.data as unknown as Record<string, Record<string, Rec[]>>;
      const data = unrollStage(storyInputFromModule(m.data as never));
      const pats = normalizePatterns((m.data as unknown as Rec).patterns);
      const fr = normalizeFragments(d.fragments?.fragments ?? []);
      const ids = new Set((d.monsters?.monsters ?? []).map((x) => String(x.id)));
      const drawn = data.maps.find((x) => x.id === "overview") as Rec;
      for (let i = 0; i < 20; i++) {
        const seed = `gen${i}`;
        const r = rollModule(data, pats, fr as never, { seed, tiles: d.map_tiles?.map_tiles, monsters: ids, overview: true });
        expect(r.playable.problems, seed).toEqual([]);
        expect(r.roll.ok, seed).toBe(true);
        const ov = r.overview!.map;
        expect(ov.grid, seed).not.toEqual(drawn.grid);
        expect([ov.width, ov.height]).toEqual([drawn.width, drawn.height]);
        // Every dungeon the cast made sits on the generated map.
        expect(r.stage.dungeonSites.length, seed).toBeGreaterThanOrEqual(2);
        expect(r.stage.dungeonSites.every((s) => s.map === "overview")).toBe(true);
        // The start is beside the town, which the town gate lands on.
        const start = r.overview!.start as { map_id: string; col: number; row: number };
        expect(start.map_id).toBe("overview");
        const gate = r.mapEdits.find((e) => e.map === "stonekeep" && e.patch.link)!;
        const at = gate.patch.link as { x: number; y: number };
        expect(Math.abs(at.x - start.col) + Math.abs(at.y - start.row)).toBe(1);
        expect(((ov.grid as Rec[][])[at.y][at.x].link as Rec).map_id).toBe("stonekeep");
        // Applied the way the Story Board does, then cleared.
        const maps = data.maps.map((x) => rollMap(x.id === "overview" ? ov : x, r.mapEdits.filter((e) => e.map === x.id)));
        const cleared = maps.map((x) => unrollMap(x));
        expect(cleared).toEqual(data.maps);
        expect((ov.rolled_overview as Rec).start).toEqual(data.start);
      }
      // Same seed, same map.
      const a = rollModule(data, pats, fr as never, { seed: "same", tiles: d.map_tiles?.map_tiles, monsters: ids, overview: true });
      const b = rollModule(data, pats, fr as never, { seed: "same", tiles: d.map_tiles?.map_tiles, monsters: ids, overview: true });
      expect(a.overview!.map).toEqual(b.overview!.map);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("keeps the drawn overview, and says why, when the stage has no town", () => {
    const input = stageInput(true);
    const noTown = { ...input, maps: input.maps.map((x) => (x.id === "town" ? { ...x, tags: [] } : x)) };
    const r = rollModule(noTown, patterns, frags, { seed: "x", tiles, monsters, overview: true });
    expect(r.overview).toBeUndefined();
    expect(r.log[0]).toMatch(/Kept the drawn overview/);
  });

  it("leaves a start in town where it is", () => {
    const input = stageInput(true);
    const r = rollModule(input, patterns, frags, { seed: "x", tiles, monsters, overview: true });
    expect(r.overview!.start).toEqual(input.start);
    expect(r.playable.problems).toEqual([]);
  });
});
