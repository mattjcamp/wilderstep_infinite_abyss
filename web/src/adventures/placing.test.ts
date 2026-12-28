import { describe, expect, it } from "vitest";
import type { StoryInput } from "../story/derive";
import { blockedBecause, meetPlaceProblem, placesOf, whereabouts, withPersonAt } from "./placing";

const maps = [
  { id: "manor", name: "Manor", grid: [[{ id: "floor", npc: "mayor", quest: "job" }, { id: "floor" }]] },
  { id: "town", name: "Town", grid: [[{ id: "grass" }, { id: "door", link: { map_id: "manor" } }], [{ id: "grass", npc: "villager" }, { id: "grass", npc: "villager" }]] },
];
const input = { maps, npcs: [{ id: "mayor", name: "Mayor" }, { id: "new", name: "New" }, { id: "held", name: "Held" }], dungeons: [{ id: "d", prisoner_npc: "held" }] } as unknown as StoryInput;
const at = (map: string, col: number, row: number) => ({ map, col, row });

describe("placing people", () => {
  it("moves someone with one place, along with the beat they give", () => {
    const next = withPersonAt(maps, "mayor", at("town", 0, 0));
    expect(placesOf("mayor", next)).toEqual([at("town", 0, 0)]);
    expect((next[1].grid as object[][])[0][0]).toEqual({ id: "grass", npc: "mayor", quest: "job" });
    expect((next[0].grid as object[][])[0][0]).toEqual({ id: "floor" });
    expect(placesOf("mayor", withPersonAt(maps, "mayor", at("manor", 1, 0)))).toEqual([at("manor", 1, 0)]);
  });

  it("adds a place for a generic villager, and refuses a used cell", () => {
    expect(placesOf("villager", withPersonAt(maps, "villager", at("town", 0, 0)))).toHaveLength(3);
    expect(withPersonAt(maps, "mayor", at("town", 1, 0))).toEqual(maps);
    expect(withPersonAt(maps, "mayor", at("town", 9, 9))).toEqual(maps);
    expect(blockedBecause({ id: "door", link: { map_id: "manor" } })).toMatch(/leads/);
  });

  it("says where everyone stands", () => {
    expect([...whereabouts(maps, input.dungeons)]).toEqual([["mayor", "in Manor"], ["villager", "in 2 places"], ["held", "in the dungeon d"]]);
  });

  it("says when a meet goal's person isn't where the beat says", () => {
    const meet = (npc_id: string, map_id?: string) => meetPlaceProblem({ kind: "meet", npc_id, map_id }, input);
    expect(meet("mayor", "town")).toBe("The party should meet Mayor in Town, but they stand in Manor.");
    expect([meet("mayor", "manor"), meet("mayor"), meet("held")]).toEqual([null, null, null]);
    expect(meet("new")).toBe("New isn't placed on any map yet.");
  });
});
