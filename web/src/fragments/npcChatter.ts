/**
 * Glue between the play host and rollChatter: works out, for one NPC,
 * how many rolled lines to add, which roles they speak as, who they
 * might gossip about, and the seed.
 *
 * - Count: the NPC's own `chatter_lines` if set (0 = off); otherwise
 *   the module's `settings.fragments.chatter_lines`, but only for NPCs
 *   with no authored dialog — hand-written NPCs stay as written.
 * - Roles: the sprite's role word (person/human_male_fisher → Fisher)
 *   plus the NPC's tags ("Role: Guard" or a bare "Guard").
 * - Subjects for {npc}: other NPCs on the same map whose sprite names
 *   a gender (so pronouns are right).
 * - Seed: module + party + NPC + in-game day, so an NPC says the same
 *   things all day and something new tomorrow.
 */

import { spriteTags } from "@/data_model/spriteTags";
import { rollChatter, type ChatterLine } from "./chatter";
import type { Person } from "./fill";
import type { FragmentSettings } from "./settings";
import type { Fragment } from "./types";

export interface ChatterNpc {
  id: string;
  name?: string;
  sprite?: string;
  tags?: unknown;
  chatter_lines?: unknown;
}

export function npcRoles(npc: ChatterNpc): string[] {
  const roles = spriteTags(npc.sprite)
    .filter((t) => t.category === "Role")
    .map((t) => t.value);
  if (Array.isArray(npc.tags)) {
    for (const t of npc.tags) {
      if (typeof t !== "string") continue;
      const m = /^\s*role\s*:\s*(.+?)\s*$/i.exec(t);
      roles.push(m ? m[1] : t.trim());
    }
  }
  return roles.filter(Boolean);
}

export function npcPerson(npc: ChatterNpc): Person | null {
  const g = spriteTags(npc.sprite).find((t) => t.category === "Gender")?.value.toLowerCase();
  if (!npc.name || (g !== "male" && g !== "female")) return null;
  return { name: npc.name, gender: g };
}

export function chatterCount(
  npc: ChatterNpc,
  hasAuthoredLines: boolean,
  settings: FragmentSettings,
): number {
  if (typeof npc.chatter_lines === "number" && Number.isFinite(npc.chatter_lines)) {
    return Math.max(0, Math.min(10, Math.floor(npc.chatter_lines)));
  }
  return hasAuthoredLines ? 0 : settings.chatterLines;
}

export interface NpcChatterInput {
  npc: ChatterNpc;
  hasAuthoredLines: boolean;
  /** Other NPCs on the current map (the speaker is excluded here). */
  mapNpcs: readonly ChatterNpc[];
  fragments: readonly Fragment[];
  settings: FragmentSettings;
  moduleId: string;
  /** Party roster ids, for the seed. */
  partyIds: readonly string[];
  leaderName?: string;
  day: number;
}

export function rolledNpcChatter(input: NpcChatterInput): ChatterLine[] {
  const count = chatterCount(input.npc, input.hasAuthoredLines, input.settings);
  if (count <= 0 || input.fragments.length === 0) return [];
  const subjects = input.mapNpcs
    .filter((n) => n.id !== input.npc.id)
    .map(npcPerson)
    .filter((p): p is Person => !!p);
  return rollChatter({
    fragments: input.fragments,
    themes: input.settings.themes,
    roles: npcRoles(input.npc),
    count,
    seed: `${input.moduleId}|${input.partyIds.join(",")}|${input.npc.id}|${input.day}`,
    ctx: { tokens: input.settings.tokens, hero: input.leaderName },
    subjects,
    greeting: !input.hasAuthoredLines,
  });
}
