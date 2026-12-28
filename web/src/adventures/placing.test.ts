import { describe, expect, it } from "vitest";
import type { StoryInput } from "../story/derive";
import { blockedBecause, lifted, meetPlaceProblem, placesOf, whereabouts, withSpot } from "./placing";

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
    expect(blockedBecause({ id: "door", link: { map_id: "manor" } })).toMatch(/leads/);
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
