import { describe, expect, it } from "vitest";
import { normalizeAdventure } from "./adventure";
import { questsFromAdventures } from "./beats";
import { brokenStrings, nearbyCards, storyboardGraph, unbuiltCards } from "./storyboard";
import { deriveStoryGraph, normalizeAnnotations, type StoryInput } from "../story/derive";

const raw = [
  {
    id: "war", name: "The War", kind: "main",
    villain: { fight: "enc:king" },
    cast: [{ ref: "npc:frida" }, { ref: "map:town" }],
    beats: [
      { id: "z_first", name: "Meet Ann", steps: [{ kind: "meet", npc_id: "ann" }], start_triggers: [{ kind: "game_start" }] },
      { id: "a_last", name: "Kill the King", steps: [{ kind: "kill", encounter_id: "king" }], start_triggers: [{ kind: "quest_done", quest_id: "z_first" }] },
    ],
  },
  { id: "bats", name: "Bats", kind: "side", cast: [{ ref: "map:town" }], beats: [{ id: "bats_1", name: "Bats", steps: [{ kind: "kill", encounter_id: "bats" }], start_triggers: [{ kind: "game_start" }] }] },
];
const named = (...ids: string[]) => ids.map((id) => ({ id, name: id }));
const input: StoryInput = {
  maps: [{ id: "town", name: "Town", grid: [[{ npc: "ann" }, { npc: "bob" }]] }],
  npcs: named("ann", "bob", "frida"), encounters: named("king", "bats"), quests: questsFromAdventures(raw),
  items: [], spawns: [], dungeons: [], lore: [], start: { map_id: "town" },
};
const story = normalizeAnnotations({
  cards: [
    { id: "card:theft", kind: "event", label: "Theft" },
    { id: "card:reason", kind: "secret", label: "Reason" },
    { id: "card:mine", kind: "event", label: "Mine", adventure: "war" },
    { id: "card:theirs", kind: "event", label: "Theirs", adventure: "bats" },
    { id: "card:orphan", kind: "event", label: "Orphan", adventure: "deleted" },
  ],
  strings: [
    { id: "s1", from: "enc:king", to: "card:theft", rel: "caused" },
    { id: "s2", from: "card:reason", to: "card:theft", rel: "caused" },
    { id: "s3", from: "npc:bob", to: "enc:king", rel: "fears" },
    { id: "s4", from: "enc:king", to: "card:theirs", rel: "caused" },
    { id: "s5", from: "enc:king", to: "npc:gone", rel: "hates" },
    { id: "s6", from: "enc:king", to: "card:orphan", rel: "caused" },
    { id: "s7", from: "enc:king", to: "quest:bats_1", rel: "caused" },
  ],
});
const all = raw.map((a) => normalizeAdventure(a));
const g = deriveStoryGraph(input, { ...story, pins: ["npc:frida"] });
const war = storyboardGraph(all[0], all, g, story);

describe("storyboardGraph", () => {
  it("keeps one adventure's beats, targets, cast and drawn cards", () => {
    expect(war.nodes.map((n) => n.id).sort()).toEqual([
      "card:mine", "card:orphan", "card:reason", "card:theft", "enc:king", "map:town", "npc:ann", "npc:frida", "quest:a_last", "quest:z_first",
    ]);
    expect(war.edges.every((e) => war.nodes.some((n) => n.id === e.from) && war.nodes.some((n) => n.id === e.to))).toBe(true);
    expect(storyboardGraph(all[1], all, g, story).nodes.map((n) => n.id).sort()).toEqual(["card:theirs", "enc:bats", "map:town", "quest:bats_1"]);
  });

  it("orders beats as the adventure does, and marks shared and untied cards", () => {
    const node = (id: string) => war.nodes.find((n) => n.id === id)!;
    expect([node("quest:z_first").stage, node("quest:a_last").stage]).toEqual([0, 1]);
    expect(node("quest:a_last").flags).toContain("beat 2");
    expect(node("map:town").flags).toContain("shared");
    expect(node("npc:frida").thread).toBe(-1);
    expect(node("npc:ann").thread).toBe(0);
  });

  it("lists cards strung to it from outside, broken strings and unbuilt cards", () => {
    expect(nearbyCards(war, g).map((n) => n.id)).toEqual(["npc:bob", "card:theirs"]);
    expect(brokenStrings(war, g, story).map((s) => s.id)).toEqual(["s5"]);
    expect(unbuiltCards(war).map((n) => n.id).sort()).toEqual(["card:orphan", "card:reason", "card:theft"]);
  });
});
