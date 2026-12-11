import { describe, expect, it } from "vitest";
import { readStage, roleFromSprite } from "./stage";

const grid = (w: number, h: number, put: Record<string, Record<string, unknown>>) =>
  Array.from({ length: h }, (_, r) =>
    Array.from({ length: w }, (_, c) => ({ id: "grass", sprite: "map/grass.png", ...(put[`${c},${r}`] ?? {}) })),
  );

const maps = [
  {
    id: "overview", tags: ["Overview"], width: 6, height: 6,
    grid: grid(6, 6, {
      "1,1": { dungeon: "crypt" },
      "4,4": { dungeon: "cave" },
      "2,2": { link: { map_id: "town", x: 1, y: 1 } },
      "5,0": { link: { map_id: "arena", x: 0, y: 0 } },
    }),
  },
  {
    id: "town", tags: ["Town"], width: 4, height: 4,
    grid: grid(4, 4, {
      "0,0": { npc: "priest" },
      "1,0": { npc: "smith" },
      "2,0": { npc: "shopkeep" },
      "3,0": { npc: "sheep" },
      "3,1": { npc: "bard" },
      "3,2": { npc: "voice" },
      "0,1": { board: "town_board" },
      "1,1": { lore: "old_plaque" },
      "2,1": { quest: "gone_quest" },
      "3,3": { link: { map_id: "overview", x: 9, y: 9 } },
    }),
  },
  { id: "arena", tags: ["battle_screen_arena"], width: 2, height: 2, grid: grid(2, 2, { "0,0": { npc: "priest" } }) },
  { id: "unreached", tags: ["Town"], width: 2, height: 2, grid: grid(2, 2, { "0,0": { dungeon: "far" } }) },
];
const npcs = [
  { id: "priest", name: "Brother Tam", sprite: "person/person_male_cleric.png" },
  { id: "smith", name: "Hild", sprite: "person/person_female_villager_normal.png" },
  { id: "shopkeep", name: "Olga", sprite: "person/person_female_villager_poor.png", counter: "general" },
  { id: "sheep", name: "Sheep", sprite: "person/animal_sheep.png" },
  { id: "bard", name: "Bjorn", sprite: "person/person_male_musician_lute.png" },
  { id: "voice", name: "The Voice", sprite: "monster/orc.png" },
];

describe("readStage", () => {
  const s = readStage({ maps, npcs, questIds: [], start: { map_id: "overview", col: 0, row: 0 } });

  it("follows links from the start, skipping arenas and unreached maps", () => {
    expect(s.maps.map((m) => m.id)).toEqual(["overview", "town"]);
    expect(s.dungeonSites.map((d) => d.dungeonId)).toEqual(["crypt", "cave"]);
  });

  it("casts people, keeps shopkeepers and animals", () => {
    expect(s.npcSpots.map((n) => [n.npcId, n.role, n.gender])).toEqual([
      ["priest", "Priest", "male"],
      ["smith", "Villager", "female"],
    ]);
    expect(s.fixedNpcs.map((n) => n.why)).toEqual(["shop", "animal", "performer", "not a person"]);
  });

  it("finds boards and lore, and reports problems", () => {
    expect(s.boards[0].boardId).toBe("town_board");
    expect(s.loreSpots[0].loreId).toBe("old_plaque");
    const msgs = s.problems.map((p) => p.message).join("\n");
    expect(msgs).toMatch(/missing quest "gone_quest"/);
    expect(msgs).toMatch(/outside "overview"/);
    expect(msgs).toMatch(/2 castable NPC/);
  });

  it("reads roles from sprite names", () => {
    expect(roleFromSprite("person/dwarf_female_paladin.png")).toBe("Guard captain");
    expect(roleFromSprite("person/person_male_villager_noble.png")).toBe("Elder");
    expect(roleFromSprite("person/odd.png")).toBe("Any");
  });
});

describe("drawn sites and readables (no ids)", () => {
  const m = [
    {
      id: "ov", tags: ["Overview"], width: 4, height: 2,
      grid: grid(4, 2, {
        "0,0": { id: "cave_entrance" },
        "1,0": { id: "overworld_ruins" },
        "2,0": { id: "cave_entrance", link: { map_id: "t", x: 0, y: 0 } },
        "3,0": { id: "object_signpost" },
        "0,1": { link: { map_id: "t", x: 0, y: 0 } },
      }),
    },
    {
      id: "t", tags: ["Town"], width: 3, height: 1,
      grid: grid(3, 1, { "0,0": { id: "object_book" }, "1,0": { id: "object_notice_board", board: "b" }, "2,0": { id: "cave_entrance", link: { map_id: "ov", x: 0, y: 1 } } }),
    },
  ];
  const st = readStage({ maps: m, npcs: [], questIds: [], start: { map_id: "ov", col: 0, row: 1 } });
  it("counts entrance tiles on the overview as dungeon sites, not linked ones or ones in town", () => {
    expect(st.dungeonSites).toEqual([
      { map: "ov", col: 0, row: 0, dungeonId: "", tile: "cave_entrance" },
      { map: "ov", col: 1, row: 0, dungeonId: "", tile: "overworld_ruins" },
    ]);
  });
  it("counts readable objects as lore spots, not notice boards", () => {
    expect(st.loreSpots.map((l) => `${l.map}:${l.tile}`)).toEqual(["ov:object_signpost", "t:object_book"]);
  });
});
