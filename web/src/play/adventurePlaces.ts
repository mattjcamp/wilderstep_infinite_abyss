/**
 * Where an adventure's people stand while it runs. A "meet" or "free"
 * step may carry a cell (`map_id`, `col`, `row`) or a dungeon floor
 * (`dungeon_id`, `dungeon_level`): from the adventure's first beat taken
 * until its end, the person stands there instead of at home. The
 * module's maps never change, so they are back home once it is over.
 * On a "free" step they are a prisoner there, until the party frees them.
 *
 * Pure, and works on the catalog's raw quest records.
 */

import { floorMapId } from "../sim/dungeon/dungeonLevelToMap";
import { isWanderDestination } from "../sim/npcWander";
import type { SimGrid } from "../sim/types";
import { standingCell } from "./dungeonItems";

type Rec = Record<string, unknown>;
const list = (v: unknown): Rec[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Rec[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export interface Spot {
  map: string;
  col: number;
  row: number;
  /** On a generated floor (`map` is its mounted id): the cell is only
   *  known once the floor is, so `col` and `row` are -1. */
  floor?: { dungeon: string; level: number };
  /** Held prisoner here. */
  captive?: boolean;
}

/** Steps about a person: the party talks to them, or sets them free. */
export const aboutPerson = (kind: unknown): boolean => kind === "meet" || kind === "free";

/** The spot a "meet" or "free" step puts its person on, or null for "wherever they live". */
export function spotOf(step: Rec): Spot | null {
  const cell = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
  if (!aboutPerson(step.kind) || !str(step.npc_id)) return null;
  const captive = step.kind === "free" ? { captive: true } : {};
  const dungeon = str(step.dungeon_id);
  if (dungeon) {
    const level = step.dungeon_level;
    return cell(level) && level !== 0 ? { map: floorMapId(dungeon, (level as number) - 1), col: -1, row: -1, floor: { dungeon, level: level as number }, ...captive } : null;
  }
  return str(step.map_id) && cell(step.col) && cell(step.row) ? { map: str(step.map_id), col: step.col as number, row: step.row as number, ...captive } : null;
}

/** The save's mark for someone set free: where they were held, and who. */
export const freedKey = (place: string, npcId: string): string => `${place}:${npcId}`;

/** Has the party set this person free? With no `place` (a dungeon or map
 *  id) wherever they were held counts. */
export function isFreed(freed: readonly string[] | undefined, npcId: string, place = ""): boolean {
  return (freed ?? []).some((k) => (place ? k === freedKey(place, npcId) : k.endsWith(`:${npcId}`)));
}

export interface QuestsTaken {
  acceptedQuests?: readonly string[];
  turnedInQuests?: readonly string[];
  /** Prisoners set free ({@link freedKey}). */
  rescuedPrisoners?: readonly string[];
}

/** Over: nothing open, and its last beat or every beat is done. */
function isOver(beats: readonly Rec[], accepted: ReadonlySet<string>, turnedIn: ReadonlySet<string>): boolean {
  const done = beats.filter((b) => turnedIn.has(str(b.id)));
  const open = beats.some((b) => accepted.has(str(b.id)) && !turnedIn.has(str(b.id)));
  return !open && (done.length === beats.length || done.some((b) => b.main_quest === true));
}

/** Is the adventure this beat belongs to over? Its people are then
 *  themselves again: at home, with only their own dialog. */
export function adventureOver(quests: readonly unknown[], beatId: string, taken: QuestsTaken): boolean {
  const all = list(quests);
  const beat = all.find((q) => q.id === beatId);
  if (!beat) return true;
  const beats = str(beat.adventure_id) ? all.filter((q) => q.adventure_id === beat.adventure_id) : [beat];
  return isOver(beats, new Set(taken.acceptedQuests), new Set(taken.turnedInQuests));
}

/**
 * Who stands where because of a running adventure: npc id → spot. When
 * an adventure has several spots for someone, the goal under way wins,
 * then the last one done, then the first to come. When two adventures
 * want the same person, the one that started first has them. A prisoner
 * who has been set free is no longer held: they go home.
 */
export function adventurePlaces(quests: readonly unknown[], taken: QuestsTaken): Map<string, Spot> {
  const order = new Map((taken.acceptedQuests ?? []).map((id, i) => [id, i]));
  const turnedIn = new Set(taken.turnedInQuests ?? []);
  const adventures = new Map<string, Rec[]>();
  for (const q of list(quests)) {
    const id = str(q.adventure_id) || str(q.id);
    adventures.set(id, [...(adventures.get(id) ?? []), q]);
  }
  const at = (b: Rec) => order.get(str(b.id));
  const running = [...adventures.values()]
    .map((beats) => ({ beats, started: Math.min(...beats.map((b) => at(b) ?? Infinity)) }))
    .filter(({ beats, started }) => started < Infinity && !isOver(beats, new Set(order.keys()), turnedIn))
    .sort((a, b) => a.started - b.started);

  const out = new Map<string, Spot>();
  for (const { beats } of running) {
    const best = new Map<string, { spot: Spot | null; rank: number }>();
    beats.forEach((b, i) => {
      const n = at(b);
      const rank = n === undefined ? -1 - i : turnedIn.has(str(b.id)) ? n : 1e6 + n;
      for (const s of list(b.steps)) {
        const spot = spotOf(s);
        const npc = str(s.npc_id);
        if (!spot || out.has(npc) || rank <= (best.get(npc)?.rank ?? -Infinity)) continue;
        const free = spot.captive && isFreed(taken.rescuedPrisoners, npc, spot.floor?.dungeon ?? spot.map);
        best.set(npc, { spot: free ? null : spot, rank });
      }
    });
    for (const [npc, { spot }] of best) if (spot) out.set(npc, spot);
  }
  return out;
}

/** How many cells of the module's maps each person stands on. */
export function homesOf(maps: ReadonlyArray<{ grid?: ReadonlyArray<ReadonlyArray<unknown>> }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of maps) for (const row of m.grid ?? []) for (const cell of row ?? []) {
    const id = str((cell as Rec | null)?.npc);
    if (id) out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

/** The free cell nearest to a spot (the spot itself when it is free). */
export function freeCellNear(grid: SimGrid, at: { col: number; row: number }, taken: (col: number, row: number) => boolean = () => false): { col: number; row: number } | null {
  for (let d = 0; d <= 4; d++) {
    for (let row = at.row - d; row <= at.row + d; row++) {
      for (let col = at.col - d; col <= at.col + d; col++) {
        if (Math.max(Math.abs(col - at.col), Math.abs(row - at.row)) !== d) continue;
        if (isWanderDestination(grid[row]?.[col]) && !taken(col, row)) return { col, row };
      }
    }
  }
  return null;
}

/** The cell of an open map or floor someone's spot comes down to. */
export const cellFor = (grid: SimGrid, spot: Spot): { col: number; row: number } | null => (spot.floor ? standingCell(grid) : freeCellNear(grid, spot));

/**
 * Stand an adventure's people on a map that is about to open: those it
 * put elsewhere leave their home cell, those it put here take their
 * spot, with the quest they give (`givenBy`), unless they are held
 * prisoner. Someone who stands in
 * several places, like a generic villager, also keeps those. Changes
 * `grid`, which must be the game's own copy.
 */
export function standInPlaces(grid: SimGrid, mapId: string, places: ReadonlyMap<string, Spot>, homes: ReadonlyMap<string, number>, givenBy: ReadonlyMap<string, string>): void {
  for (const row of grid) for (const cell of row ?? []) {
    const c = cell as { npc?: string; quest?: string } | null;
    if (c?.npc && places.has(c.npc) && homes.get(c.npc) === 1) {
      c.npc = "";
      c.quest = "";
    }
  }
  for (const [npc, spot] of places) {
    if (spot.map !== mapId) continue;
    // The dungeon's own prisoner or trader is already there.
    if (spot.floor && grid.some((row) => row?.some((c) => (c as { npc?: string } | null)?.npc === npc))) continue;
    const at = cellFor(grid, spot);
    if (!at) continue;
    const cell = grid[at.row][at.col] as unknown as Rec;
    cell.npc = npc;
    if (givenBy.has(npc) && !spot.captive) cell.quest = givenBy.get(npc);
  }
}

/** The quest each person gives: npc id → quest id, from the cells of the maps. */
export function questsGiven(maps: ReadonlyArray<{ grid?: ReadonlyArray<ReadonlyArray<unknown>> }>): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of maps) for (const row of m.grid ?? []) for (const cell of row ?? []) {
    const c = cell as Rec | null;
    if (str(c?.npc) && str(c?.quest) && !out.has(str(c?.npc))) out.set(str(c?.npc), str(c?.quest));
  }
  return out;
}
