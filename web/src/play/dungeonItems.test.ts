import { describe, expect, it } from "vitest";
import { parseQuestsFile } from "../battle/world/Quests";
import { floorMapId } from "../sim/dungeon/dungeonLevelToMap";
import { placeDungeonItems } from "./dungeonItems";

/** S = stairs up, . = floor, # = wall, D = locked door, M = a fight. */
const grid = (rows: string[]) => rows.map((r) => [...r].map((ch) => ({
  id: ch, walkable: ch !== "#", locked: ch === "D",
  ...(ch === "S" ? { stairs: "up", link: { map_id: "out", x: 0, y: 0 } } : {}),
  ...(ch === "M" ? { encounter: "bandits" } : {}),
})));
const quests = (n = 1) => parseQuestsFile({ quests: Array.from({ length: n }, (_, i) => ({
  id: `seal${i}`, name: "Seal", steps: [{ id: "s", name: "Find it", kind: "retrieve", item_id: "seal", location_kind: "dungeon", dungeon_id: "lair", dungeon_level: 3 }],
})) } as never);
const map = (rows: string[], floor = 2) => ({ id: floorMapId("lair", floor), grid: grid(rows) });
const at = (defs: ReturnType<typeof quests>) => defs.map((d) => [d.steps[0].mapId, d.steps[0].col, d.steps[0].row]);

describe("quest items on a dungeon floor", () => {
  it("lie far from the stairs, not behind a locked door nor under a fight", () => {
    const m = map(["S...MD...", "#########"]);
    expect(at(placeDungeonItems(quests(), m))).toEqual([[m.id, 3, 0]]);
  });

  it("stay put once chosen, one to a cell", () => {
    const m = map(["S...."]);
    const first = at(placeDungeonItems(quests(2), m));
    expect(first).toEqual([[m.id, 4, 0], [m.id, 3, 0]]);
    Object.assign(m.grid[0][4], { item: "seal" });
    expect(at(placeDungeonItems(quests(2), m))).toEqual(first);
  });

  it("are only on their own floor", () => {
    expect(at(placeDungeonItems(quests(), map(["S...."], 1)))).toEqual([["", 0, 0]]);
  });
});
