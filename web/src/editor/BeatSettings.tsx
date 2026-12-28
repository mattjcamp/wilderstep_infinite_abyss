"use client";

/**
 * Every setting of one beat, opened from an adventure's Beats view
 * (AdventuresBrowse). A beat is a quest record, and the Beats view
 * edits the common fields; this has the rest.
 *
 *   - The core is a spreadsheet-style grid: one row per `steps[]`
 *     entry, one column per field. Cells that don't apply to a row's
 *     `kind` show a dash. List-valued / rich cells (encounter,
 *     positions, meet line, tags, rewards) open an editor under the
 *     grid.
 *   - Beat-wide blocks (giver, rewards, start triggers, notice boards)
 *     sit in panels below the grid.
 *
 * It owns no storage: edits go to the adventure through `edit`.
 */

import { useMemo, useState, type ReactNode } from "react";
import { dungeonOf, meetPlaceProblem, placesOf, withSpot } from "@/adventures/placing";
import type { StoryInput } from "@/story/derive";
import { PersonPlace } from "./PersonPlace";
import { LorePicker } from "./LorePicker";
import { deleteRecordConfirmMessage } from "./editorShell";
import { EncounterPicker, type EncounterPickerEntry } from "./EncounterPicker";
import { TagsPicker } from "./TagsPicker";
import { groupItemsByCategory } from "./itemTags";
import { MapPickerField, MapTagOrderContext } from "./MapPickerDialog";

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
  quest_done: "Another beat is turned in",
};

interface QuestRecord {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  /** Finishing this beat ends the module's main adventure and plays
   *  the finale. At most one per module. */
  main_quest?: boolean;
  /** When true, the party has to go back to the quest giver to turn
   *  the quest in. Absent / false (the default) → rewards are granted
   *  the moment the last step completes. */
  return_to_giver?: boolean;
  /** "any": a choice — the first step done finishes the quest and the
   *  rest are left undone. Absent = every step must be done. */
  complete_on?: "any";
  /** Events that start the quest automatically (no giver dialog). */
  start_triggers?: StartTrigger[];
  /** Quests to turn in before this one is offered at all (giver,
   *  boards and triggers all wait). */
  requires?: string[];
  /** Notice-board ids (map cell `board`) the quest is posted on. */
  boards?: string[];
  /** What the giver says when offering the quest. The giver is
   *  whoever offers it — an NPC standing on a cell tagged with this
   *  quest, a notice board or a trigger. */
  start_dialog?: string;
  /** What the giver says at the turn-in. */
  end_dialog?: string;
  /** Optional line for when the party already did the job before
   *  taking it; else "already done?" plus the end dialog. */
  done_dialog?: string;
  /** Optional line after turn-in; else the giver NPC's own dialog. */
  post_dialog?: string;
  /** Optional line before it's offered (a quest it `requires` isn't
   *  turned in yet); else the giver NPC's own dialog. */
  locked_dialog?: string;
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

/** Link facts, givers and summaries the settings' pickers show. */
function catalogs(data: StoryInput) {
  const linkedFrom = new Map<string, Set<string>>();
  const hasExit = new Set<string>();
  const npcName = new Map(data.npcs.map((n) => [n.id, n.name || n.id]));
  // Quest id → "Name (map)" for each NPC standing on a cell tagged with it.
  const givers: Record<string, string[]> = {};
  type Cell = { link?: { map_id?: string } | null; quest?: string; npc?: string } | null;
  for (const m of data.maps) {
    const id = String(m.id);
    for (const cell of ((m.grid as Cell[][] | undefined) ?? []).flat()) {
      if (cell?.quest && cell.npc) (givers[cell.quest] ??= []).push(`${npcName.get(cell.npc) ?? cell.npc} (${m.name || id})`);
      const target = cell?.link?.map_id;
      if (!target) continue;
      hasExit.add(id);
      if (target !== id) linkedFrom.set(target, (linkedFrom.get(target) ?? new Set<string>()).add(id));
    }
  }
  return {
    givers,
    maps: data.maps.map((m) => ({ ...(m as unknown as MapSummary), linkedFrom: linkedFrom.get(String(m.id))?.size ?? 0, hasExit: hasExit.has(String(m.id)) })),
    dungeons: data.dungeons.map((d) => ({ id: String(d.id), name: d.name as string | undefined, floors: Array.isArray(d.levels) ? d.levels.length : undefined })),
  };
}

/** Every setting of one beat. `edit` saves a new version of it;
 *  `endsMain` makes it the one beat that ends the main adventure. */
export function BeatSettings({ moduleId, beat, data, mapTagOrder, edit, endsMain }: {
  moduleId: string;
  beat: Record<string, unknown>;
  data: StoryInput;
  mapTagOrder: string[];
  edit: (fn: (b: Record<string, unknown>) => Record<string, unknown>) => void;
  endsMain: (on: boolean) => void;
}) {
  const quest = { ...beat, steps: Array.isArray(beat.steps) ? beat.steps : [] } as unknown as QuestRecord;
  const quests = data.quests as unknown as QuestRecord[];
  const { givers, maps, dungeons } = useMemo(() => catalogs(data), [data]);
  const existingTags = useMemo(() => [...new Set(quests.flatMap((q) => q.tags ?? []))].sort(), [quests]);

  const onUpdate = (patch: Partial<QuestRecord>) => {
    if ("main_quest" in patch) return endsMain(patch.main_quest === true);
    edit((b) => {
      const next = { ...b, ...patch } as unknown as QuestRecord;
      // Keep the file clean: absent means off / none.
      if (next.return_to_giver !== true) delete next.return_to_giver;
      if (next.complete_on !== "any") delete next.complete_on;
      if (!next.start_triggers?.length) delete next.start_triggers;
      if (!next.requires?.length) delete next.requires;
      if (!next.boards?.length) delete next.boards;
      return next as unknown as Record<string, unknown>;
    });
  };
  const onAddStep = () => {
    const taken = new Set(quest.steps.map((s) => s.id));
    let n = quest.steps.length + 1;
    while (taken.has(`${quest.id}_step_${n}`)) n++;
    onUpdate({ steps: [...quest.steps, { id: `${quest.id}_step_${n}`, name: `Step ${n}`, kind: "kill" }] });
  };
  const onUpdateStep = (idx: number, patch: Partial<QuestStep>) =>
    onUpdate({
      steps: quest.steps.map((s, i) =>
        // Fields patched to `undefined` leave the file.
        i === idx ? (Object.fromEntries(Object.entries({ ...s, ...patch }).filter(([, v]) => v !== undefined)) as unknown as QuestStep) : s,
      ),
    });
  const onDeleteStep = (idx: number) => {
    const s = quest.steps[idx];
    if (s && !window.confirm(deleteRecordConfirmMessage({ kind: "goal", name: s.name, fileName: "adventures.json", detail: `This removes it from the beat "${quest.name}".` }))) return;
    onUpdate({ steps: quest.steps.filter((_, i) => i !== idx) });
  };

  return (
    <MapTagOrderContext.Provider value={mapTagOrder}>
      <QuestEditor
        moduleId={moduleId}
        quest={quest}
        data={data}
        items={data.items as unknown as ItemSummary[]}
        maps={maps}
        dungeons={dungeons}
        encounters={data.encounters as unknown as EncounterPickerEntry[]}
        npcs={data.npcs as unknown as NpcSummary[]}
        givenBy={givers[quest.id] ?? []}
        existingTags={existingTags}
        otherQuests={quests.filter((q) => q.id !== quest.id).map((q) => ({ id: q.id, name: q.name }))}
        onUpdate={onUpdate}
        onAddStep={onAddStep}
        onUpdateStep={onUpdateStep}
        onDeleteStep={onDeleteStep}
      />
    </MapTagOrderContext.Provider>
  );
}

// ── The form: details, steps grid, beat-wide panels ──

function QuestEditor({
  moduleId,
  quest,
  data,
  items,
  maps,
  dungeons,
  encounters,
  npcs,
  existingTags,
  otherQuests,
  givenBy,
  onUpdate,
  onAddStep,
  onUpdateStep,
  onDeleteStep,
}: {
  moduleId: string;
  quest: QuestRecord;
  data: StoryInput;
  otherQuests: Array<{ id: string; name: string }>;
  items: ItemSummary[];
  maps: MapSummary[];
  dungeons: DungeonSummary[];
  encounters: EncounterPickerEntry[];
  npcs: NpcSummary[];
  givenBy: string[];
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
                <span className="text-[13px] text-parchment/85">Ends the main adventure</span>
                <span className="text-xs text-parchment/65">
                  Finishing this beat plays the finale. Only one beat can
                  do this: checking it clears it on any other.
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
                  the beat in and collect the rewards. Off (default): rewards
                  are granted the moment the last step completes.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={quest.complete_on === "any"}
                onChange={(e) => onUpdate({ complete_on: e.target.checked ? "any" : undefined })}
                className="mt-0.5"
              />
              <span className="flex flex-col">
                <span className="text-[13px] text-parchment/85">
                  A choice: any one step finishes it
                </span>
                <span className="text-xs text-parchment/65">
                  The first step the party finishes completes the beat, and
                  the others are left undone for good (save one of two
                  prisoners). Off (default): every step must be done.
                </span>
              </span>
            </label>
          </div>
        </div>
      </Panel>

      <StepsGrid
        moduleId={moduleId}
        quest={quest}
        data={data}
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
          <QuestDialogEditor quest={quest} givenBy={givenBy} onUpdate={onUpdate} />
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
            hasGiver={givenBy.length > 0}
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
            hasGiver={givenBy.length > 0}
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
const USES_CELL = new Set(["retrieve", "discover", "meet"]);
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

type StepDrawerField = "encounter" | "place" | "positions" | "meet_dialog" | "tags" | "rewards";
const STEP_DRAWER_LABELS: Record<StepDrawerField, string> = {
  encounter: "Encounter",
  place: "Where they stand",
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
  moduleId,
  quest,
  data,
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
  moduleId: string;
  quest: QuestRecord;
  data: StoryInput;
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

  const intCell = (value: number | undefined, fallback: number | "", min: number, onChange: (v: number) => void) => (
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

  const personAt = (npcId: string) => {
    const [first, ...rest] = placesOf(npcId, data.maps);
    if (!first) return dungeonOf(npcId, data.dungeons) ? "in a dungeon" : "not placed";
    return `${maps.find((m) => m.id === first.map)?.name ?? first.map} ${first.col},${first.row}${rest.length ? ` +${rest.length}` : ""}`;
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
      hint: "Map the step takes place on. retrieve / discover need one; meet → the map the person stands on (choose the cell under Stands / spawns at); reach / clear_dungeon leave it blank.",
      w: 190,
      cell: (s, i) =>
        NO_MAP.has(s.kind) && !s.map_id ? (
          DASH
        ) : (
          <MapPickerField
            className="[&>button]:rounded-none [&>button]:border-0 [&>button]:bg-transparent"
            title="Step map"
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
      hint: "Cell column on the map (retrieve: where the item appears; discover: the spot to find; meet: where the person stands while the adventure runs, blank = where they live).",
      w: 52,
      cell: (s, i) =>
        USES_CELL.has(s.kind)
          ? intCell(s.col, s.kind === "meet" ? "" : 0, 0, (n) => onUpdateStep(i, { col: n }))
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
          ? intCell(s.row, s.kind === "meet" ? "" : 0, 0, (n) => onUpdateStep(i, { row: n }))
          : DASH,
    },
    {
      key: "positions",
      group: "Where",
      label: "Stands / spawns at",
      hint: "meet → where the person stands while the adventure runs: click to choose. Blank = where they live. kill → authored cells where encounter copies spawn, in order; blank = random.",
      w: 150,
      cell: (s, i) =>
        s.kind === "meet" && s.npc_id
          ? drawerCell(i, "place", s.col !== undefined && s.row !== undefined && s.map_id ? `${s.col},${s.row}` : personAt(s.npc_id), meetPlaceProblem({ ...s }, data) === null)
          : s.kind === "kill"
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
          This beat has {steps.length} goals. The convention is <b>one goal per beat</b>: for a sequence, make each
          one its own beat and chain them (&ldquo;Another beat is turned in&rdquo;, no giver, turned in automatically). The
          Story Board shows chained beats and hides the goals inside one. Beats with several goals still play fine.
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
              if (meetPlaceProblem({ ...s }, data)) missing.push("their place");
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
          ) : drawer.field === "place" ? (
            <div className="mt-2">
              <PersonPlace
                moduleId={moduleId}
                step={{ ...openStep }}
                beatId={quest.id}
                data={data}
                onPlace={(at) => updateOpen({ location_kind: undefined, map_id: undefined, col: undefined, row: undefined, ...withSpot({}, at) })}
              />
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

const DIALOG_FIELDS: Array<{
  key: "start_dialog" | "end_dialog" | "done_dialog" | "post_dialog" | "locked_dialog";
  label: string;
  placeholder: string;
}> = [
  { key: "start_dialog", label: "Start dialog", placeholder: "Greetings, traveler…" },
  { key: "end_dialog", label: "End dialog", placeholder: "You did it! Take this for your trouble." },
  {
    key: "done_dialog",
    label: "Done before asked (optional)",
    placeholder: "Blank: “You've already done it? Before I even asked?” and then the end dialog.",
  },
  {
    key: "post_dialog",
    label: "After turn-in (optional)",
    placeholder: "Blank: the giver's own NPC dialog shows instead.",
  },
  {
    key: "locked_dialog",
    label: "Before it's available (optional)",
    placeholder: "Blank: the giver's own NPC dialog shows while a beat under “Only available after” isn't turned in.",
  },
];

/** The quest's lines, spoken by whoever gives it. The giver isn't set
 *  here: put an NPC on a map cell and tag that cell with the quest. */
function QuestDialogEditor({
  quest,
  givenBy,
  onUpdate,
}: {
  quest: QuestRecord;
  givenBy: string[];
  onUpdate: (patch: Partial<QuestRecord>) => void;
}) {
  return (
    <section className="mt-4 rounded border border-parchment/10 bg-ink/30 p-2">
      <h3 className="text-[13px] uppercase tracking-wide text-parchment/75">Dialog</h3>
      <p className="mt-1 text-xs text-parchment/65">
        {givenBy.length ? (
          <>Given by {givenBy.join(", ")}.</>
        ) : (
          <>No NPC gives this beat, so whoever the party meets for it says the start dialog when met (unless the step has a Meet line) and the end dialog after that. To add a giver, set the Quest on an NPC&apos;s cell in the Map Editor.</>
        )}
      </p>
      <div className="mt-2 grid gap-2">
        {DIALOG_FIELDS.map((f) => (
          <label key={f.key} className="block">
            <span className="text-xs uppercase tracking-wide text-parchment/65">{f.label}</span>
            <textarea
              value={quest[f.key] ?? ""}
              onChange={(e) => onUpdate({ [f.key]: e.target.value || undefined })}
              rows={2}
              placeholder={f.placeholder}
              className="mt-0.5 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
            />
          </label>
        ))}
      </div>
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
            title="Remove the rewards block from this beat."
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
        Starts the beat with no giver conversation — the player gets a
        &ldquo;New Quest&rdquo; notification. Any one trigger is enough;
        a beat the party already has is never restarted.
      </p>
      {triggers.length > 0 && returnToGiver && !hasGiver ? (
        <p className="mt-1 text-xs text-amber-300/90">
          ⚠ &ldquo;Return to quest giver&rdquo; is on but no giver is set
          — the party would have no one to turn this beat in to.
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
                      title="Starts when this beat is turned in (its rewards granted). Chains beats into stages of a story."
                    >
                      <option value="">— choose the beat before —</option>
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
                      of an existing save after this beat is added).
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
        Beats the party must turn in first. Until then this beat isn&apos;t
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
                <span className="text-amber-300/90" title="No beat with this id — it's ignored in play">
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
        <option value="">+ Add a beat to finish first…</option>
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
        Editor). Bumping the board lists every untaken beat posted there and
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
