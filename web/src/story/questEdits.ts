/**
 * Story Board → game data: quest order edited from the board.
 *
 * Drawing an "unlocks" string from one quest to another writes the
 * second quest's `requires` (beat settings: "Only available after");
 * removing it there takes the requirement — and any "after a quest"
 * start trigger behind the same string — back out. A quest is a beat of
 * an adventure, so writes go to the module's adventures draft and are
 * published from the Adventures page.
 */

import { ADVENTURES_FORMAT, oldBeats, questsFile, questsFromAdventures, upgradeDraft, withQuests } from "@/adventures/beats";
import { discardDraft, hasDraft, loadDraft, saveDraft } from "@/data_model/draft";
import { mergeModel } from "@/data_model/merge";
import { inheritedRecords, ownRecordsAfterEdit, sameRecord } from "@/data_model/ownRecords";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { ROLLED_TAG } from "@/rolled/rollWorld";

type Rec = Record<string, unknown>;

/** The relation whose strings between two quests are game data. */
export const UNLOCKS = "unlocks";

/** Quest id of a board card id (`quest:<id>`), else null. */
export const questIdOf = (cardId: string): string | null => (cardId.startsWith("quest:") ? cardId.slice(6) : null);

/** Pure: `quests` with `before` added to / removed from `questId`'s
 *  `requires`. Removing also drops "after a quest" triggers on
 *  `before`, since the board draws both as the same string. */
export function withRequirement(quests: Rec[], questId: string, before: string, add: boolean): Rec[] {
  return quests.map((q) => {
    if (q.id !== questId) return q;
    const next: Rec = { ...q };
    const req = (Array.isArray(q.requires) ? (q.requires as unknown[]) : []).filter((x): x is string => typeof x === "string");
    if (add) {
      if (!req.includes(before)) next.requires = [...req, before];
    } else {
      const left = req.filter((r) => r !== before);
      if (left.length) next.requires = left;
      else delete next.requires;
      if (Array.isArray(q.start_triggers)) {
        const keep = (q.start_triggers as Rec[]).filter((t) => !(t?.kind === "quest_done" && t?.quest_id === before));
        if (keep.length) next.start_triggers = keep;
        else delete next.start_triggers;
      }
    }
    return next;
  });
}

/** The adventures draft. One saved before beats moved into adventures
 *  is brought up to date first, or dropped when that leaves nothing the
 *  published file doesn't have. Read it only through this. */
export async function loadAdventuresDraft(moduleId: string): Promise<Rec | null> {
  const draft = await loadDraft<Rec>(moduleId, "adventures");
  if (!draft || draft.format === ADVENTURES_FORMAT) return draft;
  const layers = await getEditorModuleSource().loadModelLayers(moduleId, "adventures");
  const own = layers.ownFile as Rec | null;
  // The published file is old too: nothing to fill the beats in from, so
  // leave it for the screens to report rather than save empty beats.
  if (own && oldBeats((own.adventures ?? []) as Rec[]).length) return draft;
  const next = upgradeDraft(draft, own, layers.inherited as Rec | null, await loadDraft<Rec>(moduleId, "quests"));
  if (own && sameRecord(next.adventures, own.adventures)) {
    discardDraft(moduleId, "adventures");
    return null;
  }
  await saveDraft(moduleId, "adventures", next);
  return next;
}

const draftOf = (moduleId: string, key: string) => (key === "adventures" ? loadAdventuresDraft(moduleId) : loadDraft<Rec>(moduleId, key));

/**
 * Read-modify-write one model's records in the module's draft, the way
 * the editor pages do: merged view in, own records (plus inherited ones
 * changed here) out. `modelKey` doubles as the collection key. "quests"
 * edits the beats of the module's adventures as one list (withQuests).
 */
export async function editDraftRecords(moduleId: string, modelKey: "quests" | "lore" | "maps" | "dungeons" | "npcs" | "encounters" | "items" | "adventures", edit: (records: Rec[]) => Rec[]): Promise<void> {
  if (modelKey === "quests") {
    const isRolled = (q: Rec) => Array.isArray(q.tags) && q.tags.includes(ROLLED_TAG);
    return editDraftRecords(moduleId, "adventures", (as) => withQuests(as, edit(questsFromAdventures(as)), isRolled));
  }
  const layers = await getEditorModuleSource().loadModelLayers(moduleId, modelKey);
  const draft = await draftOf(moduleId, modelKey);
  const own = draft ?? (layers.ownFile as Rec | null);
  const merged = mergeModel(modelKey, layers.inherited, own) as Record<string, Rec[]> | null;
  const records = merged?.[modelKey] ?? [];
  const baseFile: Rec = own ? { ...own } : { [modelKey]: [] };
  baseFile[modelKey] = ownRecordsAfterEdit(edit(records), inheritedRecords<Rec>(layers.inherited, modelKey));
  if (modelKey === "adventures" && !oldBeats((baseFile.adventures ?? []) as Rec[]).length) baseFile.format = ADVENTURES_FORMAT;
  await saveDraft(moduleId, modelKey, baseFile);
}

/** Write a quest's `requires` to the adventures draft. */
export async function setQuestRequirement(moduleId: string, questId: string, before: string, add: boolean): Promise<void> {
  await editDraftRecords(moduleId, "quests", (quests) => {
    if (!quests.some((q) => q.id === questId)) throw new Error(`No quest "${questId}" in this module.`);
    return withRequirement(quests, questId, before, add);
  });
}

/** Models the Story Board reads that it (or the editor pages) may have
 *  changed in a draft. */
const STORY_MODELS = ["lore", "maps", "dungeons", "npcs", "encounters", "items", "patterns", "adventures"] as const;

/** The module as the board should see it: published files with this
 *  module's unpublished drafts on top, so text and records saved from
 *  the board show up before they're published. */
export async function loadModuleWithDrafts(moduleId: string) {
  const src = getEditorModuleSource();
  const m = await src.load(moduleId);
  for (const key of STORY_MODELS) {
    const draft = await draftOf(moduleId, key);
    if (!draft) continue;
    const layers = await src.loadModelLayers(moduleId, key);
    m.data[key] = mergeModel(key, layers.inherited, draft);
  }
  const quests = questsFile(m.data.adventures);
  if (quests) m.data.quests = quests;
  // A roll on a generated overview moves the start (party.json).
  const party = await loadDraft<Rec>(moduleId, "party");
  if (party) {
    const layers = await src.loadModelLayers(moduleId, "party");
    m.data.party = mergeModel("party", layers.inherited, party);
  }
  return m;
}

/** Set (or, with null, drop) the module's own start position in its
 *  party draft, as the Module Properties dialog does. */
export async function saveStartPosition(moduleId: string, start: Rec | null): Promise<void> {
  const draft = await loadDraft<Rec>(moduleId, "party");
  const own = draft ?? ((await getEditorModuleSource().loadModelLayers(moduleId, "party")).ownFile as Rec | null);
  const next: Rec = { ...(own ?? {}) };
  if (start) next.start_position = start;
  else delete next.start_position;
  await saveDraft(moduleId, "party", next);
}

export const loreHasDraft = (moduleId: string): boolean =>
  hasDraft(moduleId, "lore") || hasDraft(moduleId, "maps") || hasDraft(moduleId, "dungeons") || hasDraft(moduleId, "npcs") || hasDraft(moduleId, "encounters") || hasDraft(moduleId, "items");

export const questsHaveDraft = (moduleId: string): boolean => hasDraft(moduleId, "adventures");
