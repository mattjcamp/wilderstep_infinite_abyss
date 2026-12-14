import { describe, expect, it } from "vitest";
import { itemList, rewardList, turnInLine } from "./questRewardText";

const names: Record<string, string> = { fire_arrows: "Fire Arrows", rope: "Rope", camping_supplies: "Camping Supplies" };
const nameOf = (id: string) => names[id] ?? "";

describe("quest reward text", () => {
  it("names items by catalog name, counting repeats, and falls back to the id", () => {
    expect(itemList(["fire_arrows", "rope", "fire_arrows", "mystery"], nameOf)).toEqual(["Fire Arrows ×2", "Rope", "mystery"]);
  });

  it("lists gold first, then the items", () => {
    expect(rewardList(60, ["camping_supplies", "fire_arrows"], nameOf)).toBe("60 gold, Camping Supplies and Fire Arrows");
    expect(rewardList(0, ["rope"], nameOf)).toBe("Rope");
    expect(rewardList(30, [], nameOf)).toBe("30 gold");
    expect(rewardList(0, [], nameOf)).toBe("");
  });

  it("says what the party receives for which quest, never the XP", () => {
    expect(turnInLine("Rescue Maren", 60, ["rope"], nameOf)).toBe('Receive 60 gold and Rope for "Rescue Maren".');
    expect(turnInLine("Rescue Maren", 0, [], nameOf)).toBe('"Rescue Maren" is done.');
    expect(turnInLine("", 0, [], nameOf)).toBe("The quest is done.");
  });
});
