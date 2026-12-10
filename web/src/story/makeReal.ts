/**
 * "Make it real": turn a card drawn on the Story Board into a game
 * record, so the story sketched on the board becomes something to
 * build on. The drawn card is replaced by the real one — every string
 * on it moves over — and the record lands in the module's draft:
 *
 *   person   → an NPC (not placed yet; its note becomes its history)
 *   item     → a quest item
 *   lore     → a lore piece (its note becomes the first paragraph)
 *   creature → an encounter (monsters to add)
 *   dungeon  → a dungeon with one level, editor defaults
 *   place    → a blank map, filled with the module's first tile
 *
 * Events, secrets, factions and powers have no record of their own:
 * the game carries them through lore, people and places that "tell
 * of" them (their writing prompt makes one). Pure.
 */

import type { DrawnCard, StoryAnnotations, StoryInput, StoryNodeKind } from "./derive";

type Rec = Record<string, unknown>;
export type RealModel = "npcs" | "items" | "lore" | "encounters" | "dungeons" | "maps";

export const REAL_KINDS: Partial<Record<StoryNodeKind, { model: RealModel; prefix: string; what: string }>> = {
  person: { model: "npcs", prefix: "npc", what: "an NPC" },
  item: { model: "items", prefix: "item", what: "a quest item" },
  lore: { model: "lore", prefix: "lore", what: "a lore piece" },
  creature: { model: "encounters", prefix: "enc", what: "an encounter" },
  dungeon: { model: "dungeons", prefix: "dungeon", what: "a dungeon" },
  place: { model: "maps", prefix: "map", what: "a blank map" },
};

export interface RealPlan {
  model: RealModel;
  record: Rec;
  /** The board card id the record shows as (npc:…, map:…). */
  cardId: string;
  /** story.json with the drawn card replaced by the real one. */
  story: StoryAnnotations;
  /** What's left to do, for the writer. */
  next: string;
}

const slug = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "record";
const MAP_W = 24;
const MAP_H = 18;

/** Records of `model` already in the module (merged view). */
function taken(model: RealModel, input: StoryInput): Set<string> {
  const list = (input as unknown as Record<string, Rec[]>)[model] ?? [];
  return new Set(list.map((r) => String(r.id ?? "")));
}

export function planMakeReal(card: DrawnCard, story: StoryAnnotations, input: StoryInput, tile?: Rec): RealPlan {
  const kind = REAL_KINDS[card.kind];
  if (!kind) throw new Error(`A ${card.kind} has no game record of its own — write a lore piece that tells of it instead.`);
  const used = taken(kind.model, input);
  let id = slug(card.label);
  for (let i = 2; used.has(id); i++) id = `${slug(card.label)}_${i}`;
  const note = card.note?.trim() ?? "";
  const name = card.label;
  let record: Rec;
  let next: string;
  switch (kind.model) {
    case "npcs":
      record = { id, name, sprite: "", personal_history: note, dialogs: [] };
      next = `Pick ${name}'s sprite and place them on a map (Map Editor, a cell's NPC field).`;
      break;
    case "items":
      record = {
        id, name, category: "quest_items", item_type: "quest_item", quest_item: true, icon: "key",
        description: note, party_can_equip: false, character_can_equip: false,
      };
      next = `Give ${name} an icon, then put it where the party finds it (a quest's "find" objective, or a map cell).`;
      break;
    case "lore":
      record = { id, name, tags: [], xp: 25, paragraphs: note ? [note] : [] };
      next = `Write ${name}'s text (its writing prompt), then place it on a map object or a book so the party can read it.`;
      break;
    case "encounters":
      record = { id, name, description: note, area: "", theme: "", tags: [], level: 1, weight: 1, monster_party_tile: "", monsters: [], custom_map: "", darkness: false };
      next = `Add ${name}'s monsters in the Encounters editor, then send the party to it (a quest's "defeat" objective or a map cell).`;
      break;
    case "dungeons":
      record = {
        id, name, description: note, tags: [], style: "dungeon", difficulty: "normal", size: { width: 16, height: 16 },
        torch_density: 0.1, locked_doors: 0.1, doors: 0.1, pits: 0.1, pit_falls: true, traps: 0.35, objects: 0.25,
        floor_variety: 0, wall_decor: 0.25, loot: { chest_item: "treasure_chest", chest_frequency: 0.25 },
        bottom_exit: "opening", vault_key: "iron_key", levels: [{ id: `${id}_l1`, name: "Level 1", depth: 1 }],
      };
      next = `Tune ${name} in the Dungeons editor, then put its entrance on a map (a cell's Dungeon field).`;
      break;
    case "maps": {
      const cell = tile ? { ...tile } : { id: "grass", name: "Grass", walkable: true, sprite: "map/grass.png" };
      record = { id, name, description: note, tags: [], width: MAP_W, height: MAP_H, grid: Array.from({ length: MAP_H }, () => Array.from({ length: MAP_W }, () => ({ ...cell }))) };
      next = `Paint ${name} in the Map Editor and link it from a map the party can reach.`;
      break;
    }
  }
  const cardId = `${kind.prefix}:${id}`;
  const swap = (x: string) => (x === card.id ? cardId : x);
  const swapKey = (k: string) => k.split(card.id).join(cardId);
  const nextStory: StoryAnnotations = {
    ...story,
    cards: story.cards.filter((c) => c.id !== card.id),
    strings: story.strings.map((s) => ({ ...s, from: swap(s.from), to: swap(s.to) })),
    ...(story.written ? { written: story.written.map(swapKey) } : {}),
    ...(story.dismissed ? { dismissed: story.dismissed.map(swapKey) } : {}),
    // Keep it on the board until it's built into the game.
    pins: [...(story.pins ?? []).filter((x) => x !== cardId), cardId],
  };
  return { model: kind.model, record, cardId, story: nextStory, next };
}
