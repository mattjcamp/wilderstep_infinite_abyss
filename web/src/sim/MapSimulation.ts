/**
 * MapSimulation — Phaser-aware controller that drops a Party onto a
 * Phaser scene's tile grid and walks it around.
 *
 * Used today by the map editor's Simulation mode (testing movement,
 * lighting, party effects, tile links without leaving the editor).
 * Designed to be reused by the future /play scene: that scene will
 * mount a similar Phaser canvas, hand us the same SceneBridge, and
 * let us drive the overworld layer through this same object.
 *
 * Boundary contract:
 *   - The pure step / lighting / timer math lives in movement.ts.
 *   - This file owns the *side effects*: holding the active party
 *     sprite, listening for keyboard input, telling the scene to
 *     re-render the lighting layer, and emitting one-of-a-kind
 *     events back to the editor (link traversal, log lines).
 *   - The scene exposes a small bridge (SceneBridge) so we don't
 *     reach into Phaser internals. Either bridge implementation
 *     (editor or /play) wires the same five callbacks.
 */

import { freeCellNear } from "../play/adventurePlaces";
import { randomReachableCell } from "./randomTeleport";
import { planTapWalk, type TapCellKind } from "./tapWalk";
import {
  cellAt,
  deltaFor,
  directionForKey,
  findSpawn,
  partyLightSource,
  tickPartyTimers,
} from "./movement";
import {
  canPursue,
  fleeStep,
  findLairs,
  findPlacedEncounters,
  findQuestPlacedEncounters,
  IDLE_WANDER_CHANCE,
  isSpawnActive,
  randomRoamStep,
  roamStep,
  roamerCollidesWithParty,
  trySpawnRoamer,
  type QuestPlacementRequest,
  type SimPlacedEncounter,
  type SimRoamer,
  type SimSpawn,
  type SpawnCellInfo,
} from "./spawn";
import {
  isWanderDestination,
  runNpcWander,
  type NpcMove,
} from "./npcWander";
import {
  activeKillStepsAt,
  creditQuestKill,
  type ActiveKillStepRow,
  type CombatLocation,
  type QuestDef,
  type QuestState,
} from "@/battle/world/Quests";
import type {
  ChestContents,
  Direction,
  Position,
  SimCell,
  SimCharacter,
  SimCharacterClass,
  SimEffect,
  SimEncounterRef,
  SimGrid,
  SimItemRef,
  SimLightSource,
  SimMonsterRef,
  SimParty,
  SimQuestRef,
  SimRace,
  SimSpell,
} from "./types";
import { TORCH_LIGHT_RANGE, MAGIC_LIGHT_RANGE } from "./types";
import { isWaterCell } from "./tileTags";

/** The shape of the bridge a host (editor or game) provides so the
 *  simulation can drive its Phaser canvas. The kernel never reads
 *  Phaser globals directly — every visual change goes through this.
 *  Implementations live alongside the host scene. */
export interface SceneBridge {
  /** Show or move the party sprite to (col, row). Caller is expected
   *  to also handle initial positioning when the sim starts. */
  setPartyAt(col: number, row: number): void;
  /** Hide / remove the party sprite. Called on simulation stop. */
  clearParty(): void;
  /** Set the additional light source the party emits, or null when
   *  the party emits no light. Triggers a relight pass under the
   *  hood — the scene reads its own grid + this party light. */
  setPartyLight(source: SimLightSource | null): void;
  /** Trigger a lighting re-pass. Called whenever the party moves so
   *  the party-light source follows them. The scene already knows
   *  the ambient mode and grid sources — it just needs a nudge. */
  relight(): void;
  /** Optional: register a single keyboard listener the sim owns.
   *  Returns a teardown that removes it. The host can choose to
   *  pipe the keys through Phaser's keyboard manager or attach a
   *  raw window listener — the kernel doesn't care. */
  onKey(handler: (key: string) => void): () => void;
  /** Show / move / hide the boat sprite that follows the party while
   *  they're aboard. `visible=false` hides it (party is on land). The
   *  host also hides the party sprite while the boat is showing — the
   *  party is "inside" the boat, not a sprite next to it. `sprite` is
   *  passed on board (the boat's identity) and omitted on sail. */
  setPartyBoatAt(
    col: number,
    row: number,
    visible: boolean,
    sprite?: string,
  ): void;
  /** Sync the "loose" boats sitting on the world map (cells the party
   *  isn't aboard right now). Each entry carries the boat's sprite so
   *  cells can swap their render texture between boat and water as
   *  boats move around. */
  setBoatPositions(
    positions: ReadonlyArray<{
      col: number;
      row: number;
      sprite: string;
    }>,
  ): void;
  /** Briefly show `text` floating up from the given cell. Used today
   *  when the party steps onto a cell whose `text` field is set — the
   *  log line is still emitted separately, but the floater gives an
   *  in-world tooltip so the player doesn't have to look away from the
   *  map to read what they just discovered. Implementations should
   *  rise + fade over ~1.4s. Optional so the kernel works against a
   *  bridge that hasn't implemented it yet (older /play harness, tests). */
  floatText?(col: number, row: number, text: string): void;
  /** Sync the set of live monster-spawn roamers to the scene. Hosts
   *  render one sprite per entry (size ~ cell, depth above floor
   *  but below the party). Each entry carries the sprite path from
   *  the monsters catalog so the scene knows what to draw. Optional
   *  so a host without a monsters catalog plumbed in still mounts
   *  the sim (the spawn loop just won't be visible). */
  setRoamerPositions?(
    positions: ReadonlyArray<{
      id: string;
      col: number;
      row: number;
      sprite: string;
      /** Optional sprite tint (packed RGB). When set the renderer
       *  multiplies this with the per-cell lighting tint, so a
       *  flagged roamer / placed entity carries its own colour wash
       *  on top of the ambient. Used today by quest-target dungeon
       *  placements (faint gold halo). */
      tint?: number;
    }>,
  ): void;
  /** Replace the cell at (col, row) with a different sprite + walkable
   *  flag — used by the destroy-lair path so a defeated Monster Spawn
   *  reverts to plain ground in-session. The sim never persists the
   *  change; the underlying map file is untouched. Optional so hosts
   *  that haven't wired the texture-swap yet still drive the sim. */
  setCellSprite?(
    col: number,
    row: number,
    sprite: string,
    walkable: boolean,
  ): void;
  /** Sync the set of live placed-encounter entities to the scene.
   *  Same shape as `setRoamerPositions` — host renders one sprite
   *  per entry. Drawn at the same depth band as roamers so they
   *  both layer correctly against the party. Optional. */
  setPlacedEncounterPositions?(
    positions: ReadonlyArray<{
      id: string;
      col: number;
      row: number;
      sprite: string;
      /** Optional sprite tint — see `setRoamerPositions`. */
      tint?: number;
    }>,
  ): void;
  /** Tell the host which encounter cells should suppress their
   *  static cell overlay this frame. Used by the placed-encounter
   *  subsystem so the painted sprite doesn't double up with the
   *  roaming one (and stays hidden after the encounter is
   *  defeated). Cell keys are `"col,row"`. Optional. */
  setSuppressedEncounterCells?(cells: ReadonlySet<string>): void;
  /** Push the party's current infravision activation flag. The host
   *  scene stores it on the side (typically a per-scene boolean)
   *  and reads it during the next relight to decide whether to
   *  render in-LOS cells as infravision red. Called once at sim
   *  construction (initial state) and again on every
   *  `setInfravisionActive` toggle. Optional — hosts that don't
   *  support infravision rendering just ignore it. */
  setPartyInfravisionActive?(active: boolean): void;
  /** Cells the host wants painted with a "detected trap" overlay
   *  (typically a red X). Keys are `"col,row"`. The scene paints a
   *  marker per entry and clears markers for cells that disappear
   *  from the set. Called whenever the host decides the visible
   *  set of detected traps has changed — usually after toggling the
   *  Detect Traps party effect on/off, or after a trap fires and is
   *  removed from the live trap list. Optional — hosts that don't
   *  yet render the overlay can ignore it. */
  setDetectedTraps?(cells: ReadonlySet<string>): void;
}

/** DC the Pick Lock attempt rolls against. Matches `Lock.ts`
 *  (`PICK_LOCK_DC = 12`); duplicated here so the sim doesn't pull
 *  the battle world layer into its dependency graph. */
const PICK_LOCK_DC = 12;
/** Default DC when the Knock spell record's `action_params.save_dc_base`
 *  is missing. Matches `Lock.ts.KNOCK_DEFAULT_DC`. */
const KNOCK_DEFAULT_DC = 12;

/** D&D-style ability modifier: floor((score - 10) / 2). */
function statModFor(score: number): number {
  return Math.floor((score - 10) / 2);
}

/** Pull a named ability score off a SimCharacter, defaulting to 10
 *  (no modifier) when the field is missing — keeps rolls sane on
 *  partially-populated character JSON. */
function readStat(member: SimCharacter, name: string): number {
  switch (name) {
    case "strength":     return member.strength     ?? 10;
    case "dexterity":    return member.dexterity    ?? 10;
    case "intelligence": return member.intelligence ?? 10;
    case "wisdom":       return member.wisdom       ?? 10;
    case "constitution": return member.constitution ?? 10;
    default:             return 10;
  }
}

/** True when an inventory entry's item field names a lockpick under
 *  either the v2 id (`"lockpick"` — from items.json) or the legacy
 *  display name (`"Lockpick"` — still emitted by legacy authored
 *  party JSON before the sync script flattens it). Matching both
 *  keeps the simulator working against either data shape without
 *  the user having to clean up their module first. */
function isLockpickEntry(item: string): boolean {
  return item === "lockpick" || item === "Lockpick";
}

/** Sum every Lockpick entry's charges across the party stash. */
function countLockpicks(party: SimParty): number {
  let total = 0;
  for (const e of party.inventory ?? []) {
    if (isLockpickEntry(e.item)) total += e.charges ?? 1;
  }
  return total;
}

/** Catalog data the sim needs to resolve character → race → effects.
 *  These rarely change during play, so the host loads them once and
 *  hands them in. `characterClasses` is read by the lock-unlock path
 *  to know which classes can cast which spell catalogs; `knockSpell`
 *  is the Knock-spell record (or null when the module doesn't define
 *  one — in which case the Cast Knock row is suppressed). */
export interface SimCatalog {
  characters: ReadonlyArray<SimCharacter>;
  races: ReadonlyArray<SimRace>;
  effects: ReadonlyArray<SimEffect>;
  characterClasses?: ReadonlyArray<SimCharacterClass>;
  knockSpell?: SimSpell | null;
  /** Spawn catalog (spawns.json). Cells carrying a `spawn` id matched
   *  against this map drive the per-step spawn loop + boss-fight
   *  trigger. Empty / omitted = the spawn subsystem stays dormant. */
  spawns?: ReadonlyArray<SimSpawn>;
  /** Monsters catalog. The spawn loop reads names + sprites from
   *  here when resolving a `spawn_monsters` / `boss_monsters` id to
   *  something the host can render. Empty / omitted = roamers spawn
   *  but the host gets blank sprites. */
  monsters?: ReadonlyArray<SimMonsterRef>;
  /** Encounter catalog (encounters.json). Painted encounter cells
   *  match their id against this list to drive the placed-encounter
   *  pursuit loop. Empty / omitted = placed encounters stay static
   *  (no roaming behaviour). */
  encounters?: ReadonlyArray<SimEncounterRef>;
  /** Quest catalog (adventure beats). Cells carrying a `quest` id match
   *  here; on step the sim emits `quest_encountered` so the host
   *  opens the offer dialog. Empty / omitted = quest tiles silently
   *  no-op. */
  quests?: ReadonlyArray<SimQuestRef>;
  /** Items catalog (items.json) — only the slim subset the sim
   *  consumes (id + is_chest + contents + a couple of display
   *  fields). Drives the bump branch that distinguishes treasure
   *  chests (bump-to-open) from normal pickup items (walk-to-grab).
   *  Empty / omitted = every item on a cell takes the normal
   *  walk-to-pickup path. The host's richer catalog still flows
   *  through its own props (inventory rendering, durability, etc.);
   *  this slot is the minimum the sim needs to make the chest /
   *  regular-item routing decision at bump time. */
  items?: ReadonlyArray<SimItemRef>;
  /** Fallback sprite + tile id the destroy-lair path uses when a
   *  Monster Spawn is defeated. Captured from the module's tile
   *  palette (typically grass). Optional — when missing, the destroy
   *  path still removes the spawn id from the cell but leaves the
   *  original sprite in place. */
  groundTile?: { id: string; sprite: string; walkable: boolean };
}

/** Snapshot of "who can do what" at the moment the party bumps a
 *  locked tile. Built once when the dialog opens so the overlay can
 *  enable / disable rows without re-querying the kernel. */
export interface LockEncounterOptions {
  /** Cell the party bumped. The dialog displays this; the kernel
   *  uses it as the unlock target when an attempt succeeds. */
  pos: Position;
  /** Member who would pick the lock (Thief preferred, else
   *  Ranger ≥ L3). Null when no one in the party qualifies. */
  picker: SimCharacter | null;
  /** Total Lockpick charges across the party stash. 0 disables
   *  the Pick Lock row even when a `picker` exists. */
  lockpickCharges: number;
  /** Member who would cast Knock. Null when none qualifies. */
  knockCaster: SimCharacter | null;
  /** MP cost — `null` when no knock spell is loaded. The row says
   *  "insufficient MP" when the caster exists but is too poor. */
  knockMpCost: number | null;
  /** A usable key in the party stash that fits this door, or null
   *  when the party carries none. "Usable key" = the first inventory
   *  entry whose catalog `item_type === "key"` (and, once the
   *  multi-lock system lands, whose `opens` matches the door's
   *  `lock_type` — generic for now). The key is CONSUMED when used:
   *  unlike Pick Lock / Cast Knock there's no roll, success is
   *  guaranteed, and one key is spent. Carries the id + display name
   *  so the overlay can label the row ("Use Key — Iron Key") and the
   *  host can remove the right entry from the persisted inventory. */
  usableKey: { id: string; name: string } | null;
}

/** Snapshot of the encounter the party just triggered. Three flavours:
 *
 *   - "boss":   party stepped onto a Monster Spawn lair tile. The
 *               fight uses the lair's `boss_monsters`; winning
 *               destroys the lair.
 *   - "roamer": a roamer the lair previously coughed up caught up
 *               with the party. The fight uses just that roamer's
 *               monster id; winning removes the roamer but leaves
 *               the lair alone.
 *   - "placed": a painted encounter cell's roaming entity caught
 *               the party. The fight uses the encounter's full
 *               roster; winning removes the entity for the rest of
 *               the session (no respawn).
 *
 * The overlay reads this and calls `resolveSpawnEncounter` once
 * the player picks an outcome. */
export interface SpawnEncounterOptions {
  kind: "boss" | "roamer" | "placed";
  /** Display name shown in the overlay banner. For boss / roamer
   *  this is the lair name; for placed encounters it's the
   *  encounter name. */
  name: string;
  /** Free-form flavour text below the banner. */
  description?: string;
  /** Cell the encounter sources from. Boss → the lair the party
   *  stepped onto; roamer → the originating lair; placed → the
   *  cell the encounter was painted on. */
  sourcePos: Position;
  /** Roster the fight uses. Boss → `spawn.boss_monsters`; roamer →
   *  `[roamer.monsterId]`; placed → `encounter.monsters`. */
  monsters: ReadonlyArray<string>;
  /** The lair record. Populated for boss / roamer kinds; null for
   *  placed encounters. */
  spawn: SimSpawn | null;
  /** The encounter record. Populated for placed kind; null for
   *  boss / roamer. */
  encounter: SimEncounterRef | null;
  /** Id of the roamer that triggered a "roamer" fight (so resolve
   *  removes the right entry). Null for boss / placed kinds. */
  roamerId: string | null;
  /** Id of the placed encounter entity that triggered a "placed"
   *  fight. Null for boss / roamer kinds. */
  placedEncounterId: string | null;
  /** Optional Map id (from maps.json) the host should use as the
   *  battle arena. Sourced from the matching catalog record's
   *  `custom_map` field — `spawn.custom_map` for boss / roamer kinds,
   *  `encounter.custom_map` for placed kinds. Null falls back to the
   *  generic green-field arena. The kernel doesn't load maps itself;
   *  it just carries the id so the host can resolve it against its
   *  already-loaded maps catalog. */
  customMapId: string | null;
}

/** Result returned by `attemptPickLock` / `attemptKnock` so the
 *  overlay can show the dice math and the human-friendly outcome
 *  line before closing itself. */
export interface LockAttemptResult {
  kind: "pick" | "knock" | "key";
  success: boolean;
  roll: number;
  mod: number;
  total: number;
  dc: number;
  /** Caster name + roll math for the combat log / overlay banner.
   *  For a key, this is the flat "the Iron Key turns in the lock"
   *  line — keys have no roll, so `roll/mod/total/dc` are all 0. */
  message: string;
  /** Set only on a successful `kind: "key"` result — the catalog id
   *  of the key that was consumed. The host removes one of this id
   *  from the persisted party inventory (the kernel already dropped
   *  it from its in-session copy). Absent for pick / knock, which
   *  consume non-persistent in-session resources (lockpick charges /
   *  MP) the host doesn't mirror to the save. */
  consumedItemId?: string;
}

/** Events the sim emits back to the host. Hosts decide what to show:
 *  the editor pipes "linked" to a router.push; the play scene will
 *  call its own map loader. */
export type SimEvent =
  | { kind: "moved"; from: Position; to: Position }
  | { kind: "blocked"; pos: Position; direction: Direction; reason: "off_grid" | "blocked" }
  | {
      kind: "linked";
      from: Position;
      to: Position;
      link: { map_id: string; x: number; y: number; fall?: boolean };
      /** True when the party crossed the portal while aboard a boat
       *  (the sail-onto-linked-water path). The host should mount the
       *  destination map with `initialOnBoat: true` + the matching
       *  boat sprite so the same vessel keeps carrying the party on
       *  the other side instead of vanishing on arrival. False for
       *  ordinary on-foot link traversal. */
      onBoat: boolean;
      /** Sprite key of the boat the party rode through the portal.
       *  `null` whenever `onBoat` is false; non-null and identifying
       *  the boat the host should render on the destination cell
       *  when `onBoat` is true. */
      boatSprite: string | null;
    }
  /** Fired INSTEAD of `linked` / `dungeon_entered` when the party
   *  steps onto a link or dungeon-entrance cell flagged
   *  `show_link_placard`. The kernel does NOT traverse / enter — it
   *  holds while the host shows a confirm placard (the host resolves
   *  the destination's name / description / explored state from its
   *  catalogs + save). On confirm the host performs the same
   *  transition it would for `linked` / `dungeon_entered`; on cancel
   *  it simply dismisses. `placeKind` discriminates the payload. */
  | {
      kind: "place_encountered";
      placeKind: "link";
      pos: Position;
      link: { map_id: string; x: number; y: number };
      /** Set when the link is a generated-dungeon staircase. */
      stairs?: "up" | "down";
    }
  | {
      kind: "place_encountered";
      placeKind: "dungeon";
      pos: Position;
      dungeonId: string;
      returnPos: Position;
    }
  | { kind: "log"; message: string }
  /** Fired after a successful step onto a cell whose `npc` field is
   *  set. The host opens a dialog overlay; the kernel doesn't render
   *  anything itself. The party stays on the cell — leaving the dialog
   *  is a separate user action. */
  | { kind: "npc_encountered"; npcId: string; pos: Position }
  /** Fired when the party bumps a cell whose `counter` field is set —
   *  an unattended shop / service counter planted on the tile. The
   *  host opens the CounterShopOverlay directly (no NPC dialog in
   *  between). Party stays put, same as the NPC bump model. */
  | { kind: "counter_encountered"; counterId: string; pos: Position }
  /** Fired when the party bumps a cell whose `lore` field is set — a
   *  readable map object. The host opens the reading screen (and
   *  credits a first read). Party stays put, same as a counter. */
  | { kind: "lore_encountered"; loreId: string; pos: Position }
  /** Fired when the party bumps a cell whose `board` field is set — a
   *  notice board. The host lists the quests posted there and lets
   *  the player pick. Party stays put, same as lore. */
  | { kind: "board_encountered"; boardId: string; pos: Position }
  /** Fired when the party steps onto a boat tile from land. The
   *  party-boat sprite shown by the host follows the party from this
   *  point on; the boat cell itself no longer renders a "loose" boat
   *  because the boat is under the party. */
  | { kind: "boarded"; pos: Position }
  /** Fired when the party steps off the boat onto walkable land. The
   *  boat stays behind on the last water cell (`boatAt`) — the host
   *  re-renders a loose boat there. */
  | { kind: "disembarked"; pos: Position; boatAt: Position }
  /** Fired when the party bumps a locked cell. The host opens the
   *  Pick Lock / Cast Knock / Leave dialog and drives the next step
   *  by calling `attemptPickLock` / `attemptKnock` / `dismissLock`.
   *  Movement is gated by `overlaysOpenRef` while the dialog is up. */
  | { kind: "lock_encountered"; options: LockEncounterOptions }
  /** Fired after a successful unlock — the host re-renders the cell
   *  (sprite swap if the door art changes) and re-runs the lighting
   *  pass since `obstructs` may have flipped. */
  | { kind: "lock_resolved"; pos: Position; outcome: "picked" | "knocked" | "unlocked" | "left" }
  /** Fired when the party stumbles into a spawn-driven fight — either
   *  by stepping onto a Monster Spawn lair (boss fight) or by being
   *  caught by a wandering roamer. Host opens the encounter overlay
   *  and calls `resolveSpawnEncounter` once the player picks an
   *  outcome. Movement is gated through `overlaysOpenRef` until the
   *  resolution lands. */
  | { kind: "spawn_encountered"; options: SpawnEncounterOptions }
  /** Fired when the party bumps a cell carrying a `quest` id the
   *  quest catalog recognises. When an NPC stands on the same cell
   *  (a person who gives the quest), `npcId` names them: the host
   *  shows the quest business first (offer, reminder, turn-in) and
   *  otherwise falls back to that NPC's own dialog via
   *  {@link MapSimulation.talkToNpc}. */
  | {
      kind: "quest_encountered";
      questId: string;
      quest: SimQuestRef;
      pos: Position;
      npcId?: string;
    }
  /** Fired after a successful boss fight — the lair has been
   *  destroyed and the cell reverted to plain ground. Host listens
   *  to update the inspector + log, but the cell visual is already
   *  swapped by the kernel via `setCellSprite`. */
  | { kind: "spawn_destroyed"; pos: Position; spawnId: string }
  /** Fired after a placed encounter that was a quest-driven spawn
   *  (id prefix `q-<questId>-<stepIdx>-`) was resolved with "won".
   *  Carries the credit result so the host can render a banner
   *  ("Step complete!", "Quest complete!") and decide whether to
   *  re-open the quest dialog for the end-of-quest handoff. The
   *  underlying `QuestState` is already mutated by the time this
   *  event fires. */
  | {
      kind: "quest_kill_credited";
      questId: string;
      stepIdx: number;
      /** `state.stepKills[stepIdx]` after the increment. */
      killsSoFar: number;
      /** The step's authored `count`. Equal to `killsSoFar` when
       *  `stepCompleted` is true. */
      countTarget: number;
      /** True when this credit flipped the step to complete. */
      stepCompleted: boolean;
      /** True when this credit flipped the QUEST to complete. */
      questCompleted: boolean;
    }
  /** Fired when the party steps onto a cell whose `dungeon` field is
   *  set. The host transitions the simulator into the procedurally-
   *  generated dungeon (Phase B). Movement is paused on the kernel
   *  side until the host either swaps the underlying grid (via a
   *  new `MapSimulation` mount) or dismisses the event. The
   *  `returnPos` carries the cell the party stepped *from* so the
   *  host can drop them back there when they exit the dungeon. */
  | {
      kind: "dungeon_entered";
      dungeonId: string;
      pos: Position;
      returnPos: Position;
    }
  /** Fired AFTER the party finishes stepping onto a `trap: true`
   *  cell. The host picks a random alive party member, rolls 3 + d6
   *  damage, applies it, and surfaces a log line. The kernel has
   *  already disarmed the cell (set `trap = false`) before the event
   *  fires so it can't double-trigger. */
  | {
      kind: "trap_triggered";
      pos: Position;
      /** traps.json record id from the cell's `trap_id`, or null for
       *  legacy boolean traps (the host resolves null to the default
       *  record). Optional for backward compat with older emit sites
       *  — absent reads as null. */
      trapId?: string | null;
    }
  /** Fired AFTER the party finishes stepping onto a cell whose `item`
   *  field is set. Carries the item id + the cell coords so the host
   *  can decide what to do — add to inventory, credit a quest's
   *  `retrieve` step, both, or neither. The kernel has already
   *  cleared the cell's item before the event fires so a re-step
   *  doesn't double-fire. */
  | { kind: "item_picked"; itemId: string; pos: Position }
  /** Fired when the party bumps a cell whose `item` is a treasure
   *  chest (the item record carries `is_chest: true` in the catalog
   *  passed to the sim). Distinct from `item_picked` in two ways:
   *
   *    1. Pre-movement — the party stops at the chest, just like the
   *       NPC / counter / lock bumps. Host opens the Chest dialog
   *       with Open + Leave choices; only Open delivers the loot.
   *       On Leave the cell keeps the chest in place.
   *    2. The kernel does NOT clear the cell's `item` field here.
   *       The host owns the clear path — it fires after the player
   *       accepts the Open via `clearCellItem(col, row)` (added on
   *       the kernel for that purpose). This keeps a chest the
   *       player closed without opening from disappearing.
   *
   *  Cell `pos` is the chest's cell, not the party's. */
  | {
      kind: "chest_encountered";
      chestId: string;
      pos: Position;
      /** The cell's own stash (`SimCell.loot`) when the author set
       *  one — the host gives this instead of the catalog record's
       *  `contents`. Absent → use the catalog contents. */
      loot?: ChestContents;
    }
  /** Fired once per NPC (or quest giver) that drifted to a new cell
   *  on this turn's wander pass. The grid mutation (`npc` / `quest`
   *  field follows the entity) has already landed by the time this
   *  event fires — the host just needs to reposition the matching
   *  overlay Image and re-run anything keyed off cell coords (the
   *  quest-glow halo, in particular). A single party step can emit
   *  several of these in row-major order. `npcId` and `questId` are
   *  both surfaced so a cell carrying both (a person who hands out
   *  a quest) lights up both overlay tracks on the host. */
  | {
      kind: "npc_moved";
      from: Position;
      to: Position;
      npcId?: string;
      questId?: string;
    }
  /** An NPC left the map (e.g. a freed prisoner heading for the
   *  surface) — see {@link MapSimulation.removeNpc}. The host drops the
   *  NPC's overlay sprite at `pos`. */
  | { kind: "npc_removed"; npcId: string; pos: Position }
  /** An NPC came onto the map while the party was on it — see
   *  {@link MapSimulation.placeNpc}. The host adds their sprite. */
  | { kind: "npc_placed"; npcId: string; pos: Position }
  /** Fired when the party passes a turn in place via {@link MapSimulation.waitTurn}
   *  (Space). A move emits `moved`; a wait emits this so the host can run
   *  per-turn effects (e.g. passive HP/MP regen on restful maps) for both
   *  stepping AND skipping a turn. Carries no payload — the party didn't
   *  move, so the host reads its current position / map as needed. */
  | { kind: "waited" }
  /** Emitted whenever the *visible* simulation state changes — host
   *  uses this to re-render its panel (HP bars, torch countdown, …). */
  | { kind: "state" };

export type SimEventListener = (event: SimEvent) => void;

/** Snapshot of the simulation state the host renders in its UI.
 *  This is what the SimPanel reads — never the live mutable fields. */
export interface SimSnapshot {
  pos: Position;
  party: SimParty;
  activeMembers: ReadonlyArray<SimCharacter>;
  lightRange: number;
  /** Captured at construction so the panel can show class names from
   *  ids without re-fetching the catalog. */
  classNameById: ReadonlyMap<string, string>;
  raceNameById: ReadonlyMap<string, string>;
  /** True iff at least one currently-active roster member's race
   *  grants the `infravision` ability. UI controls gate on this:
   *  no ability holders → the activation button is hidden, since
   *  there's no one in the party who could engage it. */
  partyHasInfravision: boolean;
  /** Live mutation state, exposed so long-lived hosts (dungeon
   *  sessions) can snapshot and write back to their store on each
   *  state event. Sets are exposed as ReadonlySet — the host
   *  should clone before storing if it intends to mutate. */
  unlockedCells: ReadonlySet<string>;
  defeatedEncounters: ReadonlySet<string>;
  destroyedLairs: ReadonlySet<string>;
  /** Quest ids the party has accepted. Persisted on the save so a
   *  reload doesn't re-offer them and the quest log knows what's
   *  active. */
  acceptedQuests: ReadonlySet<string>;
  /** Loose boats currently parked on the map — `"col,row"` →
   *  sprite key. Hosts that persist across sessions snapshot this
   *  so a boat the party left at a dock is still parked there on
   *  reload. Excludes the boat the party is currently riding (if
   *  any) — that one is tracked via `currentBoatSprite`. */
  boatPositions: ReadonlyMap<string, string>;
  /** Cells whose authored `item` has been consumed during this
   *  session (or carried in from a prior one). Hosts persist this
   *  in their per-map save delta so a map re-mount can clear the
   *  same cells before the scene paints. */
  pickedItemCells: ReadonlySet<string>;
  /** True iff the party is currently riding a boat. Persisted across
   *  link / quit boundaries so a reload mid-voyage drops the player
   *  back into the boat at their saved cell. */
  onBoat: boolean;
  /** Sprite key of the boat the party is currently riding, or null
   *  when on foot. Paired with `onBoat`; restored on construction
   *  via `initialCurrentBoatSprite`. */
  currentBoatSprite: string | null;
}

export interface MapSimulationOptions {
  grid: SimGrid;
  party: SimParty;
  catalog: SimCatalog;
  /** Repel-aura knobs for the priest's Push spell — while the
   *  party's `repel_monsters_steps` counter is live, monsters
   *  within `radius` Chebyshev tiles flee `distance` cells per
   *  party step instead of pursuing. The host derives these from
   *  the `repel_monsters` effect record's params; defaults match
   *  the default module's catalog (radius 3, distance 1). */
  repelAura?: { radius: number; distance: number };
  /** Class id → display name lookup. The panel uses this for the
   *  per-member roster line. The kernel itself doesn't consult it. */
  classNameById: ReadonlyMap<string, string>;
  bridge: SceneBridge;
  /** Optional override for where the party spawns. Defaults to
   *  party.start_position. The editor passes this when entering a
   *  map via a link (entryCol/entryRow from the previous map). */
  startAt?: Position;
  /** Pre-populated unlocked-cell set — `"col,row"` keys from a
   *  prior session on this same grid. Used by long-lived hosts
   *  (dungeon sessions) so a door the party picked stays open
   *  after leaving + returning to the floor. Optional; default
   *  empty. */
  initialUnlockedCells?: ReadonlySet<string>;
  /** Pre-populated defeated-encounter set — `"col,row"` source
   *  cells whose placed encounter has already been resolved.
   *  Filters the placed-encounter seed pass so a re-mount of the
   *  same floor doesn't respawn already-killed enemies. Optional;
   *  default empty. */
  initialDefeatedEncounters?: ReadonlySet<string>;
  /** Pre-populated destroyed-lair set — `"col,row"` keys of
   *  Monster Spawn cells that have been cleared in a previous
   *  session. Used by overworld re-mounts so a destroyed lair
   *  stays quiet. Default empty. */
  initialDestroyedLairs?: ReadonlySet<string>;
  /** Pre-populated accepted-quest set — quest ids the party has
   *  already accepted in a prior session. Filters the
   *  `quest_encountered` emit so a quest tile doesn't re-offer
   *  the same dialog every time the party walks past. Default
   *  empty. */
  initialAcceptedQuests?: ReadonlySet<string>;
  /** Pre-populated loose-boat positions — `"col,row"` → sprite
   *  key. Overrides the per-cell `boat: true` scan so a save can
   *  restore the WORLD's boat layout (boats the party moved + left
   *  elsewhere). When omitted, the kernel falls back to scanning
   *  the grid for cells with `boat: true`. */
  initialBoatPositions?: ReadonlyMap<string, string>;
  /** Pre-populated picked-item cells — `"col,row"` keys for cells
   *  whose authored `item` was already collected in a prior session
   *  (regular walk-onto pickup or chest-Open). The kernel applies
   *  these clears to the grid at construction so re-entering a map
   *  doesn't re-spawn items the party has already taken. Default
   *  empty — a fresh save sees the authored items. */
  initialPickedItemCells?: ReadonlySet<string>;
  /** Whether the party starts mounted on a boat. When true,
   *  `initialCurrentBoatSprite` should also be supplied so the host
   *  can render the right sprite under the party. Defaults to false
   *  (party starts on foot).
   *
   *  Two callers set this today:
   *    1. Save-restore for a session that ended mid-voyage.
   *    2. Boat link traversal — the source sim's `linked` event
   *       carries `onBoat` + `boatSprite`; the host pipes them into
   *       these options when mounting the destination map so the same
   *       vessel keeps carrying the party on the other side. When set
   *       this way the spawn rule trusts `startAt` even if the link
   *       target is a non-walkable water cell (analogous to teleport's
   *       "designer's coord is authoritative" rule). */
  initialOnBoat?: boolean;
  /** Boat sprite the party is currently riding. Paired with
   *  `initialOnBoat`; ignored when that's false. */
  initialCurrentBoatSprite?: string | null;
  /** Quest definitions parsed from the module's adventures. The sim runs the
   *  v2-structured kill-step pass at construction so any active step
   *  targeting `currentLocation` drops its encounter onto the map
   *  alongside the painted ones. Empty / omitted = no quest-driven
   *  placements (the painted-cell pipeline still runs unchanged). */
  questDefs?: ReadonlyArray<QuestDef>;
  /** Per-quest state map. Source of truth for "is this quest active?"
   *  and "how many kills credit so far?". Typically
   *  `gameState.moduleQuestStates`. Required when `questDefs` is
   *  non-empty; otherwise no quest is `active` and the kill-step
   *  pass no-ops. */
  questStates?: ReadonlyMap<string, QuestState>;
  /** What location this sim represents — `{ kind: "map", mapId }`
   *  for an overworld / town / building map; `{ kind: "dungeon",
   *  dungeonId, dungeonLevel }` for a dungeon floor. Fed to
   *  {@link activeKillStepsAt} so only steps that match drop their
   *  encounters here. Omitted = no quest-driven placements. */
  currentLocation?: CombatLocation;
  /** Enable the per-turn NPC / quest-giver wander pass — each
   *  cell carrying an `npc` or `quest` tag gets a wander roll to
   *  drift one cardinal tile. The pass mutates the grid in place
   *  (the tag follows the entity into its new home), so hosts
   *  that share the grid reference with an authoring surface
   *  (the map editor) should leave this off to keep designer
   *  state pristine. The live /play runtime opts in; the editor's
   *  sim mode and the test suite opt out unless they're explicitly
   *  exercising the feature. Defaults to `false`. */
  enableNpcWander?: boolean;
  /** Per-NPC wander gate, keyed by NPC id (the cell's `npc` value).
   *  Return false for NPCs whose behavior keeps them in place
   *  ("dance" / "still"). Omitted → every NPC wanders. Quest-only
   *  giver cells (no `npc` id) always wander, as before. */
  npcCanWander?: (npcId: string) => boolean;
  /** Live game-clock reader (total minutes since epoch). Gates lairs
   *  that set `active_time_of_day` / `active_moon_phases`: an inactive
   *  lair stops spawning and its roamers slink away. Omitted (editor
   *  sim, tests) or returning null → every lair counts as active. */
  getClockMinutes?: () => number | null;
  /** True while a living party member has a Light-granting item
   *  equipped (Sun Sword) — the party then carries Light permanently,
   *  on top of any torch / spell. Omitted = never. Call
   *  {@link MapSimulation.refreshLight} after equipment changes so the
   *  map relights without waiting for the next step. */
  getItemLight?: () => boolean;
}

/** The simulation controller. One per active sim session; mounted by
 *  the host when sim mode turns on, destroyed when it turns off. */
export class MapSimulation {
  private readonly bridge: SceneBridge;
  private readonly grid: SimGrid;
  private readonly catalog: SimCatalog;
  private readonly classNameById: ReadonlyMap<string, string>;
  private readonly raceNameById: ReadonlyMap<string, string>;
  private readonly activeMembers: ReadonlyArray<SimCharacter>;
  private readonly listeners = new Set<SimEventListener>();
  private readonly disposeKeyListener: () => void;
  private party: SimParty;
  private pos: Position;
  /** True iff the party is currently aboard a boat. Maintained by
   *  stepInDirection — see board / sail / disembark branches. */
  private onBoat = false;
  /** Sprite key of the boat the party is currently riding. Captured
   *  on board (from the cell's sprite) and used on disembark so the
   *  boat dropped back onto the map keeps its identity — e.g. a
   *  pirate ship doesn't become a frigate after a single round-trip. */
  private currentBoatSprite: string | null = null;
  /** Cells that currently hold a "loose" boat the party isn't aboard.
   *  Seeded at construction from cells flagged `boat: true`. Maps
   *  "col,row" → sprite so each boat carries its own visual when it's
   *  picked up + put down again. */
  private readonly boatPositions = new Map<string, string>();
  /** Cells the party has unlocked during THIS sim run. Looked up
   *  inside `isCellLocked` so the lock encounter doesn't re-fire
   *  every time the party steps near the same door. We keep the
   *  original grid untouched — exiting the simulator returns the
   *  map to its authored state.
   *
   *  Seeded from `MapSimulationOptions.initialUnlockedCells` so a
   *  host (like a long-lived dungeon session) can re-mount the
   *  same floor without forgetting which doors were already
   *  picked. */
  private readonly unlockedCells: Set<string>;
  /** Live lock encounter while the dialog is up. Cleared by
   *  `attemptPickLock` (on success or failure-with-charge-consumed),
   *  `attemptKnock`, or `dismissLock`. */
  private pendingLock: LockEncounterOptions | null = null;
  /** Spawns catalog, keyed by `SimSpawn.id` for fast cell→lair lookup. */
  private readonly spawnCatalog: ReadonlyMap<string, SimSpawn>;
  /** Monsters catalog, keyed by `SimMonsterRef.id` for sprite resolution. */
  private readonly monsterCatalog: ReadonlyMap<string, SimMonsterRef>;
  /** Encounters catalog, keyed by `SimEncounterRef.id` for placed-
   *  encounter resolution. */
  private readonly encounterCatalog: ReadonlyMap<string, SimEncounterRef>;
  /** Quests catalog, keyed by `SimQuestRef.id` for cell→quest lookup
   *  when emitting `quest_encountered`. */
  private readonly questCatalog: ReadonlyMap<string, SimQuestRef>;
  /** Item ids whose catalog record carries `is_chest: true`. Looked
   *  up by the bump pipeline to decide whether `cell.item` triggers
   *  the chest-encounter dialog (bump-to-open) or the normal
   *  walk-to-pickup flow. Built once at construction so the per-step
   *  read is a single Set.has() call rather than a catalog scan. */
  private readonly chestItemIds: ReadonlySet<string>;
  /** Catalog item ids whose `item_type === "key"` — the items that
   *  can open a locked door (consumed on use). Built once at
   *  construction; the lock dialog scans the party stash against
   *  this. Quest-token "keys" (item_type `"quest_item"`) are NOT in
   *  here, so they can't open doors. */
  private readonly keyItemIds: ReadonlySet<string>;
  /** Catalog id → display name, for labelling the "Use Key" row and
   *  the unlock log line without re-scanning the items array. */
  private readonly itemNameById: ReadonlyMap<string, string>;
  /** Cells whose authored `item` has been consumed during this or a
   *  prior session — `"col,row"` keys. Populated by:
   *
   *   1. The walk-onto `item_picked` path (clears `cell.item` and
   *      records the cell).
   *   2. The chest-Open path via `clearCellItem`.
   *
   *  Snapshotted out to `SavedMapState.pickedItemCells` so the host
   *  can persist it; seeded back on construction via
   *  `initialPickedItemCells` so the kernel can re-apply the clears
   *  to the freshly-loaded catalog grid on a map re-entry / browser
   *  reload. Without this layer, the JSON catalog reloads with all
   *  the authored items back in place every time the player crosses
   *  a link or reopens the game, which read as "the chest I emptied
   *  has refilled itself". */
  private readonly pickedItemCells: Set<string>;
  /** Quest ids the party has accepted. Suppresses the
   *  `quest_encountered` emit on cells whose `quest` id is in this
   *  set. Seeded from `MapSimulationOptions.initialAcceptedQuests`;
   *  mutated by `markQuestAccepted` on the host's Accept path. */
  private readonly acceptedQuests: Set<string>;
  /** Quest definitions, stashed at construction so
   *  {@link refreshQuestPlacements} can re-evaluate active kill steps
   *  mid-session without the host re-passing them. Empty when no
   *  quests were supplied — the refresh path then no-ops. */
  private readonly questDefs: ReadonlyArray<QuestDef>;
  /** Per-quest state. Same lifetime caveat as {@link questDefs}; the
   *  host mutates this (flipping `status` to "active" on Accept) and
   *  calls {@link refreshQuestPlacements} so the sim re-reads it. */
  private readonly questStates: ReadonlyMap<string, QuestState>;
  /** Current combat location — used by the kill-step matcher.
   *  Undefined when the host didn't supply one; the refresh path
   *  then no-ops. */
  private readonly currentLocation: CombatLocation | undefined;
  /** Live roamers — monsters the spawn loop has dropped onto the map.
   *  Mutated each step. Snapshot to the bridge via setRoamerPositions. */
  private roamers: SimRoamer[] = [];
  /** Push-spell aura knobs — see MapSimulationOptions.repelAura. */
  private repelAura: { radius: number; distance: number };
  /** Live placed-encounter entities — one per painted encounter cell,
   *  seeded at construction. Each entity pursues the party every
   *  step until defeated; victory removes the entity for the
   *  session (the source cell stays empty until the sim ends). */
  private placedEncounters: SimPlacedEncounter[] = [];
  /** Cells where the party has defeated the boss and destroyed the
   *  lair. Looked up in the spawn pass + boss-trigger path so a
   *  destroyed cell never fires again. Seeded from
   *  `MapSimulationOptions.initialDestroyedLairs` so a long-lived
   *  host can re-mount the map without re-spawning a cleared lair. */
  private readonly destroyedLairs: Set<string>;
  /** "col,row" keys of placed-encounter cells whose entity has been
   *  defeated. The cell overlay suppression set folds these in so
   *  the static encounter sprite stays hidden after victory.
   *  Seeded from `MapSimulationOptions.initialDefeatedEncounters`
   *  so the placed-encounter pass at construction skips already-
   *  killed entities. */
  private readonly defeatedEncounters: Set<string>;
  /** In-flight spawn encounter while the overlay is up. Cleared by
   *  `resolveSpawnEncounter`. */
  private pendingSpawn: SpawnEncounterOptions | null = null;
  /** Roamers / placed encounters the party just escaped from or
   *  talked down, keyed `r:<roamerId>` / `p:<placedId>` → world steps
   *  left. While calm an entity backs away from the party instead of
   *  pursuing and can't trigger a collision. Session-only (not saved). */
  private readonly calmed = new Map<string, number>();
  /** Ground-tile fallback used by the destroy-lair path. */
  private readonly groundTile: SimCatalog["groundTile"];
  /** Per-step NPC wander toggle — see
   *  {@link MapSimulationOptions.enableNpcWander}. Captured at
   *  construction; not mutable mid-run. */
  private readonly npcWanderEnabled: boolean;
  private readonly npcCanWander?: (npcId: string) => boolean;
  /** See {@link MapSimulationOptions.getClockMinutes}. */
  private readonly getClockMinutes?: () => number | null;
  /** See {@link MapSimulationOptions.getItemLight}. */
  private readonly getItemLight?: () => boolean;
  private disposed = false;

  constructor(opts: MapSimulationOptions) {
    this.bridge = opts.bridge;
    this.grid = opts.grid;
    this.catalog = opts.catalog;
    this.classNameById = opts.classNameById;
    // Spawn + monster catalogs — indexed by id for the spawn pass.
    // Both default to empty so a module without spawns.json still
    // mounts the sim cleanly (the loop just finds nothing to do).
    this.spawnCatalog = new Map(
      (opts.catalog.spawns ?? []).map((s) => [s.id, s]),
    );
    this.monsterCatalog = new Map(
      (opts.catalog.monsters ?? []).map((m) => [m.id, m]),
    );
    this.encounterCatalog = new Map(
      (opts.catalog.encounters ?? []).map((e) => [e.id, e]),
    );
    this.questCatalog = new Map(
      (opts.catalog.quests ?? []).map((q) => [q.id, q]),
    );
    // Build the chest-id set once from the items catalog. The bump
    // pipeline checks `chestItemIds.has(cell.item)` per step; pre-
    // computing avoids a per-step scan of the full items array.
    // Items omitted from `opts.catalog.items` (or with `is_chest`
    // unset) silently take the normal walk-to-pickup path.
    this.chestItemIds = new Set(
      (opts.catalog.items ?? [])
        .filter((it) => it.is_chest === true)
        .map((it) => it.id),
    );
    // Key catalog — ids whose item_type is exactly "key" can open a
    // locked door. Built alongside chestItemIds so the lock dialog's
    // stash scan is a Set.has() per inventory entry, not a catalog
    // walk. Display names cached for the row label + log line.
    this.keyItemIds = new Set(
      (opts.catalog.items ?? [])
        .filter((it) => it.item_type === "key")
        .map((it) => it.id),
    );
    this.itemNameById = new Map(
      (opts.catalog.items ?? []).map((it) => [it.id, it.name ?? it.id]),
    );
    this.acceptedQuests = new Set(opts.initialAcceptedQuests ?? []);
    this.groundTile = opts.catalog.groundTile;
    this.npcWanderEnabled = opts.enableNpcWander ?? false;
    this.npcCanWander = opts.npcCanWander;
    this.getClockMinutes = opts.getClockMinutes;
    this.getItemLight = opts.getItemLight;
    // Mutation state — seeded from per-session options so a host
    // remounting the same grid (e.g. dungeon floor revisits)
    // resumes where it left off. Cloned into new Sets so the
    // caller's references stay theirs to mutate.
    this.unlockedCells = new Set(opts.initialUnlockedCells ?? []);
    this.destroyedLairs = new Set(opts.initialDestroyedLairs ?? []);
    this.defeatedEncounters = new Set(opts.initialDefeatedEncounters ?? []);
    // Picked-item cells — clone the host's set and immediately apply
    // the clears to the grid so any cell whose authored `item` was
    // already consumed in a prior session reads as empty for the
    // rest of the construction pass (item-overlay paint, chest
    // detection, retrieve-step placement). Without this the freshly-
    // loaded JSON catalog re-spawns the item every map mount.
    this.pickedItemCells = new Set(opts.initialPickedItemCells ?? []);
    this.repelAura = {
      radius: Math.max(1, opts.repelAura?.radius ?? 3),
      distance: Math.max(1, opts.repelAura?.distance ?? 1),
    };
    for (const key of this.pickedItemCells) {
      const [cs, rs] = key.split(",");
      const c = Number(cs);
      const r = Number(rs);
      if (!Number.isFinite(c) || !Number.isFinite(r)) continue;
      const cell = cellAt(this.grid, c, r);
      if (!cell) continue;
      (cell as { item?: string }).item = "";
    }
    // Seed placed-encounter entities. Each painted encounter cell
    // spawns one roaming entity at the cell's coords. They start
    // there and march toward the party every step. Defeated cells
    // (from a prior session) are excluded so the entity doesn't
    // re-spawn after a re-mount.
    this.placedEncounters = findPlacedEncounters(
      opts.grid as unknown as ReadonlyArray<
        ReadonlyArray<SpawnCellInfo | null | undefined>
      >,
      this.encounterCatalog,
      this.defeatedEncounters,
    );
    // Quest-driven placements. Every active kill step whose v2
    // `location_kind` / `map_id` / `dungeon_id` / `dungeon_level`
    // matches `currentLocation` gets `step.count` copies of its
    // encounter dropped onto random walkable cells (minus cells
    // already used by painted encounters, the party spawn, NPC
    // homes, and any tile that's not walkable). The resulting
    // entities ride the same `placedEncounters` pipeline as the
    // painted ones, so movement, sprite rendering, and combat
    // resolution all work with no further wiring.
    //
    // The options are also stashed on the sim so the host can call
    // `refreshQuestPlacements()` after flipping a quest's status to
    // "active" mid-session — the freshly active step's encounters
    // appear without a sim teardown / re-mount.
    this.questDefs = opts.questDefs ?? [];
    this.questStates = opts.questStates ?? new Map();
    this.currentLocation = opts.currentLocation;
    if (
      this.currentLocation &&
      this.questDefs.length > 0 &&
      opts.questStates
    ) {
      const rows = activeKillStepsAt(
        this.questDefs,
        this.questStates,
        this.currentLocation,
      );
      if (rows.length > 0) {
        const requests = this.questPlacementRequests(rows);
        const walkable = this.collectQuestPlacementCells(opts);
        const placedQuest = findQuestPlacedEncounters(
          requests,
          this.encounterCatalog,
          walkable,
        );
        if (placedQuest.length > 0) {
          this.placedEncounters = [...this.placedEncounters, ...placedQuest];
        }
      }
    }
    // Cache race id → name so SimPanel can display "Human" rather than
    // "human" without a lookup helper.
    const raceMap = new Map<string, string>();
    for (const r of opts.catalog.races) raceMap.set(r.id, r.name);
    this.raceNameById = raceMap;
    // Resolve the roster's character ids to their full records.
    // Missing ids drop silently; the panel renders a placeholder row.
    const byId = new Map(opts.catalog.characters.map((c) => [c.id, c]));
    const active: SimCharacter[] = [];
    for (const id of opts.party.roster) {
      const c = byId.get(id);
      if (c) active.push(c);
    }
    this.activeMembers = active;
    // Deep-clone the party so step counters mutate locally without
    // touching the editor's loaded record.
    this.party = JSON.parse(JSON.stringify(opts.party)) as SimParty;
    // Pick a spawn that fits THIS map. The party's start_position is
    // authored against the overworld; many maps (towns, dungeons) are
    // smaller and would land the sprite off-canvas. findSpawn falls
    // back to the nearest walkable cell when the preferred one is
    // out of bounds or non-walkable.
    const preferred: Position = opts.startAt
      ? { col: opts.startAt.col, row: opts.startAt.row }
      : {
          col: this.party.start_position.col,
          row: this.party.start_position.row,
        };
    // Arriving aboard a boat — link destinations on water are
    // intentionally non-walkable (water tiles can't be stood on),
    // so `findSpawn` would spiral the party away to the nearest land
    // and leave the boat behind. Trust the host's `startAt` instead
    // when the caller flagged the spawn as boat-borne; only fall back
    // to the spiral search if the coord is out of bounds. Same
    // "designer's coord is authoritative" rule as `teleport`.
    if (opts.initialOnBoat && opts.startAt && cellAt(
      opts.grid,
      opts.startAt.col,
      opts.startAt.row,
    )) {
      this.pos = { col: opts.startAt.col, row: opts.startAt.row };
    } else {
      this.pos = findSpawn(opts.grid, preferred);
    }

    // Seed boat positions. Two paths:
    //   1. A saved game restoring this map — `initialBoatPositions`
    //      carries the boats' last-known cells (party may have moved
    //      them around between sessions). Use that verbatim and skip
    //      the grid scan; the authored `boat: true` cells already
    //      contributed to the saved set when that session ran.
    //   2. Fresh boot (no prior session) — scan the grid for cells
    //      with `boat: true` and snapshot their sprites. Each entry
    //      remembers the cell's sprite so the boat keeps its identity
    //      across pick-up / put-down.
    //
    // Same for `onBoat` + `currentBoatSprite` — saved state wins;
    // otherwise the kernel infers "party started mid-river" by
    // checking whether the spawn cell itself is a boat.
    if (opts.initialBoatPositions) {
      for (const [key, sprite] of opts.initialBoatPositions) {
        this.boatPositions.set(key, sprite);
      }
    } else {
      for (let r = 0; r < opts.grid.length; r++) {
        const row = opts.grid[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          const cell = row[c];
          // A boat moored on top of a water cell (current format) or a
          // legacy boat tile that replaced the water cell.
          if (cell?.boat_sprite) {
            this.boatPositions.set(`${c},${r}`, cell.boat_sprite);
          } else if (cell?.boat) {
            this.boatPositions.set(`${c},${r}`, cell.sprite ?? "");
          }
        }
      }
    }
    if (opts.initialOnBoat) {
      // Restoring mid-voyage. The boat the party is riding shouldn't
      // appear in the loose-boats Map (it's "with the party"); the
      // save side is expected to have excluded the party's boat
      // already, so we don't pop here.
      this.onBoat = true;
      this.currentBoatSprite = opts.initialCurrentBoatSprite ?? null;
    } else {
      const spawnKey = `${this.pos.col},${this.pos.row}`;
      if (this.boatPositions.has(spawnKey)) {
        this.currentBoatSprite =
          this.boatPositions.get(spawnKey) ?? null;
        this.boatPositions.delete(spawnKey);
        this.onBoat = true;
      }
    }

    // Sweep the grid for authored `boat: true` cells that aren't in
    // the live boatPositions map and downgrade them to plain water.
    // This handles two cases:
    //
    //   1. The party spawned on a boat tile (line above deletes it
    //      from boatPositions) — the original cell should not be
    //      walkable on foot once the party sails off.
    //   2. A save is being restored where the party has already moved
    //      boats around in a prior session — `initialBoatPositions`
    //      carries the live layout, and any authored `boat: true`
    //      cell missing from that set was lifted before the save.
    //
    // Mirrors the in-session mutation in stepInDirection's "board"
    // branch so behavior is identical regardless of whether the lift
    // happened this session or a prior one.
    for (let r = 0; r < this.grid.length; r++) {
      const row = this.grid[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        const cell = row[c];
        // Only legacy boat tiles need repair; a cell with a moored
        // `boat_sprite` is already plain water underneath, and the
        // live boatPositions map (not the cell) says whether the boat
        // is still there — the grid itself is never touched.
        if (!cell?.boat || cell.boat_sprite) continue;
        if (this.boatPositions.has(`${c},${r}`)) continue;
        cell.boat = false;
        cell.walkable = false;
        cell.water = true;
      }
    }

    // Initial scene push — the sprite + light source land in place
    // before the first keypress. Boat overlays land at the same time
    // so the static "moored" boats on the map render from frame one.
    this.bridge.setPartyAt(this.pos.col, this.pos.row);
    this.bridge.setBoatPositions(this.snapshotBoats());
    this.bridge.setPartyBoatAt(
      this.pos.col,
      this.pos.row,
      this.onBoat,
      this.currentBoatSprite ?? undefined,
    );
    this.bridge.setPartyLight(this.computeLightSource());
    this.bridge.relight();
    // Initial roamer push so the host clears any stale sprites from
    // a prior session and the texture cache is primed.
    this.bridge.setRoamerPositions?.([]);
    // Initial placed-encounter push — render entities at their source
    // cells. Suppress the static cell overlays so the painted sprite
    // doesn't double up with the live one.
    this.bridge.setPlacedEncounterPositions?.(this.snapshotPlacedEncounters());
    this.bridge.setSuppressedEncounterCells?.(this.suppressedEncounterCells());
    // Initial infravision push — reflects the party.json field (or
    // the default of `false`). The host stores this and consults
    // it on every relight; subsequent toggles come through
    // `setInfravisionActive` below.
    this.bridge.setPartyInfravisionActive?.(
      this.party.infravision_active === true,
    );
    // Final relight AFTER roamer + placed-encounter sprites land
    // in the scene. The earlier `relight()` call ran against the
    // empty sprite lists, so any monsters seeded on construction
    // (a dungeon floor's placed encounters, a save with live
    // roamers) miss the first tint pass and paint at full
    // brightness for one frame. Re-running here pins them to the
    // correct ambient before the first keypress.
    this.bridge.relight();

    // Keyboard input. The bridge owns the actual listener registration
    // so the host can scope it however it likes (window vs. canvas vs.
    // Phaser keyboard manager).
    this.disposeKeyListener = this.bridge.onKey((key) => this.onKey(key));
  }

  /** Manually drive a step. Useful for buttons (e.g., a tap-up control
   *  in a mobile build) and for tests.
   *
   *  Classification order (top wins):
   *    1. NPC bump — never lets the party walk through the cell
   *    2. Off-grid — always blocked
   *    3. Boat boarding — on land stepping onto a loose boat
   *    4. Boat-link — aboard, stepping onto a water tile that carries a
   *       link (sea route to another map); traverses like a land link
   *    5. Boat sailing — already aboard, stepping onto a water-tagged cell
   *    6. Boat disembark — already aboard, stepping onto walkable land
   *    7. Boat blocked — aboard but target is non-water non-walkable
   *       (mountain in the sea, second boat in the way, …)
   *    8. Normal walking — falls through to step()
   */
  /**
   * Touch tap-to-walk: the steps from the party to (col, row), or null
   * when there's no sensible route. Walks only plain ground; tapping an
   * NPC / counter / sign / board / quest giver / chest / locked door /
   * lair / link / boat routes next to it and ends with the bump into
   * it. Not used while the party is aboard a boat (the d-pad sails).
   * The host feeds the steps to `stepInDirection` one at a time.
   */
  planWalkTo(col: number, row: number): Direction[] | null {
    if (this.disposed || this.onBoat) return null;
    return planTapWalk(this.pos, { col, row }, (c, r) => this.tapCellKind(c, r));
  }

  private tapCellKind(c: number, r: number): TapCellKind {
    const cell = cellAt(this.grid, c, r);
    if (!cell) return "blocked";
    const key = `${c},${r}`;
    if (cell.npc || cell.counter || cell.lore || cell.board) return "interact";
    const quest = (cell as { quest?: string }).quest;
    if (quest && this.questCatalog.has(quest)) return "interact";
    if (this.isCellLocked(c, r)) return "interact";
    if (
      cell.spawn &&
      this.spawnCatalog.has(cell.spawn) &&
      !this.destroyedLairs.has(key) &&
      !this.isLairDormant(key)
    ) {
      return "interact";
    }
    if (cell.item && this.chestItemIds.has(cell.item)) return "interact";
    if (this.boatPositions.has(key)) return "interact";
    // Links / dungeon entrances: only ever the destination, never a
    // tile the route passes over (it would whisk the party away).
    if (cell.dungeon || cell.link?.map_id) return "interact";
    if (cell.pit) return "blocked";
    if (!(cell.walkable || this.unlockedCells.has(key))) return "blocked";
    return "open";
  }

  stepInDirection(direction: Direction): void {
    if (this.disposed) return;
    const { dc, dr } = deltaFor(direction);
    const targetCol = this.pos.col + dc;
    const targetRow = this.pos.row + dr;
    const target = cellAt(this.grid, targetCol, targetRow);

    // 0. A person who gives a quest — `npc` and `quest` on one cell.
    //    The quest comes first: the host decides between the quest
    //    overlay and the NPC's own dialog (see quest_encountered).
    {
      const giverQuestId = (target as { quest?: string } | null)?.quest;
      const giverQuest = giverQuestId ? this.questCatalog.get(giverQuestId) : undefined;
      if (target?.npc && giverQuestId && giverQuest) {
        this.emit({
          kind: "quest_encountered",
          questId: giverQuestId,
          quest: giverQuest,
          pos: { col: targetCol, row: targetRow },
          npcId: target.npc,
        });
        return;
      }
    }

    // 1. NPC bump. The party stays put; the host opens a dialog overlay.
    if (target?.npc) {
      this.emit({
        kind: "npc_encountered",
        npcId: target.npc,
        pos: { col: targetCol, row: targetRow },
      });
      return;
    }

    // 1.1. Quest-tile bump with no NPC on it (older data) — acts like
    //    a static giver standing on the tile: the party can't walk through them,
    //    bumping always opens the dialog. The kernel doesn't filter
    //    on acceptedQuests here; the host decides whether to show
    //    the offer (Accept / Decline) or an in-progress reminder.
    //    Cells where the quest id doesn't resolve in the catalog
    //    fall through silently — broken authoring shouldn't trap
    //    the party.
    const targetQuestId = (target as { quest?: string } | null)?.quest;
    if (targetQuestId) {
      const quest = this.questCatalog.get(targetQuestId);
      if (quest) {
        this.emit({
          kind: "quest_encountered",
          questId: targetQuestId,
          quest,
          pos: { col: targetCol, row: targetRow },
        });
        return;
      }
    }

    // 1.5. Counter bump — unattended shop tile. Same "party stops on
    // bump, host opens overlay" pattern as NPC; the shop modal stacks
    // straight away with no NPC dialog in between.
    if (target?.counter) {
      this.emit({
        kind: "counter_encountered",
        counterId: target.counter,
        pos: { col: targetCol, row: targetRow },
      });
      return;
    }

    // 1.6. Lore bump — a readable map object (bookshelf, plaque,
    // gravestone). Same "party stops on bump, host opens overlay"
    // pattern as a counter, so it works on walkable and solid tiles.
    if (target?.lore) {
      this.emit({
        kind: "lore_encountered",
        loreId: target.lore,
        pos: { col: targetCol, row: targetRow },
      });
      return;
    }

    // 1.7. Notice board bump — quests posted for the taking. Same
    // "party stops on bump, host opens overlay" pattern as lore.
    if (target?.board) {
      this.emit({
        kind: "board_encountered",
        boardId: target.board,
        pos: { col: targetCol, row: targetRow },
      });
      return;
    }

    // 2. Off-grid.
    if (!target) {
      this.emit({
        kind: "blocked",
        pos: { ...this.pos },
        direction,
        reason: "off_grid",
      });
      this.emit({ kind: "log", message: "Edge of the map." });
      return;
    }

    // 2.5. Locked-tile bump — overrides walkable / boat checks so a
    // designer-marked locked door fires the unlock dialog even if the
    // tile's base `walkable` is true. The dialog is host-driven; the
    // kernel just holds the encounter and waits for one of the
    // `attempt*` / `dismissLock` calls to come back in.
    if (this.isCellLocked(targetCol, targetRow)) {
      const options = this.buildLockOptions({ col: targetCol, row: targetRow });
      this.pendingLock = options;
      this.emit({ kind: "lock_encountered", options });
      this.emit({ kind: "log", message: "The door is locked." });
      return;
    }

    // 2.6. Monster Spawn lair bump — same "encounter overrides
    // walkable" pattern as locks. A lair is a thing the party
    // *attacks*, not stands on; designers commonly author them as
    // unwalkable so the cell reads as a structure. Without this
    // pre-walkable check the party would bounce off "Something
    // blocks the way" without ever engaging the boss. The post-move
    // boss check below handles the (rare) case where the lair tile
    // is authored as walkable; this one handles the (common) case
    // where it isn't.
    //
    // Gated on `!this.onBoat` — a boat-borne party brushing past a
    // lair on the shore doesn't engage. A land creature can't fight
    // a thing sitting on the water; the encounter only opens when
    // the party returns to land + walks onto the lair on foot.
    if (!this.onBoat) {
      const bumpBoss = this.spawnOptionsForLair({ col: targetCol, row: targetRow });
      if (bumpBoss) {
        this.pendingSpawn = bumpBoss;
        this.emit({ kind: "spawn_encountered", options: bumpBoss });
        this.emit({
          kind: "log",
          message: `Approach Lair: ${bumpBoss.name}`,
        });
        this.emit({ kind: "state" });
        return;
      }
    }

    // 2.7. Treasure-chest bump. A cell whose `item` resolves to an
    // items-catalog record flagged `is_chest: true` blocks movement
    // and emits `chest_encountered` instead of routing through the
    // post-move `item_picked` pickup path. The host opens an Open /
    // Leave dialog; only the Open path delivers the contents AND
    // clears the cell's `item` (via `clearCellItem` below). Leave
    // keeps the chest in place so the player can come back.
    //
    // Sits AFTER lock + spawn checks so designers can stack a
    // locked chest (cell.locked + chest item) — the unlock dialog
    // fires first; the next step bumps the chest. Sits BEFORE the
    // walkable check + movement commit so the party always stops
    // at the cell rather than walking through and emitting
    // `item_picked` after.
    const chestId = target.item;
    if (chestId && this.chestItemIds.has(chestId)) {
      this.emit({
        kind: "chest_encountered",
        chestId,
        pos: { col: targetCol, row: targetRow },
        ...(target.loot ? { loot: target.loot } : {}),
      });
      this.emit({ kind: "log", message: "A treasure chest!" });
      return;
    }

    const targetKey = `${targetCol},${targetRow}`;
    // The live `boatPositions` map is the ONLY source of truth for
    // "is there a boat here right now." The cell's authored
    // `boat: true` flag seeds that map at construction (see the
    // grid scan in the constructor) but must not be consulted again
    // afterward — once the party boards and sails away, the cell's
    // flag is stale (the cell is now plain water). Reading it here
    // is how revisits to a former boat tile re-spawned a fresh boat.
    const targetHasBoat = this.boatPositions.has(targetKey);
    /** Sprite of the boat at the target cell. Pulled from the live
     *  boatPositions map; falls back to the cell's own sprite only
     *  as a defensive default for the edge case where the map has
     *  a boat-sprited cell whose row didn't make it into the seed
     *  (shouldn't happen, but the prior behavior tolerated it). */
    const targetBoatSprite =
      this.boatPositions.get(targetKey) ?? target.sprite ?? "";
    const targetIsWater = isWaterCell(target);
    // Bridge semantics — palette tiles flagged `boat_passable` (e.g.
    // wooden footbridges) accept a sailing boat as if they were
    // water. The renderer paints a "bridge top" overlay above the
    // party-boat sprite so the vessel reads as passing UNDER the
    // structure. Distinct from `tag === "water"` because the tile is
    // also walkable on foot — the foot-walk branch below sees no
    // change.
    const targetIsBoatPassable = target.boat_passable === true;
    const targetSailable = targetIsWater || targetIsBoatPassable;

    // Decide the kind. Boat-aware classification first, then fall
    // through to the normal walking path for the on-land non-boat case.
    type MoveKind =
      | "walk"
      | "board"
      | "sail"
      | "disembark"
      | "blocked-boat"
      | "linked"
      | "blocked";
    // "Locked door is now open" promotion — a cell flagged `locked`
    // typically also carries `walkable: false` (a locked door tile
    // can't be stood on). Once the party successfully picks or
    // knocks the lock, treat the cell as walkable for the rest of
    // the sim run so the door actually opens. Without this the
    // unlock dialog succeeds but the player still bounces off the
    // door with "Something blocks the way" — looks identical to
    // "still locked" from the player's POV.
    const wasUnlocked = this.unlockedCells.has(targetKey);
    const targetWalkable = target.walkable || wasUnlocked;
    let kind: MoveKind;
    if (this.onBoat) {
      if (targetHasBoat) kind = "blocked-boat";
      // Sailing onto a water tile that carries a link traverses the
      // portal just like a footstep onto a linked land tile would.
      // Checked before the plain "sail" branch so authored link cells
      // on water (sea routes between maps) actually fire.
      else if (targetSailable && target.link && target.link.map_id)
        kind = "linked";
      // Bridge tiles (`boat_passable: true`) and water tiles both
      // sail-through. Order matters: a bridge tile is ALSO walkable,
      // so we have to commit to "sail" here rather than letting it
      // fall through to the disembark branch — the player aboard a
      // boat sliding under a bridge should keep sailing, not pop
      // out onto the bridge deck. Disembark stays reserved for plain
      // walkable land.
      else if (targetSailable) kind = "sail";
      else if (targetWalkable) kind = "disembark";
      else kind = "blocked";
    } else {
      if (targetHasBoat) kind = "board";
      else if (!targetWalkable) kind = "blocked";
      else if (target.link && target.link.map_id) kind = "linked";
      else kind = "walk";
    }

    // 6 / blocked branches first — these don't move the party.
    if (kind === "blocked" || kind === "blocked-boat") {
      const message =
        kind === "blocked-boat"
          ? "Another boat is in the way."
          : this.onBoat
            ? "The boat can't go there."
            : "Something blocks the way.";
      this.emit({
        kind: "blocked",
        pos: { ...this.pos },
        direction,
        reason: "blocked",
      });
      this.emit({ kind: "log", message });
      return;
    }

    // Confirm placard for a flagged link tile — hold here instead of
    // traversing. The host shows the destination placard and only
    // crosses on confirm (re-running the same link transition via its
    // `linked` handler). Plain (unflagged) links fall through to the
    // immediate traversal in the commit block below, unchanged.
    if (kind === "linked" && target.show_link_placard && target.link?.map_id) {
      this.emit({
        kind: "place_encountered",
        placeKind: "link",
        pos: { col: targetCol, row: targetRow },
        link: target.link,
        stairs: target.stairs,
      });
      this.emit({
        kind: "log",
        message: target.stairs
          ? `Stairs lead ${target.stairs} from here.`
          : "A path leads onward from here.",
      });
      return;
    }

    // Movement commits — same side-effects regardless of move kind.
    const from = { ...this.pos };
    const to: Position = { col: targetCol, row: targetRow };
    // Capture the cell the party is leaving BEFORE updating pos —
    // disembark drops the boat here.
    const leftFrom = { ...this.pos };
    this.pos = to;
    // Step counters tick AFTER movement: a torch with 1 step left
    // lights the tile you step onto, then burns out. Matches v1.
    this.party = { ...this.party, ...tickPartyTimers(this.party) };
    this.bridge.setPartyAt(to.col, to.row);

    // Boat state side-effects.
    if (kind === "board") {
      // Lift the boat off the world map (it's under the party now).
      // The cell's render texture swaps to water on the scene side;
      // we remember the boat's sprite so disembark can put it back.
      this.currentBoatSprite = targetBoatSprite;
      this.boatPositions.delete(targetKey);
      this.onBoat = true;
      // Mutate the source cell's underlying terrain to plain water.
      // Without this, the authored `boat: true` + `walkable: true`
      // flags would let the party walk back onto the tile on foot
      // (now a water hex visually but still a walkable boat tile
      // by data) — and a stale `boat:true` flag would risk other
      // code paths treating the cell as a boat anchor. The cell is
      // now indistinguishable from any other water tile: sailable
      // by a boat, blocked on foot. The mutation is in-memory; on
      // save reload, the constructor re-applies the same mutation
      // (see the seed-time pass after boatPositions/onBoat are set).
      // A boat moored on top of a cell (`boat_sprite`) leaves the
      // cell untouched — it's already water, and boatPositions is the
      // source of truth (the editor's sim shares the authored grid,
      // so the kernel must not edit it). Legacy boat tiles still get
      // downgraded to water.
      if (!target.boat_sprite) {
        target.boat = false;
        target.walkable = false;
        target.water = true;
      }
      this.bridge.setBoatPositions(this.snapshotBoats());
      this.bridge.setPartyBoatAt(to.col, to.row, true, targetBoatSprite);
      this.emit({ kind: "boarded", pos: { ...to } });
      this.emit({ kind: "log", message: "You board the boat." });
    } else if (kind === "sail") {
      // Boat moves with the party — no change to boatPositions or
      // the scene's tracked sprite, just a position update.
      this.bridge.setPartyBoatAt(to.col, to.row, true);
    } else if (kind === "disembark") {
      // Boat stays behind on the cell the party just left. The
      // scene swaps that cell's texture back to the boat sprite.
      const droppedSprite = this.currentBoatSprite ?? "";
      this.boatPositions.set(
        `${leftFrom.col},${leftFrom.row}`,
        droppedSprite,
      );
      this.onBoat = false;
      this.currentBoatSprite = null;
      this.bridge.setBoatPositions(this.snapshotBoats());
      this.bridge.setPartyBoatAt(to.col, to.row, false);
      this.emit({
        kind: "disembarked",
        pos: { ...to },
        boatAt: leftFrom,
      });
      this.emit({
        kind: "log",
        message: "You step ashore. The boat waits behind you.",
      });
    }

    // Linking while aboard — none of the boat side-effect branches above
    // fire for kind="linked", so keep the boat sprite glued under the
    // party for the brief frame before the host transitions to the new
    // map. Visually it reads as the boat carrying the party through
    // the portal rather than vanishing on the source tile.
    if (kind === "linked" && this.onBoat) {
      this.bridge.setPartyBoatAt(to.col, to.row, true);
    }

    // Lighting re-pass after the party (and any boat) has moved.
    this.bridge.setPartyLight(this.computeLightSource());
    this.bridge.relight();

    // Linked traversal — same emit ordering as the pre-boat version.
    if (kind === "linked" && target.link) {
      this.emit({ kind: "moved", from, to });
      this.emit({
        kind: "linked",
        from,
        to,
        link: target.link,
        // Forward the boat state at the moment of traversal so the
        // host can mount the destination map already aboard. Captured
        // here (not on the destination side) because the source sim
        // is the only one that knows which boat the party was riding.
        onBoat: this.onBoat,
        boatSprite: this.onBoat ? this.currentBoatSprite : null,
      });
      this.emit({
        kind: "log",
        message: `Link → ${target.link.map_id}@${target.link.x},${target.link.y}`,
      });
      this.emit({ kind: "state" });
      return;
    }

    this.emit({ kind: "moved", from, to });
    // Surface on-step tile text two ways: in the scrolling sim log
    // (durable, lets the player re-read), AND as an in-world floater
    // over the cell (immediate, ambient — the player doesn't have to
    // look away from the map). The bridge's floatText is optional so
    // hosts that haven't wired the renderer yet still log normally.
    const text = (target as unknown as { text?: string }).text;
    if (text) {
      this.emit({ kind: "log", message: text });
      this.bridge.floatText?.(to.col, to.row, text);
    }

    // ── Trap ────────────────────────────────────────────────────────
    // If the cell the party stepped onto hides a trap, disarm it on
    // the cell (so a re-step / re-mount can't refire) and emit
    // `trap_triggered`. The host owns damage application + the log
    // line — the kernel just signals. We check this AFTER the moved
    // emit so listeners see the new position first, but BEFORE the
    // dungeon entrance / spawn / encounter checks since a triggered
    // trap should resolve immediately and the cell is now plain
    // floor for any subsequent effects.
    if (target.trap || target.trap_id) {
      // Catalog-driven traps carry the record id through the event so
      // the host can resolve damage/effect/teleport from traps.json.
      // Legacy boolean traps emit trapId: null — the host resolves
      // those to the default record (dart_trap), falling back to the
      // original 3+d6 when no catalog is available.
      const trapId = target.trap_id ?? null;
      target.trap = false;
      target.trap_id = undefined;
      this.emit({
        kind: "trap_triggered",
        pos: { col: to.col, row: to.row },
        trapId,
      });
    }

    // ── Item pickup ─────────────────────────────────────────────────
    // Same disarm-and-emit pattern as traps. The kernel doesn't care
    // WHY the item is there (authored on the map, dropped by a quest
    // retrieve step's placement pass, future drop systems) — it just
    // signals that the party walked onto it. The host listens and
    // decides whether to add it to inventory, credit a quest, or
    // ignore. Clearing `item` before emit keeps a re-step over the
    // same cell quiet (matches the trap convention).
    const pickupItemId = (target as { item?: string } | null)?.item;
    if (typeof pickupItemId === "string" && pickupItemId.length > 0) {
      (target as { item?: string }).item = "";
      // Persist the pickup so the host can write it into the per-map
      // save delta; the next mount applies the same clear before
      // overlay paint so the item stays gone across link traversal /
      // browser reload. Mirrored on the chest-Open path in
      // `clearCellItem` below.
      this.pickedItemCells.add(`${to.col},${to.row}`);
      this.emit({
        kind: "item_picked",
        itemId: pickupItemId,
        pos: { col: to.col, row: to.row },
      });
    }

    // ── Dungeon entrance ────────────────────────────────────────────
    // If the cell the party just stepped onto carries a `dungeon`
    // id, fire `dungeon_entered` and short-circuit the rest of the
    // step pipeline (spawns / roamers / placed encounters all
    // pause until the host transitions us). The host swaps in a
    // new MapSimulation for the dungeon's first floor; this
    // instance keeps the overworld grid alive in memory so the
    // host can dispose+remount cleanly when the party exits.
    const dungeonId = this.dungeonIdAt(to);
    if (dungeonId) {
      // Confirm placard for a flagged dungeon mouth — hold here
      // (the party stands on the entrance) and let the host show the
      // dungeon placard; it enters on confirm by running the same
      // dungeon_entered transition. Unflagged dungeon tiles descend
      // immediately, the original behaviour.
      const entranceCell = cellAt(this.grid, to.col, to.row);
      if (entranceCell?.show_link_placard) {
        this.emit({
          kind: "place_encountered",
          placeKind: "dungeon",
          pos: { col: to.col, row: to.row },
          dungeonId,
          returnPos: { col: from.col, row: from.row },
        });
        this.emit({
          kind: "log",
          message: "A dungeon entrance yawns before you.",
        });
        this.emit({ kind: "state" });
        return;
      }
      this.emit({
        kind: "dungeon_entered",
        dungeonId,
        pos: { col: to.col, row: to.row },
        returnPos: { col: from.col, row: from.row },
      });
      this.emit({
        kind: "log",
        message: `You descend into the dungeon.`,
      });
      this.emit({ kind: "state" });
      return;
    }

    // ── Spawn subsystem ─────────────────────────────────────────────
    // Order matters here:
    //   1. Boss trigger — if the cell the party just stepped onto is
    //      a live lair, fire the boss encounter NOW. The spawn loop
    //      and roamer pursuit don't run on a step that opens combat
    //      (matches v1 — the player isn't around to be roamed at).
    //   2. Spawn pass — each lair within the scan window rolls its
    //      own spawn_chance.
    //   3. Roamer pursuit — every roamer steps one cell toward the
    //      party. Roamers that land on the party's cell (or
    //      adjacent) trigger a roamer encounter and the pursuit
    //      stops short for the rest of the step.
    // Post-move boss check — handles the rare walkable-lair case
    // where the party physically stands on the lair tile. Gated
    // alongside the pre-walkable bump check above so a boat-borne
    // party doesn't engage land-bound lairs.
    if (!this.onBoat) {
      const bossOptions = this.spawnOptionsForLair(to);
      if (bossOptions) {
        this.pendingSpawn = bossOptions;
        this.emit({ kind: "spawn_encountered", options: bossOptions });
        this.emit({
          kind: "log",
          message: `Approach Lair: ${bossOptions.name}`,
        });
        this.emit({ kind: "state" });
        return;
      }
    }

    this.runWorldAmbiencePass();

    this.emit({ kind: "state" });
  }

  /**
   * Pass a turn WITHOUT moving the party. Ticks the party's per-step
   * counters (a torch burns a step), re-lights, then runs the same
   * world-ambience pass a move does — spawns, roamer / placed-
   * encounter pursuit, and the NPC wander roll. The headline use is
   * unsticking the party when an NPC has wandered into their only
   * exit: wait a beat and the NPC drifts off on its own. Bound to the
   * Space key in `onKey`.
   *
   * Like a move, a wait can END in an encounter — a pursuing roamer
   * that catches up while you dawdle still opens the battle overlay.
   */
  waitTurn(): void {
    if (this.disposed) return;
    // Step counters tick on a wait exactly as they do on a move — a
    // turn passed, so the torch burned a step. Matches the v1
    // convention that the world advances whether or not you stepped.
    this.party = { ...this.party, ...tickPartyTimers(this.party) };
    this.bridge.setPartyLight(this.computeLightSource());
    this.bridge.relight();
    this.emit({ kind: "log", message: "The party waits." });
    this.runWorldAmbiencePass();
    // Signal a turn passed without a move so the host can run per-turn
    // effects (passive regen, …) for waits as well as steps.
    this.emit({ kind: "waited" });
    this.emit({ kind: "state" });
  }

  /**
   * Advance the world one turn's worth of ambience: the spawn pass,
   * roamer + placed-encounter pursuit (with their collision emits),
   * sprite-position snapshots, and the NPC wander roll. Shared by a
   * normal move and by {@link waitTurn} so skipping a turn ticks the
   * world exactly like stepping does. Does NOT emit the final `state`
   * event — the caller does, so it can emit its own preceding log
   * lines (e.g. "The party waits.") first.
   */
  private runWorldAmbiencePass(): void {
    // The spawn pass + roamer pursuit + placed-encounter pursuit all
    // ADVANCE regardless of whether the party is in a boat — roaming
    // monsters keep moving around on shore even when their target
    // sails past. What we gate is the COLLISION emit: a land creature
    // can't engage a boat-borne party, so the spawn_encountered fires
    // only when the party is on foot. Visually the roamer still
    // sprites onto its new cell each step; it just can't catch you.
    this.runSpawnPass();
    const roamerOptions = this.advanceRoamersAndCheckCollision();
    if (roamerOptions && !this.onBoat) {
      this.pendingSpawn = roamerOptions;
      this.emit({ kind: "spawn_encountered", options: roamerOptions });
      this.emit({
        kind: "log",
        message: `A roaming ${this.monsterDisplayName(roamerOptions.monsters[0])} catches up!`,
      });
    }

    // Placed encounters pursue too. Run after roamers so a spawn
    // roamer that's been around longer wins the collision tie-break,
    // but the placed-encounter sprites still update each step. The
    // first one that collides triggers the encounter overlay; if a
    // roamer already triggered this step we still advance the
    // placed entities (so they don't appear frozen behind a paused
    // dialog) but don't open a second overlay.
    const placedOptions = this.advancePlacedEncountersAndCheckCollision();
    if (placedOptions && !this.pendingSpawn && !this.onBoat) {
      this.pendingSpawn = placedOptions;
      this.emit({ kind: "spawn_encountered", options: placedOptions });
      this.emit({
        kind: "log",
        message: `${placedOptions.name} ambushes the party!`,
      });
    }

    this.bridge.setRoamerPositions?.(this.snapshotRoamers());
    this.bridge.setPlacedEncounterPositions?.(this.snapshotPlacedEncounters());

    // ── NPC wander ───────────────────────────────────────────────────
    // Every step, give each wandering NPC / quest giver a chance to drift
    // one cardinal tile. Runs AFTER the spawn + roamer + placed-
    // encounter passes so live monster positions block wander
    // destinations (an NPC won't try to share a tile with a wolf).
    // Skipped when an overlay is about to open — a turn that ends
    // in combat / lock dialog / etc. doesn't tick world ambience.
    // Gated on the opt-in flag so hosts that share the grid with an
    // authoring surface (the editor) don't get their state mutated.
    if (
      this.npcWanderEnabled &&
      !this.pendingSpawn &&
      !this.pendingLock
    ) {
      this.runNpcWanderPass();
    }
  }

  /** Run one NPC wander tick + emit the diff. Pure helper does the
   *  grid mutation; we just hand it an `isOccupied` predicate
   *  covering the dynamic blockers (party, roamers, placed
   *  encounters) and translate each returned move into an
   *  `npc_moved` event so the host can reposition overlays. */
  private runNpcWanderPass(): void {
    const occupied = new Set<string>();
    occupied.add(`${this.pos.col},${this.pos.row}`);
    for (const r of this.roamers) occupied.add(`${r.col},${r.row}`);
    for (const p of this.placedEncounters) occupied.add(`${p.col},${p.row}`);
    const moves: NpcMove[] = runNpcWander(
      this.grid,
      (c, r) => occupied.has(`${c},${r}`),
      Math.random,
      this.npcCanWander
        ? (npcId) => !npcId || this.npcCanWander!(npcId)
        : undefined,
    );
    for (const m of moves) {
      // The destination cell now has the entity's tag(s); rebuild
      // the dynamic-occupied set incrementally so a later move in
      // the same emit loop sees prior wanderers. The pure helper
      // already updated the grid so this is just for the rare case
      // where downstream listeners care.
      occupied.add(`${m.to.col},${m.to.row}`);
      occupied.delete(`${m.from.col},${m.from.row}`);
      this.emit({
        kind: "npc_moved",
        from: m.from,
        to: m.to,
        npcId: m.npcId,
        questId: m.questId,
      });
    }
  }

  /**
   * Politely relocate a specific NPC one tile — the "Ask to move"
   * dialog option. Finds the cell currently tagged with `npcId`, then
   * steps it to an eligible adjacent cell, preferring the neighbour
   * that puts the most distance between the NPC and the party (so it
   * reads as the NPC stepping ASIDE rather than into the party's
   * face, and frees the tile the party was bumping). Carries a
   * co-located `quest` tag along, mirroring the wander pass.
   *
   * Returns true when the NPC moved, false when it's boxed in (no
   * walkable, unoccupied, tag-free neighbour) so the caller can tell
   * the player "there's nowhere for them to go." Emits `npc_moved`
   * (the host repositions the sprite) + `state`.
   */
  /** Take an NPC off the map: clears the first cell carrying `npcId`
   *  and emits `npc_removed`. False when no cell has them. */
  removeNpc(npcId: string): boolean {
    for (let r = 0; r < this.grid.length; r++) {
      const row = this.grid[r];
      for (let c = 0; c < (row?.length ?? 0); c++) {
        const cell = row[c] as SimCell | undefined;
        if (cell?.npc !== npcId) continue;
        cell.npc = undefined;
        this.emit({ kind: "npc_removed", npcId, pos: { col: c, row: r } });
        return true;
      }
    }
    return false;
  }

  /** Stand an NPC on `at`, or the nearest free cell: an adventure that
   *  just started puts its people in place (play/adventurePlaces.ts).
   *  With `move`, someone already on this map goes there from their
   *  cell, taking the quest they give along; otherwise they are added.
   *  False when there's no room. */
  placeNpc(npcId: string, at: Position, opts: { move: boolean; questId?: string }): boolean {
    if (this.disposed) return false;
    let from: Position | null = null;
    if (opts.move) {
      this.grid.forEach((row, r) => row?.forEach((cell, c) => {
        if (!from && cell?.npc === npcId) from = { col: c, row: r };
      }));
    }
    const busy = new Set([this.pos, ...this.roamers, ...this.placedEncounters].map((p) => `${p.col},${p.row}`));
    const to = freeCellNear(this.grid, at, (c, r) => busy.has(`${c},${r}`));
    if (!to) return false;
    const target = this.grid[to.row][to.col] as SimCell & { quest?: string };
    const old = from ? (this.grid[(from as Position).row][(from as Position).col] as SimCell & { quest?: string }) : null;
    const questId = old?.quest || opts.questId;
    if (old) {
      old.npc = "";
      old.quest = "";
    }
    target.npc = npcId;
    if (questId) target.quest = questId;
    if (from) this.emit({ kind: "npc_moved", from, to, npcId, questId });
    else this.emit({ kind: "npc_placed", npcId, pos: to });
    this.emit({ kind: "state" });
    return true;
  }

  requestNpcMove(npcId: string): boolean {
    return this.requestCellActorMove(
      (cell) => cell.npc === npcId,
    );
  }

  /**
   * Same polite step-aside as {@link requestNpcMove}, but for a quest
   * GIVER — located by the cell's `quest` tag instead of `npc`. Used
   * by the post-quest chatter dialog (a turned-in giver behaves like
   * a normal NPC, Ask-to-Move included). Any co-located `npc` tag
   * moves along with the quest tag, mirroring the npc-first variant.
   */
  /** Open an NPC's own dialog as if the party had bumped them: the
   *  host calls this when a quest giver has no quest business left
   *  to show (turned in, or not offered yet). */
  talkToNpc(npcId: string, pos: Position): void {
    if (this.disposed) return;
    this.emit({ kind: "npc_encountered", npcId, pos });
  }

  requestQuestGiverMove(questId: string): boolean {
    return this.requestCellActorMove(
      (cell) => (cell as SimCell & { quest?: string }).quest === questId,
    );
  }

  /** Shared body for {@link requestNpcMove} / {@link requestQuestGiverMove}:
   *  find the first cell `matches` accepts, pick the walkable
   *  unoccupied cardinal neighbour farthest from the party, and move
   *  the cell's actor tags (`npc` + `quest`) there. */
  private requestCellActorMove(
    matches: (cell: SimCell) => boolean,
  ): boolean {
    if (this.disposed) return false;
    // Locate the actor's current cell by scanning for its tag — robust
    // even if it wandered since the dialog opened.
    let from: Position | null = null;
    for (let r = 0; r < this.grid.length && !from; r++) {
      const row = this.grid[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        const cell = row[c];
        if (cell && matches(cell)) {
          from = { col: c, row: r };
          break;
        }
      }
    }
    if (!from) return false;
    const fromCell = this.grid[from.row]?.[from.col];
    if (!fromCell) return false;

    // Dynamic blockers the NPC can't step onto.
    const occupied = new Set<string>();
    occupied.add(`${this.pos.col},${this.pos.row}`);
    for (const r of this.roamers) occupied.add(`${r.col},${r.row}`);
    for (const p of this.placedEncounters) occupied.add(`${p.col},${p.row}`);

    const cards = [
      { dc: 0, dr: -1 },
      { dc: 0, dr: 1 },
      { dc: -1, dr: 0 },
      { dc: 1, dr: 0 },
    ];
    const cheby = (p: Position) =>
      Math.max(Math.abs(p.col - this.pos.col), Math.abs(p.row - this.pos.row));
    const eligible: Position[] = [];
    for (const { dc, dr } of cards) {
      const c = from.col + dc;
      const r = from.row + dr;
      if (c < 0 || r < 0) continue;
      const row = this.grid[r];
      if (!row || c >= row.length) continue;
      if (!isWanderDestination(row[c])) continue;
      if (occupied.has(`${c},${r}`)) continue;
      eligible.push({ col: c, row: r });
    }
    if (eligible.length === 0) return false;

    // Step AWAY from the party: keep only the farthest-distance
    // candidates, break ties randomly.
    const maxDist = Math.max(...eligible.map(cheby));
    const farthest = eligible.filter((p) => cheby(p) === maxDist);
    const pick = farthest[Math.floor(Math.random() * farthest.length)];

    const toCell = this.grid[pick.row]?.[pick.col];
    if (!toCell) return false;
    // Carry BOTH actor tags — whichever one located the cell, any
    // co-located other tag moves with it so the pair stays glued
    // (an NPC who is also a quest giver, or vice versa).
    const npcId = fromCell.npc ?? "";
    const questId = (fromCell as SimCell & { quest?: string }).quest;
    if (npcId) {
      toCell.npc = npcId;
      fromCell.npc = "";
    }
    if (questId) {
      (toCell as SimCell & { quest?: string }).quest = questId;
      (fromCell as SimCell & { quest?: string }).quest = "";
    }
    this.emit({
      kind: "npc_moved",
      from,
      to: pick,
      npcId,
      questId: questId || undefined,
    });
    this.emit({ kind: "state" });
    return true;
  }

  /** Move every placed encounter one cardinal step toward the party.
   *  Returns the encounter options for the first entity that lands
   *  Chebyshev-adjacent to the party, or null when nothing collides.
   *  Mirrors `advanceRoamersAndCheckCollision` but reads from
   *  `placedEncounters` and builds the "placed" kind. */
  private advancePlacedEncountersAndCheckCollision():
    | SpawnEncounterOptions
    | null {
    if (this.placedEncounters.length === 0) return null;
    let trigger: SpawnEncounterOptions | null = null;
    const occupied = new Set<string>(
      this.placedEncounters.map((p) => `${p.col},${p.row}`),
    );
    // Roamers already occupy cells; treat them as blocked too so
    // two monster types don't stack on the same tile.
    for (const r of this.roamers) occupied.add(`${r.col},${r.row}`);
    for (const placed of this.placedEncounters) {
      const fromKey = `${placed.col},${placed.row}`;
      occupied.delete(fromKey);
      // Pursuit gate: when the party is within PURSUIT_RADIUS
      // Chebyshev tiles AND has a clear line of sight, the entity
      // steps toward them. Otherwise it can't see the party — but
      // rather than freezing in place it takes an occasional idle
      // wander step (IDLE_WANDER_CHANCE) so the world stays alive.
      // The collision check below still fires against the resulting
      // position, so an entity that drifts into the party (or was
      // already adjacent) still triggers the encounter.
      const isWalkable = (c: number, r: number) => {
        const cell = cellAt(this.grid, c, r);
        // Monsters never step into a pit, even a drop-through one.
        return cell !== null && cell.walkable && !cell.pit;
      };
      const isBlocked = (c: number, r: number) => occupied.has(`${c},${r}`);
      // Push-spell aura — same flee-over-pursue override the roamer
      // loop applies; placed encounters are "monsters" too.
      const calmKey = `p:${placed.id}`;
      const calm = this.tickCalm(calmKey);
      const fled = calm
        ? fleeStep(placed, this.pos, 1, isWalkable, isBlocked)
        : this.repelFleeOrNull(placed, isWalkable, isBlocked);
      const next =
        fled ??
        (canPursue(
          { col: placed.col, row: placed.row },
          this.pos,
          this.grid as unknown as ReadonlyArray<
            ReadonlyArray<{ obstructs?: boolean } | null | undefined>
          >,
        )
          ? roamStep(
              { col: placed.col, row: placed.row },
              this.pos,
              isWalkable,
              isBlocked,
            )
          : Math.random() < IDLE_WANDER_CHANCE
            ? randomRoamStep(
                { col: placed.col, row: placed.row },
                isWalkable,
                isBlocked,
              )
            : { col: placed.col, row: placed.row });
      placed.col = next.col;
      placed.row = next.row;
      occupied.add(`${next.col},${next.row}`);
      if (!calm && !trigger && roamerCollidesWithParty(placed, this.pos)) {
        const enc = this.encounterCatalog.get(placed.encounterId);
        if (enc) {
          trigger = {
            kind: "placed",
            name: enc.name,
            description: enc.description,
            sourcePos: this.parseKey(placed.sourceKey) ?? {
              col: placed.col,
              row: placed.row,
            },
            monsters: enc.monsters,
            spawn: null,
            encounter: enc,
            roamerId: null,
            placedEncounterId: placed.id,
            customMapId:
              typeof enc.custom_map === "string" && enc.custom_map.length > 0
                ? enc.custom_map
                : null,
          };
        }
      }
    }
    return trigger;
  }

  /** Consume one step of an entity's calm window. Returns true while
   *  the entity is still calm this step (see `calmed`). */
  private tickCalm(key: string): boolean {
    const left = this.calmed.get(key);
    if (left === undefined) return false;
    if (left <= 1) this.calmed.delete(key);
    else this.calmed.set(key, left - 1);
    return true;
  }

  /** True while the priest's Push spell holds — monsters inside the
   *  repel aura flee instead of pursuing. */
  private repelActive(): boolean {
    return (this.party.repel_monsters_steps ?? 0) > 0;
  }

  /** Flee destination for a repelled entity, or null when the repel
   *  aura isn't active / the entity is outside it. Shared by the
   *  roamer and placed-encounter pursuit loops. */
  private repelFleeOrNull(
    entity: { col: number; row: number },
    isWalkable: (c: number, r: number) => boolean,
    isBlocked: (c: number, r: number) => boolean,
  ): Position | null {
    if (!this.repelActive()) return null;
    const dist = Math.max(
      Math.abs(entity.col - this.pos.col),
      Math.abs(entity.row - this.pos.row),
    );
    if (dist > this.repelAura.radius) return null;
    return fleeStep(
      entity,
      this.pos,
      this.repelAura.distance,
      isWalkable,
      isBlocked,
    );
  }

  /** Parse a "col,row" key back into a Position. Returns null when
   *  either coord doesn't fit. Used by placed-encounter resolution
   *  to recover the source cell. */
  private parseKey(key: string): Position | null {
    const [csStr, rsStr] = key.split(",");
    const c = Number(csStr);
    const r = Number(rsStr);
    if (!Number.isFinite(c) || !Number.isFinite(r)) return null;
    return { col: c, row: r };
  }

  /** Snapshot of every live placed encounter for the bridge. */
  private snapshotPlacedEncounters(): Array<{
    id: string;
    col: number;
    row: number;
    sprite: string;
    tint?: number;
  }> {
    return this.placedEncounters.map((p) => ({
      id: p.id,
      col: p.col,
      row: p.row,
      sprite: p.sprite ?? "",
      tint: p.tint,
    }));
  }

  /** Set of source cells that should suppress their static encounter
   *  overlay during the sim — every cell with a still-active placed
   *  encounter, plus every defeated cell (the encounter is gone but
   *  the static sprite shouldn't reappear mid-session). */
  private suppressedEncounterCells(): Set<string> {
    const out = new Set<string>(this.defeatedEncounters);
    for (const p of this.placedEncounters) out.add(p.sourceKey);
    return out;
  }

  /** Returns the dungeon id painted on the cell at `at`, or null
   *  when the cell doesn't carry one. Used by the step pipeline to
   *  fire `dungeon_entered`. */
  private dungeonIdAt(at: Position): string | null {
    const cell = cellAt(this.grid, at.col, at.row) as
      | (SimCell & { dungeon?: string })
      | null;
    const id = cell?.dungeon;
    return id && id.length > 0 ? id : null;
  }

  /** Current game-clock minute, or null when the host supplies no
   *  clock (editor sim, tests) — null means every lair is awake. */
  private currentClock(): number | null {
    return this.getClockMinutes?.() ?? null;
  }

  /** True when the cell at `key` ("col,row") holds a live lair whose
   *  spawn is outside its `active_time_of_day` / `active_moon_phases`
   *  window right now. A dormant lair is effectively absent: no
   *  marker (the host hides it), no roamers, no boss fight on step.
   *  Unscheduled, destroyed, or non-lair cells return false. */
  isLairDormant(key: string): boolean {
    if (this.destroyedLairs.has(key)) return false;
    const spawnId = this.spawnIdAtSourceKey(key);
    if (!spawnId) return false;
    const spawn = this.spawnCatalog.get(spawnId);
    if (!spawn) return false;
    return !isSpawnActive(spawn, this.currentClock());
  }

  /** Build the SpawnEncounterOptions snapshot for a lair the party
   *  just stepped onto. Returns null when the destination cell isn't
   *  a live lair (no spawn id, unknown id, destroyed, or empty
   *  boss_monsters). */
  private spawnOptionsForLair(at: Position): SpawnEncounterOptions | null {
    const cell = cellAt(this.grid, at.col, at.row) as
      | (SimCell & { spawn?: string })
      | null;
    const spawnId = cell?.spawn;
    if (!spawnId) return null;
    const key = `${at.col},${at.row}`;
    if (this.destroyedLairs.has(key)) return null;
    const spawn = this.spawnCatalog.get(spawnId);
    if (!spawn) return null;
    // A scheduled lair outside its time / moon window is dormant —
    // it isn't there to be found, so stepping on it does nothing.
    if (!isSpawnActive(spawn, this.currentClock())) return null;
    const roster = spawn.boss_monsters.length > 0
      ? [...spawn.boss_monsters]
      : [...spawn.spawn_monsters];
    if (roster.length === 0) return null;
    return {
      kind: "boss",
      name: spawn.name,
      description: spawn.description,
      sourcePos: { col: at.col, row: at.row },
      monsters: roster,
      spawn,
      encounter: null,
      roamerId: null,
      placedEncounterId: null,
      customMapId:
        typeof spawn.custom_map === "string" && spawn.custom_map.length > 0
          ? spawn.custom_map
          : null,
    };
  }

  /** Iterate every live lair on the map and roll its spawn_chance.
   *  Successful rolls append a roamer to `this.roamers`. Pure-ish —
   *  doesn't emit events; the caller refreshes the bridge after
   *  the pursuit phase. */
  private runSpawnPass(): void {
    if (this.spawnCatalog.size === 0) return;
    const lairs = findLairs(
      this.grid as unknown as ReadonlyArray<
        ReadonlyArray<SpawnCellInfo | null | undefined>
      >,
      this.spawnCatalog,
    );
    const clock = this.currentClock();
    // Scheduled lairs (active_time_of_day / active_moon_phases) that
    // are out of their window this step: they spawn nothing, and any
    // roamers they already put out withdraw — undead melt away at
    // dawn, werewolves when the full moon wanes. Roamers whose
    // encounter overlay is already open are left alone.
    const sleeping = new Map<string, SimSpawn>();
    for (const { col, row, spawn } of lairs) {
      if (!isSpawnActive(spawn, clock)) sleeping.set(`${col},${row}`, spawn);
    }
    if (sleeping.size > 0 && this.roamers.length > 0) {
      const engaged = this.pendingSpawn?.roamerId ?? null;
      const withdrawn = new Map<string, SimSpawn>();
      this.roamers = this.roamers.filter((r) => {
        const sp = sleeping.get(r.sourceKey);
        if (!sp || r.id === engaged) return true;
        withdrawn.set(r.sourceKey, sp);
        this.calmed.delete(`r:${r.id}`);
        return false;
      });
      for (const sp of withdrawn.values()) {
        this.emit({
          kind: "log",
          message: `The creatures of ${sp.name} withdraw.`,
        });
      }
    }
    for (const { col, row, spawn } of lairs) {
      if (this.destroyedLairs.has(`${col},${row}`)) continue;
      if (sleeping.has(`${col},${row}`)) continue;
      const roamer = trySpawnRoamer({
        lair: { col, row },
        spawn,
        party: this.pos,
        existing: this.roamers,
        isWalkable: (c, r) => {
          const cell = cellAt(this.grid, c, r);
          return cell !== null && cell.walkable && !cell.pit;
        },
        rng: Math.random,
        spriteFor: (id) => this.monsterCatalog.get(id)?.sprite,
      });
      if (roamer) {
        this.roamers.push(roamer);
        this.emit({
          kind: "log",
          message: `A ${this.monsterDisplayName(roamer.monsterId)} prowls out of ${spawn.name}.`,
        });
      }
    }
  }

  /** Move every roamer one cardinal step toward the party. The first
   *  roamer that lands adjacent / on top of the party returns the
   *  encounter snapshot; remaining roamers still finish their step
   *  (so the map looks alive) but the encounter is what the caller
   *  reacts to. Returns null when no roamer collides. */
  private advanceRoamersAndCheckCollision(): SpawnEncounterOptions | null {
    if (this.roamers.length === 0) return null;
    let trigger: SpawnEncounterOptions | null = null;
    // Occupancy set is rebuilt each step from the moved positions so
    // two roamers don't end up sharing a cell.
    const occupied = new Set<string>(
      this.roamers.map((r) => `${r.col},${r.row}`),
    );
    for (const roamer of this.roamers) {
      const fromKey = `${roamer.col},${roamer.row}`;
      occupied.delete(fromKey);
      // Pursuit gate: when the party is within PURSUIT_RADIUS
      // Chebyshev tiles AND has a clear line of sight, the roamer
      // steps toward them. Otherwise it can't see the party — but
      // rather than freezing in place it takes an occasional idle
      // wander step (IDLE_WANDER_CHANCE) so the world stays alive.
      // The collision check below still fires against the resulting
      // position, so a roamer that drifts into the party (or was
      // already adjacent) still triggers the encounter.
      const isWalkable = (c: number, r: number) => {
        const cell = cellAt(this.grid, c, r);
        // Monsters never step into a pit, even a drop-through one.
        return cell !== null && cell.walkable && !cell.pit;
      };
      const isBlocked = (c: number, r: number) => occupied.has(`${c},${r}`);
      // Push-spell aura: a repelled roamer flees instead of pursuing
      // (or wandering) — it can never close on the party while the
      // effect holds, since fleeStep only ever increases distance.
      const calmKey = `r:${roamer.id}`;
      const calm = this.tickCalm(calmKey);
      const fled = calm
        ? fleeStep(roamer, this.pos, 1, isWalkable, isBlocked)
        : this.repelFleeOrNull(roamer, isWalkable, isBlocked);
      const next =
        fled ??
        (canPursue(
          { col: roamer.col, row: roamer.row },
          this.pos,
          this.grid as unknown as ReadonlyArray<
            ReadonlyArray<{ obstructs?: boolean } | null | undefined>
          >,
        )
          ? roamStep(
              { col: roamer.col, row: roamer.row },
              this.pos,
              isWalkable,
              isBlocked,
            )
          : Math.random() < IDLE_WANDER_CHANCE
            ? randomRoamStep(
                { col: roamer.col, row: roamer.row },
                isWalkable,
                isBlocked,
              )
            : { col: roamer.col, row: roamer.row });
      roamer.col = next.col;
      roamer.row = next.row;
      occupied.add(`${next.col},${next.row}`);
      if (!calm && !trigger && roamerCollidesWithParty(roamer, this.pos)) {
        // First collision wins — locate the lair the roamer came
        // from so the destroy-lair option survives even when the
        // player kills the roamer on its own tile. sourcePos falls
        // back to the roamer cell if the source coords are gone.
        const [scStr, srStr] = roamer.sourceKey.split(",");
        const sc = Number(scStr);
        const sr = Number(srStr);
        const spawnId = this.spawnIdAtSourceKey(roamer.sourceKey);
        const spawn = spawnId ? this.spawnCatalog.get(spawnId) : undefined;
        if (spawn) {
          trigger = {
            kind: "roamer",
            name: spawn.name,
            description: spawn.description,
            sourcePos: Number.isFinite(sc) && Number.isFinite(sr)
              ? { col: sc, row: sr }
              : { col: roamer.col, row: roamer.row },
            monsters: [roamer.monsterId],
            spawn,
            encounter: null,
            roamerId: roamer.id,
            placedEncounterId: null,
            // The lair's `custom_map` is reserved for the BOSS fight
            // — it represents the unique arena you reach by entering
            // the lair itself. Roamers shed by the lair fight in the
            // open world, not in the boss arena, so they always use
            // the default arena regardless of the spawn record.
            // Authored per-encounter arenas live on Encounter
            // records (encounter.custom_map), not on Spawn.
            customMapId: null,
          };
        }
      }
    }
    return trigger;
  }

  /** Look up the spawn id painted on the cell at `sourceKey`. Used
   *  by the roamer-collision branch to recover the lair record after
   *  the roamer has moved away. Returns undefined when the cell has
   *  no spawn (e.g. the lair was destroyed mid-session). */
  private spawnIdAtSourceKey(sourceKey: string): string | undefined {
    const [csStr, rsStr] = sourceKey.split(",");
    const cs = Number(csStr);
    const rs = Number(rsStr);
    if (!Number.isFinite(cs) || !Number.isFinite(rs)) return undefined;
    const cell = cellAt(this.grid, cs, rs) as
      | (SimCell & { spawn?: string })
      | null;
    return cell?.spawn;
  }

  /** Display name for a monster id. Falls back to the id itself when
   *  the catalog doesn't define one (so log lines aren't empty). */
  private monsterDisplayName(id: string): string {
    return this.monsterCatalog.get(id)?.name ?? id;
  }

  /** Snapshot of every live roamer with the sprite the bridge needs
   *  to draw. Copied per call so later mutations don't bleed into
   *  the host. */
  private snapshotRoamers(): Array<{
    id: string;
    col: number;
    row: number;
    sprite: string;
  }> {
    return this.roamers.map((r) => ({
      id: r.id,
      col: r.col,
      row: r.row,
      sprite: r.sprite ?? this.monsterCatalog.get(r.monsterId)?.sprite ?? "",
    }));
  }

  /** Snapshot the loose-boat set as an array the bridge can hand to
   *  the scene. Each entry carries the boat's sprite so the scene
   *  can decide what texture to render. Copied per call so a later
   *  mutation here never bleeds into the host. */
  private snapshotBoats(): Array<{
    col: number;
    row: number;
    sprite: string;
  }> {
    const out: Array<{ col: number; row: number; sprite: string }> = [];
    for (const [key, sprite] of this.boatPositions) {
      const [c, r] = key.split(",").map((v) => Number.parseInt(v, 10));
      if (Number.isFinite(c) && Number.isFinite(r)) {
        out.push({ col: c, row: r, sprite });
      }
    }
    return out;
  }

  /** Light a torch — sets a step countdown that bumps the party's
   *  emitted light radius. Doesn't consume an inventory charge yet
   *  (the inventory model isn't wired up beyond display); when items
   *  become first-class in the engine this should deduct one Torch. */
  lightTorch(steps = 100): void {
    if (this.disposed) return;
    this.party = { ...this.party, torch_steps: steps };
    this.bridge.setPartyLight(this.computeLightSource());
    this.bridge.relight();
    this.emit({ kind: "log", message: `Torch lit (${steps} steps).` });
    this.emit({ kind: "state" });
  }

  /** Re-derive the party's light (torch / Light spell / equipped
   *  Light item) and relight the map — for equipment changes made
   *  outside a step (Party screen equip / unequip). */
  refreshLight(): void {
    if (this.disposed) return;
    this.bridge.setPartyLight(this.computeLightSource());
    this.bridge.relight();
  }

  /** Cast the Cleric's Light spell — sets a step countdown for the
   *  divine-light party effect that bumps the party's emitted light
   *  radius by MAGIC_LIGHT_RANGE for `steps` moves. MP deduction is
   *  the caller's job — same convention as `lightTorch`. */
  castLightSpell(steps = 100): void {
    if (this.disposed) return;
    this.party = { ...this.party, magic_light_steps: steps };
    this.bridge.setPartyLight(this.computeLightSource());
    this.bridge.relight();
    this.emit({
      kind: "log",
      message: `Light shines (${steps} steps).`,
    });
    this.emit({ kind: "state" });
  }

  /** Cast (or expire) the priest's Push spell — sets the step
   *  countdown for the repel_monsters party effect. While the
   *  counter is live, monsters inside the repel aura flee from the
   *  party each step instead of pursuing. MP deduction is the
   *  caller's job — same convention as `castLightSpell`. Passing 0
   *  turns the effect off (Effects-panel toggle). */
  castRepelSpell(steps: number): void {
    if (this.disposed) return;
    if ((this.party.repel_monsters_steps ?? 0) === steps) return;
    this.party = { ...this.party, repel_monsters_steps: steps };
    this.emit({
      kind: "log",
      message:
        steps > 0
          ? `A wave of divine force holds the monsters back (${steps} steps).`
          : "The repelling force fades.",
    });
    this.emit({ kind: "state" });
  }

  /** The Push spell's cast-time shove — every roaming monster and
   *  placed encounter within `radius` Chebyshev tiles of the party
   *  is driven up to `distance` cells away (stopping early at walls
   *  / occupied cells). Repaints the entity overlays through the
   *  bridge so the scatter is visible immediately, even under the
   *  party-screen modal. Returns how many entities moved. */
  pushRoamersAway(radius: number, distance: number): number {
    if (this.disposed) return 0;
    const occupied = new Set<string>([
      ...this.roamers.map((r) => `${r.col},${r.row}`),
      ...this.placedEncounters.map((p) => `${p.col},${p.row}`),
    ]);
    const isWalkable = (c: number, r: number) => {
      const cell = cellAt(this.grid, c, r);
      return cell !== null && cell.walkable && !cell.pit;
    };
    let moved = 0;
    const shove = (entity: { col: number; row: number }) => {
      const dist = Math.max(
        Math.abs(entity.col - this.pos.col),
        Math.abs(entity.row - this.pos.row),
      );
      if (dist > radius) return;
      const fromKey = `${entity.col},${entity.row}`;
      occupied.delete(fromKey);
      const next = fleeStep(
        entity,
        this.pos,
        distance,
        isWalkable,
        (c, r) => occupied.has(`${c},${r}`),
      );
      if (next.col !== entity.col || next.row !== entity.row) moved += 1;
      entity.col = next.col;
      entity.row = next.row;
      occupied.add(`${next.col},${next.row}`);
    };
    for (const roamer of this.roamers) shove(roamer);
    for (const placed of this.placedEncounters) shove(placed);
    if (moved > 0) {
      this.bridge.setRoamerPositions?.(this.snapshotRoamers());
      this.bridge.setPlacedEncounterPositions?.(
        this.snapshotPlacedEncounters(),
      );
      this.emit({
        kind: "log",
        message: `${moved} monster${moved === 1 ? " is" : "s are"} hurled back by the blast.`,
      });
      this.emit({ kind: "state" });
    }
    return moved;
  }

  /** Activate or deactivate the party's infravision ability. The
   *  ability itself is a passive race trait (Dwarf in the default
   *  module); this method is the player-controlled switch that
   *  decides whether the lighting renderer applies the
   *  infravision band.
   *
   *  Silently no-ops if no roster member has the ability — that
   *  way callers (button handlers, prop syncs) don't have to gate
   *  themselves; only the UI needs to know whether to *expose*
   *  the toggle. */
  setInfravisionActive(active: boolean): void {
    if (this.disposed) return;
    if (!this.partyHasInfravision()) return;
    const next = !!active;
    if ((this.party.infravision_active ?? false) === next) return;
    this.party = { ...this.party, infravision_active: next };
    this.bridge.setPartyInfravisionActive?.(next);
    this.bridge.relight();
    this.emit({
      kind: "log",
      message: next
        ? "Infravision engaged."
        : "Infravision disengaged.",
    });
    this.emit({ kind: "state" });
  }

  /** Teleport the party to (col, row) without going through normal
   *  step-classification.
   *
   *  Used for same-map link traversal. A regular `move()` only steps
   *  one cell in a cardinal direction; portals can connect arbitrary
   *  cells, and the URL-navigation path used for cross-map links
   *  doesn't fire when the link target is the current map (the route
   *  doesn't remount), so the sim has to land the party itself.
   *
   *  Out-of-bounds is rejected — destinations off the grid are
   *  treated as a no-op. Walkability is NOT checked: link targets are
   *  authored and may legitimately point at a cell whose walkable
   *  flag is false (e.g. landing on a small platform). The author
   *  controls the destination; the sim trusts it.
   *
   *  Side effects mirror `move()`'s "walk" branch:
   *    - bridge.setPartyAt
   *    - party timer tick
   *    - lighting re-pass
   *    - emits `moved` + `state`. */
  /** A random cell the party could walk to from where it stands (see
   *  `randomReachableCell`) — the landing for a teleport trap with no
   *  authored destination. Null when nowhere is reachable. */
  randomReachableCell(rng: () => number = Math.random): Position | null {
    const occupied = new Set<string>();
    for (const r of this.roamers) occupied.add(`${r.col},${r.row}`);
    for (const p of this.placedEncounters) occupied.add(`${p.col},${p.row}`);
    return randomReachableCell(
      this.grid,
      this.pos,
      (c, r) => occupied.has(`${c},${r}`),
      rng,
    );
  }

  teleport(col: number, row: number): void {
    if (this.disposed) return;
    if (col < 0 || row < 0) return;
    if (row >= this.grid.length) return;
    const rowArr = this.grid[row];
    if (!rowArr || col >= rowArr.length) return;
    const from = { ...this.pos };
    const to: Position = { col, row };
    this.pos = to;
    this.party = { ...this.party, ...tickPartyTimers(this.party) };
    this.bridge.setPartyAt(to.col, to.row);
    this.bridge.setPartyLight(this.computeLightSource());
    this.bridge.relight();
    this.emit({ kind: "moved", from, to });
    this.emit({ kind: "state" });
  }

  /** True iff at least one currently-active roster member has a
   *  race carrying the `infravision` ability. Computed on demand —
   *  the active-member list is fixed at construction so this is
   *  effectively a constant. */
  private partyHasInfravision(): boolean {
    const racesById = new Map(
      this.catalog.races.map((r) => [r.id, r]),
    );
    for (const m of this.activeMembers) {
      const race = racesById.get(m.race);
      if (!race) continue;
      if ((race.abilities ?? []).includes("infravision")) return true;
    }
    return false;
  }

  /** Snapshot of state the panel UI renders. Always fresh — no
   *  caching, the underlying data is tiny. The mutation sets
   *  alias the kernel's internal Sets (cheap) — hosts persisting
   *  them across mounts should clone first. */
  snapshot(): SimSnapshot {
    return {
      pos: { ...this.pos },
      party: this.party,
      activeMembers: this.activeMembers,
      lightRange: this.currentLightRange(),
      classNameById: this.classNameById,
      raceNameById: this.raceNameById,
      partyHasInfravision: this.partyHasInfravision(),
      unlockedCells: this.unlockedCells,
      defeatedEncounters: this.defeatedEncounters,
      destroyedLairs: this.destroyedLairs,
      acceptedQuests: this.acceptedQuests,
      boatPositions: this.boatPositions,
      pickedItemCells: this.pickedItemCells,
      onBoat: this.onBoat,
      currentBoatSprite: this.currentBoatSprite,
    };
  }

  /** Subscribe to sim events. Returns a teardown that removes the
   *  listener. The host calls snapshot() inside the listener when it
   *  receives a `state` event. */
  subscribe(listener: SimEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ── Lock-unlock dialog ─────────────────────────────────────────
  // These are the host-driven entrypoints the LockDialogOverlay
  // calls. The host opens the dialog on `lock_encountered` and then
  // hands control back through one of these three methods. Each
  // clears `pendingLock` before returning so a subsequent bump on
  // the same (or another) cell re-builds a fresh options snapshot.

  /** Returns the currently-pending lock encounter, if any. The host
   *  uses this on initial mount of the overlay to fill its rows
   *  without having to remember the event payload. */
  getPendingLock(): LockEncounterOptions | null {
    return this.pendingLock;
  }

  /**
   * Attempt to pick the current pending lock. Consumes one Lockpick
   * charge regardless of outcome (mirrors v1's behaviour — fumbling
   * still snaps a pick). On success the cell is added to
   * `unlockedCells` so the gate lifts for the remainder of the sim
   * session. Returns the dice math + a human-readable message; null
   * means the request was a no-op (no pending lock, no picker, or no
   * picks available).
   */
  attemptPickLock(): LockAttemptResult | null {
    if (this.disposed || !this.pendingLock) return null;
    const enc = this.pendingLock;
    if (!enc.picker || enc.lockpickCharges <= 0) return null;
    // Consume one charge from the party's stash — find the first
    // Lockpick entry with charges and decrement (drop entry at 0).
    this.consumeLockpick();
    const dex = enc.picker.dexterity ?? 10;
    const mod = statModFor(dex);
    const roll = 1 + Math.floor(Math.random() * 20);
    const total = roll + mod;
    const success = total >= PICK_LOCK_DC;
    const sign = mod >= 0 ? "+" : "";
    const message = success
      ? `${enc.picker.name} picks the lock! (d20:${roll}${sign}${mod}=${total} vs DC ${PICK_LOCK_DC})`
      : `${enc.picker.name} fumbles the pick. (d20:${roll}${sign}${mod}=${total} vs DC ${PICK_LOCK_DC}) — one lockpick snapped.`;
    if (success) {
      this.applyUnlock(enc.pos, "picked");
      // Clear ONLY on success — keep the lock pending on failure so
      // the LockDialogOverlay can fire another `attemptPickLock` /
      // `attemptKnock` for the same door without the player having
      // to walk away and re-bump the cell. The kernel still
      // consumed the lockpick above, so a retry has the same cost
      // as the first attempt. `dismissLock` clears `pendingLock`
      // when the player closes the dialog without success.
      this.pendingLock = null;
    } else {
      // Refresh the pending encounter's `lockpickCharges` mirror so
      // a subsequent rebuild (e.g. a `lock_encountered` re-emit on
      // re-bump) sees the depleted stash — the encounter object is
      // a snapshot, not a live view.
      this.pendingLock = {
        ...enc,
        lockpickCharges: Math.max(0, enc.lockpickCharges - 1),
      };
    }
    this.emit({ kind: "log", message });
    this.emit({ kind: "state" });
    return { kind: "pick", success, roll, mod, total, dc: PICK_LOCK_DC, message };
  }

  /**
   * Attempt to cast Knock on the pending lock. Deducts the spell's
   * MP cost regardless of outcome — same as the in-combat cast path.
   * The DC + save stat come from `knockSpell.action_params` so
   * authors can tune the spell without touching code. Returns null
   * when the request can't proceed (no caster, no spell, no MP).
   */
  attemptKnock(): LockAttemptResult | null {
    if (this.disposed || !this.pendingLock) return null;
    const enc = this.pendingLock;
    const spell = this.catalog.knockSpell;
    if (!enc.knockCaster || !spell) return null;
    const cost = spell.mp_cost ?? 0;
    if ((enc.knockCaster.mp ?? 0) < cost) return null;
    // Deduct MP from the catalog's character record so subsequent
    // pendingLock builds see the depleted total. Catalog members are
    // technically readonly at the type level — cast to a mutable
    // alias for this single in-session bookkeeping (the simulator
    // doesn't persist anything back to disk).
    const mutableCaster = enc.knockCaster as unknown as { mp: number };
    mutableCaster.mp = Math.max(0, (mutableCaster.mp ?? 0) - cost);
    const params = (spell.action_params ?? {}) as {
      save_dc_base?: number;
      save_stat?: string;
    };
    const dc = typeof params.save_dc_base === "number"
      ? params.save_dc_base
      : KNOCK_DEFAULT_DC;
    const statName = typeof params.save_stat === "string"
      ? params.save_stat
      : "intelligence";
    const statValue = readStat(enc.knockCaster, statName);
    const mod = statModFor(statValue);
    const roll = 1 + Math.floor(Math.random() * 20);
    const total = roll + mod;
    const success = total >= dc;
    const sign = mod >= 0 ? "+" : "";
    const message = success
      ? `${enc.knockCaster.name} casts Knock — the lock snaps open! (d20:${roll}${sign}${mod}=${total} vs DC ${dc})`
      : `${enc.knockCaster.name} casts Knock and the spell fizzles. (d20:${roll}${sign}${mod}=${total} vs DC ${dc}) — ${cost} MP gone.`;
    if (success) {
      this.applyUnlock(enc.pos, "knocked");
      // Symmetric to attemptPickLock — only clear pendingLock on
      // success so the dialog can keep firing retry attempts. MP
      // was already deducted above, so a retry pays the same cost
      // (and the row gates re-evaluate against the new mp value
      // on the next click; out-of-MP collapses the row).
      this.pendingLock = null;
    }
    // On failure the pendingLock stays as-is — its `knockCaster.mp`
    // mirror was mutated in place above when we decremented the
    // catalog character's `mp`, so the next click sees the depleted
    // value through the same reference.
    this.emit({ kind: "log", message });
    this.emit({ kind: "state" });
    return { kind: "knock", success, roll, mod, total, dc, message };
  }

  /**
   * Use a key on the current pending lock. Unlike pick / knock there's
   * no roll — a fitting key always opens the door — and one key is
   * consumed. Returns null when the request can't proceed (no pending
   * lock, or the party no longer carries a usable key). On success the
   * cell unlocks, one key is removed from the in-session stash, and the
   * result carries `consumedItemId` so the host can drop the same key
   * from the persisted inventory.
   */
  attemptUseKey(): LockAttemptResult | null {
    if (this.disposed || !this.pendingLock) return null;
    const enc = this.pendingLock;
    if (!enc.usableKey) return null;
    // Re-validate against the live stash in case it changed since the
    // encounter snapshot was built (defensive — the dialog mirrors
    // the snapshot, but the kernel owns the source of truth).
    const key = this.findUsableKey();
    if (!key) return null;
    this.consumeKey(key.id);
    const message = `${key.name} turns in the lock — the door opens.`;
    this.applyUnlock(enc.pos, "unlocked");
    // Keys are single-shot and guaranteed, so the lock is fully
    // resolved — clear the pending encounter (no retry state to keep,
    // unlike pick / knock which stay pending on a failed roll).
    this.pendingLock = null;
    this.emit({ kind: "log", message });
    this.emit({ kind: "state" });
    return {
      kind: "key",
      success: true,
      roll: 0,
      mod: 0,
      total: 0,
      dc: 0,
      message,
      consumedItemId: key.id,
    };
  }

  // ── Spawn-encounter dialog ─────────────────────────────────────
  // The host opens the SpawnEncounterOverlay on `spawn_encountered`
  // and feeds the outcome back through `resolveSpawnEncounter`. The
  // outcome is the only signal the kernel needs — the actual fight
  // is rendered (or stubbed) in the host. This contract lets us
  // ship the spawn loop now and slot real combat in later without
  // changing the kernel.

  /** Snapshot of the currently-pending spawn encounter, or null
   *  when none is queued. Host uses this on mount to refill its
   *  overlay state without remembering the event payload. */
  getPendingSpawn(): SpawnEncounterOptions | null {
    return this.pendingSpawn;
  }

  /**
   * Resolve the pending spawn encounter. Outcomes:
   *
   *   - "won":  The party defeated the roster.
   *     • Boss encounter → destroy the lair (cell reverts to ground,
   *       every roamer tied to that lair is removed). Emits
   *       `spawn_destroyed` and `setCellSprite` if a ground tile is
   *       available.
   *     • Roamer encounter → remove that one roamer; lair survives.
   *   - "fled": Party retreats. No roamer or lair is removed; the
   *     overlay closes and movement resumes. (Retreat doesn't
   *     teleport the party — host can wire in a step-back if it
   *     wants something fancier later.)
   *
   * `opts.calmSteps` (fled only): the triggering roamer / placed
   * encounter backs off and can't re-engage for that many world
   * steps — used by a successful Run or Talk from the encounter
   * screen so the party actually gets away. `opts.message` overrides
   * the default "The party retreats." log line.
   *
   * Returns true when the resolution applied (i.e. an encounter was
   * pending). Returns false if there was nothing to resolve.
   */
  resolveSpawnEncounter(
    outcome: "won" | "fled",
    opts?: { calmSteps?: number; message?: string },
  ): boolean {
    if (this.disposed || !this.pendingSpawn) return false;
    const enc = this.pendingSpawn;
    this.pendingSpawn = null;
    if (outcome === "fled") {
      const calmSteps = Math.max(0, Math.floor(opts?.calmSteps ?? 0));
      if (calmSteps > 0) {
        if (enc.kind === "roamer" && enc.roamerId) {
          this.calmed.set(`r:${enc.roamerId}`, calmSteps);
        } else if (enc.kind === "placed" && enc.placedEncounterId) {
          this.calmed.set(`p:${enc.placedEncounterId}`, calmSteps);
        }
      }
      this.emit({
        kind: "log",
        message: opts?.message ?? "The party retreats.",
      });
      this.emit({ kind: "state" });
      return true;
    }
    if (enc.kind === "boss" && enc.spawn) {
      this.destroyLair(enc.sourcePos, enc.spawn);
    } else if (enc.kind === "roamer") {
      // Roamer fight — remove just the offending roamer.
      const before = this.roamers.length;
      if (enc.roamerId) {
        this.roamers = this.roamers.filter((r) => r.id !== enc.roamerId);
      }
      if (this.roamers.length !== before) {
        this.emit({
          kind: "log",
          message: `Defeated a ${this.monsterDisplayName(enc.monsters[0])}.`,
        });
      }
      this.bridge.setRoamerPositions?.(this.snapshotRoamers());
    } else if (enc.kind === "placed") {
      // Placed encounter fight — remove the entity permanently and
      // mark its source cell defeated so the suppression set keeps
      // the static overlay hidden after victory.
      const before = this.placedEncounters.length;
      // Capture the resolved entity's id BEFORE we filter it out so
      // the quest-credit branch below can parse it.
      const resolvedId = enc.placedEncounterId;
      if (resolvedId) {
        const target = this.placedEncounters.find((p) => p.id === resolvedId);
        if (target) this.defeatedEncounters.add(target.sourceKey);
        this.placedEncounters = this.placedEncounters.filter(
          (p) => p.id !== resolvedId,
        );
      }
      if (this.placedEncounters.length !== before) {
        this.emit({
          kind: "log",
          message: `${enc.name} defeated.`,
        });
      }
      this.bridge.setPlacedEncounterPositions?.(
        this.snapshotPlacedEncounters(),
      );
      this.bridge.setSuppressedEncounterCells?.(
        this.suppressedEncounterCells(),
      );
      // Quest credit pass. Quest-driven spawns mint ids of the form
      // `q-<questId>-<stepIdx>-<n>`. When one of those resolves,
      // increment the matching step's kill counter; if the new total
      // hits `count`, the step (and possibly the quest) flips
      // complete. Non-quest placed encounters (`placed-c-r`) skip
      // this branch entirely.
      if (resolvedId) {
        const m = /^q-(.+)-(\d+)-\d+$/.exec(resolvedId);
        if (m) {
          const credit = creditQuestKill(
            this.questDefs,
            this.questStates,
            m[1],
            Number(m[2]),
          );
          if (credit) {
            this.emit({
              kind: "log",
              message: credit.stepCompleted
                ? `Step complete: ${credit.step.name || credit.step.description || "the deed is done"}.`
                : `${credit.step.name || "Quest target"} defeated (${credit.killsSoFar}/${credit.step.count}).`,
            });
            this.emit({
              kind: "quest_kill_credited",
              questId: credit.questId,
              stepIdx: credit.stepIdx,
              killsSoFar: credit.killsSoFar,
              countTarget: credit.step.count,
              stepCompleted: credit.stepCompleted,
              questCompleted: credit.questCompleted,
            });
          }
        }
      }
    }
    this.emit({ kind: "state" });
    return true;
  }

  /** Mark a lair cell as destroyed: track it in `destroyedLairs` so
   *  the spawn pass + boss trigger ignore it, visually swap the cell
   *  to the configured ground tile, and clear every roamer that
   *  traces back to it. The painted grid is NOT mutated — the
   *  destruction is per-session only (matches the unlocked-cells
   *  convention). */
  /** Record that the party accepted a quest. Subsequent steps onto
   *  the same `quest` cell stop firing `quest_encountered`. The host
   *  calls this from the Accept handler of the offer dialog;
   *  declining the quest leaves the set untouched so re-stepping the
   *  cell will re-offer. Persistence (writing the set into the save)
   *  is the host's concern.
   *
   *  Returns true when the id was actually added (false when the set
   *  already contained it — the host can treat a duplicate accept as
   *  a no-op without emitting a `state` event). */
  markQuestAccepted(questId: string): boolean {
    if (this.acceptedQuests.has(questId)) return false;
    this.acceptedQuests.add(questId);
    return true;
  }

  /** Register a new boat cell at (col, row) AFTER construction. The
   *  seed-time grid scan only sees authored `boat: true` cells; any
   *  cell that gets `boat: true` mid-session (today: a quest-reward
   *  `tile_add` painting a boat-flagged palette tile) needs to call
   *  this so the boarding logic (`stepInDirection`'s "board" branch)
   *  recognises the cell.
   *
   *  No-op when (col, row) is already registered. Pushes the updated
   *  snapshot through the bridge so the scene's boat-overlay renderer
   *  picks up the new cell. */
  addBoatAt(col: number, row: number, sprite: string): void {
    const key = `${col},${row}`;
    if (this.boatPositions.has(key)) return;
    this.boatPositions.set(key, sprite);
    this.bridge.setBoatPositions(this.snapshotBoats());
  }

  /** Re-evaluate the quest-driven placement pass against the current
   *  `questStates` and drop any newly-active kill step's encounter
   *  onto the map. Idempotent: rows whose `(questId, stepIdx)` is
   *  already present in `placedEncounters` (by stable id prefix) are
   *  skipped so re-running this after a single quest accept doesn't
   *  duplicate existing placements.
   *
   *  Hosts call this from the Accept handler of the quest offer
   *  dialog AFTER flipping the relevant `QuestState.status` to
   *  `"active"`. The `setPlacedEncounterPositions` bridge call fires
   *  inside so the scene renderer picks up the new entities on the
   *  next frame.
   *
   *  No-op when `currentLocation` / `questDefs` weren't supplied at
   *  construction. */
  refreshQuestPlacements(): void {
    if (!this.currentLocation || this.questDefs.length === 0) return;
    const rows = activeKillStepsAt(
      this.questDefs,
      this.questStates,
      this.currentLocation,
    );
    if (rows.length === 0) return;
    // Stable-id prefix gate. `findQuestPlacedEncounters` mints ids of
    // the form `q-<questId>-<stepIdx>-<n>`; we strip the trailing
    // `-n` so we can ask "is ANY copy of this step already placed?".
    const placedKeys = new Set<string>();
    for (const p of this.placedEncounters) {
      const m = /^q-(.+)-(\d+)-\d+$/.exec(p.id);
      if (m) placedKeys.add(`${m[1]}|${m[2]}`);
    }
    const fresh = rows.filter(
      (r) => !placedKeys.has(`${r.questId}|${r.stepIdx}`),
    );
    if (fresh.length === 0) return;
    const requests = this.questPlacementRequests(fresh);
    const walkable = this.liveWalkableCellsForQuestPlacement();
    const fresher = findQuestPlacedEncounters(
      requests,
      this.encounterCatalog,
      walkable,
    );
    if (fresher.length === 0) return;
    this.placedEncounters = [...this.placedEncounters, ...fresher];
    this.bridge.setPlacedEncounterPositions?.(
      this.snapshotPlacedEncounters(),
    );
    this.bridge.setSuppressedEncounterCells?.(this.suppressedEncounterCells());
  }

  /** What to place for these kill steps. A dungeon floor is generated
   *  with its quest fights already on it (questFloorEncounters.ts), so
   *  there only the ones it lacks are added: a run that began before the
   *  beat was written. */
  private questPlacementRequests(rows: ReadonlyArray<ActiveKillStepRow>): QuestPlacementRequest[] {
    const inDungeon = this.currentLocation?.kind === "dungeon";
    return rows.map((r) => ({
      questId: r.questId,
      stepIdx: r.stepIdx,
      encounterId: r.encounterId,
      count: Math.max(0, r.remaining - (inDungeon ? this.placedEncounters.filter((p) => this.catalogEncounterId(p.encounterId) === r.encounterId).length : 0)),
      positions: r.positions,
    }));
  }

  /** The encounters.json id behind a placed fight; a dungeon's own
   *  carry a synthetic id. */
  private catalogEncounterId(id: string): string {
    return this.encounterCatalog.get(id)?.catalog_id ?? id;
  }

  /** Walkable-cell list for the refresh path. Same exclusion rules
   *  as the construction-time helper but reads live state — current
   *  party position, current `placedEncounters` — so newly added
   *  quest spawns don't land on a tile already occupied by a roamer
   *  the player has been chasing. */
  private liveWalkableCellsForQuestPlacement(): Array<[number, number]> {
    const occupied = new Set<string>();
    for (const p of this.placedEncounters) occupied.add(`${p.col},${p.row}`);
    for (const r of this.roamers) occupied.add(`${r.col},${r.row}`);
    occupied.add(`${this.pos.col},${this.pos.row}`);
    const out: Array<[number, number]> = [];
    for (let r = 0; r < this.grid.length; r++) {
      const row = this.grid[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        const cell = row[c];
        if (!cell || !cell.walkable) continue;
        if (cell.encounter) continue;
        if (cell.npc) continue;
        if (cell.counter) continue;
        if (cell.spawn) continue;
        if (cell.quest) continue;
        if (cell.dungeon) continue;
        if (cell.link) continue;
        if (occupied.has(`${c},${r}`)) continue;
        out.push([c, r]);
      }
    }
    return out;
  }

  private destroyLair(pos: Position, spawn: SimSpawn): void {
    const key = `${pos.col},${pos.row}`;
    this.destroyedLairs.add(key);
    if (this.groundTile) {
      this.bridge.setCellSprite?.(
        pos.col,
        pos.row,
        this.groundTile.sprite,
        this.groundTile.walkable,
      );
    }
    // Drop every roamer that was tied to this lair.
    const before = this.roamers.length;
    this.roamers = this.roamers.filter((r) => r.sourceKey !== key);
    if (this.roamers.length !== before) {
      this.bridge.setRoamerPositions?.(this.snapshotRoamers());
    }
    this.emit({
      kind: "spawn_destroyed",
      pos,
      spawnId: spawn.id,
    });
    this.emit({
      kind: "log",
      message: `${spawn.name} destroyed — the lair falls silent.`,
    });
  }

  /** Clear the `item` field on the cell at (col, row). Used by the
   *  host on the Chest dialog's Open path — the kernel doesn't auto-
   *  clear the cell when the `chest_encountered` event fires (unlike
   *  the post-move `item_picked` path), because the dialog gives the
   *  player a Leave option that has to keep the chest in place. The
   *  host calls this exactly when the contents have been merged into
   *  the save and the chest should disappear from the map.
   *
   *  No-op when the cell is off-grid or already empty; idempotent so
   *  a double-call from a glitchy host doesn't surface anything. */
  clearCellItem(col: number, row: number): void {
    if (this.disposed) return;
    const cell = cellAt(this.grid, col, row);
    if (!cell) return;
    if (!cell.item) return;
    cell.item = "";
    // Mirror the walk-onto pickup path: record the cleared cell so
    // the host can persist it via the snapshot and re-apply on the
    // next map mount. Without this an opened chest re-appears full
    // of loot after crossing a link or reloading the browser.
    this.pickedItemCells.add(`${col},${row}`);
    this.emit({ kind: "state" });
  }

  /** Close the lock dialog without trying anything. The cell stays
   *  locked; the party stays put. */
  dismissLock(): void {
    if (this.disposed || !this.pendingLock) return;
    const enc = this.pendingLock;
    this.pendingLock = null;
    this.emit({ kind: "lock_resolved", pos: enc.pos, outcome: "left" });
    this.emit({ kind: "log", message: "The door stays locked." });
    this.emit({ kind: "state" });
  }

  /** True when the cell at (col, row) is currently treated as locked
   *  (cell flag is on AND no successful unlock attempt has cleared
   *  it during this sim run). */
  private isCellLocked(col: number, row: number): boolean {
    const cell = cellAt(this.grid, col, row);
    if (!cell?.locked) return false;
    return !this.unlockedCells.has(`${col},${row}`);
  }

  /** Build the option snapshot the dialog renders. Mirrors the
   *  branching in `Lock.ts.buildLockOptions` but uses the sim's
   *  catalog types (no PartyMember conversion needed). */
  private buildLockOptions(pos: Position): LockEncounterOptions {
    const picker = this.findLockpicker();
    const lockpickCharges = countLockpicks(this.party);
    const knockSpell = this.catalog.knockSpell ?? null;
    const knockCaster = knockSpell
      ? this.findKnockCaster(knockSpell)
      : null;
    const knockMpCost = knockSpell ? (knockSpell.mp_cost ?? 0) : null;
    const usableKey = this.findUsableKey();
    return { pos, picker, lockpickCharges, knockCaster, knockMpCost, usableKey };
  }

  /** Find the first party-stash entry that is a usable key for this
   *  door. Today every locked door is a plain lock, so any item
   *  whose catalog `item_type === "key"` qualifies (the iron_key).
   *  When the multi-lock system lands this also checks the key's
   *  `opens` against the door's `lock_type`; until then `lock_type`
   *  is always unset so the generic match holds. Returns the id +
   *  display name, or null when the party carries no fitting key. */
  private findUsableKey(): { id: string; name: string } | null {
    for (const entry of this.party.inventory ?? []) {
      if (!this.keyItemIds.has(entry.item)) continue;
      return {
        id: entry.item,
        name: this.itemNameById.get(entry.item) ?? entry.item,
      };
    }
    return null;
  }

  /** Remove one unit of `itemId` from the in-session party stash.
   *  Mirrors {@link consumeLockpick} — decrements `charges` and drops
   *  the row at zero, or removes a charge-less row outright. The host
   *  separately removes the key from the PERSISTED inventory on the
   *  `consumedItemId` it gets back from {@link attemptUseKey}; this
   *  keeps the kernel's own copy (used to rebuild `usableKey` on a
   *  re-bump) consistent within the session. */
  private consumeKey(itemId: string): void {
    const inv = this.party.inventory;
    if (!inv) return;
    for (let i = 0; i < inv.length; i++) {
      const entry = inv[i];
      if (entry.item !== itemId) continue;
      const charges = (entry.charges ?? 1) - 1;
      if (charges <= 0) inv.splice(i, 1);
      else inv[i] = { ...entry, charges };
      return;
    }
  }

  private findLockpicker(): SimCharacter | null {
    // Thief always wins (specialist); a L3+ Ranger is the fallback.
    let ranger: SimCharacter | null = null;
    for (const m of this.activeMembers) {
      if (m.hp <= 0) continue;
      if (m.class === "thief") return m;
      if (m.class === "ranger" && m.level >= 3 && !ranger) ranger = m;
    }
    return ranger;
  }

  private findKnockCaster(spell: SimSpell): SimCharacter | null {
    const classes = this.catalog.characterClasses ?? [];
    const classById = new Map<string, SimCharacterClass>();
    for (const c of classes) classById.set(c.id, c);
    for (const m of this.activeMembers) {
      if (m.hp <= 0) continue;
      const klass = classById.get(m.class);
      if (!klass || !klass.casting_type) continue;
      if (!klass.casting_type.includes(spell.casting_type)) continue;
      if (m.level < (spell.min_level ?? 1)) continue;
      return m;
    }
    return null;
  }

  private consumeLockpick(): void {
    const inv = this.party.inventory;
    if (!inv) return;
    for (let i = 0; i < inv.length; i++) {
      const entry = inv[i];
      if (!isLockpickEntry(entry.item)) continue;
      const charges = (entry.charges ?? 1) - 1;
      if (charges <= 0) inv.splice(i, 1);
      else inv[i] = { ...entry, charges };
      return;
    }
  }

  private applyUnlock(
    pos: Position,
    outcome: "picked" | "knocked" | "unlocked",
  ): void {
    this.unlockedCells.add(`${pos.col},${pos.row}`);
    // The sprite for a "Locked Door" tile_id stays the same in the
    // simulator — we don't have a per-id sprite swap in the sim
    // pipeline (the editor pipeline owns sprites). The host can
    // listen for `lock_resolved` and re-render if it wants to. We
    // do trigger a relight in case the unlocked cell's obstructs
    // flag flips elsewhere.
    this.bridge.relight();
    this.emit({ kind: "lock_resolved", pos, outcome });
  }

  /** Tear down: clear the sprite, remove the key listener, mark the
   *  instance as inert. Calling step / etc. after dispose is a no-op. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeKeyListener();
    this.bridge.setPartyLight(null);
    this.bridge.clearParty();
    // Clear any drawn roamers / placed encounters so a re-entry to
    // sim mode starts blank. Also restore the static cell overlays
    // by emptying the suppression set.
    this.bridge.setRoamerPositions?.([]);
    this.bridge.setPlacedEncounterPositions?.([]);
    this.bridge.setSuppressedEncounterCells?.(new Set());
    this.bridge.relight();
    this.listeners.clear();
  }

  // ── internals ───────────────────────────────────────────────────

  private onKey(key: string): void {
    // Space (either spelling) waits a turn in place — lets a blocking
    // NPC drift out of the way without the party having to move.
    if (key === " " || key === "Spacebar") {
      this.waitTurn();
      return;
    }
    const dir = directionForKey(key);
    if (!dir) return;
    this.stepInDirection(dir);
  }

  private currentLightRange(): number {
    // Light range is data-driven from the lit source's item: a held
    // torch lights to the torch item's `light_range` (items.json),
    // mirroring the combat side which already reads `light_range` off
    // items / ammo. Falls back to TORCH_LIGHT_RANGE only when the
    // catalog has no torch record or it omits the field.
    let best = 0;
    if (this.party.torch_steps > 0) {
      const torch = (this.catalog.items ?? []).find(
        (it) => it.item_type === "torch" || it.id === "torch",
      );
      best = Math.max(
        best,
        typeof torch?.light_range === "number" && torch.light_range > 0
          ? torch.light_range
          : TORCH_LIGHT_RANGE,
      );
    }
    // Light from the spell's countdown, or permanently from an
    // equipped Light-granting item (Sun Sword).
    if ((this.party.magic_light_steps ?? 0) > 0 || this.getItemLight?.()) {
      best = Math.max(best, MAGIC_LIGHT_RANGE);
    }
    return best;
  }

  private computeLightSource(): SimLightSource | null {
    return partyLightSource(this.pos, this.currentLightRange());
  }

  private emit(event: SimEvent): void {
    for (const listener of this.listeners) {
      // Listeners are user code — never let one throw take down the
      // dispatch loop for the others.
      try {
        listener(event);
      } catch {
        /* swallow */
      }
    }
  }

  /** Build the walkable-cell list quest-driven placement consumes.
   *  Excludes any cell that:
   *
   *   - isn't walkable;
   *   - already carries a painted encounter (those have their own
   *     entity from {@link findPlacedEncounters} — a duplicate at the
   *     same coord would render two roamers on the same tile);
   *   - carries an `npc`, `counter`, `spawn`, `quest`, `item`, or
   *     `link` (these are reserved interaction tiles — dropping a
   *     monster here would silently swallow the player's bump into
   *     the NPC, shop, etc.);
   *   - is the party's spawn cell (otherwise the encounter would
   *     fire on the very first frame).
   *
   *  Returns a fresh array — `findQuestPlacedEncounters` consumes it
   *  with `splice` so callers must not share. */
  private collectQuestPlacementCells(
    opts: MapSimulationOptions,
  ): Array<[number, number]> {
    const partyCol = opts.startAt?.col ?? opts.party.start_position.col;
    const partyRow = opts.startAt?.row ?? opts.party.start_position.row;
    const out: Array<[number, number]> = [];
    for (let r = 0; r < opts.grid.length; r++) {
      const row = opts.grid[r];
      if (!row) continue;
      for (let c = 0; c < row.length; c++) {
        const cell = row[c];
        if (!cell || !cell.walkable) continue;
        // Reserved interaction tiles.
        if (cell.encounter) continue;
        if (cell.npc) continue;
        if (cell.counter) continue;
        if (cell.spawn) continue;
        if (cell.quest) continue;
        if (cell.dungeon) continue;
        if (cell.link) continue;
        // Party spawn.
        if (c === partyCol && r === partyRow) continue;
        out.push([c, r]);
      }
    }
    return out;
  }
}
