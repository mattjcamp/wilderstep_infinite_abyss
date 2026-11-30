import { describe, it, expect } from "vitest";
import { blankIntel } from "@/battle/combat/enemyIntel";
import { bestiaryLoreRecords, recordBattle, type BattleBestiaryReport } from "./bestiary";
import { journalEntries } from "./lore";

const report = (over: Partial<BattleBestiaryReport> = {}): BattleBestiaryReport => ({
  monsterId: "goblin",
  name: "Goblin",
  kind: "Humanoid",
  sprite: "/sprites/monster/goblin.png",
  fought: 2,
  slain: 2,
  intel: { ...blankIntel(), acAbove: 11, attacks: 3, attackHits: 2, minDamage: 2, maxDamage: 5 },
  ...over,
});

describe("bestiary", () => {
  it("records a first sighting into the journal order, tagged Enemies + name, with the sprite", () => {
    const r = recordBattle(undefined, ["old_legend"], [report()]);
    expect(r.newNames).toEqual(["Goblin"]);
    expect(r.readLore).toEqual(["old_legend", "enemy:goblin"]);
    const [rec] = bestiaryLoreRecords(r.bestiary);
    expect(rec).toMatchObject({
      id: "enemy:goblin",
      name: "Goblin",
      tags: ["Enemies", "Goblin"],
      xp: 0,
      sprite: "/sprites/monster/goblin.png",
    });
    expect(rec.paragraphs.join(" ")).toContain("AC 12 or more");
    expect(rec.paragraphs.join(" ")).toContain("landed 2 of 3");
    // Newest first, mixed in with authored lore.
    const legend = { id: "old_legend", name: "Legend", tags: [], xp: 25, paragraphs: ["…"] };
    expect(journalEntries([legend, rec], r.readLore).map((e) => e.id)).toEqual(["enemy:goblin", "old_legend"]);
  });

  it("builds knowledge up across battles without re-adding the entry", () => {
    const first = recordBattle(undefined, [], [report()]);
    const second = recordBattle(first.bestiary, first.readLore, [
      report({
        fought: 1,
        slain: 0,
        intel: { ...blankIntel(), acAtMost: 13, spells: { "War Cry": 1 }, traits: ["Regenerates"] },
      }),
    ]);
    expect(second.newNames).toEqual([]);
    expect(second.readLore).toEqual(["enemy:goblin"]);
    const g = second.bestiary.goblin;
    expect([g.battles, g.fought, g.slain]).toEqual([2, 3, 2]);
    const text = bestiaryLoreRecords(second.bestiary)[0].paragraphs.join(" ");
    expect(text).toContain("AC 12–13");
    expect(text).toContain("War Cry");
    expect(text).toContain("Regenerates");
  });

  it("prefers the catalog's current sprite", () => {
    const r = recordBattle(undefined, [], [report()]);
    expect(bestiaryLoreRecords(r.bestiary, () => ({ sprite: "/sprites/new.png" }))[0].sprite).toBe("/sprites/new.png");
  });

  it("opens with the monster's description when it has one", () => {
    const r = recordBattle(undefined, [], [report()]);
    const [withDesc] = bestiaryLoreRecords(r.bestiary, () => ({
      description: "A wiry raider of the hills.\n\nThey hunt in packs.",
    }));
    expect(withDesc.paragraphs.slice(0, 2)).toEqual(["A wiry raider of the hills.", "They hunt in packs."]);
    expect(withDesc.paragraphs[2]).toMatch(/^Humanoid\./);
    const [plain] = bestiaryLoreRecords(r.bestiary, () => ({ description: "  " }));
    expect(plain.paragraphs[0]).toMatch(/^Humanoid\./);
  });
});
