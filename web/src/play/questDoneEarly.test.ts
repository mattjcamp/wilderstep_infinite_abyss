import { describe, expect, it } from "vitest";
import {
  doneBeforeTaken,
  meetCountsEarly,
  notYetTaken,
  settleEarlySteps,
  stepsDoneSoFar,
} from "./questDoneEarly";
import { creditKillSteps } from "./creditKillStep";

const rescue = {
  id: "free_mara",
  giverNpcId: "old_tom",
  steps: [{ id: "free_mara_step_1", kind: "meet", npcId: "mara" }],
};

describe("quests done before they're taken", () => {
  it("counts a freed prisoner (a meeting) for a rescue quest never taken", () => {
    const fields = { metNpcs: ["npc:mara"] };
    expect(notYetTaken(fields, rescue.id)).toBe(true);
    expect(doneBeforeTaken(fields, rescue)).toBe(true);
  });

  it("counts lore already read", () => {
    const q = { id: "study", steps: [{ id: "s", kind: "read_lore", loreId: "tale" }] };
    expect(doneBeforeTaken({ readLore: ["tale"] }, q)).toBe(true);
    expect(doneBeforeTaken({ readLore: ["other"] }, q)).toBe(false);
  });

  it("counts a prisoner set free where the step holds them, not one only met", () => {
    const q = { id: "free", steps: [{ id: "s", kind: "free", npcId: "mara", dungeonId: "lair" }] };
    expect(doneBeforeTaken({ rescuedPrisoners: ["lair:mara"] }, q)).toBe(true);
    expect(doneBeforeTaken({ rescuedPrisoners: ["cave:mara"], metNpcs: ["npc:mara"] }, q)).toBe(false);
  });

  it("asks for a new talk in a beat that follows another one", () => {
    const talk = { id: "t", steps: [{ id: "s", kind: "meet", npcId: "mara" }] };
    const met = { metNpcs: ["npc:mara"], rescuedPrisoners: ["lair:mara"] };
    expect(doneBeforeTaken(met, { ...talk, startTriggers: [{ kind: "enter_map" }] })).toBe(true);
    expect(doneBeforeTaken(met, { ...talk, startTriggers: [{ kind: "quest_done" }] })).toBe(false);
    expect(doneBeforeTaken(met, { ...talk, requires: ["before"] })).toBe(false);
  });

  it("doesn't count an earlier talk when the person now waits in a dungeon", () => {
    const step = { id: "s", kind: "meet", npcId: "mara" };
    expect(doneBeforeTaken({ metNpcs: ["npc:mara"] }, { id: "m", steps: [step] })).toBe(true);
    expect(doneBeforeTaken({ metNpcs: ["npc:mara"] }, { id: "m", steps: [{ ...step, dungeonId: "lair" }] })).toBe(false);
  });

  it("isn't done while the person hasn't been met", () => {
    expect(doneBeforeTaken({ metNpcs: ["npc:someone_else"] }, rescue)).toBe(false);
  });

  it("never counts a quest already taken or turned in", () => {
    expect(doneBeforeTaken({ metNpcs: ["npc:mara"], acceptedQuests: [rescue.id] }, rescue)).toBe(false);
    expect(doneBeforeTaken({ metNpcs: ["npc:mara"], turnedInQuests: [rescue.id] }, rescue)).toBe(false);
  });

  it("doesn't count a meet step on the quest's own giver (a report back)", () => {
    const q = {
      id: "report",
      giverNpcId: "old_tom",
      steps: [
        { id: "kill", kind: "kill" },
        { id: "back", kind: "meet", npcId: "old_tom" },
      ],
    };
    expect(meetCountsEarly(q, q.steps[1])).toBe(false);
    expect(stepsDoneSoFar({ metNpcs: ["npc:old_tom"], questStepsDone: { report: ["kill"] } }, q).has("back")).toBe(false);
    expect(doneBeforeTaken({ metNpcs: ["npc:old_tom"], questStepsDone: { report: ["kill"] } }, q)).toBe(false);
  });

  it("is done when steps recorded early cover every step", () => {
    const q = { id: "hunt", steps: [{ id: "a", kind: "kill" }, { id: "b", kind: "reach" }] };
    expect(doneBeforeTaken({ questStepsDone: { hunt: ["a"] } }, q)).toBe(false);
    expect(doneBeforeTaken({ questStepsDone: { hunt: ["b", "a"] } }, q)).toBe(true);
  });

  it("settles meetings into the save's step record", () => {
    const r = settleEarlySteps({ metNpcs: ["npc:mara"] }, rescue);
    expect(r.complete).toBe(true);
    expect(r.doneStepIds).toEqual(["free_mara_step_1"]);
    expect(r.questStepsDone.free_mara).toEqual(["free_mara_step_1"]);
    expect(r.questStepProgress.free_mara).toBe(1);
  });

  it("keeps steps an old save only held as a count", () => {
    const q = { id: "q", steps: [{ id: "s1", kind: "kill" }, { id: "s2", kind: "meet", npcId: "x" }] };
    const r = settleEarlySteps({ questStepProgress: { q: 1 }, metNpcs: ["npc:x"] }, q);
    expect(r.complete).toBe(true);
    expect([...r.questStepsDone.q].sort()).toEqual(["s1", "s2"]);
  });
});

describe("creditKillSteps for quests not taken yet", () => {
  const hunt = {
    id: "hunt_wolf",
    name: "The Grey Wolf",
    steps: [{ id: "hunt_wolf_step_1", name: "Defeat the Grey Wolf", kind: "kill", encounter_id: "grey_wolf", count: 1, dungeon_id: "den", dungeon_level: 2 }],
  };
  const anyWolves = {
    id: "wolves",
    name: "Wolves",
    steps: [{ id: "w1", name: "Kill wolves", kind: "kill", encounter_id: "grey_wolf", count: 1 }],
  };

  it("records a placed fight's kill, marked beforeTaken", () => {
    const res = creditKillSteps(
      { acceptedQuests: [], turnedInQuests: [] },
      { encounterId: "grey_wolf", monsters: [] },
      { dungeonId: "den", floorIdx: 1 },
      [hunt],
      null,
    );
    expect(res.credited).toHaveLength(1);
    expect(res.credited[0].beforeTaken).toBe(true);
    expect(res.credited[0].questCompleted).toBe(true);
    expect(res.questStepsDone.hunt_wolf).toEqual(["hunt_wolf_step_1"]);
  });

  it("doesn't count a kill for an unpinned step before the quest is taken", () => {
    const res = creditKillSteps(
      { acceptedQuests: [], turnedInQuests: [] },
      { encounterId: "grey_wolf", monsters: [] },
      { dungeonId: "den", floorIdx: 1 },
      [anyWolves],
      null,
    );
    expect(res.credited).toHaveLength(0);
  });

  it("still credits accepted quests as before, without beforeTaken", () => {
    const res = creditKillSteps(
      { acceptedQuests: ["wolves"], turnedInQuests: [] },
      { encounterId: "grey_wolf", monsters: [] },
      null,
      [anyWolves],
      null,
    );
    expect(res.credited).toHaveLength(1);
    expect(res.credited[0].beforeTaken).toBeUndefined();
  });
});
