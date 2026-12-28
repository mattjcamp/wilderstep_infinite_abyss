import { describe, expect, it } from "vitest";
import { questsFile, questsFromAdventures, withQuests } from "./beats";

type Rec = Record<string, unknown>;
const rolled = (q: Rec) => q.rolled === true;
const main = { id: "war", name: "The War", kind: "main", premise: "War.", beats: [{ id: "a", name: "A" }, { id: "b", name: "B" }], cast: [] };
const side = { id: "bats", name: "Bats", kind: "side", beats: [{ id: "c", name: "C" }], cast: [] };

describe("beats", () => {
  it("reads as one list of quests that know their adventure", () => {
    expect(questsFromAdventures([main, side])).toEqual([
      { id: "a", name: "A", adventure_id: "war", adventure: "The War" },
      { id: "b", name: "B", adventure_id: "war", adventure: "The War" },
      { id: "c", name: "C", adventure_id: "bats", adventure: "Bats", side_quest: true },
    ]);
    expect(questsFile(null)).toBeNull();
  });

  it("round-trips without a change", () => {
    expect(withQuests([main, side], questsFromAdventures([main, side]))).toEqual([main, side]);
  });

  it("puts edits, removals and new quests back in the right adventure", () => {
    const qs = questsFromAdventures([main, side]).filter((q) => q.id !== "a").map((q) => (q.id === "b" ? { ...q, name: "B2" } : q));
    const next = withQuests([main, side], [...qs, { id: "d", name: "D", adventure_id: "war" }, { id: "e", name: "Bats", description: "More bats." }]);
    expect(next).toEqual([
      { ...main, beats: [{ id: "b", name: "B2" }, { id: "d", name: "D" }] },
      side,
      { id: "bats_2", name: "Bats", kind: "side", premise: "More bats.", beats: [{ id: "e", name: "Bats", description: "More bats." }], cast: [] },
    ]);
  });

  it("makes a roll's main quest one adventure in story order, and takes the last roll's off", () => {
    const after = (id: string) => ({ start_triggers: [{ kind: "quest_done", quest_id: id }] });
    const roll = [
      { id: "kill", name: "Kill", rolled: true, main_quest: true, description: "Evil.", storyline: "Defeat Evil", ...after("find") },
      { id: "extra", name: "Extra", rolled: true },
      { id: "plea", name: "Plea", rolled: true, storyline: "Defeat Evil" },
      { id: "find", name: "Find", rolled: true, storyline: "Defeat Evil", ...after("plea") },
    ];
    const once = withQuests([side], [...questsFromAdventures([side]), ...roll], rolled);
    expect(once.map((a) => [a.id, a.kind, (a.beats as Rec[]).map((b) => b.id)])).toEqual([
      ["defeat_evil", "main", ["plea", "find", "kill"]], ["bats", "side", ["c"]], ["extra", "side", ["extra"]],
    ]);
    expect(withQuests(once, questsFromAdventures(once).filter((q) => !rolled(q)), rolled)).toEqual([side]);
  });

  it("keeps an adventure its writer emptied", () => {
    expect(withQuests([side], [], rolled)).toEqual([{ ...side, beats: [] }]);
  });
});
