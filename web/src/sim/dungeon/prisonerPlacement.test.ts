import { describe, expect, it } from "vitest";
import { generateDungeonFromRecord } from "./generateFromRecord";
import type { DungeonRecord } from "./types";

// A rolled dungeon like Brinewick in the new-adventure roll: small,
// easy, two floors, a captive to free on the bottom one. Before the
// fallback, about one seed in five carved no cell and found no quiet
// room, and the prisoner was silently left out.
const brinewick = {
  id: "brinewick", name: "Brinewick", style: "deep_ones_hall", difficulty: "easy",
  size: { width: 24, height: 18 }, torch_density: 0.15, locked_doors: 0.1, doors: 0.6, pits: 0.1, pit_falls: true,
  traps: 0.3, objects: 0.25, floor_variety: 0.3, wall_decor: 0.3, room_roles: 0.4,
  loot: { chest_item: "treasure_chest", chest_frequency: 0.25 }, bottom_exit: "opening",
  levels: [{ id: "b_l1", name: "Level 1", depth: 1 }, { id: "b_l2", name: "Level 2", depth: 2 }],
  prisoner_npc: "orvek",
} as unknown as DungeonRecord;

describe("a dungeon's prisoner", () => {
  it("always stands on the bottom floor", () => {
    for (let s = 0; s < 200; s++) {
      const levels = generateDungeonFromRecord(brinewick, { seed: s * 7919 });
      const bottom = levels[levels.length - 1];
      expect(Object.values(bottom.npcs ?? {}), `seed ${s * 7919}`).toContain("orvek");
      expect(bottom.prisoner, `seed ${s * 7919}`).toEqual({ npc: "orvek" });
    }
  });
});
