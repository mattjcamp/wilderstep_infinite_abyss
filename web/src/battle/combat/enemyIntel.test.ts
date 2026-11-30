import { describe, it, expect } from "vitest";
import { EnemyIntelTracker, describeAc } from "./enemyIntel";
import type { AttackResult, Combatant } from "../types";

const hero = { id: "h", name: "Hero", side: "party" } as Combatant;
const orc = { id: "o", name: "Orc", side: "enemies" } as Combatant;
const troll = {
  id: "t", name: "Troll", side: "enemies",
  passives: [{ type: "regen", amount: 3 }, { type: "poison_immunity" }],
} as Combatant;
const atk = (over: Partial<AttackResult>): AttackResult => ({
  attackerId: "h", targetId: "o", hit: false, roll: 10, total: 12, critical: false,
  damage: 0, killed: false, ...over,
});
const byId = (id: string) => [hero, orc, troll].find((c) => c.id === id);

describe("EnemyIntelTracker", () => {
  it("knows nothing at the start", () => {
    const t = new EnemyIntelTracker();
    expect(t.knowsAnything("o")).toBe(false);
    expect(describeAc(t.get("o"))).toBeNull();
  });

  it("narrows AC from hits and misses, ignoring natural 1/20 and spells", () => {
    const t = new EnemyIntelTracker();
    t.recordAttack(hero, orc, atk({ hit: false, total: 11 }));
    expect(describeAc(t.get("o"))).toBe("AC 12 or more");
    t.recordAttack(hero, orc, atk({ hit: true, total: 15, damage: 4 }));
    expect(describeAc(t.get("o"))).toBe("AC 12–15");
    t.recordAttack(hero, orc, atk({ hit: true, roll: 20, total: 13, critical: true, damage: 9 }));
    t.recordAttack(hero, orc, atk({ hit: false, roll: 1, total: 14 }));
    t.recordAttack(hero, orc, atk({ hit: true, roll: 0, total: 0, damage: 6 }));
    expect(describeAc(t.get("o"))).toBe("AC 12–15");
    t.recordAttack(hero, orc, atk({ hit: true, total: 12, damage: 2 }));
    expect(describeAc(t.get("o"))).toBe("AC 12");
    expect(t.get("o").hitsTaken).toBe(4);
    expect(t.get("o").damageTaken).toBe(21);
  });

  it("tracks an enemy's attacks, damage range and damage types", () => {
    const t = new EnemyIntelTracker();
    const r = (hit: boolean, damage: number, damageType?: string) =>
      atk({ attackerId: "o", targetId: "h", hit, damage, damageType });
    t.recordAttack(orc, hero, r(true, 5));
    t.recordAttack(orc, hero, r(false, 0));
    t.recordAttack(orc, hero, r(true, 8, "fire"));
    const i = t.get("o");
    expect([i.attacks, i.attackHits, i.minDamage, i.maxDamage]).toEqual([3, 2, 5, 8]);
    expect(i.damageTypes).toEqual(["fire"]);
    // Party-side AC info is never recorded as enemy intel.
    expect(t.get("h").attacks).toBe(0);
  });

  it("counts spells and reveals traits from status events", () => {
    const t = new EnemyIntelTracker();
    t.recordSpell(troll, "Self Heal");
    t.recordSpell(troll, "Self Heal");
    t.recordSpell(hero, "Fireball");
    t.recordEvent({ targetId: "t", kind: "status", text: "+3 regen", color: "" }, byId);
    t.recordEvent({ targetId: "t", kind: "status", text: "IMMUNE", color: "" }, byId);
    t.recordEvent({ targetId: "t", kind: "status", text: "+3 regen", color: "" }, byId);
    t.recordEvent({ targetId: "h", kind: "applied", consumerId: "o" }, byId);
    t.recordEvent({ targetId: "h", kind: "status", text: "POISONED", color: "" }, byId);
    expect(t.get("t").spells).toEqual({ "Self Heal": 2 });
    expect(t.get("t").traits).toEqual(["Regenerates", "Immune to poison"]);
    expect(t.get("o").traits).toEqual(["Swallows victims whole"]);
    expect(t.knowsAnything("h")).toBe(false);
  });
});
