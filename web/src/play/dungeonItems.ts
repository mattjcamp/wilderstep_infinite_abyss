/**
 * Quest items on dungeon floors. A dungeon is laid out by the generator,
 * so a "retrieve" step there names a floor (`dungeon_id`,
 * `dungeon_level`) and no cell. Once the floor is known, the item lies
 * on the open cell farthest from the way in that no locked door cuts
 * off, and the step reads like one on a hand-drawn map.
 *
 * Pure, apart from remembering the cells of a mounted grid: the items
 * put on it mustn't move the choice.
 */

import type { QuestDef } from "../battle/world/Quests";
import { floorMapId } from "../sim/dungeon/dungeonLevelToMap";
import { isWanderDestination } from "../sim/npcWander";
import type { SimCell } from "../sim/types";

type Grid = ReadonlyArray<ReadonlyArray<SimCell | null | undefined>>;
/** Any map the game mounts; its cells carry at least what SimCell reads. */
type MountedMap = { id: string; grid: ReadonlyArray<ReadonlyArray<object | null | undefined>> };
type Spot = { col: number; row: number };

const chosen = new WeakMap<object, Map<string, Spot>>();

/** Every cell the party can walk to from the stairs up, nearest first,
 *  the stairs' own cell included. `blocked` counts as a wall. */
function walkable(grid: Grid, blocked = ""): Spot[] {
  const cells = grid.flatMap((cs, row) => cs.map((cell, col) => ({ cell, col, row })));
  const start = cells.find((c) => c.cell?.stairs === "up") ?? cells.find((c) => c.cell?.walkable);
  if (!start) return [];
  const seen = new Set([`${start.col},${start.row}`]);
  const queue: Spot[] = [{ col: start.col, row: start.row }];
  for (let i = 0; i < queue.length; i++) {
    for (const [dc, dr] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const col = queue[i].col + dc;
      const row = queue[i].row + dr;
      const cell = grid[row]?.[col];
      if (!cell?.walkable || cell.locked || cell.npc || `${col},${row}` === blocked || seen.has(`${col},${row}`)) continue;
      seen.add(`${col},${row}`);
      queue.push({ col, row });
    }
  }
  return queue;
}

/** Open cells reachable from the stairs up, nearest first. */
const reachable = (grid: Grid): Spot[] => walkable(grid).slice(1).filter((p) => isWanderDestination(grid[p.row][p.col]));

/** Where someone stands on a dungeon floor: the open cell farthest from
 *  the stairs up that no locked door cuts off, and that shuts the party
 *  out of nothing (nobody can walk through a person). */
export function standingCell(grid: Grid): Spot | null {
  const all = walkable(grid).length;
  return reachable(grid).reverse().find((p) => walkable(grid, `${p.col},${p.row}`).length === all - 1) ?? null;
}

/** The quests, with every item step on this floor given its cell. */
export function placeDungeonItems(defs: readonly QuestDef[], map: MountedMap): QuestDef[] {
  const here = (s: QuestDef["steps"][number]) =>
    s.kind === "retrieve" && !!s.itemId && typeof s.dungeonLevel === "number" && floorMapId(s.dungeonId, s.dungeonLevel - 1) === map.id;
  if (!defs.some((d) => d.steps.some(here))) return [...defs];
  let spots = chosen.get(map.grid);
  if (!spots) {
    const free = reachable(map.grid as Grid);
    spots = new Map();
    for (const d of defs) for (const s of d.steps) {
      const at = here(s) ? free.pop() : undefined;
      if (at) spots.set(`${d.id}|${s.id}`, at);
    }
    chosen.set(map.grid, spots);
  }
  const at = spots;
  return defs.map((d) => ({ ...d, steps: d.steps.map((s) => (here(s) && at.has(`${d.id}|${s.id}`) ? { ...s, mapId: map.id, ...at.get(`${d.id}|${s.id}`)! } : s)) }));
}
