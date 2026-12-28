/**
 * Where people stand, for a "meet" goal. A beat only names the person;
 * their place is a cell of a map (`npc`), or a dungeon that holds them.
 * These let the beat's form show that place and change it.
 *
 * Pure: no storage, no React.
 */

import type { StoryInput } from "../story/derive";

type Rec = Record<string, unknown>;

export interface Place {
  map: string;
  col: number;
  row: number;
}

const gridOf = (m: Rec): Rec[][] => (Array.isArray(m.grid) ? (m.grid as Rec[][]) : []);

export function placesOf(npcId: string, maps: readonly Rec[]): Place[] {
  return maps.flatMap((m) => gridOf(m).flatMap((cells, row) => cells.flatMap((cell, col) => (cell?.npc === npcId ? [{ map: String(m.id), col, row }] : []))));
}

const HELD_AS = ["prisoner_npc", "sanctuary_npc", "trader_npc"];

/** The dungeon that holds or shelters them, when one does. */
export function dungeonOf(npcId: string, dungeons: readonly Rec[]): Rec | undefined {
  return dungeons.find((d) => HELD_AS.some((key) => d[key] === npcId));
}

/** What already uses a cell, so nobody can be put on it. */
const TAKEN: Array<[key: string, what: string]> = [
  ["npc", "someone stands there"],
  ["link", "it leads to another map"],
  ["dungeon", "it is a dungeon entrance"],
  ["encounter", "a fight is there"],
  ["spawn", "a monster lair is there"],
  ["item", "an item lies there"],
];

/** Why a person can't stand on a cell, or null when they can. */
export function blockedBecause(cell: Rec | undefined): string | null {
  if (!cell) return "there is no such cell";
  return TAKEN.find(([key]) => cell[key])?.[1] ?? null;
}

const editCell = (m: Rec, at: Place, fn: (cell: Rec) => Rec): Rec =>
  m.id !== at.map ? m : { ...m, grid: gridOf(m).map((cells, r) => (r === at.row ? cells.map((c, i) => (i === at.col ? fn(c) : c)) : cells)) };

/**
 * Take someone who stands in one place off it, with the beat they give
 * there (the cell's `quest`). Someone who stands in several (a generic
 * villager) stays where they are.
 */
export function lifted(maps: readonly Rec[], npcId: string): { maps: Rec[]; quest?: string } {
  const now = placesOf(npcId, maps);
  if (now.length !== 1) return { maps: [...maps] };
  const [from] = now;
  const quest = gridOf(maps.find((m) => m.id === from.map) as Rec)[from.row][from.col].quest;
  return {
    maps: maps.map((m) => editCell(m, from, ({ npc: _n, quest: _q, ...cell }) => cell)),
    ...(typeof quest === "string" && quest ? { quest } : {}),
  };
}

/** Put a person on a free cell: they move there, or get one more place (see {@link lifted}). */
export function withPersonAt(maps: readonly Rec[], npcId: string, to: Place): Rec[] {
  const target = gridOf(maps.find((m) => m.id === to.map) ?? {})[to.row]?.[to.col];
  if (blockedBecause(target)) return [...maps];
  const { maps: rest, quest } = lifted(maps, npcId);
  return rest.map((m) => editCell(m, to, (cell) => ({ ...cell, npc: npcId, ...(quest ? { quest } : {}) })));
}

/** Where everyone who has a place is, in a few words for a picker: "in Dale", "in 3 places", "in the dungeon Old Hall". */
export function whereabouts(maps: readonly Rec[], dungeons: readonly Rec[] = []): Map<string, string> {
  const at = new Map<string, string[]>();
  for (const m of maps) for (const cells of gridOf(m)) for (const cell of cells) {
    const id = cell?.npc;
    if (typeof id === "string" && id) at.set(id, [...(at.get(id) ?? []), String(m.name || m.id)]);
  }
  const out = new Map([...at].map(([id, names]) => [id, names.length > 1 ? `in ${names.length} places` : `in ${names[0]}`]));
  for (const d of dungeons) for (const key of HELD_AS) {
    const id = d[key];
    if (typeof id === "string" && id && !out.has(id)) out.set(id, `in the dungeon ${String(d.name || d.id)}`);
  }
  return out;
}

/** What's wrong with where a "meet" goal's person is, or null. */
export function meetPlaceProblem(step: Rec, input: StoryInput): string | null {
  const id = typeof step.npc_id === "string" ? step.npc_id : "";
  const person = input.npcs.find((n) => n.id === id);
  if (step.kind !== "meet" || !person || dungeonOf(id, input.dungeons)) return null;
  const name = String(person.name || id);
  const mapName = (mapId: unknown) => String(input.maps.find((m) => m.id === mapId)?.name || mapId);
  const at = placesOf(id, input.maps);
  if (!at.length) return `${name} isn't placed on any map yet.`;
  if (step.map_id && !at.some((p) => p.map === step.map_id)) return `The party should meet ${name} in ${mapName(step.map_id)}, but they stand in ${mapName(at[0].map)}.`;
  return null;
}
