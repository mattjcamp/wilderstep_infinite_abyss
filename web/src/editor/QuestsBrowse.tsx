"use client";

/**
 * Quests-specific browse view. Dispatched to from
 * /editor/[moduleId]/[modelKey] when modelKey === "quests". Laid out
 * like the Dungeon Editor:
 *
 *   - A picker toolbar (quests grouped by tag in the dropdown;
 *     untagged land in "(untagged)") over the selected quest's editor.
 *   - The editor's core is a spreadsheet-style Steps grid: one row per
 *     `steps[]` entry, one column per step field. Cells that don't
 *     apply to a row's `kind` show a dash. List-valued / rich cells
 *     (encounter, positions, meet line, tags, step rewards) open an
 *     editor under the grid.
 *   - Quest-wide blocks (giver, rewards, start triggers, notice
 *     boards) sit in panels below the grid.
 *
 * Same draft / publish / export flow as the rest of the editor.
 */

import { inheritedRecords, ownRecordsAfterEdit } from "@/data_model/ownRecords";
import { LorePicker } from "./LorePicker";
import {
  DraftBanner,
  deleteRecordConfirmMessage,
  discardDraftConfirmMessage,
} from "./editorShell";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  discardDraft,
  downloadJson,
  hasDraft,
  loadDraft,
  saveDraft,
} from "@/data_model/draft";
import { mergeModel } from "@/data_model/merge";
import type { LibraryCatalogEntry } from "@/data_model/ModuleSource";
import { publishItems } from "@/data_model/publishClient";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { EncounterPicker, type EncounterPickerEntry } from "./EncounterPicker";
import { SpritePicker } from "./SpritePicker";
import { ID_PATTERN, TagsPicker } from "./TagsPicker";
import { usePublishServer } from "./usePublishServer";
import { groupItemsByCategory } from "./itemTags";
import { effectiveTagOrder } from "./mapTags";
import { MapPickerField, MapTagOrderContext } from "./MapPickerDialog";

const NPC_SPRITE_CONFIG = { category: "person", format: "path" } as const;

const MODEL_KEY = "quests";
const FILE_NAME = "quests.json";
const UNTAGGED = "(untagged)";
// Quest step kinds the editor knows how to author. `kill` finishes
// when the party clears the named encounter the listed number of
// times; `retrieve` finishes when the party walks onto a specific
// (map, col, row) cell that the runtime stamps with the named item
// at quest-accept time. Both have dedicated fieldsets below.
//
// Legacy data with `kind` set to anything outside this list (e.g.
// `visit`/`fetch`/`talk` from before the cleanup) renders as a
// disabled option in the dropdown plus an inline notice telling
// the author to re-pick a supported kind. We don't silently coerce
// — the change is the author's call.
// `reach` is the "spelunking" kind: the author picks a dungeon and
// leaves the level blank; at load time the runtime fans the single
// step out into one reach step per floor of that dungeon, each
// credited simply by arriving on the matching floor.
// `discover` is the "find a place" kind: the party stands on a cell
// (col, row) on the step's Map and the quest completes in place —
// rewards granted immediately, no return to the giver.
// `meet` is "meet person": the party talks to (bumps) the NPC named by
// `npc_id`, anywhere in the world; an optional `meet_dialog` is what
// that NPC says when the meeting happens.
// `clear_dungeon` credits when the party clears (every monster, every
// floor) ANY generated dungeon after accepting — never hand-painted
// maps. `count` = how many clears are needed (default 1).
const KNOWN_KINDS = ["kill", "retrieve", "reach", "discover", "meet", "clear_dungeon"] as const;
type StepKind = (typeof KNOWN_KINDS)[number] | string;

interface QuestStep {
  id: string;
  name: string;
  tags?: string[];
  kind: StepKind;
  description?: string;
  /** For `kind === "kill"` — the encounter id (from encounters.json)
   *  this step wants cleared. First-class on the step record; we no
   *  longer route through a generic `params` blob. JSON key:
   *  `encounter_id`. */
  encounter_id?: string;
  /** For `kind === "kill"` (or any countable step) — how many
   *  encounter clearings credit the step. Defaults to 1 at the
   *  runtime when omitted. JSON key: `count`. */
  count?: number;
  /** For `kind === "kill"` — authored anchor cells the runtime spawn
   *  pass uses to place this step's encounter copies, in order. The
   *  first copy lands at `positions[0]`, the second at `positions[1]`,
   *  and so on. Copies beyond `positions.length` (or when an authored
   *  cell isn't walkable at spawn time) fall back to random walkable
   *  selection. Optional; omitting it or leaving it empty preserves
   *  the historical pure-random placement. JSON key: `positions`. */
  positions?: Array<{ col: number; row: number }>;
  /** For `kind === "meet"` — npcs.json id of the person to talk to. */
  npc_id?: string;
  /** For `kind === "meet"` — optional line the NPC says when met. */
  meet_dialog?: string;
  /** For `kind === "retrieve"` — the item the runtime stamps onto
   *  the target cell once the quest is accepted. JSON key:
   *  `item_id`. */
  item_id?: string;
  /** For `kind === "retrieve"` — the cell on `map_id` where the
   *  named item (`item_id`) appears once the quest is accepted.
   *  The host stamps it onto `cell.item`; stepping onto it credits
   *  the step and the item lands in the party's inventory. 0-based.
   *  JSON keys: `col`, `row`. */
  col?: number;
  row?: number;
  /** Where this step physically takes place. The runtime uses this to
   *  decide where to spawn monsters / place fetch items / anchor a
   *  talk encounter; the editor uses it to surface a map id picker so
   *  authors don't hand-type ids.
   *
   *  - "map" pairs with `map_id` (a static, hand-painted map).
   *  - Unset (or omitted) means the step has no fixed location —
   *    talk steps with the quest giver, abstract objectives, etc.
   *
   *  The legacy "dungeon" location kind was removed from the editor —
   *  baked dungeons are just maps, so authors point at the specific
   *  baked map instead of a dungeon+level pair. The runtime
   *  `QuestLocationKind` still accepts "dungeon" for save-data
   *  back-compat with quests authored before the bake feature.
   *
   *  JSON key: `location_kind`. */
  location_kind?: "map";
  /** Map catalog id. Only consulted when `location_kind === "map"`. */
  map_id?: string;
  /** For `kind === "reach"` (spelunking) — the dungeon record whose
   *  floors this quest tracks. The author picks the dungeon and leaves
   *  the level unset; the runtime's `expandSpelunkingQuests` fans this
   *  single step into one reach step per floor. JSON key:
   *  `dungeon_id`. */
  dungeon_id?: string;
  /** Per-step rewards block. Mirrors the quest-level {@link Rewards}
   *  envelope but narrowed to two keys — `items` and `tile_add`. XP
   *  and gold are intentionally absent: those stay quest-level so the
   *  bigger numerical payoff still lands at turn-in. Authored via the
   *  Step Rewards section in the step row; the runtime applies these
   *  IMMEDIATELY when the step's progress flips from false to true,
   *  which is the lever authors use to gate the next step on a map
   *  change or an item drop. JSON key: `rewards`. */
  rewards?: StepRewards;
}

/** Editor-side shape for a single step's `rewards` block. Strict
 *  subset of the quest-level {@link Rewards} — no XP / gold. */
interface StepRewards {
  items?: string[];
  /** Item ids RECLAIMED from the party's inventory when the step
   *  completes — the "Return Item" feature. The inverse of `items`:
   *  each listed id removes one copy (stack-aware). Use it to hand a
   *  player an overpowered tool for one step and take it back after,
   *  so it can't unbalance later play. JSON key: `return_items`. */
  return_items?: string[];
  tile_add?: TileAddOp[];
  /** Send the party to a map cell the moment the step completes. */
  travel?: TravelReward;
}

/** A `travel` reward — the quest giver sends the party to (map, col,
 *  row), typically a hidden map with no link tiles leading in. The
 *  runtime shows an announcement placard (with the optional
 *  `message`) and moves the party when the player clicks Travel. */
interface TravelReward {
  map: string;
  col: number;
  row: number;
  message?: string;
}

interface QuestGiver {
  npc_name: string;
  npc_sprite: string;
  start_dialog: string;
  end_dialog: string;
  /** Optional chatter shown after the quest is turned in — the giver
   *  becomes a normal NPC and this is their line. The runtime falls
   *  back to a generic thank-you when empty. */
  post_dialog?: string;
  /** Optional line before the quest is offered (a quest it `requires`
   *  isn't turned in yet). The runtime falls back to a generic "not
   *  now" when empty. */
  locked_dialog?: string;
}

interface TileOp {
  map: string;
  col: number;
  row: number;
}

interface TileAddOp extends TileOp {
  tile_id: string;
}

interface Rewards {
  xp?: number;
  gold?: number;
  items?: string[];
  tile_add?: TileAddOp[];
  /** Send the party to a map cell at turn-in, after the other
   *  rewards land. */
  travel?: TravelReward;
}

type StartTriggerKind = "game_start" | "enter_map" | "leave_map" | "read_lore" | "quest_done";

interface StartTrigger {
  kind: StartTriggerKind;
  map_id?: string;
  lore_id?: string;
  quest_id?: string;
  message?: string;
}

const START_TRIGGER_LABELS: Record<StartTriggerKind, string> = {
  game_start: "New game starts",
  enter_map: "Party enters map",
  leave_map: "Party leaves map",
  read_lore: "Party reads lore",
  quest_done: "Another quest is turned in",
};

interface QuestRecord {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  /** The module's main quest — pinned to the top of the player's
   *  quest log and expanded by default. At most one per module; the
   *  editor clears the flag on the others when one is set. */
  main_quest?: boolean;
  /** A side quest: meant to stand on its own (a bounty, a pest to
   *  clear). The Story Board doesn't count it as a hole when it never
   *  ties into the main story. Never set together with main_quest. */
  side_quest?: boolean;
  /** Storyline this quest belongs to ("The Orc King's War"): quests
   *  chained one after another share one, and the quest log shows it
   *  under the name so a chain reads as one arc. */
  storyline?: string;
  /** When true, the party has to go back to the quest giver to turn
   *  the quest in. Absent / false (the default) → rewards are granted
   *  the moment the last step completes. */
  return_to_giver?: boolean;
  /** Events that start the quest automatically (no giver dialog). */
  start_triggers?: StartTrigger[];
  /** Quests to turn in before this one is offered at all (giver,
   *  boards and triggers all wait). */
  requires?: string[];
  /** Notice-board ids (map cell `board`) the quest is posted on. */
  boards?: string[];
  quest_giver?: QuestGiver;
  rewards?: Rewards;
  steps: QuestStep[];
}

interface ItemSummary {
  id: string;
  name?: string;
  /** Organizational tags from items.json — drive the picker's
   *  "Category › Type" optgroups. */
  category?: string;
  item_type?: string;
}

interface MapSummary {
  id: string;
  name?: string;
  /** Organizational tags from maps.json — drive the picker's
   *  tag-grouped optgroups (same ordering as the maps browse tree). */
  tags?: string[];
  description?: string;
  /** Grid size — lets the Travel reward flag an out-of-bounds cell. */
  width?: number;
  height?: number;
  /** How many OTHER maps have a link tile leading here. 0 = a hidden
   *  map only a quest Travel reward can reach. */
  linkedFrom?: number;
  /** True when this map has at least one link tile leading off it —
   *  i.e. a party sent here by a Travel reward has a way back out. */
  hasExit?: boolean;
}

interface NpcSummary {
  id: string;
  name?: string;
}

interface DungeonSummary {
  id: string;
  name?: string;
  /** Floor count surfaced in the picker so the author sees how many
   *  reach steps a spelunking quest will expand into. */
  floors?: number;
}

type LoadState =
  | { kind: "loading" }
  | {
      kind: "ok";
      quests: QuestRecord[];
      /** Quests available to import from `uses` libraries (e.g.
       *  "Side Quests"). Not auto-merged — surfaced for explicit
       *  import, mirroring MapsBrowse / DungeonsBrowse. */
      catalog: LibraryCatalogEntry[];
      items: ItemSummary[];
      maps: MapSummary[];
      /** maps.json tag order — orders the map pickers' tag groups. */
      mapTagOrder: string[];
      dungeons: DungeonSummary[];
      encounters: EncounterPickerEntry[];
      npcs: NpcSummary[];
      /** Quests inherited from parents + libraries — saves keep only
       *  records that differ from these (see ownRecordsAfterEdit). */
      inherited: QuestRecord[];
      ownFile: Record<string, unknown> | null;
      isDraft: boolean;
    }
  | { kind: "error"; message: string };

export function QuestsBrowse({ moduleId }: { moduleId: string }) {
  const { available: publishAvailable } = usePublishServer();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [creating, setCreating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [selectedId, setSelectedId] = useState<string>("");

  const refresh = async () => {
    try {
      const src = getEditorModuleSource();
      const [
        questsLayers,
        catalog,
        itemsLayers,
        mapsLayers,
        dungeonsLayers,
        encountersLayers,
        npcsLayers,
      ] = await Promise.all([
          src.loadModelLayers(moduleId, "quests"),
          // Quests offered by `uses` libraries. Not part of the
          // resolved view — the import section below copies them in.
          src.listLibraryRecords(moduleId, "quests"),
          src.loadModelLayers(moduleId, "items"),
          src.loadModelLayers(moduleId, "maps"),
          src.loadModelLayers(moduleId, "dungeons"),
          src.loadModelLayers(moduleId, "encounters"),
          // NPC catalog — backs the "meet" step's person picker.
          src.loadModelLayers(moduleId, "npcs").catch(() => null),
        ]);
      const draft = await loadDraft<Record<string, unknown>>(moduleId, MODEL_KEY);
      const ownEffective =
        draft ?? (questsLayers.ownFile as Record<string, unknown> | null);
      const merged = mergeModel(
        "quests",
        questsLayers.inherited,
        ownEffective,
      ) as { quests?: QuestRecord[] } | null;
      const quests = merged?.quests ?? [];

      const itemsMerged = mergeModel(
        "items",
        itemsLayers.inherited,
        itemsLayers.ownFile,
      ) as { items?: ItemSummary[] } | null;
      const items = (itemsMerged?.items ?? []).map((i) => ({
        id: i.id,
        name: i.name,
        category: i.category,
        item_type: i.item_type,
      }));

      const mapsMerged = mergeModel(
        "maps",
        mapsLayers.inherited,
        mapsLayers.ownFile,
      ) as {
        maps?: Array<
          MapSummary & {
            grid?: Array<Array<{ link?: { map_id?: string } | null } | null>>;
          }
        >;
      } | null;
      // Link-graph facts for the Travel reward editor: which maps are
      // reachable by a link tile from elsewhere, and which have a way
      // out. Cheap — one pass over every cell of every map.
      const rawMaps = mapsMerged?.maps ?? [];
      const linkedFrom = new Map<string, Set<string>>();
      const hasExit = new Set<string>();
      for (const m of rawMaps) {
        for (const row of m.grid ?? []) {
          for (const cell of row ?? []) {
            const target = cell?.link?.map_id;
            if (!target) continue;
            hasExit.add(m.id);
            if (target === m.id) continue;
            const from = linkedFrom.get(target) ?? new Set<string>();
            from.add(m.id);
            linkedFrom.set(target, from);
          }
        }
      }
      const maps = rawMaps.map((m) => ({
        id: m.id,
        name: m.name,
        tags: m.tags,
        description: m.description,
        width: m.width,
        height: m.height,
        linkedFrom: linkedFrom.get(m.id)?.size ?? 0,
        hasExit: hasExit.has(m.id),
      }));

      const dungeonsMerged = mergeModel(
        "dungeons",
        dungeonsLayers.inherited,
        dungeonsLayers.ownFile,
      ) as {
        dungeons?: Array<{ id: string; name?: string; levels?: unknown[] }>;
      } | null;
      const dungeons = (dungeonsMerged?.dungeons ?? []).map((d) => ({
        id: d.id,
        name: d.name,
        floors: Array.isArray(d.levels) ? d.levels.length : undefined,
      }));

      const encountersMerged = mergeModel(
        "encounters",
        encountersLayers.inherited,
        encountersLayers.ownFile,
      ) as { encounters?: EncounterPickerEntry[] } | null;
      const encounters = (encountersMerged?.encounters ?? []).map((e) => ({
        id: e.id,
        name: e.name,
        area: e.area,
        level: e.level,
        weight: e.weight,
        theme: e.theme,
        monster_party_tile: e.monster_party_tile,
        monsters: e.monsters,
      }));

      const npcsMerged = npcsLayers
        ? (mergeModel("npcs", npcsLayers.inherited, npcsLayers.ownFile) as {
            npcs?: Array<{ id: string; name?: string }>;
          } | null)
        : null;
      const npcs = (npcsMerged?.npcs ?? []).map((n) => ({
        id: n.id,
        name: n.name,
      }));

      setState({
        kind: "ok",
        quests,
        inherited: inheritedRecords<QuestRecord>(questsLayers.inherited, "quests"),
        catalog,
        items,
        maps,
        mapTagOrder: effectiveTagOrder(mapsMerged),
        dungeons,
        encounters,
        npcs,
        ownFile: ownEffective ?? null,
        isDraft: hasDraft(moduleId, MODEL_KEY),
      });
    } catch (e) {
      setState({
        kind: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    }
  };

  useEffect(() => {
    setState({ kind: "loading" });
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId]);

  const allTags = useMemo(() => {
    if (state.kind !== "ok") return [];
    const s = new Set<string>();
    for (const q of state.quests) for (const t of q.tags ?? []) s.add(t);
    return [...s].sort();
  }, [state]);

  const groupedByTag = useMemo(() => {
    if (state.kind !== "ok") return new Map<string, QuestRecord[]>();
    const groups = new Map<string, QuestRecord[]>();
    for (const q of state.quests) {
      const tags =
        Array.isArray(q.tags) && q.tags.length > 0 ? q.tags : [UNTAGGED];
      for (const tag of tags) {
        if (!groups.has(tag)) groups.set(tag, []);
        groups.get(tag)!.push(q);
      }
    }
    const sorted = new Map<string, QuestRecord[]>();
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === UNTAGGED) return 1;
      if (b === UNTAGGED) return -1;
      return a.localeCompare(b);
    });
    for (const k of keys) sorted.set(k, groups.get(k)!);
    return sorted;
  }, [state]);

  const persist = (updated: QuestRecord[]) => {
    if (state.kind !== "ok") return;
    const baseFile: Record<string, unknown> = state.ownFile
      ? { ...state.ownFile }
      : { quests: [] };
    // Own quests + inherited ones changed here — never a frozen copy
    // of every inherited quest.
    baseFile.quests = ownRecordsAfterEdit(updated, state.inherited);
    // saveDraft is async — fire-and-forget; see CharactersBrowse.persist.
    void saveDraft(moduleId, MODEL_KEY, baseFile);
    setState({
      ...state,
      quests: updated,
      ownFile: baseFile,
      isDraft: true,
    });
  };

  const onCreate = (rec: QuestRecord) => {
    if (state.kind !== "ok") return;
    persist([...state.quests, rec]);
    setCreating(false);
    setSelectedId(rec.id);
  };

  /**
   * Import one or more quests from a `uses` library into THIS
   * module's own quests file. Deep-clones each record so the copy
   * decouples from the library — afterwards the author edits it like
   * any quest they wrote themselves.
   *
   * IDs are preserved, NOT renamed, mirroring DungeonsBrowse: a quest
   * id is a referenceable key (trigger tiles can carry
   * `quest: "<quest_id>"`, and saves track progress by quest id), so
   * renaming on import would break references. The import catalog
   * already filters out ids present in the resolved view; collisions
   * across two libraries exposing the same id are skipped, not
   * renamed.
   *
   * Library quests may reference encounters / items / maps / dungeons
   * the importing module doesn't have — that's deliberate (location
   * fields are often left blank in libraries for the host author to
   * fill in). The quest editor's pickers surface unresolved ids so
   * they're easy to spot after import.
   */
  const onImportQuests = (records: QuestRecord[]) => {
    if (state.kind !== "ok") return;
    const existing = new Set(state.quests.map((q) => q.id));
    const toAdd: QuestRecord[] = [];
    for (const rec of records) {
      if (!rec.id || existing.has(rec.id)) continue;
      const clone: QuestRecord = JSON.parse(JSON.stringify(rec));
      toAdd.push(clone);
      existing.add(clone.id);
    }
    if (toAdd.length === 0) return;
    persist([...state.quests, ...toAdd]);
  };

  const onDeleteQuest = (id: string) => {
    if (state.kind !== "ok") return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        deleteRecordConfirmMessage({
          kind: "quest",
          name: id,
          fileName: FILE_NAME,
          detail: "This deletes the whole quest, including its steps.",
        }),
      )
    )
      return;
    persist(state.quests.filter((q) => q.id !== id));
  };

  const onUpdateQuest = (id: string, patch: Partial<QuestRecord>) => {
    if (state.kind !== "ok") return;
    persist(
      state.quests.map((q) => {
        if (q.id === id) {
          const next = { ...q, ...patch };
          // Main and side are exclusive: the one just set wins.
          if (patch.main_quest === true) delete next.side_quest;
          if (patch.side_quest === true) delete next.main_quest;
          // Keep the file clean — absent means "not main" / "no return".
          if (next.main_quest !== true) delete next.main_quest;
          if (next.side_quest !== true) delete next.side_quest;
          if (next.return_to_giver !== true) delete next.return_to_giver;
          if (!next.start_triggers?.length) delete next.start_triggers;
          if (!next.requires?.length) delete next.requires;
          if (!next.boards?.length) delete next.boards;
          return next;
        }
        // Only one main quest: setting it here clears it elsewhere.
        if (patch.main_quest === true && q.main_quest) {
          const rest = { ...q };
          delete rest.main_quest;
          return rest;
        }
        return q;
      }),
    );
  };

  const onAddStep = (questId: string) => {
    if (state.kind !== "ok") return;
    const parent = state.quests.find((q) => q.id === questId);
    if (!parent) return;
    const nextIdx = (parent.steps?.length ?? 0) + 1;
    const newStep: QuestStep = {
      id: `${questId}_step_${nextIdx}`,
      name: `Step ${nextIdx}`,
      kind: "kill",
    };
    onUpdateQuest(questId, { steps: [...(parent.steps ?? []), newStep] });
  };

  const onUpdateStep = (
    questId: string,
    stepIdx: number,
    patch: Partial<QuestStep>,
  ) => {
    if (state.kind !== "ok") return;
    const parent = state.quests.find((q) => q.id === questId);
    if (!parent) return;
    const newSteps = (parent.steps ?? []).map((s, i) => {
      if (i !== stepIdx) return s;
      // Drop keys patched to `undefined` so clearing a cell removes
      // the field from the JSON instead of writing `undefined`.
      const merged = { ...s, ...patch };
      for (const k of Object.keys(patch) as Array<keyof QuestStep>) {
        if (patch[k] === undefined) delete (merged as Record<string, unknown>)[k];
      }
      return merged;
    });
    onUpdateQuest(questId, { steps: newSteps });
  };

  const onDeleteStep = (questId: string, stepIdx: number) => {
    if (state.kind !== "ok") return;
    const parent = state.quests.find((q) => q.id === questId);
    if (!parent) return;
    const target = parent.steps?.[stepIdx];
    if (
      target &&
      typeof window !== "undefined" &&
      !window.confirm(
        deleteRecordConfirmMessage({
          kind: "step",
          name: `${target.name} (${target.id})`,
          fileName: FILE_NAME,
          detail: `This removes the step from quest "${questId}".`,
        }),
      )
    )
      return;
    const newSteps = (parent.steps ?? []).filter((_, i) => i !== stepIdx);
    onUpdateQuest(questId, { steps: newSteps });
  };

  const onDiscardDraft = () => {
    if (typeof window === "undefined") return;
    if (!hasDraft(moduleId, MODEL_KEY)) return;
    if (
      !window.confirm(
        discardDraftConfirmMessage(FILE_NAME),
      )
    )
      return;
    discardDraft(moduleId, MODEL_KEY);
    refresh();
  };

  const onExport = () => {
    if (state.kind !== "ok" || !state.ownFile) return;
    downloadJson(FILE_NAME, state.ownFile);
  };

  const onPublish = async () => {
    if (state.kind !== "ok" || !state.ownFile) return;
    setPublishing(true);
    try {
      const res = await publishItems([
        {
          kind: "model",
          moduleId,
          modelKey: MODEL_KEY,
          fileName: FILE_NAME,
          content: state.ownFile,
        },
      ]);
      const r = res.results[0];
      if (!r.ok) {
        window.alert(`Publish failed: ${r.error}`);
        return;
      }
      discardDraft(moduleId, MODEL_KEY);
      await refresh();
    } catch (e) {
      window.alert(
        `Publish error: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setPublishing(false);
    }
  };

  if (state.kind === "loading") {
    return <p className="p-4 text-parchment/80">Loading quests…</p>;
  }
  if (state.kind === "error") {
    return (
      <div className="p-4">
        <p className="text-ember">Failed to load quests.</p>
        <p className="mt-2 font-mono text-sm text-parchment/80">
          {state.message}
        </p>
      </div>
    );
  }

  const existingIds = new Set(state.quests.map((q) => q.id));
  const canExport = state.ownFile !== null;

  // Library quests available to import, with ids already present in
  // the resolved view filtered out (an imported quest no longer needs
  // an import button). Empty libraries drop out.
  const availableCatalog = state.catalog
    .map((entry) => ({
      libraryId: entry.libraryId,
      records: (entry.records as unknown as QuestRecord[]).filter(
        (r) => r.id && !existingIds.has(r.id),
      ),
    }))
    .filter((entry) => entry.records.length > 0);

  const current =
    state.quests.find((q) => q.id === selectedId) ?? state.quests[0] ?? null;

  return (
    <MapTagOrderContext.Provider value={state.mapTagOrder}>
    <div className="p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl text-parchment">Quest Editor</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-parchment/80">
            <span>
              {state.quests.length} quest
              {state.quests.length === 1 ? "" : "s"}
            </span>
            <span className="text-parchment/60">·</span>
            <span className="font-mono">modules/{moduleId}/{FILE_NAME}</span>
            {state.isDraft ? (
              <span className="rounded bg-ember/30 px-2 py-0.5 text-[13px] text-parchment/90">
                draft active
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {state.isDraft ? (
            <button
              type="button"
              onClick={onDiscardDraft}
              className="rounded border border-parchment/20 px-3 py-1 text-sm text-parchment/85 hover:bg-ink/40"
            >
              Discard
            </button>
          ) : null}
          <button
            type="button"
            onClick={onExport}
            disabled={!canExport}
            className="rounded border border-parchment/30 px-3 py-1 text-sm text-parchment/90 hover:bg-ink/40 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ⬇ Export
          </button>
          {state.isDraft && publishAvailable === true ? (
            <button
              type="button"
              onClick={onPublish}
              disabled={publishing}
              className="rounded border border-ember/60 bg-ember/30 px-3 py-1 text-sm text-parchment hover:bg-ember/50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {publishing ? "Publishing…" : "Publish"}
            </button>
          ) : null}
        </div>
      </header>
      {state.isDraft ? <DraftBanner /> : null}

      {/* Picker toolbar — same shape as the Dungeon Editor's. */}
      <section className="mt-4 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-xs uppercase tracking-wide text-parchment/65">
            Quest
          </label>
          <select
            value={current?.id ?? ""}
            onChange={(e) => setSelectedId(e.target.value)}
            disabled={state.quests.length === 0}
            className="min-w-[260px] rounded border border-parchment/30 bg-ink/60 px-2 py-1 text-sm text-parchment focus:border-parchment/60 focus:outline-none"
          >
            {state.quests.length === 0 ? (
              <option value="">(no quests)</option>
            ) : (
              [...groupedByTag.entries()].map(([tag, qs]) => (
                <optgroup key={tag} label={tag}>
                  {qs.map((q) => (
                    <option key={`${tag}::${q.id}`} value={q.id}>
                      {q.main_quest ? "★ " : ""}
                      {q.name} — {q.steps?.length ?? 0} step
                      {(q.steps?.length ?? 0) === 1 ? "" : "s"}
                    </option>
                  ))}
                </optgroup>
              ))
            )}
          </select>
        </div>
        {!creating ? (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="rounded border border-ember/60 bg-ember/30 px-3 py-1 text-sm text-parchment hover:bg-ember/50"
          >
            + New Quest
          </button>
        ) : null}
        {current ? (
          <button
            type="button"
            onClick={() => onDeleteQuest(current.id)}
            className="rounded border border-parchment/20 px-3 py-1 text-sm text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
            title="Delete this quest and all its steps."
          >
            Delete quest
          </button>
        ) : null}
      </section>

      {creating ? (
        <div className="mt-4">
          <NewQuestForm
            existingIds={existingIds}
            existingTags={allTags}
            onCreate={onCreate}
            onCancel={() => setCreating(false)}
          />
        </div>
      ) : null}

      {current ? (
        <QuestEditor
          key={current.id}
          moduleId={moduleId}
          quest={current}
          items={state.items}
          maps={state.maps}
          dungeons={state.dungeons}
          npcs={state.npcs}
          encounters={state.encounters}
          existingTags={allTags}
          otherQuests={state.quests.filter((q) => q.id !== current.id).map((q) => ({ id: q.id, name: q.name, storyline: q.storyline }))}
          onUpdate={(patch) => onUpdateQuest(current.id, patch)}
          onAddStep={() => onAddStep(current.id)}
          onUpdateStep={(idx, patch) => onUpdateStep(current.id, idx, patch)}
          onDeleteStep={(idx) => onDeleteStep(current.id, idx)}
        />
      ) : (
        <p className="mt-6 text-sm text-parchment/75">
          No quests yet. Click <strong>+ New Quest</strong> to create one.
        </p>
      )}

      {/* Available from libraries (uses) — explicit import, not
          auto-merged. Each quest is a self-contained record (steps are
          inline), so the granularity is per-quest, with a per-library
          "Import all" for convenience. Ids are preserved so trigger
          tiles / saves that reference a quest by id keep resolving. */}
      {availableCatalog.length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-1 text-[13px] uppercase tracking-wide text-parchment/65">
            Available from libraries
            <span className="ml-2 normal-case tracking-normal text-parchment/55">
              ({availableCatalog.reduce((n, e) => n + e.records.length, 0)}{" "}
              quest
              {availableCatalog.reduce((n, e) => n + e.records.length, 0) === 1
                ? ""
                : "s"}{" "}
              ready to import)
            </span>
          </h2>
          <p className="mb-3 text-[13px] text-parchment/65">
            Quests from libraries this module uses. Importing copies a
            quest into this module&apos;s own file (id preserved) — edit
            it freely afterward without affecting the library. Library
            quests often leave location fields (map, dungeon, positions)
            blank for you to fill in after import.
          </p>
          <div className="space-y-4">
            {availableCatalog.map((entry) => (
              <div
                key={entry.libraryId}
                className="rounded border border-parchment/10 bg-ink/20"
              >
                <div className="flex items-center justify-between gap-3 border-b border-parchment/10 bg-ink/40 px-3 py-1.5">
                  <span className="text-[13px] text-parchment/85">
                    <span className="text-parchment/85">{entry.libraryId}</span>
                    <span className="ml-2 text-parchment/60">
                      ({entry.records.length} available)
                    </span>
                  </span>
                  {entry.records.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => onImportQuests(entry.records)}
                      className="shrink-0 rounded border border-ember/60 bg-ember/30 px-2 py-0.5 text-[13px] text-parchment hover:bg-ember/50"
                      title={`Import all ${entry.records.length} quests from ${entry.libraryId}.`}
                    >
                      + Import all ({entry.records.length})
                    </button>
                  ) : null}
                </div>
                <ul className="divide-y divide-parchment/5">
                  {entry.records.map((q) => (
                    <li
                      key={`${entry.libraryId}::${q.id}`}
                      className="flex items-center justify-between gap-3 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1 text-sm text-parchment/85">
                        <div className="truncate">
                          {q.main_quest ? (
                            <span
                              className="mr-1 text-ember"
                              title="Main quest"
                            >
                              ★
                            </span>
                          ) : null}
                          <span className="font-display">{q.name}</span>
                          <span className="ml-2 font-mono text-[13px] text-parchment/65">
                            {q.id}
                          </span>
                          <span className="ml-2 text-[13px] text-parchment/60">
                            {q.steps?.length ?? 0} step
                            {(q.steps?.length ?? 0) === 1 ? "" : "s"}
                          </span>
                          {q.quest_giver?.npc_name ? (
                            <span className="ml-2 text-[13px] text-parchment/60">
                              · giver: {q.quest_giver.npc_name}
                            </span>
                          ) : null}
                          {Array.isArray(q.tags) && q.tags.length > 0 ? (
                            <span className="ml-2 text-[13px] text-parchment/60">
                              · {q.tags.join(", ")}
                            </span>
                          ) : null}
                        </div>
                        {q.description ? (
                          <p className="mt-0.5 truncate text-[13px] text-parchment/70">
                            {q.description}
                          </p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => onImportQuests([q])}
                        className="shrink-0 rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-[13px] text-parchment hover:bg-ember/40"
                        title={`Import just this quest from ${entry.libraryId}.`}
                      >
                        + Import
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
    </MapTagOrderContext.Provider>
  );
}

// ── Editor for the selected quest: details, steps grid, quest-wide ──

function QuestEditor({
  moduleId,
  quest,
  items,
  maps,
  dungeons,
  encounters,
  npcs,
  existingTags,
  otherQuests,
  onUpdate,
  onAddStep,
  onUpdateStep,
  onDeleteStep,
}: {
  moduleId: string;
  quest: QuestRecord;
  otherQuests: Array<{ id: string; name: string; storyline?: string }>;
  items: ItemSummary[];
  maps: MapSummary[];
  dungeons: DungeonSummary[];
  encounters: EncounterPickerEntry[];
  npcs: NpcSummary[];
  existingTags: string[];
  onUpdate: (patch: Partial<QuestRecord>) => void;
  onAddStep: () => void;
  onUpdateStep: (idx: number, patch: Partial<QuestStep>) => void;
  onDeleteStep: (idx: number) => void;
}) {
  return (
    <div className="mt-4 space-y-4">
      <Panel title="Details">
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <label className="block">
                <span className="text-xs uppercase tracking-wide text-parchment/65">
                  Name
                </span>
                <input
                  type="text"
                  value={quest.name}
                  onChange={(e) => onUpdate({ name: e.target.value })}
                  className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-sm text-parchment/90"
                />
              </label>
              <div>
                <span className="text-xs uppercase tracking-wide text-parchment/65">
                  ID
                </span>
                <div className="mt-0.5 px-1 py-1 font-mono text-[13px] text-parchment/60">
                  {quest.id}
                </div>
              </div>
            </div>
            <label className="block">
              <span className="text-xs uppercase tracking-wide text-parchment/65">
                Description
              </span>
              <textarea
                rows={2}
                value={quest.description ?? ""}
                onChange={(e) => onUpdate({ description: e.target.value })}
                className="mt-0.5 w-full resize-y rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-sm text-parchment/90"
              />
            </label>
            <label className="block">
              <span className="text-xs uppercase tracking-wide text-parchment/65">
                Storyline
              </span>
              <input
                type="text"
                list="quest-storylines"
                value={quest.storyline ?? ""}
                placeholder="e.g. The Orc King's War"
                onChange={(e) => onUpdate({ storyline: e.target.value || undefined })}
                className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-sm text-parchment/90 placeholder:text-parchment/35"
              />
              <datalist id="quest-storylines">
                {Array.from(new Set(otherQuests.map((q) => q.storyline).filter((x): x is string => !!x))).map((x) => (
                  <option key={x} value={x} />
                ))}
              </datalist>
              <span className="mt-0.5 block text-xs text-parchment/55">
                Quests chained one after another (&ldquo;Only available after&rdquo;, &ldquo;Starts after a quest&rdquo;) can share a
                storyline; the quest log shows it under each name so the chain reads as one arc.
              </span>
            </label>
            <div>
              <span className="text-xs uppercase tracking-wide text-parchment/65">
                Tags
              </span>
              <TagsPicker
                tags={quest.tags ?? []}
                existing={existingTags}
                onChange={(tags) => onUpdate({ tags })}
              />
            </div>
          </div>
          <div className="space-y-3">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={quest.main_quest === true}
                onChange={(e) => onUpdate({ main_quest: e.target.checked })}
                className="mt-0.5"
              />
              <span className="flex flex-col">
                <span className="text-[13px] text-parchment/85">Main quest</span>
                <span className="text-xs text-parchment/65">
                  Pinned to the top of the player&apos;s quest log and expanded
                  by default. Only one quest can be the main quest — checking
                  this clears it on any other.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={quest.side_quest === true}
                onChange={(e) => onUpdate({ side_quest: e.target.checked })}
                className="mt-0.5"
              />
              <span className="flex flex-col">
                <span className="text-[13px] text-parchment/85">Side quest</span>
                <span className="text-xs text-parchment/65">
                  Meant to stand on its own (a bounty, a pest to clear). The
                  Story Board won&apos;t call it a hole when it doesn&apos;t tie
                  into the main story. Can&apos;t also be the main quest.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={quest.return_to_giver === true}
                onChange={(e) => onUpdate({ return_to_giver: e.target.checked })}
                className="mt-0.5"
              />
              <span className="flex flex-col">
                <span className="text-[13px] text-parchment/85">
                  Return to quest giver
                </span>
                <span className="text-xs text-parchment/65">
                  When on, the party must go back to the quest giver to turn
                  the quest in and collect the rewards. Off (default): rewards
                  are granted the moment the last step completes.
                </span>
              </span>
            </label>
          </div>
        </div>
      </Panel>

      <StepsGrid
        quest={quest}
        existingTags={existingTags}
        items={items}
        maps={maps}
        dungeons={dungeons}
        encounters={encounters}
        npcs={npcs}
        onAddStep={onAddStep}
        onUpdateStep={onUpdateStep}
        onDeleteStep={onDeleteStep}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="[&>section]:mt-0">
          <QuestGiverEditor
            giver={quest.quest_giver}
            onUpdate={(giver) => onUpdate({ quest_giver: giver })}
          />
        </div>
        <div className="[&>section]:mt-0">
          <RewardsEditor
            rewards={quest.rewards}
            items={items}
            maps={maps}
            onUpdate={(rewards) => onUpdate({ rewards })}
          />
        </div>
        <section className="rounded border border-parchment/10 bg-ink/30 p-2 [&>div]:mt-0">
          <RequiresEditor
            requires={quest.requires ?? []}
            quests={otherQuests}
            hasGiver={!!quest.quest_giver?.npc_name}
            onChange={(requires) => onUpdate({ requires })}
          />
        </section>
        <section className="rounded border border-parchment/10 bg-ink/30 p-2 [&>div]:mt-0">
          <StartTriggersEditor
            moduleId={moduleId}
            triggers={quest.start_triggers ?? []}
            maps={maps}
            quests={otherQuests}
            returnToGiver={quest.return_to_giver === true}
            hasGiver={!!quest.quest_giver?.npc_name}
            onChange={(start_triggers) => onUpdate({ start_triggers })}
          />
        </section>
        <section className="rounded border border-parchment/10 bg-ink/30 p-2 [&>div]:mt-0">
          <BoardsEditor
            boards={quest.boards ?? []}
            onChange={(boards) => onUpdate({ boards })}
          />
        </section>
      </div>
    </div>
  );
}

/** Boxed section — same frame as the Dungeon Editor's panels. */
function Panel({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded border border-parchment/15 bg-ink/40 p-3">
      <h2 className="text-[13px] uppercase tracking-wide text-parchment/75">
        {title}
      </h2>
      {hint ? <p className="mb-2 text-xs text-parchment/60">{hint}</p> : null}
      <div className={hint ? "" : "mt-2"}>{children}</div>
    </section>
  );
}

// ── Steps grid: one row per quest step ──────────────────────────────

const CELL =
  "w-full min-w-0 bg-transparent px-1.5 py-1 outline-none focus:bg-ink focus:ring-1 focus:ring-inset focus:ring-ember/70";
const NO_SPIN =
  "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";
const DASH = <span className="block px-1.5 py-1 text-parchment/25">—</span>;

/** Which step kinds use which kind-specific columns. */
const USES_COUNT = new Set(["kill", "clear_dungeon"]);
const USES_CELL = new Set(["retrieve", "discover"]);
/** Kinds where the step's Map is meaningless (leave it blank). */
const NO_MAP = new Set(["reach", "clear_dungeon"]);

/** The fields a step of this kind still needs before it can work —
 *  surfaced in the row header so gaps are easy to spot. */
function missingFields(step: QuestStep): string[] {
  const out: string[] = [];
  switch (step.kind) {
    case "kill":
      if (!step.encounter_id) out.push("encounter");
      break;
    case "retrieve":
      if (!step.item_id) out.push("item");
      if (!step.map_id) out.push("map");
      break;
    case "reach":
      if (!step.dungeon_id) out.push("dungeon");
      break;
    case "discover":
      if (!step.map_id) out.push("map");
      break;
    case "meet":
      if (!step.npc_id) out.push("person");
      break;
  }
  return out;
}

type StepDrawerField = "encounter" | "positions" | "meet_dialog" | "tags" | "rewards";
const STEP_DRAWER_LABELS: Record<StepDrawerField, string> = {
  encounter: "Encounter",
  positions: "Encounter positions",
  meet_dialog: "What they say when met",
  tags: "Tags",
  rewards: "Step rewards",
};

interface StepCol {
  key: string;
  group: string;
  label: string;
  hint: string;
  /** Min width in px. */
  w: number;
  cell: (step: QuestStep, idx: number) => ReactNode;
}

function describeStepRewards(r: StepRewards | undefined): string {
  if (!r) return "—";
  const parts: string[] = [];
  if (r.items?.length) parts.push(`${r.items.length} item${r.items.length === 1 ? "" : "s"}`);
  if (r.return_items?.length) parts.push(`${r.return_items.length} reclaimed`);
  if (r.tile_add?.length) parts.push(`${r.tile_add.length} tile${r.tile_add.length === 1 ? "" : "s"}`);
  if (r.travel) parts.push("travel");
  return parts.length > 0 ? parts.join(", ") : "(empty)";
}

function StepsGrid({
  quest,
  existingTags,
  items,
  maps,
  dungeons,
  encounters,
  npcs,
  onAddStep,
  onUpdateStep,
  onDeleteStep,
}: {
  quest: QuestRecord;
  existingTags: string[];
  items: ItemSummary[];
  maps: MapSummary[];
  dungeons: DungeonSummary[];
  encounters: EncounterPickerEntry[];
  npcs: NpcSummary[];
  onAddStep: () => void;
  onUpdateStep: (idx: number, patch: Partial<QuestStep>) => void;
  onDeleteStep: (idx: number) => void;
}) {
  const [drawer, setDrawer] = useState<{ row: number; field: StepDrawerField } | null>(null);
  const steps = quest.steps ?? [];

  const drawerCell = (idx: number, field: StepDrawerField, text: string, set: boolean) => {
    const active = drawer?.row === idx && drawer.field === field;
    return (
      <button
        type="button"
        onClick={() => setDrawer(active ? null : { row: idx, field })}
        title={`${text} — click to edit`}
        className={`flex w-full items-center gap-1 px-1.5 py-1 text-left hover:bg-parchment/5 ${active ? "bg-ember/20 ring-1 ring-inset ring-ember/70" : ""} ${set ? "text-parchment/90" : "text-parchment/45"}`}
      >
        <span className="min-w-0 flex-1 truncate">{text}</span>
        <span className="text-[10px] text-parchment/40">{active ? "▴" : "▾"}</span>
      </button>
    );
  };

  /** Native select styled as a grid cell, with a "missing" option for
   *  dangling ids so a broken reference is visible, not swallowed. */
  const pickCell = (
    value: string | undefined,
    known: boolean,
    onChange: (v: string | undefined) => void,
    children: ReactNode,
  ) => (
    <select
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || undefined)}
      className={`${CELL} cursor-pointer [&>*]:bg-ink [&>*]:text-parchment ${!value ? "text-parchment/45" : known ? "text-parchment/90" : "text-ember"}`}
    >
      <option value="">(pick one…)</option>
      {value && !known ? <option value={value}>(missing) {value}</option> : null}
      {children}
    </select>
  );

  const intCell = (value: number | undefined, fallback: number, min: number, onChange: (v: number) => void) => (
    <input
      type="number"
      min={min}
      value={typeof value === "number" ? value : ""}
      placeholder={String(fallback)}
      onChange={(e) => onChange(Math.max(min, Number(e.target.value) || min))}
      className={`${CELL} ${NO_SPIN} text-right placeholder:text-parchment/35 ${typeof value === "number" ? "text-parchment/90" : "text-parchment/45"}`}
    />
  );

  const encounterName = (id: string) => {
    const e = encounters.find((x) => x.id === id);
    return e ? (e.name ?? e.id) : `(missing) ${id}`;
  };

  const cols: StepCol[] = [
    // ── Step identity ──
    {
      key: "id",
      group: "Step",
      label: "ID",
      hint: "Step id — referenced by saves.",
      w: 170,
      cell: (s, i) => (
        <input
          type="text"
          value={s.id}
          onChange={(e) => onUpdateStep(i, { id: e.target.value })}
          className={`${CELL} font-mono text-parchment/85`}
        />
      ),
    },
    {
      key: "name",
      group: "Step",
      label: "Name",
      hint: "Step name shown in the player's quest log.",
      w: 150,
      cell: (s, i) => (
        <input
          type="text"
          value={s.name}
          onChange={(e) => onUpdateStep(i, { name: e.target.value })}
          className={`${CELL} text-parchment/90`}
        />
      ),
    },
    {
      key: "kind",
      group: "Step",
      label: "Kind",
      hint: "kill · retrieve · reach (spelunking) · discover · meet · clear_dungeon",
      w: 110,
      cell: (s, i) => (
        <select
          value={s.kind}
          onChange={(e) => onUpdateStep(i, { kind: e.target.value })}
          className={`${CELL} cursor-pointer font-mono text-parchment/90 [&>*]:bg-ink [&>*]:text-parchment`}
        >
          {KNOWN_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
          {/* Legacy kinds (visit / fetch / talk) show as a disabled
              option so the author sees them but can only re-pick a
              supported kind. */}
          {!KNOWN_KINDS.includes(s.kind as (typeof KNOWN_KINDS)[number]) && s.kind ? (
            <option value={s.kind} disabled>
              {s.kind} (deprecated)
            </option>
          ) : null}
        </select>
      ),
    },
    {
      key: "description",
      group: "Step",
      label: "Description",
      hint: "Optional longer text for the quest log.",
      w: 200,
      cell: (s, i) => (
        <input
          type="text"
          value={s.description ?? ""}
          onChange={(e) => onUpdateStep(i, { description: e.target.value || undefined })}
          className={`${CELL} text-parchment/90`}
        />
      ),
    },
    // ── Target (kind-specific) ──
    {
      key: "target",
      group: "Target",
      label: "Target",
      hint: "kill → encounter · retrieve → item · reach → dungeon · meet → person.",
      w: 180,
      cell: (s, i) => {
        switch (s.kind) {
          case "kill":
            return drawerCell(
              i,
              "encounter",
              s.encounter_id ? encounterName(s.encounter_id) : "(pick encounter…)",
              !!s.encounter_id,
            );
          case "retrieve":
            return pickCell(
              s.item_id,
              items.some((it) => it.id === s.item_id),
              (v) => onUpdateStep(i, { item_id: v }),
              groupItemsByCategory(items).map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name ?? it.id}
                    </option>
                  ))}
                </optgroup>
              )),
            );
          case "reach":
            return pickCell(
              s.dungeon_id,
              dungeons.some((d) => d.id === s.dungeon_id),
              (v) => onUpdateStep(i, { dungeon_id: v }),
              dungeons.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name ?? d.id}
                  {typeof d.floors === "number"
                    ? ` — ${d.floors} floor${d.floors === 1 ? "" : "s"}`
                    : ""}
                </option>
              )),
            );
          case "meet":
            return pickCell(
              s.npc_id,
              npcs.some((n) => n.id === s.npc_id),
              (v) => onUpdateStep(i, { npc_id: v }),
              npcs.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name ?? n.id}
                </option>
              )),
            );
          case "discover":
          case "clear_dungeon":
            return DASH;
          default:
            return (
              <span
                className="block px-1.5 py-1 text-amber-200/85"
                title="This kind is no longer supported — pick a supported Kind."
              >
                unsupported kind
              </span>
            );
        }
      },
    },
    {
      key: "count",
      group: "Target",
      label: "Count",
      hint: "kill → times to clear the encounter · clear_dungeon → dungeons to clear.",
      w: 56,
      cell: (s, i) =>
        USES_COUNT.has(s.kind)
          ? intCell(s.count, 1, 1, (n) => onUpdateStep(i, { count: n }))
          : DASH,
    },
    // ── Where ──
    {
      key: "map",
      group: "Where",
      label: "Map",
      hint: "Map the step takes place on. retrieve / discover need one; meet uses it only to flag entrances; reach / clear_dungeon leave it blank.",
      w: 190,
      cell: (s, i) =>
        NO_MAP.has(s.kind) && !s.map_id ? (
          DASH
        ) : (
          <MapPickerField
            className="[&>button]:rounded-none [&>button]:border-0 [&>button]:bg-transparent"
            title="Quest step map"
            value={s.map_id ?? ""}
            maps={maps}
            allowNone
            noneLabel="(no map)"
            onChange={(id) =>
              onUpdateStep(i, {
                location_kind: id ? "map" : undefined,
                map_id: id || undefined,
              })
            }
          />
        ),
    },
    {
      key: "col",
      group: "Where",
      label: "Col",
      hint: "Cell column on the map (retrieve: where the item appears; discover: the spot to find).",
      w: 52,
      cell: (s, i) =>
        USES_CELL.has(s.kind)
          ? intCell(s.col, 0, 0, (n) => onUpdateStep(i, { col: n }))
          : DASH,
    },
    {
      key: "row",
      group: "Where",
      label: "Row",
      hint: "Cell row on the map.",
      w: 52,
      cell: (s, i) =>
        USES_CELL.has(s.kind)
          ? intCell(s.row, 0, 0, (n) => onUpdateStep(i, { row: n }))
          : DASH,
    },
    {
      key: "positions",
      group: "Where",
      label: "Spawn at",
      hint: "kill → authored cells where encounter copies spawn, in order. Blank = random. Click to edit.",
      w: 96,
      cell: (s, i) =>
        s.kind === "kill"
          ? drawerCell(
              i,
              "positions",
              s.positions?.length
                ? s.positions.map((p) => `${p.col},${p.row}`).join(" · ")
                : "random",
              !!s.positions?.length,
            )
          : DASH,
    },
    // ── Extras ──
    {
      key: "meet_dialog",
      group: "Extras",
      label: "Meet line",
      hint: "meet → optional line the person says when met. Click to edit.",
      w: 130,
      cell: (s, i) =>
        s.kind === "meet"
          ? drawerCell(i, "meet_dialog", s.meet_dialog || "—", !!s.meet_dialog)
          : DASH,
    },
    {
      key: "tags",
      group: "Extras",
      label: "Tags",
      hint: "Tags on this step. Click to edit.",
      w: 90,
      cell: (s, i) =>
        drawerCell(i, "tags", s.tags?.length ? s.tags.join(", ") : "—", !!s.tags?.length),
    },
    {
      key: "rewards",
      group: "Extras",
      label: "Rewards",
      hint: "Items / reclaimed items / tile changes / travel applied the moment this step completes. Click to edit.",
      w: 130,
      cell: (s, i) => drawerCell(i, "rewards", describeStepRewards(s.rewards), !!s.rewards),
    },
  ];

  // Group header spans (consecutive columns sharing a group).
  const groups: Array<{ label: string; span: number }> = [];
  for (const c of cols) {
    const last = groups[groups.length - 1];
    if (last && last.label === c.group) last.span += 1;
    else groups.push({ label: c.group, span: 1 });
  }

  const HEAD_BG = "bg-[#232339]";
  const TH = `border-b border-r border-parchment/10 ${HEAD_BG} px-1.5 py-1 text-left font-normal`;
  const openStep = drawer && drawer.row < steps.length ? steps[drawer.row] : null;
  const updateOpen = (patch: Partial<QuestStep>) => {
    if (drawer) onUpdateStep(drawer.row, patch);
  };

  return (
    <Panel
      title={`Steps (${steps.length})`}
      hint={
        <>
          One row per step, in order. Cells that don&apos;t apply to a
          step&apos;s kind show <span className="text-parchment/45">—</span>.
          Cells with <span className="text-parchment/60">▾</span> open an editor
          under the grid. Hover a column header for what it does.
        </>
      }
    >
      {steps.length > 1 && (
        <p className="mb-2 rounded border border-amber-400/40 bg-amber-900/20 px-3 py-2 text-[13px] text-amber-100/90">
          This quest has {steps.length} steps. The convention is <b>one objective per quest</b>: for a sequence, make
          each step its own quest and chain them (&ldquo;Starts after a quest&rdquo;, no giver, turned in automatically)
          under one storyline. The Story Board can show and rearrange chained quests; steps inside one quest stay
          hidden from it. Multi-step quests still play fine.
        </p>
      )}
      <div className="overflow-x-auto rounded border border-parchment/15">
        <table className="border-separate border-spacing-0 text-[13px]">
          <thead>
            <tr>
              <th
                rowSpan={2}
                className={`${TH} sticky left-0 z-20 min-w-[110px] align-bottom text-xs uppercase tracking-wide text-parchment/60`}
              >
                Step
              </th>
              {groups.map((g) => (
                <th
                  key={g.label}
                  colSpan={g.span}
                  className={`${TH} text-[11px] uppercase tracking-wide text-parchment/50`}
                >
                  {g.label}
                </th>
              ))}
              <th rowSpan={2} className={`${TH} border-r-0`} />
            </tr>
            <tr>
              {cols.map((c) => (
                <th
                  key={c.key}
                  title={c.hint}
                  style={{ minWidth: c.w }}
                  className={`${TH} cursor-help whitespace-nowrap text-xs text-parchment/75`}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {steps.map((s, i) => {
              const bg = i % 2 === 0 ? "bg-[#1a1a2e]" : "bg-[#1e1e33]";
              const border = "border-b border-b-parchment/10";
              const missing = missingFields(s);
              return (
                <tr key={`${s.id}-${i}`} className={bg}>
                  <td className={`sticky left-0 z-10 ${bg} ${border} border-r border-r-parchment/15 px-2 py-1`}>
                    <div className="whitespace-nowrap text-parchment/90">Step {i + 1}</div>
                    <div
                      className={`whitespace-nowrap text-[11px] ${missing.length > 0 ? "text-amber-300/90" : "text-parchment/40"}`}
                    >
                      {missing.length > 0 ? `needs ${missing.join(", ")}` : "ready"}
                    </div>
                  </td>
                  {cols.map((c) => (
                    <td
                      key={c.key}
                      className={`${border} border-r border-r-parchment/10 p-0 align-middle`}
                      style={{ minWidth: c.w, maxWidth: c.w * 1.6 }}
                    >
                      {c.cell(s, i)}
                    </td>
                  ))}
                  <td className={`${border} px-1 text-center`}>
                    <button
                      type="button"
                      onClick={() => {
                        setDrawer(null);
                        onDeleteStep(i);
                      }}
                      title={`Delete step ${i + 1}`}
                      className="rounded px-1.5 text-parchment/45 hover:bg-ember/30 hover:text-parchment"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
            {steps.length === 0 ? (
              <tr>
                <td colSpan={cols.length + 2} className="px-3 py-3 text-[13px] text-parchment/60">
                  No steps yet. Click <strong>+ Add step</strong> below.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {drawer && openStep ? (
        <div className="mt-2 rounded border border-ember/40 bg-ink/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] uppercase tracking-wide text-parchment/75">
              Step {drawer.row + 1} — {openStep.name} · {STEP_DRAWER_LABELS[drawer.field]}
            </h3>
            <button
              type="button"
              onClick={() => setDrawer(null)}
              className="rounded border border-parchment/20 px-2 py-0.5 text-[13px] text-parchment/75 hover:text-parchment"
            >
              Done
            </button>
          </div>
          {drawer.field === "encounter" ? (
            <div className="mt-2">
              <EncounterPicker
                value={openStep.encounter_id ?? ""}
                encounters={encounters}
                onChange={(id) => updateOpen({ encounter_id: id || undefined })}
              />
              <p className="mt-1 text-xs text-parchment/65">
                The party clears the step by defeating this encounter the
                number of times in the <strong>Count</strong> column.
              </p>
            </div>
          ) : drawer.field === "positions" ? (
            <PositionsList
              positions={openStep.positions ?? []}
              count={typeof openStep.count === "number" ? openStep.count : 1}
              onChange={(arr) => updateOpen({ positions: arr.length === 0 ? undefined : arr })}
            />
          ) : drawer.field === "meet_dialog" ? (
            <textarea
              value={openStep.meet_dialog ?? ""}
              onChange={(e) => updateOpen({ meet_dialog: e.target.value || undefined })}
              rows={3}
              className="mt-2 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
            />
          ) : drawer.field === "tags" ? (
            <div className="mt-1">
              <TagsPicker
                tags={openStep.tags ?? []}
                existing={existingTags}
                onChange={(tags) => updateOpen({ tags })}
              />
            </div>
          ) : (
            <div className="mt-2 grid">
              <StepRewardsEditor
                rewards={openStep.rewards}
                items={items}
                maps={maps}
                onUpdate={(rewards) => updateOpen({ rewards })}
              />
            </div>
          )}
        </div>
      ) : null}

      <div className="mt-2">
        <button
          type="button"
          onClick={onAddStep}
          className="rounded border border-ember/50 bg-ember/20 px-2 py-1 text-[13px] text-parchment hover:bg-ember/40"
        >
          + Add step
        </button>
      </div>
    </Panel>
  );
}

// ── Quest Giver editor ──────────────────────────────────────────────

const EMPTY_GIVER: QuestGiver = {
  npc_name: "",
  npc_sprite: "",
  start_dialog: "",
  end_dialog: "",
};

function QuestGiverEditor({
  giver,
  onUpdate,
}: {
  giver: QuestGiver | undefined;
  onUpdate: (giver: QuestGiver | undefined) => void;
}) {
  const has = giver !== undefined;
  const g = giver ?? EMPTY_GIVER;
  return (
    <section className="mt-4 rounded border border-parchment/10 bg-ink/30 p-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] uppercase tracking-wide text-parchment/75">
          Quest Giver
        </h3>
        {has ? (
          <button
            type="button"
            onClick={() => onUpdate(undefined)}
            className="rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
            title="Remove the quest_giver block from this quest."
          >
            Remove
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onUpdate({ ...EMPTY_GIVER })}
            className="rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-xs text-parchment hover:bg-ember/40"
          >
            + Add
          </button>
        )}
      </div>
      {has ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs uppercase tracking-wide text-parchment/65">
              NPC name
            </span>
            <input
              type="text"
              value={g.npc_name}
              onChange={(e) =>
                onUpdate({ ...g, npc_name: e.target.value })
              }
              placeholder="Old Hermit"
              className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
            />
          </label>
          <div className="block">
            <span className="text-xs uppercase tracking-wide text-parchment/65">
              NPC sprite
            </span>
            <div className="mt-0.5">
              <SpritePicker
                value={g.npc_sprite}
                config={NPC_SPRITE_CONFIG}
                onChange={(v) => onUpdate({ ...g, npc_sprite: v })}
              />
            </div>
          </div>
          <label className="block sm:col-span-2">
            <span className="text-xs uppercase tracking-wide text-parchment/65">
              Start dialog
            </span>
            <textarea
              value={g.start_dialog}
              onChange={(e) =>
                onUpdate({ ...g, start_dialog: e.target.value })
              }
              rows={2}
              placeholder="Greetings, traveler…"
              className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs uppercase tracking-wide text-parchment/65">
              End dialog
            </span>
            <textarea
              value={g.end_dialog}
              onChange={(e) =>
                onUpdate({ ...g, end_dialog: e.target.value })
              }
              rows={2}
              placeholder="You did it! Take this for your trouble."
              className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs uppercase tracking-wide text-parchment/65">
              Post-quest dialog (optional)
            </span>
            <textarea
              value={g.post_dialog ?? ""}
              onChange={(e) =>
                onUpdate({ ...g, post_dialog: e.target.value })
              }
              rows={2}
              placeholder="Good to see you again, friend. (Shown after turn-in — the giver becomes a normal NPC.)"
              className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs uppercase tracking-wide text-parchment/65">
              Before it&apos;s available (optional)
            </span>
            <textarea
              value={g.locked_dialog ?? ""}
              onChange={(e) =>
                onUpdate({ ...g, locked_dialog: e.target.value || undefined })
              }
              rows={2}
              placeholder="Times are hard, friend. (Shown while a quest under “Only available after” isn't turned in yet.)"
              className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
            />
          </label>
        </div>
      ) : (
        <p className="mt-1 text-xs text-parchment/65">
          No quest giver. Click <strong>+ Add</strong> to specify the NPC
          who offers and accepts this quest.
        </p>
      )}
    </section>
  );
}

// ── Rewards editor ──────────────────────────────────────────────────

const EMPTY_REWARDS: Rewards = {};

function RewardsEditor({
  rewards,
  items,
  maps,
  onUpdate,
}: {
  rewards: Rewards | undefined;
  items: ItemSummary[];
  maps: MapSummary[];
  onUpdate: (rewards: Rewards | undefined) => void;
}) {
  const has = rewards !== undefined;
  const r = rewards ?? EMPTY_REWARDS;

  const patch = (p: Partial<Rewards>) => {
    const next: Rewards = { ...r, ...p };
    // Drop empty / undefined keys so the persisted JSON stays clean.
    for (const k of Object.keys(next) as Array<keyof Rewards>) {
      const v = next[k];
      if (v === undefined) delete next[k];
      if (Array.isArray(v) && v.length === 0) delete next[k];
      if ((k === "xp" || k === "gold") && typeof v === "number" && v === 0) {
        // Zero is a legit value; leave it alone. (Earlier rule was
        // too aggressive — keep zeros.)
      }
    }
    onUpdate(next);
  };

  return (
    <section className="mt-3 rounded border border-parchment/10 bg-ink/30 p-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] uppercase tracking-wide text-parchment/75">
          Rewards
        </h3>
        {has ? (
          <button
            type="button"
            onClick={() => onUpdate(undefined)}
            className="rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
            title="Remove the rewards block from this quest."
          >
            Remove
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onUpdate({})}
            className="rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-xs text-parchment hover:bg-ember/40"
          >
            + Add
          </button>
        )}
      </div>
      {has ? (
        <div className="mt-2 space-y-3">
          {/* XP + Gold */}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="text-xs uppercase tracking-wide text-parchment/65">
                XP
              </span>
              <input
                type="number"
                value={r.xp ?? ""}
                placeholder="0"
                onChange={(e) =>
                  patch({
                    xp:
                      e.target.value === ""
                        ? undefined
                        : Number(e.target.value) || 0,
                  })
                }
                className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
              />
            </label>
            <label className="block">
              <span className="text-xs uppercase tracking-wide text-parchment/65">
                Gold
              </span>
              <input
                type="number"
                value={r.gold ?? ""}
                placeholder="0"
                onChange={(e) =>
                  patch({
                    gold:
                      e.target.value === ""
                        ? undefined
                        : Number(e.target.value) || 0,
                  })
                }
                className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
              />
            </label>
          </div>

          {/* Items */}
          <ItemsList
            items={r.items ?? []}
            catalog={items}
            onChange={(arr) => patch({ items: arr })}
          />

          {/* tile_add — the only tile-mutation reward. Always
              specifies a target tile_id; "removing" a tile is just
              painting the replacement tile here. */}
          <TileOpsList
            label="Tile changes"
            ops={r.tile_add ?? []}
            maps={maps}
            withTileId={true}
            onChange={(arr) => patch({ tile_add: arr as TileAddOp[] })}
          />

          {/* travel — the giver sends the party somewhere, usually a
              hidden map. Fires after the other rewards land. */}
          <TravelEditor
            travel={r.travel}
            maps={maps}
            when="at turn-in"
            onChange={(t) => patch({ travel: t })}
          />
        </div>
      ) : (
        <p className="mt-1 text-xs text-parchment/65">
          No rewards. Click <strong>+ Add</strong> to specify XP, gold,
          items, tile changes, or a trip to another map applied on
          completion.
        </p>
      )}
    </section>
  );
}

// ── Step-level rewards editor ───────────────────────────────────────
//
// Mirrors {@link RewardsEditor} but for a single QuestStep. The
// step-level envelope is a strict subset — only items + tile_add —
// because XP and gold stay on the quest-level rewards so the bigger
// numerical payoff still lands at turn-in. Authors use this to gate
// the next step on a map change (a bridge appears, a passage opens)
// or seed inventory the next step needs (here's the key for the door
// you're about to find).

const EMPTY_STEP_REWARDS: StepRewards = {};

function StepRewardsEditor({
  rewards,
  items,
  maps,
  onUpdate,
}: {
  rewards: StepRewards | undefined;
  items: ItemSummary[];
  maps: MapSummary[];
  onUpdate: (rewards: StepRewards | undefined) => void;
}) {
  const has = rewards !== undefined;
  const r = rewards ?? EMPTY_STEP_REWARDS;

  // Drop empty / undefined keys so the persisted JSON stays clean —
  // a step that authors no rewards round-trips as an absent `rewards`
  // field rather than `{ items: [], tile_add: [] }`.
  const patch = (p: Partial<StepRewards>) => {
    const next: StepRewards = { ...r, ...p };
    for (const k of Object.keys(next) as Array<keyof StepRewards>) {
      const v = next[k];
      if (v === undefined) delete next[k];
      if (Array.isArray(v) && v.length === 0) delete next[k];
    }
    onUpdate(next);
  };

  return (
    <fieldset className="sm:col-span-4 rounded border border-parchment/15 bg-ink/20 p-2">
      <legend className="px-1 text-xs uppercase tracking-wide text-parchment/75">
        Step Rewards
      </legend>
      <div className="flex items-center justify-between">
        <p className="text-xs text-parchment/75">
          Items granted, items reclaimed, tile changes, and a trip to
          another map, applied <strong>immediately</strong> when this
          step completes — use to
          gate the next step on a map change (build a bridge, open a
          passage), seed inventory the next step needs, or reclaim an
          overpowered quest item so it can&apos;t unbalance later play.
        </p>
        {has ? (
          <button
            type="button"
            onClick={() => onUpdate(undefined)}
            className="ml-2 shrink-0 rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
            title="Remove the rewards block from this step."
          >
            Remove
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onUpdate({})}
            className="ml-2 shrink-0 rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-xs text-parchment hover:bg-ember/40"
          >
            + Add
          </button>
        )}
      </div>
      {has ? (
        <div className="mt-2 space-y-3">
          {/* Items dropped into the party's inventory on step
              completion. Reuses the quest-level ItemsList component
              so add / remove / pick-from-catalog behavior stays
              consistent across the two scopes. */}
          <ItemsList
            items={r.items ?? []}
            catalog={items}
            onChange={(arr) => patch({ items: arr })}
          />
          {/* return_items — the inverse of the grant list above: each
              listed id is reclaimed from the party's inventory when the
              step completes. The "Return Item" feature — hand out an
              overpowered tool for one step, take it back after. */}
          <ItemsList
            label="Return items"
            emptyText="(no items reclaimed)"
            items={r.return_items ?? []}
            catalog={items}
            onChange={(arr) => patch({ return_items: arr })}
          />
          {/* tile_add — paint a palette tile at (map, col, row) on
              completion. Same component the quest-level rewards use;
              `withTileId` is always true because the only step
              tile-mutation reward is a full paint. */}
          <TileOpsList
            label="Tile changes"
            ops={r.tile_add ?? []}
            maps={maps}
            withTileId={true}
            onChange={(arr) => patch({ tile_add: arr as TileAddOp[] })}
          />
          {/* travel — pair with a "meet" step on the quest giver for a
              mid-quest "report back and get sent somewhere" beat. */}
          <TravelEditor
            travel={r.travel}
            maps={maps}
            when="when this step completes"
            onChange={(t) => patch({ travel: t })}
          />
        </div>
      ) : null}
    </fieldset>
  );
}

// ── Encounter positions list (kill steps) ───────────────────────────
//
// Authored anchor cells for a kill step's spawn pass. Each row is a
// (col, row) pair on the step's map; the runtime consumes them in
// order — `positions[0]` for the first copy, `positions[1]` for the
// second, etc. Copies beyond `positions.length` (or whose authored
// cell isn't walkable at spawn time) fall back to random placement,
// so a partial list is a valid mix of authored + random copies.
//
// The component shows a hint when `positions.length` doesn't match
// `count` so the author notices a half-authored placement before
// shipping the quest.

function PositionsList({
  positions,
  count,
  onChange,
}: {
  positions: Array<{ col: number; row: number }>;
  count: number;
  onChange: (next: Array<{ col: number; row: number }>) => void;
}) {
  const updateAt = (
    idx: number,
    patch: Partial<{ col: number; row: number }>,
  ) => {
    const next = positions.map((p) => ({ ...p }));
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };
  const removeAt = (idx: number) => {
    const next = positions.map((p) => ({ ...p }));
    next.splice(idx, 1);
    onChange(next);
  };
  const add = () => {
    onChange([...positions, { col: 0, row: 0 }]);
  };
  // Help the author notice when authored count drifts from `count`.
  // Over-authored (more positions than copies) silently truncates at
  // spawn; under-authored copies fall back to random placement.
  const drift =
    positions.length === 0
      ? null
      : positions.length < count
        ? `${count - positions.length} of ${count} copies will fall back to random placement.`
        : positions.length > count
          ? `${positions.length - count} extra position${positions.length - count === 1 ? "" : "s"} will be ignored (count is ${count}).`
          : null;
  return (
    <div className="mt-2">
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-parchment/75">
          Encounter positions ({positions.length})
        </span>
        <button
          type="button"
          onClick={add}
          className="rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-xs text-parchment hover:bg-ember/40"
        >
          + Add position
        </button>
      </div>
      {positions.length === 0 ? (
        <p className="mt-1 text-xs text-parchment/65">
          No positions authored. Encounter copies spawn on random
          walkable cells (historical behaviour).
        </p>
      ) : (
        <ul className="mt-1 space-y-1">
          {positions.map((p, i) => (
            <li
              key={i}
              className="grid items-center gap-1 sm:grid-cols-[auto_5rem_5rem_1fr_auto]"
            >
              <span className="text-xs uppercase tracking-wide text-parchment/65">
                #{i + 1}
              </span>
              <label className="block">
                <span className="text-xs uppercase tracking-wide text-parchment/65">
                  Col
                </span>
                <input
                  type="number"
                  min={0}
                  value={p.col}
                  onChange={(e) =>
                    updateAt(i, {
                      col: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 font-mono text-[13px] text-parchment/90"
                />
              </label>
              <label className="block">
                <span className="text-xs uppercase tracking-wide text-parchment/65">
                  Row
                </span>
                <input
                  type="number"
                  min={0}
                  value={p.row}
                  onChange={(e) =>
                    updateAt(i, {
                      row: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 font-mono text-[13px] text-parchment/90"
                />
              </label>
              <span aria-hidden />
              <button
                type="button"
                onClick={() => removeAt(i)}
                className="self-end rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {drift ? (
        <p className="mt-1 text-xs text-amber-200/85">{drift}</p>
      ) : null}
    </div>
  );
}

// ── Items reward list ───────────────────────────────────────────────

function ItemsList({
  items,
  catalog,
  onChange,
  label = "Items",
  emptyText = "(no item rewards)",
}: {
  items: string[];
  catalog: ItemSummary[];
  onChange: (next: string[]) => void;
  /** Section heading — defaults to "Items" (the grant list); the
   *  Return Items list passes "Return items". */
  label?: string;
  /** Placeholder shown when the list is empty. */
  emptyText?: string;
}) {
  const updateAt = (idx: number, id: string) => {
    const next = items.slice();
    next[idx] = id;
    onChange(next);
  };
  const removeAt = (idx: number) => {
    const next = items.slice();
    next.splice(idx, 1);
    onChange(next);
  };
  const add = () => {
    onChange([...items, catalog[0]?.id ?? ""]);
  };
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-parchment/75">
          {label} ({items.length})
        </span>
        <button
          type="button"
          onClick={add}
          className="rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-xs text-parchment hover:bg-ember/40"
        >
          + Add item
        </button>
      </div>
      {items.length === 0 ? (
        <p className="mt-1 text-xs text-parchment/65">
          {emptyText}
        </p>
      ) : (
        <ul className="mt-1 space-y-1">
          {items.map((id, i) => {
            const known = catalog.some((c) => c.id === id);
            return (
              <li key={i} className="flex items-center gap-2">
                <select
                  value={id}
                  onChange={(e) => updateAt(i, e.target.value)}
                  className="min-w-0 flex-1 rounded border border-parchment/20 bg-ink/50 px-2 py-1 font-mono text-[13px] text-parchment/90"
                >
                  {!known && id ? (
                    <option value={id}>(missing) {id}</option>
                  ) : null}
                  {!id ? (
                    <option value="">— choose an item —</option>
                  ) : null}
                  {groupItemsByCategory(catalog).map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.items.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name ?? c.id} ({c.id})
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => removeAt(i)}
                  className="rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ── Travel reward editor (quest- and step-level) ────────────────────
//
// One optional destination: map + cell + an optional line the giver
// says on the announcement placard. Shows link-graph hints so the
// author can see at a glance that (a) the destination really is
// hidden — nothing links in, so this reward is the only way there —
// and (b) it has a way back out, so the party isn't stranded.

function TravelEditor({
  travel,
  maps,
  when,
  onChange,
}: {
  travel: TravelReward | undefined;
  maps: MapSummary[];
  /** Copy for when the trip fires ("at turn-in", "when this step
   *  completes"). */
  when: string;
  onChange: (next: TravelReward | undefined) => void;
}) {
  if (!travel) {
    return (
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-parchment/75">
          Travel (none)
        </span>
        <button
          type="button"
          onClick={() =>
            onChange({ map: maps[0]?.id ?? "", col: 0, row: 0 })
          }
          className="rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-xs text-parchment hover:bg-ember/40"
          title={`Send the party to a map ${when}.`}
        >
          + Add
        </button>
      </div>
    );
  }

  const dest = maps.find((m) => m.id === travel.map);
  const patch = (p: Partial<TravelReward>) => {
    const next: TravelReward = { ...travel, ...p };
    if (!next.message) delete next.message;
    onChange(next);
  };
  const outOfBounds =
    !!dest &&
    typeof dest.width === "number" &&
    typeof dest.height === "number" &&
    (travel.col < 0 ||
      travel.row < 0 ||
      travel.col >= dest.width ||
      travel.row >= dest.height);

  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-parchment/75">
          Travel
        </span>
        <button
          type="button"
          onClick={() => onChange(undefined)}
          className="rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
        >
          Remove
        </button>
      </div>
      <p className="mt-1 text-xs text-parchment/65">
        Sends the party to this cell {when}. The player sees an
        announcement with the giver&apos;s message and a Travel button.
      </p>
      <div className="mt-1 grid items-center gap-1 sm:grid-cols-[1fr_auto_auto]">
        <MapPickerField
          title="Travel destination"
          value={travel.map}
          maps={maps.map((m) =>
            m.linkedFrom === 0 ? { ...m, note: "hidden — no links lead here" } : m,
          )}
          onChange={(id) => patch({ map: id })}
        />
        <input
          type="number"
          min={0}
          value={travel.col}
          onChange={(e) => patch({ col: Number(e.target.value) || 0 })}
          placeholder="col"
          className="w-16 rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
          title="Landing column"
        />
        <input
          type="number"
          min={0}
          value={travel.row}
          onChange={(e) => patch({ row: Number(e.target.value) || 0 })}
          placeholder="row"
          className="w-16 rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
          title="Landing row"
        />
      </div>
      <textarea
        value={travel.message ?? ""}
        onChange={(e) => patch({ message: e.target.value })}
        placeholder="Optional line from the giver, e.g. “Take this chart — it leads to the Sunken Vault.”"
        rows={2}
        className="mt-1 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
      />
      <div className="mt-1 space-y-0.5 text-xs">
        {!travel.map ? (
          <p className="text-amber-200/90">Choose a destination map.</p>
        ) : !dest ? (
          <p className="text-amber-200/90">
            Unknown map id — not present in maps.json.
          </p>
        ) : (
          <>
            {outOfBounds ? (
              <p className="text-amber-200/90">
                ({travel.col}, {travel.row}) is outside {dest.name ?? dest.id}{" "}
                ({dest.width}×{dest.height}).
              </p>
            ) : null}
            {dest.linkedFrom === 0 ? (
              <p className="text-parchment/65">
                Nothing links to this map — this reward is the only way
                in.
              </p>
            ) : null}
            {dest.hasExit === false ? (
              <p className="text-amber-200/90">
                This map has no link tiles leading out — the party will
                be stranded unless something else gets them back.
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

// ── Tile-ops list (used by the tile_add rewards section) ────────────
// The component carries a `withTileId` flag for future tile-op kinds
// that might omit the replacement id, but today the only caller passes
// `withTileId={true}` — tile_add is the sole tile-mutation reward.

function TileOpsList({
  label,
  ops,
  maps,
  withTileId,
  onChange,
}: {
  label: string;
  ops: Array<TileOp | TileAddOp>;
  maps: MapSummary[];
  withTileId: boolean;
  onChange: (next: Array<TileOp | TileAddOp>) => void;
}) {
  const updateAt = (
    idx: number,
    patch: Partial<TileAddOp>,
  ) => {
    const next = ops.slice();
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };
  const removeAt = (idx: number) => {
    const next = ops.slice();
    next.splice(idx, 1);
    onChange(next);
  };
  const add = () => {
    const base: TileOp = { map: maps[0]?.id ?? "", col: 0, row: 0 };
    if (withTileId) onChange([...ops, { ...base, tile_id: "" }]);
    else onChange([...ops, base]);
  };
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-parchment/75">
          {label} ({ops.length})
        </span>
        <button
          type="button"
          onClick={add}
          className="rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-xs text-parchment hover:bg-ember/40"
        >
          + Add
        </button>
      </div>
      {ops.length === 0 ? (
        <p className="mt-1 text-xs text-parchment/65">(none)</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {ops.map((op, i) => {
            const mapKnown = maps.some((m) => m.id === op.map);
            const asAdd = op as TileAddOp;
            return (
              <li
                key={i}
                className={`grid items-center gap-1 ${
                  withTileId
                    ? "sm:grid-cols-[1fr_auto_auto_1fr_auto]"
                    : "sm:grid-cols-[1fr_auto_auto_auto]"
                }`}
              >
                <MapPickerField
                  title="Tile change map"
                  value={op.map}
                  maps={maps}
                  onChange={(id) => updateAt(i, { map: id })}
                />
                <input
                  type="number"
                  value={op.col}
                  onChange={(e) =>
                    updateAt(i, { col: Number(e.target.value) || 0 })
                  }
                  placeholder="col"
                  className="w-16 rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
                  title="col"
                />
                <input
                  type="number"
                  value={op.row}
                  onChange={(e) =>
                    updateAt(i, { row: Number(e.target.value) || 0 })
                  }
                  placeholder="row"
                  className="w-16 rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
                  title="row"
                />
                {withTileId ? (
                  <input
                    type="text"
                    value={asAdd.tile_id ?? ""}
                    onChange={(e) =>
                      updateAt(i, { tile_id: e.target.value })
                    }
                    placeholder="tile_id"
                    className="min-w-0 rounded border border-parchment/20 bg-ink/50 px-2 py-1 font-mono text-[13px] text-parchment/90"
                    title="The Map Tile id placed at this cell."
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => removeAt(i)}
                  className="rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ── New Quest form ──────────────────────────────────────────────────

function NewQuestForm({
  existingIds,
  existingTags,
  onCreate,
  onCancel,
}: {
  existingIds: Set<string>;
  existingTags: string[];
  onCreate: (rec: QuestRecord) => void;
  onCancel: () => void;
}) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);

  const trimmedId = id.trim();
  const idValid = ID_PATTERN.test(trimmedId);
  const idCollision = existingIds.has(trimmedId);
  const idError =
    trimmedId.length === 0
      ? null
      : !idValid
        ? "ID must be lowercase letters/digits/hyphens/underscores, starting with a letter."
        : idCollision
          ? `A quest with id "${trimmedId}" already exists.`
          : null;
  const canSubmit =
    trimmedId.length > 0 && !idError && name.trim().length > 0;

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const rec: QuestRecord = {
      id: trimmedId,
      name: name.trim(),
      description: description.trim(),
      tags,
      steps: [],
    };
    onCreate(rec);
  };

  return (
    <form
      onSubmit={onSubmit}
      className="rounded-md border border-parchment/15 bg-ink/30 p-4"
    >
      <h2 className="font-display text-lg text-parchment">New Quest</h2>
      <p className="mt-1 text-sm text-parchment/75">
        Create the quest record first. Add steps inline after it opens.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-[13px] uppercase tracking-wide text-parchment/65">
            ID
          </span>
          <input
            type="text"
            value={id}
            onChange={(e) => setId(e.target.value)}
            placeholder="the_lost_amulet"
            className="mt-1 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 font-mono text-sm text-parchment/90"
          />
          {idError ? (
            <p className="mt-1 text-[13px] text-ember/80">{idError}</p>
          ) : (
            <p className="mt-1 text-[13px] text-parchment/65">
              Key in <code>quests.json</code>.
            </p>
          )}
        </label>
        <label className="block">
          <span className="text-[13px] uppercase tracking-wide text-parchment/65">
            Name
          </span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="The Lost Amulet"
            className="mt-1 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-sm text-parchment/90"
          />
        </label>
        <label className="block sm:col-span-2">
          <span className="text-[13px] uppercase tracking-wide text-parchment/65">
            Description
          </span>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="An old hermit asks the party to retrieve a family heirloom…"
            className="mt-1 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-sm text-parchment/90"
          />
        </label>
        <div className="block sm:col-span-2">
          <span className="text-[13px] uppercase tracking-wide text-parchment/65">
            Tags
          </span>
          <TagsPicker
            tags={tags}
            existing={existingTags}
            onChange={setTags}
          />
        </div>
      </div>
      <div className="mt-4 flex items-center gap-2">
        <button
          type="submit"
          disabled={!canSubmit}
          className="rounded border border-ember/60 bg-ember/30 px-3 py-1 text-sm text-parchment hover:bg-ember/50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Create
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded border border-parchment/20 px-3 py-1 text-sm text-parchment/85 hover:bg-ink/40"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/** "How else does this quest start?" — automatic start triggers.
 *  Each row is one event; the first matching event while the quest
 *  is still untaken starts it and shows the player a New Quest
 *  notification (the row's message, else the first step). */
function StartTriggersEditor({
  moduleId,
  triggers,
  maps,
  quests,
  returnToGiver,
  hasGiver,
  onChange,
}: {
  moduleId: string;
  triggers: StartTrigger[];
  maps: MapSummary[];
  quests: Array<{ id: string; name: string }>;
  returnToGiver: boolean;
  hasGiver: boolean;
  onChange: (next: StartTrigger[]) => void;
}) {
  const updateAt = (i: number, patch: Partial<StartTrigger>) => {
    onChange(
      triggers.map((t, j) => {
        if (j !== i) return t;
        const next: StartTrigger = { ...t, ...patch };
        // Keep only the id field the kind uses, and drop empties.
        if (next.kind !== "enter_map" && next.kind !== "leave_map") delete next.map_id;
        if (next.kind !== "read_lore") delete next.lore_id;
        if (next.kind !== "quest_done") delete next.quest_id;
        if (!next.message) delete next.message;
        return next;
      }),
    );
  };
  return (
    <div className="mt-4">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] uppercase tracking-wide text-parchment/75">
          Starts automatically when ({triggers.length})
        </h3>
        <button
          type="button"
          onClick={() => onChange([...triggers, { kind: "enter_map", map_id: "" }])}
          className="rounded border border-parchment/25 px-2 py-0.5 text-xs text-parchment/85 hover:bg-ink/40"
        >
          + Add Trigger
        </button>
      </div>
      <p className="mt-1 text-xs text-parchment/65">
        Starts the quest with no giver conversation — the player gets a
        &ldquo;New Quest&rdquo; notification. Any one trigger is enough;
        a quest the party already has is never restarted.
      </p>
      {triggers.length > 0 && returnToGiver && !hasGiver ? (
        <p className="mt-1 text-xs text-amber-300/90">
          ⚠ &ldquo;Return to quest giver&rdquo; is on but no giver is set
          — the party would have no one to turn this quest in to.
        </p>
      ) : null}
      <ul className="mt-2 space-y-2">
        {triggers.map((t, i) => {
          const mapKnown = maps.some((m) => m.id === t.map_id);
          return (
            <li
              key={i}
              className="rounded border border-parchment/15 bg-ink/30 px-2 py-2"
            >
              <div className="grid items-center gap-1 sm:grid-cols-[auto_1fr_auto]">
                <select
                  value={t.kind}
                  onChange={(e) =>
                    updateAt(i, { kind: e.target.value as StartTriggerKind })
                  }
                  className="rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
                  title="Event"
                >
                  {(Object.keys(START_TRIGGER_LABELS) as StartTriggerKind[]).map(
                    (k) => (
                      <option key={k} value={k}>
                        {START_TRIGGER_LABELS[k]}
                      </option>
                    ),
                  )}
                </select>
                <div className="min-w-0">
                  {t.kind === "enter_map" || t.kind === "leave_map" ? (
                    <MapPickerField
                      title={t.kind === "enter_map" ? "Start when entering map" : "Start when leaving map"}
                      value={t.map_id ?? ""}
                      maps={maps}
                      onChange={(id) => updateAt(i, { map_id: id })}
                    />
                  ) : t.kind === "quest_done" ? (
                    <select
                      value={t.quest_id ?? ""}
                      onChange={(e) => updateAt(i, { quest_id: e.target.value })}
                      className="w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
                      title="Starts when this quest is turned in (its rewards granted). Chains quests into stages of a story."
                    >
                      <option value="">— choose the quest before —</option>
                      {t.quest_id && !quests.some((q) => q.id === t.quest_id) ? (
                        <option value={t.quest_id}>{t.quest_id} (missing)</option>
                      ) : null}
                      {quests.map((q) => (
                        <option key={q.id} value={q.id}>
                          {q.name || q.id}
                        </option>
                      ))}
                    </select>
                  ) : t.kind === "read_lore" ? (
                    <LorePicker
                      value={t.lore_id ?? ""}
                      moduleId={moduleId}
                      noneLabel="— choose lore —"
                      help="A bookshelf, plaque or book item carrying this lore. Any read counts, first or not."
                      onChange={(lore_id) => updateAt(i, { lore_id })}
                    />
                  ) : (
                    <span className="text-xs text-parchment/65">
                      Fires when a new game begins (and on the first load
                      of an existing save after this quest is added).
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onChange(triggers.filter((_, j) => j !== i))}
                  className="rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/70 hover:bg-ink/40"
                  title="Remove this trigger"
                >
                  ✕
                </button>
              </div>
              <input
                type="text"
                value={t.message ?? ""}
                onChange={(e) => updateAt(i, { message: e.target.value })}
                placeholder="Notification line (optional) — e.g. “The letter speaks of a ruined shrine to the north.”"
                className="mt-1 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** "Only available after" — quests to turn in before this one is
 *  offered at all. Until then its giver only chats (their locked
 *  line), its notice boards don't list it and its triggers don't fire. */
function RequiresEditor({
  requires,
  quests,
  hasGiver,
  onChange,
}: {
  requires: string[];
  quests: Array<{ id: string; name: string }>;
  hasGiver: boolean;
  onChange: (next: string[]) => void;
}) {
  const nameOf = (id: string) => quests.find((q) => q.id === id)?.name || id;
  const left = quests.filter((q) => !requires.includes(q.id));
  return (
    <div className="mt-4">
      <h3 className="text-[13px] uppercase tracking-wide text-parchment/75">
        Only available after ({requires.length})
      </h3>
      <p className="mt-1 text-xs text-parchment/65">
        Quests the party must turn in first. Until then this quest isn&apos;t
        offered anywhere: {hasGiver ? "its giver just chats (their locked line), " : ""}notice
        boards don&apos;t list it and its start triggers don&apos;t fire. All of
        them are needed.
      </p>
      {requires.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {requires.map((id) => (
            <li
              key={id}
              className="flex items-center gap-1 rounded border border-parchment/20 bg-ink/40 px-2 py-0.5 text-[13px] text-parchment/90"
            >
              {nameOf(id)}
              {!quests.some((q) => q.id === id) ? (
                <span className="text-amber-300/90" title="No quest with this id — it's ignored in play">
                  (missing)
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => onChange(requires.filter((r) => r !== id))}
                className="ml-1 text-parchment/60 hover:text-ember"
                title="Remove"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <select
        value=""
        onChange={(e) => e.target.value && onChange([...requires, e.target.value])}
        className="mt-2 rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
      >
        <option value="">+ Add a quest to finish first…</option>
        {left.map((q) => (
          <option key={q.id} value={q.id}>
            {q.name || q.id}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Notice boards this quest is posted on. A board is any map cell
 *  whose Board field holds the same id (set in the Map Editor). */
function BoardsEditor({
  boards,
  onChange,
}: {
  boards: string[];
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const id = draft.trim();
    if (!id || boards.includes(id)) return;
    onChange([...boards, id]);
    setDraft("");
  };
  return (
    <div className="mt-4">
      <h3 className="text-[13px] uppercase tracking-wide text-parchment/75">
        Posted on notice boards
      </h3>
      <p className="mt-1 text-xs text-parchment/65">
        Board ids (a map cell&apos;s <strong>Board</strong> field in the Map
        Editor). Bumping the board lists every untaken quest posted there and
        lets the player pick. The quest giver, if any, is shown as the poster.
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {boards.map((b) => (
          <span
            key={b}
            className="inline-flex items-center gap-1 rounded border border-amber-300/40 bg-amber-300/10 px-2 py-0.5 font-mono text-xs text-amber-100"
          >
            {b}
            <button
              type="button"
              onClick={() => onChange(boards.filter((x) => x !== b))}
              className="text-amber-200/70 hover:text-amber-100"
              title="Remove from this board"
            >
              ✕
            </button>
          </span>
        ))}
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="board id, e.g. hallowmere_board"
          className="w-56 rounded border border-parchment/20 bg-ink/50 px-2 py-0.5 font-mono text-xs text-parchment/90"
        />
        <button
          type="button"
          onClick={add}
          className="rounded border border-parchment/25 px-2 py-0.5 text-xs text-parchment/85 hover:bg-ink/40"
        >
          + Post
        </button>
      </div>
    </div>
  );
}
