import { describe, expect, it } from "vitest";
import { deriveStoryGraph, normalizeAnnotations, type StoryInput } from "./derive";
import { isDone, planTextWrite, promptsFor, promptsToMarkdown, promptToText, writingPrompts } from "./prompts";

const grid = (w: number, h: number, put: Record<string, Record<string, unknown>>) =>
  Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => ({ id: "g", sprite: "x.png", ...(put[`${c},${r}`] ?? {}) })));

const input: StoryInput = {
  start: { map_id: "town", col: 0, row: 0 },
  maps: [
    {
      id: "town",
      name: "Willowbrook",
      grid: grid(5, 2, { "0,0": { quest: "skull" }, "1,0": { npc: "bjorn" }, "2,0": { npc: "cercie" }, "3,0": { lore: "watcher" }, "4,0": { npc: "frida" } }),
    },
  ],
  npcs: [
    { id: "bjorn", name: "Bjorn", sprite: "person/person_male_musician_lute.png", personal_history: "A half-elf who survived by playing for the Orc King" },
    { id: "cercie", name: "Cercie", sprite: "person/person_female_villager_normal.png" },
    { id: "frida", name: "Frida", sprite: "person/person_female_villager_normal.png", personal_history: "Fled the Orc King's raids." },
  ],
  quests: [
    { id: "revenge", name: "Revenge", main_quest: true, start_triggers: [{ kind: "game_start" }], steps: [{ kind: "kill", encounter_id: "king" }] },
    { id: "skull", name: "The Skull", quest_giver: { npc_name: "Gareth", start_dialog: "Find the Crystal Skull." }, steps: [{ kind: "retrieve", item_id: "skull" }, { kind: "kill", encounter_id: "dead" }] },
  ],
  items: [{ id: "skull", name: "Crystal Skull", item_type: "quest_item" }],
  encounters: [
    { id: "king", name: "The Orc King" },
    { id: "dead", name: "Restless Dead" },
  ],
  spawns: [],
  dungeons: [],
  lore: [{ id: "watcher", name: "The Watcher", paragraphs: ["The shrine kept the Crystal Skull."] }],
};
const drawn = normalizeAnnotations({
  cards: [
    { id: "card:theft", kind: "event", label: "The Theft", note: "Someone took it from the shrine." },
    { id: "card:blight", kind: "event", label: "The Blight" },
  ],
  strings: [
    { id: "s1", from: "npc:bjorn", to: "enc:king", rel: "fears" },
    { id: "s2", from: "lore:watcher", to: "card:theft", rel: "tells of" },
    { id: "s3", from: "card:theft", to: "item:skull", rel: "took" },
    { id: "s4", from: "card:theft", to: "enc:dead", rel: "caused" },
    { id: "s5", from: "card:blight", to: "quest:skull", rel: "caused" },
    { id: "s6", from: "npc:cercie", to: "npc:frida", rel: "knows" },
    { id: "s7", from: "npc:bjorn", to: "npc:cercie", rel: "mentions" },
  ],
});
const g = deriveStoryGraph(input, drawn);
const ps = writingPrompts(input, g, drawn);
const byId = (id: string) => ps.find((p) => p.id === id);

describe("writingPrompts", () => {
  it("asks a person end to say it, with context", () => {
    const p = byId("string:s1")!;
    expect(p.task).toBe("Write what Bjorn says that lets the party learn that Bjorn fears The Orc King.");
    expect(p.lands).toBe("Bjorn's dialog");
    expect(p.cards[0].facts[0]).toBe("A half-elf who survived by playing for the Orc King.");
    expect(p.cards[0].facts).toContain("Found in Willowbrook.");
  });

  it("marks a string written when the writing already names the other card", () => {
    expect(byId("string:s1")!.written?.where).toBe("Bjorn's history");
    expect(byId("string:s6")!.written).toBeUndefined();
  });

  it("asks an existing teller to add to its text", () => {
    expect(byId("string:s2")!.task).toBe("Add to “The Watcher” so it tells of The Theft.");
  });

  it("writes a drawn card's facts where the game tells of it", () => {
    const took = byId("string:s3:lore:watcher")!;
    expect(took.task).toBe("Add to The Watcher that The Theft took Crystal Skull.");
    expect(took.written?.quote).toContain("Crystal Skull");
    expect(isDone(took)).toBe(true);
    expect(byId("string:s4:lore:watcher")!.written).toBeUndefined();
  });

  it("folds an untold card's strings into the card's own prompt", () => {
    expect(ps.some((p) => p.id.startsWith("string:s5"))).toBe(false);
    const card = byId("card:card:blight")!;
    expect(card.task).toMatch(/^Write a lore piece .* tells of The Blight/);
    expect(card.cards[0].facts.join(" ")).toContain("The Blight caused The Skull");
  });

  it("skips bare mentions", () => {
    expect(ps.some((p) => p.id === "string:s7")).toBe(false);
  });

  it("honors strings marked written on the board", () => {
    const marked = writingPrompts(input, g, { ...drawn, written: ["string:s6"] });
    expect(isDone(marked.find((p) => p.id === "string:s6")!)).toBe(true);
  });

  it("finds a card's prompts and exports open ones as Markdown", () => {
    expect(promptsFor("npc:frida", ps).map((p) => p.id)).toEqual(["string:s6", "card:npc:frida"]);
    const md = promptsToMarkdown(ps, "Test");
    expect(md).toContain("# Writing prompts — Test");
    expect(md).toContain("Cercie knows Frida");
    expect(md).not.toContain("Bjorn fears The Orc King");
    expect(promptToText(byId("string:s6")!)).toContain("Goes in: Cercie's dialog");
  });
});

describe("entering text", () => {
  it("gives each prompt the record its text goes in", () => {
    expect(byId("string:s1")!.target).toEqual({ kind: "npc_dialog", npcId: "bjorn", title: "The Orc King" });
    expect(byId("string:s2")!.target).toEqual({ kind: "lore_add", loreId: "watcher" });
    expect(byId("card:card:blight")!.target).toEqual({ kind: "new_lore", name: "The Blight", tellsOf: ["card:blight"] });
  });

  it("adds a dialog with a fresh id", () => {
    const w = planTextWrite({ kind: "npc_dialog", npcId: "bjorn", title: "The Orc King" }, "  He took my lute.  ");
    const [bjorn] = w.edit([{ id: "bjorn", dialogs: [{ id: "dialog_1", title: "Hi", text: "Hey" }] }]);
    expect(bjorn.dialogs).toEqual([
      { id: "dialog_1", title: "Hi", text: "Hey" },
      { id: "dialog_2", title: "The Orc King", text: "He took my lute." },
    ]);
  });

  it("appends to a giver's start or end dialog and to descriptions", () => {
    const q = { id: "skull", description: "Find it.", quest_giver: { npc_name: "Gareth", start_dialog: "Help!", end_dialog: "Thanks." } };
    const end = planTextWrite({ kind: "giver_dialog", questId: "skull" }, "The King took it.", { giver: "end" }).edit([q])[0];
    expect((end.quest_giver as Record<string, string>).end_dialog).toBe("Thanks. The King took it.");
    expect((end.quest_giver as Record<string, string>).start_dialog).toBe("Help!");
    expect(planTextWrite({ kind: "quest_description", questId: "skull" }, "Hurry.").edit([q])[0].description).toBe("Find it. Hurry.");
  });

  it("adds lore paragraphs, split on blank lines", () => {
    const w = planTextWrite({ kind: "lore_add", loreId: "watcher" }, "One.\n\nTwo.");
    expect(w.edit([{ id: "watcher", paragraphs: ["Zero."] }])[0].paragraphs).toEqual(["Zero.", "One.", "Two."]);
  });

  it("creates new lore that tells of its cards", () => {
    const w = planTextWrite({ kind: "new_lore", name: "The Blight", tellsOf: ["card:blight"], placeOn: "town" }, "Crops died.", { loreIds: ["the_blight"] });
    expect(w.newLore).toEqual({ id: "the_blight_2", placeOn: "town" });
    expect(w.edit([])).toEqual([{ id: "the_blight_2", name: "The Blight", tags: [], xp: 25, paragraphs: ["Crops died."] }]);
    expect(w.strings).toEqual([{ from: "lore:the_blight_2", to: "card:blight", rel: "tells of" }]);
  });

  it("refuses empty text and missing records", () => {
    expect(() => planTextWrite({ kind: "lore_add", loreId: "x" }, "  ")).toThrow();
    expect(() => planTextWrite({ kind: "lore_add", loreId: "x" }, "Hi").edit([])).toThrow(/No lore record "x"/);
  });
});
