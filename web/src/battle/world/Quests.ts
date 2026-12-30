/**
 * Module quest data + runtime state.
 *
 * Authored quests are the beats of the active module's adventures (parsed
 * via {@link parseQuestsFile}); per-quest progress
 * lives on `gameState.moduleQuestStates`. The runtime surface here is
 * deliberately small — only the helpers the sim / scene / play host
 * actually call survive. The v1 string-keyed compat layer that used to
 * cover `quest_manager.py` shapes has been removed; modules now all
 * author the v2 structured form (`kind` + `location_kind` + per-kind
 * id fields).
 *
 * **Status lifecycle.**
 *   `available` → `active` (player accepted the quest)
 *                 → `completed` (every step's progress flag is true)
 *                                → `turned_in` (rewards claimed; terminal)
 *
 * **Step kinds.** The current runtime branches on four:
 *   - `"kill"` — defeat the named `encounter_id` at a location until
 *               the per-step `count` is reached.
 *   - `"retrieve"` — pick up `item_id` from the cell `(col, row)` on
 *               the step's `map_id`.
 *   - `"collect"` — legacy alias of retrieve kept on the enum so older
 *               quests.json that still uses `"collect"` hydrates; new
 *               authoring writes `"retrieve"`.
 *   - `"discover"` — credited by the party standing on the cell
 *               `(col, row)` on the step's `map_id` — like `retrieve`
 *               but with no item on the tile. Its defining trait is the
 *               turn-in model: when a discover step completes a quest,
 *               the host grants the quest rewards in place and marks it
 *               `turned_in` immediately, so the party never has to walk
 *               back to the giver. Used for "find / reach X" narrative
 *               beats where the destination is hard to return from.
 *   - `"meet"` — "meet person": credited by talking to (bumping) the
 *               NPC named by the step's `npc_id` (npcs.json id), on any
 *               map. An optional `meet_dialog` line is what that NPC
 *               says when the meeting happens, shown ahead of their
 *               usual chatter.
 *   - `"free"` — "free a prisoner": like `meet`, credited when the party
 *               sets the prisoner named by `npc_id` free.
 *   - `"read_lore"` — credited by reading the lore record named by the
 *               step's `lore_id`, on a map or in a book.
 *   - `"clear_dungeon"` — credited when the party clears (defeats every
 *               monster on every floor of) ANY procedurally generated
 *               dungeon after the quest is accepted. Hand-painted
 *               maps never count — only generated dungeon runs have a
 *               "cleared" moment. `count` (default 1) is how many
 *               clears the step needs; the running tally persists in
 *               `save.questStepKills` like a kill step's. The host
 *               credits it from the hook that pays the clear bonus.
 *   - `"reach"` — credited simply by arriving on a dungeon floor that
 *               matches the step's `dungeon_id` + `dungeon_level`. The
 *               basis of "spelunking" quests: author ONE reach step
 *               with a `dungeon_id` and no level, and
 *               {@link expandSpelunkingQuests} fans it out into one
 *               reach step per floor of that dungeon.
 *
 *               **Instance scope (intentional):** a reach step targets
 *               the dungeon *record* (`dungeon_id`), NOT a specific
 *               placement. When a dungeon record is planted at two map
 *               entrances (two independent instances — own seed, layout,
 *               and explored state, keyed by entrance cell via
 *               `dungeonInstanceKey`), entering EITHER one credits the
 *               step. This matches the step's purpose ("get the party
 *               into a Grotto"), so it's by design rather than a gap.
 *               The schema has no per-instance reach target; if a quest
 *               ever needs "reach THIS Grotto specifically," that's a
 *               future schema addition (optional entrance map+cell on
 *               the step), not a behaviour the current model expresses.
 *
 * **Return to giver (optional).** A quest's `return_to_giver` flag
 * (default false) decides what happens when its last step completes.
 * Off: the host turns the quest in on the spot — rewards granted, the
 * "quest complete" celebration fires. On: the quest waits in
 * "completed" until the party talks to the giver again.
 *
 * **Location matching.** Use {@link matchesLocation} — it consumes a
 * {@link CombatLocation} (`{ kind, mapId | dungeonId, dungeonLevel? }`)
 * and a step's structured fields. The legacy string matcher was
 * removed in the same cleanup pass that dropped the v1 surface.
 */

import { sampleEncounter, type EncounterTemplate } from "./Encounters";

export type QuestStatus = "available" | "active" | "completed" | "turned_in";
export type QuestStepKind =
  | "kill"
  | "collect"
  | "retrieve"
  | "reach"
  | "discover"
  | "meet"
  | "free"
  | "read_lore"
  | "clear_dungeon";

/** Where a step plays out in the v2 structured form. Empty means
 *  "any location credits the step." */
export type QuestLocationKind = "dungeon" | "map" | "";

export interface QuestStep {
  /** Stable per-step id, unique within the parent Quest's `steps[]`.
   *  In v2 JSON this is `step.id`. */
  id: string;
  /** Display name shown in the quest log for this step. */
  name: string;
  description: string;
  /** Editor-side organizational labels. Gameplay doesn't read them. */
  tags: string[];
  /** Discriminator for what the step is — `"kill"`, `"retrieve"`,
   *  `"collect"` (legacy alias of retrieve), or any future kind. Open
   *  enum; the runtime branches on known values and skips unknown ones. */
  kind: QuestStepKind;
  /** Free-form params blob the v2 JSON carries. The typed projections
   *  below (`encounterId`, `count`, `itemId`) cover the common shapes
   *  the kernel reads; `params` itself is preserved verbatim so
   *  per-step custom fields (e.g. `monster_id` on kill steps) can be
   *  consumed by call sites that cast through `as unknown`. */
  params: Record<string, unknown>;
  /** v2 structured location. Use {@link matchesLocation} to check
   *  whether a current combat location satisfies the step. */
  locationKind: QuestLocationKind;
  mapId: string;
  dungeonId: string;
  /** 1-based per the editor's "Level (1-based)" input. Undefined =
   *  any floor of the dungeon counts. */
  dungeonLevel?: number;
  /** Specific cell on the step's `mapId`. Required for `retrieve`
   *  steps (the cell the quest item appears on); ignored for other
   *  step kinds today. 0-based. JSON keys: `col`, `row`. */
  col: number;
  row: number;

  // ── Convenience projections of `params` for the common kinds ───
  /** For `kind === "kill"` — the encounter id (encounters.json `id`)
   *  the step wants cleared. */
  encounterId: string;
  /** For `kind === "kill"` — how many encounter clearings to credit;
   *  for `kind === "clear_dungeon"` — how many dungeons to clear.
   *  Defaults to 1 when absent. */
  count: number;
  /** For `kind === "retrieve"` — item id to drop on the step's
   *  `(col, row)`. */
  itemId: string;
  /** For `kind === "meet"` or `"free"` — the npcs.json id of the person
   *  the party has to talk to or set free. JSON key: `npc_id`. */
  npcId: string;
  /** For `kind === "meet"` — optional line the NPC says when the
   *  meeting credits. JSON key: `meet_dialog`. Empty = none. */
  meetDialog: string;
  /** For `kind === "read_lore"` — the lore.json id to read. JSON key:
   *  `lore_id`. */
  loreId: string;

  /** For `kind === "kill"` — authored anchor cells the spawn pass
   *  uses for placement, in order. The kernel consumes
   *  `positions[0]` for the first copy, `positions[1]` for the second,
   *  and so on; copies beyond `positions.length` fall back to random
   *  walkable cells (the historical behaviour). A position is also
   *  skipped (and replaced by a random pick) when its cell isn't
   *  walkable at spawn time — defensive against the map evolving
   *  after the quest was authored. Empty array = pure random
   *  placement, matching how quests behaved before the field
   *  existed. Always populated; absent JSON hydrates as `[]`. */
  positions: ReadonlyArray<{ col: number; row: number }>;

  /** Per-step rewards. Always populated — absent JSON authors as
   *  `{ items: [], tileAdds: [] }` so callers don't need an
   *  undefined-guard. Applied IMMEDIATELY when the step's
   *  `stepProgress` flips true (see {@link QuestKillCredit.stepRewards}
   *  / {@link QuestRetrieveCredit.stepRewards}), which is the lever
   *  authors use to gate later steps on a map change or an item
   *  drop. */
  rewards: QuestStepRewards;
}

/** A `tileAdds` reward — fully specifies a cell on a map and the
 *  palette tile that should occupy it after the quest is turned in.
 *
 *  This is the only tile-mutation reward shape: "set cell at (map,
 *  col, row) to `tile_id`". It covers both adding new tiles to empty
 *  cells AND replacing existing tiles, since both operations are
 *  mechanically identical — the cell becomes whatever the palette
 *  tile says it is, with the previous contents overwritten. */
export interface RewardTileAddOp {
  /** Target map id (maps.json). */
  map: string;
  col: number;
  row: number;
  /** Palette tile id (map_tiles.json) to copy into the cell. */
  tile_id: string;
}

/** A `travel` reward — the quest giver sends the party to a specific
 *  cell on a map. The classic use is a hidden map with no links into
 *  it: the only way in is to earn the trip ("Take this chart — it
 *  leads to the Sunken Vault"). The host shows an announcement
 *  placard (giver name, destination, optional {@link message}) and
 *  moves the party when the player clicks Travel. The party arrives
 *  on foot; if they were inside a generated dungeon it is exited
 *  (state saved) first. Authors are responsible for giving the
 *  destination map a way back out (a link tile, a later travel
 *  reward, …). JSON key: `travel`. */
export interface RewardTravel {
  /** Destination map id (maps.json). */
  map: string;
  col: number;
  row: number;
  /** Optional line the giver says on the announcement placard. Empty
   *  string = the placard's generic "sends you to …" copy only. */
  message: string;
}

/** The v2 `rewards` envelope. */
export interface QuestRewards {
  xp: number;
  gold: number;
  items: string[];
  /** Cells on named maps that should be painted with the named
   *  palette tile when this quest is turned in. Authors a "build the
   *  bridge after the quest" / "remove the rockslide" style mutation.
   *  Applied immediately if the player is on the affected map;
   *  persisted into save.maps[mapId].tileOverrides so the mutation
   *  survives reload + re-entry. */
  tileAdds: RewardTileAddOp[];
  /** Send the party to a map cell at turn-in, after the other
   *  rewards land. Null when not authored. See {@link RewardTravel}. */
  travel: RewardTravel | null;
}

/** A step-scoped rewards envelope. Mirrors {@link QuestRewards} but
 *  intentionally narrowed: steps grant **items** and **tile mutations**
 *  only — XP and gold stay on the quest-level rewards so the bigger
 *  numerical payoff still arrives at turn-in. The runtime applies
 *  these IMMEDIATELY when the step's `stepProgress` flips from false
 *  to true (in contrast to {@link QuestRewards}, which only land at
 *  turn-in). That's the whole point of step rewards — they let the
 *  next step depend on a map change ("a bridge appears so the player
 *  can reach the next dungeon") or on an item the quest just handed
 *  out ("here's the key for the door the next step opens"). Always
 *  populated on a {@link QuestStep}; absent JSON authors as
 *  `{ items: [], tileAdds: [] }`. */
export interface QuestStepRewards {
  /** Item catalog ids granted to the party on step completion.
   *  Hosts merge into existing inventory stacks where stackable
   *  (same `addToInventory` path quest-level rewards use). */
  items: string[];
  /** Item catalog ids REMOVED from the party's inventory on step
   *  completion — the "Return Item" feature. The inverse of
   *  {@link items}: each listed id consumes one copy from inventory
   *  (stack-aware; list an id twice to take two). Lets a quest hand
   *  out an overpowered tool for one step and reclaim it once the
   *  step is done, so it can't unbalance later play. Removing more
   *  copies than the party holds is a safe no-op for the shortfall —
   *  the step still completes. Applied IMMEDIATELY alongside
   *  {@link items} when the step's `stepProgress` flips true. Always
   *  populated; absent JSON authors as `[]`. JSON key: `return_items`. */
  returnItems: string[];
  /** Cells on named maps to paint with the named palette tile when
   *  the step completes. Same semantics as {@link QuestRewards.tileAdds}
   *  — recorded into `save.maps[mapId].tileOverrides` so the mutation
   *  survives reload + re-entry, and applied to the live grid when
   *  the player is on the affected map at completion time. */
  tileAdds: RewardTileAddOp[];
  /** Send the party to a map cell the moment the step completes.
   *  Pair with a `meet` step on the giver for a mid-quest "report
   *  back and get sent somewhere" beat. Null when not authored. See
   *  {@link RewardTravel}. */
  travel: RewardTravel | null;
}

/** Builder for an empty {@link QuestStepRewards} payload. Used as the
 *  default when a step's JSON doesn't author a `rewards` block, so
 *  callers can read `step.rewards.items` / `step.rewards.tileAdds`
 *  without an undefined guard. */
function emptyStepRewards(): QuestStepRewards {
  return { items: [], returnItems: [], tileAdds: [], travel: null };
}

export interface QuestDef {
  /** Stable Quest id (e.g. `"rats"`). Primary key
   *  for runtime state lookup. */
  id: string;
  name: string;
  description: string;
  /** Editor-side organizational labels. */
  tags: string[];
  steps: QuestStep[];
  /** What the giver says when offering the quest. JSON: start_dialog. */
  startDialog: string;
  /** What the giver says at the turn-in. JSON: end_dialog. */
  endDialog: string;
  /** Name of the NPC who gives the quest — the person standing on a
   *  map cell tagged with it. Not stored on the quest: filled in by
   *  {@link withQuestGivers} from the maps; "" when no NPC gives it
   *  (notice board, trigger). */
  giverName: string;
  /** The npcs.json id of that NPC, filled in alongside
   *  {@link giverName}; absent when no NPC gives the quest. */
  giverNpcId?: string;
  rewards: QuestRewards;
  /** When true, a quest whose steps are all done waits for the party
   *  to return to the giver before rewards are granted. When false
   *  (the default), it's turned in automatically the moment the last
   *  step completes. JSON key: `return_to_giver`. */
  returnToGiver: boolean;
  /** Events that start (auto-accept) this quest without a giver
   *  conversation. Empty = the quest only starts from its giver tile
   *  or a notice board. JSON key: `start_triggers`. */
  startTriggers: QuestStartTrigger[];
  /** Notice-board ids (map cell `board`) this quest is posted on.
   *  Reading the board lists every still-available quest posted
   *  there and lets the player pick which to take. JSON key: `boards`. */
  boards: string[];
  /** Quests that must be turned in before this one is offered at
   *  all: its giver, notice boards and start triggers all wait until
   *  then. JSON key: `requires`. Ids of quests that don't exist are
   *  ignored, so a typo never locks a quest forever. */
  requires: string[];
  /** "all" (the default): the quest is done when every step is.
   *  "any": a choice — the first step done finishes the quest and the
   *  others are left undone for good ("save one of them"). JSON key:
   *  `complete_on`. */
  completeOn: "all" | "any";
}

/** Whether the quest's steps say it is done: every step, or (a choice,
 *  `complete_on: "any"`) any one of them. */
export function questStepsDone(def: Pick<QuestDef, "completeOn">, state: Pick<QuestState, "stepProgress">): boolean {
  const p = state.stepProgress;
  return p.length > 0 && (def.completeOn === "any" ? p.some(Boolean) : p.every(Boolean));
}

/** Whether `def` is offered yet: every quest it `requires` (that the
 *  module has) is turned in. */
export function questUnlocked(def: QuestDef, states: ReadonlyMap<string, QuestState>): boolean {
  return def.requires.every((id) => {
    const s = states.get(id);
    return !s || s.status === "turned_in";
  });
}

// ── Automatic start triggers ───────────────────────────────────

/** Kinds of event that can auto-start a quest.
 *   - `game_start` — a new game begins (and, for quests added to a
 *                    module after a save was made, the next load).
 *   - `enter_map`  — the party arrives on `map_id`.
 *   - `leave_map`  — the party departs `map_id` (through a link,
 *                    dungeon entrance, or travel).
 *   - `read_lore`  — the party reads lore record `lore_id` (a map
 *                    object or a book item), first read or not.
 *   - `quest_done` — quest `quest_id` is turned in (its rewards
 *                    granted). Chains quests into a timeline: one
 *                    stage of a story opens the next. */
export type QuestStartTriggerKind =
  | "game_start"
  | "enter_map"
  | "leave_map"
  | "read_lore"
  | "quest_done";

export interface QuestStartTrigger {
  kind: QuestStartTriggerKind;
  /** Target map for `enter_map` / `leave_map`. JSON key: `map_id`. */
  mapId: string;
  /** Target lore record for `read_lore`. JSON key: `lore_id`. */
  loreId: string;
  /** The quest whose turn-in starts this one, for `quest_done`.
   *  JSON key: `quest_id`. */
  questId: string;
  /** Optional line shown on the "new quest" notification (a voice
   *  in the party's head, the gist of the book). Empty = the quest
   *  description is shown instead. */
  message: string;
}

/** A runtime event the host reports to {@link questsStartedBy}. */
export type QuestTriggerEvent =
  | { kind: "game_start" }
  | { kind: "enter_map"; mapId: string }
  | { kind: "leave_map"; mapId: string }
  | { kind: "read_lore"; loreId: string }
  | { kind: "quest_done"; questId: string };

const TRIGGER_KINDS: ReadonlySet<string> = new Set([
  "game_start",
  "enter_map",
  "leave_map",
  "read_lore",
  "quest_done",
]);

/** Parse `start_triggers`. Unknown kinds and triggers missing their
 *  required id are dropped so a bad hand edit never auto-starts a
 *  quest on every map change. */
export function parseStartTriggers(raw: unknown): QuestStartTrigger[] {
  if (!Array.isArray(raw)) return [];
  const out: QuestStartTrigger[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const kind = typeof o.kind === "string" ? o.kind : "";
    if (!TRIGGER_KINDS.has(kind)) continue;
    const mapId = typeof o.map_id === "string" ? o.map_id.trim() : "";
    const loreId = typeof o.lore_id === "string" ? o.lore_id.trim() : "";
    if ((kind === "enter_map" || kind === "leave_map") && !mapId) continue;
    const questId = typeof o.quest_id === "string" ? o.quest_id.trim() : "";
    if (kind === "read_lore" && !loreId) continue;
    if (kind === "quest_done" && !questId) continue;
    out.push({
      kind: kind as QuestStartTriggerKind,
      mapId,
      loreId,
      questId,
      message: typeof o.message === "string" ? o.message.trim() : "",
    });
  }
  return out;
}

function triggerMatches(t: QuestStartTrigger, ev: QuestTriggerEvent): boolean {
  if (t.kind !== ev.kind) return false;
  switch (ev.kind) {
    case "game_start":
      return true;
    case "enter_map":
    case "leave_map":
      return t.mapId === ev.mapId;
    case "read_lore":
      return t.loreId === ev.loreId;
    case "quest_done":
      return t.questId === ev.questId;
  }
}

/** One quest an event auto-started, with the trigger that did it. */
export interface QuestAutoStart {
  def: QuestDef;
  trigger: QuestStartTrigger;
}

/**
 * Every quest that `ev` starts: still `available` (never accepted) and
 * carrying a matching trigger. Pure — the caller flips status (via
 * {@link acceptQuest}) and persists. Module order is preserved so
 * several quests started by one event announce in authored order.
 */
export function questsStartedBy(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  ev: QuestTriggerEvent,
): QuestAutoStart[] {
  const out: QuestAutoStart[] = [];
  for (const def of defs) {
    if (states.get(def.id)?.status !== "available") continue;
    if (!questUnlocked(def, states)) continue;
    const trigger = def.startTriggers.find((t) => triggerMatches(t, ev));
    if (trigger) out.push({ def, trigger });
  }
  return out;
}

/** Quests posted on notice board `boardId` that the party can still
 *  take (status `available`, and unlocked — see {@link questUnlocked}),
 *  in module order. */
export function questsOnBoard(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  boardId: string,
): QuestDef[] {
  if (!boardId) return [];
  return defs.filter(
    (d) =>
      d.boards.includes(boardId) &&
      states.get(d.id)?.status === "available" &&
      questUnlocked(d, states),
  );
}

export interface QuestState {
  status: QuestStatus;
  /** One bool per step in the original definition. Auto-extended on
   *  load if the JSON gained extra steps after the save was written
   *  (matches the Python guard against mismatched step_progress). */
  stepProgress: boolean[];
  /** Per-kill-step counter so multi-target steps (e.g. "Wolves and
   *  Goblins ×3") report progress and complete on the right roll. */
  stepKills: Record<number, number>;
  /** Per-collect-step flag — true once the guardian protecting a
   *  collect step's artifact has been defeated. The interior /
   *  building-space spawn pass reads this to avoid re-spawning the
   *  guardian on every re-entry, which would otherwise leave the
   *  player in an endless-encounter loop the moment they killed the
   *  Cursed Battalion and walked back into the Abandoned Building.
   *  Indices not in the map default to "guardian still alive". */
  guardianDefeated: Record<number, boolean>;
}

interface RawQuestStep {
  id?: string;
  name?: string;
  description?: string;
  tags?: unknown;
  kind?: string;
  /** First-class step attribute for kill steps. */
  encounter_id?: string;
  count?: number | string;
  /** First-class step attribute for retrieve steps. */
  item_id?: string;
  /** First-class step attributes for meet steps. */
  npc_id?: string;
  meet_dialog?: string;
  /** First-class attribute of read_lore steps. */
  lore_id?: string;
  /** Free-form params blob — preserved verbatim onto QuestStep.params
   *  for call sites that read kind-specific fields beyond what the
   *  parser projects. */
  params?: Record<string, unknown> | null;
  /** Per-step rewards block. Mirrors the quest-level `rewards`
   *  envelope but only honors `items` and `tile_add` — XP/gold are
   *  not authored at the step level (see {@link QuestStepRewards}).
   *  Optional; absent in fixtures that predate the step-rewards
   *  feature. */
  rewards?: RawStepRewards | null;
  /** Authored anchor cells for `kind === "kill"` placement. Each
   *  entry is `{ col, row }` on the step's `map_id`. Optional;
   *  absent or empty leaves the spawn pass on its historical random
   *  walkable-cell selection. See {@link QuestStep.positions}. */
  positions?: Array<{ col?: number | string; row?: number | string }>;
  location_kind?: string;
  map_id?: string;
  dungeon_id?: string;
  dungeon_level?: number | string;
  /** Specific cell on `map_id` — required for `retrieve` steps so the
   *  host knows where to drop the quest item. Coerced from string or
   *  number; defaults to 0 when absent. */
  col?: number | string;
  row?: number | string;
}

interface RawRewardTileAddOp {
  map?: string;
  col?: number | string;
  row?: number | string;
  tile_id?: string;
}

interface RawRewards {
  xp?: number | string;
  gold?: number | string;
  items?: unknown;
  /** v2: list of cells to paint with a named palette
   *  tile on quest turn-in. */
  tile_add?: RawRewardTileAddOp[];
  travel?: RawRewardTravel | null;
}

/** Raw shape of a `travel` reward (quest- or step-scoped). */
interface RawRewardTravel {
  map?: string;
  col?: number | string;
  row?: number | string;
  message?: string;
}

/** Raw shape of a step-level `rewards` block. Same key conventions
 *  as the quest-level {@link RawRewards} but only `items` and
 *  `tile_add` are honored — see {@link QuestStepRewards}. */
interface RawStepRewards {
  items?: unknown;
  /** Item ids to remove from inventory on step completion — the
   *  "Return Item" feature. See {@link QuestStepRewards.returnItems}. */
  return_items?: unknown;
  tile_add?: RawRewardTileAddOp[];
  travel?: RawRewardTravel | null;
}

interface RawQuest {
  id?: string;
  name?: string;
  description?: string;
  tags?: unknown;
  steps?: RawQuestStep[];
  start_dialog?: string;
  end_dialog?: string;
  rewards?: RawRewards | null;
  return_to_giver?: boolean;
  /** Automatic-start triggers — see {@link QuestStartTrigger}. */
  start_triggers?: unknown;
  /** Notice-board ids this quest is posted on — see
   *  {@link QuestDef.boards}. */
  boards?: unknown;
  /** Quests to turn in first — see {@link QuestDef.requires}. */
  requires?: unknown;
  /** "any" makes the quest a choice — see {@link QuestDef.completeOn}. */
  complete_on?: unknown;
}

/** Top-level envelope. v2 wraps the list as
 *  `{ quests: [...] }`. Older fixtures may still be a bare array;
 *  the loader handles both. */
interface RawQuestsFile {
  quests?: RawQuest[];
}

function coerceInt(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return Math.floor(v);
  if (typeof v === "string" && v.trim().length > 0) {
    const n = parseInt(v, 10);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/** Coerce arbitrary `tags` JSON to a clean string[]. */
function coerceStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((s): s is string => typeof s === "string" && s.length > 0);
}

/** Coerce v2's `location_kind` to the typed union. Anything other than
 *  the known values collapses to empty (= "any location credits"). */
function coerceLocationKind(v: unknown): QuestLocationKind {
  if (v === "dungeon" || v === "map") return v;
  return "";
}

/** Parse a `tile_add` array out of a raw rewards block (quest- or
 *  step-scoped). Malformed entries (missing map id, non-finite coords,
 *  empty `tile_id`) are dropped silently so bad data never
 *  crashes a load. Returns an empty array when the input isn't an
 *  array. */
function parseTileAdds(raw: unknown): RewardTileAddOp[] {
  if (!Array.isArray(raw)) return [];
  const out: RewardTileAddOp[] = [];
  for (const op of raw) {
    if (!op || typeof op !== "object") continue;
    const o = op as RawRewardTileAddOp;
    const map = typeof o.map === "string" ? o.map : "";
    const col = coerceInt(o.col);
    const row = coerceInt(o.row);
    const tile_id = typeof o.tile_id === "string" ? o.tile_id : "";
    if (!map || col === undefined || row === undefined || !tile_id) continue;
    out.push({ map, col, row, tile_id });
  }
  return out;
}

/** Parse a `travel` reward. Returns null when absent or malformed
 *  (missing map id, non-finite / negative coords) so a hand-edited
 *  typo never crashes a load or sends the party somewhere broken. */
export function parseTravel(raw: unknown): RewardTravel | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as RawRewardTravel;
  const map = typeof o.map === "string" ? o.map.trim() : "";
  const col = coerceInt(o.col);
  const row = coerceInt(o.row);
  if (!map || col === undefined || row === undefined) return null;
  if (col < 0 || row < 0) return null;
  const message = typeof o.message === "string" ? o.message.trim() : "";
  return { map, col, row, message };
}

/** Parse an authored `positions` array out of raw step JSON. Entries
 *  missing finite col/row coerce out silently — a hand-edited typo
 *  shouldn't crash the load — and the result is always a fresh,
 *  mutation-safe array. Returns `[]` when the input isn't an array. */
function parsePositions(
  raw: unknown,
): Array<{ col: number; row: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ col: number; row: number }> = [];
  for (const op of raw) {
    if (!op || typeof op !== "object") continue;
    const o = op as { col?: unknown; row?: unknown };
    const col = coerceInt(o.col);
    const row = coerceInt(o.row);
    if (col === undefined || row === undefined) continue;
    out.push({ col, row });
  }
  return out;
}

/** Parse a step-level rewards block. Always returns a well-formed
 *  {@link QuestStepRewards} — an absent or malformed block collapses
 *  to `{ items: [], tileAdds: [] }`. */
function parseStepRewards(raw: RawStepRewards | null | undefined): QuestStepRewards {
  if (!raw || typeof raw !== "object") return emptyStepRewards();
  const items = Array.isArray(raw.items)
    ? raw.items.filter((s): s is string => typeof s === "string")
    : [];
  const returnItems = Array.isArray(raw.return_items)
    ? raw.return_items.filter((s): s is string => typeof s === "string")
    : [];
  return {
    items,
    returnItems,
    tileAdds: parseTileAdds(raw.tile_add),
    travel: parseTravel(raw.travel),
  };
}

function stepFromRaw(raw: RawQuestStep): QuestStep | null {
  const kind = (raw.kind ?? "kill") as QuestStepKind;

  const params = (raw.params && typeof raw.params === "object")
    ? raw.params as Record<string, unknown>
    : {};

  // Prefer the top-level `encounter_id` / `count` / `item_id` (current
  // editor output) and fall back to `params.<field>` so quests.json
  // authored before the editor's top-level migration still hydrates.
  // The truly v1 flat fields (`raw.encounter`, `raw.target_count`,
  // `raw.collect_item`) were removed in the same cleanup that dropped
  // the v1 derived view — no production module ever shipped them.
  const encounterIdFromParams = typeof params.encounter_id === "string"
    ? params.encounter_id
    : "";
  const encounterId = (raw.encounter_id ?? "") || encounterIdFromParams;

  const countTop = coerceInt(raw.count);
  const countFromParams = coerceInt(params.count);
  const count = Math.max(1, countTop ?? countFromParams ?? 1);

  const itemIdFromParams = typeof params.item_id === "string"
    ? params.item_id
    : "";
  const itemId = (raw.item_id ?? "") || itemIdFromParams;

  const locationKind = coerceLocationKind(raw.location_kind);
  const mapId = typeof raw.map_id === "string" ? raw.map_id : "";
  const dungeonId = typeof raw.dungeon_id === "string" ? raw.dungeon_id : "";
  const dungeonLevel = coerceInt(raw.dungeon_level);
  // Specific-cell coords (retrieve steps). Defaults to 0/0 when absent
  // — non-retrieve steps don't read them.
  const col = coerceInt(raw.col) ?? 0;
  const row = coerceInt(raw.row) ?? 0;

  return {
    id: raw.id ?? "",
    name: raw.name ?? "",
    description: raw.description ?? "",
    tags: coerceStringArray(raw.tags),
    kind,
    params,
    locationKind,
    mapId,
    dungeonId,
    dungeonLevel,
    col,
    row,
    encounterId,
    count,
    itemId,
    npcId: typeof raw.npc_id === "string" ? raw.npc_id : "",
    meetDialog: typeof raw.meet_dialog === "string" ? raw.meet_dialog : "",
    loreId: typeof raw.lore_id === "string" ? raw.lore_id : "",
    positions: parsePositions(raw.positions),
    rewards: parseStepRewards(raw.rewards),
  };
}

function fromRaw(raw: RawQuest): QuestDef | null {
  if (!raw || typeof raw !== "object") return null;
  // Stable id is the primary key for state lookup; name falls back to
  // id when the JSON only set one of the two. A quest with neither
  // is unaddressable and gets dropped.
  const id = typeof raw.id === "string" && raw.id.length > 0
    ? raw.id
    : (typeof raw.name === "string" ? raw.name : "");
  if (!id) return null;
  const name = typeof raw.name === "string" && raw.name.length > 0 ? raw.name : id;

  const steps = (raw.steps ?? [])
    .map(stepFromRaw)
    .filter((s): s is QuestStep => s !== null);

  const rewardsRaw = raw.rewards ?? null;
  const tileAdds = parseTileAdds(rewardsRaw?.tile_add);
  const rewards: QuestRewards = {
    xp: coerceInt(rewardsRaw?.xp) ?? 0,
    gold: coerceInt(rewardsRaw?.gold) ?? 0,
    items: rewardsRaw && Array.isArray(rewardsRaw.items)
      ? rewardsRaw.items.filter((s): s is string => typeof s === "string")
      : [],
    tileAdds,
    travel: parseTravel(rewardsRaw?.travel),
  };

  return {
    id,
    name,
    description: raw.description ?? "",
    tags: coerceStringArray(raw.tags),
    steps,
    startDialog: typeof raw.start_dialog === "string" ? raw.start_dialog : "",
    endDialog: typeof raw.end_dialog === "string" ? raw.end_dialog : "",
    giverName: "",
    rewards,
    returnToGiver: raw.return_to_giver === true,
    startTriggers: parseStartTriggers(raw.start_triggers),
    boards: coerceStringArray(raw.boards),
    requires: coerceStringArray(raw.requires).map((s) => s.trim()).filter(Boolean),
    completeOn: raw.complete_on === "any" ? "any" : "all",
  };
}

/** Parse a quests payload (either the v2 `{ quests: [...] }`
 *  envelope or a bare array) into the runtime QuestDef[]. Exposed
 *  for tests so the loader can be exercised without a fetch. */
export function parseQuestsFile(raw: unknown): QuestDef[] {
  const list: RawQuest[] = Array.isArray(raw)
    ? (raw as RawQuest[])
    : Array.isArray((raw as RawQuestsFile | null)?.quests)
      ? ((raw as RawQuestsFile).quests as RawQuest[])
      : [];
  return list
    .map(fromRaw)
    .filter((q): q is QuestDef => q !== null);
}

/** Fill in each quest's {@link QuestDef.giverName} from the maps: the
 *  NPC standing on a cell tagged with the quest gives it. */
export function withQuestGivers(
  defs: QuestDef[],
  maps: ReadonlyArray<{ grid?: ReadonlyArray<ReadonlyArray<{ quest?: string; npc?: string } | null | undefined>> }>,
  npcs: ReadonlyArray<{ id: string; name?: string }>,
): QuestDef[] {
  const giverOf = new Map<string, string>();
  for (const m of maps) {
    for (const row of m.grid ?? []) {
      for (const cell of row ?? []) {
        if (cell?.quest && cell.npc && !giverOf.has(cell.quest)) giverOf.set(cell.quest, cell.npc);
      }
    }
  }
  const names = new Map(npcs.map((n) => [n.id, n.name ?? n.id]));
  return defs.map((d) => {
    const npcId = giverOf.get(d.id);
    return npcId ? { ...d, giverName: names.get(npcId) ?? "", giverNpcId: npcId } : d;
  });
}

// ── Spelunking auto-expansion ───────────────────────────────────

/** Loose raw-step shape the expansion pass reads/writes. Kept
 *  structural (not the typed {@link QuestStep}) because expansion
 *  runs on the catalog's raw JSON quest records BEFORE
 *  {@link parseQuestsFile} narrows them — it must preserve every
 *  field it doesn't touch. */
interface RawStepLike {
  id?: string;
  name?: string;
  kind?: string;
  dungeon_id?: string;
  dungeon_level?: number | string | null;
  location_kind?: string;
  [k: string]: unknown;
}

/** Loose raw-quest shape — only `steps` is read; everything else is
 *  passed through untouched. */
interface RawQuestLike {
  id?: string;
  steps?: RawStepLike[];
  [k: string]: unknown;
}

/** Minimal dungeon info the expansion needs: the record id + its
 *  ordered floor list (only `name` / `depth` are read). Mirrors the
 *  fields {@link DungeonRecord.levels} carries. */
export interface DungeonFloorInfo {
  id: string;
  levels?: ReadonlyArray<{ name?: string; depth?: number }>;
}

/**
 * Fan out "spelunking template" steps into one `reach` step per
 * dungeon floor.
 *
 * A template step is `kind: "reach"` with a `dungeon_id` set and NO
 * concrete `dungeon_level`. For each one, this pass looks up the
 * named dungeon's floor count (`levels.length`) and replaces the
 * single template with N reach steps — `dungeon_level` 1..N (using
 * each level's `depth`), `location_kind: "dungeon"`, and a name
 * derived from the level's authored name (falling back to
 * "Floor N"). The party credits each step just by arriving on the
 * matching floor (see PlayHost's `creditReachStep`); since floors are
 * reached in order, the sequential progress model advances one step
 * per descent.
 *
 * Untouched: reach steps that already pin a `dungeon_level` (explicit
 * single-floor steps), every non-reach step, and any template whose
 * `dungeon_id` doesn't resolve to a dungeon with floors (left as-is so
 * a bad id doesn't silently delete the step).
 *
 * Pure + idempotent: expanded steps carry concrete levels, so a
 * second pass finds nothing left to expand. Returns a new array;
 * inputs are not mutated.
 */
export function expandSpelunkingQuests<Q>(
  quests: ReadonlyArray<Q>,
  dungeons: ReadonlyArray<DungeonFloorInfo>,
): Q[] {
  const floorsById = new Map<
    string,
    ReadonlyArray<{ name?: string; depth?: number }>
  >();
  for (const d of dungeons) {
    if (d && typeof d.id === "string" && d.id.length > 0) {
      floorsById.set(d.id, d.levels ?? []);
    }
  }
  return quests.map((q) => {
    const qq = q as RawQuestLike;
    const steps = Array.isArray(qq.steps) ? qq.steps : null;
    if (!steps) return q;
    let touched = false;
    const out: RawStepLike[] = [];
    for (const step of steps) {
      const lvlRaw = step?.dungeon_level;
      const hasConcreteLevel =
        typeof lvlRaw === "number"
          ? lvlRaw > 0
          : typeof lvlRaw === "string"
            ? lvlRaw.trim().length > 0 && lvlRaw.trim() !== "0"
            : false;
      const isTemplate =
        !!step &&
        step.kind === "reach" &&
        typeof step.dungeon_id === "string" &&
        step.dungeon_id.length > 0 &&
        !hasConcreteLevel;
      if (!isTemplate) {
        out.push(step);
        continue;
      }
      const levels = floorsById.get(step.dungeon_id as string);
      if (!levels || levels.length === 0) {
        // Unknown dungeon / no floors — leave the template intact so
        // the author can see (and fix) the dangling reference.
        out.push(step);
        continue;
      }
      touched = true;
      const baseId = step.id && step.id.length > 0 ? step.id : "reach";
      const baseName = typeof step.name === "string" ? step.name : "";
      for (let i = 0; i < levels.length; i++) {
        const lvl = levels[i];
        const depth =
          typeof lvl?.depth === "number" && lvl.depth > 0 ? lvl.depth : i + 1;
        const floorName =
          typeof lvl?.name === "string" && lvl.name.length > 0
            ? lvl.name
            : `Floor ${depth}`;
        out.push({
          ...step,
          id: `${baseId}_f${depth}`,
          name: baseName ? `${baseName}: ${floorName}` : floorName,
          kind: "reach",
          location_kind: "dungeon",
          dungeon_id: step.dungeon_id,
          dungeon_level: depth,
        });
      }
    }
    if (!touched) return q;
    return { ...(q as Record<string, unknown>), steps: out } as Q;
  });
}

export function findQuest(defs: QuestDef[], name: string): QuestDef | null {
  return defs.find((q) => q.name === name) ?? null;
}

/** Bring the quest-state map up to date with the loaded definitions.
 *  Adds a fresh `available` entry for any quest the state hasn't seen
 *  yet, and pads `stepProgress` if the JSON gained steps since the
 *  state was last written. Idempotent — safe to call on every scene
 *  boot. */
export function ensureQuestStates(
  defs: QuestDef[],
  states: Map<string, QuestState>,
): void {
  for (const def of defs) {
    let state = states.get(def.id);
    if (!state) {
      state = {
        status: "available",
        stepProgress: def.steps.map(() => false),
        stepKills: {},
        guardianDefeated: {},
      };
      states.set(def.id, state);
      continue;
    }
    while (state.stepProgress.length < def.steps.length) {
      state.stepProgress.push(false);
    }
    // Saves written before the guardian-defeated tracking landed
    // arrive without the field — patch it in so the spawn pass can
    // read it without an undefined-property guard everywhere.
    if (!state.guardianDefeated) state.guardianDefeated = {};
  }
}

// ── Location matching ───────────────────────────────────────────

/** Where the party currently is when combat resolves — the input to
 *  the structured location matcher. Mirrors v2's `location_kind` +
 *  the relevant ids (`map_id` for "map" locations; `dungeon_id` plus
 *  optional `dungeonLevel` for "dungeon" locations).
 *
 *  Use {@link matchesLocation} to check whether a step is satisfied
 *  by a given location. */
export interface CombatLocation {
  kind: "map" | "dungeon";
  /** Required when `kind === "map"`. */
  mapId?: string;
  /** Required when `kind === "dungeon"`. */
  dungeonId?: string;
  /** 1-based floor index. Optional — when absent the matcher treats
   *  the step as "any floor of the dungeon credits." */
  dungeonLevel?: number;
}

/**
 * Returns true when a step's structured `locationKind` / `mapId` /
 * `dungeonId` / `dungeonLevel` is satisfied by the current
 * {@link CombatLocation}.
 *
 * Rules:
 *   - Empty `step.locationKind` → matches any location ("no location
 *     requirement").
 *   - `step.locationKind === "map"` → satisfied when `loc.kind ===
 *     "map"` AND (step.mapId is empty OR matches loc.mapId).
 *   - `step.locationKind === "dungeon"` → satisfied when `loc.kind
 *     === "dungeon"` AND (step.dungeonId empty OR matches), AND
 *     (step.dungeonLevel undefined OR matches loc.dungeonLevel).
 */
export function matchesLocation(step: QuestStep, loc: CombatLocation): boolean {
  if (!step.locationKind) return true;
  if (step.locationKind !== loc.kind) return false;
  if (loc.kind === "map") {
    return !step.mapId || step.mapId === loc.mapId;
  }
  // dungeon
  if (step.dungeonId && step.dungeonId !== loc.dungeonId) return false;
  if (typeof step.dungeonLevel === "number") {
    return step.dungeonLevel === loc.dungeonLevel;
  }
  return true;
}

// ── Active-step queries ─────────────────────────────────────────

export interface QuestStepCallout {
  questName: string;
  description: string;
  /** True when this credit completed the entire quest. */
  questComplete: boolean;
}

/** One row per active kill step that wants encounters spawned at
 *  `loc`. Returned by {@link activeKillStepsAt}. */
export interface ActiveKillStepRow {
  /** Stable quest id (matches the key in `moduleQuestStates`). */
  questId: string;
  /** Step index inside the quest's `steps[]`. */
  stepIdx: number;
  /** Encounter id (encounters.json) the step wants cleared. */
  encounterId: string;
  /** How many more clearings still need to credit this step
   *  (`step.count - already-killed`). Always ≥ 1 in returned rows;
   *  zero-remaining steps are dropped. */
  remaining: number;
  /** Author-anchored cells the spawn pass should prefer when placing
   *  this step's encounter copies. Slice of `step.positions` that
   *  skips any already-credited copies (the first `kills_so_far`
   *  entries are dropped so a partial-progress step on map re-entry
   *  doesn't re-anchor copies the player already cleared). May be
   *  empty when the step didn't author positions or all authored
   *  cells have already been consumed — placement then falls back to
   *  random walkable selection. */
  positions: ReadonlyArray<{ col: number; row: number }>;
  /** Back-reference to the step itself, for callers that need
   *  additional fields (description, tags, etc.). */
  step: QuestStep;
}

/**
 * Every active kill step whose structured `locationKind` / `mapId` /
 * `dungeonId` / `dungeonLevel` matches the current
 * {@link CombatLocation}. The caller (MapSimulation, the dungeon
 * scene, etc.) uses the returned rows to drive placement.
 *
 * Rules:
 *   - The quest's state must be `active`.
 *   - The step must be `kind: "kill"` and not already marked
 *     complete in `stepProgress`.
 *   - The step must declare an `encounterId` (empty = "not
 *     authored yet", skipped).
 *   - The step's location must satisfy {@link matchesLocation}.
 *   - At least one clearing must still be needed
 *     (`step.count - kills_so_far > 0`).
 */
export function activeKillStepsAt(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  loc: CombatLocation,
): ActiveKillStepRow[] {
  const out: ActiveKillStepRow[] = [];
  for (const def of defs) {
    const state = states.get(def.id);
    if (!state || state.status !== "active") continue;
    for (let i = 0; i < def.steps.length; i++) {
      const step = def.steps[i];
      if (step.kind !== "kill") continue;
      if (state.stepProgress[i]) continue;
      if (!step.encounterId) continue;
      if (!matchesLocation(step, loc)) continue;
      const done = state.stepKills[i] ?? 0;
      const remaining = Math.max(0, step.count - done);
      if (remaining <= 0) continue;
      // Skip the first `done` authored positions — they belong to
      // the copies the party has already cleared. Without this slice,
      // re-entering the map at 1/3 kills would re-anchor the first
      // copy at positions[0] (already used) rather than honouring
      // positions[1] for the second copy.
      const positions = step.positions.slice(done);
      out.push({
        questId: def.id,
        stepIdx: i,
        encounterId: step.encounterId,
        remaining,
        positions,
        step,
      });
    }
  }
  return out;
}

// ── Kill credit ────────────────────────────────────────────────

/** Result of {@link creditQuestKill} — describes what changed so the
 *  host can render banners ("Step complete!", "Quest complete!") and
 *  decide whether to re-fetch dialog text. */
export interface QuestKillCredit {
  /** Quest the credit was applied to. */
  questId: string;
  /** Step index inside the quest. */
  stepIdx: number;
  /** Reference to the step record (`description`, `name`, `count`). */
  step: QuestStep;
  /** `state.stepKills[i]` after the increment. */
  killsSoFar: number;
  /** True when this credit flipped `stepProgress[i]` from false to
   *  true (i.e. `killsSoFar >= step.count`). */
  stepCompleted: boolean;
  /** True when this credit was the LAST step's completion → the
   *  quest's status flipped from "active" to "completed" and the
   *  player can now return to the giver for the end-dialog. */
  questCompleted: boolean;
  /** Step-scoped rewards the host should apply immediately when
   *  `stepCompleted` is true — items to grant, map cells to mutate.
   *  Null when this credit didn't complete the step (so the host
   *  doesn't accidentally re-grant on every kill in a multi-count
   *  step). Always a shallow copy of `step.rewards`, never the live
   *  reference, so the caller can mutate it freely. */
  stepRewards: QuestStepRewards | null;
}

/**
 * Credit one clearing of a quest's kill step. Idempotent in the
 * "already-complete" sense — calling this for a step whose
 * `stepProgress` is already true returns null without mutating.
 *
 * Mutates `state.stepKills[stepIdx]` (incrementing it), then —
 * if the new total reaches the step's `count` — sets
 * `state.stepProgress[stepIdx] = true`. If that completion makes
 * `stepProgress` all true, the status flips to "completed".
 *
 * Returns null when the quest doesn't exist, the step doesn't exist,
 * the step isn't a `kill` kind, or the step is already complete.
 */
export function creditQuestKill(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  questId: string,
  stepIdx: number,
): QuestKillCredit | null {
  const def = defs.find((d) => d.id === questId);
  if (!def) return null;
  const state = states.get(questId);
  if (!state) return null;
  if (state.status !== "active") return null;
  const step = def.steps[stepIdx];
  if (!step) return null;
  if (step.kind !== "kill") return null;
  if (state.stepProgress[stepIdx]) return null;
  const killsSoFar = (state.stepKills[stepIdx] ?? 0) + 1;
  state.stepKills[stepIdx] = killsSoFar;
  let stepCompleted = false;
  let questCompleted = false;
  if (killsSoFar >= step.count) {
    state.stepProgress[stepIdx] = true;
    stepCompleted = true;
    if (questStepsDone(def, state)) {
      state.status = "completed";
      questCompleted = true;
    }
  }
  return {
    questId,
    stepIdx,
    step,
    killsSoFar,
    stepCompleted,
    questCompleted,
    stepRewards: stepCompleted ? snapshotStepRewards(step.rewards) : null,
  };
}

/** Shallow-copy a step's rewards so callers can read / mutate the
 *  payload without affecting the underlying QuestStep. Mirrors what
 *  {@link claimQuestRewards} does for the quest-level envelope —
 *  defensive copying keeps the credit result a stable snapshot even
 *  if the quest def is reloaded mid-flight. */
function snapshotStepRewards(rewards: QuestStepRewards): QuestStepRewards {
  return {
    items: [...rewards.items],
    returnItems: [...rewards.returnItems],
    tileAdds: rewards.tileAdds.map((op) => ({ ...op })),
    travel: rewards.travel ? { ...rewards.travel } : null,
  };
}

// ── Retrieve credit ────────────────────────────────────────────

/** Result of {@link creditQuestRetrieve}. Mirrors {@link QuestKillCredit}
 *  but without the per-step counter (retrieve is single-pickup — one
 *  step-on credits it in full). */
export interface QuestRetrieveCredit {
  questId: string;
  stepIdx: number;
  step: QuestStep;
  /** Always true on a successful credit — retrieve has no multi-count
   *  middle state. Exposed for parity with QuestKillCredit so the host
   *  can use one celebration code path. */
  stepCompleted: true;
  /** True when this credit was the LAST step's completion — quest
   *  status flipped from "active" to "completed". */
  questCompleted: boolean;
  /** Step-scoped rewards the host should apply on this credit. Always
   *  populated (retrieve credits are single-shot — a successful
   *  return implies the step completed), so unlike
   *  {@link QuestKillCredit.stepRewards} this is never null. Shallow
   *  copy of `step.rewards`, safe for callers to mutate. */
  stepRewards: QuestStepRewards;
}

/**
 * Credit the party for retrieving a quest item. Returns null when the
 * quest doesn't exist / isn't active / the step doesn't exist / the
 * step isn't a `retrieve` kind / the step is already complete.
 *
 * On a successful credit, flips `stepProgress[stepIdx]` to true and
 * bumps `state.status` to "completed" when that was the last
 * outstanding step.
 */
export function creditQuestRetrieve(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  questId: string,
  stepIdx: number,
): QuestRetrieveCredit | null {
  const def = defs.find((d) => d.id === questId);
  if (!def) return null;
  const state = states.get(questId);
  if (!state) return null;
  if (state.status !== "active") return null;
  const step = def.steps[stepIdx];
  if (!step) return null;
  if (step.kind !== "retrieve") return null;
  if (state.stepProgress[stepIdx]) return null;
  state.stepProgress[stepIdx] = true;
  let questCompleted = false;
  if (questStepsDone(def, state)) {
    state.status = "completed";
    questCompleted = true;
  }
  return {
    questId,
    stepIdx,
    step,
    stepCompleted: true,
    questCompleted,
    stepRewards: snapshotStepRewards(step.rewards),
  };
}

// ── Discover credit ────────────────────────────────────────────

/** Result of {@link creditQuestDiscover}. Identical shape to
 *  {@link QuestRetrieveCredit} — discover is also single-shot (one
 *  step-on credits it in full) — so the host can reuse the same
 *  celebration / step-reward code path. */
export interface QuestDiscoverCredit {
  questId: string;
  stepIdx: number;
  step: QuestStep;
  stepCompleted: true;
  /** True when this credit was the LAST step's completion — quest
   *  status flipped from "active" to "completed". The host then
   *  auto-turns-in (grants rewards in place, no return to giver). */
  questCompleted: boolean;
  stepRewards: QuestStepRewards;
}

/**
 * Credit the party for discovering a quest location. Returns null when
 * the quest doesn't exist / isn't active / the step doesn't exist / the
 * step isn't a `discover` kind / the step is already complete.
 *
 * On a successful credit, flips `stepProgress[stepIdx]` to true and
 * bumps `state.status` to "completed" when that was the last
 * outstanding step. Mirrors {@link creditQuestRetrieve}; the
 * turn-in-without-giver behaviour lives on the host (it calls
 * {@link claimQuestRewards} immediately on `questCompleted`).
 */
export function creditQuestDiscover(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  questId: string,
  stepIdx: number,
): QuestDiscoverCredit | null {
  const def = defs.find((d) => d.id === questId);
  if (!def) return null;
  const state = states.get(questId);
  if (!state) return null;
  if (state.status !== "active") return null;
  const step = def.steps[stepIdx];
  if (!step) return null;
  if (step.kind !== "discover") return null;
  if (state.stepProgress[stepIdx]) return null;
  state.stepProgress[stepIdx] = true;
  let questCompleted = false;
  if (questStepsDone(def, state)) {
    state.status = "completed";
    questCompleted = true;
  }
  return {
    questId,
    stepIdx,
    step,
    stepCompleted: true,
    questCompleted,
    stepRewards: snapshotStepRewards(step.rewards),
  };
}

// ── Meet credit ────────────────────────────────────────────────

/** Result of {@link creditQuestMeet} — same single-shot shape as
 *  {@link QuestDiscoverCredit}. */
export type QuestMeetCredit = QuestDiscoverCredit;

/**
 * Credit the party for meeting (talking to) a quest's target NPC.
 * Returns null when the quest doesn't exist / isn't active / the step
 * doesn't exist / the step isn't a `meet` kind / it's already done.
 * Mirrors {@link creditQuestDiscover}: flips the step done and bumps
 * the quest to "completed" when that was the last open step.
 */
export function creditQuestMeet(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  questId: string,
  stepIdx: number,
): QuestMeetCredit | null {
  return creditAtOnce("meet", defs, states, questId, stepIdx);
}

/** Credit the party for setting a quest's prisoner free; like {@link creditQuestMeet}. */
export function creditQuestFree(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  questId: string,
  stepIdx: number,
): QuestMeetCredit | null {
  return creditAtOnce("free", defs, states, questId, stepIdx);
}

/** Credit the party for reading a quest's lore; like {@link creditQuestMeet}. */
export function creditQuestLore(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  questId: string,
  stepIdx: number,
): QuestMeetCredit | null {
  return creditAtOnce("read_lore", defs, states, questId, stepIdx);
}

function creditAtOnce(
  kind: QuestStepKind,
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  questId: string,
  stepIdx: number,
): QuestMeetCredit | null {
  const def = defs.find((d) => d.id === questId);
  if (!def) return null;
  const state = states.get(questId);
  if (!state) return null;
  if (state.status !== "active") return null;
  const step = def.steps[stepIdx];
  if (!step) return null;
  if (step.kind !== kind) return null;
  if (state.stepProgress[stepIdx]) return null;
  state.stepProgress[stepIdx] = true;
  let questCompleted = false;
  if (questStepsDone(def, state)) {
    state.status = "completed";
    questCompleted = true;
  }
  return {
    questId,
    stepIdx,
    step,
    stepCompleted: true,
    questCompleted,
    stepRewards: snapshotStepRewards(step.rewards),
  };
}

// ── Clear-dungeon credit ───────────────────────────────────────

/** Result of {@link creditQuestClearDungeon}. Unlike the single-shot
 *  kinds, a clear_dungeon step can need several clears (`count`), so
 *  a credit may just advance the tally without finishing the step. */
export interface QuestClearDungeonCredit {
  questId: string;
  stepIdx: number;
  step: QuestStep;
  /** Dungeons cleared toward this step, including this one. */
  clearsSoFar: number;
  /** True once `clearsSoFar >= step.count` — the step just finished. */
  stepCompleted: boolean;
  /** True when finishing this step completed the whole quest. */
  questCompleted: boolean;
  /** The step's rewards — only meaningful when `stepCompleted`. */
  stepRewards: QuestStepRewards;
}

/**
 * Credit one dungeon clear toward a `clear_dungeon` step. `prevClears`
 * is the persisted tally before this clear (the host keeps it in
 * `save.questStepKills`). Returns null when the quest doesn't exist /
 * isn't active / the step doesn't exist / isn't a `clear_dungeon`
 * kind / is already done. Otherwise bumps the tally (mirrored into
 * the in-session `stepKills`) and, once it reaches the step's `count`,
 * flips the step done — and the quest to "completed" if that was the
 * last open step.
 */
export function creditQuestClearDungeon(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  questId: string,
  stepIdx: number,
  prevClears = 0,
): QuestClearDungeonCredit | null {
  const def = defs.find((d) => d.id === questId);
  if (!def) return null;
  const state = states.get(questId);
  if (!state) return null;
  if (state.status !== "active") return null;
  const step = def.steps[stepIdx];
  if (!step) return null;
  if (step.kind !== "clear_dungeon") return null;
  if (state.stepProgress[stepIdx]) return null;
  const clearsSoFar = Math.max(prevClears, state.stepKills[stepIdx] ?? 0) + 1;
  state.stepKills[stepIdx] = clearsSoFar;
  const stepCompleted = clearsSoFar >= step.count;
  let questCompleted = false;
  if (stepCompleted) {
    state.stepProgress[stepIdx] = true;
    if (questStepsDone(def, state)) {
      state.status = "completed";
      questCompleted = true;
    }
  }
  return {
    questId,
    stepIdx,
    step,
    clearsSoFar,
    stepCompleted,
    questCompleted,
    stepRewards: snapshotStepRewards(step.rewards),
  };
}

// ── Acceptance / turn-in ───────────────────────────────────────

export function acceptQuest(states: Map<string, QuestState>, questName: string): boolean {
  const state = states.get(questName);
  if (!state || state.status !== "available") return false;
  state.status = "active";
  return true;
}

export function markTurnedIn(states: Map<string, QuestState>, questName: string): boolean {
  const state = states.get(questName);
  if (!state || state.status !== "completed") return false;
  state.status = "turned_in";
  return true;
}

/** Result of {@link claimQuestRewards} — a snapshot of what the host
 *  should grant the party on turn-in. Empty for already-claimed or
 *  not-yet-completed quests (the helper returns null in those cases
 *  instead of returning a zeroed payload). */
export interface QuestRewardClaim {
  questId: string;
  /** Display name of the quest, for log/banner copy. */
  questName: string;
  xp: number;
  gold: number;
  /** Catalog ids — host loops these and calls `addToStash` (or the
   *  equivalent per-item granter) for each. */
  items: ReadonlyArray<string>;
  /** Cells the host must paint with the named palette tile on the
   *  named map. Empty when the quest didn't author any. */
  tileAdds: ReadonlyArray<RewardTileAddOp>;
  /** Where the giver sends the party once the other rewards land.
   *  Null when the quest didn't author a travel reward. */
  travel: RewardTravel | null;
}

/**
 * Single-shot turn-in helper. When `questId` is "completed", flips
 * the status to "turned_in" and returns the reward payload. Returns
 * null when the quest doesn't exist, isn't in the right state, or
 * has already been turned in — so callers can safely call this from
 * a button handler without their own idempotency guard.
 *
 * The helper does NOT apply the rewards itself — granting xp /
 * gold / items lives on the host side because the runtime party
 * shape varies (in-combat PartyMember, save-side SavedPartyState).
 * The host calls this, reads `xp` / `gold` / `items`, and routes
 * each through the right kernel call (`awardXp`, `party.gold +=`,
 * `addToStash`).
 */
export function claimQuestRewards(
  defs: ReadonlyArray<QuestDef>,
  states: ReadonlyMap<string, QuestState>,
  questId: string,
): QuestRewardClaim | null {
  const def = defs.find((d) => d.id === questId);
  if (!def) return null;
  const state = states.get(questId);
  if (!state) return null;
  if (state.status !== "completed") return null;
  state.status = "turned_in";
  return {
    questId: def.id,
    questName: def.name,
    xp: def.rewards.xp,
    gold: def.rewards.gold,
    items: [...def.rewards.items],
    tileAdds: [...def.rewards.tileAdds],
    travel: def.rewards.travel ? { ...def.rewards.travel } : null,
  };
}

// ── Encounter sampling helpers ─────────────────────────────────

/** Sample roster for a kill step's encounter — surfaces the monster
 *  catalog so the dungeon scene's combat dispatch builds the right
 *  encounter rather than rolling a random one. Returns null if the
 *  encounter name isn't found. */
export function rosterFor(
  encounters: Record<string, EncounterTemplate[]>,
  encounterName: string,
): EncounterTemplate | null {
  for (const list of Object.values(encounters)) {
    for (const e of list) if (e.name === encounterName) return e;
  }
  return null;
}

// Re-export a small typed alias for the sampler so consumers don't
// need to reach into Encounters.ts directly.
export { sampleEncounter };
