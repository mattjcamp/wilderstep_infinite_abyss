import { describe, expect, it } from "vitest";
import type { StoryGraph, StoryNode, StoryNodeKind } from "../story/derive";
import { contradicts, normalizePatterns } from "../story/ideas";
import { castRoll } from "./castRoll";
import type { RollResult } from "./rollWorld";
import { readStage } from "./stage";

type Rec = Record<string, unknown>;

const node = (id: string, kind: StoryNodeKind): StoryNode => ({ id, kind, label: id, flags: [], thread: 0 }) as unknown as StoryNode;
const graph = (nodes: StoryNode[], strings: Array<[string, string, string]>): StoryGraph =>
  ({ nodes, edges: strings.map(([from, rel, to]) => ({ from, rel, to, kind: "story" })), threads: [], checks: [] }) as unknown as StoryGraph;
const person = (name: string) => ({ name, kinds: ["person"] });

const rescue = normalizePatterns([{
  id: "R", name: "Carried off", shape: "", starts_from: "raider",
  roles: [person("kin"), person("captive"), { name: "raider", kinds: ["creature"] }, { name: "rescue", kinds: ["quest"] }],
  adds: [{ from: "captive", rel: "captive of", to: "raider" }],
  payoff: { quest: "rescue", objective: "rescue", target: "captive", giver: "kin" },
}])[0];
const hoard = normalizePatterns([{
  id: "H", name: "Guarded hoard", shape: "", starts_from: "treasure",
  roles: [{ name: "treasure", kinds: ["item"] }, { name: "guardian", kinds: ["creature"] }],
  adds: [{ from: "guardian", rel: "guards", to: "treasure" }],
}])[0];

describe("contradicts", () => {
  const ash = node("npc:ash", "person");
  const relic = node("card:relic", "item");

  it("never has a prisoner or a missing person give a quest", () => {
    expect(contradicts(rescue, "kin", ash, graph([ash], []))).toBe(false);
    expect(contradicts(rescue, "kin", ash, graph([ash], [["npc:ash", "captive of", "enc:king"]]))).toBe(true);
    expect(contradicts(rescue, "kin", ash, graph([ash], [["card:storm", "took", "npc:ash"]]))).toBe(true);
  });

  it("never takes away someone who gives a quest or is sought by one", () => {
    expect(contradicts(rescue, "captive", ash, graph([ash], []))).toBe(false);
    expect(contradicts(rescue, "captive", ash, graph([ash], [["npc:ash", "gives", "quest:q"]]))).toBe(true);
    expect(contradicts(rescue, "captive", ash, graph([ash], [["quest:q", "meet", "npc:ash"]]))).toBe(true);
  });

  it("starts from a prisoner when the pattern is about one", () => {
    const about = { ...rescue, starts_from: "captive", fits_when: [{ check: "prisoner" }] };
    expect(contradicts(about, "captive", ash, graph([ash], [["npc:ash", "captive of", "enc:king"]]))).toBe(false);
  });

  it("gives a thing one keeper", () => {
    const held = graph([relic], [["enc:king", "holds", "card:relic"]]);
    expect(contradicts(hoard, "treasure", relic, graph([relic], []))).toBe(false);
    expect(contradicts(hoard, "treasure", relic, held)).toBe(true);
    expect(contradicts(hoard, "treasure", relic, held, { guardian: "enc:king" })).toBe(false);
  });
});

describe("castRoll keeps people in character", () => {
  const cell = (put: Record<string, Rec>, w: number, h: number) =>
    Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => ({ id: "grass", ...(put[`${c},${r}`] ?? {}) })));
  const input = {
    start: { map_id: "town", col: 4, row: 4 },
    maps: [
      { id: "ov", name: "Overview", tags: ["Overview"], grid: cell({ "1,0": { id: "cave_entrance" }, "4,1": { id: "cave_entrance" }, "7,2": { id: "cave_entrance" }, "0,2": { link: { map_id: "town" } } }, 8, 3) },
      { id: "town", name: "Stonekeep", tags: ["Town"], grid: cell({ "1,1": { npc: "a" }, "3,1": { npc: "b" }, "5,1": { npc: "c" }, "4,5": { link: { map_id: "ov" } } }, 8, 6) },
    ],
    npcs: ["a", "b", "c"].map((id) => ({ id, name: null, sprite: "person/person_male_villager_normal.png", dialogs: [] })),
    quests: [], items: [], spawns: [], dungeons: [], lore: [],
    encounters: [{ id: "rats", name: "Rats", area: "dungeon", level: 1, monsters: ["rat"] }],
  };
  const stage = readStage({ maps: input.maps as never, npcs: input.npcs as never, questIds: [], start: input.start });
  const cast = (cards: Rec[], strings: Array<[string, string, string]>) => {
    const roll = {
      seed: "s", premise: "", lore: [], log: [], checks: [], ok: true, npcNames: { a: "Ash", b: "Brokk", c: "Corrin" },
      quests: [{ id: "q", name: "Q", tags: ["rolled"], steps: [] }],
      story: { cards, strings: strings.map(([from, rel, to], i) => ({ id: `s${i}`, from, rel, to })) },
    } as unknown as RollResult;
    const c = castRoll(roll, input as never, stage, "s", { npcNames: roll.npcNames });
    return { c, q: c.quests[0] };
  };

  it("confronts a townsperson in town instead of fighting them as a monster", () => {
    const { c, q } = cast([{ id: "card:tobin", kind: "person", label: "Tobin" }], [["npc:a", "gives", "quest:q"], ["quest:q", "defeat", "card:tobin"]]);
    expect(q.name).toBe("Confront Tobin");
    expect((q.steps as Rec[])[0].kind).toBe("meet");
    expect(c.encounters).toEqual([]);
  });

  it("still fights a person who has a den of their own", () => {
    const { q } = cast(
      [{ id: "card:chief", kind: "person", label: "Red Meg" }, { id: "card:den", kind: "dungeon", label: "The Hideout" }],
      [["npc:a", "gives", "quest:q"], ["quest:q", "defeat", "card:chief"], ["card:chief", "lives in", "card:den"]],
    );
    expect(q.name).toBe("Defeat Red Meg");
    expect((q.steps as Rec[])[0].kind).toBe("kill");
  });

  it("searches only for someone who is missing; anyone else is spoken with", () => {
    const strings: Array<[string, string, string]> = [["npc:a", "gives", "quest:q"], ["quest:q", "meet", "npc:b"]];
    const talk = cast([], strings).q;
    expect(talk.name).toBe("Speak with Brokk");
    expect(String(talk.start_dialog)).toContain("Would you speak with them for me?");
    const gone = cast([{ id: "card:storm", kind: "event", label: "The Storm" }], [...strings, ["card:storm", "took", "npc:b"]]).q;
    expect(gone.name).toBe("Find Brokk");
  });
});
