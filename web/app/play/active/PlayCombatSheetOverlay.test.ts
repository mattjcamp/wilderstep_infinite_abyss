import { describe, it, expect } from "vitest";
import { sheetCharacterFor } from "./PlayCombatSheetOverlay";
import type { PartyMember } from "@/battle/world/Party";

const member = {
  id: "brom",
  name: "Brom",
  class: "Fighter",
  race: "Dwarf",
  gender: "male",
  level: 3,
  exp: 900,
  hp: 7,
  max_hp: 24,
  mp: 0,
  max_mp: 0,
  strength: 16,
  dexterity: 12,
  constitution: 15,
  intelligence: 9,
  wisdom: 11,
  equipped: { hands: "long_sword", body: null },
  equipped_durability: { hands: 31, body: null },
  inventory: [{ item: "healing_potion", charges: 2 }],
  status_effects: [{ id: "poisoned", duration: 3 }],
  sprite: "person/dwarf_male_fighter.png",
} as unknown as PartyMember;

const classes = [{ id: "fighter", name: "Fighter" }];
const races = [{ id: "dwarf", name: "Dwarf" }];

describe("sheetCharacterFor", () => {
  it("lays the live mid-fight member over the catalog character", () => {
    const characters = [
      { id: "brom", name: "Brom", class: "fighter", race: "dwarf", level: 1, hp: 24, sprite: "custom/brom.png" },
    ];
    const c = sheetCharacterFor(member, { characters, classes, races });
    expect(c).toMatchObject({
      id: "brom", class: "fighter", race: "dwarf", level: 3, exp: 900,
      hp: 7, maxHp: 24, strength: 16, sprite: "custom/brom.png",
      equipped: { hands: "long_sword" },
      inventory: [{ item: "healing_potion", charges: 2 }],
      effects: [{ id: "poisoned", duration: 3 }],
    });
    expect((c as { equipped_durability?: unknown }).equipped_durability).toEqual({ hands: 31, body: null });
    // Copies, not shared references.
    expect(c.inventory).not.toBe(member.inventory);
  });

  it("resolves display-name class / race to catalog ids when no catalog character exists", () => {
    const c = sheetCharacterFor(member, { characters: [], classes, races });
    expect([c.class, c.race, c.sprite]).toEqual(["fighter", "dwarf", "person/dwarf_male_fighter.png"]);
  });
});
