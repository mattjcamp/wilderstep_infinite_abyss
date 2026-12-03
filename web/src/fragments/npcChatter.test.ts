import { describe, expect, it } from "vitest";
import { chatterCount, npcPerson, npcRoles, rolledNpcChatter } from "./npcChatter";
import type { Fragment } from "./types";

const settings = {
  themes: ["Deep Ones"],
  chatterLines: 2,
  tokens: { town: "Hallowmere" },
};
const line = (id: string, text: string, line_type = "Chat", speaker_role = "Any"): Fragment => ({
  id, kind: "dialog", text, line_type, speaker_role, theme: "Any", status: "Ready", mood: "Friendly",
});
const fragments = [
  line("G", "Welcome to {town}, {hero}.", "Greeting"),
  line("A", "Have you seen {npc}? {npc.he} owes me."),
  line("B", "Fish are scarce.", "Rumor", "Fisher"),
  line("C", "Lovely weather."),
];

const fisher = { id: "f1", name: "Old Pell", sprite: "person/human_male_fisher.png" };
const neighbour = { id: "n1", name: "Wenna", sprite: "person/human_female_villager.png" };

describe("npc chatter helpers", () => {
  it("reads roles from the sprite and tags", () => {
    expect(npcRoles({ ...fisher, tags: ["Role: Guard", "Friendly"] })).toEqual(["Fisher", "Guard", "Friendly"]);
  });

  it("needs a name and a gendered sprite to be talked about", () => {
    expect(npcPerson(neighbour)).toEqual({ name: "Wenna", gender: "female" });
    expect(npcPerson({ id: "x", name: "Cat", sprite: "animal/cat.png" })).toBeNull();
  });

  it("uses the NPC's own count, else the module default only when unscripted", () => {
    expect(chatterCount({ id: "a", chatter_lines: 3 }, true, settings)).toBe(3);
    expect(chatterCount({ id: "a", chatter_lines: 0 }, false, settings)).toBe(0);
    expect(chatterCount({ id: "a" }, true, settings)).toBe(0);
    expect(chatterCount({ id: "a" }, false, settings)).toBe(2);
  });
});

describe("rolledNpcChatter", () => {
  const base = {
    npc: fisher,
    hasAuthoredLines: false,
    mapNpcs: [fisher, neighbour],
    fragments,
    settings: { ...settings, chatterLines: 3 },
    moduleId: "varnfell",
    partyIds: ["c1", "c2"],
    leaderName: "Aldric",
    day: 4,
  };

  it("greets, then rolls lines that suit the speaker, filled in", () => {
    const lines = rolledNpcChatter(base);
    expect(lines[0]).toEqual({ id: "rolled_G", text: "Welcome to Hallowmere, Aldric." });
    expect(lines.slice(1).map((l) => l.text).sort()).toEqual([
      "Fish are scarce.",
      "Have you seen Wenna? She owes me.",
      "Lovely weather.",
    ]);
  });

  it("is stable within a day and can change the next day", () => {
    expect(rolledNpcChatter(base)).toEqual(rolledNpcChatter(base));
    const days = new Set(
      Array.from({ length: 10 }, (_, d) =>
        JSON.stringify(rolledNpcChatter({ ...base, settings: { ...settings, chatterLines: 1 }, day: d })),
      ),
    );
    expect(days.size).toBeGreaterThan(1);
  });

  it("adds nothing to scripted NPCs unless they opt in", () => {
    expect(rolledNpcChatter({ ...base, hasAuthoredLines: true })).toEqual([]);
    const opted = rolledNpcChatter({ ...base, hasAuthoredLines: true, npc: { ...fisher, chatter_lines: 1 } });
    expect(opted).toHaveLength(1);
    expect(opted[0].id).not.toBe("rolled_G");
  });
});
