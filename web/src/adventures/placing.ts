/**
 * Exact spots on maps, for everything a beat puts somewhere: the cell a
 * goal is about, where its fights start, where a reward sends the party.
 * editor/SpotPicker.tsx is the one dialog that chooses them.
 *
 * Where people stand, for a "meet" or "free" goal. Home is a cell of a
 * map (`npc`) or a dungeon that holds them. A beat may give them a spot
 * of its own, where they stand while the adventure runs (the step's
 * `map_id`, `col`, `row`, or `dungeon_id`, `dungeon_level`; the game's side is play/adventurePlaces.ts).
 *
 * Pure: no storage, no React.
 */

import { aboutPerson, spotOf } from "../play/adventurePlaces";
import { slug } from "./beats";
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

/** The dungeon a goal's person is in already: its prisoner for a "free"
 *  goal, anyone who lives there for a "meet" one. */
export function dungeonFor(step: Rec, dungeons: readonly Rec[]): Rec | undefined {
  return step.kind === "free" ? dungeons.find((d) => d.prisoner_npc && d.prisoner_npc === step.npc_id) : dungeonOf(String(step.npc_id ?? ""), dungeons);
}

/** The cell under a click on a picture of a map, whatever size the
 *  picture is shown at (the dialog stretches it to its own width). */
export function cellAt(click: { x: number; y: number }, box: { left: number; top: number; width: number; height: number }, cols: number, rows: number): { col: number; row: number } {
  const at = (offset: number, size: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor((offset / size) * count)));
  return { col: at(click.x - box.left, box.width, cols), row: at(click.y - box.top, box.height, rows) };
}

/** What a spot is for; each use rules out different cells. */
export type SpotUse = "person" | "fight" | "item" | "reach" | "arrive" | "tile" | "lore";

const WHAT: Record<string, string> = {
  npc: "someone stands there",
  link: "it leads to another map",
  dungeon: "it is a dungeon entrance",
  encounter: "a fight is there",
  spawn: "a monster lair is there",
  item: "an item lies there",
  counter: "a counter is there",
  quest: "a beat starts there",
  lore: "there is something else to read there",
  board: "a notice board is there",
};
const TAKEN_FOR: Record<SpotUse, string[]> = {
  person: ["npc", "link", "dungeon", "encounter", "spawn", "item"],
  // The cells the game skips when it places a fight (MapSimulation.collectQuestPlacementCells).
  fight: ["npc", "link", "dungeon", "encounter", "spawn", "counter", "quest"],
  item: ["npc", "link", "dungeon", "encounter", "spawn", "item", "counter"],
  reach: ["npc", "link", "dungeon", "counter"],
  arrive: ["npc", "link", "dungeon", "encounter", "spawn", "counter"],
  tile: [],
  // The party bumps into it to read (MapSimulation), so anything else to bump wins.
  lore: ["npc", "link", "dungeon", "encounter", "spawn", "item", "counter", "quest", "lore", "board"],
};

/** Why a cell can't be used, or null when it can. */
export function blockedBecause(cell: Rec | undefined, use: SpotUse = "person"): string | null {
  if (!cell) return "there is no such cell";
  if (use !== "tile" && use !== "lore" && cell.walkable === false) return "nobody can walk there";
  const taken = TAKEN_FOR[use].find((key) => cell[key]);
  return taken ? WHAT[taken] : null;
}

/** A cell of a map, or undefined outside it. */
export function cellOf(maps: readonly Rec[], at: Place): Rec | undefined {
  return gridOf(maps.find((m) => m.id === at.map) ?? {})[at.row]?.[at.col];
}

/** Why a spot can't be used, reading the whole world. */
export function spotBlocked(maps: readonly Rec[], at: Place, use: SpotUse): string | null {
  const blocked = blockedBecause(cellOf(maps, at), use);
  if (!blocked && use === "lore" && ![[0, 1], [1, 0], [0, -1], [-1, 0]].some(([dc, dr]) => {
    const near = cellOf(maps, { ...at, col: at.col + dc, row: at.row + dr });
    return near && near.walkable !== false && !near.npc;
  })) return "the party can't get next to it";
  if (blocked || use !== "reach") return blocked;
  // Only walking onto the cell counts, not arriving on it.
  const arrivesHere = maps.some((m) => gridOf(m).some((cells) => cells.some((c) => {
    const link = c?.link as Rec | null | undefined;
    return link?.map_id === at.map && link.x === at.col && link.y === at.row;
  })));
  return arrivesHere ? "the party arrives on that cell, and only walking onto it counts" : null;
}

/** How a goal's place is used, or null when it has none ("meet" people have PersonPlace). */
export function goalSpotUse(kind: unknown): SpotUse | null {
  return kind === "kill" ? "fight" : kind === "retrieve" ? "item" : kind === "discover" ? "reach" : null;
}

/** A floor of a dungeon. Its layout is generated, so there is no cell to choose. */
export interface Floor {
  dungeon: string;
  /** 1 = the entrance floor. */
  level: number;
}

export const floorsOf = (dungeon: Rec | undefined): Rec[] => (Array.isArray(dungeon?.levels) ? (dungeon.levels as Rec[]) : []);

/** "Level 3, the bottom floor". */
export function floorName(dungeon: Rec | undefined, level: number): string {
  const floors = floorsOf(dungeon);
  const name = String(floors[level - 1]?.name || `Floor ${level}`);
  return level === floors.length ? `${name}, the bottom floor` : level === 1 ? `${name}, the entrance floor` : name;
}

/** What can wait on a dungeon floor. */
export const canUseFloors = (use: SpotUse | null) => use === "fight" || use === "item" || use === "person";

/** The dungeon floor a fight or an item is on, or null. Level 0 = none chosen yet. */
export function goalFloor(step: Rec): Floor | null {
  if (!canUseFloors(goalSpotUse(step.kind)) || typeof step.dungeon_id !== "string" || !step.dungeon_id) return null;
  return { dungeon: step.dungeon_id, level: typeof step.dungeon_level === "number" ? step.dungeon_level : 0 };
}

/** A goal on a dungeon floor. */
export function withGoalFloor(step: Rec, { dungeon, level }: Floor): Rec {
  return { ...withGoalSpots(step, "", []), location_kind: "dungeon", dungeon_id: dungeon, ...(level ? { dungeon_level: level } : {}) };
}

/** The exact cells a goal names: several for a fight, else one or none. */
export function goalSpots(step: Rec): Place[] {
  const map = typeof step.map_id === "string" ? step.map_id : "";
  if (!map) return [];
  if (step.kind === "kill") return (Array.isArray(step.positions) ? (step.positions as Rec[]) : []).map((p) => ({ map, col: Number(p.col), row: Number(p.row) }));
  const params = (step.params ?? {}) as Rec;
  const col = step.col ?? params.col;
  const row = step.row ?? params.row;
  return typeof col === "number" && typeof row === "number" ? [{ map, col, row }] : [];
}

/** A goal on these cells of a map. No map = no place at all. */
export function withGoalSpots(step: Rec, map: string, cells: ReadonlyArray<{ col: number; row: number }>): Rec {
  const { col: _c, row: _r, positions: _p, map_id: _m, location_kind: _l, dungeon_id: _d, dungeon_level: _v, ...rest } = step;
  if (!map) return rest;
  const placed: Rec = { ...rest, location_kind: "map", map_id: map };
  if (!cells.length) return placed;
  return step.kind === "kill" ? { ...placed, positions: cells.map(({ col, row }) => ({ col, row })) } : { ...placed, col: cells[0].col, row: cells[0].row };
}

/** What's wrong with where a goal takes place, or null. */
export function goalPlaceProblem(step: Rec, maps: readonly Rec[], dungeons: readonly Rec[] = []): string | null {
  const use = goalSpotUse(step.kind);
  if (!use) return null;
  const floor = goalFloor(step);
  if (floor) {
    return floorProblem(floor, dungeons);
  }
  const map = maps.find((m) => m.id === step.map_id);
  const spots = goalSpots(step);
  if (use !== "fight" && !spots.length) return map ? `choose the exact spot in ${String(map.name || map.id)}` : "choose where";
  for (const at of map ? spots : []) {
    const blocked = spotBlocked(maps, at, use);
    if (blocked) return `(${at.col}, ${at.row}) in ${String(map?.name || at.map)} can't be used: ${blocked}`;
  }
  return null;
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

/** What's wrong with a dungeon floor, or null. */
function floorProblem({ dungeon: id, level }: Floor, dungeons: readonly Rec[]): string | null {
  const dungeon = dungeons.find((d) => d.id === id);
  if (!dungeon) return `the dungeon ${id} doesn't exist any more`;
  return level >= 1 && level <= floorsOf(dungeon).length ? null : `choose the floor of ${String(dungeon.name || dungeon.id)}`;
}

/** A "meet" or "free" step whose person is at a spot or on a dungeon
 *  floor while the adventure runs, or at home again (null). */
export function withSpot(step: Rec, at: Place | Floor | null): Rec {
  const { col: _c, row: _r, map_id: _m, location_kind: _l, dungeon_id: _d, dungeon_level: _v, ...rest } = step;
  if (at && "dungeon" in at) return { ...rest, location_kind: "dungeon", dungeon_id: at.dungeon, dungeon_level: at.level };
  return at ? { ...rest, location_kind: "map", map_id: at.map, col: at.col, row: at.row } : rest;
}

/** What's wrong with where a "meet" or "free" goal's person is, or null. */
export function meetPlaceProblem(step: Rec, input: StoryInput): string | null {
  const id = typeof step.npc_id === "string" ? step.npc_id : "";
  const person = input.npcs.find((n) => n.id === id);
  if (!aboutPerson(step.kind) || !person) return null;
  const name = String(person.name || id);
  const mapName = (mapId: unknown) => String(input.maps.find((m) => m.id === mapId)?.name || mapId);
  const spot = spotOf(step);
  if (spot?.floor) {
    const wrong = floorProblem(spot.floor, input.dungeons);
    return wrong ? `${name}: ${wrong}.` : null;
  }
  if (spot) {
    const cell = gridOf(input.maps.find((m) => m.id === spot.map) ?? {})[spot.row]?.[spot.col];
    const blocked = cell?.npc === id ? null : blockedBecause(cell);
    return blocked ? `${name} can't stand at (${spot.col}, ${spot.row}) in ${mapName(spot.map)}: ${blocked}.` : null;
  }
  if (dungeonFor(step, input.dungeons)) return null;
  if (step.kind === "free") return `${name} isn't held anywhere: choose where the party finds them.`;
  const at = placesOf(id, input.maps);
  if (!at.length) return `${name} isn't on any map: choose where they stand in this adventure.`;
  if (step.map_id && !at.some((p) => p.map === step.map_id)) return `The party should meet ${name} in ${mapName(step.map_id)}, but they live in ${mapName(at[0].map)}: choose where they stand in this adventure.`;
  return null;
}

/** Everywhere a lore record can be read. */
export function loreReadAt(loreId: string, input: Pick<StoryInput, "maps" | "dungeons" | "items">): { cells: Place[]; dungeons: Rec[]; items: Rec[] } {
  const holds = (d: Rec) => (Array.isArray(d.lore) && d.lore.includes(loreId)) || (Array.isArray(d.writings) && (d.writings as Rec[]).some((w) => w?.lore === loreId));
  return {
    cells: input.maps.flatMap((m) => gridOf(m).flatMap((cells, row) => cells.flatMap((cell, col) => (cell?.lore === loreId ? [{ map: String(m.id), col, row }] : [])))),
    dungeons: input.dungeons.filter(holds),
    items: input.items.filter((i) => i.lore === loreId),
  };
}

/** The maps with a lore record to read on one more cell. */
export const withLoreAt = (maps: readonly Rec[], at: Place, loreId: string): Rec[] => maps.map((m) => editCell(m, at, (c) => ({ ...c, lore: loreId })));

/** A notice board standing on a map. */
export interface Board {
  /** "" = drawn on the map but no beat can be posted on it yet. */
  id: string;
  at: Place;
  sprite: string;
}

/** Every notice board of the world, the ones in use (with an id) first. */
export function boardsOn(maps: readonly Rec[]): Board[] {
  const all = maps.flatMap((m) => gridOf(m).flatMap((cells, row) => cells.flatMap((cell, col) => {
    const id = typeof cell?.board === "string" ? cell.board.trim() : "";
    return id || (/notice_board/.test(String(cell?.id ?? "")) && !cell.npc) ? [{ id, at: { map: String(m.id), col, row }, sprite: String(cell.sprite ?? "") }] : [];
  })));
  return [...all.filter((b) => b.id), ...all.filter((b) => !b.id)];
}

/** An id for a board that has none, from the map it stands on. */
export function newBoardId(maps: readonly Rec[], at: Place): string {
  const map = maps.find((m) => m.id === at.map);
  return slug(`${String(map?.name || at.map)} notice board`, new Set(boardsOn(maps).map((b) => b.id)));
}

/** The maps with a board's id written on its cell. */
export function withBoardId(maps: readonly Rec[], at: Place, id: string): Rec[] {
  return maps.map((m) => editCell(m, at, (c) => ({ ...c, board: id })));
}

/** A beat posted on a board, or taken off it. A beat that opened by
 *  itself after another one would never be read there, so it is then
 *  posted once that beat is done, and opens by itself again when it
 *  comes off its last board with nobody (`given`) to give it. */
export function withBoard(beat: Rec, id: string, add: boolean, given = false): Rec {
  const boards = ((Array.isArray(beat.boards) ? beat.boards : []) as string[]).filter((b) => b !== id);
  const next: Rec = { ...beat, boards: add ? [...boards, id] : boards };
  if (!(next.boards as string[]).length) delete next.boards;
  const starts = (Array.isArray(beat.start_triggers) ? beat.start_triggers : []) as Rec[];
  const requires = (Array.isArray(beat.requires) ? beat.requires : []) as string[];
  if (!add && !given && !next.boards && !starts.length && requires.length === 1) {
    next.start_triggers = [{ kind: "quest_done", quest_id: requires[0] }];
    delete next.requires;
  }
  if (add && starts.length === 1 && starts[0].kind === "quest_done" && starts[0].quest_id) {
    const before = String(starts[0].quest_id);
    next.requires = requires.includes(before) ? requires : [...requires, before];
    delete next.start_triggers;
  }
  return next;
}
