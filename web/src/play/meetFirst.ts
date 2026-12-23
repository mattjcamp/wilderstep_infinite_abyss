/**
 * A quest giver can also be someone another quest sends the party to
 * meet ("Hear Corrin out", while Corrin has work of their own to
 * offer). Bumping a giver opens their quest, which would leave that
 * meeting uncounted until their own quest was turned in. So when a
 * quest under way is waiting to meet them, they're talked to first, and
 * the next bump opens their quest.
 *
 * Pure and save-shaped.
 */

import { isStepDone, type QuestProgressFields } from "./questSteps";

export interface MeetFirstQuest {
  id: string;
  steps: ReadonlyArray<{ id: string; kind: string; npcId?: string }>;
}

/** True when a quest the party has taken, other than the giver's own,
 *  has a meeting with this NPC still to do. */
export function meetsGiverFirst(
  save: QuestProgressFields & { acceptedQuests?: ReadonlyArray<string>; turnedInQuests?: ReadonlyArray<string> },
  defs: ReadonlyArray<MeetFirstQuest>,
  npcId: string,
  ownQuestId: string,
): boolean {
  return defs.some(
    (d) =>
      d.id !== ownQuestId &&
      (save.acceptedQuests ?? []).includes(d.id) &&
      !(save.turnedInQuests ?? []).includes(d.id) &&
      d.steps.some((s, i) => s.kind === "meet" && s.npcId === npcId && !isStepDone(save, d, i)),
  );
}
