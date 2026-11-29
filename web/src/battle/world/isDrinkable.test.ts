import { describe, expect, it } from "vitest";
import { isDrinkable } from "./Items";
import { SFX_NAMES } from "../audio/Sfx";
import { potionTint, POTION_TINTS } from "@/vfx/Vfx";

describe("isDrinkable", () => {
  it("treats potions, elixirs and the antidote as drinkable", () => {
    expect(isDrinkable({ icon: "potion", effect: "heal_hp" })).toBe(true);
    expect(isDrinkable({ icon: "potion_blue", effect: "heal_mp" })).toBe(true);
    expect(isDrinkable({ icon: "potion_teal", effect: "cure_poison" })).toBe(true);
    expect(isDrinkable({ icon: "potion_orange", effect: "buff_strength" })).toBe(true);
  });
  it("excludes herbs, throwable poisons and non-usables", () => {
    expect(isDrinkable({ icon: "herb", effect: "heal_hp" })).toBe(false);
    expect(isDrinkable({ icon: "potion_green", effect: "combat_only" })).toBe(false);
    expect(isDrinkable({ icon: "potion", effect: null })).toBe(false);
    expect(isDrinkable(null)).toBe(false);
  });
});

describe("potion drink cue", () => {
  it("has a registered SFX", () => {
    expect(SFX_NAMES).toContain("potion_drink");
  });
  it("tints by icon, falling back to red", () => {
    expect(potionTint("potion_blue")).toBe(POTION_TINTS.potion_blue);
    expect(potionTint("nope")).toBe(POTION_TINTS.potion);
    expect(potionTint(undefined)).toBe(POTION_TINTS.potion);
  });
});
