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
import { castRoll, rollMap, type CastResult, type MapEdit } from "./castRoll";
import { townSeats, unplacedTownsfolk, walkableFromTiles } from "./people";
import { rollWorld, ROLLED_TAG, type NameFragment, type RollResult } from "./rollWorld";
import { readStage, type Stage } from "./stage";
import { checkPlayable, type PlayableReport } from "./verify";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export interface RollModuleOptions {
  seed: string;
  ideas?: number;
  /** The map tile catalog, for where people can stand. */
  tiles?: readonly Rec[];
  /** Monster ids in the catalog, for the playability check. */
  monsters?: ReadonlySet<string>;
}

export interface RollModuleResult {
  stage: Stage;
  roll: RollResult;
  cast: CastResult;
  /** Every map change: townsfolk seated, then the cast's. */
  mapEdits: MapEdit[];
  playable: PlayableReport;
  /** The roll, the cast and the walk-through, for the roll log. */
  log: string[];
}

function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const applyEdits = (maps: readonly Rec[], edits: MapEdit[]) =>
  maps.map((m) => {
    const mine = edits.filter((e) => e.map === str(m.id));
    if (!mine.length) return m;
    const { rolled_cells: _drop, ...rest } = rollMap(m, mine);
    return rest;
  });

/** `base` is the stage as it stands before any roll (last roll undone). */
export function rollModule(base: StoryInput, patterns: StoryPattern[], fragments: NameFragment[], opts: RollModuleOptions): RollModuleResult {
  const read = (maps: readonly Rec[]) => readStage({ maps: maps as never, npcs: base.npcs as never, questIds: [], start: base.start });
  const walkable = walkableFromTiles(opts.tiles);

  // Townsfolk drawn as records but never put on the town map get a seat.
  const before = read(base.maps);
  const townId = before.maps.find((m) => m.kind === "town")?.id;
  const town = base.maps.find((m) => str(m.id) === townId);
  const unplaced = town ? unplacedTownsfolk(base.maps, base.npcs) : [];
  const seats = town && unplaced.length ? townSeats(town, walkable, rng(`${opts.seed}#seat`), unplaced.length) : [];
  const seatEdits: MapEdit[] = seats.map((s, i) => ({ ...s, patch: { npc: str(unplaced[i].id) } }));
  const seated = applyEdits(base.maps, seatEdits);
  const stage = seatEdits.length ? read(seated) : before;
  const input: StoryInput = { ...base, maps: seated };

  const roll = rollWorld(input, stage, patterns, fragments, { seed: opts.seed, ideas: opts.ideas });
  const cast = castRoll(roll, input, stage, opts.seed, { walkable, npcNames: roll.npcNames });
  const mapEdits = [...seatEdits, ...cast.mapEdits];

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
    ...(seatEdits.length ? [`Seated ${seatEdits.length} townsfolk the stage hadn't placed in ${str(town?.name) || townId}.`] : []),
    ...roll.log,
    "— Cast onto the stage —",
    ...cast.log,
    "— Playthrough —",
    ...(playable.ok
      ? [`Playable: ${playable.order.map((id) => str(quests.find((q) => q.id === id)?.name) || id).join(" → ")}`]
      : ["Not playable yet:", ...playable.problems]),
  ];
  return { stage, roll, cast, mapEdits, playable, log };
}

const isRolled = (r: Rec) => Array.isArray(r.tags) && (r.tags as unknown[]).includes(ROLLED_TAG);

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
