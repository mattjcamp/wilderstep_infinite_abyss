/**
 * Roll a playable module onto a stage, end to end (world_grammar.md,
 * step 7): seat the stage's unplaced townsfolk, roll the story
 * (rollWorld), cast it onto the stage (castRoll), and walk the result
 * the way a party would (checkPlayable).
 *
 * Pure and seeded. The Story Board applies the result to the module's
 * drafts with `rollMap` / `rollNpcs`; Clear roll undoes it with
 * `unrollMap` / `unrollNpcs`.
 */

import type { StoryInput } from "../story/derive";
import type { StoryPattern } from "../story/ideas";
import { castRoll, rollMap, unrollMap, type CastResult, type MapEdit } from "./castRoll";
import { townSeats, unplacedTownsfolk, walkableFromTiles } from "./people";
import { rollWorld, ROLLED_TAG, type NameFragment, type RollResult } from "./rollWorld";
import { readStage, type Stage } from "./stage";
import { checkPlayable, type PlayableReport } from "./verify";
import { layerRng } from "../worldgen/seed";
import { overviewForStage, type StageOverviewSettings, type StartPosition } from "./stageOverview";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export interface RollModuleOptions {
  seed: string;
  ideas?: number;
  /** The map tile catalog, for where people can stand. */
  tiles?: readonly Rec[];
  /** Monster ids in the catalog, for the playability check. */
  monsters?: ReadonlySet<string>;
  /** Generate the overview map from the seed instead of using the
   *  stage's drawn one. `true` uses the generator's defaults. */
  overview?: boolean | StageOverviewSettings;
}

export interface RollModuleResult {
  stage: Stage;
  roll: RollResult;
  cast: CastResult;
  /** Every map change: the town's exit sent to a generated overview,
   *  townsfolk seated, then the cast's. */
  mapEdits: MapEdit[];
  playable: PlayableReport;
  /** The generated overview, when the roll made one: the map to put in
   *  place of the stage's (it remembers the drawn grid) and the start
   *  position to save. */
  overview?: { map: Rec; start: StartPosition | null };
  /** The roll, the cast and the walk-through, for the roll log. */
  log: string[];
}

const applyEdits = (maps: readonly Rec[], edits: MapEdit[]) =>
  maps.map((m) => {
    const mine = edits.filter((e) => e.map === str(m.id));
    if (!mine.length) return m;
    const { rolled_cells: _drop, ...rest } = rollMap(m, mine);
    return rest;
  });

/** `base` is the stage as it stands before any roll (last roll undone). */
export function rollModule(stageBase: StoryInput, patterns: StoryPattern[], fragments: NameFragment[], opts: RollModuleOptions): RollModuleResult {
  // A generated overview replaces the drawn one before anything reads
  // the stage; the town's way out is sent to the new settlement.
  let base = stageBase;
  let overview: RollModuleResult["overview"];
  const overviewLog: string[] = [];
  let overviewEdits: MapEdit[] = [];
  if (opts.overview) {
    const settings = typeof opts.overview === "object" ? opts.overview : undefined;
    const g = overviewForStage(stageBase.maps, stageBase.start, opts.seed, { tiles: opts.tiles, settings });
    if ("problem" in g) overviewLog.push(`Kept the drawn overview: ${g.problem}`);
    else {
      overview = { map: g.map, start: g.start };
      overviewEdits = g.townEdits;
      const id = str(g.map.id);
      const maps = applyEdits(stageBase.maps.map((m) => (str(m.id) === id ? g.map : m)), g.townEdits);
      base = { ...stageBase, maps, start: g.start as StoryInput["start"] };
      overviewLog.push(...g.log);
    }
  }
  const read = (maps: readonly Rec[]) => readStage({ maps: maps as never, npcs: base.npcs as never, questIds: [], start: base.start });
  const walkable = walkableFromTiles(opts.tiles);

  // Townsfolk drawn as records but never put on the town map get a seat.
  const before = read(base.maps);
  const townId = before.maps.find((m) => m.kind === "town")?.id;
  const town = base.maps.find((m) => str(m.id) === townId);
  const unplaced = town ? unplacedTownsfolk(base.maps, base.npcs) : [];
  const seats = town && unplaced.length ? townSeats(town, walkable, layerRng(opts.seed, "towns", "seat"), unplaced.length) : [];
  const seatEdits: MapEdit[] = seats.map((s, i) => ({ ...s, patch: { npc: str(unplaced[i].id) } }));
  const seated = applyEdits(base.maps, seatEdits);
  const stage = seatEdits.length ? read(seated) : before;
  const input: StoryInput = { ...base, maps: seated };

  const roll = rollWorld(input, stage, patterns, fragments, { seed: opts.seed, ideas: opts.ideas });
  const cast = castRoll(roll, input, stage, opts.seed, { walkable, npcNames: roll.npcNames, fragments });
  const mapEdits = [...overviewEdits, ...seatEdits, ...cast.mapEdits];

  const quests = cast.quests;
  const playable = checkPlayable({
    maps: applyEdits(base.maps, mapEdits),
    npcs: [...rollNpcs(base.npcs, roll.npcNames, cast)],
    quests,
    dungeons: [...base.dungeons, ...cast.dungeons],
    encounters: [...base.encounters, ...cast.encounters],
    start: base.start ?? null,
    monsters: opts.monsters,
  });
  const log = [
    ...overviewLog,
    ...(seatEdits.length ? [`Seated ${seatEdits.length} townsfolk the stage hadn't placed in ${str(town?.name) || townId}.`] : []),
    ...roll.log,
    "— Cast onto the stage —",
    ...cast.log,
    "— Playthrough —",
    ...(playable.ok
      ? [`Playable: ${playable.order.map((id) => str(quests.find((q) => q.id === id)?.name) || id).join(" → ")}`]
      : ["Not playable yet:", ...playable.problems]),
  ];
  return { stage, roll, cast, mapEdits, playable, ...(overview ? { overview } : {}), log };
}

const isRolled = (r: Rec) => Array.isArray(r.tags) && (r.tags as unknown[]).includes(ROLLED_TAG);

/** The stage as it was before any roll: the last roll's quests, lore,
 *  dungeons, encounters and people taken out, its names and lines taken
 *  off the townsfolk, and only the map cells it changed put back (a
 *  generated overview goes back to the drawn one, with its start). A
 *  module that was rolled and saved rolls again from this. */
export function unrollStage(data: StoryInput): StoryInput {
  const rolledIds = new Set([...data.dungeons, ...data.quests, ...data.lore, ...data.npcs].filter(isRolled).map((r) => str(r.id)));
  const lastOverview = data.maps.map((m) => m.rolled_overview as { start?: StoryInput["start"] } | undefined).find(Boolean);
  return {
    ...data,
    start: lastOverview ? (lastOverview.start ?? null) : data.start,
    maps: data.maps.map((m) => unrollMap(m, rolledIds)),
    npcs: unrollNpcs(data.npcs),
    quests: data.quests.filter((q) => !isRolled(q)),
    lore: data.lore.filter((l) => !isRolled(l)),
    dungeons: data.dungeons.filter((d) => !isRolled(d)),
    encounters: data.encounters.filter((e) => !isRolled(e)),
  };
}

/** The stage's NPCs as they were before any roll: rolled people gone,
 *  rolled names and lines taken back off the townsfolk. */
export function unrollNpcs(npcs: readonly Rec[]): Rec[] {
  return npcs
    .filter((n) => !isRolled(n))
    .map((n) => {
      if (!n.rolled_name && !n.rolled_dialogs) return n;
      const { rolled_name: rn, rolled_dialogs: rd, ...rest } = n;
      return { ...rest, ...(rn ? { name: null } : {}), ...(rd ? { dialogs: [] } : {}) };
    });
}

/** Apply a roll to unrolled NPCs: names and lines on the townsfolk it
 *  cast (marked, so they come off again), then its new people. */
export function rollNpcs(npcs: readonly Rec[], names: Record<string, string>, cast: Pick<CastResult, "npcs" | "npcEdits">): Rec[] {
  const out = npcs.map((n) => {
    const id = str(n.id);
    const name = names[id];
    const edit = cast.npcEdits[id];
    if (!name && !edit) return n;
    return { ...n, ...(name ? { name, rolled_name: true } : {}), ...(edit?.dialogs ? { dialogs: edit.dialogs, rolled_dialogs: true } : {}) };
  });
  return [...out, ...cast.npcs];
}
