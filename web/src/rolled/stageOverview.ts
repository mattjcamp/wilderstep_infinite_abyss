/**
 * A generated overview in place of the stage's hand-drawn one, for a
 * roll (world_grammar.md, step 7). The new map keeps the stage
 * overview's id, name and size; only its grid changes, and the
 * hand-drawn grid is kept on the map (`rolled_overview`) so clearing
 * the roll (`unrollMap`) puts it back.
 *
 *   - The settlement links to the same town cell the stage's did, with
 *     the same tile.
 *   - The town's exit links are sent to the new settlement (map edits,
 *     so a cleared roll undoes them too).
 *   - A start on the overview moves next to the new settlement. A start
 *     elsewhere (in town) stays.
 *
 * Pure. The map draws from the world seed's "overview" stream.
 */

import { layerSeed } from "../worldgen/seed";
import type { MapEdit } from "./castRoll";
import { generateOverview, type OverviewSettings, type TileRecord } from "./overview";
import { readStage } from "./stage";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export type StartPosition = { map_id?: string; col?: number; row?: number };

/** What a generated overview remembers of the stage it replaced. */
export interface RolledOverview {
  seed: string;
  /** The hand-drawn grid. */
  grid: unknown;
  /** The start position before the roll moved it. */
  start: StartPosition | null;
}

/** Shape knobs a roll may pass on to the generator. */
export type StageOverviewSettings = Pick<OverviewSettings, "land" | "mountains" | "forest" | "dungeonSites">;

export interface StageOverviewResult {
  /** The overview map with its generated grid (carries `rolled_overview`). */
  map: Rec;
  /** The town's exit links, sent to the new settlement. */
  townEdits: MapEdit[];
  /** The start position to use with this overview. */
  start: StartPosition | null;
  log: string[];
}

/** Generate an overview for a stage, or say why it can't. `maps` and
 *  `start` are the stage as it stands with any last roll undone. */
export function overviewForStage(
  maps: readonly Rec[],
  start: StartPosition | null | undefined,
  seed: string,
  opts: { tiles?: readonly Rec[]; settings?: StageOverviewSettings } = {},
): StageOverviewResult | { problem: string } {
  const stage = readStage({ maps: maps as never, npcs: [], questIds: [], start: start ?? null });
  const ovInfo = stage.maps.find((m) => m.kind === "overview");
  const townInfo = stage.maps.find((m) => m.kind === "town");
  if (!ovInfo) return { problem: "No overview map reachable from the start to replace." };
  if (!townInfo) return { problem: "No town map reachable from the start to link the generated overview to." };
  const ov = maps.find((m) => str(m.id) === ovInfo.id) as Rec;
  const town = maps.find((m) => str(m.id) === townInfo.id) as Rec;

  // The stage's settlement: the overview cell that links into town.
  let gate: Rec | null = null;
  for (const row of (ov.grid as Rec[][] | undefined) ?? []) {
    for (const cell of row ?? []) {
      if (!gate && str((cell?.link as Rec | undefined)?.map_id) === townInfo.id) gate = cell;
    }
  }
  const gateLink = (gate?.link as { x?: number; y?: number } | undefined) ?? {};
  // No settlement on the stage: land on the town's own exit cell.
  let landing = { x: gateLink.x ?? 0, y: gateLink.y ?? 0 };
  if (!gate) {
    (town.grid as Rec[][]).forEach((row, r) => row.forEach((cell, c) => {
      if (str((cell?.link as Rec | undefined)?.map_id) === ovInfo.id) landing = { x: c, y: r };
    }));
  }

  const g = generateOverview(layerSeed(seed, "overview"), {
    ...opts.settings,
    id: ovInfo.id,
    name: ovInfo.name,
    width: ovInfo.width || undefined,
    height: ovInfo.height || undefined,
    town: { mapId: townInfo.id, x: landing.x, y: landing.y, tile: str(gate?.id) || undefined },
    tiles: opts.tiles as readonly TileRecord[] | undefined,
  });

  const townEdits: MapEdit[] = [];
  (town.grid as Rec[][]).forEach((row, r) => row.forEach((cell, c) => {
    const link = cell?.link as Rec | undefined;
    if (str(link?.map_id) === ovInfo.id) {
      townEdits.push({ map: townInfo.id, col: c, row: r, patch: { link: { ...link, x: g.town.col, y: g.town.row } } });
    }
  }));

  const onOverview = str(start?.map_id) === ovInfo.id;
  const nextStart = onOverview ? { map_id: ovInfo.id, col: g.start.col, row: g.start.row } : start ?? null;
  const remembered: RolledOverview = { seed, grid: ov.grid, start: start ?? null };
  const map: Rec = { ...ov, width: g.map.width, height: g.map.height, grid: g.map.grid, rolled_overview: remembered };

  const log = [
    `Generated the overview (${g.map.width}×${g.map.height}): town at (${g.town.col}, ${g.town.row}), ${g.sites.length} dungeon sites.`,
    ...(onOverview ? [`Start moved to (${g.start.col}, ${g.start.row}), beside the town.`] : []),
    ...g.problems,
  ];
  return { map, townEdits, start: nextStart, log };
}
