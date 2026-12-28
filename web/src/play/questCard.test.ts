import { describe, expect, it } from "vitest";
import { beatStartedLine, questCard, withoutTitle, type QuestCardData } from "./questCard";

const beat = (id: string, name: string, more = {}) => ({ id, name, adventure_id: "seal", adventure: "The Missing Trade Seal", ...more });
const quests = [
  beat("find", "Find Richard", { description: "Speak to Richard about the rumors", steps: [{ name: "Find Richard" }] }),
  beat("attack", "Attack the Hideout", { description: "Go north of Hallowmere", steps: [{ name: "Attack the Hideout: Level 1" }, { name: "Attack the Hideout: Level 2" }] }),
  beat("boss", "Defeat the Bandits", { steps: [{ name: "Defeat the Bandits" }] }),
];
const at = (acceptedQuests: string[], turnedInQuests: string[] = []): QuestCardData => ({ quests, acceptedQuests, turnedInQuests });

describe("questCard", () => {
  it("announces the adventure with its first beat", () => {
    expect(questCard("quest-new", "find", undefined, at(["find"]))).toEqual({ label: "New Adventure", title: "The Missing Trade Seal", subtitle: "Find Richard" });
    expect(questCard("quest-new", "find", "Shouts in the square.", at(["find"])).subtitle).toBe("Find Richard\nShouts in the square.");
  });

  it("shows a later beat as a goal of the adventure, saying what to do once", () => {
    expect(questCard("quest-new", "attack", undefined, at(["find", "attack"], ["find"]))).toEqual({ label: "The Missing Trade Seal", title: "Attack the Hideout", subtitle: "Go north of Hallowmere" });
    expect(questCard("quest-new", "boss", undefined, at(["find", "boss"]))).toEqual({ label: "The Missing Trade Seal", title: "Defeat the Bandits" });
  });

  it("closes a goal, and the adventure with its last one", () => {
    expect(questCard("quest", "find", "Rewards: +50 XP", at(["find"], ["find"]))).toEqual({ label: "Goal Complete", title: "Find Richard", subtitle: "Rewards: +50 XP" });
    expect(questCard("quest", "boss", undefined, at(["find", "attack", "boss"], ["find", "attack", "boss"]))).toEqual({ label: "Adventure Complete", title: "The Missing Trade Seal" });
  });

  it("names a step without its beat's name", () => {
    expect(questCard("step", "attack", "Attack the Hideout: Level 2", at(["attack"])).subtitle).toBe("Level 2");
  });

  it("treats a lone quest as an adventure of its own", () => {
    const lone = { quests: [{ id: "rats", name: "Rats", description: "Clear the cellar" }], acceptedQuests: ["rats"] };
    expect(questCard("quest-accept", "rats", undefined, lone)).toEqual({ label: "New Adventure", title: "Rats", subtitle: "Clear the cellar" });
  });
});

describe("withoutTitle", () => {
  it("keeps a line that only shares its first words", () => {
    expect(withoutTitle("Rats and mice", "Rats")).toBe("Rats and mice");
    expect(withoutTitle("Rats (1/2)", "Rats")).toBe("(1/2)");
    expect(withoutTitle("rats.", "Rats")).toBeUndefined();
  });
});

describe("beatStartedLine", () => {
  it("names the adventure and the goal", () => {
    expect(beatStartedLine("find", undefined, at(["find"]))).toBe("New adventure: The Missing Trade Seal — Find Richard.");
    expect(beatStartedLine("boss", "Go!", at(["find", "boss"]))).toBe("The Missing Trade Seal — Defeat the Bandits — Go!");
  });
});
