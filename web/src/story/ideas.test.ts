import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { deriveStoryGraph, normalizeAnnotations, type StoryInput } from "./derive";
import { fillShape, ideasFor, normalizePatterns, planIdea, roleTokens } from "./ideas";

const patterns = normalizePatterns(JSON.parse(readFileSync(path.resolve(__dirname, "./__fixtures__/patterns.json"), "utf8")));
const P = (id: string) => patterns.find((p) => p.id === id)!;

const grid = (w: number, h: number, put: Record<string, Record<string, unknown>>) =>
  Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => ({ id: "g", sprite: "x.png", ...(put[`${c},${r}`] ?? {}) })));

const input: StoryInput = {
  start: { map_id: "town", col: 0, row: 0 },
  maps: [{ id: "town", name: "Willowbrook", grid: grid(4, 4, { "0,0": { npc: "gareth", quest: "skull" }, "1,0": { npc: "cercie" }, "2,0": { dungeon: "halls" } }) }],
  npcs: [
    { id: "cercie", name: "Cercie", sprite: "person/person_female_villager_normal.png" },
    { id: "bjorn", name: "Bjorn", sprite: "person/person_male_musician_lute.png" },
    { id: "gareth", name: "Gareth", sprite: "person/person_male_villager_wealthy.png" },
  ],
  quests: [
    { id: "revenge", name: "Revenge", main_quest: true, start_triggers: [{ kind: "game_start" }], steps: [{ kind: "kill", encounter_id: "king" }] },
    { id: "skull", name: "The Skull", requires: ["revenge"], steps: [{ kind: "retrieve", item_id: "skull" }] },
  ],
  items: [{ id: "skull", name: "Crystal Skull", item_type: "quest_item" }],
  encounters: [{ id: "king", name: "The Orc King" }],
  spawns: [],
  dungeons: [{ id: "halls", name: "Stone Halls", levels: [{}], prisoner_npc: "bjorn" }],
  lore: [],
};
const drawn = normalizeAnnotations({
  cards: [{ id: "card:theft", kind: "event", label: "The theft" }],
  strings: [
    { id: "s1", from: "npc:cercie", to: "enc:king", rel: "fears" },
    { id: "s2", from: "card:theft", to: "item:skull", rel: "took" },
  ],
});
const g = deriveStoryGraph(input, drawn);
const ids = (node: string) => ideasFor(node, patterns, g, input).map((i) => i.pattern.id);

describe("ideasFor: roles filled by relation", () => {
  // False accusation and Revenge start from a crime someone caused.
  const accusation = normalizePatterns([
    {
      id: "PA", name: "False accusation", shape: "[accuser] blames [innocent] for [crime] committed by [culprit]",
      roles: [{ name: "accuser", kinds: ["person"] }, { name: "innocent", kinds: ["person"] }, { name: "crime", kinds: ["event"] }, { name: "culprit", kinds: ["person", "creature"] }],
      starts_from: "crime", fits_when: [{ check: "has", arg: "caused" }],
      adds: [{ from: "culprit", rel: "caused", to: "crime" }, { from: "accuser", rel: "accuses", to: "innocent" }],
    },
    {
      id: "PR", name: "Revenge", shape: "[avenger] seeks retribution against [culprit] for [wrong]",
      roles: [{ name: "avenger", kinds: ["person"] }, { name: "culprit", kinds: ["person", "creature"] }, { name: "wrong", kinds: ["event"] }, { name: "revenge", kinds: ["quest"] }],
      starts_from: "wrong", fits_when: [{ check: "has", arg: "caused" }],
      adds: [{ from: "culprit", rel: "caused", to: "wrong" }, { from: "avenger", rel: "gives", to: "revenge" }, { from: "revenge", rel: "defeat", to: "culprit" }],
    },
  ]);
  const crimes = normalizeAnnotations({
    cards: [{ id: "card:fire", kind: "event", label: "The fire" }, { id: "card:raid", kind: "event", label: "The raid" }],
    strings: [
      { id: "c1", from: "npc:gareth", to: "card:fire", rel: "caused" },
      { id: "c2", from: "enc:king", to: "card:raid", rel: "caused" },
    ],
  });
  const cg = deriveStoryGraph(input, crimes);

  it("puts whoever caused the crime in the culprit role, not the first person role", () => {
    const idea = ideasFor("card:fire", accusation, cg, input).find((i) => i.pattern.id === "PA")!;
    expect(idea.prefill).toEqual({ culprit: "npc:gareth" });
  });
  it("leaves out an idea whose own quest would defeat the main villain", () => {
    expect(ideasFor("card:raid", accusation, cg, input).map((i) => i.pattern.id)).toEqual(["PA"]);
    expect(ideasFor("card:fire", accusation, cg, input).map((i) => i.pattern.id)).toEqual(["PA", "PR"]);
  });
  it("never makes the main villain hand out a side quest", () => {
    const pact = (payoff: Record<string, unknown>) => normalizePatterns([{
      id: "PB", name: "Bargain", shape: "[patron] offers [deal]",
      roles: [{ name: "patron", kinds: ["person", "creature"] }, { name: "deal", kinds: ["quest"] }],
      starts_from: "patron", fits_when: [], adds: [], payoff,
    }]);
    expect(ideasFor("enc:king", pact({ quest: "deal", giver: "patron" }), cg, input)).toEqual([]);
    expect(ideasFor("enc:king", pact({ quest: "deal" }), cg, input)).toHaveLength(1);
  });
  it("makes a payoff with two targets a choice quest", () => {
    const choice = normalizePatterns([{
      id: "PC", name: "Impossible choice", shape: "[decider] can save [first] or [second]",
      roles: [{ name: "decider", kinds: ["person"] }, { name: "first", kinds: ["person"] }, { name: "second", kinds: ["person"] }, { name: "plea", kinds: ["quest"] }],
      starts_from: "decider", fits_when: [], adds: [],
      payoff: { quest: "plea", objective: "rescue", target: "first", or: "second", giver: "decider" },
    }]);
    const idea = ideasFor("npc:gareth", choice, cg, input)[0];
    const plan = planIdea(idea, { roles: { first: { card: "npc:cercie" }, second: { card: "npc:bjorn" }, plea: { name: "Plea" } }, text: {} }, cg, input);
    expect(plan.quests[0].complete_on).toBe("any");
    expect((plan.quests[0].steps as Array<{ npc_id: string }>).map((st) => st.npc_id)).toEqual(["cercie", "bjorn"]);
  });
  it("never puts an existing quest in the situation's own (payoff) quest role", () => {
    const love = normalizePatterns([{
      id: "PL", name: "Forbidden love", shape: "[lover] loves [beloved]; [lover] asks for [message]",
      roles: [{ name: "lover", kinds: ["person"] }, { name: "beloved", kinds: ["person"] }, { name: "message", kinds: ["quest"] }],
      starts_from: "lover", fits_when: [],
      adds: [{ from: "lover", rel: "loves", to: "beloved" }],
      payoff: { quest: "message", objective: "meet", target: "beloved", giver: "lover" },
    }]);
    const g = deriveStoryGraph(input, normalizeAnnotations({
      cards: [{ id: "card:errand", kind: "quest", label: "An errand" }],
      strings: [{ id: "g1", from: "npc:gareth", to: "card:errand", rel: "gives" }],
    }));
    const idea = ideasFor("npc:gareth", love, g, input)[0];
    expect(idea.prefill.message).toBeUndefined();
  });
});

describe("ideasFor", () => {
  it("reads the example patterns", () => {
    expect(patterns.map((p) => p.id)).toEqual(["P001", "P002", "P003", "P004", "P005", "P006", "P007"]);
  });
  it("matches each pattern's 'Fits when' to the right cards", () => {
    expect(ids("enc:king")).toEqual(expect.arrayContaining(["P001", "P004"]));
    expect(ids("npc:bjorn")).toEqual(["P002"]);
    expect(ids("card:theft")).toEqual(["P003", "P007"]);
    expect(ids("quest:skull")).toEqual(["P005"]);
    expect(ids("npc:cercie")).toEqual(["P006"]);
    expect(ids("item:skull")).toEqual([]);
  });
  it("prefills a role from a card already joined, and names the holes it closes", () => {
    const witness = ideasFor("npc:cercie", patterns, g, input)[0];
    expect(witness.prefill).toEqual({ villain: "enc:king" });
    expect(ideasFor("npc:bjorn", patterns, g, input)[0].closes.join(" ")).toMatch(/Unused hook/);
    expect(fillShape(witness.pattern.shape, { witness: "Cercie", villain: "The Orc King" })).toMatch(/^Cercie fears The Orc King and knows \[secret\]/);
  });
});

describe("planIdea", () => {
  it("frightened witness: a drawn secret, a real quest she gives", () => {
    const idea = ideasFor("npc:cercie", patterns, g, input)[0];
    const plan = planIdea(idea, { roles: { villain: { card: "enc:king" }, secret: { name: "The tunnel under the shrine" }, favor: { name: "Into the Tunnel" } }, text: { favor: "Find where the raiders came in." } }, g, input);
    expect(plan.cards).toEqual([{ id: "card:the_tunnel_under_the_shrine", kind: "secret", label: "The tunnel under the shrine", note: "What did they see?" }]);
    expect(plan.quests).toHaveLength(1);
    expect(plan.quests[0]).toMatchObject({ id: "into_the_tunnel", name: "Into the Tunnel", description: "Find where the raiders came in." });
    // Cercie gives it by standing on a cell tagged with it; her line opens with the description.
    expect(plan.quests[0].start_dialog).toBe("Find where the raiders came in.");
    expect(plan.placements).toContainEqual({ questId: "into_the_tunnel", npcId: "cercie", at: { mapId: "town", col: 1, row: 0 } });
    expect(plan.strings).toEqual([
      { from: "npc:cercie", to: "card:the_tunnel_under_the_shrine", rel: "knows" },
      // The giver stays tied to the quest on the board (the giver card is its own card).
      { from: "npc:cercie", to: "quest:into_the_tunnel", rel: "gives" },
    ]);
  });

  it("captive who knows: a rescue quest that meets the captive and unlocks the next", () => {
    const idea = ideasFor("npc:bjorn", patterns, g, input)[0];
    const plan = planIdea(idea, { roles: { villain: { card: "enc:king" }, "next quest": { card: "quest:skull" } }, text: {} }, g, input);
    const rescue = plan.quests[0];
    expect(rescue.name).toBe("[rescue]");
    expect(rescue.steps).toEqual([{ id: "rescue_meet_bjorn", name: "Find Bjorn", kind: "meet", npc_id: "bjorn" }]);
    expect(plan.questEdits).toHaveLength(1);
    expect(plan.questEdits[0].questId).toBe("skull");
    expect(plan.questEdits[0].edit({ id: "skull", requires: ["revenge"] }).requires).toEqual(["revenge", "rescue"]);
    expect(plan.strings).toContainEqual({ from: "npc:bjorn", to: "enc:king", rel: "captive of" });
    expect(plan.cards.map((c) => c.label)).toEqual(["[secret]"]);
  });

  it("one objective per quest: an existing quest with an objective doesn't get a second step", () => {
    const idea = ideasFor("npc:bjorn", patterns, g, input)[0];
    const plan = planIdea(idea, { roles: { villain: { card: "enc:king" }, rescue: { card: "quest:revenge" }, "next quest": { card: "quest:skull" } }, text: {} }, g, input);
    expect(plan.quests).toEqual([]);
    expect(plan.questEdits.map((e) => e.questId)).not.toContain("revenge");
    expect(plan.strings).toContainEqual({ from: "quest:revenge", to: "npc:bjorn", rel: "meet" });
  });

  it("lore tells the past: a real lore record, its tells-of string, and a place to read it", () => {
    const withInn: StoryInput = {
      ...input,
      maps: [
        { ...input.maps[0], grid: grid(4, 4, { "0,0": { quest: "skull" }, "1,0": { npc: "cercie" }, "2,0": { dungeon: "halls" }, "3,0": { link: { map_id: "inn", x: 0, y: 1 } } }) },
        {
          id: "inn", name: "Inn",
          grid: [
            [{ id: "wall", walkable: false }, { id: "shop_table_h_l", name: "Table", walkable: false }, { id: "shop_notice_board", walkable: false, npc: "olga" }],
            [{ id: "floor", walkable: true }, { id: "floor", walkable: true }, { id: "floor", walkable: true }],
          ],
        },
      ],
    };
    const g2 = deriveStoryGraph(withInn, drawn);
    const idea = ideasFor("card:theft", patterns, g2, withInn).find((i) => i.pattern.id === "P003")!;
    const plan = planIdea(idea, { roles: { lore: { name: "A Keeper's Letter" }, place: { card: "map:inn" } }, text: { lore: "They came at night." } }, g2, withInn);
    expect(plan.lore).toEqual([{ id: "a_keeper_s_letter", name: "A Keeper's Letter", tags: [], xp: 25, paragraphs: ["They came at night."] }]);
    expect(plan.strings).toEqual([{ from: "lore:a_keeper_s_letter", to: "card:theft", rel: "tells of" }]);
    // The notice board is taken (an NPC stands there), so the table carries it.
    expect(plan.placements).toEqual([{ loreId: "a_keeper_s_letter", mapId: "inn", spot: { col: 1, row: 0, tile: "Table" } }]);
  });

  it("puts lore found in a dungeon on the dungeon's lore list", () => {
    const idea = ideasFor("card:theft", patterns, g, input).find((i) => i.pattern.id === "P003")!;
    const plan = planIdea(idea, { roles: { lore: { name: "Scratched Note" }, place: { card: "dungeon:halls" } }, text: {} }, g, input);
    expect(plan.placements).toEqual([{ loreId: "scratched_note", dungeonId: "halls" }]);
  });

  it("mystery with a cause: the culprit caused it, the clue tells of it and points to them", () => {
    const idea = ideasFor("card:theft", patterns, g, input).find((i) => i.pattern.id === "P007")!;
    const plan = planIdea(idea, { roles: { culprit: { card: "enc:king" }, clue: { name: "A Burned Banner" } }, text: {} }, g, input);
    expect(plan.strings).toEqual(
      expect.arrayContaining([
        { from: "enc:king", to: "card:theft", rel: "caused" },
        { from: "card:a_burned_banner", to: "card:theft", rel: "tells of" },
        { from: "card:a_burned_banner", to: "enc:king", rel: "points to" },
      ]),
    );
  });

  it("gatekeeper giver: writes the locked line on the gated quest", () => {
    const idea = ideasFor("quest:skull", patterns, g, input)[0];
    const plan = planIdea(idea, { roles: { giver: { name: "Gareth" }, "earlier quest": { card: "quest:revenge" } }, text: { "locked line": "Not yet, friend." } }, g, input);
    const edit = plan.questEdits.find((e) => e.questId === "skull")!;
    expect(edit.edit({ id: "skull" }).locked_dialog).toBe("Not yet, friend.");
  });

  it("binds role tokens for fragment seeds", () => {
    expect(roleTokens(P("P001"), { villain: "The Orc King", "sacred thing": "the Crystal Skull", "holy place": "[holy place]" }, { town: "Willowbrook" })).toEqual({
      town: "Willowbrook",
      villain: "the Orc King",
      item: "the Crystal Skull",
    });
  });
});

describe("drawn strings to unplaced records", () => {
  it("gives unplaced lore its card instead of a broken string", () => {
    const withLore = { ...input, lore: [{ id: "letter", name: "Letter", paragraphs: ["x"] }] };
    const d = normalizeAnnotations({ cards: [{ id: "card:theft", kind: "event", label: "The theft" }], strings: [{ id: "s1", from: "lore:letter", to: "card:theft", rel: "tells of" }] });
    const g2 = deriveStoryGraph(withLore, d);
    const msgs = g2.checks.map((c) => c.message).join("\n");
    expect(msgs).not.toMatch(/no longer exists/);
    expect(msgs).toMatch(/Letter tells of The theft, but isn't placed anywhere/);
  });
});
