import { describe, expect, it } from "vitest";
import { rollAdventure, rollCoverage, rollToText } from "./roll";
import type { Fragment } from "./types";

const F = (f: Partial<Fragment> & Pick<Fragment, "id" | "kind" | "text">): Fragment => ({
  theme: "Any",
  status: "Draft",
  ...f,
});

const library: Fragment[] = [
  F({ id: "H1", kind: "history", text: "{faction} sealed {place} after {disaster}.", event_type: "Sealing", leaves_behind: "A locked door; a key held by an elder" }),
  F({ id: "P1", kind: "plot", text: "{npc} begs you to go to {place}.", title: "Rescue", beats: "Hook > Travel > Free the captive" }),
  F({ id: "T1", kind: "twist", text: "Twist one.", title: "Wrong plot", fires_when: "The plot shape is Heist" }),
  F({ id: "T2", kind: "twist", text: "\"Go home.\"", title: "Doesn't want rescuing", fires_when: "The plot shape is Rescue" }),
  F({ id: "P2", kind: "plot", text: "Steal {item}.", title: "Heist", status: "Cut" }),
  F({ id: "N1", kind: "npc", text: "Hello.", role: "Elder", secret: "Holds the key to {place}" }),
  F({ id: "N2", kind: "npc", text: "Fish?", role: "Fisher" }),
  F({ id: "L1", kind: "lore", text: "By order of {faction}: let it sleep.", ties_to: "Sealing" }),
  F({ id: "L2", kind: "lore", text: "Unrelated.", ties_to: "Theft" }),
  F({ id: "R1", kind: "dialog", text: "{villain} is in {place}.", line_type: "Rumor", speaker_role: "Elder" }),
  F({ id: "PL1", kind: "place", text: "Wet floor.", place_type: "Room", map_style: "Dungeon" }),
];

const opts = { fragments: library, themes: [], moduleTokens: { place: "the Drowned Chapel" } };

describe("rollAdventure", () => {
  it("is deterministic for a seed", () => {
    expect(rollToText(rollAdventure({ ...opts, seed: "a" }))).toBe(rollToText(rollAdventure({ ...opts, seed: "a" })));
  });

  it("binds module tokens once across the whole roll", () => {
    const r = rollAdventure({ ...opts, seed: "x" });
    expect(r.history?.text).toContain("the Drowned Chapel");
    expect(r.plot?.text).toContain("the Drowned Chapel");
    const elder = r.townsfolk.find((t) => t.fragment.id === "N1");
    expect(elder?.details.find((d) => d.label === "Secret")?.value).toBe("Holds the key to the Drowned Chapel");
  });

  it("links lore by event type and twists by plot title", () => {
    const r = rollAdventure({ ...opts, seed: "y" });
    expect(r.lore[0].fragment.id).toBe("L1");
    expect(r.lore[0].link).toBe("linked");
    expect(r.lore[1].link).toBe("loose");
    expect(r.twist?.fragment.id).toBe("T2");
    expect(r.twist?.link).toBe("linked");
  });

  it("reports gaps instead of inventing content", () => {
    const r = rollAdventure({ ...opts, seed: "z" });
    const slots = r.gaps.map((g) => g.slot);
    expect(slots).toContain("townsfolk"); // only 2 roles, 3 wanted
    expect(slots).toContain("place.town");
    expect(slots).toContain("place.room"); // 1 room, 3 wanted
  });

  it("leaves Cut fragments out", () => {
    const c = rollCoverage(opts, 30);
    expect(c.used.P2).toBeUndefined();
    expect(c.used.P1).toBe(30);
    expect(c.neverUsed.map((f) => f.id)).toContain("T1");
  });
});
