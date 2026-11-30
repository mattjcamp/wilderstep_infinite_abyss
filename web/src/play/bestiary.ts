/**
 * Bestiary — what the party has learned about each kind of enemy,
 * written into the Journal (J) as lore.
 *
 * Every battle the party wins reports, per monster type, what the
 * fight revealed (see `battle/combat/enemyIntel.ts`: armour narrowed
 * from hits and misses, how hard it hits, spells and specials seen,
 * traits that showed themselves) plus how many were fought and slain.
 * That folds into `party.bestiary[monsterId]` in the save, so knowledge
 * builds up across fights.
 *
 * Each entry appears in the journal as a lore record with id
 * `enemy:<monsterId>`, tagged "Enemies", with the
 * enemy's sprite. The first time a kind of enemy is recorded its id is
 * appended to `party.readLore`, which is what orders the journal (newest
 * first) — so a new enemy slots into the journal like freshly read lore.
 * Enemy entries pay no XP (the fight already did).
 *
 * Pure — the host merges the battle report and persists.
 */

import { blankIntel, describeAc, mergeIntel, type EnemyIntel } from "@/battle/combat/enemyIntel";
import type { LoreRecord } from "./lore";

/** Journal ids of enemy entries start with this. */
export const ENEMY_LORE_PREFIX = "enemy:";
/** The tag every enemy entry carries. */
export const ENEMY_LORE_TAG = "Enemies";

/** One monster type's showing in one battle (CombatScene → host). */
export interface BattleBestiaryReport {
  monsterId: string;
  name: string;
  /** "Undead" / "Humanoid" / "Monster". */
  kind: string;
  /** Sprite URL as combat drew it — a fallback when the catalog has none. */
  sprite?: string;
  /** How many of this kind were in the fight / were slain. */
  fought: number;
  slain: number;
  intel: EnemyIntel;
}

/** Everything known about one kind of enemy (saved). */
export interface BestiaryEntry {
  name: string;
  kind: string;
  sprite?: string;
  /** Battles they've appeared in, how many the party has faced and slain. */
  battles: number;
  fought: number;
  slain: number;
  intel: EnemyIntel;
}

export type Bestiary = Record<string, BestiaryEntry>;

export const enemyLoreId = (monsterId: string) => `${ENEMY_LORE_PREFIX}${monsterId}`;

/** Fold one battle's reports into the bestiary. Returns the new
 *  bestiary, the new read-order list (first-seen enemies appended) and
 *  the names of enemies recorded for the first time. Pure. */
export function recordBattle(
  prev: Bestiary | undefined,
  readLore: ReadonlyArray<string> | undefined,
  reports: ReadonlyArray<BattleBestiaryReport>,
): { bestiary: Bestiary; readLore: string[]; newNames: string[] } {
  const bestiary: Bestiary = { ...(prev ?? {}) };
  const order = [...(readLore ?? [])];
  const newNames: string[] = [];
  for (const r of reports) {
    if (!r.monsterId) continue;
    const old = bestiary[r.monsterId];
    bestiary[r.monsterId] = {
      name: r.name,
      kind: r.kind,
      sprite: r.sprite || old?.sprite,
      battles: (old?.battles ?? 0) + 1,
      fought: (old?.fought ?? 0) + r.fought,
      slain: (old?.slain ?? 0) + r.slain,
      intel: mergeIntel(old?.intel ?? blankIntel(), r.intel),
    };
    const id = enemyLoreId(r.monsterId);
    if (!order.includes(id)) {
      order.push(id);
      newNames.push(r.name);
    }
  }
  return { bestiary, readLore: order, newNames };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The journal text for one entry: a paragraph per thing learned. */
export function bestiaryParagraphs(e: BestiaryEntry): string[] {
  const i = e.intel;
  const out: string[] = [];
  out.push(
    `${e.kind}. Faced in ${plural(e.battles, "battle")} — ${plural(e.fought, "met", "met")} in all, ${e.slain} slain.`,
  );
  const ac = describeAc(i);
  out.push(
    ac
      ? `Armor: ${ac}, judged from your party's hits and misses.`
      : "Armor: not yet tested — no telling how well it's protected.",
  );
  if (i.attacks > 0) {
    const dmg =
      i.minDamage === null
        ? ""
        : i.minDamage === i.maxDamage
          ? `, for ${i.minDamage} damage`
          : `, for ${i.minDamage}–${i.maxDamage} damage`;
    const types = i.damageTypes.length ? ` (${i.damageTypes.join(", ")})` : "";
    out.push(`Attacks: landed ${i.attackHits} of ${i.attacks} against your party${dmg}${types}.`);
  } else {
    out.push("Attacks: never seen it strike.");
  }
  const spells = Object.entries(i.spells).map(([n, k]) => (k > 1 ? `${n} (×${k})` : n));
  out.push(`Spells & specials: ${spells.length ? spells.join(", ") : "none seen"}.`);
  out.push(`Traits: ${i.traits.length ? i.traits.join("; ") : "none seen"}.`);
  if (i.hitsTaken > 0) {
    out.push(`Your party has struck it ${plural(i.hitsTaken, "time")} for ${i.damageTaken} damage.`);
  }
  return out;
}

/** What the monster catalog says about a monster now (both optional). */
export interface BestiaryCatalogInfo {
  /** Sprite URL (resolved). */
  sprite?: string;
  /** The monster's authored description. */
  description?: string;
}

/** Journal records for every bestiary entry. `lookup` gives the
 *  monster's current catalog info: its sprite (else the one saved from
 *  the fight) and its description, which opens the entry (blank lines
 *  split it into paragraphs) ahead of what the party has learned. */
export function bestiaryLoreRecords(
  bestiary: Bestiary | undefined,
  lookup?: (monsterId: string) => BestiaryCatalogInfo | undefined,
): LoreRecord[] {
  return Object.entries(bestiary ?? {}).map(([monsterId, e]) => {
    const info = lookup?.(monsterId);
    const description = (info?.description ?? "")
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);
    return {
      id: enemyLoreId(monsterId),
      name: e.name,
      // Just "Enemies" — a tag per creature made the journal's tag
      // list too long; the search box still finds one by name.
      tags: [ENEMY_LORE_TAG],
      xp: 0,
      paragraphs: [...description, ...bestiaryParagraphs(e)],
      sprite: info?.sprite || e.sprite || undefined,
    };
  });
}
