import { describe, expect, it } from "vitest";
import { deriveStoryGraph, records, type StoryInput } from "./derive";

const grid = (w: number, h: number, put: Record<string, Record<string, unknown>>) =>
  Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => ({ id: "g", sprite: "x.png", ...(put[`${c},${r}`] ?? {}) })));

const input: StoryInput = {
  start: { map_id: "camp", col: 0, row: 0 },
  maps: [
    { id: "camp", name: "Camp", grid: grid(3, 3, { "2,2": { link: { map_id: "town", x: 0, y: 0 } } }) },
    {
      id: "town", name: "Town", tags: ["Town"],
      grid: grid(4, 4, {
        "0,0": { npc: "gareth", quest: "relic" },
        "1,0": { npc: "dreamer" },
        "2,0": { npc: "sheep" },
        "3,0": { board: "b1" },
        "0,1": { dungeon: "crypt" },
        "1,1": { link: { map_id: "arena", x: 0, y: 0 } },
        "2,1": { link: { map_id: "nowhere", x: 0, y: 0 } },
      }),
    },
    { id: "arena", tags: ["battle_screen_arena"], grid: grid(1, 1, {}) },
    { id: "tower", name: "Tower", grid: grid(1, 1, {}) },
  ],
  npcs: [
    { id: "dreamer", name: "Cercie", sprite: "person/person_female_villager_normal.png" },
    { id: "sheep", name: "Sheep", sprite: "person/animal_sheep.png" },
    { id: "bard", name: "Bjorn", sprite: "person/person_male_musician_lute.png" },
    { id: "gareth", name: "Gareth", sprite: "person/person_male_villager_wealthy.png" },
  ],
  quests: [
    {
      id: "revenge", name: "Revenge", main_quest: true,
      start_triggers: [{ kind: "leave_map", map_id: "camp" }],
      steps: [{ kind: "discover", map_id: "town" }, { kind: "discover", map_id: "tower" }, { kind: "kill", encounter_id: "king" }],
    },
    {
      id: "relic", name: "The Relic",
      steps: [{ kind: "retrieve", item_id: "skull", map_id: "town", col: 1, row: 1 }],
    },
    { id: "bats", name: "Bats", boards: ["b1"], steps: [{ kind: "kill", encounter_id: "bats" }] },
    { id: "lost", name: "Lost", steps: [] },
  ],
  items: [{ id: "skull", name: "Skull", item_type: "quest_item" }],
  encounters: [{ id: "king", name: "The King" }, { id: "bats", name: "Bats" }],
  spawns: [],
  dungeons: [{ id: "crypt", name: "Crypt", style: "dungeon", levels: [{}, {}], prisoner_npc: "bard" }],
  lore: [],
};

describe("deriveStoryGraph", () => {
  const g = deriveStoryGraph(input);
  const node = (id: string) => g.nodes.find((n) => n.id === id);
  const msgs = g.checks.map((c) => c.message).join("\n");

  it("reads places, people, givers and quest targets", () => {
    expect(node("map:camp")?.flags).toContain("start");
    expect(node("map:arena")).toBeUndefined();
    expect(node("npc:gareth")?.label).toBe("Gareth");
    expect(g.edges).toContainEqual({ from: "npc:gareth", to: "quest:relic", rel: "gives", kind: "story" });
    expect(node("item:skull")?.at).toEqual([{ map: "town", col: 1, row: 1 }]);
    expect(node("npc:sheep")?.flags).toContain("animal");
    expect(g.edges).toContainEqual({ from: "npc:bard", to: "dungeon:crypt", rel: "held prisoner in", kind: "story" });
  });

  it("splits quests into threads, main first", () => {
    expect(g.threads[0]).toMatchObject({ main: true, quests: ["Revenge"] });
    expect(node("map:tower")?.thread).toBe(0);
    expect(node("npc:gareth")?.thread).not.toBe(0);
    expect(msgs).toMatch(/main story \(Revenge\) shares nothing with/);
  });

  it("flags holes", () => {
    expect(msgs).toMatch(/Lost has no way to start/);
    expect(msgs).toMatch(/take part in no quest: Cercie\./);
    expect(msgs).toMatch(/Unused hook.*Bjorn held prisoner in Crypt/);
    expect(msgs).not.toMatch(/Sheep/);
    expect(msgs).toMatch(/Tower is used by a quest but can't be reached/);
    expect(msgs).toMatch(/missing map "nowhere"/);
  });

  it("reads merged model blobs", () => {
    expect(records({ maps: { maps: [{ id: "a" }] } }, "maps")).toEqual([{ id: "a" }]);
    expect(records({ maps: [{ id: "b" }] }, "maps")).toEqual([{ id: "b" }]);
  });
});

import { CARD_H, CARD_W, COL_GAP, layoutBoard, stringPath, visibleNodes } from "./layout";

describe("layoutBoard", () => {
  const g = deriveStoryGraph(input);
  const L = layoutBoard(g, visibleNodes(g, { everything: false, background: false }));

  it("puts the main story first and loose cards last", () => {
    expect(L.bands[0].main).toBe(true);
    expect(L.bands[L.bands.length - 1].title).toBe("Not in any story");
    expect(L.cards.has("npc:sheep")).toBe(false);
    expect(L.cards.has("npc:dreamer")).toBe(true);
  });

  it("routes column-skipping strings through a row gap", () => {
    const a = { node: g.nodes[0], x: 0, y: 0 };
    const b = { node: g.nodes[0], x: 2 * (CARD_W + COL_GAP), y: 0 };
    expect(stringPath(a, b)).toContain(`L${b.x - COL_GAP},${CARD_H + 5}`);
  });
});

import { newCardId, normalizeAnnotations } from "./derive";

describe("drawn cards and strings", () => {
  const drawn = normalizeAnnotations({
    cards: [
      { id: "card:guild", kind: "faction", label: "The Guild" },
      { id: "card:bad", kind: "spaceship", label: "Nope" },
    ],
    strings: [
      { id: "s1", from: "enc:king", to: "card:guild", rel: "hired" },
      { id: "s2", from: "card:guild", to: "item:skull", rel: "stole" },
      { id: "s3", from: "npc:dreamer", to: "card:gone", rel: "fears" },
      { id: "s4", from: "x", to: "x", rel: "self" },
    ],
  });
  const g = deriveStoryGraph(input, drawn);
  const msgs = g.checks.map((c) => c.message).join("\n");

  it("reads story.json tolerantly", () => {
    expect(drawn.cards.map((c) => c.id)).toEqual(["card:guild"]);
    expect(drawn.strings.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
  });

  it("joins threads through drawn strings", () => {
    const main = g.threads.find((t) => t.main)!;
    expect(main.quests).toEqual(["Revenge", "The Relic"]);
    expect(g.nodes.find((n) => n.id === "card:guild")?.flags).toContain("drawn");
    expect(msgs).not.toMatch(/shares nothing with .*The Relic/);
  });

  it("flags drawn cards a story depends on, and strings to missing cards", () => {
    expect(msgs).toMatch(/Only on the board, not in the game yet: The Guild/);
    expect(msgs).toMatch(/no longer exists: card:gone/);
  });

  it("counts a drawn card as built once something real and placed tells of it", () => {
    const withLore: StoryInput = {
      ...input,
      maps: input.maps.map((m) =>
        m.id === "town" ? { ...m, grid: grid(4, 4, { ...{ "0,0": { quest: "relic" } }, "3,3": { lore: "tale" } }) } : m,
      ),
      lore: [{ id: "tale", name: "The Tale" }, { id: "shelved", name: "Shelved" }],
    };
    const told = normalizeAnnotations({
      cards: [{ id: "card:guild", kind: "faction", label: "The Guild" }],
      strings: [
        { id: "s1", from: "card:guild", to: "item:skull", rel: "stole" },
        { id: "s2", from: "lore:tale", to: "card:guild", rel: "tells of" },
      ],
    });
    const g2 = deriveStoryGraph(withLore, told);
    expect(g2.nodes.find((n) => n.id === "card:guild")?.flags).toContain("told");
    expect(g2.checks.map((c) => c.message).join("\n")).not.toMatch(/Only on the board/);

    // A drawn teller doesn't count.
    const drawnTeller = normalizeAnnotations({
      cards: [{ id: "card:guild", kind: "faction", label: "The Guild" }, { id: "card:rumor", kind: "lore", label: "A Rumor" }],
      strings: [
        { id: "s1", from: "card:guild", to: "item:skull", rel: "stole" },
        { id: "s2", from: "card:rumor", to: "card:guild", rel: "tells of" },
      ],
    });
    expect(deriveStoryGraph(withLore, drawnTeller).checks.map((c) => c.message).join("\n")).toMatch(/Only on the board, not in the game yet: .*The Guild/);
  });

  it("makes unique card ids", () => {
    expect(newCardId("The Guild!", new Set(["card:the_guild"]))).toBe("card:the_guild_2");
  });
});

import { normalize, suggestStrings } from "./suggest";

describe("suggested strings", () => {
  const story: StoryInput = {
    ...input,
    npcs: [
      ...input.npcs,
    ],
    quests: input.quests.map((q) =>
      q.id === "relic"
        ? { ...q, start_dialog: "The King's men took the Skull! Ask a fellow traveler... or Cercie." }
        : q,
    ),
  };
  const drawn = normalizeAnnotations({ cards: [{ id: "card:guild", kind: "faction", label: "The Guild", note: "Hired by the King to steal the Skull." }], strings: [] });
  const g = deriveStoryGraph(story, drawn);
  const sug = suggestStrings(story, g, drawn);
  const has = (from: string, to: string) => sug.find((s) => s.from === from && s.to === to);

  it("drops possessives when matching", () => {
    expect(normalize("The Orc King's tower, the Deep Ones' shrine").norm).toBe("the orc king tower the deep ones shrine");
  });

  it("suggests mentions no string covers yet", () => {
    expect(has("quest:relic", "enc:king")?.rel).toBe("mentions");
    expect(has("quest:relic", "enc:king")?.quote).toContain("King's men");
    expect(has("quest:relic", "npc:dreamer")).toBeTruthy();
    expect(has("card:guild", "enc:king")).toBeTruthy();
  });

  it("skips cards a string already joins", () => {
    // The quest already retrieves the Skull, so its "Skull" mention adds nothing.
    expect(has("quest:relic", "item:skull")).toBeUndefined();
  });

  it("skips dismissed suggestions", () => {
    const d2 = { ...drawn, dismissed: ["quest:relic>enc:king"] };
    expect(suggestStrings(story, deriveStoryGraph(story, d2), d2).find((s) => s.id === "quest:relic>enc:king")).toBeUndefined();
    expect(normalizeAnnotations({ cards: [], strings: [], dismissed: ["a>b", 3] }).dismissed).toEqual(["a>b"]);
  });

  it("matches one-word names only when capitalized", () => {
    const withTraveler: StoryInput = { ...story, npcs: [...story.npcs, { id: "trav", name: "Traveler" }], maps: story.maps.map((m) => m.id === "town" ? { ...m, grid: grid(4, 4, { "0,0": { quest: "relic" }, "1,0": { npc: "dreamer" }, "3,3": { npc: "trav" } }) } : m) };
    const g3 = deriveStoryGraph(withTraveler, drawn);
    expect(suggestStrings(withTraveler, g3, drawn).find((s) => s.to === "npc:trav")).toBeUndefined();
  });
});

describe("side quests", () => {
  it("doesn't call a thread of side quests a hole", () => {
    const sided: StoryInput = { ...input, quests: input.quests.map((q) => (q.id === "bats" || q.id === "lost" ? { ...q, side_quest: true } : q)) };
    const g = deriveStoryGraph(sided);
    const msgs = g.checks.map((c) => c.message).join("\n");
    expect(g.threads.find((t) => t.quests.includes("Bats"))?.side).toBe(true);
    expect(msgs).not.toMatch(/shares nothing with[^\n]*Bats/);
    expect(msgs).toMatch(/shares nothing with[^\n]*The Relic/);
  });
});

describe("quests that start after another", () => {
  const chained: StoryInput = {
    ...input,
    quests: [
      ...input.quests.filter((q) => q.id !== "lost"),
      { id: "act2", name: "Act Two", start_triggers: [{ kind: "quest_done", quest_id: "relic" }], steps: [] },
      { id: "act3", name: "Act Three", start_triggers: [{ kind: "quest_done", quest_id: "act2" }], steps: [] },
      { id: "loopA", name: "Loop A", start_triggers: [{ kind: "quest_done", quest_id: "loopB" }], steps: [] },
      { id: "loopB", name: "Loop B", start_triggers: [{ kind: "quest_done", quest_id: "loopA" }], steps: [] },
      { id: "orphan", name: "Orphan", start_triggers: [{ kind: "quest_done", quest_id: "nope" }], steps: [] },
    ],
  };
  const g = deriveStoryGraph(chained);
  const node = (id: string) => g.nodes.find((n) => n.id === id);
  const msgs = g.checks.map((c) => c.message).join("\n");

  it("draws unlocks strings and numbers the stages", () => {
    expect(g.edges.some((e) => e.from === "quest:relic" && e.to === "quest:act2" && e.rel === "unlocks")).toBe(true);
    expect(node("quest:relic")?.stage).toBe(0);
    expect(node("quest:act3")?.stage).toBe(2);
    expect(node("quest:act3")?.flags).toContain("stage 3");
    expect(node("quest:bats")?.stage).toBeUndefined();
  });

  it("joins a chain into one thread", () => {
    expect(node("quest:act3")?.thread).toBe(node("quest:relic")?.thread);
  });

  it("flags chains that can never start, and missing quests", () => {
    expect(msgs).toMatch(/Loop A only starts after Loop B, which can never start/);
    expect(msgs).toMatch(/Orphan starts after quest "nope", which doesn't exist/);
    expect(msgs).toMatch(/Orphan has no way to start/);
    expect(msgs).not.toMatch(/Act Two has no way to start/);
  });
});

describe("quests only available after another", () => {
  const gated: StoryInput = {
    ...input,
    quests: input.quests.map((q) =>
      q.id === "relic" ? { ...q, requires: ["bats"] } : q.id === "bats" ? { ...q, requires: ["relic"] } : q,
    ).concat([{ id: "finale", name: "Finale", start_triggers: [{ kind: "game_start" }], requires: ["revenge"], steps: [] }]),
  };
  const g = deriveStoryGraph(gated);
  const node = (id: string) => g.nodes.find((n) => n.id === id);
  const msgs = g.checks.map((c) => c.message).join("\n");

  it("puts a gated quest after what it requires, even if it could start sooner", () => {
    expect(g.edges.some((e) => e.from === "quest:revenge" && e.to === "quest:finale" && e.rel === "unlocks")).toBe(true);
    expect(node("quest:finale")?.stage).toBe(1);
  });

  it("flags quests that require each other", () => {
    expect(msgs).toMatch(/The Relic is only available after Bats, which can never be done/);
  });
});

import { withRequirement } from "./questEdits";

describe("unlocks drawn on the board", () => {
  const qs = [
    { id: "a", name: "A" },
    { id: "b", name: "B", requires: ["x"], start_triggers: [{ kind: "quest_done", quest_id: "a" }, { kind: "game_start" }] },
  ];
  it("adds a requirement once", () => {
    const once = withRequirement(qs, "b", "a", true);
    expect(once[1].requires).toEqual(["x", "a"]);
    expect(withRequirement(once, "b", "a", true)[1].requires).toEqual(["x", "a"]);
    expect(once[0]).toBe(qs[0]);
  });
  it("removes the requirement and the matching trigger, tidily", () => {
    const out = withRequirement(withRequirement(qs, "b", "a", true), "b", "a", false)[1];
    expect(out.requires).toEqual(["x"]);
    expect(out.start_triggers).toEqual([{ kind: "game_start" }]);
    const bare = withRequirement([{ id: "c", requires: ["a"], start_triggers: [{ kind: "quest_done", quest_id: "a" }] }], "c", "a", false)[0];
    expect(bare).toEqual({ id: "c" });
  });
});

describe("bare mentions", () => {
  it("still offers a drawn string that only says 'mentions', and doesn't join threads with it", () => {
    const story: StoryInput = {
      ...input,
      quests: input.quests.map((q) => (q.id === "bats" ? { ...q, description: "Gareth's town has bats; the King laughs." } : q)),
    };
    const drawn = normalizeAnnotations({ cards: [], strings: [{ id: "s1", from: "quest:bats", to: "enc:king", rel: "mentions" }] });
    const g = deriveStoryGraph(story, drawn);
    expect(suggestStrings(story, g, drawn).some((s) => s.from === "quest:bats" && s.to === "enc:king")).toBe(true);
    expect(g.nodes.find((n) => n.id === "quest:bats")?.thread).not.toBe(g.nodes.find((n) => n.id === "enc:king")?.thread);
  });
});

describe("one objective per quest", () => {
  it("warns about a quest with several steps", () => {
    const g = deriveStoryGraph({
      start: { map_id: "town", col: 0, row: 0 },
      maps: [{ id: "town", name: "Town", grid: [[{ id: "g" }]] }],
      npcs: [], items: [], spawns: [], dungeons: [], lore: [],
      encounters: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
      quests: [
        { id: "two", name: "Two Fights", start_triggers: [{ kind: "game_start" }], steps: [{ kind: "kill", encounter_id: "a" }, { kind: "kill", encounter_id: "b" }] },
        { id: "one", name: "One Fight", start_triggers: [{ kind: "game_start" }], steps: [{ kind: "kill", encounter_id: "a" }] },
      ],
    });
    const w = g.checks.filter((c) => c.message.includes("steps —"));
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ level: "warning", nodes: ["quest:two"] });
  });
});
