import { describe, expect, it } from "vitest";
import type { SimGrid } from "../sim/types";
import { adventureOver, adventurePlaces, freeCellNear, homesOf, questsGiven, standInPlaces } from "./adventurePlaces";

const meet = (npc_id: string, map_id: string, col: number, row = 0) => ({ kind: "meet", npc_id, map_id, col, row });
const quests = [
  { id: "a1", adventure_id: "a", steps: [meet("knut", "town", 1)] },
  { id: "a2", adventure_id: "a", steps: [meet("knut", "tower", 2), meet("olga", "town", 3)] },
  { id: "a3", adventure_id: "a", main_quest: true, steps: [{ kind: "kill" }] },
  { id: "b1", adventure_id: "b", steps: [meet("knut", "inn", 0), { kind: "meet", npc_id: "liv", map_id: "inn" }] },
];
const spots = (acceptedQuests: string[], turnedInQuests: string[] = []) =>
  Object.fromEntries([...adventurePlaces(quests, { acceptedQuests, turnedInQuests })].map(([k, s]) => [k, `${s.map}:${s.col}`]));

describe("an adventure's people", () => {
  it("stand in place while it runs, following the goal under way, and go home at its end", () => {
    expect(spots([])).toEqual({});
    expect(spots(["a1"])).toEqual({ knut: "town:1", olga: "town:3" });
    expect(spots(["a1"], ["a1"])).toEqual({ knut: "town:1", olga: "town:3" });
    expect(spots(["a1", "a2"], ["a1"])).toEqual({ knut: "tower:2", olga: "town:3" });
    expect(spots(["a1", "a2", "a3"], ["a1", "a2", "a3"])).toEqual({});
    // The finale is done but a beat is still open.
    expect(spots(["a1", "a3"], ["a3"])).toEqual({ knut: "town:1", olga: "town:3" });
  });

  it("are themselves again once it is over", () => {
    const over = (id: string, acceptedQuests: string[], turnedInQuests: string[]) => adventureOver(quests, id, { acceptedQuests, turnedInQuests });
    expect(over("a1", ["a1"], ["a1"])).toBe(false);
    expect(over("a1", ["a1", "a3"], ["a1", "a3"])).toBe(true);
    expect(over("b1", ["b1"], ["b1"])).toBe(true);
  });

  it("belong to the adventure that started first", () => {
    expect(spots(["b1", "a1"])).toEqual({ knut: "inn:0", olga: "town:3" });
    expect(spots(["b1", "a1"], ["b1"])).toEqual({ knut: "town:1", olga: "town:3" });
  });

  it("leave their home cell with the quest they give, and take the nearest free cell", () => {
    const cell = (over: object = {}) => ({ id: "grass", sprite: "", walkable: true, ...over });
    const dale = { grid: [[cell({ npc: "knut", quest: "job" }), cell({ npc: "villager" })]] };
    const town = { grid: [[cell({ npc: "villager" }), cell({ item: "sword" }), cell()]] };
    const maps = [dale, town];
    const open = (m: typeof dale, id: string) => {
      const grid = structuredClone(m.grid) as unknown as SimGrid;
      standInPlaces(grid, id, new Map([["knut", { map: "town", col: 1, row: 0 }], ["villager", { map: "inn", col: 0, row: 0 }]]), homesOf(maps), questsGiven(maps));
      return grid[0].map((c) => [c.npc ?? "", (c as { quest?: string }).quest ?? ""].join("/"));
    };
    expect(open(dale, "dale")).toEqual(["/", "villager/"]);
    expect(open(town, "town")).toEqual(["villager/", "/", "knut/job"]);
    expect(freeCellNear([[]] as unknown as SimGrid, { col: 0, row: 0 })).toBeNull();
  });
});
