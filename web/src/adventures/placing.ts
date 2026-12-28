/**
 * Where people stand, for a "meet" goal. Home is a cell of a map
 * (`npc`) or a dungeon that holds them. A beat may give them a spot of
 * its own, where they stand while the adventure runs (the step's
 * `map_id`, `col`, `row`; the game's side is play/adventurePlaces.ts).
 *
 * Pure: no storage, no React.
 */

import { spotOf } from "../play/adventurePlaces";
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

/** The cell under a click on a picture of a map, whatever size the
 *  picture is shown at (the dialog stretches it to its own width). */
export function cellAt(click: { x: number; y: number }, box: { left: number; top: number; width: number; height: number }, cols: number, rows: number): { col: number; row: number } {
  const at = (offset: number, size: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor((offset / size) * count)));
  return { col: at(click.x - box.left, box.width, cols), row: at(click.y - box.top, box.height, rows) };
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

/** A "meet" step whose person stands at a spot while the adventure runs, or at home again (null). */
export function withSpot(step: Rec, at: Place | null): Rec {
  const { col: _c, row: _r, map_id: _m, location_kind: _l, ...rest } = step;
  return at ? { ...rest, location_kind: "map", map_id: at.map, col: at.col, row: at.row } : rest;
}

/** What's wrong with where a "meet" goal's person is, or null. */
export function meetPlaceProblem(step: Rec, input: StoryInput): string | null {
  const id = typeof step.npc_id === "string" ? step.npc_id : "";
  const person = input.npcs.find((n) => n.id === id);
  if (step.kind !== "meet" || !person || dungeonOf(id, input.dungeons)) return null;
  const name = String(person.name || id);
  const mapName = (mapId: unknown) => String(input.maps.find((m) => m.id === mapId)?.name || mapId);
  const spot = spotOf(step);
  if (spot) {
    const cell = gridOf(input.maps.find((m) => m.id === spot.map) ?? {})[spot.row]?.[spot.col];
    const blocked = cell?.npc === id ? null : blockedBecause(cell);
    return blocked ? `${name} can't stand at (${spot.col}, ${spot.row}) in ${mapName(spot.map)}: ${blocked}.` : null;
  }
  const at = placesOf(id, input.maps);
  if (!at.length) return `${name} isn't on any map: choose where they stand in this adventure.`;
  if (step.map_id && !at.some((p) => p.map === step.map_id)) return `The party should meet ${name} in ${mapName(step.map_id)}, but they live in ${mapName(at[0].map)}: choose where they stand in this adventure.`;
  return null;
}
