import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeAdventure } from "./adventure";
import { suggestLines, suggestNames, type StoryDetails } from "./beatDetails";
import { questsFromAdventures } from "./beats";
import { related, situationText, suggestBeats, withSuggestedBeat } from "./nextBeats";
import { storyboardGraph } from "./storyboard";
import { deriveStoryGraph, type StoryInput } from "../story/derive";
import { normalizePatterns } from "../story/ideas";
import { suggestStrings } from "../story/suggest";
import { normalizeFragments } from "../fragments/types";

const read = (f: string) => JSON.parse(fs.readFileSync(`public/modules/default/${f}.json`, "utf8"))[f];
const patterns = normalizePatterns(read("patterns"));
const pattern = (name: string) => patterns.find((p) => p.name === name)!;

const raw = [{
  id: "seal", name: "The Seal", kind: "main", premise: "x", cast: [],
  beats: [
    { id: "ask", name: "Ask Ann", steps: [{ kind: "meet", npc_id: "ann", map_id: "town", col: 0, row: 0 }], start_triggers: [{ kind: "game_start" }] },
    { id: "raid", name: "Raid", steps: [{ kind: "kill", encounter_id: "bandits", dungeon_id: "cave", location_kind: "dungeon" }], start_triggers: [{ kind: "quest_done", quest_id: "ask" }] },
    { id: "end", name: "End", main_quest: true, steps: [{ kind: "retrieve", item_id: "seal", dungeon_id: "cave", location_kind: "dungeon" }], start_triggers: [{ kind: "quest_done", quest_id: "raid" }] },
  ],
}];
const input: StoryInput = {
  maps: [{ id: "town", name: "Town", grid: [[{ npc: "ann" }, { npc: "bob" }]] }],
  npcs: [{ id: "ann", name: "Ann", dialogs: [{ text: "Ask Cedric about it." }] }, { id: "bob", name: "Bob" }, { id: "cid", name: "Cedric" }],
  encounters: [{ id: "bandits", name: "The Bandits" }], items: [{ id: "seal", name: "Trade Seal" }],
  dungeons: [{ id: "cave", name: "The Cave", levels: [{}, {}, {}] }], spawns: [], lore: [], quests: questsFromAdventures(raw), start: { map_id: "town" },
};
const all = raw.map(normalizeAdventure);
const drawn = { cards: [], strings: [], pins: ["npc:cid"] };
const whole = deriveStoryGraph(input, drawn);
const board = storyboardGraph(all[0], all, whole, drawn);

describe("suggestBeats", () => {
  it("tells situations with the cards around the selected one", () => {
    expect(suggestBeats("quest:raid", patterns, all[0], board, whole).map((s) => s.text)).toContain("The Bandits carried a captive off to The Cave, and a relative begs for help.");
    // A person the party already meets isn't taken away.
    expect(suggestBeats("npc:ann", patterns, all[0], board, whole).some((s) => s.pattern.name === "Carried off" && s.cast.captive === "npc:ann")).toBe(false);
  });

  it("reads well when nobody is cast yet", () => {
    expect(situationText(pattern("Missing person"), {})).toBe("Someone vanished near a hidden place; a stranger asks for help.");
    for (const p of patterns.filter((x) => x.payoff)) expect(situationText(p, {})).not.toMatch(/[[\]]|\b(a|an|the) (a|an|the)\b/);
  });

  it("adds the beat after the selected one, with its goal on the bottom floor", () => {
    const s = suggestBeats("quest:raid", patterns, all[0], board, whole).find((x) => x.pattern.name === "Carried off")!;
    const { adventure, beat } = withSuggestedBeat(all[0], all, s, "quest:raid", board, input);
    expect(adventure.beats.map((b) => b.id)).toEqual(["ask", "raid", beat.id, "end"]);
    expect(beat).toMatchObject({ name: "Carried off", start_triggers: [{ kind: "quest_done", quest_id: "raid" }], steps: [{ kind: "free", dungeon_id: "cave", dungeon_level: 2 }] });
  });

  it("follows the selected beat, not the one it opens", () => {
    const s = suggestBeats("quest:ask", patterns, all[0], board, whole)[0];
    const { adventure, beat } = withSuggestedBeat(all[0], all, s, "quest:ask", board, input);
    expect(adventure.beats.map((b) => b.id)).toEqual(["ask", beat.id, "raid", "end"]);
  });

  it("never adds after the end of the main adventure, nor reuses an id", () => {
    const s = suggestBeats("quest:end", patterns, all[0], board, whole)[0];
    const { adventure, beat } = withSuggestedBeat(all[0], all, s, "quest:end", board, input);
    expect(adventure.beats.map((b) => b.id)).toEqual(["ask", "raid", beat.id, "end"]);
    expect(withSuggestedBeat(adventure, [adventure], s, "quest:end", board, input).beat.id).not.toBe(beat.id);
  });
});

it("offers what is tied to a card and not on the board", () => {
  const near = related("map:town", all[0], board, whole, []);
  expect(near.map((r) => r.label)).toEqual(["Bob"]);
  expect(related("npc:ann", all[0], board, whole, suggestStrings(input, whole, drawn)).map((r) => r.id)).toContain("npc:cid");
});

describe("Story Details in a beat", () => {
  const details: StoryDetails = { fragments: normalizeFragments(read("fragments")), settings: { themes: [], chatterLines: 0, tokens: { villain: "The Orc King", place: "The Tower", town: "Town" } } };
  it("offers lines this beat can fill", () => {
    const lines = suggestLines("ask", details, all[0], all[0].beats[1], input);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((l) => l.includes("The Bandits") || l.includes("the Bandits"))).toBe(true);
    expect(lines.join()).not.toMatch(/Orc King|Tower|\{/);
    expect(suggestLines("ask", details, all[0], { steps: [{ kind: "kill" }] }, input)).toEqual([]);
  });
  it("offers names nobody has", () => {
    const names = suggestNames(details, "npcs", input);
    expect(names.length).toBeGreaterThan(5);
    expect(suggestNames(details, "npcs", { ...input, npcs: [{ id: "x", name: names[0] }] })).not.toContain(names[0]);
  });
});
