/**
 * What the party has learned about each enemy since the battle began.
 *
 * The combat character sheet shows an enemy only through what the
 * fight has revealed: its armour (narrowed from the party's hits and
 * misses), how hard it hits, the spells and special attacks it has
 * used, and traits that have shown themselves (regeneration, fire
 * resistance, poison immunity, life drain, swallowing). Nothing is
 * known at the start of a battle; the scene feeds this tracker as
 * attacks, spells and status events play out. One tracker per battle.
 *
 * Pure — no Phaser. The scene owns one instance and resets it per
 * combat.
 */

import type { AttackResult, Combatant } from "../types";
import type { ConsumeEvent } from "./effects/EffectRuntime";

export interface EnemyIntel {
  /** Armour class bounds from the party's attack rolls: every miss
   *  with total T says AC > T, every hit says AC ≤ T. Natural 1s and
   *  20s and spell hits (roll 0) prove nothing and are ignored. */
  acAbove: number | null;
  acAtMost: number | null;
  /** The enemy's own weapon / natural attacks. */
  attacks: number;
  attackHits: number;
  minDamage: number | null;
  maxDamage: number | null;
  damageTypes: string[];
  /** Spells and special attacks it has used, name → times. */
  spells: Record<string, number>;
  /** Traits it has shown, in the order they were seen. */
  traits: string[];
  /** The party's attacks against it. */
  hitsTaken: number;
  damageTaken: number;
}

/** Combine what two sightings taught (two goblins this fight, or this
 *  battle onto everything learned before). Pure. */
export function mergeIntel(a: EnemyIntel, b: EnemyIntel): EnemyIntel {
  const lo = (x: number | null, y: number | null) => (x === null ? y : y === null ? x : Math.min(x, y));
  const hi = (x: number | null, y: number | null) => (x === null ? y : y === null ? x : Math.max(x, y));
  const spells: Record<string, number> = { ...a.spells };
  for (const [k, v] of Object.entries(b.spells)) spells[k] = (spells[k] ?? 0) + v;
  return {
    acAbove: hi(a.acAbove, b.acAbove),
    acAtMost: lo(a.acAtMost, b.acAtMost),
    attacks: a.attacks + b.attacks,
    attackHits: a.attackHits + b.attackHits,
    minDamage: lo(a.minDamage, b.minDamage),
    maxDamage: hi(a.maxDamage, b.maxDamage),
    damageTypes: [...new Set([...a.damageTypes, ...b.damageTypes])],
    spells,
    traits: [...new Set([...a.traits, ...b.traits])],
    hitsTaken: a.hitsTaken + b.hitsTaken,
    damageTaken: a.damageTaken + b.damageTaken,
  };
}

export function blankIntel(): EnemyIntel {
  return blank();
}

function blank(): EnemyIntel {
  return {
    acAbove: null,
    acAtMost: null,
    attacks: 0,
    attackHits: 0,
    minDamage: null,
    maxDamage: null,
    damageTypes: [],
    spells: {},
    traits: [],
    hitsTaken: 0,
    damageTaken: 0,
  };
}

export class EnemyIntelTracker {
  private byId = new Map<string, EnemyIntel>();

  /** Intel on one enemy (empty when nothing's been seen). */
  get(id: string): EnemyIntel {
    return this.byId.get(id) ?? blank();
  }

  /** True once anything at all is known about the enemy. */
  knowsAnything(id: string): boolean {
    const i = this.byId.get(id);
    if (!i) return false;
    return (
      i.acAbove !== null || i.acAtMost !== null || i.attacks > 0 ||
      Object.keys(i.spells).length > 0 || i.traits.length > 0 || i.hitsTaken > 0
    );
  }

  private ensure(id: string): EnemyIntel {
    let i = this.byId.get(id);
    if (!i) {
      i = blank();
      this.byId.set(id, i);
    }
    return i;
  }

  private trait(id: string, label: string): void {
    const i = this.ensure(id);
    if (!i.traits.includes(label)) i.traits.push(label);
  }

  /** An attack resolved between `attacker` and `target`. */
  recordAttack(
    attacker: Combatant | null | undefined,
    target: Combatant | null | undefined,
    r: AttackResult,
  ): void {
    if (!attacker || !target) return;
    const rolled = r.roll > 0;
    // The party swings at an enemy: narrow its AC, tally the damage.
    if (target.side === "enemies" && attacker.side !== "enemies") {
      const i = this.ensure(target.id);
      if (rolled && r.roll !== 1 && r.roll !== 20 && !r.critical) {
        if (r.hit) i.acAtMost = i.acAtMost === null ? r.total : Math.min(i.acAtMost, r.total);
        else i.acAbove = i.acAbove === null ? r.total : Math.max(i.acAbove, r.total);
      }
      if (r.hit && r.damage > 0) {
        i.hitsTaken++;
        i.damageTaken += r.damage;
      }
      if (r.smiteUndead) this.trait(target.id, "Undead (holy damage doubled)");
    }
    // An enemy attacks: how often it lands, how hard, with what.
    if (attacker.side === "enemies" && rolled) {
      const i = this.ensure(attacker.id);
      i.attacks++;
      if (r.hit) {
        i.attackHits++;
        const d = r.damage;
        i.minDamage = i.minDamage === null ? d : Math.min(i.minDamage, d);
        i.maxDamage = i.maxDamage === null ? d : Math.max(i.maxDamage, d);
        const t = (r.damageType ?? "").trim();
        if (t && t !== "physical" && !i.damageTypes.includes(t)) i.damageTypes.push(t);
      }
    }
  }

  /** An enemy cast a spell / special attack (breath, self-heal…). */
  recordSpell(caster: Combatant | null | undefined, name: string): void {
    if (!caster || caster.side !== "enemies" || !name) return;
    const i = this.ensure(caster.id);
    i.spells[name] = (i.spells[name] ?? 0) + 1;
  }

  /** A status / consume event from the effect runtime. Reveals the
   *  passive or on-hit trait that produced it. */
  recordEvent(ev: ConsumeEvent, byId: (id: string) => Combatant | undefined): void {
    if (ev.kind === "applied") {
      const consumer = byId(ev.consumerId);
      if (consumer?.side === "enemies") this.trait(consumer.id, "Swallows victims whole");
      return;
    }
    if (ev.kind !== "status") return;
    const bearer = byId(ev.targetId);
    if (!bearer || bearer.side !== "enemies") return;
    const text = ev.text.toLowerCase();
    if (text.includes("regen")) this.trait(bearer.id, "Regenerates");
    else if (text.includes("resists fire")) this.trait(bearer.id, "Resists fire (half damage)");
    else if (text.includes("drained")) this.trait(bearer.id, "Drains life on a hit");
    else if (text === "immune") {
      const immunities = (bearer.passives ?? [])
        .map((p) => p.type)
        .filter((t) => t.endsWith("_immunity"))
        .map((t) => `Immune to ${t.replace(/_immunity$/, "").replace(/_/g, " ")}`);
      for (const label of immunities.length ? immunities : ["Immune to an effect"]) {
        this.trait(bearer.id, label);
      }
    }
  }
}

/** "AC 14", "AC 12–15", "AC 13 or more", "AC 15 or less", or null. */
export function describeAc(i: EnemyIntel): string | null {
  const lo = i.acAbove === null ? null : i.acAbove + 1;
  const hi = i.acAtMost;
  if (lo === null && hi === null) return null;
  if (lo !== null && hi !== null) {
    if (lo >= hi) return `AC ${hi}`;
    return `AC ${lo}–${hi}`;
  }
  if (lo !== null) return `AC ${lo} or more`;
  return `AC ${hi} or less`;
}
