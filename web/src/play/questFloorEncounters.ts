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
 * A prisoner's keeper (the dungeon's `prisoner_keeper`) waits on the
 * bottom floor the same way, quest or no quest, until the prisoner has
 * been freed.
 *
 * A step that asks for several (`count`) has them all listed, as many
 * times, until it is done: the floor must come out the same if it is
 * built again halfway.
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
  count?: number;
}

export interface QuestLike {
  id: string;
  steps?: ReadonlyArray<QuestStepLike>;
}

export interface QuestProgressLike {
  turnedInQuests?: ReadonlyArray<string>;
  questStepsDone?: Record<string, ReadonlyArray<string>>;
  /** `<dungeon id>:<npc id>` of each prisoner already freed. */
  rescuedPrisoners?: ReadonlyArray<string>;
}

export interface PrisonLike {
  prisoner_npc?: string;
  prisoner_keeper?: string;
  levels?: ReadonlyArray<unknown>;
}

export function questEncountersByFloor(
  dungeonId: string,
  quests: ReadonlyArray<QuestLike>,
  encounters: ReadonlyArray<{ id?: string }>,
  progress: QuestProgressLike,
  prison?: PrisonLike,
): Map<number, EncounterTemplate[]> {
  const out = new Map<number, EncounterTemplate[]>();
  const place = (encounterId: string, floorIdx: number, copies = 1) => {
    const raw = encounters.find((e) => e.id === encounterId);
    // Hydrate the raw record (monster_party_tile → monsterPartyTile)
    // so the placed fight draws its own sprite.
    const enc = raw ? encounterTemplateFromRaw(raw as RawEncounter) : null;
    if (!enc) return;
    const list = out.get(floorIdx) ?? [];
    for (let n = list.filter((e) => e.id === enc.id).length; n < copies; n++) list.push(enc);
    out.set(floorIdx, list);
  };
  const turnedIn = new Set(progress.turnedInQuests ?? []);
  for (const q of quests) {
    if (turnedIn.has(q.id)) continue;
    const done = new Set(progress.questStepsDone?.[q.id] ?? []);
    for (const s of q.steps ?? []) {
      if (s.kind !== "kill" || s.dungeon_id !== dungeonId || !s.encounter_id) continue;
      if (typeof s.dungeon_level !== "number" || !Number.isFinite(s.dungeon_level)) continue;
      if (s.id && done.has(s.id)) continue;
      place(s.encounter_id, Math.max(0, s.dungeon_level - 1), Math.max(1, Math.floor(Number(s.count) || 1)));
    }
  }
  const floors = prison?.levels?.length ?? 0;
  if (prison?.prisoner_npc && prison.prisoner_keeper && floors > 0 &&
    !(progress.rescuedPrisoners ?? []).includes(`${dungeonId}:${prison.prisoner_npc}`)) {
    place(prison.prisoner_keeper, floors - 1);
  }
  return out;
}
