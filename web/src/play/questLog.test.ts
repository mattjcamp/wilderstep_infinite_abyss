import { describe, expect, it } from "vitest";
import { newestOpenEntryId, questLogEntries, questLogSections, type LogQuest, type QuestLogData } from "./questLog";

const beat = (id: string, over: Partial<LogQuest> = {}): LogQuest => ({
  id, name: id.toUpperCase(), description: `Do ${id}.`, steps: [{ id: `${id}_s`, name: "Step 1", description: `How to ${id}.` }],
  adventure_id: "war", adventure: "The War", ...over,
});
const lone: LogQuest = { id: "bats", name: "Bats", adventure_id: "bats_inn", adventure: "Bats", steps: [{ id: "x", name: "Kill bats" }, { id: "y", name: "Report" }] };
const QUESTS = [beat("a", { learned: "Who did it." }), beat("b"), beat("c", { main_quest: true }), lone];
const data = (over: Partial<QuestLogData>): QuestLogData => ({ quests: QUESTS, acceptedQuests: [], questStepProgress: {}, questStepsDone: {}, turnedInQuests: [], ...over });
const war = (over: Partial<QuestLogData>) => questLogEntries(data(over)).find((e) => e.id === "war")!;

describe("quest log", () => {
  it("shows one entry per adventure, with only the beats taken so far", () => {
    const e = war({ acceptedQuests: ["a", "b"], turnedInQuests: ["a"] });
    expect(e).toMatchObject({ name: "The War", main: true, state: "active", status: "1 goal done" });
    expect(e.goals).toEqual([
      { key: "a", name: "A", status: "done", details: [], learned: "Who did it." },
      { key: "b", name: "B", status: "current", details: ["Do b.", "How to b."] },
    ]);
  });

  it("says so when nothing is open yet, and ends with the finale", () => {
    const between = war({ acceptedQuests: ["a"], turnedInQuests: ["a"] });
    expect(between.state).toBe("active");
    expect(between.goals.at(-1)).toMatchObject({ name: "Nothing to do for now", status: "pending" });
    expect(war({ acceptedQuests: ["a", "c"], turnedInQuests: ["a", "c"] })).toMatchObject({ state: "turned-in", status: "Complete" });
  });

  it("asks the party to go back when a beat is waiting to be handed in", () => {
    const e = war({ acceptedQuests: ["a"], questStepsDone: { a: ["a_s"] } });
    expect(e).toMatchObject({ state: "rewards-pending", status: "Return to the giver" });
    expect(e.goals[0].details).toEqual(["Done. Return to the giver."]);
  });

  it("lists the steps of a beat that has several, under it", () => {
    const quests = [beat("a", { steps: [{ name: "One" }, { name: "Two" }] }), beat("b")];
    const e = war({ quests, acceptedQuests: ["a"], questStepProgress: { a: 1 }, questStepsDone: undefined });
    expect(e.goals.map((g) => [g.name, g.status, g.inner])).toEqual([["A", "current", undefined], ["One", "done", true], ["Two", "current", true]]);
  });

  it("shows an adventure that is one beat of the same name by its steps", () => {
    const [e] = questLogEntries(data({ acceptedQuests: ["bats"], questStepsDone: { bats: ["y"] } }));
    expect(e).toMatchObject({ id: "bats_inn", name: "Bats", status: "1/2 steps" });
    expect(e.goals.map((g) => g.status)).toEqual(["current", "done"]);
  });

  it("calls a step nobody named by its description", () => {
    const quests: LogQuest[] = [{ id: "bats", name: "Bats", steps: [{ name: "Step 1", description: "Clear the inn." }] }];
    expect(questLogEntries(data({ quests, acceptedQuests: ["bats"] }))[0].goals).toMatchObject([{ name: "Clear the inn.", details: [] }]);
  });

  it("shows only the taken step of a finished choice as done", () => {
    const quests: LogQuest[] = [{ ...lone, adventure_id: undefined, adventure: undefined, complete_on: "any" }];
    const open = questLogEntries(data({ quests, acceptedQuests: ["bats"] }))[0];
    expect(open).toMatchObject({ id: "bats", status: "Choose one" });
    const done = questLogEntries(data({ quests, acceptedQuests: ["bats"], questStepsDone: { bats: ["y"] }, turnedInQuests: ["bats"] }))[0];
    expect(done.goals.map((g) => g.status)).toEqual(["pending", "done"]);
  });

  it("pins the main adventure while it runs, and skips unknown quests", () => {
    const titles = (d: QuestLogData) => questLogSections(questLogEntries(d)).map((s) => `${s.title}: ${s.entries.map((e) => e.name).join()}`);
    expect(titles(data({ acceptedQuests: ["gone", "bats", "a"] }))).toEqual(["Main adventure: The War", "Active: Bats"]);
    expect(titles(data({ acceptedQuests: ["a", "c", "bats"], turnedInQuests: ["a", "c"] }))).toEqual(["Active: Bats", "Completed: The War"]);
    expect(newestOpenEntryId(data({ acceptedQuests: ["bats", "a", "gone"] }))).toBe("war");
    expect(newestOpenEntryId(data({ acceptedQuests: ["bats"], turnedInQuests: ["bats"] }))).toBeNull();
  });
});
