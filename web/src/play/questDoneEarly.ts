/**
 * Quests finished before they were taken.
 *
 * The party can do what a quest asks before anyone has asked it: free
 * a prisoner whose rescue quest they haven't picked up, kill the beast
 * a side quest names on the way to another job, walk to the bottom of
 * a dungeon before the "delve" quest is offered. Step credit used to
 * count only accepted quests, so the giver later offered work that was
 * already done, and often could never be done again (a freed prisoner
 * is gone for good, a placed fight doesn't come back).
 *
 * Now objectives that name one specific thing in the world are
 * recorded as they happen, for every quest that hasn't been turned in,
 * taken or not:
 *
 *   - `meet`     talking to (or freeing) that person, unless they are
 *                the quest's own giver (a "report back" step). When the
 *                step has them wait in a dungeon, only a talk there.
 *                Not in a beat that follows another one, unless they are
 *                a dungeon's own prisoner, who is gone once freed;
 *   - `free`     setting that prisoner free;
 *   - `kill`     a fight with the step's `encounter_id`, where the step
 *                is pinned to a dungeon or map (a placed fight, not
 *                "any three wolf packs");
 *   - `read_lore` reading that lore, anywhere;
 *   - `reach`    arriving on the step's dungeon floor;
 *   - `discover` standing on the step's cell.
 *
 * `retrieve` items are only put out once a quest is taken, and
 * `clear_dungeon` counts clears made after it, so neither can be done
 * early.
 *
 * Credit for a quest not yet taken is silent: no placard, no step
 * rewards. When the quest is taken (giver, notice board or start
 * trigger) and every step is already done, the giver says so and pays
 * out on the spot; step rewards for the early steps land then too.
 *
 * Pure and save-shaped.
 */

import { isFreed } from "./adventurePlaces";
import { completedStepIds, markStepDone, stepsFinishQuest, type QuestProgressFields } from "./questSteps";
import { npcMeetKey } from "./explorationXp";

export interface EarlyStep {
  id: string;
  kind: string;
  /** Meet steps: who to meet. */
  npcId?: string;
  /** Read-lore steps: what to read. */
  loreId?: string;
  /** Where a meet or free step has its person. */
  dungeonId?: string;
  mapId?: string;
}

export interface EarlyQuest {
  id: string;
  steps: ReadonlyArray<EarlyStep>;
  /** "any": a choice, done when one step is. */
  completeOn?: "all" | "any";
  /** The npcs.json id of the person who gives the quest, when one
   *  does. A meet step on them is a "report back", never early. */
  giverNpcId?: string;
  /** What opens it: a beat that follows another one has both or either. */
  startTriggers?: ReadonlyArray<{ kind: string }>;
  requires?: ReadonlyArray<string>;
}

export interface EarlyFields extends QuestProgressFields {
  acceptedQuests?: ReadonlyArray<string>;
  turnedInQuests?: ReadonlyArray<string>;
  /** One-time meeting keys (`npcMeetKey`), from `save.party.metNpcs`. */
  metNpcs?: ReadonlyArray<string>;
  /** Lore already read, from `save.party.readLore`. */
  readLore?: ReadonlyArray<string>;
  /** Prisoners already set free. */
  rescuedPrisoners?: ReadonlyArray<string>;
}

/** True when the quest is still waiting to be taken: not accepted, not
 *  turned in. */
export function notYetTaken(fields: EarlyFields, questId: string): boolean {
  return (
    !(fields.acceptedQuests ?? []).includes(questId) &&
    !(fields.turnedInQuests ?? []).includes(questId)
  );
}

/** True for a meet step that talking to its person before the quest is
 *  taken should count for. In a beat that follows another one the party
 *  is sent to talk to them then: the same person may have been met, or
 *  set free, in the beat before. */
export function meetCountsEarly(def: Pick<EarlyQuest, "giverNpcId" | "startTriggers" | "requires">, step: EarlyStep): boolean {
  const follows = !!def.requires?.length || !!def.startTriggers?.some((t) => t.kind === "quest_done");
  return step.kind === "meet" && !!step.npcId && step.npcId !== def.giverNpcId && !follows;
}

/** The quest's done steps, counting meet steps on anyone the party has
 *  already met and lore they have already read. Saves from before early credit was recorded hold the
 *  meeting (`metNpcs`) but not the step, so the giver check reads it
 *  from there too. */
export function stepsDoneSoFar(fields: EarlyFields, def: EarlyQuest): Set<string> {
  const done = completedStepIds(fields, def);
  const met = new Set(fields.metNpcs ?? []);
  const read = new Set(fields.readLore ?? []);
  for (const s of def.steps) {
    if (s.kind === "read_lore" && s.loreId && read.has(s.loreId)) done.add(s.id);
    if (s.kind === "free" && s.npcId && isFreed(fields.rescuedPrisoners, s.npcId, s.dungeonId || s.mapId)) done.add(s.id);
    // Having met them somewhere else is not finding them in the dungeon.
    if (!s.dungeonId && meetCountsEarly(def, s) && met.has(npcMeetKey(s.npcId!))) done.add(s.id);
  }
  return done;
}

/** True when every step of a quest that hasn't been taken is already
 *  done. */
export function doneBeforeTaken(fields: EarlyFields, def: EarlyQuest): boolean {
  if (def.steps.length === 0 || !notYetTaken(fields, def.id)) return false;
  return stepsFinishQuest(def, stepsDoneSoFar(fields, def));
}

/**
 * Write the steps {@link stepsDoneSoFar} finds into the progress
 * fields (the meet steps an older save only knew as meetings). Returns
 * fresh progress fields and the ids of every step that was done before
 * the quest was taken, in step order: the host pays their step rewards
 * as the quest is taken.
 */
export function settleEarlySteps(
  fields: EarlyFields,
  def: EarlyQuest,
): {
  questStepProgress: Record<string, number>;
  questStepsDone: Record<string, ReadonlyArray<string>>;
  doneStepIds: string[];
  complete: boolean;
} {
  const done = stepsDoneSoFar(fields, def);
  let progress: QuestProgressFields = {
    questStepProgress: { ...(fields.questStepProgress ?? {}) },
    questStepsDone: { ...(fields.questStepsDone ?? {}) },
  };
  // Seed the explicit record from the legacy counter first, so marking
  // one step can't drop steps an old save only held as a count.
  for (const id of completedStepIds(fields, def)) {
    const r = markStepDone(progress, def, id);
    progress = { questStepProgress: r.questStepProgress, questStepsDone: r.questStepsDone };
  }
  for (const s of def.steps) {
    if (!done.has(s.id)) continue;
    const r = markStepDone(progress, def, s.id);
    progress = { questStepProgress: r.questStepProgress, questStepsDone: r.questStepsDone };
  }
  const doneStepIds = def.steps.filter((s) => done.has(s.id)).map((s) => s.id);
  return {
    questStepProgress: progress.questStepProgress ?? {},
    questStepsDone: progress.questStepsDone ?? {},
    doneStepIds,
    complete: stepsFinishQuest(def, new Set(doneStepIds)),
  };
}
