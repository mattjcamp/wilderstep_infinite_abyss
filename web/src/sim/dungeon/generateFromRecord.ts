/**
 * v2-native dungeon generator wrapper.
 *
 * Consumes a `DungeonRecord` (the v2 data-model shape) directly and
 * produces one `DungeonLevel` per entry in `record.levels[]`. The
 * v1 generator's `generateDungeonLevel` does the actual room/
 * corridor/decor work — we just translate the v2 options into the
 * shape it expects, with per-Level overrides merged on top of the
 * parent Dungeon's defaults.
 *
 * The point of this layer (vs. v1's `generateDungeon`) is that the
 * v2 model lets authors set *freeform* `size.width` / `size.height`,
 * `torch_density` (0–1), and `locked_doors` (0–1). The v1 entry
 * point quantises into bands ("small" / "medium" / "large" /
 * "sparse" / "abundant" / boolean), losing the authored values.
 * This wrapper:
 *
 *   - Passes `size.width` / `size.height` through to the generator
 *     unmodified. This is the first piece of the "stop adapting to
 *     v1, read v2 natively" refactor.
 *   - Maps `torch_density` (0–1) into the v1 generator's banded
 *     TorchDensity for now. v1's torch placement only consults the
 *     band; raw-passthrough would need a small v1 change. Marked
 *     TODO so the next refactor pass can finish it.
 *   - Maps `locked_doors` (0–1) into the v1 generator's boolean
 *     `placeDoors` flag for now. Same caveat.
 *   - Honors per-Level overrides via absence-based inheritance
 *     (matches the data dictionary's contract).
 *
 * Encounters / monsters / quest placements aren't wired here yet —
 * the generator option for that is present but the launcher hasn't
 * been threaded through to encounters.json + monsters.json.
 */

import {
  generateDungeonLevel,
  normalizeDungeonStyle,
  ROLE_PASSABLE,
  TILE_PIT,
  TILE_PROP,
  type DungeonLevel,
} from "@/battle/world/Dungeon";
import type { EncounterTemplate } from "@/battle/world/Encounters";
import { TILE_DFLOOR, TILE_LOCKED_DOOR } from "@/battle/world/Tiles";
import {
  clampDungeonSize,
  cleanTrapPicks,
  DUNGEON_DEFAULTS,
  resolveBottomExit,
  STYLE_DEFAULTS,
  type DungeonLevelRecord,
  type DungeonRecord,
  type ResolvedLevelOptions,
} from "./types";

export interface GenerateFromRecordOptions {
  /** RNG seed for floor 0. Floor N is seeded as `(seed + N) >>> 0`,
   *  matching v1's `generateDungeon` so re-rolls are predictable. */
  seed: number;
  /** Encounters table, grouped by area (as returned by
   *  `loadEncounters` in `battle/world/Encounters`). The generator
   *  samples from `encounters.dungeon` to populate rooms with
   *  monsters; without this every floor is empty of combat.
   *
   *  Per-Level overrides aren't supported yet — every floor draws
   *  from the same area bucket. Per-level encounter pools are a
   *  future schema addition. */
  encounters?: Record<string, EncounterTemplate[]>;
  /** Monster difficulty lookup — `(monsterId) => "easy" | "normal"
   *  | …`. Used by `sampleEncounter` to prune candidate rosters so
   *  a "normal" dungeon doesn't slip a "hard" monster into a
   *  mixed-tier encounter. Built by the caller from
   *  `loadMonsters()`. Optional but recommended; without it the
   *  level-band filter still narrows the pool but per-monster tier
   *  isn't enforced. */
  monsterDifficulty?: (monsterId: string) => string | undefined;
  /** Required-monster ids keyed by 0-based floor index. Driven by
   *  accepted quests' kill-steps targeting `(dungeon, level)`. The
   *  generator passes the matching list down so each required id is
   *  guaranteed at least one placement on that floor. Floors absent
   *  from this map (or quests without monster ids) generate normally. */
  requiredMonstersByFloor?: ReadonlyMap<number, ReadonlyArray<string>>;
  /** Exact encounters keyed by 0-based floor index: quest kill steps
   *  naming `encounter_id` + `dungeon_id` + `dungeon_level`. */
  requiredEncountersByFloor?: ReadonlyMap<number, ReadonlyArray<EncounterTemplate>>;
}

/**
 * Generate every floor of a Dungeon, reading the v2 record
 * natively. Returns one `DungeonLevel` per entry in `record.levels[]`,
 * in the same order.
 *
 * The number of floors is the length of `record.levels[]` — there is
 * no separate `numLevels`. Empty `levels` returns an empty array
 * (the caller decides whether that's a usable result).
 *
 * Each level's `width`/`height` on the returned object reflects the
 * *authored* dimensions, not the v1 generator's padded grid (see the
 * `normaliseAuthoredHeight` helper below for the rationale).
 */
export function generateDungeonFromRecord(
  record: DungeonRecord,
  opts: GenerateFromRecordOptions,
): DungeonLevel[] {
  const totalFloors = record.levels?.length ?? 0;
  const out: DungeonLevel[] = [];
  const pitFalls: boolean[] = [];
  for (let floorIdx = 0; floorIdx < totalFloors; floorIdx++) {
    const lvl = record.levels[floorIdx];
    const resolved = resolveLevelOptions(record, lvl, floorIdx);
    pitFalls.push(resolved.pitFalls);
    const seed = (opts.seed + floorIdx) >>> 0;
    const raw = generateDungeonLevel({
      name: resolved.name,
      width: resolved.size.width,
      height: resolved.size.height,
      // Every v2 field flows through unmodified — the generator now
      // speaks the v2 schema natively. Style + difficulty enums
      // match; torch_density (0..1) drives placement directly; and
      // lock_probability (0..1) rolls per single-entrance room.
      style: resolved.style,
      difficulty: resolved.difficulty,
      floorIdx,
      placeStairsDown: floorIdx < totalFloors - 1,
      lockProbability: resolved.locked_doors,
      torchProbability: resolved.torch_density,
      // Loot — empty `chestItem` means no chests are placed (opt-in).
      chestItemId: resolved.chestItem,
      chestProbability: resolved.chestFrequency,
      // Door frequency — 1 (the default) keeps every room opening a
      // door, preserving historical layouts; lower values thin them.
      doorProbability: resolved.doorFrequency,
      // Entrance/exit placement: edge of map vs interior rooms.
      edgeTransitions: resolved.edgeTransitions,
      // Pit frequency — 0 (the default) places none.
      pitProbability: resolved.pitFrequency,
      // Traps — chance per room + which traps.json records they use.
      trapProbability: resolved.trapFrequency,
      trapTypes: resolved.trapTypes,
      // Bottom-floor way out (stairs / ladder straight out of the
      // dungeon). Only ever set on the last floor.
      overworldExit: resolved.bottomExit || undefined,
      // Room clutter + the converter's cosmetic dials.
      objectProbability: resolved.objectFrequency,
      // Layout + dressing: loops between rooms, furnished room roles.
      loops: resolved.loops,
      roomRoles: resolved.roomRoles,
      floorVariety: resolved.floorVariety,
      wallDecor: resolved.wallDecor,
      // Encounters table + monster-difficulty lookup — when both
      // are present, the generator samples encounter rosters per
      // non-entrance room (the `encChance` roll inside
      // `placeRandomEncounters`). When `encounters` is undefined,
      // the room loop is skipped and the floor has no monsters.
      encounters: opts.encounters,
      encounterArea: "dungeon",
      // Theme constraint (parent ⊕ level): a themed dungeon spawns only
      // matching-theme encounters. Empty string → no restriction.
      encounterTheme: resolved.theme,
      monsterDifficulty: opts.monsterDifficulty,
      requiredMonsterIds: opts.requiredMonstersByFloor?.get(floorIdx),
      requiredEncounters: opts.requiredEncountersByFloor?.get(floorIdx),
      // A sealed vault's key, dropped elsewhere on the floor.
      vaultKeyItem: (record.vault_key ?? "").trim() || undefined,
      // People: the trader on the middle floor, the prisoner and the
      // sanctuary keeper on the bottom floor.
      traderNpc:
        floorIdx === traderFloor(totalFloors) ? (record.trader_npc ?? "").trim() || undefined : undefined,
      prisonerNpc:
        floorIdx === totalFloors - 1 ? (record.prisoner_npc ?? "").trim() || undefined : undefined,
      // The bottom floor's sanctuary: no monsters or traps, and its
      // keeper (a healer, a trader of rare goods…) always there.
      sanctuaryNpc:
        floorIdx === totalFloors - 1 ? (record.sanctuary_npc ?? "").trim() || undefined : undefined,
      seed,
    });
    stampBattleMaps(raw, resolved.battleMaps, opts.encounters);
    out.push(normaliseAuthoredHeight(raw, resolved.size.height));
  }
  // Pit falls: each pit on a floor that drops through gets a landing
  // cell on the floor below (the bottom floor's pits stay solid).
  for (let i = 0; i + 1 < out.length; i++) {
    if (!pitFalls[i]) continue;
    const landings = pitLandingsFor(out[i], out[i + 1]);
    if (Object.keys(landings).length > 0) out[i].pitLandings = landings;
  }
  assignPropLore(out, record.lore);
  placeWritings(out, record.writings, opts.seed);
  // The prisoner's floor remembers who they are and what freeing them
  // gives (the play host grants it once, on the first talk).
  const prisoner = (record.prisoner_npc ?? "").trim();
  if (prisoner) {
    for (const f of out) {
      if (Object.values(f.npcs ?? {}).includes(prisoner)) {
        const reward = (record.prisoner_reward ?? "").trim();
        f.prisoner = { npc: prisoner, ...(reward ? { reward } : {}) };
      }
    }
  }
  return out;
}

/** The floor (0-based) a dungeon's trader camps on: the middle one —
 *  floor 2 of 2 or 3, floor 3 of 4 or 5, floor 1 of 1. */
export function traderFloor(totalFloors: number): number {
  if (totalFloors <= 1) return 0;
  return Math.min(totalFloors - 1, Math.floor(totalFloors / 2));
}

/**
 * Make furnishings readable: each library's book and each shrine's
 * statue, floor by floor and room by room, takes the next Lore id from
 * the dungeon's `lore` list (each used once; extra rooms stay plain).
 */
export function assignPropLore(
  floors: DungeonLevel[],
  lore: ReadonlyArray<string> | undefined,
): void {
  const queue = (lore ?? []).map((s) => s.trim()).filter(Boolean);
  if (queue.length === 0) return;
  for (const f of floors) {
    if (!f.roomRoles || !f.props || !f.rooms) continue;
    for (const { room: ri, role } of f.roomRoles) {
      if (queue.length === 0) return;
      const want =
        role === "library" ? ["book", "book_closed"]
          : role === "shrine" ? ["statue_top"]
            : null;
      if (!want) continue;
      const rm = f.rooms[ri];
      const cell = Object.entries(f.props)
        .filter(([k, kind]) => {
          const [c, r] = k.split(",").map(Number);
          return want.includes(kind) && c >= rm.x && c < rm.x + rm.w && r >= rm.y && r < rm.y + rm.h;
        })
        .map(([k]) => k)
        .sort()[0];
      if (!cell) continue;
      f.propLore = { ...(f.propLore ?? {}), [cell]: queue.shift()! };
    }
  }
}

const STEPS = [[0, -1], [0, 1], [-1, 0], [1, 0]] as const;

/**
 * Give every one of the dungeon's `writings` a place, spread over the
 * floors. Furniture that suits it comes first (a library's book for a
 * book; a shrine's statue or a gravestone for a carving); otherwise a
 * book or stone is set down in a room. The spot can be reached without
 * passing a locked door, and never cuts anything off: bumping it reads
 * it, so the party can't walk through it. Draws no random numbers, so
 * the rest of the dungeon is the same with or without writings.
 */
export function placeWritings(
  floors: DungeonLevel[],
  writings: DungeonRecord["writings"],
  seed: number,
): void {
  (writings ?? []).forEach((w, i) => {
    for (let k = 0; k < floors.length; k++) {
      const at = (i + k) % floors.length;
      if (placeWriting(floors[at], floors[at - 1], w, seed + i)) return;
    }
  });
}

function placeWriting(
  f: DungeonLevel,
  above: DungeonLevel | undefined,
  w: { lore: string; on: "book" | "stone" },
  pickBy: number,
): boolean {
  const key = (c: number, r: number) => `${c},${r}`;
  const reach = (blocked?: string): Set<string> => {
    const start = key(f.entryCol, f.entryRow);
    const seen = new Set([start]);
    const q: Array<[number, number]> = [[f.entryCol, f.entryRow]];
    for (const [c, r] of q) {
      for (const [dc, dr] of STEPS) {
        const k = key(c + dc, r + dr);
        const t = f.tiles[r + dr]?.[c + dc];
        if (t === undefined || seen.has(k) || k === blocked || f.propLore?.[k]) continue;
        if (!ROLE_PASSABLE.has(t) || t === TILE_LOCKED_DOOR) continue;
        seen.add(k);
        q.push([c + dc, r + dr]);
      }
    }
    return seen;
  };
  const open = reach();
  const besideOpen = (k: string) => {
    const [c, r] = k.split(",").map(Number);
    return STEPS.some(([dc, dr]) => open.has(key(c + dc, r + dr)));
  };
  const keepsWay = (k: string) => !open.has(k) || reach(k).size === open.size - 1;
  const put = (k: string) => {
    f.propLore = { ...(f.propLore ?? {}), [k]: w.lore };
    return true;
  };
  const suits = w.on === "book" ? ["book", "book_closed"] : ["statue_top", "gravestone"];
  const ready = Object.entries(f.props ?? {})
    .filter(([k, kind]) => suits.includes(kind) && !f.propLore?.[k] && besideOpen(k) && keepsWay(k))
    .map(([k]) => k)
    .sort();
  if (ready.length) return put(ready[0]);

  const taken = new Set([
    ...f.monsters.map((m) => key(m.col, m.row)),
    ...Object.keys(f.items ?? {}), ...Object.keys(f.npcs ?? {}), ...Object.keys(f.props ?? {}), ...Object.keys(f.decorations),
    ...Object.values(above?.pitLandings ?? {}).map(([c, r]) => key(c, r)),
    key(f.entryCol, f.entryRow),
  ]);
  const spots: string[] = [];
  // Rooms past the entrance, else any room.
  const rooms = f.rooms ?? [];
  for (const list of [rooms.slice(1), rooms.slice(0, 1)]) {
    for (const rm of list) {
      for (let r = rm.y; r < rm.y + rm.h; r++) {
        for (let c = rm.x; c < rm.x + rm.w; c++) {
          const k = key(c, r);
          // Against a wall, out of the way.
          const walled = STEPS.some(([dc, dr]) => !ROLE_PASSABLE.has(f.tiles[r + dr]?.[c + dc] ?? -1));
          if (f.tiles[r]?.[c] === TILE_DFLOOR && walled && open.has(k) && !taken.has(k) && besideOpen(k)) spots.push(k);
        }
      }
    }
    for (let n = 0; n < spots.length; n++) {
      const k = spots[((pickBy >>> 0) * 7 + n) % spots.length];
      if (!keepsWay(k)) continue;
      f.props = { ...(f.props ?? {}), [k]: w.on === "book" ? "book" : "gravestone" };
      if (w.on === "stone") {
        const [c, r] = k.split(",").map(Number);
        f.tiles[r][c] = TILE_PROP;
      }
      return put(k);
    }
  }
  return false;
}

/**
 * For every pit cell on `floor`, the open floor cell on `below` the
 * party lands on when it falls in: the nearest plain floor cell to the
 * same coordinates (Manhattan distance; ties → top-most, then
 * left-most), never a monster's cell or the entry stairs. Deterministic,
 * so a regenerated dungeon lands the party in the same place.
 */
export function pitLandingsFor(
  floor: DungeonLevel,
  below: DungeonLevel,
): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  const pits: Array<[number, number]> = [];
  floor.tiles.forEach((row, r) =>
    row.forEach((t, c) => {
      if (t === TILE_PIT) pits.push([c, r]);
    }),
  );
  if (pits.length === 0) return out;
  const taken = new Set<string>(below.monsters.map((m) => `${m.col},${m.row}`));
  taken.add(`${below.entryCol},${below.entryRow}`);
  const candidates: Array<[number, number]> = [];
  below.tiles.forEach((row, r) =>
    row.forEach((t, c) => {
      if (t === TILE_DFLOOR && !taken.has(`${c},${r}`)) candidates.push([c, r]);
    }),
  );
  if (candidates.length === 0) return out;
  for (const [pc, pr] of pits) {
    let best = candidates[0];
    let bestD = Infinity;
    for (const cand of candidates) {
      const d = Math.abs(cand[0] - pc) + Math.abs(cand[1] - pr);
      if (d < bestD) {
        bestD = d;
        best = cand;
      }
    }
    out[`${pc},${pr}`] = [best[0], best[1]];
  }
  return out;
}

/**
 * Clip the v1-generated `DungeonLevel` to the *authored* height.
 *
 * v1's `generateDungeonLevel` pads the grid with a BUFFER of 3 extra
 * rows — a Python-era hack so the in-game HUD overlay (which floated
 * over the bottom of the map) wouldn't clip corridor exits. v2's
 * editor doesn't have that constraint: the author paints
 * `size: { width, height }` and expects those exact dimensions to
 * come back out.
 *
 * The fix is purely a re-labelling: the generator places all dungeon
 * content in rows `0..authoredHeight-1`, then pads `authoredHeight ..
 * authoredHeight+BUFFER-1` with wall tiles. Clipping `tiles` to the
 * authored row count drops only the wall padding; nothing the player
 * could ever see is lost. The `decorations` / `tileProperties`
 * dictionaries are keyed by `"col,row"` so we strip the few keys
 * that land on the dropped rows.
 *
 * `width` isn't padded by v1, so we leave it alone.
 */
function normaliseAuthoredHeight(
  level: DungeonLevel,
  authoredHeight: number,
): DungeonLevel {
  if (level.height <= authoredHeight) return level;
  const tiles = level.tiles.slice(0, authoredHeight);
  const decorations: Record<string, number> = {};
  for (const [key, value] of Object.entries(level.decorations)) {
    const r = Number.parseInt(key.split(",")[1] ?? "", 10);
    if (Number.isFinite(r) && r < authoredHeight) decorations[key] = value;
  }
  const tileProperties: typeof level.tileProperties = {};
  for (const [key, value] of Object.entries(level.tileProperties)) {
    const r = Number.parseInt(key.split(",")[1] ?? "", 10);
    if (Number.isFinite(r) && r < authoredHeight) tileProperties[key] = value;
  }
  return {
    ...level,
    height: authoredHeight,
    tiles,
    decorations,
    tileProperties,
  };
}

/**
 * Merge a parent Dungeon's defaults with a Level's optional
 * overrides into a fully-specified options bundle. Used internally
 * by the generator and exported for tests / preview UIs that want
 * to display "what will this floor actually look like before I
 * generate it?"
 *
 * Absence beats override on every field — matches the data
 * dictionary's inheritance rule. When the parent itself is missing
 * a required field (older records, e.g. `the_hole`), we substitute
 * a defensive default from `DUNGEON_DEFAULTS` so the dungeon still
 * generates instead of crashing.
 */
/** Trimmed, de-duplicated non-empty strings from an authored id list. */
function cleanIdList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string") continue;
    const s = x.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Small stable string hash → non-negative int. */
function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Give every monster group on the floor the battle map its fight runs
 * on (`DungeonMonster.customMap`):
 *   - the dungeon's battle maps, when set — one per group, picked by a
 *     hash of the group's id (stable across re-entry, no RNG draw, so
 *     layouts for a seed are unchanged);
 *   - otherwise the sampled encounter's own arena (`custom_map` /
 *     `arena_id`), so authored per-encounter arenas now apply inside
 *     dungeons too;
 *   - otherwise nothing (the host falls back to the default arena).
 */
function stampBattleMaps(
  level: DungeonLevel,
  battleMaps: ReadonlyArray<string>,
  encounters: GenerateFromRecordOptions["encounters"],
): void {
  let ownArena: Map<string, string> | null = null;
  if (battleMaps.length === 0 && encounters) {
    ownArena = new Map();
    for (const list of Object.values(encounters)) {
      for (const e of list ?? []) {
        const r = e as unknown as { id?: string; arenaId?: string; arena_id?: string; custom_map?: string | null };
        const arena = r.arenaId || r.custom_map || r.arena_id;
        if (r.id && typeof arena === "string" && arena) ownArena.set(r.id, arena);
      }
    }
  }
  for (const m of level.monsters) {
    if (battleMaps.length > 0) {
      m.customMap = battleMaps[hashId(m.id) % battleMaps.length];
    } else if (ownArena && m.encounterId) {
      const arena = ownArena.get(m.encounterId);
      if (arena) m.customMap = arena;
    }
  }
}

export function resolveLevelOptions(
  parent: DungeonRecord,
  level: DungeonLevelRecord,
  floorIdx: number,
): ResolvedLevelOptions {
  // The way out only goes on the bottom floor.
  const isBottom = floorIdx === (parent.levels?.length ?? 0) - 1;
  const bottomExit = isBottom ? resolveBottomExit(parent.bottom_exit) : "";
  // Unknown / retired legacy styles ("caves", "ruins", "forest",
  // "custom") on older records fall back to "dungeon".
  const style = normalizeDungeonStyle(
    level.style ?? parent.style ?? DUNGEON_DEFAULTS.style,
  );
  const difficulty =
    level.difficulty ?? parent.difficulty ?? DUNGEON_DEFAULTS.difficulty;
  // Encounter theme: level override wins, else the parent's, else "" (no
  // restriction). Trimmed so a stray whitespace value reads as "any".
  const theme = (level.theme ?? parent.theme ?? DUNGEON_DEFAULTS.theme).trim();
  // Battle maps: a Level's list replaces the parent's (like trap_types).
  const battleMaps = cleanIdList(level.battle_maps ?? parent.battle_maps);
  // Clamped so a bad authored value (negative, zero, huge, fractional)
  // still yields a playable floor instead of an undrawable map.
  const size = clampDungeonSize(
    level.size ?? parent.size,
    DUNGEON_DEFAULTS.size,
  );
  const torch_density =
    level.torch_density ?? parent.torch_density ?? DUNGEON_DEFAULTS.torch_density;
  const locked_doors =
    level.locked_doors ?? parent.locked_doors ?? DUNGEON_DEFAULTS.locked_doors;
  // Loot merges field-by-field: a Level's partial `loot` overrides only
  // the fields it sets, inheriting the rest from the parent. `chestItem`
  // empty = no chests on this floor (chests are opt-in). When a chest
  // IS configured but no frequency given, fall back to the default rate.
  const chestItem =
    level.loot?.chest_item ?? parent.loot?.chest_item ?? "";
  const chestFrequency =
    level.loot?.chest_frequency ??
    parent.loot?.chest_frequency ??
    DUNGEON_DEFAULTS.loot.chest_frequency;
  // Door frequency inherits parent→default like the other 0–1 knobs.
  // Default 1 keeps existing dungeons' doors intact.
  const doorFrequency =
    level.doors ?? parent.doors ?? DUNGEON_DEFAULTS.doors;
  // Entrance/exit placement. Authored values (level→parent) win; absent
  // → interior rooms.
  const edgeTransitions =
    level.edge_transitions ?? parent.edge_transitions ?? false;
  // Pit frequency inherits level→parent→default (0 = no pits).
  const pitFrequency = level.pits ?? parent.pits ?? DUNGEON_DEFAULTS.pits;
  const pitFalls =
    level.pit_falls ?? parent.pit_falls ?? DUNGEON_DEFAULTS.pit_falls;
  // Traps: frequency inherits level→parent→default (0.35), clamped.
  // The trap mix is replaced, not merged — a Level that sets its own
  // list uses only that list.
  const trapRaw = level.traps ?? parent.traps;
  const trapFrequency = Math.min(
    1,
    Math.max(
      0,
      typeof trapRaw === "number" && Number.isFinite(trapRaw)
        ? trapRaw
        : DUNGEON_DEFAULTS.traps,
    ),
  );
  const trapTypes = cleanTrapPicks(level.trap_types ?? parent.trap_types);
  // Cosmetic dials: level → parent → the resolved style's default,
  // clamped to 0–1.
  const styleDefaults = STYLE_DEFAULTS[style];
  const dial = (v: number | undefined, fb: number) =>
    Math.min(1, Math.max(0, typeof v === "number" && Number.isFinite(v) ? v : fb));
  const objectFrequency = dial(level.objects ?? parent.objects, styleDefaults.objects);
  const floorVariety = dial(
    level.floor_variety ?? parent.floor_variety,
    styleDefaults.floor_variety,
  );
  const wallDecor = dial(level.wall_decor ?? parent.wall_decor, styleDefaults.wall_decor);
  const loops = dial(level.loops ?? parent.loops, styleDefaults.loops);
  const roomRoles = dial(level.room_roles ?? parent.room_roles, styleDefaults.room_roles);
  return {
    name: level.name,
    id: level.id,
    depth: level.depth,
    floorIdx,
    style,
    difficulty,
    theme,
    battleMaps,
    size,
    torch_density,
    locked_doors,
    chestItem,
    chestFrequency,
    doorFrequency,
    edgeTransitions,
    pitFrequency,
    pitFalls,
    trapFrequency,
    trapTypes,
    bottomExit,
    objectFrequency,
    floorVariety,
    wallDecor,
    loops,
    roomRoles,
  };
}

// All adapters previously needed at this boundary have moved into
// the v1 generator itself. The wrapper now passes v2 fields straight
// through. If a new adapter is ever needed (e.g. for a future
// schema field that v1 doesn't speak yet), it belongs here.
