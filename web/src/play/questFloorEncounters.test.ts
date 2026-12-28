import { describe, expect, it } from "vitest";
import { questEncountersByFloor } from "./questFloorEncounters";

const encounters = [
  { id: "saltwardens", name: "The Saltwardens", level: 5, monsters: ["werewolf", "wolf", "wolf"], monster_party_tile: "monster/werewolf.png" },
  { id: "rats", name: "Rats", level: 1, monsters: ["giant_rat"] },
];
const villain = {
  id: "defeat_saltwardens",
  steps: [{ id: "defeat_saltwardens_step_1", kind: "kill", encounter_id: "saltwardens", dungeon_id: "lair", dungeon_level: 3 }],
};

describe("questEncountersByFloor", () => {
  it("puts a villain on its floor before their quest has started", () => {
    const m = questEncountersByFloor("lair", [villain], encounters, {});
    expect([...m.keys()]).toEqual([2]);
    expect(m.get(2)![0]).toMatchObject({ id: "saltwardens", monsterPartyTile: "monster/werewolf.png", monsters: ["werewolf", "wolf", "wolf"] });
  });

  it("only for the dungeon the step names", () => {
    expect(questEncountersByFloor("other", [villain], encounters, {}).size).toBe(0);
  });

  it("not once the step is done or the quest turned in", () => {
    expect(questEncountersByFloor("lair", [villain], encounters, { turnedInQuests: ["defeat_saltwardens"] }).size).toBe(0);
    expect(questEncountersByFloor("lair", [villain], encounters, { questStepsDone: { defeat_saltwardens: ["defeat_saltwardens_step_1"] } }).size).toBe(0);
  });

  it("skips steps with no floor, no encounter record, or that aren't kills", () => {
    const quests = [
      { id: "a", steps: [{ kind: "kill", encounter_id: "saltwardens", dungeon_id: "lair" }] },
      { id: "b", steps: [{ kind: "kill", encounter_id: "missing", dungeon_id: "lair", dungeon_level: 1 }] },
      { id: "c", steps: [{ kind: "reach", dungeon_id: "lair", dungeon_level: 1 }] },
    ];
    expect(questEncountersByFloor("lair", quests, encounters, {}).size).toBe(0);
  });

  it("puts a prisoner's keeper on the bottom floor until the prisoner is freed", () => {
    const prison = { prisoner_npc: "maren", prisoner_keeper: "saltwardens", levels: [{}, {}] };
    const m = questEncountersByFloor("den", [], encounters, {}, prison);
    expect([...m.keys()]).toEqual([1]);
    expect(m.get(1)!.map((e) => e.id)).toEqual(["saltwardens"]);
    expect(questEncountersByFloor("den", [], encounters, { rescuedPrisoners: ["den:maren"] }, prison).size).toBe(0);
    expect(questEncountersByFloor("den", [], encounters, {}, { ...prison, prisoner_npc: undefined }).size).toBe(0);
  });

  it("lists a fight as often as its step asks for, however many are already won", () => {
    const three = { ...villain, steps: [{ ...villain.steps[0], count: 3 }] };
    expect(questEncountersByFloor("lair", [three, villain], encounters, {}).get(2)).toHaveLength(3);
  });

  it("lists a shared encounter once per floor", () => {
    const m = questEncountersByFloor("lair", [villain, { ...villain, id: "again" }], encounters, {});
    expect(m.get(2)).toHaveLength(1);
  });
});
