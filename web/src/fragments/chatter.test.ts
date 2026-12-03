import { describe, expect, it } from "vitest";
import { eligibleDialog, rollChatter } from "./chatter";
import type { Fragment } from "./types";

const d = (id: string, text: string, extra: Partial<Fragment> = {}): Fragment => ({
  id,
  kind: "dialog",
  text,
  line_type: "Rumor",
  speaker_role: "Any",
  mood: "Afraid",
  theme: "Any",
  status: "Ready",
  ...extra,
});

const fragments: Fragment[] = [
  d("D1", "Nets came up empty again."),
  d("D2", "{monsters} come up with the tide.", { theme: "Deep Ones" }),
  d("D3", "The crypt bells rang at midnight.", { theme: "Undead" }),
  d("D4", "Only fishers say this.", { speaker_role: "Fisher" }),
  d("D5", "Get away from me.", { mood: "Hostile" }),
  d("D6", "Not reviewed yet.", { status: "Draft" }),
  d("D7", "Welcome to {town}.", { line_type: "Greeting" }),
  d("D8", "{npc} hasn't been seen since {npc.he} left.", { line_type: "Chat" }),
  d("D9", "Goodbye.", { line_type: "Farewell" }),
];

const ctx = { tokens: { town: "Hallowmere", monsters: "ghouls" } };

describe("eligibleDialog", () => {
  it("filters by status, theme, role and mood", () => {
    const ids = eligibleDialog(fragments, ["Deep Ones"], ["Villager"]).map((f) => f.id);
    expect(ids).toEqual(["D1", "D2", "D7", "D8", "D9"]);
    const fisher = eligibleDialog(fragments, ["Deep Ones"], ["fisher"]).map((f) => f.id);
    expect(fisher).toContain("D4");
  });
});

describe("rollChatter", () => {
  const base = {
    fragments,
    themes: ["Deep Ones"],
    roles: ["Villager"],
    ctx,
    subjects: [{ name: "Wenna", gender: "female" as const }],
  };

  it("is stable for a seed and puts the greeting first", () => {
    const a = rollChatter({ ...base, count: 3, seed: "save1:npc1", greeting: true });
    const b = rollChatter({ ...base, count: 3, seed: "save1:npc1", greeting: true });
    expect(a).toEqual(b);
    expect(a[0]).toEqual({ id: "rolled_D7", text: "Welcome to Hallowmere." });
    expect(a.slice(1).map((l) => l.id).sort()).toEqual(["rolled_D1", "rolled_D2", "rolled_D8"]);
    expect(a.find((l) => l.id === "rolled_D2")?.text).toBe("Ghouls come up with the tide.");
    expect(a.find((l) => l.id === "rolled_D8")?.text).toBe("Wenna hasn't been seen since she left.");
  });

  it("never uses farewells, hostile, draft or off-theme lines", () => {
    for (let i = 0; i < 50; i++) {
      const ids = rollChatter({ ...base, count: 9, seed: `s${i}` }).map((l) => l.id);
      for (const bad of ["rolled_D3", "rolled_D5", "rolled_D6", "rolled_D9", "rolled_D7"]) {
        expect(ids).not.toContain(bad);
      }
    }
  });

  it("skips lines whose tokens can't be filled", () => {
    const lines = rollChatter({ ...base, subjects: [], count: 9, seed: "x" });
    expect(lines.map((l) => l.id)).not.toContain("rolled_D8");
  });
});
