/**
 * Named fights that wait on a dungeon floor for a quest: a kill step
 * that names its `encounter_id`, `dungeon_id` and `dungeon_level` (a
 * villain on the bottom floor of their lair, a side quest's foe).
 *
 * The dungeon is generated once, on the party's first step inside, and
 * kept for the rest of the run. A rolled main quest only starts once
 * the party has found the lair (it opens on "Find the lair"'s turn-in),
 * so taking only accepted quests here left the villain out of the
 * floor it was meant to wait on. Such a fight is part of the place
 * from the start: every quest that hasn't been turned in, and whose
 * step isn't done, puts its encounter on its floor.
 *
 * Pure: PlayHost passes the result to generateDungeonFromRecord as
 * `requiredEncountersByFloor` (0-based floor index → encounters).
 */

import { encounterTemplateFromRaw, type EncounterTemplate } from "@/battle/world/Encounters";

type RawEncounter = Parameters<typeof encounterTemplateFromRaw>[0];

export interface QuestStepLike {
  id?: string;
  kind?: string;
  dungeon_id?: string;
  dungeon_level?: number;
  encounter_id?: string;
}

export interface QuestLike {
  id: string;
  steps?: ReadonlyArray<QuestStepLike>;
}

export interface QuestProgressLike {
  turnedInQuests?: ReadonlyArray<string>;
  questStepsDone?: Record<string, ReadonlyArray<string>>;
}

export function questEncountersByFloor(
  dungeonId: string,
  quests: ReadonlyArray<QuestLike>,
  encounters: ReadonlyArray<{ id?: string }>,
  progress: QuestProgressLike,
): Map<number, EncounterTemplate[]> {
  const out = new Map<number, EncounterTemplate[]>();
  const turnedIn = new Set(progress.turnedInQuests ?? []);
  for (const q of quests) {
    if (turnedIn.has(q.id)) continue;
    const done = new Set(progress.questStepsDone?.[q.id] ?? []);
    for (const s of q.steps ?? []) {
      if (s.kind !== "kill" || s.dungeon_id !== dungeonId || !s.encounter_id) continue;
      if (typeof s.dungeon_level !== "number" || !Number.isFinite(s.dungeon_level)) continue;
      if (s.id && done.has(s.id)) continue;
      const raw = encounters.find((e) => e.id === s.encounter_id);
      // Hydrate the raw record (monster_party_tile → monsterPartyTile)
      // so the placed fight draws its own sprite.
      const enc = raw ? encounterTemplateFromRaw(raw as RawEncounter) : null;
      if (!enc) continue;
      const fi = Math.max(0, s.dungeon_level - 1);
      const list = out.get(fi) ?? [];
      if (!list.some((e) => e.id === enc.id)) list.push(enc);
      out.set(fi, list);
    }
  }
  return out;
}
