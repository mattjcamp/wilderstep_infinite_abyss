import { describe, expect, it } from "vitest";
import type { StoryInput } from "../story/derive";
import { blockedBecause, cellAt, goalFloor, goalPlaceProblem, goalSpots, lifted, loreReadAt, spotBlocked, withLoreAt, withGoalFloor, withGoalSpots, meetPlaceProblem, placesOf, whereabouts, withSpot } from "./placing";

const maps = [
  { id: "manor", name: "Manor", grid: [[{ id: "floor", npc: "mayor", quest: "job" }, { id: "floor" }]] },
  { id: "town", name: "Town", grid: [[{ id: "grass" }, { id: "door", link: { map_id: "manor" } }], [{ id: "grass", npc: "villager" }, { id: "grass", npc: "villager" }]] },
];
const input = { maps, npcs: [{ id: "mayor", name: "Mayor" }, { id: "new", name: "New" }, { id: "held", name: "Held" }], dungeons: [{ id: "d", prisoner_npc: "held" }] } as unknown as StoryInput;
const at = (map: string, col: number, row: number) => ({ map, col, row });

describe("placing people", () => {
  it("lifts someone off their one place, with the beat they give", () => {
    const { maps: next, quest } = lifted(maps, "mayor");
    expect([placesOf("mayor", next), quest]).toEqual([[], "job"]);
    expect((next[0].grid as object[][])[0][0]).toEqual({ id: "floor" });
    expect(lifted(maps, "villager").maps).toEqual(maps);
  });

  it("gives a step a spot, and takes it away again", () => {
    const step = { kind: "meet", npc_id: "mayor", name: "Meet" };
    const placed = withSpot(step, at("town", 0, 0));
    expect(placed).toEqual({ ...step, location_kind: "map", map_id: "town", col: 0, row: 0 });
    expect(withSpot(placed, null)).toEqual(step);
    const below = withSpot(placed, { dungeon: "d", level: 1 });
    expect(below).toEqual({ ...step, location_kind: "dungeon", dungeon_id: "d", dungeon_level: 1 });
    expect(withSpot(below, null)).toEqual(step);
    expect(blockedBecause({ id: "door", link: { map_id: "manor" } })).toMatch(/leads/);
  });

  it("says where a prisoner to free still has to be held", () => {
    const wrong = (step: object) => meetPlaceProblem({ kind: "free", ...step }, { ...input, dungeons: [{ id: "d", name: "Lair", prisoner_npc: "held", levels: [{}] }] } as unknown as StoryInput);
    expect(wrong({ npc_id: "held" })).toBeNull();
    expect(wrong({ npc_id: "mayor" })).toMatch(/isn't held anywhere/);
    expect(wrong({ npc_id: "mayor", dungeon_id: "d", dungeon_level: 1 })).toBeNull();
    expect(wrong({ npc_id: "mayor", dungeon_id: "d", dungeon_level: 2 })).toBe("Mayor: choose the floor of Lair.");
  });

  it("puts lore on an object the party can get next to", () => {
    const wall = { id: "wall", walkable: false };
    const room = [{ id: "r", grid: [[{ id: "book", walkable: false }, { id: "floor", walkable: true }, wall, wall]] }];
    expect(spotBlocked(room, at("r", 0, 0), "lore")).toBeNull();
    expect(spotBlocked(room, at("r", 3, 0), "lore")).toMatch(/next to it/);
    const placed = withLoreAt(room, at("r", 0, 0), "tale");
    expect(loreReadAt("tale", { maps: placed, dungeons: [{ id: "d", lore: ["tale"] }], items: [] }).cells).toEqual([at("r", 0, 0)]);
    expect(spotBlocked(placed, at("r", 0, 0), "lore")).toMatch(/something else to read/);
  });

  it("puts a goal on exact cells: several for a fight, one for the rest", () => {
    const cells = [{ col: 0, row: 0 }, { col: 1, row: 0 }];
    const fight = withGoalSpots({ kind: "kill", count: 2 }, "town", cells);
    expect(fight).toEqual({ kind: "kill", count: 2, location_kind: "map", map_id: "town", positions: cells });
    expect(goalSpots(fight)).toEqual([at("town", 0, 0), at("town", 1, 0)]);
    expect(withGoalSpots(fight, "manor", [])).toEqual({ kind: "kill", count: 2, location_kind: "map", map_id: "manor" });
    const reach = withGoalSpots({ kind: "discover" }, "town", cells);
    expect(reach).toEqual({ kind: "discover", location_kind: "map", map_id: "town", col: 0, row: 0 });
    expect(withGoalSpots(reach, "", [])).toEqual({ kind: "discover" });
  });

  it("says what is wrong with a goal's place", () => {
    const reach = (map_id: string, col?: number, row?: number) => goalPlaceProblem({ kind: "discover", map_id, col, row }, maps);
    expect(reach("town", 0, 0)).toBeNull();
    expect(reach("town")).toBe("choose the exact spot in Town");
    expect(reach("")).toBe("choose where");
    expect(reach("town", 1, 0)).toMatch(/leads to another map/);
    // A fight needs no exact cell, nor a map.
    expect([goalPlaceProblem({ kind: "kill", map_id: "town" }, maps), goalPlaceProblem({ kind: "kill" }, maps)]).toEqual([null, null]);
    expect(blockedBecause({ walkable: false }, "item")).toMatch(/walk/);
    expect(blockedBecause({ walkable: false }, "tile")).toBeNull();
    const landing = [...maps, { id: "road", grid: [[{ link: { map_id: "town", x: 0, y: 0 } }]] }];
    expect(spotBlocked(landing, at("town", 0, 0), "reach")).toMatch(/arrives/);
    expect(spotBlocked(landing, at("town", 0, 0), "fight")).toBeNull();
  });

  it("puts a fight or an item on a dungeon floor", () => {
    const lair = [{ id: "lair", name: "Lair", levels: [{}, {}] }];
    const fight = withGoalFloor({ kind: "kill", map_id: "town", positions: [{ col: 0, row: 0 }] }, { dungeon: "lair", level: 2 });
    expect(fight).toEqual({ kind: "kill", location_kind: "dungeon", dungeon_id: "lair", dungeon_level: 2 });
    expect(goalFloor(fight)).toEqual({ dungeon: "lair", level: 2 });
    expect(goalPlaceProblem(fight, maps, lair)).toBeNull();
    expect(goalPlaceProblem({ ...fight, dungeon_level: 3 }, maps, lair)).toBe("choose the floor of Lair");
    expect(goalPlaceProblem(fight, maps, [])).toMatch(/doesn't exist/);
    expect(withGoalSpots(fight, "town", [])).toEqual({ kind: "kill", location_kind: "map", map_id: "town" });
    expect(goalFloor({ kind: "reach", dungeon_id: "lair" })).toBeNull();
  });

  it("finds the clicked cell when the picture is stretched and scrolled", () => {
    // A 40 x 60 map drawn at 24 px a cell, shown 1060 px wide and scrolled down.
    const box = { left: 100, top: -800, width: 1060, height: 1590 };
    const click = (col: number, row: number) => cellAt({ x: box.left + (col + 0.5) * 26.5, y: box.top + (row + 0.5) * 26.5 }, box, 40, 60);
    for (const [col, row] of [[0, 0], [23, 30], [23, 57], [39, 59]]) expect(click(col, row)).toEqual({ col, row });
    expect(cellAt({ x: 1160, y: 790 }, box, 40, 60)).toEqual({ col: 39, row: 59 });
  });

  it("says where everyone stands", () => {
    expect([...whereabouts(maps, input.dungeons)]).toEqual([["mayor", "in Manor"], ["villager", "in 2 places"], ["held", "in the dungeon d"]]);
  });

  it("says when a meet goal's person isn't where the beat says", () => {
    const meet = (npc_id: string, map_id?: string) => meetPlaceProblem({ kind: "meet", npc_id, map_id }, input);
    expect(meet("mayor", "town")).toBe("The party should meet Mayor in Town, but they live in Manor: choose where they stand in this adventure.");
    expect([meet("mayor", "manor"), meet("mayor"), meet("held")]).toEqual([null, null, null]);
    expect(meet("new")).toBe("New isn't on any map: choose where they stand in this adventure.");
    const spot = (col: number, row: number) => meetPlaceProblem(withSpot({ kind: "meet", npc_id: "new" }, at("town", col, row)), input);
    expect([spot(0, 0), spot(1, 0)]).toEqual([null, "New can't stand at (1, 0) in Town: it leads to another map."]);
  });
});
