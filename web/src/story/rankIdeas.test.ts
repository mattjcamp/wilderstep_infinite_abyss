import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { deriveStoryGraph, normalizeAnnotations, type StoryInput } from "./derive";
import { normalizePatterns } from "./ideas";
import { rankIdeas } from "./rankIdeas";

const patterns = normalizePatterns(JSON.parse(readFileSync(path.resolve(__dirname, "../../public/modules/default/patterns.json"), "utf8")));
const grid = (w: number, h: number, put: Record<string, Record<string, unknown>>) =>
  Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => ({ id: "g", sprite: "x.png", ...(put[`${c},${r}`] ?? {}) })));

// Main story: Revenge (defeat the Orc King). A separate thread: The Skull
// (find the skull). Bjorn is held in the Stone Halls, in no story.
const input: StoryInput = {
  start: { map_id: "town", col: 0, row: 0 },
  maps: [{ id: "town", name: "Willowbrook", grid: grid(4, 2, { "0,0": { quest: "skull" }, "1,0": { npc: "cercie" }, "2,0": { dungeon: "halls" } }) }],
  npcs: [
    { id: "cercie", name: "Cercie", sprite: "person/person_female_villager_normal.png" },
    { id: "bjorn", name: "Bjorn", sprite: "person/person_male_villager.png" },
  ],
  quests: [
    { id: "revenge", name: "Revenge", main_quest: true, start_triggers: [{ kind: "game_start" }], steps: [{ kind: "kill", encounter_id: "king" }] },
    { id: "skull", name: "The Skull", quest_giver: { npc_name: "Gareth" }, steps: [{ kind: "retrieve", item_id: "skull" }] },
  ],
  items: [{ id: "skull", name: "Crystal Skull", item_type: "quest_item" }],
  encounters: [{ id: "king", name: "The Orc King" }],
  spawns: [],
  dungeons: [{ id: "halls", name: "Stone Halls", levels: [{}], prisoner_npc: "bjorn" }],
  lore: [],
};
const drawn = normalizeAnnotations({ cards: [], strings: [{ id: "s1", from: "npc:cercie", to: "enc:king", rel: "fears" }] });
const g = deriveStoryGraph(input, drawn);

describe("rankIdeas", () => {
  const ranked = rankIdeas(patterns, g, input);

  it("puts ideas that join a separate thread to the main story first", () => {
    expect(ranked.length).toBeGreaterThan(0);
    const top = ranked[0];
    expect(top.reasons[0]).toMatch(/to the main story$/);
    expect(top.score).toBeGreaterThanOrEqual(100);
  });

  it("fills the link role with a card from the other thread, and ghosts its strings", () => {
    const captive = ranked.find((r) => r.idea.pattern.id === "P002" && r.idea.anchor === "npc:bjorn")!;
    expect(captive).toBeDefined();
    expect(Object.values(captive.idea.prefill)).toContain("enc:king");
    expect(captive.ghosts).toContainEqual({ from: "npc:bjorn", to: "enc:king", rel: "captive of" });
  });

  it("offers one idea per starting card before repeating one", () => {
    const anchors = ranked.map((r) => r.idea.anchor);
    const firstRepeat = anchors.findIndex((a, i) => anchors.indexOf(a) !== i);
    if (firstRepeat >= 0) expect(new Set(anchors.slice(0, firstRepeat)).size).toBe(firstRepeat);
  });

  it("leaves out dismissed ideas", () => {
    const key = ranked[0].key;
    expect(rankIdeas(patterns, g, input, new Set([key])).some((r) => r.key === key)).toBe(false);
  });
});
