"use client";

/**
 * PlayHost — the game's world scene.
 *
 * Boot order on mount:
 *   1. Read the WorldSave from localStorage. No save → punt back to
 *      /play with a "no save" message.
 *   2. Load the module catalogs the kernel needs: maps + map_tiles
 *      palette (for grid materialization), characters, races, classes,
 *      effects, encounters, spawns, monsters, character_classes,
 *      spells (Knock for the lock dialog), counters (referenced by
 *      tiles).
 *   3. Resolve the saved currentMapId against the module's maps.json,
 *      backfill cells from the palette where fields are missing.
 *   4. Mount a small Phaser game containing one scene. The scene
 *      constructs a `WorldRenderer` for the shared scaffolding and a
 *      `MapSimulation` driven by a SceneBridge that delegates to the
 *      renderer.
 *
 * Event handling on the kernel:
 *   - `linked` → snapshot map mutations + party state into the save,
 *     write it, then either teleport the party (same-map portal) or
 *     remount the host with the new map.
 *   - `lock_encountered` → open the existing LockDialogOverlay.
 *   - Everything else (NPC, counter, spawn, dungeon) is logged for
 *     now; the overlay surface lands in Phase 2.5 / 4.
 *
 * Cross-map navigation strategy: same-map links call
 * `sim.teleport(x, y)` (the renderer's grid stays valid). Different-
 * map links bump a remount key; the load effect re-runs against the
 * new `currentMapId` and a fresh Phaser game spins up.
 */

import { getModuleSource } from "@/data_model/sourceConfig";
import { spriteUrl, seedSpriteRouting } from "@/data_model/spriteUrl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { withBasePath } from "@/util/basePath";
import { mergeModel } from "@/data_model/merge";
import { StaticModuleSource } from "@/data_model/StaticModuleSource";
import { ChestDialogOverlay } from "@/editor/ChestDialogOverlay";
import { partyHasItemLight } from "@/play/itemLight";
import { LockDialogOverlay } from "@/editor/LockDialogOverlay";
import { QuestDialogOverlay } from "@/editor/QuestDialogOverlay";
import { paidList } from "@/play/questRewardText";
import { PlayPartyScreenOverlay } from "./PlayPartyScreenOverlay";
import { aboutPerson, adventureOver, adventurePlaces, cellFor, freedKey, homesOf, isFreed, questsGiven, spotOf, standInPlaces, type Spot, type QuestsTaken } from "@/play/adventurePlaces";
import {
  PlayQuestCelebration,
  isStickyCelebration,
  logEventCard,
  returnToGiverSubtitle,
  stepFinalSubtitle,
  type PlayQuestCelebrationKind,
} from "./PlayQuestCelebration";
import { PlayMainQuestFinale } from "./PlayMainQuestFinale";
import { computeAdventureRecap, type AdventureRecap } from "@/play/adventureRecap";
import { PlayLogOverlay } from "./PlayLogOverlay";
import { PlayHelpTipsOverlay } from "./PlayHelpTipsOverlay";
import { PlayQuestLogOverlay } from "./PlayQuestLogOverlay";
import { PlayLoreOverlay } from "@/play/LoreOverlay";
import { PlayJournalOverlay } from "./PlayJournalOverlay";
import { PlayNoticeBoardOverlay } from "@/play/NoticeBoardOverlay";
import { PlayCampRestOverlay } from "@/play/CampRestOverlay";
import { stairsPlacardText } from "@/play/stairsPlacard";
import { tickPoisonOnStep } from "@/play/memberEffects";
import { MAP_STEPS_PER_ROUND } from "@/battle/combat/effects/statusEffects";
import type { CampRestReport } from "@/play/campRest";
import {
  journalEntries,
  markLoreRead,
  normalizeLore,
  type LoreRecord,
} from "@/play/lore";
import { bestiaryLoreRecords, recordBattle } from "@/play/bestiary";
import { spriteUrl as resolveSpriteUrl } from "@/data_model/spriteUrl";
import { PlayExplorationPanel } from "./PlayExplorationPanel";
import {
  ensureMoonTextures,
  moonTextureKey,
} from "@/play/moonPhaseTexture";
import { setActiveModule, loadModuleConfig } from "@/battle/world/Module";
import {
  dueLogEventLines,
  normalizeLogEvents,
  type LogEventRecord,
} from "@/play/logEvents";
import { PlaySaveMenuOverlay } from "./PlaySaveMenuOverlay";
import { PlayCounterShopOverlay } from "./PlayCounterShopOverlay";
import { PlayEncounterOverlay } from "./PlayEncounterOverlay";
import {
  summarizeRoster,
  type EncounterRoller,
} from "@/play/encounterChoices";
import { PlayNpcDialogOverlay } from "./PlayNpcDialogOverlay";
import { normalizeNpcDialogs } from "@/data_model/npcDialogs";
import { rolledNpcChatter } from "@/fragments/npcChatter";
import {
  DEFAULT_FRAGMENT_SETTINGS,
  type FragmentSettings,
} from "@/fragments/settings";
import { normalizeFragments, type Fragment } from "@/fragments/types";
import { LinkPlacard } from "@/play/LinkPlacard";
import { TravelPlacard } from "@/play/TravelPlacard";
import {
  questsTargetingPlace,
  type QuestPlacardTarget,
} from "@/play/questPlacardTargets";
import type { CombatResolved } from "@/battle/scenes/CombatScene";
import { PlayCombatHost } from "./PlayCombatHost";
import { buildArenaCells, buildCustomArenaCells } from "@/play/buildArenaCells";
import { generateDungeonFromRecord } from "@/sim/dungeon/generateFromRecord";
import { placeDungeonItems } from "@/play/dungeonItems";
import { questEncountersByFloor } from "@/play/questFloorEncounters";
import { beatStartedLine, questCard, withoutTitle, type QuestCardData, type QuestCardKind } from "@/play/questCard";
import {
  dungeonEncounterRefs,
  dungeonLevelToMap,
  floorMapId,
  EXIT_TO_OVERWORLD_MAP_ID,
} from "@/sim/dungeon/dungeonLevelToMap";
import {
  clearAllDungeonSessions,
  clearDungeonSession,
  dungeonInstanceKey,
  getOrCreateDungeonSession,
  getFloorMutations,
  hydrateDungeonLevels,
  peekDungeonSession,
  serialiseDungeonLevels,
  writeFloorMutations,
} from "@/sim/dungeon/dungeonSession";
import { dungeonRunSeed, ensureWorldSeed } from "@/play/worldSeed";
import { applyPitFall, pitFallReport, type PitFallLine } from "@/play/pitFall";
import { PlayPitFallOverlay } from "@/play/PitFallOverlay";
import { reconcilePartyEffects } from "@/play/partyEffects";
import type { DungeonRecord } from "@/sim/dungeon/types";
import type { DungeonLevel } from "@/battle/world/Dungeon";
import {
  TILE_STAIRS_DOWN,
} from "@/battle/world/Dungeon";
import { dungeonSpriteKeys } from "@/sim/dungeon/tileMapping";
import { type EncounterTemplate } from "@/battle/world/Encounters";
import {
  MapSimulation,
  type LockEncounterOptions,
  type SceneBridge,
  type SpawnEncounterOptions,
} from "@/sim/MapSimulation";
import {
  claimQuestRewards,
  creditQuestDiscover,
  creditQuestFree,
  creditQuestLore,
  creditQuestMeet,
  creditQuestClearDungeon,
  creditQuestRetrieve,
  ensureQuestStates,
  expandSpelunkingQuests,
  parseQuestsFile,
  withQuestGivers,
  questsOnBoard,
  questsStartedBy,
  questStepsDone,
  questUnlocked,
  type CombatLocation,
  type QuestTriggerEvent,
  type QuestDef,
  type QuestState,
  type QuestStepRewards,
  type RewardTravel,
} from "@/battle/world/Quests";
import { overlayVisibleAt, tintForCell } from "@/sim/lighting";
import { normalizeFogStyles } from "@/sim/fogStyle";
import {
  normalizeNpcBehavior,
  npcBehaviorWanders,
  startNpcDance,
} from "@/sim/npcBehavior";
import { computeQuestGlowCells } from "@/sim/questGlow";
import {
  DEFAULT_MOVE_TWEEN_MS,
  TILE_SIZE,
  WorldRenderer,
} from "@/sim/scene/WorldRenderer";
import { PaintedHelpScreen } from "@/sim/scene/PaintedHelpScreen";
import {
  PaintedQuestLog,
  type PaintedQuestLogData,
} from "@/sim/scene/PaintedQuestLog";
import {
  campfireRest,
  glowAura,
  healingSparkles,
  itemPickup,
  potionDrink,
  potionTint,
  radialBurst,
  screenShake,
  VFX_COLOURS,
} from "@/vfx/Vfx";
import { Sfx } from "@/battle/audio/Sfx";
import { Soundtrack } from "@/audio/SoundtrackPlayer";
import {
  MINUTES_PER_STEP,
  advanceClock,
  adventureDay,
  clockFromDate,
  lunarPhaseIndex,
  timeStr,
  isDawn,
  isDay,
  isDusk,
  makeClock,
} from "@/battle/world/GameTime";
import { isWaterCell } from "@/sim/tileTags";

/** How many log lines the adventure log retains. The in-canvas
 *  scene-log strip shows just the most recent one or two, but the
 *  L-key Log overlay (PlayLogOverlay) renders the full buffer, so we
 *  keep enough history to actually review a session. 200 lines is
 *  a few KB of strings; cheap to hold in memory. */
const MAX_LOG = 200;

/** Bottom-bar clock readout: "DAY 3  ·  3:45PM" (the moon is an icon
 *  painted beside it). Day counts from the adventure's first day. */
function clockBarText(clockMinutes: number, startMinutes: number): string {
  const now = { totalMinutes: clockMinutes };
  return `DAY ${adventureDay(now, { totalMinutes: startMinutes })}  ·  ${timeStr(now)}`;
}

/** Pixel height of the in-canvas bottom log strip — mirrors v1's
 *  `LOG_HEIGHT` constant from SceneLog. Reserved by the camera's
 *  setBounds (height + PLAY_LOG_HEIGHT) so the bottom row of tiles
 *  can scroll above the strip rather than hide behind it. */
const PLAY_LOG_HEIGHT = 32;

/** Widest / tallest window shape the world view stretches to fill.
 *  Outside this range (a portrait phone, a freakishly wide strip) the
 *  view stops growing and Scale.FIT letterboxes the rest, so the
 *  backbuffer never balloons. */
const PLAY_MIN_ASPECT = 1;
const PLAY_MAX_ASPECT = 3.6;

/**
 * Logical size of the play view for a given stage element — the
 * edge-to-edge frame. The view keeps the window's shape (so there are
 * no letterbox bars) while never dropping below the standard
 * LOGICAL_WIDTH × LOGICAL_HEIGHT frame, so the log strip and the
 * painted Help / Quest Log panels always have at least the room they
 * were designed for. Wider windows get a wider frame (more map in
 * view); taller-than-16:9 windows get a taller one. Tile size on
 * screen is set separately (NATIVE_TILE_CSS_PX), so a bigger frame
 * means more tiles, not bigger tiles.
 *
 * Returns null when the element has no size yet (or is hidden, e.g.
 * `display: none` under combat) — callers keep the current frame.
 */
function playFrameFor(
  el: HTMLElement | null,
): { width: number; height: number } | null {
  const w = el?.clientWidth ?? 0;
  const h = el?.clientHeight ?? 0;
  if (w <= 0 || h <= 0) return null;
  const aspect = Math.min(Math.max(w / h, PLAY_MIN_ASPECT), PLAY_MAX_ASPECT);
  if (aspect >= LOGICAL_WIDTH / LOGICAL_HEIGHT) {
    return { width: Math.round(LOGICAL_HEIGHT * aspect), height: LOGICAL_HEIGHT };
  }
  return { width: LOGICAL_WIDTH, height: Math.round(LOGICAL_WIDTH / aspect) };
}

/** Trap-burst colours `[main, accent]` keyed by the trap record's
 *  `damage_type` — green puff for poison, violet for magic, etc.
 *  Unlisted / absent types fall back to the legacy fire-orange so
 *  pre-catalog traps look exactly as they always did. */
const TRAP_VFX_DEFAULT: [number, number] = [
  VFX_COLOURS.fire,
  VFX_COLOURS.ember,
];
/** Show the trap card dialog when a trap goes off. Off: traps report
 *  in the adventure log only. */
const SHOW_TRAP_CARD = false;

const TRAP_VFX_BY_DAMAGE_TYPE: Record<string, [number, number]> = {
  fire: [VFX_COLOURS.fire, VFX_COLOURS.ember],
  poison: [VFX_COLOURS.heal, VFX_COLOURS.curse],
  magic: [VFX_COLOURS.arcane, VFX_COLOURS.curse],
  arcane: [VFX_COLOURS.arcane, VFX_COLOURS.curse],
  lightning: [VFX_COLOURS.lightning, VFX_COLOURS.white],
  cold: [VFX_COLOURS.shield, VFX_COLOURS.white],
  ice: [VFX_COLOURS.shield, VFX_COLOURS.white],
};

/** Map the game clock's time-of-day classification onto the
 *  WorldRenderer's lighting mode. Dawn + dusk both render as
 *  "twilight" (the lighting helper uses softer falloff than full
 *  night). Outside the day/twilight windows, the world is at full
 *  night ambient — full darkness with torch pools punching through. */
function lightingModeFromClock(
  clockMinutes: number,
): "day" | "twilight" | "night" {
  const clock = { totalMinutes: clockMinutes };
  if (isDay(clock)) return "day";
  if (isDawn(clock) || isDusk(clock)) return "twilight";
  return "night";
}

/** Convert a map's authored lighting override to the renderer's
 *  three-band lighting mode. Returns `null` when the map has no
 *  override (default `"world_time"`) — callers fall back to
 *  `lightingModeFromClock` in that case. The "darkness" authored
 *  value maps to the renderer's "night" mode so torches still throw
 *  light pools through it. */
function mapForcedLightingMode(
  map: { lighting?: "day" | "twilight" | "darkness" } | null | undefined,
): "day" | "twilight" | "night" | null {
  switch (map?.lighting) {
    case "day":
      return "day";
    case "twilight":
      return "twilight";
    case "darkness":
      return "night";
    default:
      return null;
  }
}

/** Apply a {@link QuestStepRewards} payload to a {@link WorldSave} and
 *  the live world side-effects (grid mutation, sprite repaint, boat
 *  registration, relight). Used by the kill-credit and retrieve-credit
 *  paths to fire step-scoped rewards the moment a step's
 *  `stepProgress` flips from false to true.
 *
 *  Semantics match {@link QuestRewards} application in `onQuestDecline`:
 *
 *   - **items** merge into the party's inventory via `addToInventory`
 *     (stack-aware via the items catalog). When `skipItems` is true
 *     the caller has already handled item granting another way
 *     (e.g. the kill-credit path mutates `gameState.partyData.inventory`
 *     so the post-combat sync — which would otherwise overwrite
 *     `save.party.inventory` from the kernel's view — preserves the
 *     additions). `summary` still reports the items so the
 *     celebration subtitle reads correctly.
 *   - **tileAdds** append to `save.maps[mapId].tileOverrides` so the
 *     mutation survives reload + re-entry. If the affected cell is on
 *     the currently-mounted map, the live grid + cell sprite update in
 *     the same frame so the player sees the bridge appear immediately;
 *     boat-flagged tiles also register with the kernel via `addBoatAt`
 *     so the boarding logic recognises the new cell. Cells on other
 *     maps just get the override stamped; the mount-time apply pass
 *     picks them up next visit.
 *
 *  Returns the next save plus a short summary suitable for appending
 *  to a step-completion celebration subtitle (e.g.
 *  `"+Camping Supplies · 1 map change"`) — empty when neither items
 *  nor tileAdds were authored. The renderer is relit when at least
 *  one tile_add landed, since walkability / light-source changes can
 *  flip torch behaviour in newly-passable corridors. */
function applyStepRewardsToSave(
  save: WorldSave,
  rewards: QuestStepRewards,
  ctx: {
    catalog: LoadedCatalog | null;
    renderer: WorldRenderer | null;
    sim: MapSimulation | null;
    /** True when the caller has already added the items elsewhere
     *  (e.g. directly into `gameState.partyData.inventory` during a
     *  kill-credit, to survive the post-combat sync's inventory
     *  overwrite). Defaults to false — the retrieve-credit path
     *  takes the default since it runs outside combat resolution and
     *  the save is the source of truth. */
    skipItems?: boolean;
  },
): {
  nextSave: WorldSave;
  summary: string;
  hadTileAdds: boolean;
  /** The step's travel reward, if authored. NOT applied here — the
   *  caller hands it to `queueRewardTravel`, which shows the
   *  announcement placard and moves the party when the player clicks
   *  Travel. */
  travel: RewardTravel | null;
} {
  const travel = rewards.travel ? { ...rewards.travel } : null;
  if (
    rewards.items.length === 0 &&
    rewards.returnItems.length === 0 &&
    rewards.tileAdds.length === 0
  ) {
    return { nextSave: save, summary: "", hadTileAdds: false, travel };
  }
  const summaryParts: string[] = [];

  // ── Items (granted + returned) ──────────────────────────────────
  // Resolve a catalog display name, falling back to the raw id so a
  // missing catalog entry still surfaces *something* recognisable.
  const catalogItems = ctx.catalog?.items ?? [];
  const labelFor = (id: string) =>
    catalogItems.find((it) => it.id === id)?.name || id;
  let nextParty: SavedPartyState = save.party;
  // When `skipItems` is set the caller has already mutated the live
  // battle-state party for BOTH the grants and the returns (see
  // `applyStepItemsToBattleState`), so leave the save party alone here
  // and let the post-combat sync carry the kernel's view across.
  if (!ctx.skipItems) {
    // Grants land in the shared stash.
    let stash = save.party.inventory.map((e) => ({ ...e }));
    for (const id of rewards.items) {
      stash = addToInventory(stash, id, catalogItems, 1);
    }
    nextParty = { ...save.party, inventory: stash };
    // "Return Item": reclaim the listed ids from ANYWHERE in the party
    // — shared stash, a member's personal inventory, or an equipped
    // slot. Each id removes one copy (stack-aware). Best-effort: a
    // party that no longer holds the item just keeps completing the
    // step.
    nextParty = removeItemsFromSavedParty(
      nextParty,
      rewards.returnItems,
      catalogItems,
    );
  }
  if (rewards.items.length > 0) {
    summaryParts.push(`+${rewards.items.map(labelFor).join(", ")}`);
  }
  if (rewards.returnItems.length > 0) {
    // Minus sign signals the reclaim in the celebration subtitle, e.g.
    // "−Skeleton Key" so the player sees the item leave their pack.
    summaryParts.push(`−${rewards.returnItems.map(labelFor).join(", ")}`);
  }

  // ── Tile adds ──────────────────────────────────────────────────
  const nextMaps: typeof save.maps = { ...save.maps };
  const liveMap = ctx.catalog?.map;
  const palette = ctx.catalog?.palette ?? [];
  const r = ctx.renderer;
  let tileAddsApplied = 0;
  for (const op of rewards.tileAdds) {
    const { map: mapId, col, row, tile_id: tileId } = op;
    if (!tileId) continue;
    const prev = nextMaps[mapId] ?? {
      unlockedCells: [],
      defeatedEncounters: [],
      destroyedLairs: [],
    };
    const nextOverrides = [
      ...(prev.tileOverrides ?? []),
      { col, row, tileId },
    ];
    nextMaps[mapId] = { ...prev, tileOverrides: nextOverrides };
    tileAddsApplied += 1;
    if (liveMap && mapId === liveMap.id) {
      if (
        row >= 0 &&
        row < liveMap.height &&
        col >= 0 &&
        col < liveMap.width
      ) {
        const source = palette.find((t) => t.id === tileId);
        if (source) {
          liveMap.grid[row][col] = {
            ...source,
          } as typeof liveMap.grid[number][number];
          if (r && source.sprite) {
            r.setCellSprite(col, row, source.sprite);
          }
          if (
            (source as { boat?: boolean }).boat === true &&
            ctx.sim &&
            source.sprite
          ) {
            ctx.sim.addBoatAt(col, row, source.sprite);
          }
        }
      }
    }
  }
  if (tileAddsApplied > 0) {
    summaryParts.push(
      tileAddsApplied === 1
        ? "world changed"
        : `${tileAddsApplied} world changes`,
    );
  }

  const hadTileAdds = tileAddsApplied > 0;
  const nextSave: WorldSave = {
    ...save,
    party: nextParty,
    maps: nextMaps,
  };
  if (r && hadTileAdds) r.relight();
  return {
    nextSave,
    summary: summaryParts.join(" · "),
    hadTileAdds,
    travel,
  };
}

/** Apply a kill step's item grants AND returns to the live
 *  `gameState.partyData.inventory` so the post-combat
 *  `applyCombatResultToSave` pass picks them up.
 *
 *  Why this exists: kill-credit step rewards fire from inside
 *  `resolveSpawnEncounter("won")` — which runs *before*
 *  `applyCombatResultToSave` overwrites `save.party.inventory` from
 *  `gameState.partyData.inventory`. If we only updated the save, the
 *  combat sync would silently throw the changes away. Mutating the
 *  kernel's view ensures both the additions and the "Return Item"
 *  removals survive the sync.
 *
 *  No-op when `gameState.partyData` is null (defensive — kill credits
 *  only fire during combat resolution, so this should always be live).
 *  Mirrors the stacking behaviour of `addToInventory` /
 *  `removeFromInventory` so a +1 Torch reward bumps an existing Torch
 *  stack rather than spawning a duplicate row, and a returned item
 *  decrements its stack.  */
function applyStepItemsToBattleState(
  items: ReadonlyArray<string>,
  returnItems: ReadonlyArray<string>,
  catalog: LoadedCatalog | null,
): void {
  if (items.length === 0 && returnItems.length === 0) return;
  const post = gameState.partyData;
  if (!post) return;
  const catalogItems = catalog?.items ?? [];
  // Grants land in the shared stash (mutated in place so the post-combat
  // sync re-reads the additions).
  if (items.length > 0) {
    let next: ReadonlyArray<{
      item: string;
      charges?: number;
      durability?: number;
    }> = post.inventory;
    for (const id of items) {
      next = addToInventory(next, id, catalogItems, 1);
    }
    post.inventory.length = 0;
    for (const e of next) post.inventory.push(e);
  }
  // "Return Item": reclaim from ANYWHERE in the live party — shared
  // stash, a member's personal inventory, or an equipped slot — so the
  // reclaim survives the post-combat sync (which overwrites the save's
  // stash, member inventories, AND equipped slots from this kernel
  // party). Mutates `post` in place.
  removeItemsFromLiveParty(post, returnItems, catalogItems);
}

/** Build the JSON-safe SavedMapState for a current sim snapshot.
 *  Centralised so the three save sites — the explicit "save current"
 *  checkpoint, the same-map teleport branch, and the cross-map link
 *  branch — all persist the SAME fields. A missing field on any one
 *  path resets that state on the next mount (e.g. boatPositions
 *  falling back to a fresh grid scan, snapping every boat back to
 *  its authored cell). */
function mapStateFromSnapshot(
  snap: ReturnType<MapSimulation["snapshot"]>,
  prev?: SavedMapState | undefined,
  /** Live fog-of-war visited set — owned by the renderer, not the
   *  sim kernel (visibility is render-time LOS state, not gameplay
   *  state). The host pulls this from `rendererRef.current?.
   *  getVisitedCells()` at each save site so the union grown over
   *  the course of the visit lands in the save next to the other
   *  per-map deltas. When omitted (defensive default), the prior
   *  `prev.visitedCells` carries through — that protects us from
   *  accidentally clearing the fog on a save path that hasn't yet
   *  been wired up to pass the live set. */
  visitedCells?: ReadonlySet<string>,
): SavedMapState {
  const boatPositions: Record<string, string> = {};
  for (const [key, sprite] of snap.boatPositions) {
    boatPositions[key] = sprite;
  }
  // Spread `prev` first so any field the live snapshot DOESN'T
  // surface — today that's `tileOverrides`, tomorrow could be any
  // future authored-content per-map field — carries forward across
  // saves. Snapshot-derived fields overwrite the prev values
  // because the sim is the source of truth for runtime state
  // (boat positions, defeated encounters, etc.).
  //
  // Without this merge, crossing a cross-map link wiped any
  // `tileOverrides` the quest-reward path had written into
  // save.maps[id] — the snapshot built a fresh SavedMapState
  // without that field and overwrote the prior one. Symptom: a
  // quest that adds a boat-tile shows the boat until the party
  // walks through a link, then the tile disappears.
  return {
    ...(prev ?? {}),
    unlockedCells: Array.from(snap.unlockedCells),
    defeatedEncounters: Array.from(snap.defeatedEncounters),
    destroyedLairs: Array.from(snap.destroyedLairs),
    boatPositions,
    // Fog of war — prefer the live renderer set when supplied,
    // else fall back to whatever was already on disk so unwired
    // save paths don't reset the player's exploration progress.
    visitedCells: visitedCells
      ? Array.from(visitedCells)
      : prev?.visitedCells ?? [],
    // Picked-item cells — flushed from the kernel's running set so
    // collected items (regular walk-onto + chest-Open) stay gone
    // when the catalog reloads on the next map mount.
    pickedItemCells: Array.from(snap.pickedItemCells),
  };
}
import {
  downloadSaveExport,
  listSlotSaves,
  loadWorld,
  saveLog,
  saveToSlot,
  saveWorld as writeSave,
} from "@/play/save";

/** The log as of the latest render — every save PlayHost writes
 *  carries it (see the `saveWorld` wrapper below), so a save built
 *  from a snapshot that predates the newest messages still persists
 *  the full log. Seeded from the save on load. */
let liveLog: ReadonlyArray<string> = [];

/** All PlayHost saves go through here so the message log rides along
 *  with whatever else is being saved. */
function saveWorld(save: WorldSave): boolean {
  return writeSave({ ...save, log: liveLog });
}
import {
  addToInventory,
  consumeOneFromInventory,
  mergeStackRows,
} from "@/play/inventoryStacking";
import {
  removeItemsFromSavedParty,
  removeItemsFromLiveParty,
} from "@/play/returnQuestItems";
import { counterStockKey, dungeonRunPrefix } from "@/play/counterStock";
import { applyCombatResultToSave } from "@/play/syncFromBattle";
import { gameState } from "@/battle/state";
import {
  awardQuestXpWithLevelUps,
  type QuestLevelUpEvent,
  type QuestXpCharacterRef,
  type QuestXpRaceRef,
} from "@/play/awardQuestXp";
import type { RawClass } from "@/battle/world/Classes";
import {
  DEFAULT_EXPLORATION_XP,
  explorationRewardFor,
  type ExplorationXpSettings,
  markFirstTime,
  npcMeetKey,
  questGiverMeetKey,
  seedDiscoveredMaps,
} from "@/play/explorationXp";
import {
  dungeonClearProgress,
  dungeonClearXp,
  isDungeonCleared,
  type ClearMonster,
} from "@/play/dungeonClear";
import {
  dungeonRespawnStatus,
  reclaimDungeon,
  stampDungeonCleared,
} from "@/play/dungeonRespawn";
import { herbalismOnStep } from "@/play/herbalism";
import {
  readPressurePlate,
  togglePressurePlate,
} from "@/play/pressurePlates";
import {
  resolveTrapOutcome,
  resolveTrapRecord,
  trapCard,
  type TrapCard,
  type TrapOutcome,
  type TrapRecord,
  type TrapVictim,
} from "@/play/traps";
import {
  partyHasDetectTraps,
  rollTrapDetection,
  trapDetectDc,
  trapDetectors,
  trapsEnteringView,
  type DetectorClass,
} from "@/play/trapDetection";
import { PlayTrapOverlay } from "@/play/TrapOverlay";
import {
  PlayPrisonerFreedOverlay,
  type PrisonerFreedInfo,
} from "@/play/PrisonerFreedOverlay";
import { trapFxId, trapFxOrigin } from "@/play/trapFx";
import { playTrapFx } from "@/play/playTrapFx";
import { getFxRecord } from "@/vfx/fxCatalog";
import { seedFxRecords } from "@/play/seedBattleCaches";
import { applyPassiveRegen, regenHasEffect } from "@/play/passiveRegen";
import {
  completedStepIds,
  isStepDone,
  markStepDone,
} from "@/play/questSteps";
import {
  doneBeforeTaken,
  meetCountsEarly,
  notYetTaken,
  settleEarlySteps,
} from "@/play/questDoneEarly";
import { meetsGiverFirst } from "@/play/meetFirst";
import { wordsOnBoard, wordsWhenMet, wordsWhenMetAgain, type MeetBeat } from "@/play/meetWords";
import {
  creditKillSteps,
  isKernelQuestKill,
  type KillStepCredit,
} from "@/play/creditKillStep";
import {
  attemptPickpocket,
  canPickpocket,
} from "@/play/raceAbilities";
import type {
  PendingRewardTravel,
  SavedMapState,
  SavedPartyState,
  WorldSave,
} from "@/play/saveTypes";
import type {
  SimCharacter,
  SimCharacterClass,
  SimEffect,
  SimEncounterRef,
  SimGrid,
  SimMonsterRef,
  SimParty,
  SimQuestRef,
  SimRace,
  SimSpell,
} from "@/sim/types";
import type { SimSpawn } from "@/sim/spawn";
import type { CharacterRecord } from "@/editor/CharacterSheet";
import {
  RENDER_SCALE,
  nativeWorldZoom,
  installHiDpiText,
  installWorldAndUiCameras,
  swapTexture,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
} from "@/util/renderScale";
import { toggleFullscreen } from "@/util/fullscreen";
import {
  ExplorationTouchControls,
  PhoneControlPanel,
  RotateDevicePrompt,
  TouchTooltipLayer,
  usePhoneLayout,
  useTouchUi,
} from "./PlayTouchControls";
import { refreshOnViewportChange, SafariNote, useSafariNote, useVisibleViewport } from "./PlayViewport";
import { setBusy, useBusy } from "@/play/busy";
import { LoadingNotice } from "@/play/LoadingNotice";
import { startCacheWorker } from "@/util/cacheWorker";

/** Cells the kernel reads. Mirrors `TileType` from the editor without
 *  pulling that module's React-side type in. The cell carries every
 *  field MapSimulation looks at (walkable, link, locked, light_source,
 *  encounter, spawn, npc, counter, dungeon) plus the render fields
 *  WorldRenderer reads (sprite, animation). */
interface PlayCell {
  id: string;
  sprite?: string;
  /** Optional purely-visual background sprite drawn behind `sprite`. */
  background_sprite?: string;
  walkable?: boolean;
  obstructs?: boolean;
  locked?: boolean;
  light_source?: boolean;
  light_range?: number;
  animation?: string | null;
  counter?: string;
  encounter?: string;
  spawn?: string;
  npc?: string;
  dungeon?: string;
  boat?: boolean;
  /** Sprite of a boat moored on top of this (water) cell. */
  boat_sprite?: string;
  /** True = a boat can sail UNDER this tile (bridge semantics). The
   *  tile stays walkable on foot; the sim treats it as a sail-through
   *  for boat movement, and the play scene paints a bridge-top
   *  overlay above the boat so the vessel reads as passing beneath. */
  boat_passable?: boolean;
  tag?: string;
  link?: { map_id: string; x: number; y: number } | null;
  [k: string]: unknown;
}

interface PlayMapRecord {
  id: string;
  name: string;
  /** Authored prose about the place — shown in the link/dungeon
   *  confirm placard when an entering tile is flagged
   *  `show_link_placard`. Optional. */
  description?: string;
  width: number;
  height: number;
  grid: PlayCell[][];
  /** Optional authored lighting override. Absent → follow the world
   *  clock (the default). The three explicit values force the
   *  renderer into the matching band on this map regardless of the
   *  in-game hour: "darkness" maps to the renderer's "night" mode so
   *  torches throw real light pools, "day" / "twilight" lock the
   *  ambient brightness. Surfaced via the Map Properties dialog. */
  lighting?: "day" | "twilight" | "darkness";
  /** Whether fog-of-war applies on this map. Absent → true (default).
   *  `false` (set via the Map Properties dialog) reveals the whole
   *  map on entry — used for shops / small interiors. Independent of
   *  `lighting`: turning fog off doesn't change ambient brightness,
   *  only the explored / unexplored (cloud) gating. */
  fog_of_war?: boolean;
  /** Optional per-lighting-band cover style for unexplored cells —
   *  `{ day?, twilight?, night? }` each `"cloud" | "dark_cloud" |
   *  "darkness"`. Missing
   *  bands use the band default — clouds by day, dark clouds at
   *  twilight, darkness at night. See `@/sim/fogStyle`. */
  fog_style?: unknown;
  /** One-time "discovered this map" XP override. Absent → the module's
   *  `settings.exploration_xp.map`; 0 → no reward. See
   *  `@/play/explorationXp`. */
  exploration_xp?: number;
  /** Optional per-map background-music playlist. Each entry is an
   *  audio file URL. When present + non-empty, this list overrides
   *  the module-level default while the party is on this map;
   *  absent / empty falls back to the module's playlist. */
  soundtrack?: string[];
  /** Optional "restful" passive regen. When present, every turn the
   *  party spends on this map (a step OR a wait) trickles `hp` HP and
   *  `mp` MP back into each living member, capped at their peak. Used
   *  for towns / taverns / safe havens; absent → no passive healing.
   *  Never applied in dungeons (the host gates that). */
  passive_regen?: { hp: number; mp: number };
  /** Optional dungeon respawn: cleared generated dungeons whose
   *  entrance is on this map are reclaimed by monsters this many
   *  in-game days after the clear, and roll a fresh layout on the
   *  next visit. Absent / 0 → cleared stays cleared. See
   *  `@/play/dungeonRespawn`. */
  dungeon_respawn_days?: number;
}

/** Minimal item shape PlayHost uses to render overlays. The full
 *  v2 item record carries more (slots, durability, buy/sell, etc.);
 *  only the icon is read here. */
/** Does a living party member have an `aflame` item (Sun Sword)
 *  equipped? Polled every frame by the overworld renderer, so the
 *  answer is cached per save object (saves are replaced, not mutated,
 *  on every change). */
const aflameCache = new WeakMap<object, boolean>();
function partyWieldsAflame(
  save: WorldSave | null,
  items: ReadonlyArray<PlayItem> | undefined,
): boolean {
  if (!save || !items) return false;
  const cached = aflameCache.get(save);
  if (cached !== undefined) return cached;
  const aflame = new Set(items.filter((i) => i.aflame).map((i) => i.id));
  const roster = new Set(save.party.roster);
  const result =
    aflame.size > 0 &&
    save.party.members.some(
      (m) =>
        roster.has(m.id) &&
        m.hp > 0 &&
        Object.values(m.equipped ?? {}).some((id) => aflame.has(id)),
    );
  aflameCache.set(save, result);
  return result;
}

/** Living party member holds a Light-granting item (Sun Sword)?
 *  Read on every relight, so cached per save object like
 *  {@link partyWieldsAflame}. */
const itemLightCache = new WeakMap<object, boolean>();
function partyItemLight(
  save: WorldSave | null,
  items: ReadonlyArray<PlayItem> | undefined,
): boolean {
  if (!save || !items) return false;
  const cached = itemLightCache.get(save);
  if (cached !== undefined) return cached;
  const byId = new Map(items.map((i) => [i.id, i] as const));
  const result = partyHasItemLight(save.party, (id) => byId.get(id));
  itemLightCache.set(save, result);
  return result;
}

interface PlayItem {
  id: string;
  /** Effect the item grants while equipped (`magic_light` = Light). */
  grants_effect?: string;
  name?: string;
  description?: string;
  icon?: string;
  /** Burning weapon (Sun Sword) — fire on the wielder's hand + icon. */
  aflame?: boolean;
  /** True when multiple copies of this id collapse into one
   *  inventory row (Torch, Arrows, Lockpicks, …). Read by the
   *  stacking helpers when granting quest rewards or loot. */
  stackable?: boolean;
  /** Catalog charges — per-use effect, not inventory quantity. Kept
   *  on this minimal type so the loader doesn't have to strip the
   *  field. */
  charges?: number;
  /** Shop prices (gold). Used by the in-world counter shop overlay.
   *  Items where the field is absent / null / 0 can't be bought
   *  (or sold) at the corresponding side of a counter. */
  buy?: number | null;
  sell?: number | null;
  /** Catalog peak durability for non-stackable wear. Read by the
   *  counter shop overlay's durability-scaled sell pricing — a
   *  half-worn weapon nets half its base sell. Absent for items
   *  that don't wear (consumables, quest tokens). */
  durability?: number;
  /** True when the item is consumable from the party stash (Torch,
   *  Camping Supplies, Antidote, etc). Surfaces the Use button in
   *  the Party screen's stash list. */
  usable?: boolean;
  /** True when the catalog record describes a treasure chest. Cells
   *  whose `item` is a chest fire `chest_encountered` on bump
   *  (Open / Leave dialog) instead of the normal walk-to-pickup
   *  `item_picked` flow. The host reads `contents` to apply the
   *  payload to the save on Open. */
  is_chest?: boolean;
  /** Authored payload delivered to the party when the chest is
   *  opened. Both fields are optional; an empty chest still opens
   *  but is a flavour-only encounter. */
  contents?: {
    gold?: number;
    items?: ReadonlyArray<{ id: string; qty?: number }>;
  };
}

/** Minimal NPC shape PlayHost cares about — id + name + sprite +
 *  optional `counter` linking the NPC to a shop counter + optional
 *  `dialogs` array. When a player walks into an NPC, the dialog
 *  modal opens with the NPC's chatter; if the NPC also has a
 *  counter, the modal offers a Visit Counter button that opens
 *  the matching shop. */
interface PlayNpc {
  id: string;
  name?: string;
  sprite?: string;
  counter?: string;
  /** Authored dialog lines. Typed `unknown` deliberately — the JSON
   *  may carry the canonical array, a bare single-dialog object, or
   *  a plain string (hand-edit drift). Every consumer goes through
   *  `normalizeNpcDialogs`, which coerces all of those into the
   *  canonical array shape. */
  dialogs?: unknown;
  /** One-time "first conversation" XP override. Absent → the module's
   *  `settings.exploration_xp.npc`; 0 → no reward. */
  exploration_xp?: number;
  /** "wander" (default) | "dance" | "still" — see sim/npcBehavior. */
  behavior?: string;
  /** Authored backstory. Readable in the dialog via the Backstory
   *  toggle (same as the editor simulation). */
  personal_history?: string;
  /** Editor tags; "Role: X" (or a bare word) adds a speaker role for
   *  rolled chatter alongside the sprite's role. */
  tags?: unknown;
  /** Rolled chatter lines from the fragment library (0 = none). Absent
   *  → the module's settings.fragments.chatter_lines, for NPCs with no
   *  authored dialog only. See src/fragments/npcChatter.ts. */
  chatter_lines?: number;
}

/** One temple-style service row on a `kind: "service"` counter
 *  (Heal All HP, Cure Poisons, Raise Dead, etc.). Applied to the
 *  whole party in one click; cost gates by gold. */
interface PlayCounterService {
  id: string;
  name?: string;
  description?: string;
  cost?: number;
}

/** Shop / temple counter shape PlayHost needs for the in-world
 *  buy/sell overlay. Mirrors counters.json: every counter has an
 *  id + display name. Shops carry `items` (id strings); temples
 *  set `kind: "service"` and carry `services[]` with apply-once
 *  recipe rows. The overlay branches on `kind`. */
interface PlayCounter {
  id: string;
  name?: string;
  description?: string;
  kind?: string;
  items?: string[];
  services?: PlayCounterService[];
}

/** Session-only state set when the party is exploring a dungeon.
 *  Lives in a ref on PlayHost — not persisted to the save (a tab
 *  close inside a dungeon drops the party back at the overworld
 *  entrance on next load). Tracks which dungeon record we generated
 *  from, the per-floor levels (regenerated once, cached for the
 *  session via dungeonSession), the current floor index, the
 *  overworld return cell, and the cell to mount the party on this
 *  floor. */
interface DungeonState {
  dungeonId: string;
  /** Per-placement instance key (see `dungeonInstanceKey`). The
   *  store + save record live under this, NOT the bare dungeonId,
   *  so the same record at two entrances is two distinct runs. */
  instanceId: string;
  seed: number;
  levels: DungeonLevel[];
  floorIdx: number;
  /** Where on the overworld to drop the party when they exit. */
  returnTo: { mapId: string; col: number; row: number };
  /** Cell to land on when the floor mounts. Set by dungeon_entered
   *  (entrance of F0) and floor transitions (entry of the new floor).
   *  Consumed during the Phaser mount; survives across reloads of
   *  the *same* floor because the load effect re-reads it. */
  startAt: { col: number; row: number };
}

interface LoadedCatalog {
  map: PlayMapRecord;
  /** Every map in the module's maps catalog — used to resolve a
   *  spawn / encounter's `custom_map` field to an arena grid at
   *  combat-open time. Grids are NOT hydrated against the palette
   *  here (the world map is the only one that needs that for
   *  WorldRenderer); buildArenaCells reads `sprite` / `walkable` /
   *  `obstructs` / `light_*` directly off the cells, all of which
   *  v2 already materializes inline on every painted cell. */
  allMaps: PlayMapRecord[];
  /** Where a running adventure has put people, as they stand now (see
   *  play/adventurePlaces.ts). Updated when a beat starts mid-map. */
  places: Map<string, Spot>;
  /** Palette (map_tiles) — used for the destroy-lair fallback and
   *  cell-prototype hydration. */
  palette: PlayCell[];
  characters: SimCharacter[];
  races: SimRace[];
  classes: SimCharacterClass[];
  effects: SimEffect[];
  monsters: SimMonsterRef[];
  encounters: SimEncounterRef[];
  spawns: SimSpawn[];
  /** Authored dungeons catalog. Resolved at dungeon_entered time —
   *  the host looks up the matching record, generates its levels,
   *  and swaps the world map for the dungeon's first floor. */
  dungeons: DungeonRecord[];
  /** Authored NPC catalog. Cells carrying an `npc` id match against
   *  this list; the matched record's `sprite` paints a small overlay
   *  on the cell so the player can see who lives where. Identity
   *  carries through to the npc_encountered event for future dialog
   *  routing. */
  npcs: PlayNpc[];
  /** Authored counters catalog (shops, temples). Resolved at
   *  counter_encountered time (and when an NPC with a `counter`
   *  field is walked into) so the play host can mount the
   *  matching shop overlay. */
  counters: PlayCounter[];
  /** Authored quests catalog. Cells carrying a `quest` id match
   *  against this; on step the sim emits `quest_encountered` and
   *  the host opens the offer dialog. */
  quests: SimQuestRef[];
  knockSpell: SimSpell | null;
  /** Items catalog — used to resolve `cell.item` overlays to their
   *  icon sprite (`item/<icon>.png`). Kernel doesn't read this
   *  directly; it's a scene-render concern. */
  items: PlayItem[];
  /** Abilities catalog — read by per-step passive helpers
   *  (Herbalism today, future passives later) so the gameplay
   *  knobs (find chance, foraging terrain list, etc.) can live in
   *  data rather than code. Loose typing because each consumer
   *  reads its own subset of `params`. */
  abilities: ReadonlyArray<{
    id: string;
    name?: string;
    params?: Record<string, unknown> | null;
  }>;
  /** Trap catalog — resolved when the kernel emits trap_triggered.
   *  Cells reference records via `trap_id`; legacy boolean traps
   *  resolve to the default record (dart_trap). */
  traps: ReadonlyArray<TrapRecord>;
  /** Authored Log Events (log_events.json) — lines that appear in the
   *  exploration log N steps after the party enters a map. */
  logEvents: ReadonlyArray<LogEventRecord>;
  /** Lore catalog (lore.json) — read from map objects (`cell.lore`)
   *  and readable items (`item.lore`); listed in the J journal. */
  lore: ReadonlyArray<LoreRecord>;
  /** Recipes catalog — read by the Alchemist's brew_potion
   *  picker so a player can pick a recipe to convert reagents
   *  into a finished potion. Shape mirrors recipes.json
   *  (id, name, result_item, reagents-by-id-count). */
  recipes: ReadonlyArray<{
    id: string;
    name?: string;
    result_item: string;
    reagents: Record<string, number>;
  }>;
  /** Module-level default soundtrack — file URLs the SoundtrackPlayer
   *  rotates through when neither the current map nor the active
   *  dungeon has its own override. Loaded from the leaf module's
   *  manifest at catalog-resolve time. Absent / empty means "silence
   *  unless the map / dungeon authors a list." */
  moduleSoundtrack: string[];
  /** Per-lighting-mode exploration sight radius from the module's
   *  `settings.sight_radius` (resolved up the extends chain). Partial:
   *  any mode absent falls back to the engine's `DEFAULT_SIGHT_RADIUS`
   *  inside WorldRenderer. Drives how far each step maps the surface
   *  into fog-of-war memory; the party's torch range is folded in on
   *  top at render time so dungeons reveal their light pool. */
  sightRadius: Partial<Record<"day" | "twilight" | "night", number>>;
  /** One-time exploration XP amounts (map discovery / first
   *  conversation) from `settings.exploration_xp`, resolved up the
   *  extends chain with engine defaults filled in. */
  explorationXp: ExplorationXpSettings;
  /** Fragment library (fragments.json, merged up the chain) and the
   *  module's settings.fragments — drive rolled NPC chatter. */
  fragments: Fragment[];
  fragmentSettings: FragmentSettings;
}

interface State {
  kind: "loading" | "ok" | "error" | "no-save";
  message?: string;
  catalog?: LoadedCatalog;
  save?: WorldSave;
}

export function PlayHost() {
  const router = useRouter();
  /** Tablet / phone touch UI (on-screen controls, rotate prompt).
   *  False on desktop, so none of it renders there. */
  const touchUi = useTouchUi();
  /** Phone-sized touch screen: controls replace the side log panel. */
  const phoneLayout = usePhoneLayout(touchUi);
  /** Touch only: the visible viewport (what the browser's toolbars
   *  leave), which the play frame is sized to. Null on desktop. */
  const visibleViewport = useVisibleViewport(touchUi);
  /** iPhone Chrome / Firefox / Edge: one-line "open in Safari" note. */
  const [showSafariNote, dismissSafariNote] = useSafariNote(touchUi);
  const [state, setState] = useState<State>({ kind: "loading" });
  /** Bump to force the load effect to re-run when the current map
   *  changes (cross-map link). Same identity = no reload. */
  const [reloadKey, setReloadKey] = useState(0);
  /** Any /play load in flight (map change, fight starting) — drives
   *  the fading "Loading…" notice. */
  const loadingBusy = useBusy();
  useEffect(() => () => setBusy("map", false), []);
  // Main site: start the download cache (no-op in dev / other builds).
  useEffect(() => {
    startCacheWorker();
  }, []);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const simRef = useRef<MapSimulation | null>(null);
  const saveRef = useRef<WorldSave | null>(null);
  /** Lock-dialog state — populated by the sim's `lock_encountered`
   *  event when the party bumps a locked cell. Cleared on dismiss/
   *  success. Movement is gated on this via `overlaysOpenRef`. */
  const [lockEncounter, setLockEncounter] =
    useState<LockEncounterOptions | null>(null);
  /** Chest dialog state — set on `chest_encountered` (the sim emits
   *  this when the party bumps a cell whose `item` is flagged
   *  `is_chest: true` in the catalog). Cleared on Open / Leave.
   *  Carries the catalog id + cell position, plus the cell's own
   *  `loot` stash when the author gave this placement one. The
   *  rendered dialog uses that stash, falling back to the catalog
   *  record's `contents`. */
  const [chestEncounter, setChestEncounter] = useState<{
    chestId: string;
    pos: { col: number; row: number };
    loot?: {
      gold?: number;
      items?: ReadonlyArray<{ id: string; qty?: number }>;
    };
  } | null>(null);
  /** Quest dialog state — set on `quest_encountered`, cleared on
   *  Accept / Decline / Close. The kernel re-fires this event every
   *  time the party bumps the quest-giver tile (no status-based
   *  filtering), so the host computes the dialog mode here based on
   *  the current QuestState:
   *
   *   - `status: "available"` → offer (Accept / Decline)
   *   - `status: "active"`    → in-progress (Close)
   *   - `status: "completed"` → handoff (Close flips to "turned_in")
   *   - `status: "turned_in"` → suppressed entirely (handler bails)
   *
   *  All view inputs are computed at event time so the render block
   *  stays a pure function of state. Movement gates on this through
   *  overlaysOpenRef so a chained step doesn't slip past the dialog. */
  const [questOffer, setQuestOffer] = useState<{
    questId: string;
    quest: SimQuestRef;
    giverName?: string;
    giverSprite?: string;
    alreadyAccepted: boolean;
    complete: boolean;
    stepIdx: number;
    stepCount: number;
    activeStepName?: string;
    activeStepDescription?: string;
    /** The party did it all before taking the quest. */
    doneEarly?: boolean;
  } | null>(null);
  /** Active combat — set on `spawn_encountered`, cleared when the
   *  combat scene reports back via `onResolved`. While set the world
   *  Phaser game is unmounted and PlayCombatHost takes its place. */
  const [combat, setCombat] = useState<SpawnEncounterOptions | null>(null);
  /** Playlist that was playing before a battle map's own soundtrack
   *  took over — restored when the fight ends. Null = no swap active. */
  const preBattlePlaylistRef = useRef<string[] | null>(null);
  /** Pre-combat encounter screen (Fight / Run / Talk) — set on
   *  `spawn_encountered`; Fight (or a failed Run / Talk) promotes it
   *  to `combat`, a successful Run / Talk resolves it as "fled". */
  const [encounterPrompt, setEncounterPrompt] =
    useState<SpawnEncounterOptions | null>(null);
  /** Party screen toggle — opens with the `P` key, closes with `P`
   *  again (or ESC, or backdrop click). Mirrors the editor's
   *  `partyScreenOpen` flag. While true, movement keys are gated
   *  via overlaysOpenRef so the party doesn't keep stepping under
   *  the modal. */
  const [partyScreenOpen, setPartyScreenOpen] = useState(false);
  /** Inspector-screen open flags. Each opens with its respective key
   *  (Q/H/L) and closes on the same key or ESC. Gated through
   *  overlaysOpenRef so the sim pauses while any of them are up. */
  const [questLogOpen, setQuestLogOpen] = useState(false);
  const [helpTipsOpen, setHelpTipsOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  /** Journal (J) — the lore the party has read. */
  const [journalOpen, setJournalOpen] = useState(false);
  /** Lore reading screen — set when the party bumps a lore map object
   *  or reads a book from the Party screen. */
  const [loreReading, setLoreReading] = useState<{
    lore: LoreRecord;
    firstRead: boolean;
    xp: number;
  } | null>(null);
  /** Notice board — the board id the party is reading (a `board` map
   *  cell). The overlay lists the quests posted there that are still
   *  available; taking one starts it. */
  const [noticeBoard, setNoticeBoard] = useState<string | null>(null);
  /** Pit fall: `pitFalling` holds input while the party drops and the
   *  floor below loads; `pitFall` is the card shown once they land. */
  const [pitFalling, setPitFalling] = useState(false);
  const [pitFall, setPitFall] = useState<{ floorName: string; lines: PitFallLine[] } | null>(null);
  /** Trap card — what the trap was and who it hurt. */
  const [trapReport, setTrapReport] = useState<TrapCard | null>(null);
  /** Where the party will land, picked up by the next map mount to
   *  play the landing (thud, dust, shake) — then the card shows. */
  const pendingLandingRef = useRef<{ col: number; row: number } | null>(null);
  const pendingPitCardRef = useRef<{ floorName: string; lines: PitFallLine[] } | null>(null);
  /** Camp dialog — set after a Camping Supplies rest; lists the HP /
   *  MP each member got back. */
  const [campReport, setCampReport] = useState<CampRestReport | null>(null);
  /** Save menu (⌘S / Ctrl-S). Opening snapshots the live sim via
   *  `saveCurrent` first, so slot writes capture the exact moment
   *  the player hit save. `slotSaves` holds the three manual slots'
   *  contents for the menu's rows; refreshed on open + after every
   *  slot write. Gated through overlaysOpenRef like the other
   *  modals. */
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const [slotSaves, setSlotSaves] = useState<
    ReadonlyArray<WorldSave | null>
  >([]);
  /** Confirm placard for a flagged link / dungeon tile. Non-null while
   *  the placard is up; carries the resolved display info. The actual
   *  transition (traverse / descend) is stashed in
   *  `pendingPlaceActionRef` so the Confirm button can run the same
   *  handler the immediate path would. */
  const [placard, setPlacard] = useState<{
    placeKind: "link" | "dungeon" | "stairs-up" | "stairs-down";
    name: string;
    description?: string;
    explored: boolean;
    /** A generated dungeon's way out — the placard asks to leave. */
    leavesArea?: boolean;
    /** Active quests with an incomplete step at the destination —
     *  drives the placard's gold quest treatment. */
    questTargets?: QuestPlacardTarget[];
    /** Dungeon entrances only — this instance has been cleared
     *  (every foe on every floor defeated). */
    cleared?: boolean;
    /** Dungeon entrances only — cleared once, but the map's respawn
     *  delay has passed and monsters have moved back in. */
    reclaimed?: boolean;
  } | null>(null);
  const pendingPlaceActionRef = useRef<(() => void) | null>(null);
  /** A quest travel reward waiting on the player — mirrors
   *  `save.pendingTravel`. The announcement placard renders once no
   *  other dialog / combat is up; its Travel button calls
   *  `travelHandlerRef`, which the world-mount effect registers once
   *  the sim is live (null between scene swaps and during combat). */
  const [pendingTravel, setPendingTravel] =
    useState<PendingRewardTravel | null>(null);
  const travelHandlerRef = useRef<
    ((t: PendingRewardTravel) => void) | null
  >(null);
  /** Main-quest finale — non-null while the full-screen celebration
   *  + adventure recap is up. Opened once, when the quest flagged
   *  `main_quest` is turned in; the player dismisses it to keep
   *  playing. */
  const [finale, setFinale] = useState<AdventureRecap | null>(null);
  /** When non-null, the play-side counter shop is open against this
   *  counter id. Set when the party walks into a counter tile or an
   *  NPC with a `counter` field. Cleared by the overlay's close
   *  callback. */
  const [counterShopId, setCounterShopId] = useState<string | null>(null);
  /** Persistent stock key for the counter currently open — built at
   *  open time via `counterStockKey()` so each PHYSICAL counter (this
   *  tile on this map/floor, or this NPC vendor) keeps its own
   *  inventory on `save.counters` rather than sharing one bucket per
   *  catalog id. Set alongside `counterShopId`; the overlay reads it
   *  to seed / persist stock. */
  const [counterStockKeyVal, setCounterStockKeyVal] = useState<string | null>(
    null,
  );
  /** When the counter shop was opened from an NPC dialog (Visit
   *  Counter button), remember that NPC's id so closing the counter
   *  pops back to the same dialog the player came from instead of
   *  dropping them to the world map. Null for the tile-walk-into-
   *  counter path (no parent dialog to return to). Cleared the
   *  moment we restore the dialog, or on any forced close that
   *  shouldn't surface the NPC again (currently none, but kept as
   *  the explicit reset point). */
  const [counterReturnToNpcId, setCounterReturnToNpcId] = useState<
    string | null
  >(null);
  /** Queue of pending celebration placards. Pushed to whenever a
   *  quest step transitions from incomplete to complete (kill credit
   *  with `stepCompleted: true`) or when the player turns in a fully
   *  complete quest. The head of the queue is rendered until its
   *  `onDismiss` fires, then it shifts off. Stack semantics aren't
   *  ideal because two events firing close together would otherwise
   *  overdraw each other; queue lets them play in order. */
  const [questCelebrations, setQuestCelebrations] = useState<
    ReadonlyArray<{
      key: string;
      kind: PlayQuestCelebrationKind;
      label?: string;
      title: string;
      subtitle?: string;
    }>
  >([]);
  /** Bumped on each party move while a sticky ("quest-new" /
   *  "log-event") placard
   *  heads the queue — that placard fades on the first move. The
   *  ref mirrors the head's kind for the long-lived sim listener. */
  const [celebrationMoveTick, setCelebrationMoveTick] = useState(0);
  const celebrationHeadKindRef = useRef<PlayQuestCelebrationKind | null>(null);
  celebrationHeadKindRef.current = questCelebrations[0]?.kind ?? null;
  /** NPC currently being talked to. Set when the party bumps an NPC
   *  cell; the dialog modal renders the NPC's chatter and, when the
   *  NPC has a counter, exposes a Visit Counter button that hands
   *  off to the shop overlay. */
  const [npcDialogId, setNpcDialogId] = useState<string | null>(null);
  /** A freed dungeon prisoner who leaves (heads for the surface) once
   *  their dialog closes. */
  const prisonerLeavingRef = useRef<{ npcId: string; name: string } | null>(null);
  /** The Prisoner Freed card (who, their thanks, the rewards). */
  const [prisonerFreed, setPrisonerFreed] = useState<PrisonerFreedInfo | null>(null);
  useEffect(() => {
    if (npcDialogId !== null || prisonerFreed !== null) return;
    const leaving = prisonerLeavingRef.current;
    if (!leaving) return;
    prisonerLeavingRef.current = null;
    // The adventure may already want them somewhere else on this map.
    const cat = catalogRef.current;
    if (cat && saveRef.current && adventurePlaces(cat.quests, saveRef.current).get(leaving.npcId)?.map === cat.map.id) return;
    if (simRef.current?.removeNpc(leaving.npcId)) {
      setLogMessages((prev) => {
        const next = [...prev, `${leaving.name} slips away toward the surface.`];
        return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
      });
    }
  }, [npcDialogId, prisonerFreed]);
  /** Lines a "meet person" quest step adds to the front of the NPC's
   *  dialog for the conversation that credited it. Keyed by NPC id
   *  and replaced on every NPC encounter, so the line shows once;
   *  later the beat's "again" line takes its place (meetWords.ts). */
  const [npcMeetLines, setNpcMeetLines] = useState<{
    npcId: string;
    lines: ReadonlyArray<{ id: string; title?: string; text: string }>;
  } | null>(null);
  /** Post-quest giver chatter — set when the party bumps a quest
   *  giver whose quest is already turned in. From that point the
   *  giver behaves like a normal NPC: the standard NPC dialog opens
   *  with their name + sprite and a single line (the quest's
   *  authored `locked_dialog`). Cleared on
   *  close; gates movement through overlaysOpenRef like every other
   *  dialog. */
  const [giverChatter, setGiverChatter] = useState<{
    /** Quest id whose cell hosts the giver — used by Ask to Move to
     *  relocate the giver's tile tags via requestQuestGiverMove. */
    questId: string;
    name: string;
    sprite?: string;
    text: string;
  } | null>(null);
  /** Scrolling log of in-world messages — text-on-step from cells
   *  with the `text` field, plus the kernel's narrated events (Edge
   *  of the map, You descend into the dungeon, Approach Lair: …).
   *  Capped at MAX_LOG to keep render cheap. */
  const [logMessages, setLogMessages] = useState<string[]>([]);
  /** True once the log has been restored from the save — later reloads
   *  (area transitions) keep the in-memory log. See the load effect. */
  const logRestoredRef = useRef(false);
  // Persist the log as it grows: mirror it into `liveLog` (so every
  // regular save carries it) and, shortly after the last message,
  // write just the log into the stored save so it survives a reload
  // even when nothing else was saved since.
  useEffect(() => {
    liveLog = logMessages;
    if (saveRef.current) saveRef.current = { ...saveRef.current, log: logMessages };
    const t = window.setTimeout(() => saveLog(logMessages), 400);
    return () => window.clearTimeout(t);
  }, [logMessages]);
  /** Live game clock — total minutes since the module's epoch.
   *  Initialised from the save on load, advanced MINUTES_PER_STEP per
   *  successful party move, and persisted by saveCurrent. Re-renders
   *  the HUD date/time/moon readout each tick. */
  const [clockMinutes, setClockMinutes] = useState(0);
  /** Mirror clock + renderer in refs so the per-step closure inside
   *  the bridge's `moved` listener reads the latest values without
   *  refreshing on every minute change. The renderer ref also
   *  shortcuts setLightingMode without a React render hop. */
  const clockRef = useRef(0);
  /** Clock when the adventure began (save.startClockMinutes) — Day 1
   *  on the bottom bar. Older saves lack it; it's resolved from the
   *  module's start time on load (see the effect below). */
  const startClockRef = useRef(0);
  const rendererRef = useRef<WorldRenderer | null>(null);
  /** Surface (overworld map id or dungeon floor) the CURRENTLY-mounted
   *  renderer was seeded for — `map:<id>` or `dungeon:<id>:<floor>`,
   *  matching `activeLocationPrefix()`. Set when the renderer mounts +
   *  seeds its fog. Distinct from `dungeonStateRef.current`, which
   *  reflects the INTENDED surface and flips the instant
   *  `dungeon_entered` fires — before the remount. We gate the dungeon
   *  fog/mutation write-back on this so the still-mounted overworld
   *  renderer can't copy its visited set into a fresh dungeon floor's
   *  exploredTiles (which was making the overworld — water + the boat —
   *  bleed into the dungeon as remembered fog on first entry). */
  const mountedSurfaceRef = useRef<string | null>(null);
  /** Painted in-canvas Help & Tips screen. Lives inside the Phaser
   *  scene and replaces the React `PlayHelpTipsOverlay` modal — first
   *  of the inspector screens to be painted (see PaintedHelpScreen
   *  comment for the rationale). Null between scene swaps; the
   *  helpTipsOpen sync effect calls `open()` / `close()` on it. */
  const helpScreenRef = useRef<PaintedHelpScreen | null>(null);
  /** Painted in-canvas Quest Log screen. Same pattern as
   *  `helpScreenRef` — React state owns the open boolean, the
   *  painter owns the pixels. The sync effect calls `open(data)`
   *  with a fresh snapshot from `saveRef.current` so the log always
   *  shows the live state (quest accepts + step credits mutate
   *  saveRef without re-rendering React; see the quest-log mount
   *  block for the same caveat the React overlay used to address). */
  const questLogScreenRef = useRef<PaintedQuestLog | null>(null);
  /** Per-cell item-overlay helpers exposed by the inline scene class.
   *  PlayHost talks through this ref to (a) drop a quest item on a
   *  cell when a retrieve step is accepted while the player is on
   *  the target map, and (b) tear down the overlay sprite after the
   *  party walks onto the cell to retrieve it (the kernel cleared
   *  `cell.item` already, but the Phaser Image needs an explicit
   *  destroy). Null between scene swaps. */
  const itemOverlayBridgeRef = useRef<{
    placeItem: (col: number, row: number, itemId: string) => void;
    removeItem: (col: number, row: number) => void;
  } | null>(null);
  const overlaysOpenRef = useRef(false);

  // ── Touch tap-to-walk ─────────────────────────────────────────────
  // Tap a map tile and the party walks there one step at a time, via
  // the same `stepInDirection` the arrow keys drive (so bumping an NPC
  // / counter / chest / locked door at the end of the route behaves
  // exactly like the keyboard). The walk stops on anything that isn't
  // plain walking (a dialog, fight, trap, map change, being blocked),
  // when a menu opens, on any key / d-pad press, or on a new tap.
  // Touch only: the map scene calls this only while `touchUiRef` is on.
  const touchUiRef = useRef(false);
  touchUiRef.current = touchUi;
  const tapWalkCancelRef = useRef<(() => void) | null>(null);
  const startTapWalkRef = useRef<(col: number, row: number) => void>(() => {});
  startTapWalkRef.current = (col: number, row: number) => {
    tapWalkCancelRef.current?.();
    const sim = simRef.current;
    if (!sim || overlaysOpenRef.current) return;
    if (!sim.planWalkTo(col, row)) return;
    let done = false;
    let raf = 0;
    const CONTINUE = new Set(["moved", "state", "log", "npc_moved", "item_picked"]);
    const stop = () => {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      unsub();
      window.removeEventListener("keydown", stop, true);
      if (tapWalkCancelRef.current === stop) tapWalkCancelRef.current = null;
    };
    const unsub = sim.subscribe((ev) => {
      if (!CONTINUE.has(ev.kind)) stop();
    });
    // Any key (real, or a d-pad button's synthetic one) takes over.
    window.addEventListener("keydown", stop, true);
    tapWalkCancelRef.current = stop;
    const tick = () => {
      if (done) return;
      if (simRef.current !== sim || overlaysOpenRef.current) return stop();
      // One step at a time: wait for the slide to finish, like held keys.
      if (rendererRef.current?.isPartyMoving()) {
        raf = requestAnimationFrame(tick);
        return;
      }
      // Re-plan every step — wandering NPCs / roamers move around.
      const path = sim.planWalkTo(col, row);
      if (!path || path.length === 0) return stop();
      const before = sim.snapshot().pos;
      sim.stepInDirection(path[0]);
      if (done) return;
      const after = sim.snapshot().pos;
      // A step that didn't move the party was a bump (or blocked) —
      // that's the end of the route either way.
      if (after.col === before.col && after.row === before.row) return stop();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };
  /** Pre-override originals for cells on the CURRENTLY MOUNTED map,
   *  keyed `"col,row"`. Stashed (a) by the mount-time tileOverrides
   *  apply pass before it overwrites a cell, and (b) by a live
   *  pressure-plate swap. Read when a plate toggles OFF so the
   *  authored tile can be restored in place without remounting the
   *  scene. Reset on every scene mount — it only describes the live
   *  grid. */
  const pristineCellsRef = useRef<Map<string, unknown>>(new Map());
  /** Session-only dungeon state. Null on the overworld. Populated
   *  when a `dungeon_entered` event lands; cleared when the party
   *  exits through stairs at F0 or stairs-down on the bottom floor.
   *  Read by the load effect (to overlay the catalog with the
   *  dungeon's floor) and by `saveCurrent` / `handleLinked`. */
  const dungeonStateRef = useRef<DungeonState | null>(null);
  /** Mirrors the React combat state into a ref so closures inside
   *  long-lived callbacks (notably `onCombatResolved`, which is
   *  memoized with a minimal dep list) read the live encounter
   *  rather than a stale capture. Same pattern as `saveRef`. */
  const combatRef = useRef<SpawnEncounterOptions | null>(null);
  /** Mirrors the loaded catalog into a ref for the same reason —
   *  callbacks created early in the React lifecycle (before the
   *  catalog finished loading) need a live read at call time, not
   *  the empty initial snapshot. */
  const catalogRef = useRef<LoadedCatalog | null>(null);
  /** Parsed v2 QuestDef[] — populated when the sim mounts. Used by
   *  the quest_encountered handler to compute the dialog mode and by
   *  the kill-credit listener to update save.questStepProgress. */
  const questDefsRef = useRef<QuestDef[]>([]);
  /** Sandbox-scoped quest state. Status / step kills / step progress
   *  per quest id. Bootstrapped from `save.acceptedQuests` +
   *  `save.questStepProgress` at sim-mount time so existing saves
   *  resume their progress; mutated as the player accepts quests
   *  and kills quest targets. (Saving the full QuestState into the
   *  save shape is a follow-up — for now, on reload, status is
   *  re-inferred from acceptedQuests + questStepProgress.) */
  const questStatesRef = useRef<Map<string, QuestState>>(new Map());
  /** Live set of cells (`"col,row"`) that currently hide an armed
   *  trap. Seeded at sim mount from the catalog's grid (any cell with
   *  `trap: true` after dungeonLevelToMap factored out already-
   *  triggered cells); pruned when a trap fires. Used by
   *  refreshDetectedTraps to push the right set to the renderer
   *  whenever Detect Traps toggles. */
  const liveTrapsRef = useRef<Set<string>>(new Set());
  /** `trap_id` of each live trap cell (null = legacy boolean trap →
   *  default record), for the detection DC lookup. */
  const liveTrapIdsRef = useRef<Map<string, string | null>>(new Map());
  /** Traps the party has spotted on this map (Detect Traps save
   *  passed). Seeded on mount from the save (overworld) or the dungeon
   *  session (floors); grows as traps are spotted; pruned on trigger. */
  const knownTrapsRef = useRef<Set<string>>(new Set());
  /** Live traps that were in the party's line of sight at the last
   *  check — a trap only rolls again after leaving view and coming
   *  back. Empty while Detect Traps is off, so switching it on rolls
   *  for whatever is already in view. */
  const trapsInViewRef = useRef<Set<string>>(new Set());
  /** Detect Traps — an Intelligence save rolled when a hidden trap
   *  enters the party's line of sight (see `@/play/trapDetection`).
   *  Called from every relight (`visibleNow` = the relight's
   *  currently-visible cells) and after trap / effect changes (falls
   *  back to the renderer's last relight). Spotted traps get the red
   *  X, a pulse animation, the `trap_detected` sound and a log line;
   *  a failed roll stays silent. Detected Xs stay up for the rest of
   *  the visit while the effect is on. */
  const refreshDetectedTraps = useCallback((visibleNow?: ReadonlySet<string>) => {
    const r = rendererRef.current;
    if (!r) return;
    const cur = saveRef.current;
    const cat = catalogRef.current;
    const detectChars = (cat?.characters ?? []) as Parameters<typeof trapDetectors>[1];
    const detectClasses = (cat?.classes ?? []) as unknown as ReadonlyArray<DetectorClass>;
    // Passive: always on while someone in the roster has the ability
    // (nothing to switch on in the Party screen).
    const hasDetect =
      !!cur && partyHasDetectTraps(cur.party.members, detectChars, detectClasses);
    if (!cur || !hasDetect || liveTrapsRef.current.size === 0) {
      trapsInViewRef.current = new Set();
      r.setDetectedTraps(new Set());
      return;
    }
    const visible = visibleNow ?? r.getCurrentlyVisible();
    const known = knownTrapsRef.current;
    const entering = trapsEnteringView(
      liveTrapsRef.current,
      visible,
      trapsInViewRef.current,
      known,
    );
    const spotted: Array<{ key: string; line: string }> = [];
    if (entering.length > 0) {
      const detectors = trapDetectors(cur.party.members, detectChars, detectClasses);
      for (const key of entering) {
        const record = resolveTrapRecord(
          cat?.traps ?? [],
          liveTrapIdsRef.current.get(key) ?? null,
        );
        const res = rollTrapDetection(detectors, trapDetectDc(record));
        if (!res.detected || !res.best) continue;
        known.add(key);
        const b = res.best;
        spotted.push({
          key,
          line:
            `${b.detector.name} spots a ${record?.name ?? "trap"}! ` +
            `(INT save ${b.roll}${b.mod >= 0 ? "+" : ""}${b.mod} = ${b.total} vs DC ${b.dc})`,
        });
      }
    }
    // Remember what's in view for the next "entered view" check.
    const inView = new Set<string>();
    for (const key of liveTrapsRef.current) if (visible.has(key)) inView.add(key);
    trapsInViewRef.current = inView;
    // Markers: every spotted trap that's still armed.
    const marks = new Set<string>();
    for (const key of known) if (liveTrapsRef.current.has(key)) marks.add(key);
    r.setDetectedTraps(marks);
    if (spotted.length === 0) return;

    // Persist: dungeon floors in the session, overworld maps in the save.
    const dState = dungeonStateRef.current;
    if (dState) {
      const lvl = peekDungeonSession(dState.instanceId)?.levels[dState.floorIdx];
      for (const { key } of spotted) lvl?.detectedTraps?.add(key);
    } else {
      const mapId = cur.party.currentMapId;
      const prevMs = cur.maps[mapId] ?? {
        unlockedCells: [],
        defeatedEncounters: [],
        destroyedLairs: [],
      };
      const prevKnown = prevMs.detectedTraps ?? [];
      saveRef.current = {
        ...cur,
        maps: {
          ...cur.maps,
          [mapId]: {
            ...prevMs,
            detectedTraps: [
              ...prevKnown,
              ...spotted.map((x) => x.key).filter((k) => !prevKnown.includes(k)),
            ],
          },
        },
      };
    }
    // Feedback: animation per trap, one sound, a log line each.
    for (const { key } of spotted) {
      const [c, ro] = key.split(",").map(Number);
      try {
        r.playTrapDetected(c, ro);
      } catch {
        /* scene disposed mid-relight — skip */
      }
    }
    try {
      Sfx.play("trap_detected");
    } catch {
      /* audio context not ready — skip */
    }
    setLogMessages((prev) => {
      const next = [...prev, ...spotted.map((x) => x.line)];
      return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
    });
  }, []);
  /** Latest refreshDetectedTraps, for the scene's onRelight hook. */
  const refreshDetectedTrapsRef = useRef(refreshDetectedTraps);
  refreshDetectedTrapsRef.current = refreshDetectedTraps;

  /** Location prefix for the counter-stock key — distinguishes the
   *  same tile coordinates across the overworld vs. each dungeon
   *  floor so a shop tile at (5,5) in the crypt isn't conflated with
   *  one at (5,5) on the overworld map. Reads refs so it's always
   *  current at the moment a shop opens. */
  const activeLocationPrefix = useCallback((): string => {
    const d = dungeonStateRef.current;
    // Keyed to this dungeon RUN (placement + seed), so another dungeon,
    // another entrance or a reclaimed rerun has its own fresh shops.
    if (d) return `${dungeonRunPrefix(d.instanceId, d.seed)}:${d.floorIdx}`;
    const mapId = saveRef.current?.party.currentMapId ?? "map";
    return `map:${mapId}`;
  }, []);

  /** Enqueue a celebration placard + fire its sound and a gold
   *  radial burst at the party's current tile. The placard itself
   *  renders the React overlay; the burst + sfx are side effects
   *  that should fire ONCE per credit (placard re-renders shouldn't
   *  re-trigger them) so they're scheduled here, at the enqueue
   *  point, rather than inside the component.
   *
   *  Three things happen synchronously:
   *
   *   1. Push the placard onto `questCelebrations`. The render
   *      effect picks it up at the head of the queue and starts the
   *      fade-in.
   *   2. Play the matching SFX from the chiptune catalog. Both names
   *      already exist; `level_up` for steps reads as "progress
   *      tone", `victory` for quest-complete is the bigger fanfare.
   *   3. Spawn a gold radial-burst particle effect at the party's
   *      Phaser tile. The burst is purely cosmetic so a missing
   *      scene (between map swaps) is silently no-op.
   *
   *  Idempotent on the placard side — the `key` makes each entry
   *  unique so React doesn't collapse two back-to-back step
   *  completions for the same quest into one node.  */
  /** One-time "first conversation" XP. `key` is an npcMeetKey /
   *  questGiverMeetKey; no-op once that person is in the save's
   *  `metNpcs`. Reads + writes through saveRef so it's safe to call
   *  from the Phaser event closures. */
  const grantMeetXp = useCallback(
    (key: string, name: string, override: unknown): { xp: number; levelUps: string[] } => {
      const none = { xp: 0, levelUps: [] as string[] };
      const save = saveRef.current;
      const catalog = catalogRef.current;
      if (!save || !catalog) return none;
      const mark = markFirstTime(save.party.metNpcs, key);
      if (!mark.firstTime) return none;
      const xp = explorationRewardFor(override, catalog.explorationXp.npc);
      const award = applyExplorationXp(
        { ...save, party: { ...save.party, metNpcs: mark.next } },
        catalog,
        xp,
      );
      saveRef.current = award.save;
      saveWorld(award.save);
      if (xp <= 0) return none;
      setLogMessages((prev) => {
        const next = [
          ...prev,
          `Met ${name} — +${xp} XP.`,
          ...award.levelUps.map((ev) => ev.message),
        ];
        return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
      });
      return { xp, levelUps: award.levelUps.map((ev) => ev.message) };
    },
    [],
  );

  /** Open the reading screen for `loreId`. The first read adds it to
   *  the journal (`party.readLore`) and pays its XP (default 25) to
   *  every living member, with level-ups — written to the save before
   *  the page even renders, so closing the tab can't lose it. Unknown
   *  ids (a typo, a removed record) just log and do nothing. */
  const openLore = useCallback((loreId: string) => {
    const save = saveRef.current;
    const catalog = catalogRef.current;
    if (!save || !catalog) return;
    const lore = catalog.lore.find((l) => l.id === loreId);
    if (!lore) {
      setLogMessages((prev) => {
        const next = [...prev, "The writing here is too faded to read."];
        return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
      });
      return;
    }
    const mark = markLoreRead(save.party.readLore, lore.id);
    let xp = 0;
    if (mark.firstTime) {
      xp = lore.xp;
      const award = applyExplorationXp(
        { ...save, party: { ...save.party, readLore: mark.next } },
        catalog,
        xp,
      );
      saveRef.current = award.save;
      saveWorld(award.save);
      try {
        Sfx.play("level_up");
      } catch {
        /* audio not ready */
      }
      setLogMessages((prev) => {
        const next = [
          ...prev,
          xp > 0
            ? `New lore: ${lore.name} — +${xp} XP.`
            : `New lore: ${lore.name}.`,
          ...award.levelUps.map((ev) => ev.message),
        ];
        return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
      });
    }
    setLoreReading({ lore, firstRead: mark.firstTime, xp });
  }, []);
  // Ref mirror for the long-lived Phaser event closure.
  const openLoreRef = useRef(openLore);
  openLoreRef.current = openLore;

  const fireQuestCelebration = useCallback(
    (
      args: { subtitle?: string } & (
        | { kind: QuestCardKind; questId: string }
        | { kind: Exclude<PlayQuestCelebrationKind, QuestCardKind>; title: string }
      ),
    ) => {
      const card =
        "questId" in args
          ? questCard(args.kind, args.questId, args.subtitle, questCardData(catalogRef.current, saveRef.current))
          : { title: args.title, subtitle: args.subtitle };
      const key = `${args.kind}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 7)}`;
      setQuestCelebrations((prev) => [
        ...prev,
        { key, kind: args.kind, ...card },
      ]);
      // SFX choice tracks how big the moment feels — quest turn-ins
      // get the full victory fanfare; intermediate / final steps get
      // the smaller level_up chirp; race / class-active abilities
      // use a thematic cue (lockpick-style click for the Halfling's
      // deft pickpocket, a magic-burst chime for the Gnome's
      // tinkering, the level_up chirp for the Ranger's crafting
      // since it's a more mundane workbench moment). Quest accept
      // borrows the magic_burst chime — feels like a calling rather
      // than a milestone, and stays sonically distinct from
      // level_up which is the workhorse "step credited" chime.
      const sfx =
        args.kind === "quest" || args.kind === "dungeon-cleared"
          ? "victory"
          : args.kind === "quest-accept" || args.kind === "quest-new"
            ? "magic_burst"
            : args.kind === "pickpocket"
              ? "lock_pick_success"
              : args.kind === "tinker"
                ? "magic_burst"
                : args.kind === "craft"
                  ? "level_up"
                  : "level_up";
      Sfx.play(sfx);
      // Spawn the celebratory burst at the party's tile. Sim's
      // snapshot has the live position; the renderer turns that into
      // pixel coordinates. Skipping silently when either is missing
      // (e.g. mid map-swap) keeps the celebration robust.
      const r = rendererRef.current;
      const sim = simRef.current;
      if (r && sim) {
        const snap = sim.snapshot();
        const x = snap.pos.col * TILE_SIZE + TILE_SIZE / 2;
        const y = snap.pos.row * TILE_SIZE + TILE_SIZE / 2;
        if (args.kind === "quest-accept" || args.kind === "quest-new") {
          // Accept gets a sky-blue treatment instead of the gold of
          // the completion family — a soft expanding ring (glowAura)
          // as the primary cue plus a smaller, lighter radial burst
          // in the same palette so the moment reads as deliberate
          // without competing with the bigger gold turn-in placard.
          // VFX_COLOURS.lightning (0xa9d4ff) lines up with the
          // sky-300 border + halo on the placard.
          glowAura(r.scene, { x, y }, 0xa9d4ff).catch(() => undefined);
          radialBurst(
            r.scene,
            { x, y },
            0xa9d4ff,
            0xc6e3ff,
            48,
          ).catch(() => undefined);
        } else {
          // Gold burst — matches the quest-glow halo so the
          // celebration reads as part of the same visual family.
          // Burst radius grows with the moment: a mid-step credit
          // gets a small puff (56), race-active abilities get a
          // slightly wider one (62) so the player notices over the
          // map chatter, the final-step "objectives done" moment
          // gets a wider one (68) so it stands out from the routine
          // steps without stealing the full turn-in's payoff (80).
          const burstRadius =
            args.kind === "quest" || args.kind === "dungeon-cleared"
              ? 80
              : args.kind === "step-final"
                ? 68
                : args.kind === "pickpocket" ||
                    args.kind === "tinker" ||
                    args.kind === "craft"
                  ? 62
                  : 56;
          radialBurst(r.scene, { x, y }, 0xffd750, 0xffe580, burstRadius).catch(
            () => undefined,
          );
        }
      }
    },
    [],
  );

  /** One-time "Dungeon Cleared!" bonus for a generated dungeon: once
   *  every monster on every floor of this run is defeated, award the
   *  clear XP (dungeon record `clear_xp`, else the module's
   *  `exploration_xp.dungeon`, default 250) to every living member,
   *  log it and fire the big celebration. Paid once per dungeon
   *  instance (`party.clearedDungeons`). Cheap enough to call on every
   *  kernel state tick while in a dungeon. */
  const checkDungeonClear = useCallback(
    (d: { dungeonId: string; instanceId: string }) => {
      const save = saveRef.current;
      const catalog = catalogRef.current;
      if (!save || !catalog) return;
      if ((save.party.clearedDungeons ?? []).includes(d.instanceId)) return;
      const session = peekDungeonSession(d.instanceId);
      if (!session) return;
      const progress = dungeonClearProgress(
        session.levels as unknown as ReadonlyArray<{
          monsters: ReadonlyArray<ClearMonster>;
        }>,
        (i) => session.floors.get(i)?.defeatedEncounters,
      );
      if (!isDungeonCleared(progress)) return;
      // A beat's fight that still waits here holds it back, wherever
      // it stands. Checked again once the fight is credited.
      const waiting = questEncountersByFloor(
        d.dungeonId,
        catalog.quests as unknown as Parameters<typeof questEncountersByFloor>[1],
        catalog.encounters as unknown as Parameters<typeof questEncountersByFloor>[2],
        save,
      );
      if (waiting.size > 0) return;
      const record = catalog.dungeons.find((r) => r.id === d.dungeonId);
      const name = record?.name ?? d.dungeonId;
      const xp = dungeonClearXp(record?.clear_xp, catalog.explorationXp.dungeon);
      const award = applyExplorationXp(
        stampDungeonCleared(
          {
            ...save,
            party: {
              ...save.party,
              clearedDungeons: [...(save.party.clearedDungeons ?? []), d.instanceId],
            },
          },
          d.instanceId,
          clockRef.current,
        ),
        catalog,
        xp,
      );
      saveRef.current = award.save;
      saveWorld(award.save);
      setLogMessages((prev) => {
        const next = [
          ...prev,
          xp > 0
            ? `${name} is cleared! Every foe defeated — +${xp} XP.`
            : `${name} is cleared! Every foe defeated.`,
          ...award.levelUps.map((ev) => ev.message),
        ];
        return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
      });
      fireQuestCelebration({
        kind: "dungeon-cleared",
        title: name,
        subtitle: xp > 0 ? `Every foe defeated · +${xp} XP` : "Every foe defeated",
      });
      // Any accepted quest waiting on "clear a dungeon" credits now.
      // Via ref — the credit callback is declared further down.
      creditClearDungeonStepsRef.current?.(name);
    },
    [fireQuestCelebration],
  );

  /** Push the quest-relevance halo set into the renderer. Computed
   *  from the live grid + quest defs + the accepted-quests +
   *  turned-in-quests sets in the save. Quest givers glow as a
   *  breadcrumb that draws the player TO the quest in the first
   *  place — and back for the handoff after the work is done —
   *  but stop glowing once the quest is fully turned in (the giver
   *  has nothing left to offer). Kill-step encounters and fetch-
   *  step items glow only once the relevant quest is in
   *  acceptedQuests. Called at:
   *
   *   - Map mount (initial seed)
   *   - Quest accept (acceptedQuests grew)
   *   - Quest turn-in (turnedInQuests grew — giver cell goes dark)
   *
   *  Doesn't need to fire on kill credit or mid-quest step
   *  completion: encounter / item cells naturally disappear from
   *  the grid once consumed, so the next relight's halo pass
   *  paints nothing for them. */
  const refreshQuestGlow = useCallback(() => {
    const r = rendererRef.current;
    if (!r) return;
    const grid = r.grid;
    if (!grid) return;
    const defs = questDefsRef.current ?? [];
    const accepted = new Set<string>(saveRef.current?.acceptedQuests ?? []);
    const turnedIn = new Set<string>(saveRef.current?.turnedInQuests ?? []);
    // Casts: WorldRenderer's `RenderGrid` types its cells as
    // RenderCell (sprite/light_*/obstructs only) since those are the
    // only fields the renderer itself reads, but the same cells
    // carry `quest`/`encounter`/`item` at runtime (the catalog hands
    // the full PlayCell shape in). The glow helper only reads those
    // three string fields, so the unknown-cast is safe. QuestDef's
    // steps are a structural superset of the helper's
    // `{ kind, params }` requirement.
    const cells = computeQuestGlowCells(
      grid as unknown as ReadonlyArray<
        ReadonlyArray<{ quest?: string; encounter?: string; item?: string }>
      >,
      defs,
      {
        acceptedQuests: accepted,
        turnedInQuests: turnedIn,
        lockedQuests: new Set(
          defs
            .filter((d) => !questUnlocked(d, questStatesRef.current))
            .map((d) => d.id),
        ),
      },
    );
    r.setQuestGlowCells(cells);
  }, []);

  /** Walk active retrieve steps and stamp their items onto the current
   *  map's grid (via the bridge — which both updates `cell.item` and
   *  creates the rendered overlay). Idempotent: a step whose target
   *  cell already carries its item leaves the bridge's placeItem to
   *  no-op via the existing-overlay guard.
   *
   *  Called at:
   *   - Mount: items for already-accepted steps land in `cell.item`
   *     directly in the scene's create() pass, before the overlay
   *     loop runs. THIS function isn't strictly needed there.
   *   - Quest accept: a newly-accepted quest may carry retrieve
   *     steps on the current map; we need to drop their items
   *     immediately so the player sees them.
   *
   *  Doesn't need to fire on step completion (the kernel cleared
   *  cell.item already and the pickup handler calls removeItem on
   *  the overlay). */
  const refreshRetrievePlacements = useCallback(() => {
    const bridge = itemOverlayBridgeRef.current;
    if (!bridge) return;
    const save = saveRef.current;
    if (!save) return;
    const map = catalogRef.current?.map;
    if (!map) return;
    const accepted = new Set(save.acceptedQuests ?? []);
    const turnedIn = new Set(save.turnedInQuests ?? []);
    for (const def of questDefsRef.current) {
      if (!accepted.has(def.id)) continue;
      if (turnedIn.has(def.id)) continue;
      for (let i = 0; i < def.steps.length; i++) {
        if (isStepDone(save, def, i)) continue;
        const step = def.steps[i];
        if (step.kind !== "retrieve") continue;
        if (step.mapId !== map.id) continue;
        if (!step.itemId) continue;
        bridge.placeItem(step.col, step.row, step.itemId);
      }
    }
    // Refresh the glow so newly-placed items light up immediately.
    refreshQuestGlow();
  }, [refreshQuestGlow]);

  /** Queue a quest "travel" reward: stamp it into the save (so a
   *  reload can't lose the trip — the destination may have no other
   *  way in) and raise the announcement placard. The party only moves
   *  when the player clicks Travel (see `travelHandlerRef`). If two
   *  travel rewards fire together (a final step's AND the quest's),
   *  the later one — the quest-level turn-in — wins. */
  const queueRewardTravel = useCallback(
    (travel: RewardTravel | null, questId: string) => {
      if (!travel) return;
      const def = questDefsRef.current.find((d) => d.id === questId);
      const pending: PendingRewardTravel = {
        map: travel.map,
        col: travel.col,
        row: travel.row,
        message: travel.message,
        questId,
        questName: def?.name ?? questId,
        giverName: def?.giverName ?? "",
      };
      const save = saveRef.current;
      if (save) {
        const next: WorldSave = { ...save, pendingTravel: pending };
        saveWorld(next);
        saveRef.current = next;
      }
      setPendingTravel(pending);
    },
    [],
  );
  const queueRewardTravelRef = useRef(queueRewardTravel);
  queueRewardTravelRef.current = queueRewardTravel;

  /** Grant a completed quest's rewards in place and mark it turned in.
   *  Shared by the giver turn-in (onQuestDecline) and the "discover"
   *  step's auto-turn-in — a discover objective finishes the quest
   *  where the party stands, no walk back to the giver. `claimQuestRewards`
   *  is the idempotency gate: it returns null unless the quest is in
   *  "completed" state, so repeat calls are safe no-ops. Mirrors the
   *  reward application the giver-dialog turn-in has always done (gold,
   *  stack-merged items, XP + level-ups, tile_add ops), then fires the
   *  big "quest complete" celebration. */
  const grantQuestRewardsInPlace = useCallback(
    (questId: string) => {
      const claim = claimQuestRewards(
        questDefsRef.current,
        questStatesRef.current,
        questId,
      );
      if (!claim) return;
      let questLevelUps: ReadonlyArray<QuestLevelUpEvent> = [];
      const save = saveRef.current;
      if (save) {
        const catalogItems = catalogRef.current?.items ?? [];
        let nextInventory = save.party.inventory.map((e) => ({ ...e }));
        for (const id of claim.items) {
          nextInventory = addToInventory(nextInventory, id, catalogItems, 1);
        }
        const turnedIn = new Set(save.turnedInQuests ?? []);
        turnedIn.add(claim.questId);
        const nextMaps: typeof save.maps = { ...save.maps };
        const liveMap = catalogRef.current?.map;
        const palette = catalogRef.current?.palette ?? [];
        const r = rendererRef.current;
        for (const op of claim.tileAdds) {
          const mapId = op.map;
          const { col, row, tile_id: tileId } = op;
          if (!tileId) continue;
          const prev = nextMaps[mapId] ?? {
            unlockedCells: [],
            defeatedEncounters: [],
            destroyedLairs: [],
          };
          const nextOverrides = [
            ...(prev.tileOverrides ?? []),
            { col, row, tileId },
          ];
          nextMaps[mapId] = { ...prev, tileOverrides: nextOverrides };
          if (liveMap && mapId === liveMap.id) {
            if (
              row >= 0 &&
              row < liveMap.height &&
              col >= 0 &&
              col < liveMap.width
            ) {
              const source = palette.find((t) => t.id === tileId);
              if (source) {
                liveMap.grid[row][col] = {
                  ...source,
                } as typeof liveMap.grid[number][number];
                if (r && source.sprite) {
                  r.setCellSprite(col, row, source.sprite);
                }
                if (
                  (source as { boat?: boolean }).boat === true &&
                  simRef.current &&
                  source.sprite
                ) {
                  simRef.current.addBoatAt(col, row, source.sprite);
                }
              }
            }
          }
        }
        const xpResult = awardQuestXpWithLevelUps(
          save.party.members,
          claim.xp,
          (catalogRef.current?.characters ??
            []) as ReadonlyArray<QuestXpCharacterRef>,
          (catalogRef.current?.classes ?? []) as ReadonlyArray<RawClass>,
          (catalogRef.current?.races ?? []) as ReadonlyArray<QuestXpRaceRef>,
        );
        questLevelUps = xpResult.levelUps;
        const nextMembers = xpResult.changed
          ? xpResult.nextMembers
          : save.party.members;
        const nextSave: WorldSave = {
          ...save,
          party: {
            ...save.party,
            gold: save.party.gold + claim.gold,
            inventory: nextInventory,
            members: nextMembers,
          },
          turnedInQuests: [...turnedIn],
          maps: nextMaps,
        };
        if (r && claim.tileAdds.length > 0) {
          r.relight();
        }
        saveWorld(nextSave);
        saveRef.current = nextSave;
        refreshQuestGlow();
      }
      // Catalog names, not ids ("Fire Arrows ×2", not "fire_arrows").
      const paid = paidList(claim.gold, claim.xp, claim.items, (id) => catalogRef.current?.items?.find((it) => it.id === id)?.name || id);
      const card = questCard("quest", claim.questId, undefined, questCardData(catalogRef.current, saveRef.current));
      const summary =
        `${card.label === "Adventure Complete" ? "Adventure complete" : "Goal complete"} — ${card.title}.` +
        (paid ? ` Rewards: ${paid}.` : "");
      setLogMessages((prev) => {
        const next = [
          ...prev,
          summary,
          ...questLevelUps.map((ev) => ev.message),
        ];
        return next.length > MAX_LOG
          ? next.slice(next.length - MAX_LOG)
          : next;
      });
      fireQuestCelebration({
        kind: "quest",
        questId: claim.questId,
        subtitle:
          paid ? `Rewards: ${paid}` : undefined,
      });
      // Travel reward — announced (and taken) after the other rewards
      // land, so the party arrives already paid.
      queueRewardTravel(claim.travel, claim.questId);
      // The next stage of the story: quests that start when this one
      // is turned in (`quest_done` start triggers). Deferred a beat so
      // the "Goal Complete" placard lands first.
      runQuestTriggersRef.current({ kind: "quest_done", questId: claim.questId }, { deferFx: true });
      // The MAIN quest gets the full finale on top: a short beat so
      // the regular "Goal Complete" placard + burst land first, then
      // the full-screen celebration with the adventure recap (built
      // from the post-reward save so this quest's XP / gold count).
      const rawQuest = catalogRef.current?.quests.find(
        (q) => q.id === claim.questId,
      );
      if (rawQuest?.main_quest === true) {
        setTimeout(() => {
          const s = saveRef.current;
          if (!s) return;
          setFinale(
            computeAdventureRecap(
              s,
              card.title,
              (catalogRef.current?.characters ?? []) as ReadonlyArray<{
                id: string;
                name?: string;
              }>,
            ),
          );
          Sfx.play("victory");
          setLogMessages((prev) => {
            const next = [
              ...prev,
              `The main adventure is complete — ${card.title}! The world is yours to keep exploring.`,
            ];
            return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
          });
        }, 1800);
      }
    },
    [fireQuestCelebration, refreshQuestGlow, queueRewardTravel],
  );

  /** A quest's last step just completed. Quests are turned in on the
   *  spot unless they opt into `return_to_giver` — then this returns
   *  false and the caller fires the "Return to {giver}" placard
   *  instead. Every completion path (kill, retrieve, reach, discover,
   *  meet) routes through here so the rule lives in one place.
   *
   *  Some credit paths (combat kills, spelunking reach) only update
   *  the save, not the kernel QuestState, so the state is promoted to
   *  "completed" here before `claimQuestRewards` (which requires it)
   *  runs. Call AFTER the credit's save has been committed to
   *  `saveRef` — the reward grant builds on that save. */
  const finishCompletedQuest = useCallback(
    (questId: string): boolean => {
      const def = questDefsRef.current.find((d) => d.id === questId);
      if (!def || def.returnToGiver) return false;
      const qs = questStatesRef.current.get(questId);
      if (qs && qs.status === "active") {
        qs.stepProgress.fill(true);
        qs.status = "completed";
      }
      grantQuestRewardsInPlace(questId);
      return true;
    },
    [grantQuestRewardsInPlace],
  );
  // Ref mirror so the long-lived Phaser scene closure and narrowly-
  // memoized callbacks always call the live version.
  const finishCompletedQuestRef = useRef(finishCompletedQuest);
  finishCompletedQuestRef.current = finishCompletedQuest;

  /** A step done before its quest was taken (questDoneEarly.ts):
   *  record it in the save and on the kernel, and show nothing — the
   *  party doesn't know about the quest yet. The giver or the quest's
   *  start sees it later. */
  const recordStepBeforeTaken = useCallback((def: QuestDef, stepIdx: number) => {
    const save = saveRef.current;
    const step = def.steps[stepIdx];
    if (!save || !step || isStepDone(save, def, stepIdx)) return;
    const res = markStepDone(save, def, step.id);
    const next: WorldSave = {
      ...save,
      questStepProgress: res.questStepProgress,
      questStepsDone: res.questStepsDone,
    };
    saveWorld(next);
    saveRef.current = next;
    const qs = questStatesRef.current.get(def.id);
    if (qs) qs.stepProgress[stepIdx] = true;
  }, []);
  const recordStepBeforeTakenRef = useRef(recordStepBeforeTaken);
  recordStepBeforeTakenRef.current = recordStepBeforeTaken;

  /** A quest is being taken: settle the steps the party did before
   *  taking it (questDoneEarly.ts). Writes them into the save (meet
   *  steps an older save only knew as meetings included), marks them
   *  on the kernel, and pays their step rewards now, since none were
   *  paid when they happened. Returns true when that was every step:
   *  the quest is already done. Doesn't accept or turn in. */
  const settleStepsDoneBeforeTaken = useCallback(
    (def: QuestDef): boolean => {
      const save = saveRef.current;
      if (!save) return false;
      const settled = settleEarlySteps(
        { ...save, metNpcs: save.party.metNpcs, readLore: save.party.readLore },
        def,
      );
      if (settled.doneStepIds.length === 0) return false;
      let next: WorldSave = {
        ...save,
        questStepProgress: settled.questStepProgress,
        questStepsDone: settled.questStepsDone,
      };
      const lines: string[] = [];
      let tiles = false;
      const travels: RewardTravel[] = [];
      for (const id of settled.doneStepIds) {
        const step = def.steps.find((s) => s.id === id);
        if (!step) continue;
        const r = step.rewards;
        if (!r.items.length && !r.returnItems.length && !r.tileAdds.length && !r.travel) continue;
        const applied = applyStepRewardsToSave(next, r, {
          catalog: catalogRef.current,
          renderer: rendererRef.current,
          sim: simRef.current,
        });
        next = applied.nextSave;
        tiles ||= applied.hadTileAdds;
        if (applied.travel) travels.push(applied.travel);
        if (applied.summary) lines.push(`Step reward: ${applied.summary}.`);
      }
      saveWorld(next);
      saveRef.current = next;
      const qs = questStatesRef.current.get(def.id);
      if (qs) {
        def.steps.forEach((s, i) => {
          if (settled.doneStepIds.includes(s.id)) qs.stepProgress[i] = true;
        });
      }
      if (tiles) refreshQuestGlow();
      for (const t of travels) queueRewardTravelRef.current(t, def.id);
      if (lines.length > 0) {
        setLogMessages((prev) => {
          const out = [...prev, ...lines];
          return out.length > MAX_LOG ? out.slice(out.length - MAX_LOG) : out;
        });
      }
      return settled.complete;
    },
    [refreshQuestGlow],
  );
  const settleStepsDoneBeforeTakenRef = useRef(settleStepsDoneBeforeTaken);
  settleStepsDoneBeforeTakenRef.current = settleStepsDoneBeforeTaken;

  /** "Meet person" quest steps — the party just talked to `npcId`.
   *  Credits every open `meet` step (on accepted, not-yet-turned-in
   *  quests) that targets this NPC: marks the step done, applies its
   *  step rewards, persists, then fires the step placard — or, when
   *  it was the quest's last step, finishes the quest (auto turn-in
   *  unless `return_to_giver`). Returns any authored `meet_dialog`
   *  lines for the NPC dialog to open with. `freedFrom` is the dungeon
   *  or map they were just set free from, which finishes `free` steps too. */
  const creditMeetSteps = useCallback(
    (npcId: string, npcName: string, freedFrom?: string) => {
      const lines: Array<{ id: string; title?: string; text: string }> = [];
      const first = saveRef.current;
      if (!first) return lines;
      const accepted = new Set(first.acceptedQuests ?? []);
      const turnedIn = new Set(first.turnedInQuests ?? []);
      const logLines: string[] = [];
      const frees = (step: QuestDef["steps"][number]) =>
        freedFrom !== undefined && step.kind === "free" && step.npcId === npcId &&
        isFreed([freedKey(freedFrom, npcId)], npcId, step.dungeonId || step.mapId);
      for (const def of questDefsRef.current) {
        if (turnedIn.has(def.id)) continue;
        if (!accepted.has(def.id)) {
          // Not taken yet: the meeting still counts, quietly, so the
          // giver knows when it's done (questDoneEarly.ts).
          def.steps.forEach((step, i) => {
            const here = !step.dungeonId || step.dungeonId === dungeonStateRef.current?.dungeonId;
            // A dungeon's own prisoner is gone once freed: no second talk.
            const lastChance = freedFrom !== undefined && step.kind === "meet" && !step.dungeonId && !step.mapId &&
              dungeonStateRef.current?.levels[dungeonStateRef.current.floorIdx]?.prisoner?.npc === npcId;
            if (step.npcId === npcId && here && (lastChance || meetCountsEarly(def, step))) {
              recordStepBeforeTakenRef.current(def, i);
            }
            // Freed before the beat opened: this is the one time they
            // can say its words. The beat counts them as freed.
            if (frees(step) && step.meetDialog.trim()) lines.push({ id: `meet_${def.id}_${step.id}`, title: def.name, text: step.meetDialog.trim() });
          });
          continue;
        }
        for (let i = 0; i < def.steps.length; i++) {
          const step = def.steps[i];
          if (!frees(step) && (step.kind !== "meet" || !step.npcId || step.npcId !== npcId)) {
            continue;
          }
          let save = saveRef.current;
          if (!save) return lines;
          if (isStepDone(save, def, i)) continue;
          const credit = (step.kind === "free" ? creditQuestFree : creditQuestMeet)(
            questDefsRef.current,
            questStatesRef.current,
            def.id,
            i,
          );
          if (!credit) continue;
          const res = markStepDone(save, def, step.id);
          save = {
            ...save,
            questStepProgress: res.questStepProgress,
            questStepsDone: res.questStepsDone,
          };
          const applied = applyStepRewardsToSave(save, credit.stepRewards, {
            catalog: catalogRef.current,
            renderer: rendererRef.current,
            sim: simRef.current,
          });
          save = applied.nextSave;
          saveWorld(save);
          saveRef.current = save;
          if (applied.hadTileAdds) refreshQuestGlow();
          queueRewardTravelRef.current(applied.travel, def.id);
          const said = wordsWhenMet(step.meetDialog, meetBeatOf(def));
          if (said) {
            lines.push({
              id: `meet_${def.id}_${step.id}`,
              title: def.name,
              text: said,
            });
          }
          const stepName = step.name || `${step.kind === "free" ? "Free" : "Meet"} ${npcName}`;
          if (stepWorthLogging(stepName, def)) logLines.push(`Step complete: ${stepName}.`);
          if (applied.summary) logLines.push(`Step reward: ${applied.summary}.`);
          if (credit.questCompleted) {
            if (!finishCompletedQuestRef.current(def.id)) {
              fireQuestCelebration({
                kind: "step-final",
                questId: def.id,
                subtitle: stepFinalSubtitle(def.giverName, applied.summary),
              });
            }
          } else {
            fireQuestCelebration({
              kind: "step",
              questId: def.id,
              subtitle: applied.summary ? `${stepName} — ${applied.summary}` : stepName,
            });
          }
        }
      }
      if (logLines.length > 0) {
        setLogMessages((prev) => {
          const next = [...prev, ...logLines];
          return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
        });
      }
      if (!lines.length) {
        // Nothing new: what they say since the last beat that sent the
        // party to them. Once its adventure is over they are
        // themselves again.
        const taken: QuestsTaken = saveRef.current ?? {};
        for (const id of [...(taken.turnedInQuests ?? [])].reverse()) {
          if (adventureOver(catalogRef.current?.quests ?? [], id, taken)) continue;
          const def = questDefsRef.current.find((d) => d.id === id);
          const again = def?.steps.some((s) => aboutPerson(s.kind) && s.npcId === npcId) ? wordsWhenMetAgain(meetBeatOf(def)) : "";
          if (!def || !again) continue;
          lines.push({ id: `again_${id}`, title: def.name, text: again });
          break;
        }
      }
      return lines;
    },
    [fireQuestCelebration, refreshQuestGlow],
  );
  /** "Read lore" steps: the party just closed the page of `loreId`.
   *  Finishes every open step that asks for it, like {@link creditMeetSteps}.
   *  Beats not taken yet read it from `party.readLore` when they are. */
  const creditLoreSteps = useCallback(
    (loreId: string) => {
      const loreName = catalogRef.current?.lore.find((l) => l.id === loreId)?.name ?? loreId;
      const logLines: string[] = [];
      for (const def of questDefsRef.current) {
        def.steps.forEach((step, i) => {
          if (step.kind !== "read_lore" || step.loreId !== loreId) return;
          const save = saveRef.current;
          if (!save || !(save.acceptedQuests ?? []).includes(def.id) || (save.turnedInQuests ?? []).includes(def.id) || isStepDone(save, def, i)) return;
          const credit = creditQuestLore(questDefsRef.current, questStatesRef.current, def.id, i);
          if (!credit) return;
          const res = markStepDone(save, def, step.id);
          const applied = applyStepRewardsToSave(
            { ...save, questStepProgress: res.questStepProgress, questStepsDone: res.questStepsDone },
            credit.stepRewards,
            { catalog: catalogRef.current, renderer: rendererRef.current, sim: simRef.current },
          );
          saveWorld(applied.nextSave);
          saveRef.current = applied.nextSave;
          if (applied.hadTileAdds) refreshQuestGlow();
          queueRewardTravelRef.current(applied.travel, def.id);
          const stepName = step.name || `Read ${loreName}`;
          if (stepWorthLogging(stepName, def)) logLines.push(`Step complete: ${stepName}.`);
          if (applied.summary) logLines.push(`Step reward: ${applied.summary}.`);
          if (!credit.questCompleted) {
            fireQuestCelebration({ kind: "step", questId: def.id, subtitle: applied.summary ? `${stepName} — ${applied.summary}` : stepName });
          } else if (!finishCompletedQuestRef.current(def.id)) {
            fireQuestCelebration({ kind: "step-final", questId: def.id, subtitle: stepFinalSubtitle(def.giverName, applied.summary) });
          }
        });
      }
      if (logLines.length > 0) {
        setLogMessages((prev) => {
          const next = [...prev, ...logLines];
          return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
        });
      }
    },
    [fireQuestCelebration, refreshQuestGlow],
  );

  const creditMeetStepsRef = useRef(creditMeetSteps);
  creditMeetStepsRef.current = creditMeetSteps;

  /** "Clear a dungeon" quest steps — the party just cleared a
   *  generated dungeon (called from {@link checkDungeonClear}, which
   *  only ever fires for generated dungeon runs, never hand-painted
   *  maps). Credits every open `clear_dungeon` step on accepted,
   *  not-yet-turned-in quests, exactly like {@link creditMeetSteps}:
   *  mark done, apply step rewards, persist, then fire the step
   *  placard — or finish the quest (auto turn-in unless
   *  `return_to_giver`) when it was the last step. */
  const creditClearDungeonSteps = useCallback(
    (dungeonName: string) => {
      const first = saveRef.current;
      if (!first) return;
      const accepted = new Set(first.acceptedQuests ?? []);
      const turnedIn = new Set(first.turnedInQuests ?? []);
      const logLines: string[] = [];
      for (const def of questDefsRef.current) {
        if (!accepted.has(def.id) || turnedIn.has(def.id)) continue;
        for (let i = 0; i < def.steps.length; i++) {
          const step = def.steps[i];
          if (step.kind !== "clear_dungeon") continue;
          let save = saveRef.current;
          if (!save) return;
          if (isStepDone(save, def, i)) continue;
          // Running tally lives in `questStepKills` (the save's
          // generic per-step counter) so partial progress on a
          // "clear N dungeons" step survives reloads.
          const prevClears = save.questStepKills?.[def.id]?.[step.id] ?? 0;
          const credit = creditQuestClearDungeon(
            questDefsRef.current,
            questStatesRef.current,
            def.id,
            i,
            prevClears,
          );
          if (!credit) continue;
          save = {
            ...save,
            questStepKills: {
              ...(save.questStepKills ?? {}),
              [def.id]: {
                ...(save.questStepKills?.[def.id] ?? {}),
                [step.id]: credit.clearsSoFar,
              },
            },
          };
          const baseName = step.name || "Clear dungeons";
          if (!credit.stepCompleted) {
            // Partial progress — persist the tally and show N/count.
            saveWorld(save);
            saveRef.current = save;
            const progressName = `${baseName} (${credit.clearsSoFar}/${step.count})`;
            logLines.push(`${progressName}.`);
            fireQuestCelebration({
              kind: "step",
              questId: def.id,
              subtitle: progressName,
            });
            continue;
          }
          const res = markStepDone(save, def, step.id);
          save = {
            ...save,
            questStepProgress: res.questStepProgress,
            questStepsDone: res.questStepsDone,
          };
          const applied = applyStepRewardsToSave(save, credit.stepRewards, {
            catalog: catalogRef.current,
            renderer: rendererRef.current,
            sim: simRef.current,
          });
          save = applied.nextSave;
          saveWorld(save);
          saveRef.current = save;
          if (applied.hadTileAdds) refreshQuestGlow();
          queueRewardTravelRef.current(applied.travel, def.id);
          const stepName =
            step.count > 1
              ? `${baseName} (${credit.clearsSoFar}/${step.count})`
              : step.name || `Clear ${dungeonName}`;
          if (stepWorthLogging(stepName, def)) logLines.push(`Step complete: ${stepName}.`);
          if (applied.summary) logLines.push(`Step reward: ${applied.summary}.`);
          if (credit.questCompleted) {
            if (!finishCompletedQuestRef.current(def.id)) {
              fireQuestCelebration({
                kind: "step-final",
                questId: def.id,
                subtitle: stepFinalSubtitle(def.giverName, applied.summary),
              });
            }
          } else {
            fireQuestCelebration({
              kind: "step",
              questId: def.id,
              subtitle: applied.summary ? `${stepName} — ${applied.summary}` : stepName,
            });
          }
        }
      }
      if (logLines.length > 0) {
        setLogMessages((prev) => {
          const next = [...prev, ...logLines];
          return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
        });
      }
    },
    [fireQuestCelebration, refreshQuestGlow],
  );
  const creditClearDungeonStepsRef = useRef(creditClearDungeonSteps);
  creditClearDungeonStepsRef.current = creditClearDungeonSteps;

  /** One turn of passive HP/MP regen for "restful" maps (towns /
   *  taverns). No-op in dungeons, off-map, or when the current map
   *  carries no healing rate. Heals living members capped at their
   *  peak, then persists in place — the same lightweight mutate-the-
   *  ref pattern herbalism uses (no setState, so the Phaser scene
   *  isn't torn down mid-step). Called from both the `moved` and
   *  `waited` handlers so stepping AND skipping a turn both heal. */
  const tickPassiveRegen = useCallback(() => {
    if (dungeonStateRef.current) return; // never heal in dungeons
    const save = saveRef.current;
    const rate = catalogRef.current?.map?.passive_regen;
    if (!save || !regenHasEffect(rate)) return;
    const { nextMembers, changed } = applyPassiveRegen(
      save.party.members,
      rate!,
    );
    if (!changed) return;
    const nextSave: WorldSave = {
      ...save,
      party: { ...save.party, members: nextMembers },
    };
    saveWorld(nextSave);
    saveRef.current = nextSave;
  }, []);

  useEffect(() => {
    // Lock dialog, quest offer, active combat, the Party screen, and
    // each of the three inspector overlays (Q quest log, H help, L
    // log) all gate keyboard movement through the same ref so the
    // world sim freezes under any of them.
    overlaysOpenRef.current =
      !!lockEncounter ||
      !!chestEncounter ||
      !!combat ||
      !!encounterPrompt ||
      !!questOffer ||
      partyScreenOpen ||
      questLogOpen ||
      helpTipsOpen ||
      logOpen ||
      saveMenuOpen ||
      counterShopId !== null ||
      npcDialogId !== null ||
      giverChatter !== null ||
      placard !== null ||
      (pendingTravel !== null && !pendingTravel.deferred) ||
      journalOpen ||
      loreReading !== null ||
      noticeBoard !== null ||
      campReport !== null ||
      pitFalling ||
      pitFall !== null ||
      trapReport !== null ||
      prisonerFreed !== null ||
      finale !== null;
  }, [
    lockEncounter,
    chestEncounter,
    combat,
    encounterPrompt,
    questOffer,
    partyScreenOpen,
    questLogOpen,
    helpTipsOpen,
    logOpen,
    saveMenuOpen,
    counterShopId,
    npcDialogId,
    giverChatter,
    placard,
    pendingTravel,
    journalOpen,
    loreReading,
    noticeBoard,
    campReport,
    pitFalling,
    pitFall,
    trapReport,
    prisonerFreed,
    finale,
  ]);
  useEffect(() => {
    combatRef.current = combat;
  }, [combat]);
  // Keep a queued travel reward in the save. `queueRewardTravel` also
  // writes it directly, but some credit paths (item pickup, combat
  // kill) commit a save built BEFORE the queue right afterwards; this
  // runs after the handler finishes, so the stamp always survives.
  // Clearing is explicit (the travel handler) — never here — so the
  // mount-time restore can't race it.
  useEffect(() => {
    if (!pendingTravel) return;
    const save = saveRef.current;
    if (!save) return;
    const cur = save.pendingTravel;
    if (
      cur &&
      cur.map === pendingTravel.map &&
      cur.col === pendingTravel.col &&
      cur.row === pendingTravel.row &&
      cur.questId === pendingTravel.questId &&
      !!cur.deferred === !!pendingTravel.deferred
    ) {
      return;
    }
    const next: WorldSave = { ...save, pendingTravel };
    saveWorld(next);
    saveRef.current = next;
  }, [pendingTravel]);

  /** Preview hook: `/play/active?finale` opens the main-quest finale
   *  straight away, built from the loaded save — for checking how the
   *  ending screen reads without replaying the main quest. Fires once
   *  per page load; the game itself is untouched. */
  const finalePreviewedRef = useRef(false);
  useEffect(() => {
    if (finalePreviewedRef.current) return;
    if (state.kind !== "ok" || !state.catalog || !state.save) return;
    if (typeof window === "undefined") return;
    if (!new URLSearchParams(window.location.search).has("finale")) return;
    finalePreviewedRef.current = true;
    const main = state.catalog.quests.find((q) => q.main_quest === true);
    const save = saveRef.current ?? state.save;
    setFinale(
      computeAdventureRecap(
        save,
        main?.name ?? "The Main Quest",
        (state.catalog.characters ?? []) as ReadonlyArray<{
          id: string;
          name?: string;
        }>,
      ),
    );
  }, [state]);
  // Sync the painted Help & Tips screen with its React state flag.
  // Pattern that future painted screens will copy: React owns the
  // boolean (so overlaysOpenRef + the inspector-key listener don't
  // change), the painter owns the pixels. The painter's own onClose
  // callback flips the boolean back when the user dismisses with
  // H/Esc/click-outside; that re-enters this effect and the call
  // to `close()` is a safe no-op.
  useEffect(() => {
    const screen = helpScreenRef.current;
    if (!screen) return;
    // Phones get the page-based Help instead (readable text, native
    // scrolling) — see the PlayHelpTipsOverlay render below.
    if (helpTipsOpen && !phoneLayout) screen.open();
    else screen.close();
  }, [helpTipsOpen, phoneLayout]);
  // Sync the painted Quest Log with its React state flag. Same
  // pattern as the help screen except `open()` takes data — we read
  // it fresh from `saveRef.current` here so the log shows quest
  // accepts / step credits / turn-ins that mutated the save without
  // triggering a React re-render (the play loop deliberately keeps
  // those off `state.save` to avoid remounting the Phaser scene).
  useEffect(() => {
    const screen = questLogScreenRef.current;
    if (!screen) return;
    // Phones get the page-based Quest Log instead (see the render).
    if (questLogOpen && !phoneLayout) {
      const liveSave = saveRef.current ?? state.save;
      if (!liveSave || !state.catalog) return;
      const data: PaintedQuestLogData = {
        quests: state.catalog.quests,
        acceptedQuests: liveSave.acceptedQuests ?? [],
        questStepProgress: liveSave.questStepProgress ?? {},
        questStepsDone: liveSave.questStepsDone ?? {},
        turnedInQuests: liveSave.turnedInQuests ?? [],
      };
      screen.open(data);
    } else {
      screen.close();
    }
  }, [questLogOpen, state.catalog, state.save, phoneLayout]);
  // Inspector-screen keybindings:
  //
  //   P → Party screen        (roster + stash + effects)
  //   Q → Quest log           (active / completed quests)
  //   L → Adventure log       (full message back-buffer)
  //   H → Help & tips         (keyboard shortcuts cheat sheet)
  //
  // Each opens its respective modal when no other modal / dialog /
  // combat is in the way. The overlays themselves listen for their
  // own key (and ESC) to close, so a second tap dismisses cleanly —
  // this listener no-ops when its target is already open.
  useEffect(() => {
    const onInspectorKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      // F → toggle browser fullscreen. Allowed anytime (even with a
      // menu open or mid-combat) since it only changes the window.
      if (key === "f" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat) {
        const ft = e.target as HTMLElement | null;
        if (
          ft &&
          (ft.tagName === "INPUT" ||
            ft.tagName === "TEXTAREA" ||
            ft.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        toggleFullscreen();
        return;
      }
      if (
        key !== "p" &&
        key !== "q" &&
        key !== "l" &&
        key !== "h" &&
        key !== "j"
      ) {
        return;
      }
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.isContentEditable)
      ) {
        return;
      }
      if (lockEncounter || combat || encounterPrompt || questOffer) return;
      // Already-open modal? The overlay's own listener handles the
      // close; just bail so we don't try to re-open it.
      if (
        partyScreenOpen ||
        questLogOpen ||
        helpTipsOpen ||
        logOpen ||
        journalOpen ||
        loreReading ||
        noticeBoard ||
        campReport
      ) {
        return;
      }
      e.preventDefault();
      if (key === "p") setPartyScreenOpen(true);
      else if (key === "q") setQuestLogOpen(true);
      else if (key === "l") setLogOpen(true);
      else if (key === "h") setHelpTipsOpen(true);
      else if (key === "j") setJournalOpen(true);
    };
    window.addEventListener("keydown", onInspectorKey);
    return () => window.removeEventListener("keydown", onInspectorKey);
  }, [
    lockEncounter,
    combat,
    encounterPrompt,
    questOffer,
    partyScreenOpen,
    questLogOpen,
    helpTipsOpen,
    logOpen,
    journalOpen,
    loreReading,
    noticeBoard,
    campReport,
  ]);
  useEffect(() => {
    catalogRef.current = state.catalog ?? null;
  }, [state.catalog]);

  // Soundtrack — switch the active playlist whenever the catalog
  // changes (new map / module) or a dungeon transition fires
  // (reloadKey bumps on every dungeon enter / exit + cross-map link).
  //
  // Continuity model: a location's OWN soundtrack (the dungeon's
  // override when inside one, otherwise the map's) takes over when it
  // exists. A location with NO soundtrack of its own does NOT reset to
  // the module default — it INHERITS whatever is already playing, so a
  // long town theme keeps going as the party ducks into shops and back
  // alleys (setting the area's tone). The module default is only seeded
  // when nothing is playing yet (the first scored location of the
  // session), or used as the "current" music a later override replaces.
  //
  // We DON'T call Soundtrack.play() here when the browser hasn't
  // seen a user gesture yet — that play() rejects under autoplay
  // policy and the player ends up idle. Instead, the bridge's
  // `moved` listener kicks `Soundtrack.play()` on the party's first
  // step, which IS a guaranteed user gesture. Subsequent
  // setPlaylist calls auto-pick a fresh random track because the
  // player is already in the `_playing` state from that first kick.
  useEffect(() => {
    if (state.kind !== "ok") return;
    const catalog = state.catalog;
    if (!catalog) return;
    const dungeon = dungeonStateRef.current;
    const dungeonRecord = dungeon
      ? catalog.dungeons.find((d) => d.id === dungeon.dungeonId) ?? null
      : null;
    // The location's own soundtrack: a dungeon override while inside a
    // dungeon, otherwise the map's override.
    const own = dungeon ? dungeonRecord?.soundtrack : catalog.map.soundtrack;
    // Mid-fight on a battle map with its own music: don't cut it off —
    // just update what plays again once the fight ends.
    if (preBattlePlaylistRef.current !== null) {
      if (own && own.length > 0) preBattlePlaylistRef.current = [...own];
      return;
    }
    if (own && own.length > 0) {
      // This place sets its own tone — switch to it.
      Soundtrack.setPlaylist(own);
    } else if (!Soundtrack.hasPlaylist()) {
      // No soundtrack here and nothing playing yet → start the module
      // default so the session isn't silent. Once something is playing,
      // unscored locations inherit it (no call → no reset).
      Soundtrack.setPlaylist(catalog.moduleSoundtrack ?? []);
    }
  }, [state, reloadKey]);

  // Battle music — a fight on a battle map that has its own soundtrack
  // (Map Properties → soundtrack) plays that while the fight lasts; the
  // music from before comes back afterwards. The arena is resolved the
  // same way the combat view resolves it: the fight's `custom_map`
  // (encounter / spawn / the dungeon's battle maps), else the default
  // battle arena. A battle map with no soundtrack leaves the current
  // music playing.
  useEffect(() => {
    if (combat) {
      const maps = state.kind === "ok" ? state.catalog?.allMaps ?? [] : [];
      const arena =
        (combat.customMapId ? maps.find((m) => m.id === combat.customMapId) : undefined) ??
        maps.find((m) => m.id === DEFAULT_BATTLE_ARENA_ID);
      const battleTracks = (arena?.soundtrack ?? []).filter((u) => !!u);
      if (battleTracks.length > 0 && preBattlePlaylistRef.current === null) {
        preBattlePlaylistRef.current = Soundtrack.getPlaylist();
        Soundtrack.setPlaylist(battleTracks);
        // Entering combat follows a player action, so playback is
        // allowed; no-op if already playing.
        Soundtrack.play();
      }
    } else if (preBattlePlaylistRef.current !== null) {
      Soundtrack.setPlaylist(preBattlePlaylistRef.current);
      preBattlePlaylistRef.current = null;
    }
    // Only the fight starting / ending should swap music.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [combat]);

  // Adventure start — the bottom bar's "Day N" counts from it. New
  // games record it on the save; older saves get it resolved once from
  // the module's start time (the clock New Game would have seeded) and
  // written back, so Day 1 is the day the party set out.
  useEffect(() => {
    if (state.kind !== "ok" || !state.save) return;
    if (typeof state.save.startClockMinutes === "number") {
      startClockRef.current = state.save.startClockMinutes;
      return;
    }
    const moduleId = state.save.moduleId;
    let cancelled = false;
    (async () => {
      setActiveModule(moduleId);
      const cfg = await loadModuleConfig().catch(() => null);
      if (cancelled) return;
      const st = cfg?.settings.startTime;
      const fromModule = st
        ? clockFromDate({
            year: st.year,
            month: st.month,
            day: st.day,
            hour: st.hour,
            minute: st.minute,
          }).totalMinutes
        : 0;
      const start = Math.min(fromModule, clockRef.current);
      startClockRef.current = start;
      const cur = saveRef.current;
      if (cur && typeof cur.startClockMinutes !== "number") {
        const next: WorldSave = { ...cur, startClockMinutes: start };
        saveRef.current = next;
        saveWorld(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [state]);

  // Log Events — authored lines that appear N steps after the party
  // arrives on a map (see src/play/logEvents.ts). `logEventStepsRef`
  // counts moves on the current map; it resets (and fires the step-0
  // lines) whenever the map changes. Steps inside a dungeon don't
  // count toward the surface map. "once" lines are recorded on the
  // save so they never repeat.
  const logEventStepsRef = useRef<{ mapId: string | null; steps: number }>({
    mapId: null,
    steps: 0,
  });
  /** Every authored Log Event line — the side-panel Log and the
   *  Adventure Log always show these (they're the module's story). */
  const storyLines = useMemo(() => {
    const evs = state.kind === "ok" ? state.catalog?.logEvents ?? [] : [];
    return new Set(evs.flatMap((e) => e.entries.map((x) => x.text)));
  }, [state]);
  const fireLogEvents = useCallback((mapId: string, steps: number) => {
    const events = catalogRef.current?.logEvents ?? [];
    if (events.length === 0) return;
    const save = saveRef.current;
    const shown = new Set(save?.logEventsShown ?? []);
    const due = dueLogEventLines(events, mapId, steps, shown);
    if (due.lines.length === 0) return;
    if (save && due.shownKeys.length > 0) {
      const nextSave: WorldSave = {
        ...save,
        logEventsShown: [...shown, ...due.shownKeys],
      };
      saveRef.current = nextSave;
      saveWorld(nextSave);
    }
    setLogMessages((prev) => {
      const next = [...prev, ...due.lines];
      return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
    });
    // Authored lines also go front and center: one big card for the
    // lines due at this moment, held until the party moves. Queued
    // behind any other placard. No sound / burst — it's narration.
    const card = logEventCard(due.lines, catalogRef.current?.map?.name ?? "");
    setQuestCelebrations((prev) => [
      ...prev,
      {
        key: `log-event-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: "log-event",
        title: card.title,
        subtitle: card.subtitle,
      },
    ]);
  }, []);
  useEffect(() => {
    const map = state.kind === "ok" ? state.catalog?.map : null;
    const id = map?.id ?? null;
    if (id === logEventStepsRef.current.mapId) return;
    logEventStepsRef.current = { mapId: id, steps: 0 };
    if (!id || dungeonStateRef.current) return;
    // catalogRef is synced from state in an earlier effect this commit.
    fireLogEvents(id, 0);
  }, [state, reloadKey, fireLogEvents]);

  // Restful-map entry message. When the party arrives on a map that
  // heals (and isn't in a dungeon), drop one flavour line so the player
  // knows recovery is happening — the per-turn heals themselves are
  // silent (a log line every step would flood). Deduped by map id so it
  // fires once per arrival, not on every state re-render.
  const lastRestMapIdRef = useRef<string | null>(null);
  useEffect(() => {
    const map = state.kind === "ok" ? state.catalog?.map : null;
    const id = map?.id ?? null;
    if (id === lastRestMapIdRef.current) return; // same map — don't repeat
    lastRestMapIdRef.current = id;
    if (!map || dungeonStateRef.current) return;
    if (!regenHasEffect(map.passive_regen)) return;
    setLogMessages((prev) => {
      const line = "You feel at ease here — the party slowly recovers.";
      const next = [...prev, line];
      return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
    });
  }, [state, reloadKey]);

  // No unmount cleanup for the soundtrack: in React strict mode dev
  // double-invokes the mount/unmount cycle, and even in prod the
  // brief PlayHost unmount during a same-route reload would chop the
  // music. Letting the player module-scope singleton keep playing
  // bridges the intro screen → catalog load gap without any silence.
  // The pages that legitimately *end* a play session call
  // `Soundtrack.stop()` themselves: the play picker at /play (a fresh
  // session about to begin) and the death screen at /play/end.

  // Load save + catalogs + map. Re-runs when `reloadKey` bumps.
  useEffect(() => {
    let cancelled = false;
    // "Loading…" until the new map's scene has drawn (cleared in the
    // scene's create(), or below on no-save / error).
    setBusy("map", true);
    (async () => {
      // `let` because the catalog-load step below may rewrite this
      // reference once it backfills max_hp / max_mp onto save members
      // that were saved before those fields existed.
      let save = loadWorld();
      if (!save) {
        setBusy("map", false);
        setState({ kind: "no-save" });
        return;
      }
      saveRef.current = save;
      // Restore the message log from the save (older saves: empty) —
      // on the FIRST load only. Every later run of this effect is an
      // in-session transition (map link, dungeon floor, recall…) whose
      // save was written before React flushed the newest log lines, so
      // re-restoring would drop them and hand the side-panel Log a
      // rewound buffer it reads as all-new lines: every line re-stamped
      // to "now" and a chime on every area entry. The in-memory log is
      // already current, so keep it.
      if (!logRestoredRef.current) {
        logRestoredRef.current = true;
        liveLog = save.log ? save.log.slice(-MAX_LOG) : [];
        setLogMessages([...liveLog]);
      }
      // Rehydrate dungeon state from the save before catalog
      // assembly — `currentDungeon` on the party means the player
      // saved (or last left) inside a dungeon, and the floor
      // catalog needs to be in place before Phaser mounts. The
      // in-memory dungeonSession store is also primed here so the
      // same rolled layout the save captured comes back; no fresh
      // generation runs on reload.
      const cdRaw = save.party.currentDungeon;
      // Legacy saves keyed dungeons by bare dungeon id and carried no
      // instanceId on currentDungeon — fall back to dungeonId so they
      // keep resolving (one instance per record, the old behaviour).
      const cdInstanceId = cdRaw
        ? cdRaw.instanceId ?? cdRaw.dungeonId
        : null;
      const persistedRaw = cdInstanceId
        ? save.dungeons?.[cdInstanceId]
        : null;
      // A dungeon saved with an unusable floor (e.g. generated from a
      // negative authored size before sizes were clamped) can't be
      // drawn — restoring it leaves a blank screen. Drop it instead:
      // the party resumes on the overworld at the dungeon entrance, and
      // re-entering regenerates the floor from the (now clamped) record.
      const persistedUsable =
        !!persistedRaw &&
        (persistedRaw.levels as ReadonlyArray<{ width?: number; height?: number }>).every(
          (l) => (l.width ?? 0) > 0 && (l.height ?? 0) > 0,
        );
      if (cdRaw && cdInstanceId && persistedRaw && !persistedUsable) {
        const { [cdInstanceId]: _broken, ...otherDungeons } = save.dungeons ?? {};
        save = {
          ...save,
          party: { ...save.party, currentDungeon: undefined },
          dungeons: otherDungeons,
        };
        saveWorld(save);
        saveRef.current = save;
        dungeonStateRef.current = null;
      } else if (cdRaw && cdInstanceId && persistedRaw && !dungeonStateRef.current) {
        const hydratedLevels = hydrateDungeonLevels(
          persistedRaw.levels,
        ) as DungeonLevel[];
        const session = getOrCreateDungeonSession(
          cdInstanceId,
          persistedRaw.seed,
          () => hydratedLevels,
          cdRaw.dungeonId,
        );
        // Replay per-floor mutations into the in-memory session
        // store so the kernel mount picks them up via
        // `getFloorMutations`.
        for (const f of persistedRaw.floors) {
          writeFloorMutations(session, f.floorIdx, {
            unlockedCells: new Set(f.state.unlockedCells),
            defeatedEncounters: new Set(f.state.defeatedEncounters),
            destroyedLairs: new Set(f.state.destroyedLairs),
            pickedItemCells: new Set(
              (f.state as { pickedItemCells?: ReadonlyArray<string> })
                .pickedItemCells ?? [],
            ),
          });
        }
        dungeonStateRef.current = {
          dungeonId: cdRaw.dungeonId,
          instanceId: cdInstanceId,
          seed: persistedRaw.seed,
          levels: hydratedLevels,
          floorIdx: cdRaw.floorIdx,
          returnTo: cdRaw.returnTo,
          startAt: { col: cdRaw.col, row: cdRaw.row },
        };
      } else if (!cdRaw && dungeonStateRef.current) {
        // Defensive: a save that explicitly cleared currentDungeon
        // (e.g. EndScreen → new game) should also drop the live
        // ref so the next mount starts clean on the overworld.
        dungeonStateRef.current = null;
      }

      try {
        // Seed sprite routing before the Phaser game preloads: the
        // preload's spriteUrl(key) calls read it to point a hosted
        // module's custom uploads at the worker. No-op off remote.
        await seedSpriteRouting(save.moduleId);
        if (cancelled) return;
        // The module's FX catalog, for effects played on the map (traps).
        void seedFxRecords(save.moduleId);
        const baseCatalog = await loadCatalog(save);
        if (cancelled) return;
        // Backfill max_hp / max_mp on save members from the catalog
        // any time the save is missing them. Legacy saves shipped
        // before the field landed; without this the Party-screen
        // heal-to-full path (Camping Supplies, future Rest spells)
        // would have to derive max from the live characters.json,
        // which silently no-ops for custom characters that aren't
        // in the catalog. Once the backfill writes, every later
        // commit propagates the field through automatically.
        const catalogChars = baseCatalog.characters;
        const catalogById = new Map(catalogChars.map((c) => [c.id, c]));
        let backfilled = false;
        const nextMembers = save.party.members.map((m) => {
          const customRec = m.custom as
            | { hp?: number; mp?: number; level?: number; exp?: number }
            | null
            | undefined;
          const catalogRec = catalogById.get(m.id);
          // Source of truth for the peak: the custom-character
          // record (player-created) or the catalog character.
          const peakHpSource =
            (customRec?.hp as number | undefined) ?? catalogRec?.hp;
          const peakMpSource =
            (customRec?.mp as number | undefined) ?? catalogRec?.mp;
          // Level + XP fall back to the custom/catalog character at
          // load time so legacy saves (predating the XP-persistence
          // layer) end up with concrete values on disk. Without this
          // the Party screen's XP bar denominator is computed from
          // an undefined level and renders NaN, and every subsequent
          // save commit re-omits both fields. The catalog typically
          // hands us level 1 (memberFromRaw's default) and exp 0
          // (absent on characters.json); custom characters carry
          // whatever the player set in the formation screen.
          // SimCharacter declares `level` but not `exp` (the sim
          // kernel doesn't read exp itself). The on-disk
          // characters.json record may still carry a starting `exp`
          // designed by the author, so we widen the lookup to read
          // it if present — falling back to 0 for the common case.
          const levelSource = customRec?.level ?? catalogRec?.level ?? 1;
          const expSource =
            customRec?.exp ??
            (catalogRec as { exp?: number } | undefined)?.exp ??
            0;
          let patched = m;
          if (
            typeof m.max_hp !== "number" &&
            typeof peakHpSource === "number"
          ) {
            patched = { ...patched, max_hp: peakHpSource };
            backfilled = true;
          }
          if (
            typeof m.max_mp !== "number" &&
            typeof peakMpSource === "number"
          ) {
            patched = { ...patched, max_mp: peakMpSource };
            backfilled = true;
          }
          if (typeof m.level !== "number") {
            patched = { ...patched, level: levelSource };
            backfilled = true;
          }
          if (typeof m.exp !== "number") {
            patched = { ...patched, exp: expSource };
            backfilled = true;
          }
          return patched;
        });
        if (backfilled) {
          save = {
            ...save,
            party: { ...save.party, members: nextMembers },
          };
          saveRef.current = save;
          saveWorld(save);
        }
        // Detect Traps used to be a Party-screen toggle stored in
        // `party_effects`; it's passive now. Drop the stale id from
        // older saves so it doesn't linger in the effects readout.
        if (save.party.party_effects?.includes("detect_traps")) {
          save = {
            ...save,
            party: {
              ...save.party,
              party_effects: save.party.party_effects.filter((id) => id !== "detect_traps"),
            },
          };
          saveRef.current = save;
          saveWorld(save);
        }
        // Merge loose copies of stackable items into one stack — for
        // items that became stackable after the save was made (Fire
        // Oil, the poisons), in the stash and every pack.
        {
          const catItems = baseCatalog.items ?? [];
          const stash = mergeStackRows(save.party.inventory, catItems);
          let changed = stash.changed;
          const members = save.party.members.map((m) => {
            if (!m.inventory) return m;
            const r = mergeStackRows(m.inventory, catItems);
            if (!r.changed) return m;
            changed = true;
            return { ...m, inventory: r.inventory };
          });
          if (changed) {
            save = {
              ...save,
              party: { ...save.party, inventory: stash.inventory, members },
            };
            saveRef.current = save;
            saveWorld(save);
          }
        }
        // Exploration XP — first visit to an overworld map. A save
        // without a discovered list (new game / pre-feature save) is
        // seeded from where the party stands + every map it already
        // has state for, so nothing pays out retroactively and the
        // starting map doesn't count. Dungeon floors are skipped (the
        // party is still "on" the entrance map while inside).
        const discoveryLog: string[] = [];
        if (!dungeonStateRef.current) {
          const mapId = save.party.currentMapId;
          if (save.party.discoveredMaps === undefined) {
            save = {
              ...save,
              party: {
                ...save.party,
                discoveredMaps: seedDiscoveredMaps(
                  mapId,
                  Object.keys(save.maps ?? {}),
                ),
              },
            };
            saveRef.current = save;
            saveWorld(save);
          } else {
            const mark = markFirstTime(save.party.discoveredMaps, mapId);
            if (mark.firstTime) {
              const xp = explorationRewardFor(
                baseCatalog.map.exploration_xp,
                baseCatalog.explorationXp.map,
              );
              const award = applyExplorationXp(
                {
                  ...save,
                  party: { ...save.party, discoveredMaps: mark.next },
                },
                baseCatalog,
                xp,
              );
              save = award.save;
              saveRef.current = save;
              saveWorld(save);
              if (xp > 0) {
                discoveryLog.push(
                  `Discovered ${baseCatalog.map.name ?? mapId} — +${xp} XP.`,
                  ...award.levelUps.map((ev) => ev.message),
                );
              }
            }
          }
        }
        if (discoveryLog.length > 0) {
          setLogMessages((prev) => {
            const next = [...prev, ...discoveryLog];
            return next.length > MAX_LOG
              ? next.slice(next.length - MAX_LOG)
              : next;
          });
        }
        // Overlay the dungeon's current floor when the party is
        // inside a dungeon. Both the dungeon mount and the
        // overworld mount run through the same Phaser scene below
        // — the overlay just swaps the grid + encounters the
        // kernel sees.
        const catalog = dungeonStateRef.current
          ? buildDungeonCatalog(baseCatalog, dungeonStateRef.current)
          : baseCatalog;
        setState({ kind: "ok", catalog, save });
      } catch (e) {
        if (cancelled) return;
        setBusy("map", false);
        setState({
          kind: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Snapshot the current sim's mutations + party position into the
  // save and persist. Called on link traversal; safe to call any
  // time as a manual save in future.
  const saveCurrent = useCallback(() => {
    const save = saveRef.current;
    const sim = simRef.current;
    if (!save || !sim) return;
    // While inside a dungeon, persist the dungeon's state instead
    // of the overworld map's. The overworld save's `currentMapId`
    // still points at the entrance map (where the party will
    // re-emerge); writing the kernel's snapshot under that key
    // would corrupt the saved overworld state. Instead we update
    // `save.party.currentDungeon` (live floor + cell) and mirror
    // the in-memory session into `save.dungeons[id]` so a reload
    // mid-floor lands the party right back where they were with
    // the rolled layout intact.
    const dungeonNow = dungeonStateRef.current;
    if (dungeonNow) {
      const session = peekDungeonSession(dungeonNow.instanceId);
      const snapshot = session ? snapshotDungeonForSave(session) : null;
      const snap = sim.snapshot();
      const next: WorldSave = {
        ...save,
        clockMinutes: clockRef.current,
        party: {
          ...save.party,
          // Per-step counters (torch, magic light) tick inside the
          // sim each step — mirror those onto the save here so a
          // reload mid-dungeon resumes with the right remaining
          // duration AND so the Party screen overlay's Effects
          // panel can show the live count when the player opens
          // the screen mid-dungeon.
          torch_steps: snap.party.torch_steps,
          magic_light_steps: snap.party.magic_light_steps ?? 0,
          repel_monsters_steps: snap.party.repel_monsters_steps ?? 0,
          // Drop timed effects that burnt out underground too, so the
          // Party screen doesn't keep showing them as on.
          party_effects: reconcilePartyEffects(
            save.party.party_effects ?? [],
            snap.party,
          ),
          currentDungeon: {
            dungeonId: dungeonNow.dungeonId,
            instanceId: dungeonNow.instanceId,
            floorIdx: dungeonNow.floorIdx,
            col: snap.pos.col,
            row: snap.pos.row,
            returnTo: dungeonNow.returnTo,
          },
        },
        dungeons: snapshot
          ? { ...save.dungeons, [dungeonNow.instanceId]: snapshot }
          : save.dungeons,
      };
      saveWorld(next);
      saveRef.current = next;
      // Same rationale as the overworld branch below — no setState
      // here. The overlay reads saveRef.current at mount.
      return;
    }
    const snap = sim.snapshot();
    // Per-map mutations for the current map. Centralised in
    // mapStateFromSnapshot so the link-traversal branches below
    // can't drift on which fields get persisted (boatPositions in
    // particular was being dropped by the cross-map branch, which
    // is why boats reset on every link). Passing the prior
    // SavedMapState carries forward authored-content fields the
    // live snapshot doesn't surface (today: `tileOverrides` from
    // quest rewards).
    const mapState = mapStateFromSnapshot(
      snap,
      saveRef.current?.maps?.[saveRef.current.party.currentMapId],
      // Fog-of-war memory lives on the renderer — pull the live set
      // so the union grown over the course of this visit lands on
      // disk next to the other per-map deltas. The renderer may not
      // be mounted yet on the very first checkpoint of a fresh
      // game; in that case `getVisitedCells` is unreachable and we
      // fall back to "whatever was in the save already".
      rendererRef.current?.getVisitedCells(),
    );

    // Reconcile `party_effects` with the per-step counters the sim
    // ticked. The Cleric's Light spell and the Torch auto-expire
    // when their counter hits zero — drop the id so the Party
    // screen no longer renders the effect as active. Toggle-only
    // effects (Infravision) stay in lockstep with their own flag
    // since the user explicitly turns those off.
    const partyEffects = reconcilePartyEffects(
      save.party.party_effects ?? [],
      snap.party,
    );

    const next: WorldSave = {
      ...save,
      // Clock advances on every step via the sim event handler and
      // lives in the ref to avoid one React render per minute. The
      // save just reads the latest from the ref at write time so
      // the timestamp survives reload + carries through link
      // traversal across maps.
      clockMinutes: clockRef.current,
      party: {
        ...save.party,
        col: snap.pos.col,
        row: snap.pos.row,
        infravision_active: !!snap.party.infravision_active,
        torch_steps: snap.party.torch_steps,
        magic_light_steps: snap.party.magic_light_steps ?? 0,
        repel_monsters_steps: snap.party.repel_monsters_steps ?? 0,
        party_effects: partyEffects,
        // Mid-voyage state — onBoat flips during boarding /
        // disembarking; currentBoatSprite carries the sprite of the
        // boat the party is riding. Persisting both lets a reload
        // drop the player straight back into the boat at the saved
        // cell instead of forcing them ashore.
        onBoat: snap.onBoat,
        currentBoatSprite: snap.currentBoatSprite,
      },
      maps: { ...save.maps, [save.party.currentMapId]: mapState },
    };
    saveWorld(next);
    saveRef.current = next;
    // NOTE: we do NOT call setState here. Pushing the save into
    // React state every step caused the Phaser mount effect (which
    // depends on `state.save`) to re-run, destroying + recreating
    // the game scene mid-step — flicker on every walk and a
    // deadlock when entering a dungeon. The Party screen reads
    // `saveRef.current` at mount time instead (see the
    // PlayPartyScreenOverlay mount below), so the Effects panel
    // still sees the latest counters without React having to
    // re-render the whole tree.
  }, []);

  // ⌘S / Ctrl-S — manual save menu. Always swallow the browser's
  // "Save page" dialog, then open the menu when nothing blocking is
  // up. A second ⌘S while open is handled by the overlay itself
  // (close); combat / dialogs / other modals keep the shortcut
  // inert so the player can't snapshot mid-encounter state the
  // save shape doesn't capture.
  useEffect(() => {
    const onSaveKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key !== "s" && e.key !== "S") return;
      e.preventDefault();
      if (saveMenuOpen) return; // overlay's own listener closes
      if (lockEncounter || chestEncounter || combat || encounterPrompt || questOffer) return;
      if (partyScreenOpen || questLogOpen || helpTipsOpen || logOpen) return;
      if (journalOpen || loreReading || noticeBoard || campReport) return;
      if (counterShopId !== null || npcDialogId !== null) return;
      if (giverChatter !== null || placard !== null) return;
      // Snapshot the live sim into saveRef + the auto-save slot so
      // the menu's slot writes capture this exact moment.
      saveCurrent();
      setSlotSaves(listSlotSaves());
      setSaveMenuOpen(true);
    };
    window.addEventListener("keydown", onSaveKey);
    return () => window.removeEventListener("keydown", onSaveKey);
  }, [
    saveMenuOpen,
    lockEncounter,
    chestEncounter,
    combat,
    questOffer,
    partyScreenOpen,
    questLogOpen,
    helpTipsOpen,
    logOpen,
    journalOpen,
    loreReading,
    noticeBoard,
    campReport,
    counterShopId,
    npcDialogId,
    giverChatter,
    placard,
    saveCurrent,
  ]);

  // Phaser mount. Runs whenever we have a fresh catalog ready.
  useEffect(() => {
    if (state.kind !== "ok" || !state.catalog || !state.save) return;
    if (!containerRef.current) return;
    const { catalog, save } = state;

    let cancelled = false;
    let game: import("phaser").Game | null = null;
    let sim: MapSimulation | null = null;
    let resizeObserver: ResizeObserver | null = null;
    // Touch: browser toolbars showing / hiding → re-fit the canvas.
    // (Only fires when the touch UI is on; see PlayViewport.tsx.)
    const stopViewportRefresh = refreshOnViewportChange(() => game);

    (async () => {
      const Phaser = await import("phaser");
      if (cancelled || !containerRef.current) return;
      installHiDpiText(Phaser);

      // Collect every sprite key the cells, party, monsters, and
      // dropped items need. Item icons resolve to `item/<icon>.png`
      // and are queued separately so cells with the `item` field
      // can paint their overlay sprite (sword, potion, scroll, etc.)
      // on top of the floor tile.
      const spriteKeys = new Set<string>();
      // Dungeon floors share a baseline set of sprites the prototype
      // table touches even when a given cell didn't get them assigned
      // (chests, locked doors, torches). Preload them up front so a
      // mid-game floor transition doesn't blink missing tiles.
      if (dungeonStateRef.current) {
        const paletteSprites = new Map<string, string>();
        for (const t of catalog.palette) {
          if (t.id && t.sprite) paletteSprites.set(t.id, t.sprite);
        }
        for (const key of dungeonSpriteKeys(paletteSprites)) spriteKeys.add(key);
      }
      for (const row of catalog.map.grid) {
        for (const cell of row) {
          if (cell.sprite) spriteKeys.add(cell.sprite);
          const bg = (cell as { background_sprite?: string }).background_sprite;
          if (bg) spriteKeys.add(bg);
        }
      }
      // Also preload every palette tile's sprite. The grid walk above
      // only sees sprites the authored map already uses, but quest
      // tile_add rewards (applied on turn-in via `setCellSprite`) can
      // swap cells to ANY palette tile id — including ones nowhere
      // on the current grid. Without this, the post-quest swap would
      // hit `textures.exists` false and silently no-op. Palette is
      // small (~tens of entries) so the over-preload cost is fine.
      for (const tile of catalog.palette) {
        if (tile.sprite) spriteKeys.add(tile.sprite);
      }
      if (save.party.avatar) spriteKeys.add(save.party.avatar);
      for (const m of catalog.monsters) {
        if (m.sprite) spriteKeys.add(m.sprite);
      }
      // The placed-encounter renderer keys textures off each
      // encounter's `monster_party_tile`. Most of those happen to
      // match a monster's `sprite` path (and so they'd be preloaded
      // by the loop above), but the two strings live in different
      // files and can drift — and dungeon-generated encounter refs
      // synthesise their tile from `DungeonMonster.name`, which is
      // an `enc.monsterPartyTile` value rather than a monsters.json
      // entry. Without this loop, a dungeon's quest-target rat
      // would have its sprite resolved to a key the preload never
      // queued, and diffSprites would fall back to PARTY_MARKER_TEX
      // (the green hollow box).
      for (const e of catalog.encounters) {
        if (e.monster_party_tile) spriteKeys.add(e.monster_party_tile);
      }
      // Dungeon-specific defense: every placed DungeonMonster's
      // `name` (which is the encounter's lead sprite path, despite
      // the field's misleading docstring) gets queued too. The
      // catalog.encounters loop above already covers the catalog
      // entries that arrived through buildDungeonCatalog this
      // render, but a persisted dungeon hydrated from save could
      // carry monsters whose synthetic encounter ref hasn't been
      // built yet at the time preload runs — better to load any
      // sprite path the level might reference than to render a
      // green placeholder.
      const dungeonNow = dungeonStateRef.current;
      if (dungeonNow) {
        const lvl = dungeonNow.levels[dungeonNow.floorIdx];
        if (lvl) {
          for (const m of lvl.monsters) {
            if (typeof m.name === "string" && m.name.length > 0) {
              spriteKeys.add(m.name);
            }
            for (const id of m.encounterNames ?? []) {
              // Roster monster ids — resolve to their sprite paths
              // off catalog.monsters and queue those too so combat
              // can paint them without going dark for a frame.
              const sp = catalog.monsters.find((cm) => cm.id === id)?.sprite;
              if (sp) spriteKeys.add(sp);
            }
          }
        }
      }
      // Item-icon resolution: id → icon. Authors set `cell.item`
      // to an item id; the catalog says which icon sprite to draw.
      const itemsById = new Map<string, PlayItem>();
      for (const it of catalog.items) itemsById.set(it.id, it);
      const itemIconKeys = new Set<string>();
      for (const row of catalog.map.grid) {
        for (const cell of row) {
          const itemId = cell.item;
          if (typeof itemId !== "string" || !itemId) continue;
          const item = itemsById.get(itemId);
          const icon = item?.icon;
          if (!icon) continue;
          itemIconKeys.add(`item/${icon}.png`);
        }
      }
      // Retrieve-step items aren't in the grid yet (the placement pass
      // runs in create() AFTER preload), so the authored-item walk
      // above misses them. Pre-resolve icons here so the preloader
      // has them ready when (a) the create() pass stamps cells for
      // already-accepted retrieve steps, or (b) a quest accepted
      // mid-play places its item via the bridge — both paths gate on
      // `this.textures.exists(tex)` and silently skip when the
      // texture wasn't preloaded. We walk EVERY quest's retrieve
      // steps targeting this map (not just accepted-but-unfinished
      // ones) so a future accept doesn't blink an invisible item.
      // Item icons are small PNGs; the over-preload cost is minimal.
      //
      // Parse the quest defs FRESH from catalog.quests rather than
      // relying on `questDefsRef.current`: the ref is only populated
      // later in create() by mountSim(), so on the very first scene
      // mount of a session (or a hard reload mid-dungeon) the ref is
      // still its initial empty array and every retrieve step gets
      // silently skipped — which is the bug that made authored
      // quest items vanish on level 4. parseQuestsFile is idempotent
      // and inexpensive enough to run twice per scene mount.
      const questDefsForPreload = placeDungeonItems(parseQuestsFile({ quests: catalog.quests }), catalog.map);
      for (const def of questDefsForPreload) {
        for (const step of def.steps) {
          if (step.kind !== "retrieve") continue;
          if (step.mapId !== catalog.map.id) continue;
          if (!step.itemId) continue;
          const icon = itemsById.get(step.itemId)?.icon;
          if (!icon) continue;
          itemIconKeys.add(`item/${icon}.png`);
        }
      }
      for (const key of itemIconKeys) spriteKeys.add(key);
      // NPC catalog + sprite preload. Cells whose `npc` field resolves
      // to a record with a `sprite` get an overlay Image painted on
      // top of their floor sprite. Identity (id, name) carries
      // through to the npc_encountered event for future dialog
      // overlays — today the play side just logs that the event
      // fired, but the visual placement is what this slice surfaces.
      const npcsById = new Map<string, PlayNpc>();
      for (const npc of catalog.npcs) npcsById.set(npc.id, npc);
      for (const row of catalog.map.grid) {
        for (const cell of row) {
          const npcId = (cell as { npc?: string }).npc;
          if (typeof npcId !== "string" || !npcId) continue;
          const npcSprite = npcsById.get(npcId)?.sprite;
          if (npcSprite) spriteKeys.add(npcSprite);
        }
      }
      // People an adventure may bring here while the party is on the map.
      for (const q of catalog.quests as unknown as Array<{ steps?: Array<Record<string, unknown>> }>) {
        for (const s of q.steps ?? []) {
          const npcSprite = spotOf(s)?.map === catalog.map.id ? npcsById.get(String(s.npc_id))?.sprite : undefined;
          if (npcSprite) spriteKeys.add(npcSprite);
        }
      }
      // Boats are overlays drawn on top of the water they float on,
      // so boarding / leaving a boat never repaints a map cell (a
      // river piece stays a river piece). Preload every boat sprite:
      // boats moored on cells (`boat_sprite`), legacy boat tiles and
      // any boat-flagged palette tile (a saved game may have moved a
      // boat anywhere).
      for (const row of catalog.map.grid) {
        for (const cell of row) {
          if (cell.boat_sprite) spriteKeys.add(cell.boat_sprite);
        }
      }
      for (const t of catalog.palette as Array<{ boat?: unknown; sprite?: string }>) {
        if (t.boat && t.sprite) spriteKeys.add(t.sprite);
      }
      // Water sprite drawn UNDER a legacy boat tile (the boat tile
      // replaced the water cell). Picking the first water-tagged
      // palette tile mirrors the editor sim's heuristic so a
      // custom-art module's water sprite gets used.
      const waterSprite =
        catalog.palette.find((t) => isWaterCell(t as { water?: unknown; tag?: string }))
          ?.sprite ?? "";
      if (waterSprite) spriteKeys.add(waterSprite);
      // Lair markers — a cell whose `spawn` resolves to a Spawn with a
      // `sprite` shows that sprite over its tile (see lairOverlays).
      const lairSpriteById = new Map<string, string>();
      for (const sp of catalog.spawns) {
        const sprite = typeof sp.sprite === "string" ? sp.sprite.trim() : "";
        if (sprite && sprite.includes("/")) lairSpriteById.set(sp.id, sprite);
      }
      for (const row of catalog.map.grid) {
        for (const cell of row) {
          const lair = cell.spawn ? lairSpriteById.get(cell.spawn) : undefined;
          if (lair) spriteKeys.add(lair);
        }
      }

      // Viewport: a fixed 4:3 window matching the v1 web game's
      // 960×720 canvas. The Phaser canvas always renders at this
      // internal resolution — independent of the current map's
      // size — so crossing a link to a smaller map doesn't shrink
      // the play area. Scale.FIT (configured on the Game below)
      // scales the rendered output to whatever space the parent
      // container offers; tiles end up visually smaller on small
      // windows rather than the canvas clipping.
      //
      // For maps smaller than 30×22.5 tiles, the camera bounds set
      // up by WorldRenderer clamp scrolling to the map's actual
      // size — the canvas area outside the map just shows the
      // background color. Trade-off accepted to keep the play
      // framing consistent across map transitions.
      //
      // 960×720 at 32px tiles ≈ 30 × 22.5 visible tiles — enough
      // map context that the party never feels cramped, matching
      // the v1 game's framing.
      //
      // Edge-to-edge: the frame now takes the stage's shape instead of
      // a fixed 16:9 (see playFrameFor), and follows it as the window
      // resizes or enters / leaves fullscreen (ResizeObserver below).
      // These two are `let` for that reason — everything that lays out
      // against the view reads them live.
      const initialFrame = playFrameFor(containerRef.current) ?? {
        width: LOGICAL_WIDTH,
        height: LOGICAL_HEIGHT,
      };
      let PLAY_CANVAS_WIDTH = initialFrame.width;
      let PLAY_CANVAS_HEIGHT = initialFrame.height;
      const width = PLAY_CANVAS_WIDTH;
      const height = PLAY_CANVAS_HEIGHT;
      // Pixel extent of the current map — independent of the canvas
      // size now. Used below to set the camera's scroll bounds so the
      // player can't pan past the map's edge into background pixels.
      const mapPixelWidth = catalog.map.width * TILE_SIZE;
      const mapPixelHeight = catalog.map.height * TILE_SIZE;

      class PlayScene extends Phaser.Scene {
        world: WorldRenderer | null = null;
        /** World zoom on top of RENDER_SCALE — how physically big a
         *  tile is on screen. Normally "native" (NATIVE_TILE_CSS_PX per
         *  tile); while Z is held it drops so the whole map fits. */
        worldZoom = 1;
        /** True while Z is held (see setZoomOverview). */
        zoomOverview = false;
        /** Faint frame drawn around maps that fit the view; shown /
         *  hidden as world zoom changes what "fits" means. */
        mapFrame: Phaser.GameObjects.Rectangle | null = null;
        /** Cell-bound item overlays keyed "col,row". One per cell
         *  whose `item` field resolves to a known item with an icon.
         *  Rendered at depth 70 — above the floor, below particles
         *  (160) and the party / roamers (250+). Tinted in the
         *  WorldRenderer onRelight hook so a dropped item picks up
         *  the same shade as the floor beneath it. */
        itemOverlays: Map<string, Phaser.GameObjects.Image> = new Map();
        /** Cell-bound quest-giver overlays keyed "col,row". One per
         *  cell whose `quest` field resolves in the quest catalog to
         *  a giver sprite (unused now: givers are NPCs with their own overlay). Rendered at
         *  depth 80 — above item overlays (70), below particles
         *  (160) and party / roamers (250+). Tinted via the
         *  WorldRenderer onRelight hook so the giver dims into
         *  shadow on unlit cells just like other map sprites. */
        questOverlays: Map<string, Phaser.GameObjects.Image> = new Map();
        /** Cell-bound NPC overlays keyed "col,row". One per cell whose
         *  `npc` field resolves in the NPC catalog to a record with a
         *  `sprite`. Rendered at depth 75 — above items (70), below
         *  quest givers (80) and combat-fired overlays. Tinted via
         *  the WorldRenderer's relight hook so a person standing in
         *  shadow reads as shadowed. Mirrors the MapEditor's
         *  `npcOverlays` rendering for parity between author + play. */
        npcOverlays: Map<string, Phaser.GameObjects.Image> = new Map();
        addNpcOverlay(npcId: string, c: number, r: number) {
          const npc = npcsById.get(npcId);
          if (!npc?.sprite || !this.textures.exists(npc.sprite)) return;
          const img = this.add
            .image(c * TILE_SIZE + TILE_SIZE / 2, r * TILE_SIZE + TILE_SIZE / 2, npc.sprite)
            .setOrigin(0.5)
            .setDisplaySize(TILE_SIZE * 0.95, TILE_SIZE * 0.95)
            .setDepth(75);
          // "dance" NPCs sway in place for as long as the scene
          // lives; the tween only touches `angle`, so wander
          // slides / step-aside moves (which set x/y) still work.
          if (normalizeNpcBehavior(npc.behavior) === "dance") startNpcDance(this.tweens, img);
          this.npcOverlays.set(`${c},${r}`, img);
        }
        /** Lair markers keyed "col,row" — the Spawn's `sprite` drawn over
         *  each cell whose `spawn` id resolves to a Spawn that has one,
         *  so the player can see where a lair is. Depth 65: above the
         *  tile, below items (70) / NPCs (75) / quest givers (80).
         *  Removed when the lair is destroyed (live `spawn_destroyed`, or
         *  already destroyed in the save on mount). Unlike NPCs these are
         *  landmarks, so they stay drawn on remembered (fogged) cells. */
        lairOverlays: Map<string, Phaser.GameObjects.Image> = new Map();
        removeLairOverlay(key: string) {
          const img = this.lairOverlays.get(key);
          if (!img) return;
          img.destroy();
          this.lairOverlays.delete(key);
        }
        /** Loose (parked) boats, keyed "col,row". Each is an Image
         *  drawn ON TOP of the cell, like an NPC — the cell's own
         *  sprite (open water, a river piece) is never touched.
         *  setBoatPositions diffs this against the kernel's live
         *  boat list. */
        boatOverlays: Map<string, Phaser.GameObjects.Image> = new Map();
        /** Bridge-top overlays keyed "col,row". One per cell whose
         *  palette flag `boat_passable` is true (wooden footbridges,
         *  stone arches, etc.). The base cell still draws at depth 0
         *  (where the party sprite at depth 300 covers it when the
         *  party walks across — normal "I'm on the bridge" look).
         *  The overlay duplicates the cell's sprite at depth 350,
         *  ABOVE the party-boat sprite (300), so that when the party
         *  is sailing under the bridge the structure visually covers
         *  the boat. The overlay is HIDDEN while the party is on
         *  foot — otherwise it would also cover the party walking
         *  across — and SHOWN when the party boards a boat. Toggled
         *  by the same `setPartyBoatAt` bridge call that mounts /
         *  destroys `partyBoatSprite`. */
        bridgeOverlays: Map<string, Phaser.GameObjects.Image> = new Map();
        /** Single Image that follows the party while they're aboard.
         *  Depth 300 matches the party sprite — when this is visible
         *  the partySprite is hidden, so the boat visually IS the
         *  party. Bobs gently via a perpetual sin-wave tween. Null
         *  while the party is on land. */
        partyBoatSprite: Phaser.GameObjects.Image | null = null;
        /** Bottom log strip — a background bar pinned to the canvas
         *  bottom via scrollFactor 0. Mirrors v1's SceneLog. Painted
         *  during create() after the camera + sim are wired up. */
        logBar: Phaser.GameObjects.Rectangle | null = null;
        /** Time/date readout drawn over `logBar`. Refreshed by
         *  `update()` when `clockRef.current` rolls over. */
        logText: Phaser.GameObjects.Text | null = null;
        moonIcon: Phaser.GameObjects.Image | null = null;
        lastStartShown = 0;
        /** Last clock value the log text was painted with — lets
         *  `update()` skip the setText call on frames where the
         *  minute hasn't changed. */
        lastClockShown = 0;
        /** Camera-pan ("look around") state. Hold ⌘ (Cmd) / Ctrl and
         *  drag to scroll the camera around the map (clamped to its
         *  edges); releasing the drag eases the view back to the party.
         *  We use the modifier rather than Space because Space already
         *  waits a turn in place (see MapSimulation.handleKey). */
        panModifierHeld = false; // ⌘/Ctrl currently down (cursor hint)
        panDragging = false; // a modifier-drag is in progress
        panLastX = 0;
        panLastY = 0;
        constructor() {
          super("PlayScene");
        }
        preload() {
          // Published sprites only — the game ignores in-browser
          // pixel-editor drafts, same policy as the JSON catalogs in
          // loadCatalog. Draft art stays visible inside the editor
          // (palette thumbnails, canvas, sim mode) until published.
          for (const key of spriteKeys) {
            // Texture key stays the bare path (the renderer looks
            // textures up by it); only the URL routes — spriteUrl sends
            // a hosted module's custom uploads to the worker, stock to
            // the origin.
            this.load.image(key, spriteUrl(key));
          }
        }
        create() {
          // The new map is on screen — hide "Loading…".
          setBusy("map", false);
          this.worldZoom = this.effectiveWorldZoom();
          installWorldAndUiCameras(this, this.worldZoom);
          // FIT scaling changes how big the canvas is on screen when
          // the window resizes; re-derive the zoom so tiles stay at
          // their standard tile size (NATIVE_TILE_CSS_PX).
          //
          // The frame itself can also change shape (edge-to-edge play —
          // see playFrameFor), so the screen-fixed UI is re-laid out and
          // the camera re-centred against the new view every time.
          this.scale.on("resize", () => {
            this.layoutScreenUi();
            const z = this.effectiveWorldZoom();
            if (Math.abs(z - this.worldZoom) >= 1e-6) {
              this.worldZoom = z;
              this.cameras.main.setZoom(RENDER_SCALE * this.worldZoom);
            }
            this.mapFrame?.setVisible(this.mapFitsView());
            this.recenterCamera(true);
          });
          // Apply per-cell tile overrides from the save BEFORE
          // anything reads catalog.map.grid. Each entry is `{ col,
          // row, tileId }` — populated by the `rewards.tile_add`
          // handler on quest turn-in. Missing palette ids (or out-
          // of-bounds coords / empty tileId) skip silently so a
          // broken record never crashes a load.
          //
          // The grid is mutated in place (the renderer + sim both
          // capture it by reference, so subsequent createCells +
          // step pipeline reads see the post-override values).
          {
            // Fresh stash per mount — the pristine map only describes
            // THIS map's grid. Pressure-plate OFF presses read it to
            // restore the authored tile live (see pressurePlates.ts).
            pristineCellsRef.current = new Map();
            const overrides = save.maps[catalog.map.id]?.tileOverrides ?? [];
            for (const ov of overrides) {
              if (!ov.tileId) continue;
              if (!Number.isFinite(ov.col) || !Number.isFinite(ov.row)) {
                continue;
              }
              if (ov.row < 0 || ov.row >= catalog.map.height) continue;
              if (ov.col < 0 || ov.col >= catalog.map.width) continue;
              const source = catalog.palette.find((t) => t.id === ov.tileId);
              if (!source) continue;
              // Stash the authored cell before the first override
              // lands on it ("first stash wins" — later overrides on
              // the same cell must not overwrite the true original).
              const key = `${ov.col},${ov.row}`;
              if (!pristineCellsRef.current.has(key)) {
                pristineCellsRef.current.set(
                  key,
                  catalog.map.grid[ov.row][ov.col],
                );
              }
              catalog.map.grid[ov.row][ov.col] = {
                ...source,
              } as typeof catalog.map.grid[number][number];
            }
          }

          // Detect race-driven infravision once at boot.
          const racesById = new Map(catalog.races.map((r) => [r.id, r]));
          const charactersById = new Map(
            catalog.characters.map((c) => [c.id, c]),
          );
          const partyHasInfravision = save.party.roster.some((id) => {
            const c = charactersById.get(id);
            if (!c) return false;
            const r = racesById.get(c.race);
            if (!r) return false;
            return (r.abilities ?? []).includes("infravision");
          });

          // Seed the clock + lighting mode from the save BEFORE the
          // renderer mounts. Subsequent advances flow through the
          // bridge's `moved` listener (advance) and the renderer ref
          // (setLightingMode). Reading directly here avoids waiting
          // for React state to settle through to the scene closure.
          clockRef.current = save.clockMinutes;
          setClockMinutes(save.clockMinutes);
          startClockRef.current = save.startClockMinutes ?? save.clockMinutes;

          this.world = new WorldRenderer({
            scene: this,
            grid: catalog.map.grid,
            partyAvatar: save.party.avatar,
            partyAflame: () =>
              partyWieldsAflame(saveRef.current, catalogRef.current?.items),
            partyHasInfravision,
            // Drive the initial lighting from the saved clock —
            // day at noon, night past dusk, twilight in the
            // transition windows. Subsequent ticks update via
            // renderer.setLightingMode after each move.
            // Dungeons are dim by definition — every floor renders
            // in night mode so torches throw real light pools and
            // the rest stays in shadow. Authored map overrides
            // (`lighting: "darkness" | "twilight" | "day"` on the
            // Map record) take precedence over the clock so an
            // indoor map can stay perma-dark, a shrine perma-lit,
            // etc. The overworld with no override inherits the
            // saved clock as before.
            initialLightingMode: dungeonStateRef.current
              ? "night"
              : (mapForcedLightingMode(catalog.map) ??
                  lightingModeFromClock(save.clockMinutes)),
            initialInfravisionActive: !!save.party.infravision_active,
            // Exploration sight radius (module settings.sight_radius,
            // resolved up the extends chain). Drives how far each step
            // maps the surface into fog-of-war memory; absent modes
            // fall back to the engine's DEFAULT_SIGHT_RADIUS and the
            // party's torch range is folded in on top so a dark
            // dungeon still reveals its light pool. Shared between the
            // overworld and dungeon mounts (dungeon catalog inherits
            // this field via buildDungeonCatalog's spread).
            sightRadiusByMode: catalog.sightRadius,
            // Per-map fog-of-war toggle. Default on; a map authored
            // with `fog_of_war: false` (shops, small interiors) reveals
            // fully on entry. Dungeons keep fog (the field is absent on
            // the synthetic dungeon map, so this reads true). Lighting
            // is unaffected — only the explored / cloud gating.
            fogEnabled: catalog.map.fog_of_war !== false,
            // Per-band cover style (clouds by day, darkness by night,
            // etc.). Sanitised so hand-edited JSON can't break the
            // renderer; absent → cloud in every band (original look).
            fogStyleByMode: normalizeFogStyles(catalog.map.fog_style),
            // Tint + visibility for the PlayScene-managed overlays
            // (items, quest givers, NPCs). These are the "static"
            // layer above the cell sprites — distinct from the
            // WorldRenderer-managed roamer + placed-encounter
            // overlays which run their own visibility pass via
            // `tintOverlay` → `overlayVisibleAt` inside the
            // renderer.
            //
            // Visibility rule (matches `overlayVisibleAt`): show
            // only when the cell is currently in the party's vision
            // pool (lit brightness > 30 or infravision-red). Cells
            // in the *remembered* band — terrain the party has seen
            // before but isn't looking at right now — get the
            // grayscale tile treatment for the floor itself, but
            // entities standing there are hidden. The user can't
            // see a goblin or shopkeeper that's currently in a
            // corridor they walked past last turn — both because
            // it'd be a gameplay cheat (lets you spy on patrol
            // routes through the fog) and because it'd visibly
            // teleport between frames as the entity moves.
            //
            // Quest givers + items get the same gate even though
            // they're effectively stationary today: it'd be
            // jarring for the player to see a quest icon glowing
            // through a wall in a corridor they remember.
            //
            // Tint still applies when visible so a sword on a dim
            // corridor reads dim alongside the cell, and so any
            // overlay picks up infravision red when relevant.
            onRelight: (result) => {
              // Detect Traps: roll for traps that just came into view.
              refreshDetectedTrapsRef.current(result.currentlyVisible);
              const applyOverlayCellState = (
                img: Phaser.GameObjects.Image,
                key: string,
              ) => {
                const [cs, rs] = key.split(",");
                const c = Number(cs);
                const r = Number(rs);
                if (!overlayVisibleAt(result, c, r)) {
                  img.setVisible(false);
                  return;
                }
                img.setVisible(true);
                const t = tintForCell(result, c, r);
                if (t.mode === "clear") img.clearTint();
                else img.setTint(t.value);
              };
              for (const [key, img] of this.itemOverlays) {
                applyOverlayCellState(img, key);
              }
              for (const [key, img] of this.questOverlays) {
                applyOverlayCellState(img, key);
              }
              for (const [key, img] of this.npcOverlays) {
                applyOverlayCellState(img, key);
              }
              // Lair markers follow the terrain rule, not the
              // live-entity rule: hidden only under unexplored cover,
              // otherwise tinted like the cell (dim when remembered).
              // A scheduled lair outside its time-of-day / moon-phase
              // window is dormant and hidden outright — the werewolf
              // den simply isn't there until the full moon.
              const liveSim = simRef.current;
              for (const [key, img] of this.lairOverlays) {
                const [cs, rs] = key.split(",");
                const c = Number(cs);
                const r = Number(rs);
                const info = result.cells.get(key);
                if (info?.isUnexplored || liveSim?.isLairDormant(key)) {
                  img.setVisible(false);
                  continue;
                }
                img.setVisible(true);
                const t = tintForCell(result, c, r);
                if (t.mode === "clear") img.clearTint();
                else img.setTint(t.value);
              }
              for (const [key, img] of this.boatOverlays) {
                applyOverlayCellState(img, key);
              }
            },
          });
          rendererRef.current = this.world;
          this.world.ensureParticleTexture();
          this.world.createCells();
          this.world.createEmitters();

          // Fog-of-war seed — restore the previously-visited set
          // for this surface so the player walks back into a map
          // already-mapped instead of pitch black. Dungeons store
          // exploredTiles directly on the in-memory DungeonLevel
          // (which serialises through dungeonSession); overworld /
          // interior maps land it on `SavedMapState.visitedCells`.
          // Defensive defaults to empty set so a brand-new game or
          // legacy save reads as "no exploration yet" and rebuilds
          // organically.
          const dungeonForFog = dungeonStateRef.current;
          if (dungeonForFog) {
            const lvl = dungeonForFog.levels[dungeonForFog.floorIdx];
            const seeded = lvl?.exploredTiles ?? new Set<string>();
            this.world.setVisitedCells(seeded);
            mountedSurfaceRef.current =
              `dungeon:${dungeonForFog.dungeonId}:${dungeonForFog.floorIdx}`;
          } else {
            const persisted =
              save.maps?.[save.party.currentMapId]?.visitedCells ?? [];
            this.world.setVisitedCells(new Set(persisted));
            mountedSurfaceRef.current = `map:${save.party.currentMapId}`;
          }

          // Legacy boat tiles (`boat: true`) replaced the water cell
          // with the boat picture. Show water in the cell instead; the
          // boat itself is drawn as an overlay once the kernel reports
          // the boat positions (setBoatPositions).
          if (waterSprite && this.textures.exists(waterSprite)) {
            for (let r = 0; r < catalog.map.height; r++) {
              for (let c = 0; c < catalog.map.width; c++) {
                const cell = catalog.map.grid[r][c];
                if (cell.boat && !cell.boat_sprite && cell.sprite) {
                  this.world.setCellSprite(c, r, waterSprite);
                }
              }
            }
          }

          // Bridge-top overlays — paint a second copy of the bridge
          // sprite at depth 350 for every cell flagged `boat_passable`.
          // Hidden until the party boards a boat; the setPartyBoatAt
          // bridge call below flips them visible/invisible so a
          // walking party doesn't get covered while a sailing party
          // appears to pass under the bridge.
          for (let r = 0; r < catalog.map.height; r++) {
            for (let c = 0; c < catalog.map.width; c++) {
              const cell = catalog.map.grid[r][c];
              if (!cell.boat_passable) continue;
              const tex = cell.sprite;
              if (!tex || !this.textures.exists(tex)) continue;
              const img = this.add
                .image(c * TILE_SIZE, r * TILE_SIZE, tex)
                .setOrigin(0)
                .setDisplaySize(TILE_SIZE, TILE_SIZE)
                .setDepth(350)
                .setVisible(false);
              this.bridgeOverlays.set(`${c},${r}`, img);
            }
          }

          // Disarm traps the save says already fired on this map.
          // Authored overworld cells re-load ARMED from the map JSON
          // on every mount; this pass makes the one-shot semantics
          // stick across reloads / re-entry. Dungeon floors don't
          // need it — dungeonLevelToMap already honours the session's
          // per-level triggeredTraps.
          if (!dungeonStateRef.current) {
            const fired =
              save.maps[catalog.map.id]?.triggeredTraps ?? [];
            for (const key of fired) {
              const [c, r] = key.split(",").map(Number);
              if (!Number.isFinite(c) || !Number.isFinite(r)) continue;
              const cell = catalog.map.grid[r]?.[c] as
                | { trap?: boolean; trap_id?: string }
                | undefined;
              if (cell) {
                cell.trap = false;
                cell.trap_id = undefined;
              }
            }
          }
          // Seed the live-traps set from the freshly-mounted catalog
          // grid (post-disarm). Boolean traps and catalog `trap_id`
          // traps both count — Detect Traps marks either kind.
          // Refresh the detected-trap overlay so the player sees red
          // Xs on every armed trap if Detect Traps is currently
          // active (and an empty layer otherwise).
          liveTrapsRef.current = new Set();
          liveTrapIdsRef.current = new Map();
          for (let r = 0; r < catalog.map.height; r++) {
            for (let c = 0; c < catalog.map.width; c++) {
              const cell = catalog.map.grid[r][c] as
                | { trap?: boolean; trap_id?: string }
                | undefined;
              if (cell?.trap || cell?.trap_id) {
                liveTrapsRef.current.add(`${c},${r}`);
                liveTrapIdsRef.current.set(`${c},${r}`, cell.trap_id ?? null);
              }
            }
          }
          // Traps already spotted on an earlier visit stay spotted.
          {
            const dNow = dungeonStateRef.current;
            const known = dNow
              ? peekDungeonSession(dNow.instanceId)?.levels[dNow.floorIdx]
                  ?.detectedTraps
              : save.maps[catalog.map.id]?.detectedTraps;
            knownTrapsRef.current = new Set(
              [...(known ?? [])].filter((k) => liveTrapsRef.current.has(k)),
            );
          }
          trapsInViewRef.current = new Set();
          refreshDetectedTraps();
          // Seed the quest-relevance halo for this map. Quest givers
          // on the freshly-mounted grid glow immediately so the
          // player can spot them; kill-step / fetch-step targets glow
          // only for already-accepted quests carried over from a
          // prior save.
          refreshQuestGlow();

          // Retrieve-step item placement — drop each accepted-but-
          // unfinished retrieve step's item onto its target cell on
          // the current map BEFORE the item-overlay loop runs so the
          // loop below picks them up alongside authored items. The
          // matching map id check ignores dungeon floors etc. — only
          // steps whose `mapId` equals the current map place here.
          // Cells already carrying an authored item are left alone
          // (the authored value wins; the retrieve step will appear
          // unplaceable in that corner case, but the editor can warn
          // about that later).
          //
          // Parse the quest defs FRESH from catalog.quests instead of
          // reading `questDefsRef.current` — the ref isn't populated
          // until mountSim() runs later in this same create() pass,
          // so on the first scene mount of a session (or a hard
          // reload mid-dungeon) the ref's initial empty array
          // silently skipped every retrieve step. That left authored
          // quest items (e.g. the Dragon Heart Relic on Auric Ruins
          // L4) missing from their target cell. We also stamp the
          // ref here so any handler that fires between now and
          // mountSim() — including refreshRetrievePlacements — sees
          // the live defs.
          // Picked-item clears — apply BEFORE retrieve-step placement
          // (so an active retrieve step targeting a previously-picked
          // cell can re-populate it: its placement guards on
          // `cell.item` being empty, and we just made it so) and
          // BEFORE the overlay paint loop (so cleared cells don't
          // paint a stale sprite). The kernel re-applies the same
          // clears in its constructor for snapshot consistency, but
          // both passes here run before mount so they're needed at
          // the host level too.
          // A dungeon prisoner the party already freed is gone for good.
          {
            const dNowP = dungeonStateRef.current;
            const held = dNowP?.levels[dNowP.floorIdx]?.prisoner;
            if (
              dNowP && held &&
              (save.rescuedPrisoners ?? []).includes(`${dNowP.dungeonId}:${held.npc}`)
            ) {
              for (const row of catalog.map.grid) {
                for (const cell of row) {
                  if ((cell as { npc?: string }).npc === held.npc) {
                    (cell as { npc?: string }).npc = "";
                  }
                }
              }
            }
          }
          {
            // In a dungeon the picked set lives on the floor's
            // mutation state (per instance + floor), NOT in
            // save.maps — reading save.maps here found nothing, so
            // opened chests painted their overlay again while the
            // kernel (which does read the floor state) had already
            // emptied the cell: a chest picture you couldn't open.
            const dNow = dungeonStateRef.current;
            const picked: Iterable<string> = dNow
              ? (peekDungeonSession(dNow.instanceId)?.floors.get(dNow.floorIdx)
                  ?.pickedItemCells ?? [])
              : (save.maps[catalog.map.id]?.pickedItemCells ?? []);
            for (const key of picked) {
              const [cs, rs] = key.split(",");
              const c = Number(cs);
              const r = Number(rs);
              if (!Number.isFinite(c) || !Number.isFinite(r)) continue;
              if (r < 0 || r >= catalog.map.height) continue;
              if (c < 0 || c >= catalog.map.width) continue;
              const row = catalog.map.grid[r];
              if (!row) continue;
              const cell = row[c];
              if (!cell) continue;
              (cell as { item?: string }).item = "";
            }
          }

          {
            const acceptedSet = new Set(save.acceptedQuests ?? []);
            const turnedInSet = new Set(save.turnedInQuests ?? []);
            const questDefsForPlacement = withQuestGivers(
              placeDungeonItems(parseQuestsFile({ quests: catalog.quests }), catalog.map),
              catalog.allMaps,
              catalog.npcs,
            );
            questDefsRef.current = questDefsForPlacement;
            for (const def of questDefsForPlacement) {
              if (!acceptedSet.has(def.id)) continue;
              if (turnedInSet.has(def.id)) continue;
              // Place the retrieve item for any INCOMPLETE retrieve
              // step on this map — checked per-step-id so an
              // already-collected later step doesn't respawn its item
              // and a still-pending earlier step still gets one.
              for (let i = 0; i < def.steps.length; i++) {
                if (isStepDone(save, def, i)) continue;
                const step = def.steps[i];
                if (step.kind !== "retrieve") continue;
                if (step.mapId !== catalog.map.id) continue;
                if (!step.itemId) continue;
                const row = catalog.map.grid[step.row];
                if (!row) continue;
                const cell = row[step.col];
                if (!cell) continue;
                if (cell.item) continue; // don't trample authored items
                (cell as { item?: string }).item = step.itemId;
              }
            }
          }

          // Item overlays — one Image per cell whose `item` resolves
          // to a known icon. Authored via the editor's per-cell
          // `item` field (plus retrieve-step placements stamped just
          // above); the icon comes from items.json. Sized at 70% of
          // the tile so the floor underneath is still visible
          // (matches the "dropped on the floor" look from v1).
          for (let r = 0; r < catalog.map.height; r++) {
            for (let c = 0; c < catalog.map.width; c++) {
              const cell = catalog.map.grid[r][c];
              const itemId = cell.item;
              if (typeof itemId !== "string" || !itemId) continue;
              const item = itemsById.get(itemId);
              const icon = item?.icon;
              if (!icon) continue;
              const tex = `item/${icon}.png`;
              if (!this.textures.exists(tex)) continue;
              const img = this.add
                .image(
                  c * TILE_SIZE + TILE_SIZE / 2,
                  r * TILE_SIZE + TILE_SIZE / 2,
                  tex,
                )
                .setOrigin(0.5)
                .setDisplaySize(TILE_SIZE * 0.7, TILE_SIZE * 0.7)
                .setDepth(70);
              this.itemOverlays.set(`${c},${r}`, img);
            }
          }

          // Install the item-overlay bridge so PlayHost's React-side
          // code can place / remove items at runtime (a retrieve
          // quest accepted mid-play, a pickup completing a step).
          // Captures the scene + the items lookup in closure so the
          // helpers can build sprites with the same shape the boot
          // loop above does.
          {
            const sceneSelf = this;
            const mapRef = catalog.map;
            itemOverlayBridgeRef.current = {
              placeItem: (col, row, itemId) => {
                const r = mapRef.grid[row];
                if (!r) return;
                const cell = r[col];
                if (!cell) return;
                (cell as { item?: string }).item = itemId;
                const key = `${col},${row}`;
                if (sceneSelf.itemOverlays.has(key)) return;
                const item = itemsById.get(itemId);
                const icon = item?.icon;
                if (!icon) return;
                const tex = `item/${icon}.png`;
                if (!sceneSelf.textures.exists(tex)) return;
                const img = sceneSelf.add
                  .image(
                    col * TILE_SIZE + TILE_SIZE / 2,
                    row * TILE_SIZE + TILE_SIZE / 2,
                    tex,
                  )
                  .setOrigin(0.5)
                  .setDisplaySize(TILE_SIZE * 0.7, TILE_SIZE * 0.7)
                  .setDepth(70);
                sceneSelf.itemOverlays.set(key, img);
              },
              removeItem: (col, row) => {
                const r = mapRef.grid[row];
                if (r) {
                  const cell = r[col];
                  if (cell) (cell as { item?: string }).item = "";
                }
                const key = `${col},${row}`;
                const existing = sceneSelf.itemOverlays.get(key);
                if (existing) {
                  existing.destroy();
                  sceneSelf.itemOverlays.delete(key);
                }
              },
            };
          }

          // NPC overlays — one Image per cell whose `npc` field
          // resolves in the NPC catalog and carries a sprite. Drawn
          // at depth 75, slightly smaller than the cell (95%) so the
          // NPC reads as a person standing ON the tile rather than
          // a sprite that consumes the whole cell. Matches the
          // MapEditor render so authoring + play views agree.
          for (let r = 0; r < catalog.map.height; r++) {
            for (let c = 0; c < catalog.map.width; c++) {
              const npcId = (catalog.map.grid[r][c] as { npc?: string }).npc;
              if (typeof npcId === "string" && npcId) this.addNpcOverlay(npcId, c, r);
            }
          }

          // Lair markers — one Image per cell whose `spawn` resolves to
          // a Spawn with a sprite. Already-destroyed lairs are dropped
          // right after mountSim (the kernel owns that list).
          for (let r = 0; r < catalog.map.height; r++) {
            for (let c = 0; c < catalog.map.width; c++) {
              const spawnId = catalog.map.grid[r][c].spawn;
              if (typeof spawnId !== "string" || !spawnId) continue;
              const lair = lairSpriteById.get(spawnId);
              if (!lair || !this.textures.exists(lair)) continue;
              const img = this.add
                .image(
                  c * TILE_SIZE + TILE_SIZE / 2,
                  r * TILE_SIZE + TILE_SIZE / 2,
                  lair,
                )
                .setOrigin(0.5)
                .setDisplaySize(TILE_SIZE, TILE_SIZE)
                .setDepth(65);
              this.lairOverlays.set(`${c},${r}`, img);
            }
          }

          this.world.relight();
          this.mountSim();

          // Camera setup. We don't use Phaser's startFollow/setBounds
          // (its sub-viewport behaviour clamps a too-small map into the
          // top-left corner). Instead `recenterCamera` positions the
          // camera with independent per-axis rules every frame:
          //   - an axis the map FITS within is centered + locked, so
          //     the map sits in the middle of the play area rather than
          //     hugging a corner / the top;
          //   - an axis the map OVERFLOWS follows the party (eased),
          //     clamped to the map edges, with the bottom clamp leaving
          //     the log strip's headroom so the last row clears it.
          // This handles all four cases — fits both, overflows both,
          // and the two mixed (wide-short / tall-narrow) maps — with
          // one code path. roundPixels keeps the pixel-art sharp.
          // Per-axis camera framing (see `recenterCamera`). Each axis
          // is handled independently: an axis the map FITS within is
          // centered and locked; an axis the map OVERFLOWS follows the
          // party, clamped to the map edges. This is why a wide-but-
          // short overworld scrolls left/right yet sits vertically
          // centered between the top and the log strip — instead of
          // hugging the top with dead space above the log.
          this.cameras.main.setRoundPixels(true);
          this.recenterCamera(true);

          // ── Camera pan ("look around") ──────────────────────────
          // Hold ⌘ (Cmd) / Ctrl and drag the mouse to scroll the camera
          // around the map, clamped to its edges (an axis the map fits
          // within doesn't pan). We use the modifier — NOT Space —
          // because Space already waits a turn in place
          // (MapSimulation.handleKey). Releasing the drag lets update()'s
          // follow ease the view back to the party. ⌘/Ctrl keydown only
          // swaps the cursor to a grab hand as an affordance; the actual
          // pan is driven by a modifier-held pointer drag. Phaser
          // auto-removes these listeners on scene shutdown.
          const isPanModifier = (e: MouseEvent | null | undefined) =>
            !!(e && (e.metaKey || e.ctrlKey));
          const setPanCursor = () => {
            const canvas = this.game.canvas;
            if (!canvas) return;
            canvas.style.cursor = this.panDragging
              ? "grabbing"
              : this.panModifierHeld
                ? "grab"
                : "";
          };
          this.input.keyboard?.on("keydown", (e: KeyboardEvent) => {
            if (e.key === "Meta" || e.key === "Control") {
              this.panModifierHeld = true;
              setPanCursor();
            }
          });
          this.input.keyboard?.on("keyup", (e: KeyboardEvent) => {
            if (e.key === "Meta" || e.key === "Control") {
              this.panModifierHeld = false;
              setPanCursor();
            }
          });
          // Touch tap-to-walk: a short, still tap on the map (not the
          // log strip) walks the party to that tile. See startTapWalkRef.
          let tapDown: { x: number; y: number; t: number } | null = null;
          this.input.on("pointerdown", (p: Phaser.Input.Pointer) => {
            tapDown = touchUiRef.current ? { x: p.x, y: p.y, t: p.downTime } : null;
          });
          this.input.on("pointerup", (p: Phaser.Input.Pointer) => {
            const d = tapDown;
            tapDown = null;
            if (!d || !touchUiRef.current || overlaysOpenRef.current) return;
            if (Math.hypot(p.x - d.x, p.y - d.y) > 12 * RENDER_SCALE) return;
            if (p.upTime - d.t > 500) return;
            // Taps on the bottom log / clock strip aren't map taps.
            if (p.y > this.scale.height - PLAY_LOG_HEIGHT * RENDER_SCALE) return;
            const w = this.cameras.main.getWorldPoint(p.x, p.y);
            startTapWalkRef.current(
              Math.floor(w.x / TILE_SIZE),
              Math.floor(w.y / TILE_SIZE),
            );
          });
          this.input.on("pointerdown", (p: Phaser.Input.Pointer) => {
            if (!isPanModifier(p.event as MouseEvent)) return;
            this.panDragging = true;
            this.panLastX = p.x;
            this.panLastY = p.y;
            (p.event as Event | undefined)?.preventDefault?.();
            setPanCursor();
          });
          this.input.on("pointermove", (p: Phaser.Input.Pointer) => {
            // Re-sync the modifier flag from the live pointer event so a
            // missed keyup (e.g. ⌘+Tab away and back) can't strand the
            // camera in "held" mode — moving the mouse corrects it and
            // resumes the follow.
            const held = isPanModifier(p.event as MouseEvent);
            if (held !== this.panModifierHeld) {
              this.panModifierHeld = held;
              setPanCursor();
            }
            if (!this.panDragging) return;
            const cam = this.cameras.main;
            // Grab/hand pan: dragging the world right scrolls the view
            // left so the map tracks the cursor.
            const next = this.clampPan(
              cam.scrollX - (p.x - this.panLastX) / cam.zoom,
              cam.scrollY - (p.y - this.panLastY) / cam.zoom,
            );
            cam.setScroll(Math.round(next.x), Math.round(next.y));
            this.panLastX = p.x;
            this.panLastY = p.y;
          });
          const endPanDrag = () => {
            this.panDragging = false;
            setPanCursor();
          };
          this.input.on("pointerup", endPanDrag);
          this.input.on("pointerupoutside", endPanDrag);

          // Frame the map when it fits the play area on BOTH axes, so a
          // small centered scene reads as intentional rather than
          // floating in the void: a faint panel just outside the map's
          // edges, behind the tiles.
          {
            const pad = 10;
            this.mapFrame = this.add
              .rectangle(
                mapPixelWidth / 2,
                mapPixelHeight / 2,
                mapPixelWidth + pad * 2,
                mapPixelHeight + pad * 2,
                0x12121f,
                1,
              )
              // Below the map's black backdrop (-15) and background
              // cells (-10); only the padding ring shows.
              .setDepth(-20)
              .setStrokeStyle(2, 0x2a2a3a)
              .setVisible(this.mapFitsView());
          }

          // Hold Z to zoom out until the whole map fits; release to snap
          // back. The UI camera keeps the log strip / painted overlays
          // unchanged. Gated by overlaysOpenRef so Z pressed in combat
          // (this game stays mounted, hidden, underneath the battle) or
          // in a dialog doesn't touch the map's zoom. Key-repeat
          // keydowns while held are harmless (idempotent).
          this.input.keyboard?.on("keydown", (e: KeyboardEvent) => {
            if (e.key !== "z" && e.key !== "Z") return;
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            const t = e.target as HTMLElement | null;
            if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
            if (overlaysOpenRef.current) return;
            this.setZoomOverview(true);
          });
          // Release is never gated: letting go of Z must always end the
          // overview, even if a dialog opened while it was held.
          this.input.keyboard?.on("keyup", (e: KeyboardEvent) => {
            if (e.key !== "z" && e.key !== "Z") return;
            this.setZoomOverview(false);
          });
          // A Z released while the tab is unfocused never sends keyup.
          const endOverview = () => this.setZoomOverview(false);
          this.game.events.on(Phaser.Core.Events.BLUR, endOverview);
          this.events.once("shutdown", () => {
            this.game.events.off(Phaser.Core.Events.BLUR, endOverview);
          });

          // Install the bottom log strip — mirrors v1's
          // `installSceneLog`. The strip uses scrollFactor 0 so its
          // y is screen-relative (not world-relative): it stays put
          // even as the camera scrolls on big maps. Depth 1000 keeps
          // it above every world sprite.
          //
          // Position: flush against the map's bottom edge — `min` of
          // the canvas bottom (for maps tall enough to fill or exceed
          // the viewport, where the strip pins to the canvas bottom)
          // and the map's pixel height (for shorter maps, where the
          // strip rides up to sit right below the last row of tiles
          // rather than leaving a dead gap of canvas bg between the
          // map and the log).
          // Always pin the log / clock strip to the bottom of the
          // game screen. (It used to ride up to sit flush under short
          // maps, which left it floating mid-canvas with dead space
          // below — it now stays put at the canvas bottom for every
          // map.) scrollFactor 0 keeps it screen-relative.
          const logY = PLAY_CANVAS_HEIGHT - PLAY_LOG_HEIGHT;
          this.logBar = this.add
            .rectangle(
              0,
              logY,
              PLAY_CANVAS_WIDTH,
              PLAY_LOG_HEIGHT,
              0x161629,
              1,
            )
            .setOrigin(0, 0)
            .setScrollFactor(0)
            .setDepth(1000)
            .setStrokeStyle(1, 0x2a2a3a);
          this.logText = this.add
            .text(
              12,
              logY + 8,
              clockBarText(clockRef.current, startClockRef.current),
              {
                fontFamily: "monospace",
                fontSize: "13px",
                color: "#dcdcc8",
              },
            )
            .setScrollFactor(0)
            .setDepth(1001);
          this.lastClockShown = clockRef.current;
          this.lastStartShown = startClockRef.current;
          // Moon-phase icon just right of the day / time readout.
          ensureMoonTextures(this);
          this.moonIcon = this.add
            .image(0, 0, moonTextureKey(lunarPhaseIndex({ totalMinutes: clockRef.current })))
            .setDisplaySize(16, 16)
            .setOrigin(0, 0.5)
            .setScrollFactor(0)
            .setDepth(1001);
          this.placeMoonIcon();

          // Painted Help & Tips screen — first of the inspector
          // overlays to live inside Phaser. The host's `helpTipsOpen`
          // React state still drives open/close (so `overlaysOpenRef`
          // gating is unchanged), but the visible UI is painted into
          // this scene rather than a DOM modal layered on top. See
          // the PaintedHelpScreen module for the visual + lifecycle
          // contract. The instance is stashed on `helpScreenRef`
          // for the sync effect below to drive.
          helpScreenRef.current = new PaintedHelpScreen({
            scene: this,
            canvasWidth: PLAY_CANVAS_WIDTH,
            canvasHeight: PLAY_CANVAS_HEIGHT,
            soundtrack: Soundtrack,
            onClose: () => setHelpTipsOpen(false),
          });
          // Painted Quest Log — same family as the help screen.
          // Constructed alongside so the React→Phaser sync effect
          // below has somewhere to call into. The actual quest data
          // is handed in at `open()` time so the log always reads
          // the live save snapshot.
          questLogScreenRef.current = new PaintedQuestLog({
            scene: this,
            canvasWidth: PLAY_CANVAS_WIDTH,
            canvasHeight: PLAY_CANVAS_HEIGHT,
            onClose: () => setQuestLogOpen(false),
          });
        }

        /** Phaser update — runs every frame. We keep the log text
         *  in sync with the React-side `clockRef` (which advances
         *  per step via the sim's "moved" event handler). Guarded by
         *  `lastClockShown` so we only call setText when the minute
         *  actually rolled over — Text rebuilds are not free in
         *  Phaser, and the loop runs at ~60fps. */
        override update(): void {
          // Ease the camera toward its per-axis target every frame so
          // following (on overflow axes) stays smooth — UNLESS the
          // player is looking around: hold ⌘/Ctrl and the camera stays
          // put (so you can release the mouse mid-look without it
          // snapping back), and a drag in progress always holds too.
          // Releasing the modifier resumes the follow.
          if (!this.panModifierHeld && !this.panDragging) {
            this.recenterCamera(false);
          }
          if (!this.logText) return;
          if (
            clockRef.current !== this.lastClockShown ||
            startClockRef.current !== this.lastStartShown
          ) {
            this.lastClockShown = clockRef.current;
            this.lastStartShown = startClockRef.current;
            this.logText.setText(
              clockBarText(clockRef.current, startClockRef.current),
            );
            this.moonIcon?.setTexture(
              moonTextureKey(lunarPhaseIndex({ totalMinutes: clockRef.current })),
            );
            this.moonIcon?.setDisplaySize(16, 16);
            this.placeMoonIcon();
          }
        }

        /** Position the camera with independent per-axis rules:
         *   - an axis the map FITS within is centered (locked) — the
         *     map sits in the middle of the play area rather than
         *     hugging the top-left corner;
         *   - an axis the map OVERFLOWS follows the party, clamped to
         *     the map's edges so we never pan into background.
         *  The vertical fit is measured against the play area ABOVE the
         *  log strip, and overflow-follow leaves the log's headroom so
         *  the bottom row clears the strip. `instant` snaps (mount);
         *  otherwise we ease toward the target for smooth scrolling. */
        /** Re-pin the screen-fixed UI to the current frame size: the
         *  bottom log / clock strip spans the full width at the bottom
         *  edge, and the painted Help / Quest Log screens centre on the
         *  new frame the next time they open. */
        /** Sit the moon icon just right of the clock text, centred
         *  on the bar. */
        placeMoonIcon(): void {
          if (!this.logText || !this.moonIcon) return;
          this.moonIcon.setPosition(
            this.logText.x + this.logText.width + 12,
            PLAY_CANVAS_HEIGHT - PLAY_LOG_HEIGHT / 2,
          );
        }

        layoutScreenUi(): void {
          const logY = PLAY_CANVAS_HEIGHT - PLAY_LOG_HEIGHT;
          this.logBar?.setPosition(0, logY).setSize(PLAY_CANVAS_WIDTH, PLAY_LOG_HEIGHT);
          this.logText?.setY(logY + 8);
          this.placeMoonIcon();
          helpScreenRef.current?.setCanvasSize(PLAY_CANVAS_WIDTH, PLAY_CANVAS_HEIGHT);
          questLogScreenRef.current?.setCanvasSize(PLAY_CANVAS_WIDTH, PLAY_CANVAS_HEIGHT);
        }

        /** Visible world area in logical px at the current world zoom
         *  (the log strip's band excluded from the height). */
        viewSize(): { viewW: number; usableH: number } {
          return {
            viewW: PLAY_CANVAS_WIDTH / this.worldZoom,
            usableH: (PLAY_CANVAS_HEIGHT - PLAY_LOG_HEIGHT) / this.worldZoom,
          };
        }

        mapFitsView(): boolean {
          const { viewW, usableH } = this.viewSize();
          return mapPixelWidth <= viewW && mapPixelHeight <= usableH;
        }

        /** World zoom for the current state: "native" (each tile shown
         *  at NATIVE_TILE_CSS_PX CSS px whatever size FIT gives the
         *  canvas), or — while Z is held — small enough that the whole
         *  map fits above the log strip (never zooming IN for a map
         *  that already fits). */
        effectiveWorldZoom(): number {
          const shown = this.scale.displaySize?.width ?? 0;
          // The canvas is display:none during combat, which gives FIT a
          // zero-size parent. Deriving a zoom from that measures the
          // tiles as tiny and the map comes back zoomed out — keep the
          // last good zoom until the canvas is visible again.
          if (!(shown > 0)) return this.worldZoom;
          const displayScale = shown / this.scale.width;
          const native = nativeWorldZoom(displayScale, TILE_SIZE);
          if (!this.zoomOverview) return native;
          const fit = Math.min(
            PLAY_CANVAS_WIDTH / mapPixelWidth,
            (PLAY_CANVAS_HEIGHT - PLAY_LOG_HEIGHT) / mapPixelHeight,
          );
          return Math.min(native, fit);
        }

        /** Enter / leave the hold-Z whole-map view. Snaps zoom + scroll. */
        setZoomOverview(on: boolean): void {
          if (this.zoomOverview === on) return;
          this.zoomOverview = on;
          this.applyWorldZoom();
        }

        /** Re-derive the world zoom and snap the camera to it. */
        applyWorldZoom(): void {
          this.worldZoom = this.effectiveWorldZoom();
          this.cameras.main.setZoom(RENDER_SCALE * this.worldZoom);
          this.mapFrame?.setVisible(this.mapFitsView());
          this.recenterCamera(true);
        }

        recenterCamera(instant: boolean): void {
          const cam = this.cameras.main;
          const sprite = this.world?.partySprite;
          const { viewW, usableH } = this.viewSize();
          const px = sprite ? sprite.x : mapPixelWidth / 2;
          const py = sprite ? sprite.y : mapPixelHeight / 2;
          const tx =
            mapPixelWidth <= viewW
              ? (mapPixelWidth - viewW) / 2
              : Math.min(Math.max(px - viewW / 2, 0), mapPixelWidth - viewW);
          const ty =
            mapPixelHeight <= usableH
              ? (mapPixelHeight - usableH) / 2
              : Math.min(
                  Math.max(py - usableH / 2, 0),
                  mapPixelHeight - usableH,
                );
          if (instant) {
            cam.setScroll(Math.round(tx), Math.round(ty));
            return;
          }
          // Ease, then snap when within a pixel so we don't jitter or
          // get stuck a pixel off the target once the party stops.
          const nx = Math.abs(tx - cam.scrollX) <= 1 ? tx : cam.scrollX + (tx - cam.scrollX) * 0.2;
          const ny = Math.abs(ty - cam.scrollY) <= 1 ? ty : cam.scrollY + (ty - cam.scrollY) * 0.2;
          cam.setScroll(Math.round(nx), Math.round(ny));
        }

        /** Clamp a desired camera scroll to the map's pannable range,
         *  reusing recenterCamera's per-axis rules: an axis the map
         *  FITS within stays locked to its centered value (no pan);
         *  an axis the map OVERFLOWS clamps to the map edges (leaving
         *  the log strip's headroom on the vertical axis). Used by the
         *  Space+drag look-around so the player can't scroll into the
         *  void beyond the map. */
        clampPan(x: number, y: number): { x: number; y: number } {
          const { viewW, usableH } = this.viewSize();
          const cx =
            mapPixelWidth <= viewW
              ? (mapPixelWidth - viewW) / 2
              : Math.min(Math.max(x, 0), mapPixelWidth - viewW);
          const cy =
            mapPixelHeight <= usableH
              ? (mapPixelHeight - usableH) / 2
              : Math.min(Math.max(y, 0), mapPixelHeight - usableH);
          return { x: cx, y: cy };
        }

        mountSim() {
          if (!this.world) return;
          const renderer = this.world;

          // Build the party shape the kernel expects from the save.
          const partyForSim: SimParty = {
            start_position: {
              map_id: save.party.currentMapId,
              col: save.party.col,
              row: save.party.row,
            },
            avatar: save.party.avatar,
            roster: [...save.party.roster],
            torch_steps: save.party.torch_steps,
            magic_light_steps: save.party.magic_light_steps ?? 0,
            repel_monsters_steps: save.party.repel_monsters_steps ?? 0,
            infravision_active: save.party.infravision_active,
            gold: save.party.gold,
            inventory: [...save.party.inventory],
          };

          // Per-map mutation seeds from the save — re-entering a
          // visited map remembers what the party did there.
          const mutations = save.maps[save.party.currentMapId];
          const initialUnlockedCells = mutations
            ? new Set(mutations.unlockedCells)
            : undefined;
          const initialDefeatedEncounters = mutations
            ? new Set(mutations.defeatedEncounters)
            : undefined;
          const initialDestroyedLairs = mutations
            ? new Set(mutations.destroyedLairs)
            : undefined;
          // Boat positions for this map — rehydrate the serialised
          // Record into a Map. When absent (legacy save or never-
          // visited map), the kernel falls back to scanning the
          // grid's `boat: true` cells, which matches a fresh boot.
          const initialBoatPositions = mutations?.boatPositions
            ? new Map(Object.entries(mutations.boatPositions))
            : undefined;
          // Picked-item cells — re-applied by the kernel during
          // construction so the freshly-loaded JSON catalog's items
          // don't respawn on a map re-entry / browser reload. Both
          // the regular walk-onto pickup path and the chest-Open
          // path feed this set; the host treats them uniformly here.
          const initialPickedItemCells = mutations?.pickedItemCells
            ? new Set(mutations.pickedItemCells)
            : undefined;

          // Ground tile for destroy-lair revert: grab the first
          // grass-tagged or first walkable palette entry.
          const groundPaletteEntry =
            catalog.palette.find((t) => t.tag === "grass") ??
            catalog.palette.find(
              (t) => t.walkable && !t.boat && !t.locked && !t.light_source,
            );
          const groundTile = groundPaletteEntry
            ? {
                id: groundPaletteEntry.id,
                sprite: groundPaletteEntry.sprite ?? "",
                walkable: !!groundPaletteEntry.walkable,
              }
            : undefined;

          const classNameById = new Map(
            catalog.classes.map((c) => [c.id, c.name]),
          );

          const bridge: SceneBridge = {
            setPartyAt: (c, r) => renderer.setPartyAt(c, r),
            clearParty: () => renderer.clearParty(),
            setPartyLight: (source) => renderer.setPartyLight(source),
            relight: () => renderer.relight(),
            // Float tile text over the destination cell briefly so
            // the player sees it without looking away. Implemented
            // as a transient label on the Phaser scene — fades out
            // after a beat. The scrolling log strip below captures
            // the same text durably via the `log` event.
            floatText: (col, row, text) => {
              const x = col * TILE_SIZE + TILE_SIZE / 2;
              const y = row * TILE_SIZE - 4;
              const label = this.add
                .text(x, y, text, {
                  fontFamily: "monospace",
                  fontSize: "12px",
                  color: "#f6efd6",
                  backgroundColor: "#0c0c14",
                  padding: { x: 4, y: 2 },
                })
                .setOrigin(0.5, 1)
                .setDepth(500);
              this.tweens.add({
                targets: label,
                alpha: { from: 1, to: 0 },
                y: { from: y, to: y - 12 },
                duration: 1800,
                onComplete: () => label.destroy(),
              });
            },
            // Boats render as overlays on top of the map, never by
            // repainting cells, mirroring the editor sim's pattern:
            //
            //   1. setBoatPositions — the kernel hands us the list of
            //      loose boats (cell + sprite). Each gets an Image on
            //      top of its cell; boats the party boarded lose theirs.
            //      The water / river tile underneath never changes.
            //   2. setPartyBoatAt — creates/destroys the
            //      `partyBoatSprite` overlay at the party's cell
            //      while aboard. Hides the partySprite so the boat
            //      visually IS the party. Idle bob via a perpetual
            //      sin-wave tween.
            setBoatPositions: (positions) => {
              const scene = this;
              const wanted = new Map(
                positions.map((p) => [`${p.col},${p.row}`, p.sprite]),
              );
              // Boats the party picked up (or that moved away).
              for (const [key, img] of scene.boatOverlays) {
                if (wanted.get(key) === img.texture.key) continue;
                img.destroy();
                scene.boatOverlays.delete(key);
              }
              // Boats parked / moored here. Drawn above the cell at
              // NPC depth so the water under them stays visible.
              for (const [key, sprite] of wanted) {
                if (scene.boatOverlays.has(key)) continue;
                if (!sprite || !scene.textures.exists(sprite)) continue;
                const [cs, rs] = key.split(",");
                const c = Number(cs);
                const r = Number(rs);
                // A boat tile painted mid-session (quest reward
                // tile_add) replaced the cell — show water under it.
                if (
                  renderer.getCellSprite(c, r) === sprite &&
                  waterSprite &&
                  scene.textures.exists(waterSprite)
                ) {
                  renderer.setCellSprite(c, r, waterSprite);
                }
                const img = scene.add
                  .image(
                    c * TILE_SIZE + TILE_SIZE / 2,
                    r * TILE_SIZE + TILE_SIZE / 2,
                    sprite,
                  )
                  .setOrigin(0.5)
                  .setDisplaySize(TILE_SIZE, TILE_SIZE)
                  .setDepth(74);
                scene.boatOverlays.set(key, img);
              }
              renderer.relight();
            },
            setPartyBoatAt: (col, row, visible, sprite) => {
              const scene = this;
              // Bridge-top overlay visibility tracks the boat. When
              // the party is sailing, the overlays paint above the
              // boat sprite so the structure visually covers the
              // vessel as it slides under. When the party is on
              // foot, the overlays are hidden so they don't paint
              // over the walking party sprite — the bridge cell's
              // base render at depth 0 is enough since the party
              // (depth 300) is already above the floor.
              const showBridgeTops = visible;
              for (const img of scene.bridgeOverlays.values()) {
                img.setVisible(showBridgeTops);
              }
              if (!visible) {
                if (scene.partyBoatSprite) {
                  scene.tweens.killTweensOf(scene.partyBoatSprite);
                  scene.partyBoatSprite.destroy();
                  scene.partyBoatSprite = null;
                }
                // Back on land — restore the party sprite.
                if (renderer.partySprite) {
                  renderer.partySprite.setVisible(true);
                }
                return;
              }
              // Pick a sprite: explicit arg (board) wins, then the
              // live boat sprite (sail), then bail.
              const resolved =
                sprite ?? scene.partyBoatSprite?.texture.key ?? "";
              if (!resolved || !scene.textures.exists(resolved)) return;
              if (!scene.partyBoatSprite) {
                scene.partyBoatSprite = scene.add
                  .image(
                    col * TILE_SIZE + TILE_SIZE / 2,
                    row * TILE_SIZE + TILE_SIZE / 2,
                    resolved,
                  )
                  .setOrigin(0.5)
                  .setDisplaySize(TILE_SIZE, TILE_SIZE)
                  // Same depth band as the party so the boat sits at
                  // the party's z when the party sprite is hidden.
                  .setDepth(300);
                // Idle bob — perpetual yoyo so the boat reads as
                // afloat even when the party is stationary.
                scene.tweens.add({
                  targets: scene.partyBoatSprite,
                  y: scene.partyBoatSprite.y - 2,
                  duration: 900,
                  yoyo: true,
                  repeat: -1,
                  ease: "Sine.easeInOut",
                });
              } else {
                const boat = scene.partyBoatSprite;
                scene.tweens.killTweensOf(boat);
                if (resolved && boat.texture.key !== resolved) {
                  swapTexture(boat, resolved);
                }
                const bx = col * TILE_SIZE + TILE_SIZE / 2;
                const by = row * TILE_SIZE + TILE_SIZE / 2;
                // Restart the perpetual idle bob from the destination
                // cell's centre. It has to be (re)started rather than
                // left running because the slide below tweens `y`, and
                // the bob tweens `y` too — one killTweensOf clears
                // both, so whichever motion runs last owns the axis.
                const startBob = () => {
                  scene.tweens.add({
                    targets: boat,
                    y: by - 2,
                    duration: 900,
                    yoyo: true,
                    repeat: -1,
                    ease: "Sine.easeInOut",
                  });
                };
                // Sail one cell → slide, matching the on-foot party.
                // Board / disembark / warp → snap, same teleport rule
                // WorldRenderer.slideTo applies. The <= 2px the bob
                // may have lifted the hull is well inside the margin.
                const step =
                  Math.abs(boat.x - bx) <= TILE_SIZE * 1.5 &&
                  Math.abs(boat.y - by) <= TILE_SIZE * 1.5;
                if (DEFAULT_MOVE_TWEEN_MS > 0 && step) {
                  scene.tweens.add({
                    targets: boat,
                    x: bx,
                    y: by,
                    duration: DEFAULT_MOVE_TWEEN_MS,
                    ease: "Linear",
                    onComplete: startBob,
                  });
                } else {
                  boat.setPosition(bx, by);
                  startBob();
                }
              }
              // Hide the on-foot party sprite while the boat is
              // visible — they're one entity from the player's POV.
              if (renderer.partySprite) {
                renderer.partySprite.setVisible(false);
              }
            },
            onKey: (handler) => {
              // Keys whose browser default would scroll the page —
              // arrows, space, page-up/down, home/end. Without
              // preventDefault, every arrow press here ALSO scrolls
              // the page by ~40px, which is why the header/log
              // strip kept marching off-screen as the party walked.
              // Capture as a string set (matches against e.key) so
              // we only suppress browser scroll for keys the world
              // sim actually cares about; typing into the date/time
              // header etc. still works because of the INPUT/TEXTAREA
              // guard below.
              const SCROLL_KEYS = new Set<string>([
                "ArrowUp",
                "ArrowDown",
                "ArrowLeft",
                "ArrowRight",
                " ",
                "Spacebar",
                "PageUp",
                "PageDown",
                "Home",
                "End",
              ]);
              // Keys that advance a turn — the four directions plus
              // the wait-in-place space. These are the ones gated on
              // the slide animation below; everything else (inventory,
              // map, camp, the number keys) passes through untouched
              // so the UI stays responsive while the party is walking.
              const TURN_KEYS = new Set<string>([
                "w",
                "W",
                "a",
                "A",
                "s",
                "S",
                "d",
                "D",
                "ArrowUp",
                "ArrowDown",
                "ArrowLeft",
                "ArrowRight",
                " ",
                "Spacebar",
              ]);
              const listener = (e: KeyboardEvent) => {
                const t = e.target as HTMLElement | null;
                if (
                  t &&
                  (t.tagName === "INPUT" ||
                    t.tagName === "TEXTAREA" ||
                    t.isContentEditable)
                ) {
                  return;
                }
                if (overlaysOpenRef.current) return;
                if (SCROLL_KEYS.has(e.key)) e.preventDefault();
                // Movement gate. The kernel commits a step the instant
                // it is asked, but the sprite needs MOVE_TWEEN_MS to
                // cover the tile. Holding an arrow key fires at the OS
                // auto-repeat rate — roughly 30 events a second — so
                // without this guard the party's real position would
                // run several tiles ahead of the sprite the player is
                // watching, and releasing the key would leave the
                // sprite skating to a stop well after input ended.
                //
                // Dropping the excess events (rather than queueing
                // them) is deliberate: auto-repeat keeps firing every
                // ~33ms, so the next accepted step lands within a
                // frame or two of the slide finishing and held-key
                // walking stays smooth. Queueing would instead bank
                // the overflow and keep walking after the key is up.
                if (TURN_KEYS.has(e.key) && renderer.isPartyMoving()) {
                  return;
                }
                handler(e.key);
              };
              window.addEventListener("keydown", listener);
              return () => window.removeEventListener("keydown", listener);
            },
            setRoamerPositions: (positions) =>
              renderer.setRoamerPositions(positions),
            setPlacedEncounterPositions: (positions) =>
              renderer.setPlacedEncounterPositions(positions),
            setSuppressedEncounterCells: () => {
              // Editor-side rendering nuance — placed-encounter cells
              // suppress their static glyph during sim. The play scene
              // has no static glyphs to suppress.
            },
            setCellSprite: (col, row, sprite) =>
              renderer.setCellSprite(col, row, sprite),
            setPartyInfravisionActive: (active) =>
              renderer.setPartyInfravisionActive(active),
            setDetectedTraps: (cells) =>
              renderer.setDetectedTraps(cells),
          };

          // While the party is inside a dungeon the per-floor
          // entry cell wins over the save's overworld coords —
          // those still point at the dungeon-entrance cell on the
          // overworld (where the party will return on exit) and
          // would land them off-grid otherwise. Floor mutations
          // come from the in-memory dungeon session so destroyed
          // lairs / picked locks / defeated encounters survive
          // floor transitions in both directions.
          const dungeonNow = dungeonStateRef.current;
          const dungeonMutations = dungeonNow
            ? getFloorMutations(
                getOrCreateDungeonSession(
                  // Sessions are keyed by the per-placement INSTANCE id,
                  // not the bare dungeon record id. Using `dungeonId`
                  // here looked up (and created) a different, empty
                  // session, so floor mutations written under the
                  // instance id — defeated encounters, picked locks —
                  // were lost on floor re-entry and monsters respawned.
                  // Match the write-back path (peekDungeonSession uses
                  // instanceId) and pass the record id through the
                  // 4th param so a fresh session still tags correctly.
                  dungeonNow.instanceId,
                  dungeonNow.seed,
                  () => dungeonNow.levels,
                  dungeonNow.dungeonId,
                ),
                dungeonNow.floorIdx,
              )
            : null;
          const startAt = dungeonNow
            ? dungeonNow.startAt
            : { col: save.party.col, row: save.party.row };

          // Quest setup — parse the catalog's quest records through
          // the v2 loader so the sim receives structured QuestDef[]s
          // (kind, encounterId, count, locationKind, mapId, dungeonId,
          // dungeonLevel). Bootstrap each quest's state from the save
          // so progress survives a reload:
          //
          //   - `acceptedQuests` → promote "available" to "active"
          //   - `questStepProgress[id] = N` → flip first N
          //     stepProgress[] entries to true; if that completes
          //     every step, promote "active" → "completed"
          //   - `turnedInQuests` → final promotion "completed" →
          //     "turned_in" so the handoff dialog stays silent and
          //     `claimQuestRewards` won't re-grant rewards
          //
          // The full QuestState shape isn't persisted; we
          // reconstruct it from these three fields. Step-kill
          // counters (`stepKills[i]`) intentionally reset on
          // reload because the save only carries the "next pending
          // step" index — partial progress within a multi-kill
          // step rounds DOWN on reload. Acceptable trade-off given
          // how many credits a single step typically takes.
          const questDefs = withQuestGivers(
            placeDungeonItems(parseQuestsFile({ quests: catalog.quests }), catalog.map),
            catalog.allMaps,
            catalog.npcs,
          );
          ensureQuestStates(questDefs, questStatesRef.current);
          const accepted = new Set(save.acceptedQuests ?? []);
          const turnedIn = new Set(save.turnedInQuests ?? []);
          for (const def of questDefs) {
            const qs = questStatesRef.current.get(def.id);
            if (!qs) continue;
            if (accepted.has(def.id) && qs.status === "available") {
              qs.status = "active";
            }
            // Restore per-step completion by stable step id (order-
            // independent). `completedStepIds` reads the authoritative
            // `questStepsDone` and falls back to deriving from the
            // legacy linear `questStepProgress` integer for old saves
            // that predate the per-step record — so an in-flight
            // sequential quest upgrades losslessly.
            const doneIds = completedStepIds(save, def);
            for (let i = 0; i < def.steps.length; i++) {
              if (doneIds.has(def.steps[i].id)) qs.stepProgress[i] = true;
            }
            // Seed the kernel's in-session kill counters from the
            // persisted per-step record so partial multi-kill
            // progress survives a remount: activeKillStepsAt then
            // spawns only the REMAINING copies, and the completion
            // placard fires on the true Nth kill instead of never.
            const savedKills = save.questStepKills?.[def.id];
            if (savedKills) {
              for (let i = 0; i < def.steps.length; i++) {
                const k = savedKills[def.steps[i].id];
                if (typeof k === "number" && k > 0) {
                  qs.stepKills[i] = Math.max(qs.stepKills[i] ?? 0, k);
                }
              }
            }
            if (
              questStepsDone(def, qs) &&
              qs.status === "active"
            ) {
              qs.status = "completed";
            }
            if (turnedIn.has(def.id) && qs.status === "completed") {
              qs.status = "turned_in";
            }
          }
          questDefsRef.current = questDefs;
          // Tell the sim where the party currently is so kill-step
          // matching knows which authored encounters belong on this
          // map/floor. Dungeon floors take precedence — when the
          // party is inside a dungeon, we ignore the overworld
          // mapId entirely.
          const currentLocation: CombatLocation = dungeonNow
            ? {
                kind: "dungeon",
                dungeonId: dungeonNow.dungeonId,
                // Steps count floors from 1.
                dungeonLevel: dungeonNow.floorIdx + 1,
              }
            : { kind: "map", mapId: save.party.currentMapId };

          sim = new MapSimulation({
            grid: catalog.map.grid as unknown as SimGrid,
            party: partyForSim,
            catalog: {
              characters: catalog.characters,
              races: catalog.races,
              effects: catalog.effects,
              characterClasses: catalog.classes,
              knockSpell: catalog.knockSpell,
              spawns: catalog.spawns,
              monsters: catalog.monsters,
              encounters: catalog.encounters,
              quests: catalog.quests,
              // Items catalog — the sim only reads is_chest +
              // contents (via SimItemRef) to route the bump pipeline
              // between chest_encountered and item_picked. The cast
              // narrows the host's richer PlayItem to the sim's
              // minimal shape; the extra fields are ignored.
              items: catalog.items,
              groundTile,
            },
            classNameById,
            bridge,
            startAt,
            initialUnlockedCells:
              dungeonMutations?.unlockedCells ?? initialUnlockedCells,
            initialDefeatedEncounters:
              dungeonMutations?.defeatedEncounters ??
              initialDefeatedEncounters,
            initialDestroyedLairs:
              dungeonMutations?.destroyedLairs ?? initialDestroyedLairs,
            initialAcceptedQuests: new Set(save.acceptedQuests ?? []),
            // Boats are an overworld concept. `mutations` here is the
            // overworld map's state (currentMapId stays the overworld
            // while in a dungeon), so its boatPositions would otherwise
            // drop the party's parked boats into the dungeon at matching
            // coords. Suppress in a dungeon → the kernel finds no
            // `boat: true` cells in the dungeon grid and renders none.
            initialBoatPositions: dungeonNow ? undefined : initialBoatPositions,
            // In a dungeon, opened-chest / collected-item state lives
            // on the floor mutation snapshot (keyed per instance+floor),
            // not the overworld map's pickedItemCells — so prefer it so
            // dungeon chests stay opened on floor re-entry.
            initialPickedItemCells:
              dungeonMutations?.pickedItemCells ?? initialPickedItemCells,
            initialOnBoat: save.party.onBoat,
            initialCurrentBoatSprite: save.party.currentBoatSprite,
            // Push-spell aura knobs from the repel_monsters effect
            // record — data-driven so a module can retune the aura
            // without a code change. Kernel defaults (3 / 1) apply
            // when the record or its params are absent.
            repelAura: (() => {
              const params = catalog.effects.find(
                (e) => e.id === "repel_monsters",
              )?.params as
                | { radius?: number; push_distance?: number }
                | null
                | undefined;
              return params &&
                (typeof params.radius === "number" ||
                  typeof params.push_distance === "number")
                ? {
                    radius:
                      typeof params.radius === "number" ? params.radius : 3,
                    distance:
                      typeof params.push_distance === "number"
                        ? params.push_distance
                        : 1,
                  }
                : undefined;
            })(),
            questDefs,
            questStates: questStatesRef.current,
            currentLocation,
            // Per-turn NPC / quest-giver wander — each wandering NPC
            // rolls NPC_WANDER_CHANCE per step to drift one cardinal
            // tile; "dance" / "still" NPCs stay on their cell. The
            // editor's sim mode shares its grid with the authoring
            // surface and intentionally leaves this off; the live
            // play scene wants the ambient motion so towns don't
            // feel static.
            enableNpcWander: true,
            // Live clock for time / moon-gated lairs (spawns with
            // active_time_of_day / active_moon_phases).
            getClockMinutes: () => clockRef.current,
            getItemLight: () =>
              partyItemLight(saveRef.current, catalogRef.current?.items),
            npcCanWander: (() => {
              const behaviorById = new Map<string, unknown>();
              for (const n of catalog.npcs) behaviorById.set(n.id, n.behavior);
              // A generated dungeon's people (a trader at their camp, a
              // prisoner in their cell) stay where they were placed.
              const dHere = dungeonStateRef.current;
              // So do an adventure's prisoners, and its people in a dungeon.
              const placed = new Set([
                ...Object.values(dHere?.levels[dHere.floorIdx]?.npcs ?? {}),
                ...[...catalog.places].filter(([, s]) => s.map === catalog.map.id && (s.captive || s.floor)).map(([id]) => id),
              ]);
              return (npcId: string) =>
                !placed.has(npcId) && npcBehaviorWanders(behaviorById.get(npcId));
            })(),
          });
          simRef.current = sim;
          // Lairs destroyed earlier in this save lose their marker.
          for (const key of sim.snapshot().destroyedLairs) {
            this.removeLairOverlay(key);
          }
          // The kernel's constructor relit before simRef was set, so
          // the lair pass couldn't see which lairs are dormant yet.
          // One more pass hides out-of-window lairs from the start.
          this.world?.relight();
          // Landing after a pit fall: the party drops in from above
          // with a thud, a burst of dust and a shake, then the fall
          // card says what happened.
          if (pendingLandingRef.current) {
            const at = pendingLandingRef.current;
            pendingLandingRef.current = null;
            const world = this.world;
            window.setTimeout(() => {
              try {
                Sfx.play("pit_land");
              } catch {
                /* audio not ready — skip */
              }
              try {
                const px = at.col * TILE_SIZE + TILE_SIZE / 2;
                const py = at.row * TILE_SIZE + TILE_SIZE / 2;
                const sprite = world.partySprite;
                if (sprite) {
                  const sy = sprite.scaleY;
                  sprite.setY(py - TILE_SIZE * 1.5).setScale(sprite.scaleX, sy * 1.2);
                  world.scene.tweens.add({
                    targets: sprite,
                    y: py,
                    scaleY: sy,
                    duration: 260,
                    ease: "Bounce.Out",
                  });
                }
                void radialBurst(world.scene, { x: px, y: py + 6 }, 0x8a7560, 0x5a4a3a, 40);
                screenShake(world.scene, 0.012, 320);
              } catch {
                /* scene disposed — skip */
              }
              window.setTimeout(() => {
                const card = pendingPitCardRef.current;
                pendingPitCardRef.current = null;
                setPitFalling(false);
                if (card) setPitFall(card);
              }, 700);
            }, 150);
          }
          // Quest travel rewards: the placard's Travel button routes
          // here. Registered now that the sim is live (cleared on
          // teardown), and any trip left pending in the save — e.g.
          // the player reloaded with the placard up — is re-raised.
          travelHandlerRef.current = travelTo;
          {
            const pt = saveRef.current?.pendingTravel;
            if (pt) setPendingTravel(pt);
          }
          // Automatic quest starts (`start_triggers`). Every mount is a
          // chance for one: `game_start` quests begin on the first
          // mount of a new game (or the first load after a module adds
          // one), and a change of overworld / town map reports
          // `leave_map` for the old map then `enter_map` for the new.
          // Entering a generated dungeon counts as leaving the map;
          // walking back out counts as entering it again. Only quests
          // still "available" can start, so re-firing on reload is
          // harmless. Effects are deferred a beat — the renderer and
          // item overlays aren't up yet at this point in the mount.
          {
            const run = runQuestTriggersRef.current;
            const curMap = dungeonNow ? null : save.party.currentMapId;
            const prevMap = lastTriggerMapRef.current;
            if (prevMap === undefined) {
              run({ kind: "game_start" }, { deferFx: true });
              // Catch-up for `quest_done`: a save made before a module
              // chained a quest after one already turned in still gets
              // the next stage on load. Already-started quests are
              // skipped, so this is a no-op otherwise.
              for (const qid of save.turnedInQuests ?? []) {
                run({ kind: "quest_done", questId: qid }, { deferFx: true });
              }
            }
            if (prevMap !== curMap) {
              if (prevMap) run({ kind: "leave_map", mapId: prevMap }, { deferFx: true });
              if (curMap) run({ kind: "enter_map", mapId: curMap }, { deferFx: true });
            }
            lastTriggerMapRef.current = curMap;
          }

          sim.subscribe((ev) => {
            if (ev.kind === "spawn_destroyed") {
              this.removeLairOverlay(`${ev.pos.col},${ev.pos.row}`);
            }
            if (ev.kind === "moved") {
              // A sticky "New Adventure" placard waits for the party to move.
              if (isStickyCelebration(celebrationHeadKindRef.current)) {
                setCelebrationMoveTick((t) => t + 1);
              }
              // First-move soundtrack kick. Browsers refuse
              // autoplay until the page has seen a user gesture,
              // so the setPlaylist call in the load effect can't
              // start playback on its own. The arrow-key press
              // that fires this `moved` event IS a gesture, which
              // means `Soundtrack.play()` here succeeds. It's
              // idempotent (no-ops when already playing) so calling
              // it every step is harmless.
              try {
                Soundtrack.play();
              } catch {
                // Silent — a missing audio element / unsupported
                // codec shouldn't break movement.
              }
              // Time of day advances per step. Recompute the
              // lighting mode whenever the clock crosses a band
              // boundary (day → twilight → night → twilight → day);
              // identity-stable mode strings mean setLightingMode
              // is a no-op when nothing changed.
              // Poison works on the map too: count down each poisoned
              // member's steps and bite every round's worth.
              tickMemberPoisonRef.current();
              // Log Events: count this move on the current map.
              if (!dungeonStateRef.current) {
                const tracker = logEventStepsRef.current;
                const curMapId = catalogRef.current?.map?.id ?? null;
                if (curMapId && tracker.mapId === curMapId) {
                  tracker.steps += 1;
                  fireLogEvents(curMapId, tracker.steps);
                }
              }
              const beforeMode = lightingModeFromClock(clockRef.current);
              const advanced = makeClock(clockRef.current);
              advanceClock(advanced, MINUTES_PER_STEP);
              clockRef.current = advanced.totalMinutes;
              setClockMinutes(advanced.totalMinutes);
              const afterMode = lightingModeFromClock(advanced.totalMinutes);
              // Map-level lighting override: when set on the
              // current catalog map (or implied by being in a
              // dungeon), the clock-driven band is ignored so the
              // authored ambiance stays locked. Otherwise the
              // renderer follows the clock as before.
              const mapOverride = mapForcedLightingMode(catalogRef.current?.map);
              if (
                afterMode !== beforeMode &&
                !dungeonStateRef.current &&
                !mapOverride
              ) {
                rendererRef.current?.setLightingMode(afterMode);
              }
              // Herbalism — Druid / Alchemist passively trickle in
              // potion reagents while walking foraging terrain
              // (grass, forest, …). Read the just-stepped-onto cell
              // and let the helper decide whether to roll AND what
              // to drop. The helper short-circuits when no
              // herbalist is alive or the tile isn't foragable, so
              // the cost on the hot step path is a Map lookup +
              // string check 99% of the time.
              try {
                const liveSave = saveRef.current;
                const cat = catalogRef.current;
                if (liveSave && cat) {
                  const cell = cat.map?.grid?.[ev.to.row]?.[ev.to.col];
                  const tileId =
                    typeof cell === "string"
                      ? cell
                      : (cell as { id?: string } | null | undefined)?.id ?? null;
                  const herb = herbalismOnStep(
                    liveSave,
                    cat.characters as ReadonlyArray<{
                      id: string;
                      name?: string;
                      class?: string;
                    }>,
                    cat.items as ReadonlyArray<{
                      id: string;
                      name?: string;
                      item_type?: string;
                      stackable?: boolean;
                      charges?: number;
                    }>,
                    cat.abilities,
                    tileId,
                  );
                  if (herb.found && herb.nextSave) {
                    // Commit the inventory mutation through the
                    // saveRef so the next reads see the new stash.
                    // Use the same mutate-and-mark pattern other
                    // per-step state changes use (no full setState
                    // / Phaser remount needed for inventory tweaks).
                    saveRef.current = herb.nextSave;
                    // Log line — subtle ("spots", not "FINDS!") so
                    // it reads as a flavour beat rather than a
                    // celebration moment. Matches the user's
                    // "subtle" brief on the cue.
                    const line = `${herb.found.finderName} spots a ${herb.found.itemName} in the brush.`;
                    setLogMessages((prev) => {
                      const next = [...prev, line];
                      return next.length > MAX_LOG
                        ? next.slice(next.length - MAX_LOG)
                        : next;
                    });
                    // Subtle Phaser cue on the party tile — small
                    // gold/green sparkle, no SFX (the user asked
                    // for subtle and reserved the celebration
                    // family for active abilities). Pixel coords
                    // come from the same TILE_SIZE math the rest
                    // of the burst sites use.
                    const r = rendererRef.current;
                    if (r?.scene) {
                      const x = ev.to.col * TILE_SIZE + TILE_SIZE / 2;
                      const y = ev.to.row * TILE_SIZE + TILE_SIZE / 2;
                      radialBurst(
                        r.scene,
                        { x, y },
                        0x9be8a0, // soft herb-green
                        0xffe580, // gold accent
                        20,
                      ).catch(() => undefined);
                    }
                  }
                }
              } catch {
                // Herbalism is a flavour passive — never let an
                // error in the find path crash the step handler.
              }
              // ── Pressure plates ──────────────────────────────────
              // Stepping onto a plate-attributed cell toggles its
              // target tile (same map or another map). The change is
              // persisted IMMEDIATELY as a tile override — it's a
              // permanent world mutation, not session state — and
              // applied live when the target is on this map (grid +
              // sprite + relight; the sim shares the grid reference
              // so walkability flips on the next step). A second
              // press removes the override, restoring the authored
              // tile. Dungeons are excluded — floors are procedural,
              // plates are an authored-map feature.
              try {
                const pSave = saveRef.current;
                const pCat = catalogRef.current;
                if (pSave && pCat?.map && !dungeonStateRef.current) {
                  const plate = readPressurePlate(
                    pCat.map.grid?.[ev.to.row]?.[ev.to.col],
                  );
                  if (plate) {
                    const result = togglePressurePlate(pSave, plate, {
                      liveMapId: pCat.map.id ?? null,
                      liveMap: pCat.map,
                      palette: pCat.palette ?? [],
                      renderer: rendererRef.current,
                      sim: simRef.current,
                      pristine: pristineCellsRef.current,
                    });
                    if (result.kind !== "invalid") {
                      saveRef.current = result.nextSave;
                      saveWorld(result.nextSave);
                      // Stone-grind cue — the slab shifts on both
                      // press and release. Same fire-and-forget
                      // guard as the other step SFX: audio must
                      // never break movement.
                      try {
                        Sfx.play("stone_slide");
                      } catch {
                        /* audio context not ready — skip */
                      }
                      const here = plate.map_id === pCat.map.id;
                      const line =
                        result.kind === "activated"
                          ? here
                            ? "Click — a plate sinks underfoot, and something shifts nearby."
                            : "Click — a plate sinks underfoot. Somewhere far away, something shifts."
                          : here
                            ? "Clack — the plate rises, and something shifts back into place."
                            : "Clack — the plate rises. Somewhere far away, something shifts back.";
                      setLogMessages((prev) => {
                        const next = [...prev, line];
                        return next.length > MAX_LOG
                          ? next.slice(next.length - MAX_LOG)
                          : next;
                      });
                    }
                  }
                }
              } catch {
                // A misauthored plate must never crash the step
                // pipeline — worst case the press just no-ops.
              }
              // Passive regen — restful maps (towns / taverns) trickle
              // HP/MP back into living members each step. No-op off
              // restful maps and in dungeons. (Waits heal too, via the
              // `waited` handler below.)
              tickPassiveRegen();
              // ── Discover-quest detection ─────────────────────────
              // A "discover" step credits when the party stands on its
              // (map_id, col, row). Unlike retrieve there's no item on
              // the tile — the destination itself is the objective —
              // and finishing the quest auto-turns-in IN PLACE (rewards
              // granted, no walk back to the giver). Dungeons are
              // excluded: discover targets a map_id.
              if (!dungeonStateRef.current) {
                const dSave = saveRef.current;
                const dMap = catalogRef.current?.map;
                if (dSave && dMap) {
                  const accepted = new Set(dSave.acceptedQuests ?? []);
                  const turnedIn = new Set(dSave.turnedInQuests ?? []);
                  let qId: string | null = null;
                  let sIdx = -1;
                  // Quests not taken yet: standing here counts for
                  // them too, quietly (questDoneEarly.ts).
                  for (const def of questDefsRef.current) {
                    if (accepted.has(def.id) || turnedIn.has(def.id)) continue;
                    def.steps.forEach((step, i) => {
                      if (
                        step.kind === "discover" && step.mapId === dMap.id &&
                        step.col === ev.to.col && step.row === ev.to.row
                      ) {
                        recordStepBeforeTakenRef.current(def, i);
                      }
                    });
                  }
                  for (const def of questDefsRef.current) {
                    if (qId) break;
                    if (!accepted.has(def.id)) continue;
                    if (turnedIn.has(def.id)) continue;
                    for (let i = 0; i < def.steps.length; i++) {
                      if (isStepDone(dSave, def, i)) continue;
                      const step = def.steps[i];
                      if (step.kind !== "discover") continue;
                      if (!step.mapId || step.mapId !== dMap.id) continue;
                      if (step.col !== ev.to.col) continue;
                      if (step.row !== ev.to.row) continue;
                      qId = def.id;
                      sIdx = i;
                      break;
                    }
                  }
                  if (qId && sIdx >= 0) {
                    const credit = creditQuestDiscover(
                      questDefsRef.current,
                      questStatesRef.current,
                      qId,
                      sIdx,
                    );
                    if (credit) {
                      let nextSave = saveRef.current ?? dSave;
                      const creditDef = questDefsRef.current.find(
                        (d) => d.id === qId,
                      );
                      const creditStepId = creditDef?.steps[sIdx]?.id;
                      if (creditDef && creditStepId) {
                        const res = markStepDone(
                          nextSave,
                          creditDef,
                          creditStepId,
                        );
                        nextSave = {
                          ...nextSave,
                          questStepProgress: res.questStepProgress,
                          questStepsDone: res.questStepsDone,
                        };
                      }
                      // Apply any step-scoped rewards (items / tile_add).
                      const applied = applyStepRewardsToSave(
                        nextSave,
                        credit.stepRewards,
                        {
                          catalog: catalogRef.current,
                          renderer: rendererRef.current,
                          sim: simRef.current,
                        },
                      );
                      nextSave = applied.nextSave;
                      saveWorld(nextSave);
                      saveRef.current = nextSave;
                      if (applied.hadTileAdds) refreshQuestGlow();
                      queueRewardTravelRef.current(applied.travel, qId);
                      if (credit.questCompleted) {
                        // Last step — auto turn-in in place unless the
                        // quest asks for a return to the giver. Reads
                        // the save we just committed.
                        if (!finishCompletedQuestRef.current(qId)) {
                          fireQuestCelebration({
                            kind: "step-final",
                            questId: qId,
                            subtitle: stepFinalSubtitle(
                              creditDef?.giverName,
                              applied.summary,
                            ),
                          });
                        }
                      } else {
                        // Mid-quest discover step — routine step placard.
                        const subtitle =
                          applied.summary && credit.step.name
                            ? `${credit.step.name} — ${applied.summary}`
                            : applied.summary || credit.step.name;
                        fireQuestCelebration({
                          kind: "step",
                          questId: qId,
                          subtitle,
                        });
                      }
                      // Echo any item grants / "Return Item" reclaims to
                      // the log strip so the player can re-read what
                      // changed once the placard fades — including the
                      // auto-turn-in case, where the quest-complete
                      // placard speaks to the quest rewards, not the
                      // step's own item changes.
                      if (applied.summary) {
                        setLogMessages((prev) => {
                          const line = `Step reward: ${applied.summary}.`;
                          const next = [...prev, line];
                          return next.length > MAX_LOG
                            ? next.slice(next.length - MAX_LOG)
                            : next;
                        });
                      }
                    }
                  }
                }
              }
              // Persist every step. Without this the save only
              // committed on link crossings + combat resolution +
              // Save & Quit — so closing the tab mid-walk reverted
              // the party to the last checkpoint on reload. Now
              // every step writes col/row/clock + the map's
              // mutation state to localStorage, and Return to Game
              // resumes at the cell the player was actually on.
              // localStorage writes are sync but the save blob is
              // a few KB; the cost is invisible at this scale.
              saveCurrent();
              // Refresh the detected-trap overlay so red Xs follow
              // the party — traps that were just out of light range
              // come into view, traps the party left behind fade
              // back into the dark. refreshDetectedTraps no-ops
              // immediately when Detect Traps isn't active, so the
              // call is cheap on every step.
              refreshDetectedTraps();
              return;
            }
            if (ev.kind === "waited") {
              // A turn passed in place (Space). Restful maps heal on a
              // wait exactly like a step, so the party can recover by
              // loitering in town. tickPassiveRegen persists the change;
              // no clock advance here (waiting doesn't move the world's
              // hour today — same as before this feature).
              tickPassiveRegen();
              return;
            }
            if (ev.kind === "log") {
              // Append to the scrolling message log. Capped to the
              // last MAX_LOG lines so the list stays cheap to
              // re-render. Same shape MapEditor's SimPanel uses.
              setLogMessages((prev) => {
                const next = [...prev, ev.message];
                return next.length > MAX_LOG
                  ? next.slice(next.length - MAX_LOG)
                  : next;
              });
              return;
            }
            if (ev.kind === "linked") {
              handleLinked(ev.link);
              return;
            }
            if (ev.kind === "place_encountered") {
              // Flagged link / dungeon tile — show a confirm placard
              // instead of crossing. Resolve the destination's display
              // info here (host owns the catalogs + save) and stash the
              // real transition so the placard's Confirm can run it.
              if (ev.placeKind === "link" && ev.stairs && dungeonStateRef.current) {
                // Generated-dungeon stairs — say which way they go and
                // where they lead, and only climb on confirm. Stay
                // leaves the party where it stood.
                const dNow = dungeonStateRef.current;
                const rec = catalog.dungeons.find((d) => d.id === dNow.dungeonId) as
                  | { name?: string }
                  | undefined;
                const text = stairsPlacardText({
                  stairs: ev.stairs,
                  linkMapId: ev.link.map_id,
                  dungeonName: rec?.name ?? dNow.dungeonId,
                  totalFloors: dNow.levels.length,
                  floorName: (i) => dNow.levels[i]?.name,
                  fromFloorIdx: dNow.floorIdx,
                  exitAppearance: dNow.levels[dNow.floorIdx]?.exitAppearance,
                });
                const link = ev.link;
                pendingPlaceActionRef.current = () => handleLinked(link);
                setPlacard({
                  placeKind: text.placeKind,
                  name: text.name,
                  description: text.description,
                  explored: true,
                  leavesArea: text.leavesArea,
                });
              } else if (ev.placeKind === "link") {
                const dest = catalog.allMaps.find(
                  (m) => m.id === ev.link.map_id,
                );
                const link = ev.link;
                pendingPlaceActionRef.current = () => handleLinked(link);
                setPlacard({
                  placeKind: "link",
                  name: dest?.name ?? ev.link.map_id,
                  description: dest?.description,
                  explored: !!saveRef.current?.maps?.[ev.link.map_id],
                  // Gold quest treatment when an active quest has an
                  // incomplete step on the destination map.
                  questTargets: questsTargetingPlace(
                    questDefsRef.current,
                    questStatesRef.current,
                    { placeKind: "link", mapId: ev.link.map_id },
                  ),
                });
              } else {
                const dest = catalog.dungeons.find(
                  (d) => d.id === ev.dungeonId,
                ) as { name?: string; description?: string } | undefined;
                const dungeonId = ev.dungeonId;
                const returnPos = ev.returnPos;
                const entrancePos = ev.pos;
                pendingPlaceActionRef.current = () =>
                  handleDungeonEntered(dungeonId, returnPos, entrancePos);
                // "Explored" reflects THIS entrance's instance, not
                // any other door into the same record.
                const instanceId = saveRef.current
                  ? dungeonInstanceKey({
                      dungeonId,
                      mapId: saveRef.current.party.currentMapId,
                      col: entrancePos.col,
                      row: entrancePos.row,
                    })
                  : dungeonId;
                // Map-level respawn: a long-cleared run reads as
                // reclaimed (and unexplored — it'll roll new halls).
                const respawn = saveRef.current
                  ? dungeonRespawnStatus({
                      save: saveRef.current,
                      instanceId,
                      mapRespawnDays:
                        catalogRef.current?.map?.dungeon_respawn_days,
                      nowMinutes: clockRef.current,
                    })
                  : ({ kind: "not-cleared" } as const);
                const reclaimed = respawn.kind === "reclaimed";
                setPlacard({
                  placeKind: "dungeon",
                  name: dest?.name ?? ev.dungeonId,
                  description: dest?.description,
                  explored:
                    !reclaimed && !!saveRef.current?.dungeons?.[instanceId],
                  // Same per-instance key checkDungeonClear records.
                  cleared:
                    !reclaimed &&
                    (saveRef.current?.party.clearedDungeons ?? []).includes(
                      instanceId,
                    ),
                  reclaimed,
                  // Reach / spelunking / dungeon-kill steps make the
                  // entrance quest-relevant, whatever the floor.
                  questTargets: questsTargetingPlace(
                    questDefsRef.current,
                    questStatesRef.current,
                    { placeKind: "dungeon", dungeonId },
                  ),
                });
              }
              return;
            }
            if (ev.kind === "trap_triggered") {
              // Catalog-driven trap resolution. The kernel disarmed
              // the cell and handed us the trap_id (null for legacy
              // boolean traps). We resolve the traps.json record and
              // roll it via resolveTrapOutcome — damage / status
              // effect / teleport, optional save roll — falling back
              // to v1's hardcoded 3+d6 when no record resolves (e.g.
              // a module without traps.json).
              const key = `${ev.pos.col},${ev.pos.row}`;
              const cat = catalogRef.current;
              const record = cat
                ? resolveTrapRecord(cat.traps ?? [], ev.trapId ?? null)
                : null;

              // Feedback first — fire-and-forget VFX/SFX so the
              // player gets immediate cues independent of how the
              // resolution below lands. The trap's FX (fx.json, picked
              // in the Trap editor; defaults by damage_type): darts and
              // flame jets fly in from the nearest wall. Teleport traps
              // play theirs once the landing spot is known (below).
              // No FX → the old burst coloured by damage_type.
              const r = rendererRef.current;
              const trapFx = getFxRecord(trapFxId(record));
              const trapPt = (col: number, row: number) => ({
                x: col * TILE_SIZE + TILE_SIZE / 2,
                y: row * TILE_SIZE + TILE_SIZE / 2,
              });
              if (trapFx) {
                if (r && record?.trap_type !== "teleport") {
                  try {
                    const o = trapFxOrigin(
                      cat?.map?.grid as never,
                      ev.pos.col,
                      ev.pos.row,
                    );
                    playTrapFx(r.scene, trapFx, trapPt(o.col, o.row), trapPt(ev.pos.col, ev.pos.row));
                  } catch {
                    /* scene disposed mid-step — skip */
                  }
                }
              } else {
                try {
                  Sfx.play("explosion");
                } catch {
                  /* audio context not ready — skip */
                }
              }
              if (r && !trapFx) {
                try {
                  const px = ev.pos.col * TILE_SIZE + TILE_SIZE / 2;
                  const py = ev.pos.row * TILE_SIZE + TILE_SIZE / 2;
                  const [main, accent] =
                    TRAP_VFX_BY_DAMAGE_TYPE[record?.damage_type ?? ""] ??
                    TRAP_VFX_DEFAULT;
                  void radialBurst(r.scene, { x: px, y: py }, main, accent, 64);
                  screenShake(r.scene, 0.008, 240);
                } catch {
                  /* scene disposed mid-step — skip */
                }
              }

              // One-shot bookkeeping: drop from the live set; persist
              // the disarm into the dungeon session (overworld maps
              // persist via save.maps[..].triggeredTraps below).
              liveTrapsRef.current.delete(key);
              knownTrapsRef.current.delete(key);
              trapsInViewRef.current.delete(key);
              const dStateNow = dungeonStateRef.current;
              if (dStateNow) {
                const session = peekDungeonSession(dStateNow.instanceId);
                session?.levels[dStateNow.floorIdx]?.triggeredTraps?.add(key);
              }

              const cur = saveRef.current;
              if (!cur) {
                refreshDetectedTraps();
                return;
              }

              // Alive victims, with ability scores for the save roll
              // (catalog character first, custom-character record as
              // fallback; missing scores roll at +0).
              const charsById = new Map(
                (cat?.characters ?? []).map((c) => [c.id, c]),
              );
              const victims: TrapVictim[] = [];
              cur.party.members.forEach((m, i) => {
                if (m.hp <= 0) return;
                const rec = (charsById.get(m.id) ??
                  (m.custom as Record<string, unknown> | null) ??
                  {}) as {
                  name?: string;
                  strength?: number;
                  dexterity?: number;
                  intelligence?: number;
                  wisdom?: number;
                  constitution?: number;
                };
                victims.push({
                  index: i,
                  id: m.id,
                  name: rec.name,
                  hp: m.hp,
                  stats: {
                    strength: rec.strength,
                    dexterity: rec.dexterity,
                    intelligence: rec.intelligence,
                    wisdom: rec.wisdom,
                    constitution: rec.constitution,
                  },
                });
              });

              // ── Resolve ──────────────────────────────────────────
              let lines: string[] = [];
              let outcome: TrapOutcome | null = null;
              let nextMembers = cur.party.members;
              let teleportTo: {
                map_id: string;
                col: number;
                row: number;
              } | null = null;
              if (record) {
                outcome = resolveTrapOutcome(record, victims);
                lines = outcome.lines;
                teleportTo = outcome.teleport;
                if (outcome.hits.length > 0) {
                  // Effect durations come from the effects catalog;
                  // unknown ids default to a short 3-turn affliction
                  // rather than dropping the hit.
                  const durById = new Map(
                    (cat?.effects ?? []).map((e) => [e.id, e.duration]),
                  );
                  const hitByIdx = new Map(
                    outcome.hits.map((h) => [h.index, h]),
                  );
                  nextMembers = cur.party.members.map((m, i) => {
                    const h = hitByIdx.get(i);
                    if (!h) return m;
                    let effects = m.effects;
                    if (h.effect && !effects.some((e) => e.id === h.effect)) {
                      const dur = durById.get(h.effect) ?? 3;
                      effects = [
                        ...effects,
                        {
                          id: h.effect,
                          // Poison counts down in map STEPS (one
                          // battle round = MAP_STEPS_PER_ROUND).
                          duration:
                            h.effect === "poisoned" && typeof dur === "number"
                              ? dur * MAP_STEPS_PER_ROUND
                              : dur,
                        },
                      ];
                    }
                    return {
                      ...m,
                      hp: Math.max(0, m.hp - h.damage),
                      effects,
                    };
                  });
                }
              } else if (victims.length > 0) {
                // Legacy fallback — no catalog record resolved.
                // v1's exact formula: 3 + d6 on one random member.
                const v =
                  victims[Math.floor(Math.random() * victims.length)];
                const damage = 3 + Math.floor(Math.random() * 6);
                nextMembers = cur.party.members.map((m, i) =>
                  i === v.index
                    ? { ...m, hp: Math.max(0, m.hp - damage) }
                    : m,
                );
                const after = Math.max(0, v.hp - damage);
                lines = [
                  `Trap! ${v.name || v.id} takes ${damage} damage (HP ${v.hp} → ${after}).`,
                  ...(after === 0 ? [`${v.name || v.id} is knocked out!`] : []),
                ];
                outcome = {
                  kind: "damage",
                  hits: [{ index: v.index, damage, saved: false, effect: null }],
                  teleport: null,
                  lines,
                };
              }

              // Teleport trap with no authored destination: pick a random
              // cell the party could walk to on THIS map (works on
              // dungeon floors too). Nowhere reachable → it fizzles.
              let randomDest: { col: number; row: number } | null = null;
              // On a generated dungeon floor an authored destination
              // can't be used (floors are built on the fly), so it
              // becomes a random jump on the floor instead.
              if (outcome?.kind === "teleport" && teleportTo && dStateNow) {
                outcome = { ...outcome, randomTeleport: true };
                teleportTo = null;
              }
              if (outcome?.randomTeleport) {
                randomDest = sim?.randomReachableCell() ?? null;
                if (!randomDest) {
                  const name = record?.name || record?.id || "The trap";
                  lines = [`${name} flickers, but there is nowhere to send the party.`];
                  outcome = { ...outcome, kind: "fizzle", randomTeleport: false, lines };
                }
              }

              // The trap card: what went off and who it hurt. Off for
              // now — traps report in the adventure log only (with the
              // trap's FX and sound). Flip SHOW_TRAP_CARD to bring the
              // dialog back.
              if (outcome && SHOW_TRAP_CARD) {
                const sprites = new Map(
                  (cat?.characters ?? []).map((c) => [c.id, c.sprite]),
                );
                const effectNames = new Map(
                  (cat?.effects ?? []).map((e) => [e.id, e.name]),
                );
                const memberById = new Map(cur.party.members.map((m) => [m.id, m]));
                setTrapReport(
                  trapCard(
                    record,
                    outcome,
                    cur.party.members,
                    nextMembers,
                    (id) => {
                      const m = memberById.get(id);
                      const custom = m?.custom as
                        | { name?: string; sprite?: string }
                        | null
                        | undefined;
                      return {
                        name: custom?.name ?? charsById.get(id)?.name,
                        sprite: custom?.sprite ?? sprites.get(id),
                      };
                    },
                    (id) => effectNames.get(id) ?? id.replace(/_/g, " "),
                  ),
                );
              }

              // ── Persist ──────────────────────────────────────────
              // Members + the overworld one-shot marker in a single
              // write. saveRef is mutated without setState (a state
              // push would remount Phaser mid-step); mapStateFrom-
              // Snapshot spreads the prior map state forward, so the
              // triggeredTraps list survives later checkpoints.
              let nextMaps = cur.maps;
              if (!dStateNow) {
                const mapId = cur.party.currentMapId;
                const prevMs = cur.maps[mapId] ?? {
                  unlockedCells: [],
                  defeatedEncounters: [],
                  destroyedLairs: [],
                };
                const fired = prevMs.triggeredTraps ?? [];
                if (!fired.includes(key)) {
                  nextMaps = {
                    ...cur.maps,
                    [mapId]: {
                      ...prevMs,
                      triggeredTraps: [...fired, key],
                    },
                  };
                }
              }
              const nextSave: WorldSave = {
                ...cur,
                party: { ...cur.party, members: nextMembers },
                maps: nextMaps,
              };
              saveRef.current = nextSave;
              saveWorld(nextSave);
              if (lines.length > 0) {
                setLogMessages((prev) => {
                  const next = [...prev, ...lines];
                  return next.length > MAX_LOG
                    ? next.slice(next.length - MAX_LOG)
                    : next;
                });
              }
              refreshDetectedTraps();

              // ── Teleport (last — may remount the scene) ──────────
              // Same-map targets shift the party in place via the
              // kernel; cross-map targets ride the link-traversal
              // path (save position + remount at the destination).
              // Authored destinations are overworld-only; the random
              // jump (no destination authored) works anywhere.
              if (randomDest) {
                const dest = randomDest;
                const rr = rendererRef.current;
                if (trapFx && rr) {
                  // The trap's FX from the plate to where the party lands.
                  try {
                    playTrapFx(rr.scene, trapFx, trapPt(ev.pos.col, ev.pos.row), trapPt(dest.col, dest.row));
                  } catch {
                    /* scene disposed mid-step — skip */
                  }
                } else {
                  try {
                    Sfx.play("teleport_blink");
                  } catch {
                    /* audio context not ready — skip */
                  }
                }
                sim?.teleport(dest.col, dest.row);
                if (rr && !trapFx) {
                  try {
                    const [main, accent] = TRAP_VFX_BY_DAMAGE_TYPE.magic;
                    void radialBurst(
                      rr.scene,
                      {
                        x: dest.col * TILE_SIZE + TILE_SIZE / 2,
                        y: dest.row * TILE_SIZE + TILE_SIZE / 2,
                      },
                      main,
                      accent,
                      56,
                    );
                  } catch {
                    /* scene disposed mid-step — skip */
                  }
                }
                if (!dStateNow) {
                  const snapNow = sim?.snapshot();
                  if (snapNow) {
                    const tpSave: WorldSave = {
                      ...nextSave,
                      party: {
                        ...nextSave.party,
                        col: snapNow.pos.col,
                        row: snapNow.pos.row,
                      },
                    };
                    saveRef.current = tpSave;
                    saveWorld(tpSave);
                  }
                }
              } else if (teleportTo && !dStateNow && cat) {
                if (teleportTo.map_id === cat.map.id) {
                  const rt = rendererRef.current;
                  if (trapFx && rt) {
                    try {
                      playTrapFx(rt.scene, trapFx, trapPt(ev.pos.col, ev.pos.row), trapPt(teleportTo.col, teleportTo.row));
                    } catch {
                      /* scene disposed mid-step — skip */
                    }
                  }
                  sim?.teleport(teleportTo.col, teleportTo.row);
                  // Mirror the new position into the save so a
                  // reload before the next checkpoint doesn't snap
                  // the party back onto the (now disarmed) plate.
                  const snapNow = sim?.snapshot();
                  if (snapNow) {
                    const tpSave: WorldSave = {
                      ...nextSave,
                      party: {
                        ...nextSave.party,
                        col: snapNow.pos.col,
                        row: snapNow.pos.row,
                      },
                    };
                    saveRef.current = tpSave;
                    saveWorld(tpSave);
                  }
                } else {
                  handleLinked({
                    map_id: teleportTo.map_id,
                    x: teleportTo.col,
                    y: teleportTo.row,
                  });
                }
              }
              return;
            }
            if (ev.kind === "item_picked") {
              // Party stepped onto a cell carrying an item. We
              // handle two cases:
              //
              //   1. Retrieve-quest item: matches an active retrieve
              //      step's (mapId, col, row, itemId) tuple. Credit
              //      the step, add the item to inventory, fire the
              //      celebration placard, and tear down the overlay
              //      sprite (the kernel cleared cell.item already).
              //
              //   2. Plain item drop: no matching quest step. Add
              //      to inventory + log so the player still picks
              //      it up, but no celebration.
              //
              // The kernel doesn't distinguish — it just signals.
              // PlayHost owns the meaning.
              const save = saveRef.current;
              const map = catalogRef.current?.map;
              if (!save || !map) return;
              const accepted = new Set(save.acceptedQuests ?? []);
              const turnedIn = new Set(save.turnedInQuests ?? []);
              let matchedQuestId: string | null = null;
              let matchedStepIdx = -1;
              for (const def of questDefsRef.current) {
                if (matchedQuestId) break;
                if (!accepted.has(def.id)) continue;
                if (turnedIn.has(def.id)) continue;
                for (let i = 0; i < def.steps.length; i++) {
                  if (isStepDone(save, def, i)) continue;
                  const step = def.steps[i];
                  if (step.kind !== "retrieve") continue;
                  if (step.mapId !== map.id) continue;
                  if (step.col !== ev.pos.col) continue;
                  if (step.row !== ev.pos.row) continue;
                  if (step.itemId !== ev.itemId) continue;
                  matchedQuestId = def.id;
                  matchedStepIdx = i;
                  break;
                }
              }
              // Add the picked item to the party inventory. We do
              // this whether or not it matched a quest — the item
              // catalog is the source of truth for stackability, so
              // a quest item that's also a stackable consumable
              // merges into the existing stack the same way reward
              // items do.
              const catalogItems = catalogRef.current?.items ?? [];
              const nextInventory = addToInventory(
                save.party.inventory.map((e) => ({ ...e })),
                ev.itemId,
                catalogItems,
                1,
              );
              let nextSave: WorldSave = {
                ...save,
                party: { ...save.party, inventory: nextInventory },
              };
              // Quest credit (if matched) — update QuestState and
              // save.questStepProgress in the same shape kill credit
              // uses, so the save mirror stays consistent and the
              // bootstrap pass on reload re-derives the right active
              // step. fireQuestCelebration fires a step placard with
              // the quest name + step name.
              let stepRewardsSummary = "";
              let autoFinishQuestId: string | null = null;
              if (matchedQuestId && matchedStepIdx >= 0) {
                const credit = creditQuestRetrieve(
                  questDefsRef.current,
                  questStatesRef.current,
                  matchedQuestId,
                  matchedStepIdx,
                );
                if (credit) {
                  // Record the retrieved step by its stable id in the
                  // order-independent map; the helper keeps the legacy
                  // linear integer derived.
                  const creditDef = questDefsRef.current.find(
                    (d) => d.id === matchedQuestId,
                  );
                  const creditStepId = creditDef?.steps[matchedStepIdx]?.id;
                  if (creditDef && creditStepId) {
                    const res = markStepDone(nextSave, creditDef, creditStepId);
                    nextSave = {
                      ...nextSave,
                      questStepProgress: res.questStepProgress,
                      questStepsDone: res.questStepsDone,
                    };
                  }
                  // Apply the step's rewards immediately — items
                  // merge into the inventory we already mutated for
                  // the pickup; tile_add ops paint into the live
                  // grid + save.maps overrides so a "bridge appears
                  // after fetching the keystone" scenario reads in
                  // the same frame as the pickup. Retrieve credits
                  // always carry `stepRewards` (single-shot
                  // completion → never null), so we can apply
                  // unconditionally.
                  const applied = applyStepRewardsToSave(
                    nextSave,
                    credit.stepRewards,
                    {
                      catalog: catalogRef.current,
                      renderer: rendererRef.current,
                      sim: simRef.current,
                    },
                  );
                  nextSave = applied.nextSave;
                  stepRewardsSummary = applied.summary;
                  if (applied.hadTileAdds) refreshQuestGlow();
                  // The pickup's save commits below; the persist
                  // effect re-stamps pendingTravel after it lands.
                  queueRewardTravelRef.current(applied.travel, matchedQuestId);
                  const def = questDefsRef.current.find(
                    (d) => d.id === matchedQuestId,
                  );
                  // Same final-step swap the kill-credit path does
                  // — if THIS pickup closed out the quest's last
                  // step, fire the louder "Goal Reached"
                  // placard with a "Return to {giver}" prompt
                  // instead of the routine step placard. Matches
                  // the player-facing model: both kill and
                  // retrieve credits feed the same step-progress
                  // bookkeeping, so they should both signal the
                  // hand-off the same way.
                  if (credit.questCompleted) {
                    if (def?.returnToGiver) {
                      fireQuestCelebration({
                        kind: "step-final",
                        questId: matchedQuestId,
                        subtitle: stepFinalSubtitle(
                          def?.giverName,
                          stepRewardsSummary,
                        ),
                      });
                    } else {
                      // Auto turn-in — deferred until the pickup's
                      // save is committed below (the grant builds on it).
                      autoFinishQuestId = matchedQuestId;
                    }
                  } else {
                    const subtitle = stepRewardsSummary
                      ? credit.step.name
                        ? `${credit.step.name} — ${stepRewardsSummary}`
                        : stepRewardsSummary
                      : credit.step.name;
                    fireQuestCelebration({
                      kind: "step",
                      questId: matchedQuestId,
                      subtitle,
                    });
                  }
                  // Mirror reward summary into the log strip so the
                  // player can re-read what they got once the
                  // placard fades.
                  if (stepRewardsSummary) {
                    setLogMessages((prev) => {
                      const line = `Step reward: ${stepRewardsSummary}.`;
                      const next = [...prev, line];
                      return next.length > MAX_LOG
                        ? next.slice(next.length - MAX_LOG)
                        : next;
                    });
                  }
                }
              }
              saveWorld(nextSave);
              saveRef.current = nextSave;
              if (autoFinishQuestId) {
                finishCompletedQuestRef.current(autoFinishQuestId);
              }
              {
                const def = catalogItems.find((i) => i.id === ev.itemId);
                const line = `Picked up ${def?.name ?? ev.itemId}.`;
                setLogMessages((prev) => {
                  const next = [...prev, line];
                  return next.length > MAX_LOG
                    ? next.slice(next.length - MAX_LOG)
                    : next;
                });
              }
              // Tear down the sprite overlay — kernel already
              // cleared cell.item but the Phaser Image is still
              // sitting on the cell until we destroy it.
              itemOverlayBridgeRef.current?.removeItem(ev.pos.col, ev.pos.row);
              // Pickup feedback for a PLAIN (non-quest) item: a quick
              // golden sparkle at the cell + a light chime so the
              // player notices the grab. Quest pickups already fire
              // their own celebration (placard + fanfare) above, so we
              // skip the extra cue there to avoid stacking sounds.
              if (!matchedQuestId) {
                const r = rendererRef.current;
                if (r?.scene) {
                  const x = ev.pos.col * TILE_SIZE + TILE_SIZE / 2;
                  const y = ev.pos.row * TILE_SIZE + TILE_SIZE / 2;
                  // Lifted above the party sprite (depth ~300) so the
                  // sparkle reads on top of the party on the cell.
                  itemPickup(r.scene, { x, y }, { depth: 305 });
                }
                Sfx.play("chirp");
              }
              // Refresh quest glow — the just-picked cell no longer
              // needs a halo, and any newly-active step might.
              refreshQuestGlow();
              return;
            }
            if (ev.kind === "lock_encountered") {
              setLockEncounter(ev.options);
              return;
            }
            if (ev.kind === "chest_encountered") {
              // Mount the Chest dialog. We don't pre-resolve the
              // contents here — the React render reads
              // `state.catalog.items` to look up the chest record
              // and pass its `contents` + display data to the
              // overlay. Keeps the event payload minimal.
              setChestEncounter({
                chestId: ev.chestId,
                pos: ev.pos,
                loot: ev.loot,
              });
              return;
            }
            if (ev.kind === "quest_encountered") {
              // The kernel re-fires every time the party bumps the
              // giver, so the dialog mode is computed here from the
              // current QuestState. The giver is the NPC standing on
              // the cell (ev.npcId); the quest record names no one.
              const qstate = questStatesRef.current.get(ev.questId);
              const giverNpc = ev.npcId
                ? catalog.npcs.find((n) => n.id === ev.npcId)
                : undefined;
              const giverName = giverNpc?.name ?? "Quest Giver";
              const giverSprite = giverNpc?.sprite;
              // No quest business to show: a giver NPC falls back to
              // their own dialog; a bare quest tile (older data) to a
              // generic line.
              const fallBack = (authored: string | undefined, generic: string) => {
                if (authored) {
                  setGiverChatter({ questId: ev.questId, name: giverName, sprite: giverSprite, text: authored });
                } else if (giverNpc && ev.npcId) {
                  sim?.talkToNpc(ev.npcId, ev.pos);
                } else {
                  setGiverChatter({ questId: ev.questId, name: giverName, sprite: giverSprite, text: generic });
                }
              };
              // Another quest sent the party to meet this giver: hear
              // them out first (meetFirst.ts), their own quest next.
              if (
                ev.npcId && sim && saveRef.current &&
                meetsGiverFirst(saveRef.current, questDefsRef.current, ev.npcId, ev.questId)
              ) {
                sim.talkToNpc(ev.npcId, ev.pos);
                return;
              }
              // A turn-in trip this quest granted and the player put
              // off ("Later") — talking to the giver offers it again.
              // (Mid-quest trips leave the giver's dialog alone; the
              // on-screen Travel button covers those.)
              {
                const pt = saveRef.current?.pendingTravel;
                if (
                  pt?.deferred &&
                  pt.questId === ev.questId &&
                  qstate?.status === "turned_in"
                ) {
                  setPendingTravel({ ...pt, deferred: false });
                  return;
                }
              }
              // "turned_in" → quest is done and rewards have been
              // handed off. The giver is just a person again.
              if (qstate?.status === "turned_in") {
                fallBack(
                  undefined,
                  "Good to see you again, friend. I won't forget what you did for me.",
                );
                return;
              }
              const def = questDefsRef.current.find((d) => d.id === ev.questId);
              // Not offered yet: a quest it `requires` isn't turned in.
              // The giver is just a person for now.
              if (
                def &&
                qstate?.status === "available" &&
                !questUnlocked(def, questStatesRef.current)
              ) {
                fallBack(
                  ev.quest.locked_dialog,
                  "Times are hard, friend. Perhaps I'll have work for you another day.",
                );
                return;
              }
              // First conversation pays the one-time "met someone" XP
              // — keyed to the NPC, so a giver is only met once however
              // they're talked to.
              if (giverNpc) {
                grantMeetXp(npcMeetKey(giverNpc.id), giverName, giverNpc.exploration_xp);
              } else {
                grantMeetXp(questGiverMeetKey(ev.questId), giverName, undefined);
              }
              // The party already did what this quest asks, before
              // taking it (freed the prisoner, killed the beast): the
              // giver says so and pays out when the dialog closes,
              // instead of offering finished work (questDoneEarly.ts).
              {
                const cur = saveRef.current;
                if (
                  def && qstate?.status === "available" && cur &&
                  doneBeforeTaken({ ...cur, metNpcs: cur.party.metNpcs, readLore: cur.party.readLore }, def)
                ) {
                  settleStepsDoneBeforeTakenRef.current(def);
                  const s2 = saveRef.current ?? cur;
                  const prevAccepted = s2.acceptedQuests ?? [];
                  if (!prevAccepted.includes(def.id)) {
                    const taken: WorldSave = { ...s2, acceptedQuests: [...prevAccepted, def.id] };
                    saveWorld(taken);
                    saveRef.current = taken;
                  }
                  sim?.markQuestAccepted(def.id);
                  qstate.stepProgress.fill(true);
                  qstate.status = "completed";
                  sim?.refreshQuestPlacements();
                  setLogMessages((prev) => {
                    const next = [...prev, `${giverName}: "${def.name}" is already done.`];
                    return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
                  });
                  setQuestOffer({
                    questId: ev.questId,
                    quest: ev.quest,
                    giverName,
                    giverSprite,
                    alreadyAccepted: true,
                    complete: true,
                    doneEarly: true,
                    stepIdx: def.steps.length,
                    stepCount: def.steps.length,
                  });
                  return;
                }
              }
              const stepCount = def?.steps.length ?? 0;
              const progress = qstate?.stepProgress ?? [];
              let pendingIdx = progress.findIndex((p) => !p);
              if (pendingIdx === -1) pendingIdx = stepCount;
              const activeStep =
                pendingIdx < stepCount ? def?.steps[pendingIdx] : null;
              setQuestOffer({
                questId: ev.questId,
                quest: ev.quest,
                giverName,
                giverSprite,
                alreadyAccepted:
                  qstate?.status === "active" ||
                  qstate?.status === "completed",
                complete: qstate?.status === "completed",
                stepIdx: pendingIdx,
                stepCount,
                activeStepName:
                  activeStep?.name || activeStep?.description || undefined,
                activeStepDescription:
                  activeStep && activeStep.name
                    ? activeStep.description
                    : undefined,
              });
              return;
            }
            if (ev.kind === "quest_kill_credited") {
              // Mirror the kernel's state mutation back into the save
              // so a reload preserves progress. We translate the v2
              // structured state (stepKills + stepProgress) into the
              // legacy save shape (questStepProgress[id] = first
              // incomplete step index) the rest of the save format
              // already understands.
              const qs = questStatesRef.current.get(ev.questId);
              const save = saveRef.current;
              // Step transitioned to complete? Apply the step's
              // rewards (items + tile_add) IMMEDIATELY so the next
              // step can depend on them — a bridge appearing, a key
              // landing in inventory. The same write commits the
              // questStepProgress bump below so a reload doesn't
              // split the credit from its rewards.
              let stepRewardsSummary = "";
              let nextSave: WorldSave | null = save;
              // Persist the kernel's per-step kill counter on EVERY
              // credit (partial included) so multi-kill progress
              // survives a map change / reload — the sim-mount
              // bootstrap seeds the kernel's `stepKills` from this
              // record. `max` so a kernel whose in-session counter
              // restarted (legacy save, manual edit) can't regress
              // a higher persisted total.
              const creditDef = questDefsRef.current.find(
                (d) => d.id === ev.questId,
              );
              const creditStepId = creditDef?.steps[ev.stepIdx]?.id;
              if (nextSave && creditStepId) {
                const prevKills =
                  nextSave.questStepKills?.[ev.questId]?.[creditStepId] ?? 0;
                if (ev.killsSoFar > prevKills) {
                  nextSave = {
                    ...nextSave,
                    questStepKills: {
                      ...(nextSave.questStepKills ?? {}),
                      [ev.questId]: {
                        ...(nextSave.questStepKills?.[ev.questId] ?? {}),
                        [creditStepId]: ev.killsSoFar,
                      },
                    },
                  };
                }
              }
              // Mirror the kernel credit into the authoritative
              // per-step-id record (order-independent) and let the
              // helper keep the legacy linear `questStepProgress`
              // integer derived from it. Only a step that actually
              // FLIPPED to complete writes here — a partial multi-kill
              // credit (killsSoFar < count) leaves the step undone.
              // `stepNewlyDone` gates the placard below: when the
              // host-side authored-encounter path already completed
              // (and celebrated) this step, the kernel's own count
              // reaching N later shouldn't re-fire the celebration.
              let stepNewlyDone = false;
              if (qs && nextSave && ev.stepCompleted) {
                if (creditDef && creditStepId) {
                  const res = markStepDone(nextSave, creditDef, creditStepId);
                  stepNewlyDone = res.changed;
                  if (res.changed) {
                    nextSave = {
                      ...nextSave,
                      questStepProgress: res.questStepProgress,
                      questStepsDone: res.questStepsDone,
                    };
                  }
                }
              }
              if (ev.stepCompleted && nextSave) {
                const def = questDefsRef.current.find(
                  (d) => d.id === ev.questId,
                );
                const stepRewards = def?.steps[ev.stepIdx]?.rewards;
                if (stepRewards) {
                  // Items go via gameState.partyData.inventory rather
                  // than the save: we're inside resolveSpawnEncounter("won"),
                  // which is called from onCombatResolved RIGHT BEFORE
                  // applyCombatResultToSave overwrites save.party.inventory
                  // from the kernel's view. Pushing into the kernel
                  // side means the post-combat sync carries the
                  // additions into the save instead of stomping them.
                  applyStepItemsToBattleState(
                    stepRewards.items,
                    stepRewards.returnItems,
                    catalogRef.current,
                  );
                  const applied = applyStepRewardsToSave(
                    nextSave,
                    stepRewards,
                    {
                      catalog: catalogRef.current,
                      renderer: rendererRef.current,
                      sim: simRef.current,
                      skipItems: true,
                    },
                  );
                  nextSave = applied.nextSave;
                  stepRewardsSummary = applied.summary;
                  // Tile mutations can change walkability; refresh
                  // the quest glow so a path opened by the reward
                  // re-tints correctly.
                  if (applied.hadTileAdds) refreshQuestGlow();
                  // Placard waits for combat to close; the persist
                  // effect stamps it into the save after the
                  // post-combat sync has written.
                  queueRewardTravelRef.current(applied.travel, ev.questId);
                }
              }
              if (nextSave && nextSave !== save) {
                saveWorld(nextSave);
                saveRef.current = nextSave;
              }
              // Step transitioned to complete on this credit? Fire a
              // celebration placard + sound + radial burst. We use
              // the kernel-supplied `stepCompleted` flag rather than
              // re-deriving it from stepProgress so a multi-kill
              // step doesn't fire on every individual credit — only
              // on the last one. When this credit ALSO completed the
              // last step of the quest (`ev.questCompleted`), swap
              // to the `step-final` variant — same celebration
              // footprint but with a brighter halo and a
              // "Return to {giver}" subtitle so the player gets an
              // immediate, in-game signal that the handoff is
              // waiting. The bigger "Goal Complete" placard still
              // fires at actual turn-in (see onQuestDecline's
              // complete branch). Gated on `stepNewlyDone` so a step
              // the authored-encounter path already completed (and
              // celebrated) doesn't re-fire when the kernel's own
              // counter catches up.
              if (ev.stepCompleted && stepNewlyDone) {
                const def = questDefsRef.current.find(
                  (d) => d.id === ev.questId,
                );
                const step = def?.steps[ev.stepIdx];
                if (ev.questCompleted && finishCompletedQuestRef.current(ev.questId)) {
                  // Auto turned in — the "quest complete" placard fired.
                } else if (ev.questCompleted) {
                  // Return-to-giver quest: lead with the "Return to
                  // {giver}" prompt — the most actionable thing the
                  // player can do — then append any item changes from
                  // this closing step so a grant or a "Return Item"
                  // reclaim still shows on the placard (it's also
                  // echoed in the log strip below).
                  fireQuestCelebration({
                    kind: "step-final",
                    questId: ev.questId,
                    subtitle: stepFinalSubtitle(
                      def?.giverName,
                      stepRewardsSummary,
                    ),
                  });
                } else {
                  // Append the rewards summary to the step name so
                  // the placard surfaces both — "Find the key" on
                  // line 2 + "+Iron Key · world changed" on line 3
                  // is what the player reads in one glance.
                  const subtitle = stepRewardsSummary
                    ? step?.name
                      ? `${step.name} — ${stepRewardsSummary}`
                      : stepRewardsSummary
                    : step?.name;
                  fireQuestCelebration({
                    kind: "step",
                    questId: ev.questId,
                    subtitle,
                  });
                }
                // Mirror reward summary into the log strip so it
                // survives the placard's fade-out and the player
                // can re-read what they got.
                if (stepRewardsSummary) {
                  setLogMessages((prev) => {
                    const line = `Step reward: ${stepRewardsSummary}.`;
                    const next = [...prev, line];
                    return next.length > MAX_LOG
                      ? next.slice(next.length - MAX_LOG)
                      : next;
                  });
                }
              }
              return;
            }
            if (ev.kind === "dungeon_entered") {
              handleDungeonEntered(ev.dungeonId, ev.returnPos, ev.pos);
              return;
            }
            if (ev.kind === "spawn_encountered") {
              // Switch the React shell into combat mode. The world
              // Phaser game stays mounted underneath (its keyboard
              // listener is gated by overlaysOpenRef), but the canvas
              // is hidden while PlayCombatHost takes the screen.
              // First stop: the encounter screen (Fight / Run / Talk),
              // which promotes to combat via onEncounterFight.
              setEncounterPrompt(ev.options);
              return;
            }
            if (ev.kind === "state") {
              // Mirror the kernel's mutation state into the dungeon
              // session every tick when the party is in a dungeon.
              // Floor mutations (destroyed lairs are a no-op here,
              // but picked locks and defeated encounters matter)
              // need to survive floor transitions in both
              // directions.
              const dungeonNow = dungeonStateRef.current;
              // Only mirror when the renderer/kernel actually mounted for
              // THIS dungeon floor. `dungeonStateRef` flips the moment
              // `dungeon_entered` fires, but the overworld scene is still
              // mounted until the remount lands — without this guard the
              // overworld kernel's `state` tick would copy the overworld's
              // visited set + mutations into the fresh dungeon floor (the
              // overworld water + boat bleeding in as remembered fog).
              const mountedThisFloor =
                dungeonNow !== null &&
                mountedSurfaceRef.current ===
                  `dungeon:${dungeonNow.dungeonId}:${dungeonNow.floorIdx}`;
              if (dungeonNow && sim && mountedThisFloor) {
                const session = peekDungeonSession(dungeonNow.instanceId);
                if (session) {
                  const snap = sim.snapshot();
                  writeFloorMutations(session, dungeonNow.floorIdx, {
                    unlockedCells: new Set(snap.unlockedCells),
                    defeatedEncounters: new Set(snap.defeatedEncounters),
                    destroyedLairs: new Set(snap.destroyedLairs),
                    // Opened chests + collected items — without this a
                    // dungeon chest re-appears on floor re-entry.
                    pickedItemCells: new Set(snap.pickedItemCells),
                  });
                  // Fog-of-war write-back — copy the renderer's live
                  // visited set into the floor's exploredTiles so
                  // ascending stairs / leaving the dungeon and
                  // returning later still sees the mapped layout.
                  // `exploredTiles` is the v1-shaped Set the
                  // dungeon session serialiser already round-trips
                  // to disk; we own one source of truth.
                  const lvl = session.levels[dungeonNow.floorIdx];
                  const live = rendererRef.current?.getVisitedCells();
                  if (lvl && live) {
                    lvl.exploredTiles = new Set(live);
                  }
                  // Last monster down? Award the one-time clear bonus.
                  checkDungeonClear(dungeonNow);
                }
              }
              return;
            }
            if (ev.kind === "board_encountered") {
              // Notice board — list the quests posted here.
              setNoticeBoard(ev.boardId);
              return;
            }
            if (ev.kind === "lore_encountered") {
              // Readable map object (bookshelf, plaque, gravestone).
              openLoreRef.current(ev.loreId);
              return;
            }
            if (ev.kind === "counter_encountered") {
              // Tile-side counter — open the shop on the counter id
              // the cell carried. Catalog mismatch (e.g. typoed
              // counter id) silently no-ops; the player just walks
              // into a tile that does nothing.
              const id = ev.counterId;
              const def = catalog.counters.find((c) => c.id === id);
              if (def) {
                // Key this shop to its physical tile on the active
                // map / floor so two counters of the same id keep
                // independent stock.
                setCounterStockKeyVal(
                  counterStockKey({
                    counterId: id,
                    location: activeLocationPrefix(),
                    pos: ev.pos,
                  }),
                );
                setCounterShopId(id);
              } else
                // eslint-disable-next-line no-console
                console.warn(
                  `[play] counter_encountered → no counter "${id}" in catalog`,
                );
              return;
            }
            if (ev.kind === "npc_encountered") {
              // NPC tile — open the dialog modal. The modal renders
              // the NPC's chatter and, when the NPC also carries a
              // `counter` field, surfaces a Visit Counter button
              // that routes the player to the matching shop /
              // temple overlay. Opening dialog-first (instead of
              // jumping straight to the shop) lets the player read
              // the NPC's lines before transacting and lets NPCs
              // without counters still surface chatter.
              const npc = catalog.npcs.find((n) => n.id === ev.npcId);
              if (!npc) {
                // eslint-disable-next-line no-console
                console.warn(
                  `[play] npc_encountered → unknown npc "${ev.npcId}"`,
                );
                return;
              }
              // Someone held prisoner, by a dungeon or by an adventure
              // under way: the first talk frees them. Instead of their usual dialog, the Prisoner Freed
              // card says who they are and reports the rewards (meeting
              // XP + their reward item); they leave once it closes,
              // never to return.
              {
                const dHere = dungeonStateRef.current;
                const prisoner = dHere?.levels[dHere.floorIdx]?.prisoner;
                const cur = saveRef.current;
                const heldAt = dHere?.dungeonId ?? catalog.map.id;
                const spot = catalog.places.get(npc.id);
                const held = prisoner?.npc === npc.id ? prisoner
                  : spot?.captive && spot.map === catalog.map.id ? { npc: npc.id, reward: undefined } : null;
                const rescueKey = freedKey(heldAt, npc.id);
                if (cur && held && !isFreed(cur.rescuedPrisoners, npc.id, heldAt)) {
                  const who = npc.name ?? npc.id;
                  setLogMessages((prev) => {
                    const next = [...prev, `Freed ${who}!`];
                    return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
                  });
                  const meet = grantMeetXp(npcMeetKey(npc.id), who, npc.exploration_xp);
                  // grantMeetXp wrote the XP into saveRef — build on it.
                  const afterXp = saveRef.current ?? cur;
                  let inventory = afterXp.party.inventory;
                  let item: { name: string; icon?: string } | undefined;
                  if (held.reward) {
                    const items = catalogRef.current?.items ?? [];
                    inventory = addToInventory(
                      inventory.map((e) => ({ ...e })),
                      held.reward,
                      items,
                      1,
                    );
                    const rec = items.find((i) => i.id === held.reward);
                    item = { name: rec?.name ?? held.reward, icon: rec?.icon };
                    setLogMessages((prev) => {
                      const next = [...prev, `${who} gives you ${item!.name}.`];
                      return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
                    });
                  }
                  const nextSave: WorldSave = {
                    ...afterXp,
                    party: { ...afterXp.party, inventory },
                    rescuedPrisoners: [...(afterXp.rescuedPrisoners ?? []), rescueKey],
                  };
                  saveRef.current = nextSave;
                  saveWorld(nextSave);
                  const told = creditMeetStepsRef.current(npc.id, who, heldAt);
                  prisonerLeavingRef.current = { npcId: npc.id, name: who };
                  // What their rescue quest has them say comes first.
                  const thanks = told.map((l) => l.text).join(" ") || ((npc.dialogs ?? []) as Array<{ text?: string }>).find((d) => d?.text)?.text;
                  setPrisonerFreed({
                    name: who,
                    sprite: npc.sprite,
                    thanks,
                    xp: meet.xp,
                    item,
                    levelUps: meet.levelUps,
                  });
                  return;
                }
              }
              grantMeetXp(
                npcMeetKey(npc.id),
                npc.name ?? npc.id,
                npc.exploration_xp,
              );
              // "Meet person" quest steps targeting this NPC credit
              // on the conversation; their meet_dialog (if any) opens
              // the dialog ahead of the NPC's usual chatter.
              const meetLines = creditMeetStepsRef.current(
                npc.id,
                npc.name ?? npc.id,
              );
              setNpcMeetLines({ npcId: npc.id, lines: meetLines });
              setNpcDialogId(ev.npcId);
              return;
            }
            if (ev.kind === "npc_removed") {
              // An NPC left the map (a freed prisoner) — drop their
              // sprite.
              const k = `${ev.pos.col},${ev.pos.row}`;
              const img = this.npcOverlays.get(k);
              if (img) {
                img.destroy();
                this.npcOverlays.delete(k);
              }
              return;
            }
            if (ev.kind === "npc_placed") {
              this.addNpcOverlay(ev.npcId, ev.pos.col, ev.pos.row);
              this.world?.relight();
              return;
            }
            if (ev.kind === "npc_moved") {
              // The kernel just drifted an NPC / quest giver from
              // one cell to another (50% wander roll on this turn).
              // The grid mutation has already landed; we just need
              // to slide the corresponding Phaser overlay Image
              // over and re-key our per-cell map. Doing this here
              // keeps the visual in lockstep with the bump-detection
              // tag — without the move, the player would see the
              // sprite stuck at the old cell while bumping the new
              // cell would trigger the dialog.
              //
              // Quest givers ALSO need the glow halo to follow them;
              // we set a flag and refresh at the end of the loop so
              // a multi-mover step only kicks one refresh.
              const sceneSelf = this;
              const fromKey = `${ev.from.col},${ev.from.row}`;
              const toKey = `${ev.to.col},${ev.to.row}`;
              // Slide rather than snap, so a wandering townsperson
              // moves on the same clock as the party and the roaming
              // monsters. The renderer owns the timing rule (and the
              // teleport threshold, which catches an NPC relocated by
              // the "step aside" dialog rather than by a wander roll);
              // we only re-key our per-cell maps. Falls back to a
              // direct set if the renderer isn't up yet — the overlay
              // must not be left on the stale cell either way, or
              // bumping the new cell opens a dialog for a sprite the
              // player can still see standing somewhere else.
              const slide = (img: Phaser.GameObjects.Image) => {
                if (sceneSelf.world) {
                  sceneSelf.world.slideSprite(img, ev.to.col, ev.to.row);
                } else {
                  img.setPosition(
                    ev.to.col * TILE_SIZE + TILE_SIZE / 2,
                    ev.to.row * TILE_SIZE + TILE_SIZE / 2,
                  );
                }
              };
              const npcImg = sceneSelf.npcOverlays.get(fromKey);
              if (npcImg) {
                sceneSelf.npcOverlays.delete(fromKey);
                slide(npcImg);
                sceneSelf.npcOverlays.set(toKey, npcImg);
              }
              const questImg = sceneSelf.questOverlays.get(fromKey);
              if (questImg) {
                sceneSelf.questOverlays.delete(fromKey);
                slide(questImg);
                sceneSelf.questOverlays.set(toKey, questImg);
              }
              if (ev.questId) {
                // Quest-glow cells track the live grid, which the
                // wander pass already mutated. Re-running the pass
                // moves the halo to follow the giver.
                //
                // Seed the halo's travel offset FIRST: refreshQuestGlow
                // repaints synchronously, and without the offset in
                // place that repaint would land the disc on the
                // destination cell while the giver is still a tile
                // behind it.
                sceneSelf.world?.slideQuestGlow(ev.from, ev.to);
                refreshQuestGlow();
              }
              return;
            }
          });
        }
      }

      game = new Phaser.Game({
        type: Phaser.AUTO,
        // Backbuffer is RENDER_SCALE× the logical frame; each scene
        // zooms its camera to match (see @/util/renderScale).
        width: width * RENDER_SCALE,
        height: height * RENDER_SCALE,
        parent: containerRef.current,
        backgroundColor: "#0c0c14",
        pixelArt: true,
        // Match v1's framing: render at the chosen internal canvas
        // size and FIT-scale to the parent container. On smaller
        // windows the tiles shrink visually instead of getting
        // clipped; on larger windows they grow without going blurry
        // (pixelArt keeps the nearest-neighbor scaling crisp).
        scale: {
          mode: Phaser.Scale.FIT,
          autoCenter: Phaser.Scale.CENTER_BOTH,
        },
        scene: PlayScene,
      });

      // Edge-to-edge: when the stage changes size (window resize,
      // entering / leaving fullscreen) re-shape the game's frame to
      // match, so FIT never has to letterbox. Skipped while the stage
      // is hidden (combat) — it re-measures when it's shown again.
      if (typeof ResizeObserver !== "undefined" && containerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          const f = playFrameFor(containerRef.current);
          if (!f || !game) return;
          if (f.width === PLAY_CANVAS_WIDTH && f.height === PLAY_CANVAS_HEIGHT) return;
          PLAY_CANVAS_WIDTH = f.width;
          PLAY_CANVAS_HEIGHT = f.height;
          game.scale.setGameSize(f.width * RENDER_SCALE, f.height * RENDER_SCALE);
        });
        resizeObserver.observe(containerRef.current);
      }
    })();

    /** Push a log line for each spelunking reach-step that just
     *  credited on a floor arrival. No-op when nothing credited. */
    function logReachCredits(credited: ReachCredit[]) {
      if (credited.length === 0) return;
      // Log strip — survives the placard fade-out.
      setLogMessages((prev) => {
        const lines = credited.map((c) => `Spelunking: ${c.stepName}.`);
        const next = [...prev, ...lines];
        return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
      });
      // Celebration placard(s) — the reach path was the only credit
      // flow NOT firing these, so spelunking steps credited silently
      // (the log + quest log updated, but no popup). Mirror the kill /
      // retrieve behaviour: a `step` placard per credited reach step,
      // or `step-final` (brighter halo + "Return to {giver}") when the
      // arrival closed out the quest's last step.
      for (const c of credited) {
        const def = questDefsRef.current.find((d) => d.id === c.questId);
        if (c.questCompleted && finishCompletedQuestRef.current(c.questId)) {
          // Auto turned in — "quest complete" placard already fired.
        } else if (c.questCompleted) {
          fireQuestCelebration({
            kind: "step-final",
            questId: c.questId,
            subtitle: returnToGiverSubtitle(def?.giverName),
          });
        } else {
          fireQuestCelebration({
            kind: "step",
            questId: c.questId,
            subtitle: c.stepName,
          });
        }
      }
    }

    /** Resolve a dungeon record's catalog id, generate its levels
     *  (or fetch the cached session), and remount the world against
     *  the entrance floor. The overworld save's currentMapId stays
     *  put — we use the in-memory `dungeonStateRef` to drive the
     *  swap so closing the tab mid-dungeon doesn't strand the
     *  player on a synthetic floor id with no session backing it. */
    function handleDungeonEntered(
      dungeonId: string,
      returnPos: { col: number; row: number },
      /** The dungeon-mouth cell the party stepped onto. Folded into
       *  the instance key so the same record at two entrances rolls
       *  two distinct dungeons. */
      entrancePos: { col: number; row: number },
    ) {
      let save = saveRef.current;
      const cat = state.kind === "ok" ? state.catalog : null;
      if (!save || !cat) return;
      const record = cat.dungeons.find((d) => d.id === dungeonId);
      if (!record) {
        // eslint-disable-next-line no-console
        console.warn(
          `[play] dungeon_entered: no dungeon record for id "${dungeonId}"`,
        );
        return;
      }
      // Persistent per-game seed: if the dungeon already has a
      // SavedDungeonSession on the save, reuse its seed (and its
      // already-generated levels via the in-memory store
      // pre-population that runs in the load effect). Otherwise
      // roll a fresh seed and bind it to the save below — that's
      // what makes this dungeon "fixed for the rest of the game".
      // Per-placement instance key: the same dungeon record planted
      // at two entrances gets two independent runs (own seed/layout
      // + own explored/cleared state). Keyed on the entrance map +
      // the mouth cell so re-entering via the same door resumes it.
      const instanceId = dungeonInstanceKey({
        dungeonId,
        mapId: save.party.currentMapId,
        col: entrancePos.col,
        row: entrancePos.row,
      });
      // Dungeon respawn: on maps with `dungeon_respawn_days`, a run
      // cleared long enough ago is forgotten here so this entrance
      // rolls a fresh dungeon (new seed → new halls, foes and loot,
      // and the clear bonus is up for grabs again).
      const respawn = dungeonRespawnStatus({
        save,
        instanceId,
        mapRespawnDays: cat.map.dungeon_respawn_days,
        nowMinutes: clockRef.current,
      });
      if (respawn.kind === "needs-stamp") {
        save = stampDungeonCleared(save, instanceId, clockRef.current);
        saveRef.current = save;
      } else if (respawn.kind === "reclaimed") {
        save = reclaimDungeon(save, instanceId);
        saveRef.current = save;
        clearDungeonSession(instanceId);
        const reclaimedName = record.name ?? dungeonId;
        setLogMessages((prev) => {
          const next = [
            ...prev,
            `Monsters have reclaimed ${reclaimedName}. Its halls have shifted since you were last here.`,
          ];
          return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
        });
      }
      // A new run's seed comes from the save's world seed, so the same
      // world seed rebuilds the same dungeons. Saves from before world
      // seeds get one here; saveCurrent() below writes it.
      const ensured = ensureWorldSeed(save);
      if (ensured.added) {
        save = ensured.save;
        saveRef.current = save;
      }
      const persisted = save.dungeons?.[instanceId];
      const seed = persisted
        ? persisted.seed
        : dungeonRunSeed(
            ensured.world,
            instanceId,
            respawn.kind === "reclaimed" ? clockRef.current : undefined,
          );
      // Encounter table + monster-difficulty lookup let the
      // generator populate rooms with combat. Without them the
      // floor is empty and every dungeon feels the same.
      // SimEncounterRef carries only the sim-facing fields, but
      // the raw JSON records (which the loader cast through to
      // SimEncounterRef) do carry `area` — read it back off the
      // unknown shape so the generator's area filter still works.
      const encountersByArea: Record<string, EncounterTemplate[]> = {};
      for (const e of cat.encounters) {
        const area =
          (e as unknown as { area?: string }).area ?? "dungeon";
        (encountersByArea[area] ??= []).push(
          e as unknown as EncounterTemplate,
        );
      }
      const monsterDifficulty = (id: string): string | undefined =>
        (cat.monsters.find((m) => m.id === id) as
          | (SimMonsterRef & { difficulty?: string })
          | undefined)?.difficulty;
      // Walk the accepted quests' kill-steps and group their target
      // monsters by destination floor. Step records carry
      // `dungeon_id` + `dungeon_level` (1-based "depth" per the
      // schema) + `params.monster_id`; we convert level→floorIdx by
      // subtracting 1 so the generator's 0-based index lines up.
      // Quests without a monster_id or without a matching dungeon
      // id contribute nothing — they don't break anything, they
      // just don't get the guarantee.
      const accepted = new Set<string>(save.acceptedQuests ?? []);
      const requiredByFloor = new Map<number, string[]>();
      // Kill steps that name their exact encounter + floor (a villain
      // on the bottom floor) get that encounter, as itself, from every
      // quest not yet turned in: the floor is generated now, often
      // before that quest has started (questFloorEncounters.ts).
      const requiredEncByFloor = questEncountersByFloor(
        dungeonId,
        cat.quests as unknown as Parameters<typeof questEncountersByFloor>[1],
        cat.encounters as unknown as Parameters<typeof questEncountersByFloor>[2],
        save,
        record,
      );
      for (const q of cat.quests) {
        if (!accepted.has(q.id)) continue;
        const steps =
          (q as unknown as {
            steps?: ReadonlyArray<{
              kind?: string;
              dungeon_id?: string;
              dungeon_level?: number;
              params?: { monster_id?: string } | null;
            }>;
          }).steps ?? [];
        for (const s of steps) {
          if (s.kind !== "kill") continue;
          if (s.dungeon_id !== dungeonId) continue;
          const monsterId = s.params?.monster_id;
          if (!monsterId) continue;
          const lvl = s.dungeon_level;
          if (typeof lvl !== "number" || !Number.isFinite(lvl)) continue;
          const floorIdx = Math.max(0, lvl - 1);
          const bucket = requiredByFloor.get(floorIdx) ?? [];
          if (!bucket.includes(monsterId)) bucket.push(monsterId);
          requiredByFloor.set(floorIdx, bucket);
        }
      }
      const session = getOrCreateDungeonSession(
        instanceId,
        seed,
        () =>
          generateDungeonFromRecord(record, {
            seed,
            encounters: encountersByArea,
            monsterDifficulty,
            requiredMonstersByFloor: requiredByFloor,
            requiredEncountersByFloor: requiredEncByFloor,
          }),
        dungeonId,
      );
      const lvl0 = session.levels[0];
      if (!lvl0) {
        // eslint-disable-next-line no-console
        console.warn(
          `[play] dungeon_entered: "${dungeonId}" has no floors`,
        );
        return;
      }
      // Save the overworld's mutations BEFORE the swap so re-emerging
      // from the dungeon resumes the right cleared / unlocked state.
      saveCurrent();
      const returnTo = {
        mapId: save.party.currentMapId,
        col: returnPos.col,
        row: returnPos.row,
      };
      dungeonStateRef.current = {
        dungeonId,
        instanceId,
        seed: session.seed,
        levels: session.levels,
        floorIdx: 0,
        returnTo,
        startAt: { col: lvl0.entryCol, row: lvl0.entryRow },
      };
      // Persist the dungeon to the save so a reload mid-dungeon
      // (or a tab close + return) lands the party back in the
      // *same* dungeon with the *same* rolled layout — the seed
      // bound here is what the rest of the game session will see.
      const dungeonSnapshot = snapshotDungeonForSave(session);
      const nextSave: WorldSave = {
        ...save,
        clockMinutes: clockRef.current,
        party: {
          ...save.party,
          currentDungeon: {
            dungeonId,
            instanceId,
            floorIdx: 0,
            col: lvl0.entryCol,
            row: lvl0.entryRow,
            returnTo,
          },
        },
        dungeons: dungeonSnapshot
          ? { ...save.dungeons, [instanceId]: dungeonSnapshot }
          : save.dungeons,
      };
      // Spelunking: arriving on the entrance floor (floorIdx 0 =
      // level 1) credits the first reach step of any active quest
      // pinned to this dungeon.
      const reach = creditReachStep(
        nextSave,
        { dungeonId, floorIdx: 0 },
        cat.quests,
      );
      saveWorld(reach.save);
      saveRef.current = reach.save;
      logReachCredits(reach.credited);
      // Bump the reload key so the load effect re-runs, the dungeon
      // overlay kicks in via buildDungeonCatalog, and the Phaser
      // game remounts against the synthetic floor.
      setReloadKey((k) => k + 1);
    }

    /** Handle a link event from the kernel. Saves the current map's
     *  mutations + party position FIRST, then either teleports (same
     *  map) or bumps the reload key (cross-map). */
    function handleLinked(
      link: { map_id: string; x: number; y: number; fall?: boolean },
      /** Set when re-entered after the fall animation has played. */
      afterFall = false,
    ) {
      const save = saveRef.current;
      if (!save) return;
      // ── Pit fall: the party drops first, then the floor changes ────
      // Sound + the party sprite tumbling (spinning, shrinking, fading)
      // into the hole with a puff of dust, input held, then re-enter to
      // change floors. The landing plays on the new floor's mount.
      if (link.fall && !afterFall && dungeonStateRef.current) {
        setPitFalling(true);
        try {
          Sfx.play("pit_fall");
        } catch {
          /* audio not ready — skip */
        }
        const r = rendererRef.current;
        const sprite = r?.partySprite;
        if (r && sprite) {
          try {
            const sx = sprite.scaleX;
            const sy = sprite.scaleY;
            void radialBurst(r.scene, { x: sprite.x, y: sprite.y }, 0x6b5a48, 0x3a2d22, 30);
            r.scene.tweens.add({
              targets: sprite,
              scaleX: sx * 0.15,
              scaleY: sy * 0.15,
              angle: sprite.angle + 540,
              alpha: 0.15,
              duration: 450,
              ease: "Quad.In",
            });
          } catch {
            /* scene disposed mid-step — skip */
          }
        }
        window.setTimeout(() => handleLinked(link, true), 480);
        return;
      }
      // ── Dungeon link handling ──────────────────────────────────────
      // Stairs cells in a generated dungeon link to synthetic map
      // ids (see `dungeonLevelToMap`). Recognise those before the
      // overworld branches so they don't try to fetch the link from
      // maps.json.
      const dungeonNow = dungeonStateRef.current;
      if (dungeonNow && link.map_id === EXIT_TO_OVERWORLD_MAP_ID) {
        // Drop the dungeon overlay and restore the overworld at the
        // saved return cell. Mirror the dungeon's latest state into
        // save.dungeons[id] BEFORE exiting so a re-entry next
        // session resumes with the right cleared rooms / unlocked
        // doors. We keep save.dungeons[id] populated even after
        // exit — that's how the seed stays bound for the rest of
        // the game.
        const session = peekDungeonSession(dungeonNow.instanceId);
        const snapshot = session ? snapshotDungeonForSave(session) : null;
        const next: WorldSave = {
          ...save,
          clockMinutes: clockRef.current,
          party: {
            ...save.party,
            currentMapId: dungeonNow.returnTo.mapId,
            col: dungeonNow.returnTo.col,
            row: dungeonNow.returnTo.row,
            currentDungeon: undefined,
          },
          dungeons: snapshot
            ? { ...save.dungeons, [dungeonNow.instanceId]: snapshot }
            : save.dungeons,
        };
        saveWorld(next);
        saveRef.current = next;
        dungeonStateRef.current = null;
        setReloadKey((k) => k + 1);
        return;
      }
      if (dungeonNow) {
        // Floor transition — `floorMapId(d, n)` shape. Pull n out
        // and remount on that floor's entrance cell. Floor mutations
        // for both directions live in the session store so the
        // descend / ascend round-trip preserves state on each floor.
        const match = link.map_id.match(/_f(\d+)__$/);
        const targetFloor = match
          ? Number.parseInt(match[1], 10)
          : Number.NaN;
        if (
          Number.isFinite(targetFloor) &&
          link.map_id === floorMapId(dungeonNow.dungeonId, targetFloor)
        ) {
          const lvl = dungeonNow.levels[targetFloor];
          if (lvl) {
            // Landing cell depends on direction:
            //   - descending (target floor is below the current
            //     one): land on the new floor's stairs-UP, which
            //     the generator records as entryCol/entryRow.
            //   - ascending (target floor is above): land on the
            //     new floor's stairs-DOWN — the spot the party
            //     would have descended from. Without this the
            //     ascent always dumps the party back on the
            //     entrance stairs even when they came up from a
            //     different shaft, which reads as teleportation.
            // Falls back to entryCol/entryRow when stairs-down
            // isn't on the destination floor (e.g. a single-floor
            // dungeon, or an authored map that pre-dates this).
            const ascending = targetFloor < dungeonNow.floorIdx;
            const stairsDown = ascending ? findStairsDownCell(lvl) : null;
            // A pit drop-through carries its own landing cell (chosen
            // by the generator: nearest open floor below the pit).
            const fell = !!link.fall;
            const landing = fell
              ? { col: link.x, row: link.y }
              : stairsDown ?? { col: lvl.entryCol, row: lvl.entryRow };
            dungeonStateRef.current = {
              ...dungeonNow,
              floorIdx: targetFloor,
              startAt: landing,
            };
            // Mirror the latest in-memory session into the save so
            // a reload mid-transition (or right after) resumes on
            // the new floor with the prior floor's mutations
            // preserved.
            const session = peekDungeonSession(dungeonNow.instanceId);
            const snapshot = session
              ? snapshotDungeonForSave(session)
              : null;
            // Falling hurts — every conscious member takes a little
            // damage, never enough to knock them out.
            const charNames = new Map(
              (catalogRef.current?.characters ?? []).map((c) => [c.id, c.name]),
            );
            const fall = fell
              ? applyPitFall(save.party.members, Math.random, (m) =>
                  (m.custom as { name?: string } | null | undefined)?.name ??
                  charNames.get(m.id) ??
                  m.id,
                )
              : null;
            if (fall) {
              const sprites = new Map(
                (catalogRef.current?.characters ?? []).map((c) => [c.id, c.sprite]),
              );
              const named = `Floor ${targetFloor + 1}`;
              const lvlName = lvl.name?.trim();
              pendingPitCardRef.current = {
                floorName: lvlName && lvlName !== named ? `${lvlName} (${named})` : named,
                lines: pitFallReport(save.party.members, fall.members, (id) => {
                  const m = save.party.members.find((x) => x.id === id);
                  return {
                    name:
                      (m?.custom as { name?: string } | null | undefined)?.name ??
                      charNames.get(id),
                    sprite:
                      (m?.custom as { sprite?: string } | null | undefined)?.sprite ??
                      sprites.get(id),
                  };
                }),
              };
              pendingLandingRef.current = landing;
              // Safety net: if the new floor never mounts a renderer,
              // still show the card.
              window.setTimeout(() => {
                const card = pendingPitCardRef.current;
                if (!card) return;
                pendingPitCardRef.current = null;
                pendingLandingRef.current = null;
                setPitFalling(false);
                setPitFall(card);
              }, 2500);
            }
            if (fall && fall.lines.length > 0) {
              setLogMessages((prev) => {
                const nextLog = [...prev, ...fall.lines];
                return nextLog.length > MAX_LOG
                  ? nextLog.slice(nextLog.length - MAX_LOG)
                  : nextLog;
              });
            }
            const next: WorldSave = {
              ...save,
              clockMinutes: clockRef.current,
              party: {
                ...save.party,
                members: fall ? fall.members : save.party.members,
                currentDungeon: {
                  dungeonId: dungeonNow.dungeonId,
                  instanceId: dungeonNow.instanceId,
                  floorIdx: targetFloor,
                  col: landing.col,
                  row: landing.row,
                  returnTo: dungeonNow.returnTo,
                },
              },
              dungeons: snapshot
                ? { ...save.dungeons, [dungeonNow.instanceId]: snapshot }
                : save.dungeons,
            };
            // Spelunking: arriving on a new floor credits that floor's
            // reach step for any active quest pinned to this dungeon.
            const reach = creditReachStep(
              next,
              { dungeonId: dungeonNow.dungeonId, floorIdx: targetFloor },
              catalogRef.current?.quests ?? [],
            );
            saveWorld(reach.save);
            saveRef.current = reach.save;
            logReachCredits(reach.credited);
            setReloadKey((k) => k + 1);
            return;
          }
        }
        // Unknown synthetic id while in a dungeon — fall through to
        // the normal handler, which will log a missing-map error.
      }
      if (link.map_id === save.party.currentMapId) {
        // Same-map portal — teleport in place. We still save the
        // post-teleport position so a reload puts the party on the
        // landing cell, not the source one. We also persist the
        // current map's full mutation snapshot (unlocked cells,
        // defeated encounters, parked boats, etc.) and the party's
        // boat-state so a refresh after teleporting doesn't reset
        // any of it — the sim's in-memory state survives the
        // teleport, but a reload would otherwise rebuild from the
        // pre-teleport save.
        sim?.teleport(link.x, link.y);
        const snap = sim?.snapshot();
        if (snap) {
          const next: WorldSave = {
            ...save,
            // Pull the live clock from the ref — it advances per
            // step into the ref, not into the save. Without this
            // every link write would commit the stale clock from
            // the last explicit saveCurrent call.
            clockMinutes: clockRef.current,
            party: {
              ...save.party,
              col: snap.pos.col,
              row: snap.pos.row,
              onBoat: snap.onBoat,
              currentBoatSprite: snap.currentBoatSprite,
            },
            maps: {
              ...save.maps,
              // Pass the prior SavedMapState so authored fields
              // (tileOverrides from quest rewards) carry forward —
              // the live snapshot doesn't surface them.
              [save.party.currentMapId]: mapStateFromSnapshot(
                snap,
                save.maps?.[save.party.currentMapId],
                // Same-map teleport — the renderer + its visited set
                // survive the teleport. Pull the live set so the
                // refresh-after-teleport path doesn't reset the fog
                // back to the pre-teleport on-disk snapshot.
                rendererRef.current?.getVisitedCells(),
              ),
            },
          };
          saveWorld(next);
          saveRef.current = next;
        }
        return;
      }
      // Cross-map link — snapshot the current map's mutations under
      // its key, advance currentMapId + position, save, remount.
      // Use the shared mapStateFromSnapshot helper so we don't drop
      // boatPositions (the bug that previously reset every parked
      // boat to its authored cell whenever the party crossed a link)
      // OR tileOverrides (the bug that reset quest-added boat tiles
      // when the party crossed a link off the source map).
      const snap = sim?.snapshot();
      // Carry forward the prior SavedMapState — authored fields
      // (tileOverrides from quest rewards) need to survive the
      // snapshot rebuild. The fallback `{}` is for the
      // sim-missing edge case where there's no live snapshot to
      // build from; we'd rather preserve whatever was saved
      // before than wipe the map to empty.
      const prevMapState = save.maps?.[save.party.currentMapId];
      const mapState: SavedMapState = snap
        ? mapStateFromSnapshot(
            snap,
            prevMapState,
            // Cross-map link — the renderer is about to be torn
            // down and rebuilt for the new map. Snapshot the
            // outgoing map's visited set FIRST so the player's
            // exploration of the source map persists; the new map's
            // renderer will seed itself from save.maps[link.map_id]
            // on mount.
            rendererRef.current?.getVisitedCells(),
          )
        : prevMapState ?? {
            unlockedCells: [],
            defeatedEncounters: [],
            destroyedLairs: [],
            boatPositions: {},
          };
      const next: WorldSave = {
        ...save,
        // Live clock from the ref — same reason as the same-map
        // teleport branch above. Without this, the new map mount
        // calls `lightingModeFromClock(save.clockMinutes)` with the
        // *original* save value (or the most-recent saveCurrent
        // checkpoint) and snaps the world back to day even though
        // the player walked through hours of in-world time before
        // hitting the link.
        clockMinutes: clockRef.current,
        party: {
          ...save.party,
          currentMapId: link.map_id,
          col: link.x,
          row: link.y,
          // Persist mid-voyage state so a player who walks through
          // a link while aboard a boat keeps the boat on the new
          // map. Without these two fields the new map's mount
          // re-seeds from `boat: true` cells and the party lands
          // on foot at the link target.
          onBoat: snap ? snap.onBoat : false,
          currentBoatSprite: snap ? snap.currentBoatSprite : null,
        },
        maps: { ...save.maps, [save.party.currentMapId]: mapState },
      };
      saveWorld(next);
      saveRef.current = next;
      // Bump the reload key — the load effect re-runs against the
      // new currentMapId, fetches the new map, and re-mounts Phaser.
      setReloadKey((k) => k + 1);
    }

    /** Take a quest travel reward (the placard's Travel button). The
     *  pending trip is cleared from the save first, then the party is
     *  moved: out of a generated dungeon (its state saved, exactly
     *  like walking out the top stairs) or across a map the same way
     *  a link tile does — so the outgoing map's mutations, fog and
     *  clock all persist. The party always arrives on foot. A
     *  destination that doesn't exist / is out of bounds is an
     *  authoring error: log it and drop the trip rather than strand
     *  the save on a broken map. */
    function travelTo(t: PendingRewardTravel) {
      const save = saveRef.current;
      if (!save) return;
      const log = (line: string) =>
        setLogMessages((prev) => {
          const nextLog = [...prev, line];
          return nextLog.length > MAX_LOG
            ? nextLog.slice(nextLog.length - MAX_LOG)
            : nextLog;
        });
      const cleared: WorldSave = { ...save, pendingTravel: null };
      saveWorld(cleared);
      saveRef.current = cleared;
      const dest = catalogRef.current?.allMaps.find((m) => m.id === t.map);
      if (!dest) {
        log(
          `The way to "${t.map}" could not be found — the quest's travel reward names a map this module doesn't have.`,
        );
        return;
      }
      if (t.col >= dest.width || t.row >= dest.height) {
        log(
          `The way to ${dest.name} could not be found — the travel reward's cell (${t.col}, ${t.row}) is outside the map.`,
        );
        return;
      }
      log(
        t.giverName
          ? `${t.giverName} sends the party to ${dest.name}.`
          : `The party travels to ${dest.name}.`,
      );

      const dungeonNow = dungeonStateRef.current;
      if (dungeonNow) {
        // Leave the dungeon the way the top-floor stairs do — mirror
        // its session into save.dungeons so a later visit resumes it —
        // but land at the reward's destination, not the entrance.
        const session = peekDungeonSession(dungeonNow.instanceId);
        const snapshot = session ? snapshotDungeonForSave(session) : null;
        const next: WorldSave = {
          ...cleared,
          clockMinutes: clockRef.current,
          party: {
            ...cleared.party,
            currentMapId: t.map,
            col: t.col,
            row: t.row,
            currentDungeon: undefined,
            onBoat: false,
            currentBoatSprite: null,
          },
          dungeons: snapshot
            ? { ...cleared.dungeons, [dungeonNow.instanceId]: snapshot }
            : cleared.dungeons,
        };
        saveWorld(next);
        saveRef.current = next;
        dungeonStateRef.current = null;
        setReloadKey((k) => k + 1);
        return;
      }

      handleLinked({ map_id: t.map, x: t.col, y: t.row });
      // A link carries a voyage across; a quest trip doesn't — the
      // party arrives on foot (the destination may not even have
      // water). Same-map trips teleport in place and keep the sim's
      // boat state.
      const after = saveRef.current;
      if (after && t.map !== cleared.party.currentMapId && after.party.onBoat) {
        const onFoot: WorldSave = {
          ...after,
          party: { ...after.party, onBoat: false, currentBoatSprite: null },
        };
        saveWorld(onFoot);
        saveRef.current = onFoot;
      }
    }

    return () => {
      cancelled = true;
      travelHandlerRef.current = null;
      sim?.dispose();
      sim = null;
      simRef.current = null;
      // Painted help screen lives inside the scene, but its keydown
      // listener is registered against `window`. Dispose explicitly
      // before tearing the game down so a scene swap (cross-map link,
      // dungeon transition) doesn't leak the listener.
      helpScreenRef.current?.dispose();
      helpScreenRef.current = null;
      // Quest Log painter — same window-listener teardown concern.
      questLogScreenRef.current?.dispose();
      questLogScreenRef.current = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      stopViewportRefresh();
      if (game) {
        game.destroy(true);
        game = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.kind, state.catalog, state.save]);

  /** Apply a combat outcome back to the world.
   *
   *  Win: the kernel's `resolveSpawnEncounter("won")` removes the
   *  trigger cell's spawn/encounter id + adds it to the appropriate
   *  defeated/destroyed Set. We then snapshot the save (now reflects
   *  the new mutation state) and clear the combat UI.
   *
   *  Loss: the kernel's `resolveSpawnEncounter("fled")` is called to
   *  release the pending-spawn lock, but we IMMEDIATELY navigate to
   *  the end screen. The current save was last written on the link
   *  that led here; the death-screen's "Continue" path reads the
   *  PREVIOUS save (the backup slot saveWorld rolls forward each
   *  time). */
  const onCombatResolved = useCallback((result: CombatResolved) => {
    const sim = simRef.current;
    if (!sim) {
      // Sim was disposed before combat finished — shouldn't happen,
      // but bail out gracefully.
      setCombat(null);
      return;
    }
    if (result.winner === "party") {
      sim.resolveSpawnEncounter("won");
      // Two reconciliations need to land before the save write:
      //   1. World-side mutations from the kernel (unlocked cells,
      //      defeated encounters, destroyed lairs, party position) —
      //      `saveCurrent` snapshots those off the sim.
      //   2. Combat-side mutations to the party (HP/MP/inventory
      //      changes per character, shared stash items consumed, gold
      //      from kills) — `applyCombatResultToSave` reads
      //      `gameState.partyData` which CombatScene mutated in place
      //      during the fight, and folds those deltas into the save's
      //      `members[]` + `party.gold` + `party.inventory`.
      //   3. Quest-step credit — walk accepted quests, advance any
      //      whose current step is a kill targeting monsters that
      //      just fell (and matching the dungeon+level when the
      //      step pins those). Has to read the just-won combat's
      //      monsters list off the React state since the
      //      SpawnEncounter snapshot lives there.
      //
      // Do (2) FIRST so saveRef.current carries the post-fight party
      // before saveCurrent reads it; then (3) layered on top so the
      // step counter lands in the same write.
      if (saveRef.current) {
        saveRef.current = applyCombatResultToSave(saveRef.current);
        // What the fight taught about each kind of enemy → the
        // bestiary, shown in the journal as "Enemies" lore.
        if (result.bestiary && result.bestiary.length > 0) {
          const rec = recordBattle(
            saveRef.current.party.bestiary,
            saveRef.current.party.readLore,
            result.bestiary,
          );
          saveRef.current = {
            ...saveRef.current,
            party: { ...saveRef.current.party, bestiary: rec.bestiary, readLore: rec.readLore },
          };
          if (rec.newNames.length > 0) {
            setLogMessages((prev) => {
              const next = [...prev, `New journal entry: ${rec.newNames.join(", ")} (Enemies).`];
              return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
            });
          }
        }
        // Read combat + catalog off refs rather than the closure-
        // captured state. onCombatResolved is memoized with a
        // narrow dep list, so its closure may have been built
        // before the catalog loaded or before this combat fired;
        // the refs always carry the live values.
        const killCredit = creditKillStep(
          saveRef.current,
          combatRef.current,
          dungeonStateRef.current,
          catalogRef.current?.quests ?? [],
          catalogRef.current?.map?.id ?? null,
        );
        saveRef.current = killCredit.save;
        // Surface every credit the same way the kernel path does —
        // partial credits get a log line, completions get the
        // celebration placard (step-final when the quest's last
        // step just closed, so the "return to giver" prompt fires
        // regardless of which path counted the final kill).
        for (const c of killCredit.credited) {
          if (c.beforeTaken) {
            // A quest not taken yet: recorded in the save, nothing
            // shown (questDoneEarly.ts). Keep the kernel in step.
            if (c.stepCompleted) {
              const d = questDefsRef.current.find((x) => x.id === c.questId);
              const i = d?.steps.findIndex((st) => st.id === c.stepId) ?? -1;
              const qs = questStatesRef.current.get(c.questId);
              if (qs && i >= 0) qs.stepProgress[i] = true;
            }
            continue;
          }
          const creditDef = questDefsRef.current.find((d) => d.id === c.questId);
          if (!c.stepCompleted || stepWorthLogging(c.stepName, creditDef)) setLogMessages((prev) => {
            const line = c.stepCompleted
              ? `Step complete: ${c.stepName}.`
              : `${c.stepName} (${c.killsSoFar}/${c.count}).`;
            const next = [...prev, line];
            return next.length > MAX_LOG
              ? next.slice(next.length - MAX_LOG)
              : next;
          });
          if (c.stepCompleted) {
            const def = questDefsRef.current.find(
              (d) => d.id === c.questId,
            );
            if (c.questCompleted && finishCompletedQuestRef.current(c.questId)) {
              // Auto turned in — "quest complete" placard already fired.
            } else if (c.questCompleted) {
              fireQuestCelebration({
                kind: "step-final",
                questId: c.questId,
                subtitle: returnToGiverSubtitle(def?.giverName),
              });
            } else {
              fireQuestCelebration({
                kind: "step",
                questId: c.questId,
                subtitle: c.stepName,
              });
            }
          }
        }
      }
      saveCurrent();
      if (dungeonStateRef.current) checkDungeonClear(dungeonStateRef.current);
      setCombat(null);
      return;
    }
    // Party wipe — release the pending-spawn so dispose() runs
    // clean, then route to the end screen. The previous save (rolled
    // into the backup slot by the last link save) remains intact.
    sim.resolveSpawnEncounter("fled");
    setCombat(null);
    router.push("/play/end");
  }, [router, saveCurrent, fireQuestCelebration, checkDungeonClear]);

  // Encounter screen wiring. Fight (or a failed Run / Talk) hands the
  // encounter to combat; a successful Run / Talk releases the kernel's
  // pending spawn as "fled" and calms the pursuer for a few steps so
  // it doesn't re-engage on the very next move.
  const onEncounterFight = useCallback(
    (note?: string) => {
      const opts = encounterPrompt;
      if (!opts) return;
      if (note) {
        setLogMessages((prev) => {
          const next = [...prev, note];
          return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
        });
      }
      setEncounterPrompt(null);
      setCombat(opts);
    },
    [encounterPrompt],
  );
  const onEncounterEscape = useCallback(
    (how: "run" | "talk", message: string) => {
      simRef.current?.resolveSpawnEncounter("fled", {
        calmSteps: how === "talk" ? 20 : 8,
        message,
      });
      setEncounterPrompt(null);
    },
    [],
  );
  /** Alive party members with ability scores for the Run / Talk
   *  rolls (catalog character first, custom record as fallback). */
  const encounterRollers = useMemo<EncounterRoller[]>(() => {
    if (!encounterPrompt) return [];
    const cur = saveRef.current ?? state.save;
    const charsById = new Map(
      (state.catalog?.characters ?? []).map((c) => [c.id, c]),
    );
    const out: EncounterRoller[] = [];
    for (const m of cur?.party.members ?? []) {
      if (m.hp <= 0) continue;
      const rec = (charsById.get(m.id) ??
        (m.custom as Record<string, unknown> | null) ??
        {}) as {
        name?: string;
        dexterity?: number;
        intelligence?: number;
        wisdom?: number;
      };
      out.push({
        name: rec.name ?? m.id,
        dexterity: rec.dexterity,
        intelligence: rec.intelligence,
        wisdom: rec.wisdom,
      });
    }
    return out;
  }, [encounterPrompt, state.save, state.catalog]);

  // Lock-dialog wiring — Pick Lock / Cast Knock both call back into
  // the kernel, which mutates the cell + emits a state event the
  // bridge has already processed by the time we re-render.
  const onPickLock = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return null;
    return sim.attemptPickLock();
  }, []);
  const onCastKnock = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return null;
    return sim.attemptKnock();
  }, []);
  const onUseKey = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return null;
    const result = sim.attemptUseKey();
    // A key is a CONSUMABLE that must survive reload, so unlike
    // lockpick charges / MP (in-session sim resources the save
    // doesn't mirror) we remove the spent key from the persisted
    // party inventory here, then checkpoint. The kernel already
    // dropped it from its own copy + unlocked the cell.
    if (result?.success && result.consumedItemId) {
      const save = saveRef.current;
      if (save) {
        const idx = save.party.inventory.findIndex(
          (e) => e.item === result.consumedItemId,
        );
        if (idx >= 0) {
          const nextInventory = consumeOneFromInventory(
            save.party.inventory,
            idx,
            catalogRef.current?.items ?? [],
          );
          saveRef.current = {
            ...save,
            party: { ...save.party, inventory: nextInventory },
          };
        }
      }
      // Persist the unlock + the spent key together (saveCurrent
      // folds in the kernel's unlockedCells from the snapshot and
      // writes the inventory we just updated on saveRef).
      saveCurrent();
    }
    return result;
  }, [saveCurrent]);
  const onLockClose = useCallback(() => {
    const sim = simRef.current;
    sim?.dismissLock();
    setLockEncounter(null);
  }, []);

  /** Start a quest: mark it accepted on the kernel (so a giver tile
   *  stops re-offering), flip the QuestState to "active", ask the sim
   *  to drop any newly-eligible kill-step encounters onto the live
   *  map, persist the accepted-set into the save, and fire the
   *  "New Adventure" celebration placard + sky-blue glow burst.
   *
   *  Shared by every way a quest begins — the giver dialog's Accept,
   *  a notice-board pick, and automatic `start_triggers`. The
   *  celebration is gated on the quest being newly accepted, so a
   *  re-bump of the giver tile (which re-opens the brief) is silent.
   *  `deferFx` holds the glow / retrieve-item / celebration pass for a
   *  beat — used when a trigger fires during a map mount, before the
   *  renderer and item overlays exist. Returns true when newly
   *  accepted. */
  const beginQuest = useCallback(
    (
      id: string,
      opts: {
        /** What the start trigger says, on the placard and in the log. */
        message?: string;
        /** Log that the beat has started. */
        announce?: boolean;
        logLine?: string;
        deferFx?: boolean;
        /** Placard variant — "quest-new" (big, waits for the party
         *  to move) for automatic starts; "quest-accept" otherwise. */
        celebration?: "quest-accept" | "quest-new";
      } = {},
    ): boolean => {
      const sim = simRef.current;
      const qs = questStatesRef.current.get(id);
      const wasAvailable = qs?.status === "available";
      const def = questDefsRef.current.find((d) => d.id === id);
      // Steps done before the quest was taken count now, with their
      // step rewards (questDoneEarly.ts).
      const takenSave = saveRef.current;
      const doneAlready =
        wasAvailable && !!def && !!takenSave &&
        notYetTaken(takenSave, id) &&
        settleStepsDoneBeforeTaken(def);
      const simNew = sim?.markQuestAccepted(id) ?? false;
      if (qs && qs.status === "available") qs.status = "active";
      sim?.refreshQuestPlacements();
      const save = saveRef.current;
      const prev = save?.acceptedQuests ?? [];
      const newlyAccepted = simNew || (wasAvailable && !prev.includes(id));
      if (!newlyAccepted) return false;
      if (save && !prev.includes(id)) {
        const nextSave: WorldSave = { ...save, acceptedQuests: [...prev, id] };
        saveWorld(nextSave);
        saveRef.current = nextSave;
      }
      if (doneAlready && def && qs) {
        // Every step was done before the quest was taken: finish it
        // now — turned in on the spot, or "return to the giver" when
        // the quest asks for that — instead of announcing it as new.
        qs.stepProgress.fill(true);
        qs.status = "completed";
        setLogMessages((p) => {
          const next = [...p, `${def.name}: already done.`];
          return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
        });
        const finish = () => {
          refreshQuestGlow();
          if (!finishCompletedQuestRef.current(id)) {
            fireQuestCelebration({
              kind: "step-final",
              questId: def.id,
              subtitle: returnToGiverSubtitle(def.giverName),
            });
          }
        };
        if (opts.deferFx) window.setTimeout(finish, 450);
        else finish();
        return true;
      }
      const line = opts.announce
        ? beatStartedLine(id, opts.message, questCardData(catalogRef.current, saveRef.current))
        : opts.logLine;
      if (line) {
        setLogMessages((p) => {
          const next = [...p, line];
          return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
        });
      }
      const fx = () => {
        // The beat may put someone on this map; anyone it puts on
        // another map stays in sight until the party leaves.
        const cat = catalogRef.current;
        const now = saveRef.current;
        if (cat && now) {
          for (const [npcId, spot] of adventurePlaces(cat.quests, now)) {
            const was = cat.places.get(npcId);
            if (spot.map !== cat.map.id || (was && was.map === spot.map && was.col === spot.col && was.row === spot.row)) continue;
            const homes = homesOf(cat.allMaps).get(npcId) ?? 0;
            const cell = spot.floor ? cellFor(cat.map.grid as unknown as SimGrid, spot) : spot;
            const questId = spot.captive ? undefined : questsGiven(cat.allMaps).get(npcId);
            if (cell && simRef.current?.placeNpc(npcId, cell, { move: homes <= 1 || was?.map === spot.map, questId })) cat.places.set(npcId, spot);
          }
        }
        // Newly-accepted quest may have kill-step / fetch-step targets
        // already painted on the current map — light them up, and
        // stamp any retrieve-step items onto this map (the helper
        // re-runs the glow so the halo wraps the new icon).
        refreshQuestGlow();
        refreshRetrievePlacements();
        fireQuestCelebration({
          kind: opts.celebration ?? "quest-accept",
          questId: id,
          subtitle: opts.message,
        });
      };
      if (opts.deferFx) window.setTimeout(fx, 450);
      else fx();
      return true;
    },
    [fireQuestCelebration, refreshQuestGlow, refreshRetrievePlacements, settleStepsDoneBeforeTaken],
  );

  /** Fire automatic quest starts (`start_triggers`) for one event.
   *  Every still-available quest with a matching trigger begins
   *  immediately — no dialog — and the player is told with the "New
   *  Quest" placard (subtitle: the trigger's `message`, else the
   *  first step) plus a log line. */
  const runQuestTriggers = useCallback(
    (ev: QuestTriggerEvent, opts: { deferFx?: boolean } = {}) => {
      const hits = questsStartedBy(
        questDefsRef.current,
        questStatesRef.current,
        ev,
      );
      for (const { def, trigger } of hits) {
        beginQuest(def.id, {
          message: trigger.message,
          announce: true,
          deferFx: opts.deferFx,
          celebration: "quest-new",
        });
      }
    },
    [beginQuest],
  );
  /** One step of lingering poison on the map (see memberEffects.ts):
   *  counts down poisoned members' steps, bites every round's worth,
   *  logs each change, and saves only when someone is poisoned. */
  const tickMemberPoison = useCallback(() => {
    const save = saveRef.current;
    if (!save) return;
    const cat = catalogRef.current;
    const charNames = new Map((cat?.characters ?? []).map((c) => [c.id, c.name]));
    const poisonRec = (cat?.effects ?? []).find((e) => e.id === "poisoned") as
      | { params?: { damage_per_turn?: unknown } | null }
      | undefined;
    const dmg = poisonRec?.params?.damage_per_turn;
    const r = tickPoisonOnStep(save.party.members, {
      damagePerTick: typeof dmg === "number" ? dmg : 2,
      nameOf: (m) =>
        (m.custom as { name?: string } | null | undefined)?.name ??
        charNames.get(m.id) ??
        m.id,
    });
    if (!r.changed) return;
    const next: WorldSave = { ...save, party: { ...save.party, members: r.members } };
    saveRef.current = next;
    saveWorld(next);
    if (r.lines.length > 0) {
      const lines = r.lines;
      setLogMessages((prev) => {
        const out = [...prev, ...lines];
        return out.length > MAX_LOG ? out.slice(out.length - MAX_LOG) : out;
      });
    }
  }, []);
  const tickMemberPoisonRef = useRef(tickMemberPoison);
  tickMemberPoisonRef.current = tickMemberPoison;
  const runQuestTriggersRef = useRef(runQuestTriggers);
  runQuestTriggersRef.current = runQuestTriggers;
  /** The overworld / town map the party was last mounted on (null
   *  inside a generated dungeon or before the first mount). The map
   *  mount compares against it to report `leave_map` / `enter_map`
   *  quest triggers. Survives remounts — it's a component ref, and
   *  map changes only bump `reloadKey`. */
  const lastTriggerMapRef = useRef<string | null | undefined>(undefined);

  /** Quest accept — mark the quest accepted on the kernel (so the
   *  trigger tile stops re-offering), flip the QuestState's status
   *  to "active", ask the sim to drop any newly-eligible kill-step
   *  encounters onto the live map, persist the accepted-set into
   *  the save, and fire a celebration placard + sky-blue glow burst
   *  at the party so the player gets a satisfying acknowledgment
   *  that they've taken on the calling. The placard's subtitle
   *  surfaces the first step's name so the player has an immediate
   *  "what next" signal once it fades. */
  const onQuestAccept = useCallback(() => {
    setQuestOffer((current) => {
      if (!current) return null;
      beginQuest(current.questId);
      return null;
    });
  }, [beginQuest]);

  /** Notice board "Take" — start the quest (New Adventure placard + log
   *  line) and re-render the board so the notice drops off the list.
   *  The board stays open for further picks. */
  const [, setBoardTick] = useState(0);
  const onBoardTake = useCallback(
    (questId: string) => {
      const def = questDefsRef.current.find((d) => d.id === questId);
      beginQuest(questId, {
        logLine: `You take the notice: ${def?.name ?? questId}.`,
      });
      setBoardTick((t) => t + 1);
    },
    [beginQuest],
  );

  /** Quest decline / close — routes both "Decline" (offer view) and
   *  "Close" (in-progress / complete view) through the same handler.
   *
   *  In the complete view we ALSO grant rewards: `claimQuestRewards`
   *  atomically flips status to "turned_in" and returns the reward
   *  payload (xp / gold / items) declared on the quest record. We
   *  apply those to the live save:
   *
   *   - **gold** is added to `save.party.gold`
   *   - **items** are appended to `save.party.inventory` as fresh
   *     entries (one row per id — proper stack-merging via
   *     `addToStash` is a follow-up that needs the full item
   *     catalog, which PlayHost doesn't load today)
   *   - **xp** is banked into every alive member's
   *     `SavedCharacterState.exp` via `awardQuestXpWithLevelUps`,
   *     which ALSO applies any level-ups the new total crosses
   *     (same curve + HP/MP gains as combat's awardXp, run
   *     against the saved members directly). Fallen members
   *     (hp <= 0) don't get a share — same "alive only" gate
   *     combat uses. Level gains surface as log-strip lines
   *     behind the reward summary.
   *
   *  Persistence: a single `saveWorld(nextSave)` commits gold +
   *  inventory + the resulting `questStepProgress` (already
   *  written by the `quest_kill_credited` handler on the way to
   *  completion). Status mutation (turned_in) lives in the
   *  questStatesRef and is rebuilt from save.acceptedQuests +
   *  questStepProgress on reload — see the bootstrap pass in the
   *  sim-construction effect. */
  const onQuestDecline = useCallback(() => {
    setQuestOffer((current) => {
      // In the "complete" view, closing the dialog IS the turn-in:
      // grant the quest's rewards in place (the giver cell is where
      // the party is standing). Shares the exact reward path the
      // "discover" auto-turn-in uses.
      if (current?.complete) {
        grantQuestRewardsInPlace(current.questId);
      }
      return null;
    });
  }, [grantQuestRewardsInPlace]);

  // Render shells.
  if (state.kind === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0c0c14] p-8">
        <LoadingNotice visible />
      </main>
    );
  }
  if (state.kind === "no-save") {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-8">
        <p className="text-parchment/70">No save found.</p>
        <Link href="/play" className="text-ember underline">
          Back to title
        </Link>
      </main>
    );
  }
  if (state.kind === "error") {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-8">
        <p className="text-red-300">Failed to load: {state.message}</p>
        <Link href="/play" className="text-parchment/70 underline">
          Back to title
        </Link>
      </main>
    );
  }

  return (
    // Fixed-viewport play frame — no browser-level scroll, ever. The
    // page is a 2-row grid: the canvas stage takes whatever vertical
    // space is left after the footer claims its single auto row, and
    // Phaser's Scale.FIT mode letterboxes the 960×720 game inside
    // whatever rectangle the stage cell ends up at.
    //
    // Why dvh + overflow-hidden instead of min-h-screen + scroll:
    //   - On a short window (or with the mobile address bar visible),
    //     `min-h-screen + flex` stacked padding + footer + a fixed-
    //     aspect 960×720 canvas above the fold, pushing the bottom
    //     log strip and the last row of tiles below the visible area.
    //     The user had to scroll the browser window to see them.
    //   - `h-dvh` is the *dynamic* viewport height — collapses with
    //     the mobile URL bar so we don't lose pixels when it shows,
    //     and grows back when it hides. Static `vh` would clip on
    //     mobile.
    //   - `overflow-hidden` on the outer main is a belt-and-braces
    //     guard against a future child overshooting. Modal overlays
    //     use `fixed inset-0` so they don't share this flow and stay
    //     unaffected.
    //
    // Scope: /play only. The editors live under app/editor/* with
    // their own h-full layout chain and aren't affected by this. */
    <main
      className={`grid h-dvh w-screen ${showSafariNote ? "grid-rows-[auto_1fr]" : "grid-rows-[1fr]"} overflow-hidden bg-[#0c0c14]${touchUi ? " select-none" : ""}`}
      // Touch only: no double-tap zoom, no grey tap flash. Scrolling
      // inside overlays still works (manipulation keeps panning).
      style={
        touchUi
          ? {
              touchAction: "manipulation",
              WebkitTapHighlightColor: "transparent",
              // No iOS long-press callout — press-and-hold shows our
              // tooltips instead (TouchTooltipLayer).
              WebkitTouchCallout: "none",
              // Size the frame to the *visible* viewport (what the
              // browser's toolbars leave), so they never cover the
              // controls or the side column. Until the first
              // measurement the h-dvh class is the fallback.
              ...(visibleViewport
                ? {
                    position: "fixed" as const,
                    top: visibleViewport.top,
                    left: visibleViewport.left,
                    width: visibleViewport.width,
                    height: visibleViewport.height,
                  }
                : null),
              overscrollBehavior: "none",
              // Keep the game clear of the notch / Dynamic Island and
              // the home bar (full-screen Home Screen launch).
              paddingTop: "env(safe-area-inset-top)",
              paddingLeft: "env(safe-area-inset-left)",
              paddingRight: "env(safe-area-inset-right)",
              paddingBottom: "env(safe-area-inset-bottom)",
            }
          : undefined
      }
    >
      {showSafariNote ? <SafariNote onDismiss={dismissSafariNote} /> : null}
      <LoadingNotice visible={loadingBusy} />
      {/* Stage cell — flexible row. Houses the world canvas AND the
       *  combat canvas as absolutely-positioned siblings so toggling
       *  combat is a `display: none` swap rather than a layout shift.
       *  `min-h-0` is the CSS grid idiom for "this row may shrink
       *  below its content"; without it the row's auto size would
       *  push the footer off-screen on tight viewports.
       *
       *  The canvas wrappers themselves are intentionally bare —
       *  Phaser's Scale.FIT + CENTER_BOTH handles the letterboxing
       *  inside the cell, so any aspect-ratio styling on the
       *  wrappers would just fight the game's own scaling. */}
      <div className="relative flex min-h-0 overflow-hidden">
        {/* Left details panel (~20% width) — exploration only; the
         *  battle scene gets the full width (hidden, not unmounted, so
         *  the log keeps its timestamps). The world canvas's
         *  ResizeObserver re-shapes the frame when it appears / goes. */}
        {/* Every touch device (phone AND tablet) gets the controls in
         *  this left column instead of floating over the map. */}
        {touchUi ? <PhoneControlPanel hidden={!!combat} /> : null}
        <PlayExplorationPanel
          hidden={!!combat || touchUi}
          messages={logMessages}
          storyLines={storyLines}
          clockMinutes={clockMinutes}
          startClockMinutes={startClockRef.current}
          onOpenFullLog={() => setLogOpen(true)}
        />
        <div className="relative min-w-0 flex-1">
        {/* World canvas stays mounted under combat so re-rendering it
         *  on resolve doesn't require reloading + reseating sprites.
         *  We just hide it visually + gate movement via overlaysOpenRef.
         *  v1's 960×720 frame is preserved by Phaser internally; the
         *  wrapper just hands it an arbitrary-sized container to
         *  letterbox into. */}
        <div
          ref={containerRef}
          className="absolute inset-0 overflow-hidden"
          style={{ display: combat ? "none" : "block" }}
        />

        {combat && state.save ? (
          <PlayCombatHost
          // Reseat the Phaser game per fight via React's key — every
          // new encounter gets a fresh CombatScene instance with the
          // right monster roster.
          key={`${combat.sourcePos.col},${combat.sourcePos.row}`}
          moduleId={state.save.moduleId}
          monsterIds={combat.monsters}
          // Prefer saveRef.current — it carries every per-step + Party
          // screen mutation (equip swaps, stash moves, effect toggles)
          // that the host deliberately keeps off state.save to avoid
          // forcing a Phaser remount. Without this, combat boots with
          // the pre-mutation snapshot and any post-combat sync writes
          // that stale equipment back over the player's swap.
          save={saveRef.current ?? state.save}
          // If the spawn / encounter authored a `custom_map`, resolve
          // it against the module's maps catalog and feed the
          // CombatScene a cropped 18×16 window of that authored grid.
          // Centering on the map's midpoint biases the action toward
          // the cosmetic centre of the authored arena (the source
          // cell coords are world coords — irrelevant once we've
          // swapped grids). Unknown ids and null fall through to the
          // default generic green-field arena.
          arenaCells={resolveCustomArenaCells(
            combat.customMapId,
            state.catalog?.allMaps ?? [],
          )}
          //
          // Darkness inherits from the *world renderer's current
          // lighting mode* at encounter time — the battle should
          // feel like a continuation of the map the party was on:
          //   - day  → bright battle
          //   - twilight / night → dark battle
          // Reading off the live renderer (rather than recomputing
          // from the clock here) means any future signal that
          // overrides the mode — e.g., interior maps authored as
          // always-dark — will propagate to combat automatically:
          // whatever the world view is showing is what the fight
          // shows. The arena map's own torches are decor only; they
          // never force darkness on.
          darkness={
            (rendererRef.current?.lightingMode ??
              lightingModeFromClock(clockMinutes)) !== "day"
          }
          // Race-derived infravision in combat. Always "armed" — the
          // combat scene's per-actor race check (e.g. dwarves) +
          // darkness gate produce the actual rendering: a dwarf's
          // turn during a night fight tints LOS cells red and lets
          // him target enemies on otherwise-invisible cells; humans
          // on the same turn-order see nothing extra. No effect in
          // daylight fights (darkness gate is false).
          partyInfravisionActive
          phoneLayout={phoneLayout}
          onResolved={onCombatResolved}
        />
      ) : null}
        {touchUi && state.save ? (
          // Combat needs no overlay: the battle scene handles touch
          // itself (tap tiles / icons, in-panel Cancel while aiming).
          // (Exploration controls live in PhoneControlPanel, left.)
          combat || touchUi ? null : <ExplorationTouchControls />
        ) : null}
        </div>
      </div>

      {/* (The old footer hint row under the canvas is gone — play is
       *  edge-to-edge now; the controls live on the H help screen.) */}

      {encounterPrompt && !combat ? (
        <PlayEncounterOverlay
          key={`${encounterPrompt.kind}:${encounterPrompt.roamerId ?? encounterPrompt.placedEncounterId ?? `${encounterPrompt.sourcePos.col},${encounterPrompt.sourcePos.row}`}`}
          options={encounterPrompt}
          roster={summarizeRoster(
            encounterPrompt.monsters,
            state.catalog?.monsters ?? [],
          )}
          members={encounterRollers}
          onFight={onEncounterFight}
          onEscape={onEncounterEscape}
        />
      ) : null}

      {lockEncounter ? (
        <LockDialogOverlay
          options={lockEncounter}
          onPickLock={onPickLock}
          onCastKnock={onCastKnock}
          onUseKey={onUseKey}
          onClose={onLockClose}
        />
      ) : null}

      {chestEncounter && state.catalog ? (() => {
        // Resolve the chest record off the live catalog. A null
        // record means the chest id no longer exists (catalog edit
        // mid-session) — dismiss the dialog silently rather than
        // rendering a broken view.
        const chest = state.catalog.items.find(
          (i) => i.id === chestEncounter.chestId,
        );
        if (!chest) {
          setChestEncounter(null);
          return null;
        }
        // This placement's own stash wins over the container type's
        // default contents (one catalog chest, many different hoards).
        const contents = chestEncounter.loot ?? chest.contents;
        // Pre-resolve per-item display data (name + icon stem) for
        // each line in the chest's contents so the dialog can paint
        // proper labels + sprites without itself reaching back into
        // the catalog.
        const itemDisplay = (contents?.items ?? []).map((row) => {
          const def = state.catalog!.items.find((i) => i.id === row.id);
          return {
            id: row.id,
            name: def?.name,
            icon: def?.icon,
            aflame: def?.aflame,
            qty: row.qty,
          };
        });
        const onOpen = () => {
          // Merge gold + items into the live save in one commit. We
          // read off `saveRef.current` (the kernel mutates it per
          // step; state.save lags by deliberate design — same
          // pattern PartyScreen + Combat + CounterShop use).
          const save = saveRef.current ?? state.save;
          if (!save) {
            setChestEncounter(null);
            return;
          }
          const goldGained = contents?.gold ?? 0;
          let nextInventory = save.party.inventory.map((e) => ({ ...e }));
          for (const row of contents?.items ?? []) {
            const qty = row.qty ?? 1;
            nextInventory = addToInventory(
              nextInventory,
              row.id,
              state.catalog!.items,
              qty,
            );
          }
          const nextSave = {
            ...save,
            party: {
              ...save.party,
              gold: (save.party.gold ?? 0) + goldGained,
              inventory: nextInventory,
            },
          };
          saveRef.current = nextSave;
          saveWorld(nextSave);
          {
            const got = itemDisplay.map((d) =>
              (d.qty ?? 1) > 1 ? `${d.qty}× ${d.name ?? d.id}` : (d.name ?? d.id),
            );
            if (goldGained > 0) got.unshift(`${goldGained} gold`);
            const line =
              got.length > 0
                ? `Opened ${chest.name ?? chest.id}: ${got.join(", ")}.`
                : `Opened ${chest.name ?? chest.id} — it's empty.`;
            setLogMessages((prev) => {
              const next = [...prev, line];
              return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
            });
          }
          // Treasure cue. Fires whether the chest had loot or was
          // empty — the lid-opening sound is the right ack for the
          // player's commit either way, and an empty chest is rare
          // enough that the player will read the dialog before they
          // click. Sfx.play silently no-ops if audio is muted or
          // unavailable, so no need to guard.
          Sfx.play("chest_open");
          // Clear the chest off the live grid via the kernel — this
          // also fires a `state` event so any downstream listeners
          // (visited-cells, glow refresh) see the change.
          simRef.current?.clearCellItem(
            chestEncounter.pos.col,
            chestEncounter.pos.row,
          );
          // Tear down the chest sprite overlay (the same item
          // overlay layer the normal item_picked path uses; the
          // bridge wraps the destroy + Map<col,row> bookkeeping).
          itemOverlayBridgeRef.current?.removeItem(
            chestEncounter.pos.col,
            chestEncounter.pos.row,
          );
          setChestEncounter(null);
        };
        const onLeave = () => {
          // No save mutation. The chest stays in place; the cell's
          // `item` is untouched. The player can come back later.
          setChestEncounter(null);
        };
        return (
          <ChestDialogOverlay
            chestName={chest.name ?? chest.id}
            chestIcon={chest.icon}
            contents={contents}
            itemDisplay={itemDisplay}
            onOpen={onOpen}
            onLeave={onLeave}
          />
        );
      })() : null}

      {questOffer
        ? (
            <QuestDialogOverlay
              quest={questOffer.quest}
              giverName={questOffer.giverName}
              giverSprite={questOffer.giverSprite}
              alreadyAccepted={questOffer.alreadyAccepted}
              stepIdx={questOffer.stepIdx}
              stepCount={questOffer.stepCount}
              activeStepName={questOffer.activeStepName}
              activeStepDescription={questOffer.activeStepDescription}
              doneEarly={questOffer.doneEarly}
              itemName={(id) => state.catalog?.items?.find((it) => it.id === id)?.name || id}
              onAccept={onQuestAccept}
              onDecline={onQuestDecline}
            />
          )
        : null}

      {/* Phones: page-based Help + Quest Log. The canvas-painted
          versions are laid out for a 720-tall frame and end up with
          ~6px text on a phone; these use normal text sizes and scroll
          natively. Same open flags, so gating is unchanged. */}
      {phoneLayout && helpTipsOpen ? (
        <PlayHelpTipsOverlay onClose={() => setHelpTipsOpen(false)} />
      ) : null}
      {phoneLayout && questLogOpen && state.catalog ? (() => {
        const liveSave = saveRef.current ?? state.save;
        return (
          <PlayQuestLogOverlay
            quests={state.catalog.quests}
            acceptedQuests={liveSave?.acceptedQuests ?? []}
            questStepProgress={liveSave?.questStepProgress ?? {}}
            questStepsDone={liveSave?.questStepsDone ?? {}}
            turnedInQuests={liveSave?.turnedInQuests ?? []}
            onClose={() => setQuestLogOpen(false)}
          />
        );
      })() : null}

      {partyScreenOpen && state.save ? (
        <PlayPartyScreenOverlay
          moduleId={state.save.moduleId}
          // Read the LIVE save from saveRef rather than state.save.
          // saveCurrent updates saveRef every step but deliberately
          // does NOT setState (that would force the Phaser mount
          // effect to remount the whole scene per step → flicker).
          // The overlay only mounts on partyScreenOpen flipping
          // true; reading saveRef at that moment gives us the
          // fresh counters (Light duration, HP, MP) for free, and
          // once the screen is open the sim is paused so no further
          // ticks happen.
          save={saveRef.current ?? state.save}
          onClose={() => setPartyScreenOpen(false)}
          // Stash mutations from the Party screen (Use Torch, Send to
          // character, etc.) flow back here. Update saveRef.current so
          // any subsequent kernel write sees the post-mutation party,
          // persist the new value to localStorage, and refresh state.save
          // so the next render of the host (and any open overlays) sees
          // the freshly-mutated save without a reload.
          onMutateSave={(next) => {
            // Capture pre-mutation counters so we can detect Effect
            // toggles (Light spell, Torch, Infravision) and push the
            // change into the running sim — otherwise the kernel's
            // internal `this.party` keeps the old counter and the
            // lighting stays the same until the next map remount.
            const prev = saveRef.current;
            saveRef.current = next;
            saveWorld(next);
            // IMPORTANT: do NOT setState({save: next}) here. The
            // Phaser mount effect's dep list includes state.save —
            // pushing the updated save into React state caused it
            // to remount, which destroyed + recreated the running
            // game. When that happened inside a dungeon, the mount
            // re-spawned the party from `save.party.col/row`
            // (which still points at the overworld entrance, since
            // the dungeon position lives on
            // `save.party.currentDungeon`), so toggling Detect
            // Traps would teleport the party to the dungeon entrance
            // tile. saveRef + the explicit sim.castLightSpell /
            // setInfravisionActive calls below propagate everything
            // the gameplay surfaces care about; state.save stays
            // stable until a legitimate map / dungeon transition
            // bumps reloadKey.
            const sim = simRef.current;
            if (sim && prev) {
              // Cleric's Light spell — castLightSpell reseeds the
              // counter and re-renders lighting in one call. Passing
              // 0 turns the effect off.
              if (
                (next.party.magic_light_steps ?? 0) !==
                (prev.party.magic_light_steps ?? 0)
              ) {
                sim.castLightSpell(next.party.magic_light_steps ?? 0);
              }
              // Equipping / unequipping a Light-granting item (Sun
              // Sword) — relight now rather than on the next step.
              const items = catalogRef.current?.items;
              if (partyItemLight(next, items) !== partyItemLight(prev, items)) {
                sim.refreshLight();
              }
              // Priest's Push spell — castRepelSpell reseeds the
              // repel counter so monsters start fleeing. The cast-
              // time SHOVE happens in onSpellCast below (it carries
              // the spell's own radius / push_distance params).
              // Passing 0 turns the effect off.
              if (
                (next.party.repel_monsters_steps ?? 0) !==
                (prev.party.repel_monsters_steps ?? 0)
              ) {
                sim.castRepelSpell(next.party.repel_monsters_steps ?? 0);
              }
              // Torch — also a party-level light source. Lighting a
              // torch (Use from the stash) or extinguishing one
              // (un-checking it in the Effects panel) lands here.
              // sim.lightTorch seeds torch_steps + triggers a
              // relight in one call.
              if (next.party.torch_steps !== prev.party.torch_steps) {
                sim.lightTorch(next.party.torch_steps);
              }
              // Infravision toggle. setInfravisionActive no-ops when
              // the value hasn't changed AND when no roster member has
              // the racial ability — so calling it unconditionally
              // here is safe.
              if (
                next.party.infravision_active !==
                prev.party.infravision_active
              ) {
                sim.setInfravisionActive(!!next.party.infravision_active);
              }
            }
            // Detect Traps is passive, keyed on who's in the party —
            // refresh when the roster changes (a Thief joins / leaves).
            if (
              prev?.party.members.map((m) => m.id).join() !==
              next.party.members.map((m) => m.id).join()
            ) {
              refreshDetectedTraps();
            }
            // Clock jump — camping through the night advances
            // `clockMinutes` to first light. Sync the host's clock
            // ref + HUD state, and re-derive the lighting band the
            // same way the per-step handler does (map-level
            // overrides and dungeon ambiance still win — sleeping
            // inside a dark dungeon doesn't make the walls glow).
            if (
              prev &&
              typeof next.clockMinutes === "number" &&
              next.clockMinutes !== prev.clockMinutes
            ) {
              const beforeMode = lightingModeFromClock(
                prev.clockMinutes ?? 0,
              );
              clockRef.current = next.clockMinutes;
              setClockMinutes(next.clockMinutes);
              // Re-run the overlay pass so scheduled lairs appear /
              // vanish for the new hour (e.g. resting into daylight
              // hides a night-only graveyard).
              rendererRef.current?.relight();
              const afterMode = lightingModeFromClock(next.clockMinutes);
              const mapOverride = mapForcedLightingMode(
                catalogRef.current?.map,
              );
              if (
                afterMode !== beforeMode &&
                !dungeonStateRef.current &&
                !mapOverride
              ) {
                rendererRef.current?.setLightingMode(afterMode);
              }
            }
          }}
          onSpellCast={(spellId, actionParams) => {
            // Recall (sorcerer) — teleport the whole party to their
            // rune stone, or the journey's start if none was placed.
            // The overlay already deducted MP + committed; we read the
            // freshly-committed anchor from saveRef. Handled before the
            // VFX guard below since the teleport remounts the scene.
            if (spellId === "recall") {
              const save = saveRef.current;
              const anchor =
                save?.party.runeStone ?? save?.party.startLocation ?? null;
              if (save && anchor && anchor.mapId) {
                // Drop any in-dungeon position so the loader mounts the
                // overworld destination map, and move the party to the
                // anchor cell. Mirrors the cross-map link teleport: set
                // currentMapId + cell, persist, then remount.
                const { currentDungeon: _leftBehind, ...restParty } =
                  save.party;
                void _leftBehind;
                const next: WorldSave = {
                  ...save,
                  clockMinutes: clockRef.current,
                  party: {
                    ...restParty,
                    currentMapId: anchor.mapId,
                    col: anchor.col,
                    row: anchor.row,
                  },
                };
                saveWorld(next);
                saveRef.current = next;
                setPartyScreenOpen(false);
                setReloadKey((k) => k + 1);
              }
              return;
            }
            // Paint the spell's animation + play its SFX on the
            // party cell. The overlay is up so the player sees the
            // effect framing the world canvas behind the modal —
            // no need to dismiss the modal first. Wrapped in
            // try/catch so a disposed scene or unready audio
            // context can't bubble up and break the cast flow.
            const r = rendererRef.current;
            const sim = simRef.current;
            if (!r || !sim) return;
            const pos = sim.snapshot().pos;
            const px = pos.col * TILE_SIZE + TILE_SIZE / 2;
            const py = pos.row * TILE_SIZE + TILE_SIZE / 2;
            // Push — the divine shockwave shoves every monster
            // within the spell's radius before the lingering aura
            // (seeded via castRepelSpell in onMutateSave above)
            // takes over. Gameplay first, then VFX, so a render
            // hiccup can't eat the shove.
            if (spellId === "push") {
              const p = (actionParams ?? {}) as {
                radius?: number;
                push_distance?: number;
              };
              sim.pushRoamersAway(
                typeof p.radius === "number" ? p.radius : 5,
                typeof p.push_distance === "number" ? p.push_distance : 3,
              );
            }
            try {
              if (spellId === "push") {
                // Expanding holy shockwave — shield-blue ring +
                // radial burst, with the turn-undead blast SFX
                // (it's the same "divine force" family).
                void glowAura(r.scene, { x: px, y: py }, VFX_COLOURS.shield);
                void radialBurst(
                  r.scene,
                  { x: px, y: py },
                  VFX_COLOURS.shield,
                  VFX_COLOURS.white,
                  48,
                );
                Sfx.play("turn_undead");
              } else if (spellId === "light") {
                // Soft expanding gold ring — matches `buff_aura`
                // in the effect registry and the "Conjures a
                // radiant orb of divine light" flavor in the
                // catalog. Paired with a magic-burst chime so
                // there's an audible cue.
                void glowAura(r.scene, { x: px, y: py }, VFX_COLOURS.buff);
                Sfx.play("magic_burst");
              } else if (spellId === "heal" || spellId === "major_heal") {
                // Rising green sparkles + the dedicated heal SFX.
                // major_heal isn't party-castable today but we
                // tolerate it here so future spell additions
                // (mass_heal, etc.) Just Work without a code change.
                void healingSparkles(r.scene, { x: px, y: py });
                Sfx.play("heal");
              } else {
                // Unknown / unmapped spell — fall back to a generic
                // arcane radial so SOMETHING fires. Better than a
                // silent cast for spells the catalog adds later.
                void radialBurst(
                  r.scene,
                  { x: px, y: py },
                  VFX_COLOURS.arcane ?? 0xa0c8ff,
                );
                Sfx.play("magic_burst");
              }
            } catch {
              /* scene disposed / audio not ready — skip */
            }
          }}
          onReadLore={(loreId) => {
            setPartyScreenOpen(false);
            openLore(loreId);
          }}
          onItemUse={(itemId, detail) => {
            // Camping: close the Party screen and show the camp
            // dialog (campfire + HP / MP restored per member). The
            // campfire burst on the map plays when it's dismissed,
            // so the player actually sees it.
            if (itemId === "camping_supplies" && detail?.campReport) {
              setPartyScreenOpen(false);
              setCampReport(detail.campReport);
              try {
                Sfx.play("rest_complete");
              } catch {
                /* audio not ready */
              }
              return;
            }
            // Mirror of onSpellCast for usable items. Same party-cell
            // pixel math, same try/catch so a disposed scene or
            // unready audio context can't bubble up. Camping
            // supplies and drinkable potions dispatch here; other
            // items (Torch etc.) succeed without a VFX/SFX cue.
            const r = rendererRef.current;
            const sim = simRef.current;
            if (!r || !sim) return;
            const pos = sim.snapshot().pos;
            const px = pos.col * TILE_SIZE + TILE_SIZE / 2;
            const py = pos.row * TILE_SIZE + TILE_SIZE / 2;
            try {
              if (itemId === "camping_supplies") {
                void campfireRest(r.scene, { x: px, y: py });
                Sfx.play("rest_complete");
              } else if (detail?.potionIcon) {
                // Drinking a potion (Antidote today) — flask + gulp
                // cue on the party tile, lifted above the party
                // sprite's depth band like itemPickup.
                Sfx.play("potion_drink");
                void potionDrink(
                  r.scene,
                  { x: px, y: py },
                  { color: potionTint(detail.potionIcon), depth: 320 },
                );
              }
            } catch {
              /* scene disposed / audio not ready — skip */
            }
          }}
          onRaceAbilityFlash={(flash) => {
            // The Tinker / Craft happened inside the modal overlay;
            // the player needs an unmistakable confirmation that
            // something happened — a placard with the item name + a
            // matching SFX + a gold burst on the party tile.
            // `fireQuestCelebration` already handles all three: it
            // enqueues the placard, plays the kind-mapped SFX, and
            // spawns the gold burst on the party's current pixel
            // (via Phaser). Routing through it here keeps the
            // race / class-ability cue in lockstep with the rest of
            // the game's "you-just-did-something" feedback family.
            if (flash.kind === "tinker") {
              fireQuestCelebration({
                kind: "tinker",
                title: `${flash.memberName} tinkers`,
                subtitle: flash.itemName,
              });
            } else if (flash.kind === "craft") {
              // Title carries both the Ranger's name and the
              // ability variant ("Aldric • Craft Fire Arrows")
              // so the player sees WHICH craft fired in addition
              // to what came out of it. Subtitle includes the
              // bundle count (e.g. "Arrows ×20") so the payout
              // size is visible at a glance — matches the way
              // the shop call-out shows bundle quantities.
              const subtitle =
                flash.count > 1
                  ? `${flash.itemName} ×${flash.count}`
                  : flash.itemName;
              fireQuestCelebration({
                kind: "craft",
                title: `${flash.memberName} • ${flash.abilityName}`,
                subtitle,
              });
            } else if (flash.kind === "brew") {
              // Reuses the craft placard kind — structurally a brew
              // is the same beat as a craft (recipe in, finished
              // item out). Title names both the Alchemist and the
              // recipe so the player sees who did what; subtitle
              // is the produced potion's display name.
              fireQuestCelebration({
                kind: "craft",
                title: `${flash.memberName} • ${flash.recipeName}`,
                subtitle: flash.itemName,
              });
            }
          }}
        />
      ) : null}

      {/* Quest celebration placard — renders the head of the queue.
          The component fades itself in/out and calls onDismiss when
          done, at which point we shift the head off so the next
          enqueued placard (if any) gets its turn. */}
      {questCelebrations.length > 0 ? (
        <PlayQuestCelebration
          key={questCelebrations[0].key}
          kind={questCelebrations[0].kind}
          label={questCelebrations[0].label}
          title={questCelebrations[0].title}
          subtitle={questCelebrations[0].subtitle}
          moveTick={celebrationMoveTick}
          onDismiss={() =>
            setQuestCelebrations((prev) => prev.slice(1))
          }
        />
      ) : null}

      {/* Main-quest finale — full-screen celebration + recap. */}
      {finale ? (
        <PlayMainQuestFinale
          recap={finale}
          onDismiss={() => setFinale(null)}
        />
      ) : null}

      {/* Quest Log is painted inside the Phaser scene — see
          PaintedQuestLog and the questLogOpen sync effect that
          drives open(data) / close(). The boolean is still the
          source of truth for `overlaysOpenRef` and the inspector-key
          listener. Live save data is read from `saveRef.current` at
          open time, matching the pattern PartyScreen + Combat +
          CounterShop already use to bypass the stale React
          state.save during a long play session. */}

      {logOpen ? (
        <PlayLogOverlay
          messages={logMessages}
          storyLines={storyLines}
          onClose={() => setLogOpen(false)}
        />
      ) : null}

      {/* Lore reading screen + the J journal. */}
      {loreReading ? (
        <PlayLoreOverlay
          lore={loreReading.lore}
          firstRead={loreReading.firstRead}
          xp={loreReading.xp}
          onClose={() => {
            // A quest started by this reading (`read_lore` trigger)
            // announces once the page is closed, so the New Adventure
            // placard isn't hidden behind the reading screen.
            const loreId = loreReading.lore.id;
            setLoreReading(null);
            creditLoreSteps(loreId);
            runQuestTriggers({ kind: "read_lore", loreId });
          }}
        />
      ) : null}
      {prisonerFreed ? (
        <PlayPrisonerFreedOverlay info={prisonerFreed} onClose={() => setPrisonerFreed(null)} />
      ) : null}
      {trapReport ? (
        <PlayTrapOverlay card={trapReport} onClose={() => setTrapReport(null)} />
      ) : null}
      {pitFall ? (
        <PlayPitFallOverlay
          floorName={pitFall.floorName}
          lines={pitFall.lines}
          onClose={() => setPitFall(null)}
        />
      ) : null}
      {campReport ? (
        <PlayCampRestOverlay
          report={campReport}
          onClose={() => {
            setCampReport(null);
            const r = rendererRef.current;
            const sim = simRef.current;
            if (!r || !sim) return;
            const pos = sim.snapshot().pos;
            try {
              void campfireRest(r.scene, {
                x: pos.col * TILE_SIZE + TILE_SIZE / 2,
                y: pos.row * TILE_SIZE + TILE_SIZE / 2,
              });
            } catch {
              /* scene disposed — skip */
            }
          }}
        />
      ) : null}
      {noticeBoard !== null ? (
        <PlayNoticeBoardOverlay
          title="Notice Board"
          entries={questsOnBoard(
            questDefsRef.current,
            questStatesRef.current,
            noticeBoard,
          ).map((d) => ({
            questId: d.id,
            name: d.name,
            description: wordsOnBoard(d.description, { given: !!d.giverName, start: d.startDialog }),
            postedBy: d.giverName,
            firstStep: d.steps[0]?.name || d.steps[0]?.description || "",
            xp: d.rewards.xp,
            gold: d.rewards.gold,
          }))}
          onTake={onBoardTake}
          onClose={() => setNoticeBoard(null)}
        />
      ) : null}
      {journalOpen ? (
        <PlayJournalOverlay
          entries={journalEntries(
            [
              ...(state.catalog?.lore ?? []),
              // What the party has learned about each enemy, as lore
              // tagged "Enemies" + the enemy's name, with its sprite.
              ...bestiaryLoreRecords(
                (saveRef.current ?? state.save)?.party.bestiary,
                (id) => {
                  const m = state.catalog?.monsters.find((x) => x.id === id);
                  return m
                    ? {
                        sprite: m.sprite ? resolveSpriteUrl(m.sprite) : undefined,
                        description: m.description,
                      }
                    : undefined;
                },
              ),
            ],
            (saveRef.current ?? state.save)?.party.readLore,
          )}
          onClose={() => setJournalOpen(false)}
        />
      ) : null}

      {/* Save menu — ⌘S / Ctrl-S. The live save was snapshotted into
          saveRef when the menu opened; slot writes copy that
          snapshot. */}
      {saveMenuOpen ? (
        <PlaySaveMenuOverlay
          slots={slotSaves}
          onSaveToSlot={(slot) => {
            const save = saveRef.current;
            if (!save) return false;
            const ok = saveToSlot(slot, { ...save, log: liveLog });
            if (ok) setSlotSaves(listSlotSaves());
            return ok;
          }}
          onExport={() => {
            const save = saveRef.current;
            if (save) downloadSaveExport(save);
          }}
          onClose={() => setSaveMenuOpen(false)}
        />
      ) : null}

      {/* Help & Tips is painted inside the Phaser scene now — see
          PaintedHelpScreen and the sync effect that drives open/close
          off `helpTipsOpen`. No React modal lives at this spot
          anymore; the boolean is still the source of truth for
          `overlaysOpenRef` and the inspector-key listener. */}

      {npcDialogId && state.catalog ? (() => {
        const npc = state.catalog.npcs.find((n) => n.id === npcDialogId);
        if (!npc) {
          setNpcDialogId(null);
          return null;
        }
        const counterId = npc.counter;
        // Visit Counter is gated on the catalog actually containing
        // the named counter — bad data falls through to a missing-
        // button rather than a dead click.
        const hasCounter =
          !!counterId &&
          !!state.catalog.counters.find((c) => c.id === counterId);
        // Steal button — Halfling-only, once per NPC. The dialog
        // hides the button entirely (rather than greying it) when
        // unavailable, matching the action-menu convention.
        // Read the LIVE save from saveRef (state.save lags behind
        // quest / loot mutations that don't trigger setState) so
        // freshly-pickpocketed NPCs disappear the button correctly.
        const liveSave = saveRef.current ?? state.save;
        const stealAvailable =
          !!liveSave &&
          canPickpocket(liveSave, state.catalog.characters, npc.id);
        return (
          <PlayNpcDialogOverlay
            // Keyed per NPC so the speech/backstory view resets when
            // the dialog switches to a different person.
            key={npc.id}
            npcName={npc.name ?? npc.id}
            npcSprite={npc.sprite}
            // Tolerant read — a bare dialog object or string (instead
            // of the canonical array) still renders rather than
            // collapsing to the "regards you in silence" fallback.
            dialogs={(() => {
              const meet = npcMeetLines?.npcId === npc.id ? npcMeetLines.lines : [];
              const authored = normalizeNpcDialogs(npc.dialogs);
              // Rolled chatter from the fragment library, appended
              // after anything hand-written (see fragments/npcChatter).
              const cat = state.catalog!;
              const mapNpcIds = new Set<string>();
              for (const row of cat.map.grid) {
                for (const cell of row) {
                  const id = (cell as { npc?: string } | null)?.npc;
                  if (id) mapNpcIds.add(id);
                }
              }
              // {hero}: the first party member's name — custom
              // characters carry their record in the save.
              const leaderId = liveSave?.party.roster[0];
              const leaderCustom = liveSave?.party.members.find((m) => m.id === leaderId)
                ?.custom as { name?: string } | null | undefined;
              const leader =
                leaderCustom ??
                (cat.characters.find((c) => c.id === leaderId) as { name?: string } | undefined);
              const rolled = liveSave
                ? rolledNpcChatter({
                    npc,
                    hasAuthoredLines: meet.length + authored.length > 0,
                    mapNpcs: cat.npcs.filter((n) => mapNpcIds.has(n.id)),
                    fragments: cat.fragments,
                    settings: cat.fragmentSettings,
                    moduleId: liveSave.moduleId,
                    partyIds: liveSave.party.roster,
                    leaderName: leader?.name,
                    day: Math.floor(liveSave.clockMinutes / 1440),
                  })
                : [];
              return [...meet, ...authored, ...rolled];
            })()}
            backstory={
              typeof npc.personal_history === "string"
                ? npc.personal_history
                : undefined
            }
            hasCounter={hasCounter}
            onVisitCounter={() => {
              if (!hasCounter || !counterId) return;
              // Hand the player to the counter overlay. Stamp the
              // current NPC id so the counter's close path can pop
              // back to the same dialog the player came from —
              // matches the player's expectation that Escape walks
              // up the dialog stack one level at a time (same model
              // as the character sheet → Party screen → world map).
              // Tile-walk-into-counter (line ~3285) skips this stamp
              // since there's no parent dialog to return to.
              setCounterReturnToNpcId(npcDialogId);
              // Key the shop to this NPC vendor — stable as they
              // wander, and distinct from any tile-planted counter
              // that happens to share the same catalog id.
              // Inside a generated dungeon the vendor (a trader, a
              // sanctuary keeper) belongs to this run — fresh stock
              // in every new dungeon.
              setCounterStockKeyVal(
                counterStockKey({
                  counterId,
                  npcId: npc.id,
                  location: dungeonStateRef.current ? activeLocationPrefix() : undefined,
                }),
              );
              setNpcDialogId(null);
              setCounterShopId(counterId);
            }}
            canSteal={stealAvailable}
            onSteal={() => {
              const save = saveRef.current;
              const catalog = catalogRef.current;
              if (!save || !catalog) return;
              // Capture pre-attempt totals so we can compute exactly
              // what was lifted (gold delta + new inventory row /
              // bumped stack) and surface it on the placard, without
              // re-parsing the helper's prose message.
              const prevGold = save.party.gold;
              const prevInvByItem = new Map(
                save.party.inventory.map(
                  (e) =>
                    [e.item, e.charges ?? 1] as const,
                ),
              );
              const result = attemptPickpocket(
                save,
                catalog.characters,
                catalog.items.map((i) => ({
                  id: i.id,
                  // PlayItem doesn't model `stackable` in its slim
                  // shape — widen the read so attemptPickpocket's
                  // stacking branch fires on the right items
                  // (Arrows, Lockpicks, etc.) just like the quest /
                  // shop paths do.
                  stackable: (i as { stackable?: boolean }).stackable,
                })),
                npc.id,
              );
              // Surface the outcome in the log regardless of
              // success — refusals ("already pickpocketed") are
              // information the player needs to see.
              setLogMessages((prev) => {
                const next = [...prev, result.message];
                return next.length > MAX_LOG
                  ? next.slice(next.length - MAX_LOG)
                  : next;
              });
              if (result.ok && result.nextSave) {
                saveWorld(result.nextSave);
                saveRef.current = result.nextSave;
                // Diff the new save against pre-attempt totals to
                // figure out what the helper actually awarded.
                // Gold delta wins when non-zero; otherwise scan
                // for the inventory row that gained a charge or
                // appeared fresh. Falls back to the helper's prose
                // message when neither lane changed (defensive —
                // shouldn't happen for an ok result).
                const goldDelta =
                  result.nextSave.party.gold - prevGold;
                let lootLabel = "";
                if (goldDelta > 0) {
                  lootLabel = `+${goldDelta} gold`;
                } else {
                  for (const row of result.nextSave.party.inventory) {
                    const prevQty = prevInvByItem.get(row.item) ?? 0;
                    const newQty = row.charges ?? 1;
                    if (newQty > prevQty) {
                      const def = catalog.items.find(
                        (i) => i.id === row.item,
                      );
                      lootLabel = def?.name ?? row.item;
                      break;
                    }
                  }
                }
                fireQuestCelebration({
                  kind: "pickpocket",
                  // Title is "Stole from {npc}" so the player sees
                  // both verbs in the placard's primary line.
                  title: `Stole from ${npc.name ?? npc.id}`,
                  // Subtitle is the loot — gold delta or item
                  // name. Empty subtitle falls through to a
                  // title-only placard (still informative; an
                  // unknown loot lane is rare).
                  subtitle: lootLabel || undefined,
                });
              }
              // Close the dialog on success so the player can see
              // the placard + log line without the modal in the way.
              // On refusal leave it open so they can read the NPC's
              // chatter or visit the counter.
              if (result.ok) setNpcDialogId(null);
            }}
            onAskToMove={() => {
              // Politely nudge the NPC one tile so the party can get
              // past. The kernel relocates it (and repositions the
              // sprite via the npc_moved event); we surface the
              // outcome in the log and close the dialog on success so
              // the player can step onto the freed tile.
              const sim = simRef.current;
              if (!sim) return;
              const moved = sim.requestNpcMove(npc.id);
              setLogMessages((prev) => {
                const msg = moved
                  ? `${npc.name ?? npc.id} steps aside.`
                  : `There's nowhere for ${npc.name ?? npc.id} to step.`;
                const next = [...prev, msg];
                return next.length > MAX_LOG
                  ? next.slice(next.length - MAX_LOG)
                  : next;
              });
              if (moved) setNpcDialogId(null);
            }}
            onClose={() => setNpcDialogId(null)}
          />
        );
      })() : null}

      {/* Post-quest giver chatter — the standard NPC dialog, opened
          when the party bumps a quest giver whose quest is already
          turned in. No counter / steal / move actions: the giver is
          an ordinary townsperson now, with one line of gratitude. */}
      {giverChatter ? (
        <PlayNpcDialogOverlay
          npcName={giverChatter.name}
          npcSprite={giverChatter.sprite}
          dialogs={[{ id: "post_quest", text: giverChatter.text }]}
          hasCounter={false}
          onVisitCounter={() => undefined}
          onAskToMove={() => {
            // Same polite step-aside regular NPCs offer — the giver
            // is an ordinary townsperson now and shouldn't block a
            // doorway forever. The kernel relocates the cell's quest
            // (+ any co-located npc) tags and repositions the sprite
            // via npc_moved; we log the outcome and close on success
            // so the player can step onto the freed tile.
            const sim = simRef.current;
            if (!sim) return;
            const moved = sim.requestQuestGiverMove(giverChatter.questId);
            setLogMessages((prev) => {
              const msg = moved
                ? `${giverChatter.name} steps aside.`
                : `There's nowhere for ${giverChatter.name} to step.`;
              const next = [...prev, msg];
              return next.length > MAX_LOG
                ? next.slice(next.length - MAX_LOG)
                : next;
            });
            if (moved) setGiverChatter(null);
          }}
          onClose={() => setGiverChatter(null)}
        />
      ) : null}

      {placard ? (
        <LinkPlacard
          placeKind={placard.placeKind}
          name={placard.name}
          description={placard.description}
          explored={placard.explored}
          questTargets={placard.questTargets}
          cleared={placard.cleared}
          reclaimed={placard.reclaimed}
          leavesArea={placard.leavesArea}
          onConfirm={() => {
            const act = pendingPlaceActionRef.current;
            pendingPlaceActionRef.current = null;
            setPlacard(null);
            act?.();
          }}
          onCancel={() => {
            pendingPlaceActionRef.current = null;
            setPlacard(null);
          }}
        />
      ) : null}

      {/* Quest travel reward — waits until every other dialog, the
          encounter prompt and combat have closed, so it lands after
          the giver's last line rather than on top of it. */}
      {pendingTravel &&
      !pendingTravel.deferred &&
      !combat &&
      !encounterPrompt &&
      !questOffer &&
      !lockEncounter &&
      !chestEncounter &&
      npcDialogId === null &&
      giverChatter === null &&
      counterShopId === null &&
      placard === null &&
      finale === null ? (() => {
        const dest = state.catalog?.allMaps.find(
          (m) => m.id === pendingTravel.map,
        );
        return (
          <TravelPlacard
            questName={pendingTravel.questName}
            giverName={pendingTravel.giverName}
            destinationName={dest?.name ?? pendingTravel.map}
            destinationDescription={dest?.description}
            message={pendingTravel.message}
            onTravel={() => {
              const go = travelHandlerRef.current;
              if (!go) return;
              const t = pendingTravel;
              setPendingTravel(null);
              go(t);
            }}
            onLater={() => {
              // Keep the trip (saved, flagged deferred) and put the
              // placard down. The "Travel to …" button below — or
              // talking to the giver — brings it back.
              const destName = dest?.name ?? pendingTravel.map;
              setPendingTravel({ ...pendingTravel, deferred: true });
              const giver =
                questStatesRef.current.get(pendingTravel.questId)?.status ===
                "turned_in"
                  ? pendingTravel.giverName.trim()
                  : "";
              const line = giver
                ? `The way to ${destName} will wait. When you're ready, use the Travel button or talk to ${giver}.`
                : `The way to ${destName} will wait. When you're ready, use the Travel button.`;
              setLogMessages((prev) => {
                const next = [...prev, line];
                return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
              });
            }}
          />
        );
      })() : null}

      {/* A trip the player put off ("Later") — a standing button to
          bring the travel placard back. Hidden while anything modal is
          up so it never competes with a dialog. */}
      {pendingTravel?.deferred &&
      !combat &&
      !encounterPrompt &&
      !questOffer &&
      !lockEncounter &&
      !chestEncounter &&
      npcDialogId === null &&
      giverChatter === null &&
      counterShopId === null &&
      placard === null &&
      finale === null ? (
        <button
          type="button"
          onClick={() => setPendingTravel({ ...pendingTravel, deferred: false })}
          className="fixed bottom-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-amber-300/60 bg-ink/90 px-4 py-1.5 text-sm text-amber-100 shadow-lg shadow-amber-300/20 hover:bg-amber-300/15"
          title={`Reward from “${pendingTravel.questName}” — travel when you're ready.`}
        >
          ⚜ Travel to{" "}
          {state.catalog?.allMaps.find((m) => m.id === pendingTravel.map)?.name ??
            pendingTravel.map}
        </button>
      ) : null}

      {counterShopId && state.catalog && state.save ? (() => {
        const counter = state.catalog.counters.find(
          (c) => c.id === counterShopId,
        );
        if (!counter) {
          // Catalog disappeared between open + render (module
          // reload, defensive). Drop the overlay so the player
          // isn't stuck.
          setCounterShopId(null);
          return null;
        }
        // Peak HP/MP per character id — temple services (Heal All
        // HP, Restore All MP, Raise Dead) compare against these to
        // know whether each member has work to be done AND where to
        // clamp on apply. Source of truth is `save.party.members[].
        // max_hp / max_mp`: the load effect backfills those from
        // the catalog at first sight (line ~1273) and combat's
        // post-fight `applyMemberDeltas` keeps them current through
        // level-up bumps. The catalog characters themselves are NOT
        // a usable source — `loadCatalog` overwrites their `hp` /
        // `mp` fields with the SAVE'S LIVE values for the sim's
        // benefit, so reading `c.hp` here would (and did) yield the
        // current wounded value masquerading as a peak, collapsing
        // every `m.mp < max` check to `5 < 5` = false and greying
        // out Restore-All-MP even when the wizard clearly needed
        // restoration. Only fall back to the catalog (likely also
        // live by then) when the save predates the max_hp/max_mp
        // fields entirely.
        const maxHpById = new Map<string, number>();
        const maxMpById = new Map<string, number>();
        const memberNameById = new Map<string, string>();
        const catalogById = new Map(
          state.catalog.characters.map((c) => [c.id, c] as const),
        );
        for (const m of (saveRef.current ?? state.save).party.members) {
          const fallback = catalogById.get(m.id);
          const peakHp =
            typeof m.max_hp === "number"
              ? m.max_hp
              : typeof fallback?.hp === "number"
                ? fallback.hp
                : undefined;
          const peakMp =
            typeof m.max_mp === "number"
              ? m.max_mp
              : typeof fallback?.mp === "number"
                ? fallback.mp
                : undefined;
          if (typeof peakHp === "number") maxHpById.set(m.id, peakHp);
          if (typeof peakMp === "number") maxMpById.set(m.id, peakMp);
          // Display name for the temple counter's party panel.
          // Source of truth is the catalog character (`characters
          // .json`); custom characters carry their name on `m.custom`.
          const customName = (m.custom as { name?: string } | null)?.name;
          const name = customName ?? fallback?.name;
          if (typeof name === "string" && name.length > 0) {
            memberNameById.set(m.id, name);
          }
        }
        return (
          <PlayCounterShopOverlay
            counter={counter}
            stockKey={counterStockKeyVal ?? counter.id}
            save={saveRef.current ?? state.save}
            items={state.catalog.items}
            maxHpById={maxHpById}
            maxMpById={maxMpById}
            memberNameById={memberNameById}
            onMutateSave={(next) => {
              saveRef.current = next;
              saveWorld(next);
              // No setState here for the same reason
              // PlayPartyScreenOverlay omits it — the Phaser mount
              // effect depends on state.save, and re-running it
              // mid-shop would tear down the world canvas behind
              // the modal. The shop's own commit() pushes into its
              // liveSave so the UI updates immediately.
            }}
            onClose={() => {
              // Close the counter, then — if the player got here
              // via an NPC's Visit Counter button — re-open that
              // NPC's dialog. The id was captured at the moment we
              // opened the counter; clearing it here makes the
              // restore one-shot (a future Esc inside the
              // re-opened NPC dialog goes back to the map, not
              // back into the counter we just left).
              setCounterShopId(null);
              if (counterReturnToNpcId) {
                setNpcDialogId(counterReturnToNpcId);
                setCounterReturnToNpcId(null);
              }
            }}
          />
        );
      })() : null}
      {touchUi ? <TouchTooltipLayer /> : null}
      {touchUi ? <RotateDevicePrompt /> : null}
    </main>
  );
}

const meetBeatOf = (def: QuestDef): MeetBeat => ({
  given: !!def.giverNpcId,
  posted: def.boards.length > 0,
  start: def.startDialog,
  end: def.endDialog,
});

// ── Catalog loading ──────────────────────────────────────────────────

/** Load every catalog the kernel + scene need to render the saved
 *  current map. Throws on a missing map or unreadable module data so
 *  the host's error state surfaces the problem cleanly. */
async function loadCatalog(save: WorldSave): Promise<LoadedCatalog> {
  const src = getModuleSource();
  const moduleId = save.moduleId;
  const [
    mapTilesLayers,
    mapsLayers,
    charactersLayers,
    racesLayers,
    classesLayers,
    effectsLayers,
    monstersLayers,
    encountersLayers,
    spawnsLayers,
    spellsLayers,
    itemsLayers,
    abilitiesLayers,
    recipesLayers,
    dungeonsLayers,
    questsLayers,
    npcsLayers,
    countersLayers,
    trapsLayers,
    logEventsLayers,
    loreLayers,
    fragmentsLayers,
  ] = await Promise.all([
    src.loadModelLayers(moduleId, "map_tiles"),
    src.loadModelLayers(moduleId, "maps"),
    src.loadModelLayers(moduleId, "characters").catch(() => null),
    src.loadModelLayers(moduleId, "races").catch(() => null),
    src.loadModelLayers(moduleId, "character_classes").catch(() => null),
    src.loadModelLayers(moduleId, "effects").catch(() => null),
    src.loadModelLayers(moduleId, "monsters").catch(() => null),
    src.loadModelLayers(moduleId, "encounters").catch(() => null),
    src.loadModelLayers(moduleId, "spawns").catch(() => null),
    src.loadModelLayers(moduleId, "spells").catch(() => null),
    src.loadModelLayers(moduleId, "items").catch(() => null),
    src.loadModelLayers(moduleId, "abilities").catch(() => null),
    src.loadModelLayers(moduleId, "recipes").catch(() => null),
    src.loadModelLayers(moduleId, "dungeons").catch(() => null),
    src.loadModelLayers(moduleId, "quests").catch(() => null),
    src.loadModelLayers(moduleId, "npcs").catch(() => null),
    src.loadModelLayers(moduleId, "counters").catch(() => null),
    src.loadModelLayers(moduleId, "traps").catch(() => null),
    src.loadModelLayers(moduleId, "log_events").catch(() => null),
    src.loadModelLayers(moduleId, "lore").catch(() => null),
    src.loadModelLayers(moduleId, "fragments").catch(() => null),
  ]);

  const paletteDoc = (mergeModel(
    "map_tiles",
    mapTilesLayers.inherited,
    mapTilesLayers.ownFile,
  ) ?? {}) as { map_tiles?: PlayCell[] };
  const palette = paletteDoc.map_tiles ?? [];

  // PUBLISHED CONTENT ONLY. The game deliberately ignores the
  // editor's localStorage drafts — every catalog here reads the
  // on-disk module JSON, so what the player sees is exactly what
  // has been published. Draft content stays visible inside the
  // editor (including its sim mode); Publish is the doorway into
  // the game. This used to draft-overlay maps/dungeons/npcs, which
  // made play disagree with the published module in confusing ways.
  const mapsDoc = (mergeModel(
    "maps",
    mapsLayers.inherited,
    mapsLayers.ownFile,
  ) ?? {}) as { maps?: PlayMapRecord[] };
  const allMaps = mapsDoc.maps ?? [];
  const mapId = save.party.currentMapId;
  const found = allMaps.find((m) => m.id === mapId);
  if (!found) {
    throw new Error(`Map "${mapId}" not found in module "${moduleId}".`);
  }
  // Cell hydration — string cells (legacy) and field-light objects
  // backfill from the palette. Mirrors MapEditor's load path so the
  // play side reads identical content.
  const paletteById = new Map(palette.map((t) => [t.id, t]));
  const grid: PlayCell[][] = found.grid.map((row) =>
    row.map((cell) => {
      const raw = cell as unknown;
      if (typeof raw === "string") {
        const tpl = paletteById.get(raw);
        return tpl ? { ...tpl } : ({ id: raw, walkable: true } as PlayCell);
      }
      const obj = raw as PlayCell;
      const tpl = paletteById.get(obj.id);
      return tpl ? { ...tpl, ...obj } : { ...obj };
    }),
  );
  const map: PlayMapRecord = { ...found, grid };

  // Custom characters from the save are merged into the catalog so
  // the kernel can resolve them by id alongside module-supplied ones.
  const charsDoc = (mergeModel(
    "characters",
    charactersLayers?.inherited ?? [],
    charactersLayers?.ownFile ?? null,
  ) ?? {}) as { characters?: SimCharacter[] };
  const moduleCharacters = charsDoc.characters ?? [];
  const customCharacters: SimCharacter[] = [];
  for (const m of save.party.members) {
    if (!m.custom) continue;
    // The CharacterRecord shape from the editor maps cleanly onto
    // SimCharacter — both share id/name/class/race/level/hp/mp/sprite
    // and the stat fields. Cast through unknown to bridge the
    // structural overlap without dragging in the editor's type.
    customCharacters.push(m.custom as unknown as SimCharacter);
  }
  const characters = [...moduleCharacters, ...customCharacters];
  // Apply the saved HP/MP/level onto each catalog character so a
  // player mid-adventure returns at the right health AND at the
  // right level. Level matters for the lock-dialog's Knock-spell
  // eligibility check (`m.level < spell.min_level`) — without this
  // sync a wizard who level-ups from L1 to L2+ in play would still
  // look L1 to `findKnockCaster` and the Cast Knock row would say
  // "no eligible caster" even with full MP. inventory + effects
  // tracked separately on SavedCharacterState — kernel doesn't yet
  // consume per-character runtime inventory, so we leave it on the
  // save for the future inventory UI.
  for (const m of save.party.members) {
    const c = characters.find((cc) => cc.id === m.id);
    if (!c) continue;
    c.hp = m.hp;
    c.mp = m.mp;
    if (typeof m.level === "number") c.level = m.level;
  }

  const racesDoc = (mergeModel(
    "races",
    racesLayers?.inherited ?? [],
    racesLayers?.ownFile ?? null,
  ) ?? {}) as { races?: SimRace[] };
  const classesDoc = (mergeModel(
    "character_classes",
    classesLayers?.inherited ?? [],
    classesLayers?.ownFile ?? null,
  ) ?? {}) as { character_classes?: SimCharacterClass[] };
  const effectsDoc = (mergeModel(
    "effects",
    effectsLayers?.inherited ?? [],
    effectsLayers?.ownFile ?? null,
  ) ?? {}) as { effects?: SimEffect[] };
  const monstersDoc = (mergeModel(
    "monsters",
    monstersLayers?.inherited ?? [],
    monstersLayers?.ownFile ?? null,
  ) ?? {}) as { monsters?: SimMonsterRef[] };
  const encountersDoc = (mergeModel(
    "encounters",
    encountersLayers?.inherited ?? [],
    encountersLayers?.ownFile ?? null,
  ) ?? {}) as { encounters?: SimEncounterRef[] };
  const spawnsDoc = (mergeModel(
    "spawns",
    spawnsLayers?.inherited ?? [],
    spawnsLayers?.ownFile ?? null,
  ) ?? {}) as { spawns?: SimSpawn[] };
  const spellsDoc = (mergeModel(
    "spells",
    spellsLayers?.inherited ?? [],
    spellsLayers?.ownFile ?? null,
  ) ?? {}) as { spells?: SimSpell[] };
  // Knock — the lock dialog's Cast Knock row needs the canonical
  // spell record. Looked up by id; falls back to action match for
  // modules that haven't standardised on "knock" as the spell id.
  const knockSpell =
    (spellsDoc.spells ?? []).find(
      (s) => s.id === "knock" || s.action === "knock",
    ) ?? null;
  // Items — only the id + icon are needed for cell.item overlay
  // resolution. The full item record (slots, durability, etc.) is
  // a v1battle concern handled by the combat seeder.
  const itemsDoc = (mergeModel(
    "items",
    itemsLayers?.inherited ?? [],
    itemsLayers?.ownFile ?? null,
  ) ?? {}) as { items?: PlayItem[] };
  // Abilities catalog — read by per-step passive helpers (Herbalism
  // today). Loose typing because each consumer reads its own
  // params subset; merging plus a graceful empty fallback so a thin
  // module without abilities still loads.
  const abilitiesDoc = (mergeModel(
    "abilities",
    abilitiesLayers?.inherited ?? [],
    abilitiesLayers?.ownFile ?? null,
  ) ?? {}) as {
    abilities?: Array<{
      id: string;
      name?: string;
      params?: Record<string, unknown> | null;
    }>;
  };
  // Recipes catalog — read by the Alchemist's brew_potion picker.
  // Same merge pattern as items / abilities; missing-module
  // tolerated (the picker just renders an empty list).
  const recipesDoc = (mergeModel(
    "recipes",
    recipesLayers?.inherited ?? [],
    recipesLayers?.ownFile ?? null,
  ) ?? {}) as {
    recipes?: Array<{
      id: string;
      name?: string;
      result_item: string;
      reagents: Record<string, number>;
    }>;
  };
  const dungeonsDoc = (mergeModel(
    "dungeons",
    dungeonsLayers?.inherited ?? [],
    dungeonsLayers?.ownFile ?? null,
  ) ?? {}) as { dungeons?: DungeonRecord[] };
  const questsDoc = (mergeModel(
    "quests",
    questsLayers?.inherited ?? [],
    questsLayers?.ownFile ?? null,
  ) ?? {}) as { quests?: SimQuestRef[] };
  // NPC catalog — the play scene paints `sprite` over any cell whose
  // `npc` field resolves here. Identity (id, name) carries through
  // for future dialog overlays. Loose typing because the underlying
  // record has more fields (counter, dialogs, etc.) that the
  // overlay doesn't read.
  const npcsDoc = (mergeModel(
    "npcs",
    npcsLayers?.inherited ?? [],
    npcsLayers?.ownFile ?? null,
  ) ?? {}) as { npcs?: PlayNpc[] };
  // Counters catalog — looked up by cell.counter or npc.counter at
  // counter_encountered / npc_encountered time. The play host
  // hands the matched record to PlayCounterShopOverlay.
  const countersDoc = (mergeModel(
    "counters",
    countersLayers?.inherited ?? [],
    countersLayers?.ownFile ?? null,
  ) ?? {}) as { counters?: PlayCounter[] };
  // Trap catalog — resolved on trap_triggered. Cells carry a
  // `trap_id` into the kernel; legacy boolean traps resolve to the
  // default record (see src/play/traps.ts).
  const trapsDoc = (mergeModel(
    "traps",
    trapsLayers?.inherited ?? [],
    trapsLayers?.ownFile ?? null,
  ) ?? {}) as { traps?: TrapRecord[] };
  const logEventsDoc = (mergeModel(
    "log_events",
    logEventsLayers?.inherited ?? [],
    logEventsLayers?.ownFile ?? null,
  ) ?? {}) as { log_events?: unknown };
  const loreDoc = (mergeModel(
    "lore",
    loreLayers?.inherited ?? [],
    loreLayers?.ownFile ?? null,
  ) ?? {}) as { lore?: unknown };

  // Module manifest — pull the default soundtrack playlist, walking
  // the extends chain so a parent module's playlist propagates to
  // every child unless the child overrides. Leaf wins; first
  // non-empty list along the chain is the resolved value. Drafts
  // are preferred over on-disk files at each level so unpublished
  // edits also reach the player.
  let moduleSoundtrack: string[] = [];
  try {
    moduleSoundtrack = await src.resolveModuleSoundtrack(moduleId);
  } catch {
    // Silent — silence is a fine default if the manifest read fails.
  }

  // Module-level exploration sight radius (settings.sight_radius),
  // resolved up the extends chain. Empty object on failure → the
  // renderer falls back to DEFAULT_SIGHT_RADIUS for every mode.
  let sightRadius: Partial<Record<"day" | "twilight" | "night", number>> = {};
  try {
    sightRadius = await src.resolveModuleSightRadius(moduleId);
  } catch {
    // Silent — engine defaults apply if the manifest read fails.
  }

  // Exploration XP amounts (settings.exploration_xp up the chain).
  let explorationXp: ExplorationXpSettings = { ...DEFAULT_EXPLORATION_XP };
  try {
    explorationXp = await src.resolveModuleExplorationXp(moduleId);
  } catch {
    // Silent — engine defaults apply if the manifest read fails.
  }

  // Fragment library + settings.fragments (rolled NPC chatter). Only
  // Ready lines are ever used; absent file / settings → no chatter.
  const fragmentsDoc = (mergeModel(
    "fragments",
    fragmentsLayers?.inherited ?? [],
    fragmentsLayers?.ownFile ?? null,
  ) ?? {}) as { fragments?: unknown };
  let fragmentSettings: FragmentSettings = DEFAULT_FRAGMENT_SETTINGS;
  try {
    fragmentSettings = await src.resolveModuleFragmentSettings(moduleId);
  } catch {
    // Silent — no chatter if the manifest read fails.
  }

  // People an adventure under way has put somewhere (adventurePlaces.ts).
  const places = adventurePlaces(questsDoc.quests ?? [], save);
  standInPlaces(map.grid as unknown as SimGrid, map.id, places, homesOf(allMaps), questsGiven(allMaps));

  return {
    map,
    allMaps,
    places,
    palette,
    characters,
    races: racesDoc.races ?? [],
    classes: classesDoc.character_classes ?? [],
    effects: effectsDoc.effects ?? [],
    monsters: monstersDoc.monsters ?? [],
    encounters: encountersDoc.encounters ?? [],
    spawns: spawnsDoc.spawns ?? [],
    dungeons: dungeonsDoc.dungeons ?? [],
    // Fan out any "spelunking" template steps (a single `reach` step
    // pinned to a dungeon with no concrete level) into one reach step
    // per floor, using the dungeon's authored floor count. Pure +
    // idempotent — non-spelunking quests pass straight through.
    quests: expandSpelunkingQuests(
      questsDoc.quests ?? [],
      dungeonsDoc.dungeons ?? [],
    ),
    npcs: npcsDoc.npcs ?? [],
    counters: countersDoc.counters ?? [],
    knockSpell,
    items: itemsDoc.items ?? [],
    abilities: abilitiesDoc.abilities ?? [],
    recipes: recipesDoc.recipes ?? [],
    traps: trapsDoc.traps ?? [],
    logEvents: normalizeLogEvents(logEventsDoc.log_events),
    lore: normalizeLore(loreDoc.lore),
    moduleSoundtrack,
    sightRadius,
    explorationXp,
    fragments: normalizeFragments(fragmentsDoc.fragments),
    fragmentSettings,
  };
}

/** Grant one-time exploration XP to every living member of `save`'s
 *  party, running the same level-up math as quest rewards. Pure —
 *  returns the next save plus any level-up events for the log. */
function applyExplorationXp(
  save: WorldSave,
  catalog: Pick<LoadedCatalog, "characters" | "classes" | "races">,
  xp: number,
): { save: WorldSave; levelUps: ReadonlyArray<QuestLevelUpEvent> } {
  if (xp <= 0) return { save, levelUps: [] };
  const res = awardQuestXpWithLevelUps(
    save.party.members,
    xp,
    catalog.characters as unknown as ReadonlyArray<QuestXpCharacterRef>,
    catalog.classes as unknown as ReadonlyArray<RawClass>,
    catalog.races as unknown as ReadonlyArray<QuestXpRaceRef>,
  );
  if (!res.changed) return { save, levelUps: [] };
  return {
    save: { ...save, party: { ...save.party, members: res.nextMembers } },
    levelUps: res.levelUps,
  };
}

/** Map id treated as the project-wide fallback battle arena. Lives
 *  in the `default` module so every module inherits it through the
 *  extends chain. When a spawn / encounter doesn't author a
 *  `custom_map` — or authors an id that no longer resolves —
 *  resolveCustomArenaCells falls back to this map's grid instead of
 *  the combat scene's hard-coded green field. Authors can override
 *  by adding their own map with the same id higher in the chain. */
const DEFAULT_BATTLE_ARENA_ID = "default_battle_arena";

/**
 * Resolve a spawn / encounter's `custom_map` Map id to the
 * `arenaCells` matrix CombatScene consumes.
 *
 * Resolution order:
 *   1. Authored `custom_map` id, if set AND it resolves in the
 *      catalog. A set-but-unknown id falls through to step 2
 *      (typoed ids see the themed default arena rather than the
 *      engine's generic green field — friendlier than silently
 *      using the wrong terrain).
 *   2. The conventional `default_battle_arena` map id, which the
 *      `default` module ships and every other module inherits via
 *      the `extends` chain.
 *   3. `undefined` — the combat scene falls back to its built-in
 *      dark-green-fill arena. Only triggers when even the default
 *      module is missing the map (e.g. a stripped-down test
 *      module).
 *
 * `buildCustomArenaCells` places the source map's (0, 0) at arena
 * (1, 1) so the perimeter-wall ring the combat scene paints
 * unconditionally doesn't eat the map's leftmost column + topmost
 * row. Effective drawing canvas is the 16×14 interior.
 */
function resolveCustomArenaCells(
  customMapId: string | null,
  maps: ReadonlyArray<PlayMapRecord>,
):
  | ReadonlyArray<ReadonlyArray<ReturnType<typeof buildArenaCells>[number][number]>>
  | undefined {
  if (customMapId) {
    const map = maps.find((m) => m.id === customMapId);
    if (map) return buildCustomArenaCells(map.grid);
    // Authored id doesn't resolve — fall through to the default
    // arena below rather than silently using the engine's generic
    // green field. Typoed custom_map values still see a themed
    // arena, which makes the bug easier to spot too.
  }
  const fallback = maps.find((m) => m.id === DEFAULT_BATTLE_ARENA_ID);
  if (!fallback) return undefined;
  return buildCustomArenaCells(fallback.grid);
}


/**
 * Locate the (col, row) of a level's "stairs-down" cell — either
 * the standard stairs tile.
 * Returns null when the level doesn't carry one (e.g. the bottom
 * floor of a single-level dungeon). Used by the ascent
 * branch in `handleLinked` so going up from floor N lands the
 * party on floor N-1's stairs-down — i.e. the spot they descended
 * from — rather than the floor's entrance.
 */
function findStairsDownCell(
  level: DungeonLevel,
): { col: number; row: number } | null {
  for (let r = 0; r < level.tiles.length; r++) {
    const row = level.tiles[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      const tid = row[c];
      if (tid === TILE_STAIRS_DOWN) {
        return { col: c, row: r };
      }
    }
  }
  return null;
}

/**
 * Mirror an in-memory DungeonSession into the JSON-safe
 * SavedDungeonSession shape WorldSave expects. Flattens the levels'
 * internal Sets (openedChests, triggeredTraps, etc.) and every
 * floor's mutation Sets so the result round-trips through
 * localStorage cleanly. Pure — produces a fresh object.
 */
function snapshotDungeonForSave(
  session: ReturnType<typeof peekDungeonSession>,
) {
  if (!session) return null;
  const floors = Array.from(session.floors.entries()).map(
    ([floorIdx, state]) => ({
      floorIdx,
      state: {
        unlockedCells: Array.from(state.unlockedCells),
        defeatedEncounters: Array.from(state.defeatedEncounters),
        destroyedLairs: Array.from(state.destroyedLairs),
        pickedItemCells: Array.from(state.pickedItemCells ?? []),
      },
    }),
  );
  return {
    dungeonId: session.dungeonId,
    instanceId: session.instanceId,
    seed: session.seed,
    levels: serialiseDungeonLevels(session.levels as unknown[]),
    floors,
  };
}

/**
 * Build the catalog the kernel should mount when the party is
 * inside a dungeon. Overlays the base (overworld) catalog with:
 *
 *   - `map` swapped for the current dungeon floor's synthetic map
 *     (built via `dungeonLevelToMap` from the generated DungeonLevel)
 *   - `allMaps` extended with that floor record so any inner lookup
 *     can find it by id
 *   - `spawns` zeroed — procedurally generated dungeons place their
 *     monsters as inline encounters, not as lairs
 *   - `encounters` extended with one synthetic SimEncounterRef per
 *     placed dungeon monster, sprite-resolved from the monsters
 *     catalog so the placed-encounter renderer draws the real
 *     creature instead of a red marker
 *
 * Pure — the dungeonStateRef is the caller's concern. The result is
 * a fresh LoadedCatalog object; the base is not mutated.
 */
function buildDungeonCatalog(
  baseCatalog: LoadedCatalog,
  dungeon: DungeonState,
): LoadedCatalog {
  const lvl = dungeon.levels[dungeon.floorIdx];
  // Every dungeon cell's art resolves through the module's `map_tiles`
  // palette — build the id → sprite lookup the converter needs from the
  // palette the loader already materialized.
  const paletteSprites = new Map<string, string>();
  for (const tile of baseCatalog.palette) {
    if (tile.id && tile.sprite) paletteSprites.set(tile.id, tile.sprite);
  }
  const dungeonMap = dungeonLevelToMap(lvl, {
    dungeonId: dungeon.dungeonId,
    floorIdx: dungeon.floorIdx,
    totalFloors: dungeon.levels.length,
    paletteSprites,
  });
  const spriteByMonsterId = new Map(
    baseCatalog.monsters.map((m) => [m.id, m.sprite]),
  );
  // Authored encounter descriptions, looked up by name off the LIVE
  // catalog (the dungeon session only stores the encounter's name), so
  // the encounter screen shows the editor text — even for floors that
  // were generated before the description was written.
  const encDescriptionByName = new Map<string, string>();
  for (const e of baseCatalog.encounters) {
    const d = (e as { description?: unknown }).description;
    if (typeof d === "string" && d.trim() && !encDescriptionByName.has(e.name)) {
      encDescriptionByName.set(e.name, d.trim());
    }
  }
  const dungeonEncs: SimEncounterRef[] = dungeonEncounterRefs(
    lvl,
    spriteByMonsterId,
  ).map((e) => ({
    id: e.id,
    name: e.name,
    // The real encounter id, so kill steps credit dungeon fights.
    catalog_id: e.catalog_id,
    description: encDescriptionByName.get(e.name),
    monster_party_tile: e.monster_party_tile,
    monsters: e.monsters,
    // Preserve the per-entry tint so quest-target placements
    // arrive at the kernel + renderer with their gold halo intact.
    // A prior pass through this map() dropped the field silently,
    // which is why the halo never appeared.
    tint: e.tint,
    // The dungeon's battle map for this group (or the encounter's own).
    custom_map: e.custom_map ?? null,
  }));
  // The synthetic dungeon map record is structurally compatible with
  // PlayMapRecord — id / name / width / height / grid — and the cells
  // already carry the same shape PlayCell expects. Cast through to
  // satisfy the typed shell without dragging the DungeonMapCell type
  // into the overworld surface.
  const asPlayMap = dungeonMap as unknown as PlayMapRecord;
  // An adventure's people on this floor (adventurePlaces.ts).
  standInPlaces(dungeonMap.grid as unknown as SimGrid, dungeonMap.id, baseCatalog.places, new Map(), questsGiven(baseCatalog.allMaps));
  return {
    ...baseCatalog,
    map: asPlayMap,
    allMaps: [...baseCatalog.allMaps, asPlayMap],
    spawns: [],
    encounters: [...baseCatalog.encounters, ...dungeonEncs],
  };
}

/**
 * Walk every accepted quest and credit EVERY incomplete kill step the
 * just-resolved combat satisfies — regardless of the step's position
 * in the list. This is the order-independent model: clearing step 3
 * before steps 1-2 credits step 3 immediately and it sticks (tracked
 * by the step's stable id in `save.questStepsDone`, with the legacy
 * `questStepProgress` integer kept in sync as a leading-run count).
 *
 * A step is credited when ALL of:
 *   - its `kind` is "kill" and it isn't already complete;
 *   - the combat MATCHES it — either the step's authored `encounter_id`
 *     equals the cleared encounter's id, OR (legacy) the step's
 *     `monster_id` is one of the combat roster's monsters. Encounter
 *     match is what the rat-style quests need (they author
 *     `encounter_id`, no `monster_id`), and was the gap that made
 *     out-of-order — and even in-order — credit silently fail;
 *   - its LOCATION matches: a `dungeon_id` step needs the right dungeon
 *     (+ floor when `dungeon_level` is set); a `map_id` step needs the
 *     party to be on that map (critical here — two rat steps share the
 *     `rat_nest` encounter but differ by map, so without the map check
 *     clearing one would wrongly credit the other); a step with neither
 *     credits anywhere.
 *
 * Thin host adapter over {@link creditKillSteps} (src/play/
 * creditKillStep.ts), which owns the matching + per-step kill
 * COUNTING (`save.questStepKills`) — the inline predecessor ignored
 * `count`, which let a single kill silently complete multi-kill steps
 * in the save while the kernel was still at 1/N, killing the
 * completion placard. Returns the updated save plus the list of
 * credits so the caller can fire the same placard / log feedback the
 * kernel's `quest_kill_credited` path produces. Skips entirely when
 * the resolved fight was a kernel-owned quest spawn.
 */
function creditKillStep(
  save: WorldSave,
  combat: SpawnEncounterOptions | null,
  dungeon: DungeonState | null,
  quests: ReadonlyArray<SimQuestRef>,
  currentMapId: string | null,
): { save: WorldSave; credited: KillStepCredit[] } {
  // Kernel-owned fight (quest-spawned `q-<quest>-<step>-<n>` entity):
  // the sim already counted it and emitted `quest_kill_credited`.
  // Crediting it here too would double-count the kill.
  if (isKernelQuestKill(combat?.placedEncounterId)) {
    return { save, credited: [] };
  }
  const res = creditKillSteps(
    save,
    combat
      ? {
          // Dungeon groups carry a synthetic id; the catalog id is what
          // a quest's kill step names.
          encounterId: combat.encounter?.catalog_id ?? combat.encounter?.id ?? null,
          monsters: combat.monsters,
        }
      : null,
    dungeon
      ? { dungeonId: dungeon.dungeonId, floorIdx: dungeon.floorIdx }
      : null,
    quests as unknown as ReadonlyArray<{
      id: string;
      name?: string;
      steps?: ReadonlyArray<{
        id?: string;
        name?: string;
        kind?: string;
        encounter_id?: string;
        count?: number | string;
        params?: {
          encounter_id?: string;
          monster_id?: string;
          count?: number | string;
        } | null;
        map_id?: string;
        dungeon_id?: string;
        dungeon_level?: number;
      }>;
    }>,
    currentMapId,
  );
  if (!res.changed) return { save, credited: [] };
  return {
    save: {
      ...save,
      questStepProgress: res.questStepProgress,
      questStepsDone: res.questStepsDone,
      questStepKills: res.questStepKills,
    },
    credited: res.credited,
  };
}

/**
 * Floor-arrival quest credit — the "spelunking" path. Walks every
 * accepted quest; if a quest's active step is `kind: "reach"` and
 * pinned to the dungeon + floor the party just arrived on, advances
 * its per-quest progress counter. Sequential model identical to
 * {@link creditKillStep}: `questStepProgress[id]` is the index of the
 * next incomplete step.
 *
 * Because dungeon floors are reached in order and the expanded reach
 * steps are in floor order, one arrival advances at most one step per
 * quest. Re-entering the dungeon or backtracking up a floor can't
 * double-credit or regress: the active step has already moved past
 * the arrived floor's level, so the level check fails.
 *
 * Returns the (possibly unchanged) save plus the display names of any
 * steps that just credited, so the host can surface a log line.
 */
/** One reach step that just credited — carries enough for both the
 *  log strip and the celebration placard (which the kill / retrieve
 *  paths already fire, and the reach path was missing). */
interface ReachCredit {
  questId: string;
  /** Display name of the step (or a "Floor N" fallback). */
  stepName: string;
  /** True when crediting this step completed the quest's final step —
   *  drives the `step-final` "Return to {giver}" placard variant, same
   *  as kill / retrieve. */
  questCompleted: boolean;
}

function creditReachStep(
  save: WorldSave,
  dungeon: { dungeonId: string; floorIdx: number } | null,
  quests: ReadonlyArray<SimQuestRef>,
): { save: WorldSave; credited: ReachCredit[] } {
  if (!dungeon) return { save, credited: [] };
  const accepted = save.acceptedQuests ?? [];
  const byId = new Map(quests.map((q) => [q.id, q]));
  const progress: Record<string, number> = {
    ...(save.questStepProgress ?? {}),
  };
  const credited: ReachCredit[] = [];
  let changed = false;
  // Expanded reach steps carry a 1-based `dungeon_level`; floorIdx is
  // 0-based, so the arrived level is floorIdx + 1.
  const arrivedLevel = dungeon.floorIdx + 1;
  for (const questId of accepted) {
    const quest = byId.get(questId);
    if (!quest) continue;
    const steps =
      (quest as unknown as {
        steps?: ReadonlyArray<{
          kind?: string;
          name?: string;
          dungeon_id?: string;
          dungeon_level?: number;
        }>;
      }).steps ?? [];
    const activeIdx = progress[questId] ?? 0;
    const step = steps[activeIdx];
    if (!step || step.kind !== "reach") continue;
    if (step.dungeon_id && step.dungeon_id !== dungeon.dungeonId) continue;
    if (
      typeof step.dungeon_level === "number" &&
      step.dungeon_level !== arrivedLevel
    ) {
      continue;
    }
    const nextIdx = activeIdx + 1;
    progress[questId] = nextIdx;
    credited.push({
      questId,
      stepName: step.name || `Floor ${arrivedLevel}`,
      // Reach steps advance the linear cursor; the quest is complete
      // when that cursor reaches past the last step.
      questCompleted: steps.length > 0 && nextIdx >= steps.length,
    });
    changed = true;
  }
  let out: WorldSave = changed ? { ...save, questStepProgress: progress } : save;
  // Quests not taken yet: arriving on a floor one of their reach steps
  // names counts, quietly, in any order (questDoneEarly.ts). The
  // kernel picks it up from the save when the floor mounts.
  for (const quest of quests) {
    if (!notYetTaken(out, quest.id)) continue;
    const steps =
      (quest as unknown as {
        steps?: ReadonlyArray<{ id?: string; kind?: string; dungeon_id?: string; dungeon_level?: number }>;
      }).steps ?? [];
    const def = { id: quest.id, steps: steps.map((st, i) => ({ id: st.id || `__idx_${i}` })) };
    steps.forEach((step, i) => {
      if (step.kind !== "reach" || step.dungeon_id !== dungeon.dungeonId) return;
      if (typeof step.dungeon_level === "number" && step.dungeon_level !== arrivedLevel) return;
      const res = markStepDone(out, def, def.steps[i].id);
      if (!res.changed) return;
      out = { ...out, questStepProgress: res.questStepProgress, questStepsDone: res.questStepsDone };
    });
  }
  return { save: out, credited };
}

// `renderQuestLog` used to be defined here for the inline quest log
// strip. That UI moved into PlayQuestLogOverlay (Q-key inspector), so
// the inline helper is no longer reachable.

// Reference to silence "unused" lints — keeps the SavedCharacterState
// import expressive in the source even though we don't reference it
// after the loader pulls it through type widening above.
type _SavedCharacterStateBridge = CharacterRecord;

/** A step named like its beat says nothing the "Goal complete" line
 *  doesn't, unless the beat still has to be handed in. */
function stepWorthLogging(stepName: string, def: QuestDef | undefined): boolean {
  return !def || def.returnToGiver || withoutTitle(stepName, def.name) !== undefined;
}

/** What the quest pop-ups and log lines read (questCard.ts). */
function questCardData(
  catalog: { quests: ReadonlyArray<unknown> } | null,
  save: WorldSave | null,
): QuestCardData {
  return {
    quests: (catalog?.quests ?? []) as QuestCardData["quests"],
    acceptedQuests: save?.acceptedQuests,
    turnedInQuests: save?.turnedInQuests,
  };
}
