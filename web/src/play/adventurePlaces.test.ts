import { describe, expect, it } from "vitest";
import type { SimGrid } from "../sim/types";
import { adventureOver, adventurePlaces, freeCellNear, homesOf, isFreed, questsGiven, spotOf, standInPlaces } from "./adventurePlaces";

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

  it("wait on a dungeon floor, and a prisoner goes home once freed", () => {
    const free = { kind: "free", npc_id: "knut", dungeon_id: "lair", dungeon_level: 2 };
    expect(spotOf(free)).toEqual({ map: "__dungeon_lair_f1__", col: -1, row: -1, floor: { dungeon: "lair", level: 2 }, captive: true });
    expect(spotOf({ ...free, dungeon_level: undefined })).toBeNull();
    const held = [{ id: "q1", adventure_id: "q", steps: [meet("liv", "town", 1)] }, { id: "q2", adventure_id: "q", steps: [free] }];
    const who = (rescuedPrisoners: string[]) => [...adventurePlaces(held, { acceptedQuests: ["q1"], rescuedPrisoners }).keys()];
    expect(who([])).toEqual(["liv", "knut"]);
    expect(who(["elsewhere:knut"])).toEqual(["liv", "knut"]);
    expect(who(["lair:knut"])).toEqual(["liv"]);
    expect([isFreed(["elsewhere:knut"], "knut"), isFreed(undefined, "knut")]).toEqual([true, false]);
  });

  it("stand far from a floor's stairs, shutting the party out of nothing", () => {
    const cell = (over: object = {}) => ({ id: "f", sprite: "", walkable: true, ...over });
    const wall = cell({ walkable: false });
    const floor = () => [
      [cell({ stairs: "up" }), cell(), cell(), cell(), cell({ item: "gem" })],
      [wall, cell(), cell(), wall, cell({ locked: true })],
      [wall, wall, wall, wall, cell()],
    ] as unknown as SimGrid;
    const spot = { map: "m", col: -1, row: -1, floor: { dungeon: "d", level: 1 }, captive: true };
    const grid = floor();
    standInPlaces(grid, "m", new Map([["knut", spot]]), new Map(), new Map([["knut", "job"]]));
    // Not in the way of the gem, nor behind the lock; a prisoner offers no beat.
    expect([grid[1][2]?.npc, (grid[1][2] as { quest?: string }).quest]).toEqual(["knut", undefined]);
    standInPlaces(grid, "m", new Map([["knut", spot]]), new Map(), new Map());
    expect(grid.flat().filter((c) => c?.npc)).toHaveLength(1);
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
