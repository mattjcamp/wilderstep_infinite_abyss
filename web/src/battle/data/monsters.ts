/**
 * Monster catalog — reads v2's module-scoped monsters.json natively.
 *
 * v2 differences (canonical model):
 *   - One flat `monsters` array (not a name-keyed dict). Primary key
 *     is `id` (snake_case).
 *   - JSON field names are snake_case throughout (`attack_bonus`,
 *     `damage_dice`, `xp_reward`, `gold_min`, `move_range`, `sprite`,
 *     `battle_scale`, `post_attack_move`, …).
 *   - `sprite` is a folder-relative path under `/sprites/` (v2's
 *     asset root) — e.g. `"monster/giant_rat.png"`. v1 used a `tile`
 *     field pointing at `/assets/monsters/...`; we resolve v2's
 *     shape to a full `/sprites/<path>` URL at load time.
 *   - v1 had `color` (RGB fallback) and `terrain` (land/sea). v2
 *     dropped both. The Combatant model still carries `color` as a
 *     sprite-missing fallback, so makeMonsterByName seeds it from a
 *     neutral default.
 *   - Special attacks live in a separate catalog,
 *     monster_abilities.json. A monster lists them in `abilities` as
 *     `{ ability_id, cast_chance, ...overrides }`; the loader resolves
 *     each link against the catalog into the runtime MonsterSpell the
 *     combat engine reads (`spec.spells`). The old inline `spells`
 *     array is still accepted as a fallback.
 */

import type { Combatant } from "../types";
import { modulePath, withBase } from "../world/Module";
import { spriteUrl } from "@/data_model/spriteUrl";

export interface MonsterSpec {
  /** Snake_case identifier from v2's monsters.json (Map key). */
  id: string;
  name: string;
  hp: number;
  ac: number;
  attack_bonus: number;
  damage_dice: number;
  damage_sides: number;
  damage_bonus: number;
  /** Resolved URL the Phaser preloader can pull. Built at load time
   *  from the v2 `sprite` field. */
  sprite: string;
  move_range: number;
  undead?: boolean;
  /** Elite undead's bonus on Turn Undead saves (vampire +4, lich +6).
   *  Any value > 0 also exempts the creature from outright
   *  destruction — a failed save turns it (flee/cower 1d4 turns)
   *  instead. Omit for lesser undead (skeletons, zombies). */
  turn_resistance?: number;
  humanoid?: boolean;
  /** Organizational tag for assembling themed maps — one of
   *  undead / devil / elemental / humanoid / cryptid / magical.
   *  Purely for authoring/filtering; the combat engine ignores it. */
  theme?: string;
  xp_reward?: number;
  gold_min?: number;
  gold_max?: number;
  /** Multi-tile sprite scale (1 = 32×32, 2 = 64×64 for bosses). */
  battle_scale?: number;
  post_attack_move?: number;
  difficulty?: string;
  /**
   * D&D-style ability scores. Optional so the legacy "direct stats
   * only" monsters keep working — when present, combat uses them
   * for save resolution (DC + defender bonus), spell casting bonus,
   * and the STR-save Man Eater escape roll. When absent, defenders
   * fall back to the legacy `max(0, attackBonus - 2)` heuristic and
   * the save uses the spell's flat `save_dc_base`. Convention
   * matches PartyMember: 10 = +0 modifier, 18 = +4, 8 = -1.
   *
   * Authoring guidance:
   *   - High INT (16+) → resists sleep / charm / magic dart
   *   - High WIS (16+) → resists curse, harder to Turn Undead
   *   - High STR (16+) → escapes Man Eater consumes easily
   *   - Low (6–8) of either makes the monster a soft target for that
   *     vector — design lever, not a flaw.
   */
  strength?: number;
  dexterity?: number;
  constitution?: number;
  intelligence?: number;
  wisdom?: number;
  /** Special-attack AI table, resolved from the monster's `abilities`
   *  links. Each entry has a `cast_chance` (0-100) the engine rolls
   *  against on the monster's turn. */
  spells?: MonsterSpell[];
  /** Always-on effects — regen, fire/poison resistance. Reserved. */
  passives?: MonsterPassive[];
  /** Triggered effects on a successful melee hit. Reserved. */
  on_hit_effects?: MonsterOnHit[];
}

/** Combat behavior of a monster ability. `damage` covers every
 *  direct-damage attack (breath, bolts, darts); `damage_type` flavours
 *  it for resistances. */
export type MonsterSpellType =
  | "damage"
  | "sleep"
  | "curse"
  | "poison"
  | "heal_self"
  | "heal_ally";

export interface MonsterSpell {
  type: MonsterSpellType;
  name: string;
  /** FX record (fx.json) played when the spell is cast. Unset → a
   *  per-type default (see CombatScene MONSTER_SPELL_FX). */
  fx_id?: string | null;
  cast_chance: number;
  range?: number;
  /** `damage` only: "fire", "lightning", "arcane", "physical", … —
   *  matched by resistances (fire_resistance halves "fire"). */
  damage_type?: string;
  damage_dice?: number;
  damage_sides?: number;
  damage_bonus?: number;
  heal_dice?: number;
  heal_sides?: number;
  heal_bonus?: number;
  save_dc?: number;
  duration?: number;
  max_target_hp?: number;
  ac_penalty?: number;
  attack_penalty?: number;
  damage_per_turn?: number;
}

export type MonsterPassive =
  | { type: "regen"; amount: number }
  | { type: "fire_resistance" }
  | { type: "poison_immunity" };

export type MonsterOnHit =
  | { type: "drain"; chance: number; amount: number }
  | {
      type: "consume";
      chance: number;
      damage_per_turn: number;
      save_dc: number;
    };

interface RawMonsterSpell {
  type?: string;
  name?: string;
  fx_id?: string | null;
  damage_type?: string;
  cast_chance?: number;
  range?: number;
  damage_dice?: number;
  damage_sides?: number;
  damage_bonus?: number;
  heal_dice?: number;
  heal_sides?: number;
  heal_bonus?: number;
  save_dc?: number;
  duration?: number;
  max_target_hp?: number;
  ac_penalty?: number;
  attack_penalty?: number;
  damage_per_turn?: number;
}

interface RawMonsterPassive {
  /** v2 discriminator — an id into effects.json (regen,
   *  fire_resistance, poison_immunity). `type` is the legacy name,
   *  accepted as a fallback. */
  effect_id?: string;
  type?: string;
  amount?: number;
}

interface RawMonsterOnHit {
  /** v2 discriminator — an id into effects.json (drain, consumed,
   *  poisoned, slowed). `type` is the legacy name, accepted as a
   *  fallback. */
  effect_id?: string;
  type?: string;
  chance?: number;
  amount?: number;
  damage_per_turn?: number;
  save_dc?: number;
}

interface RawMonster {
  id?: string;
  name?: string;
  hp?: number;
  ac?: number;
  attack_bonus?: number;
  damage_dice?: number;
  damage_sides?: number;
  damage_bonus?: number;
  /** v2's sprite path under `/sprites/` (e.g. "monster/giant_rat.png"). */
  sprite?: string;
  move_range?: number;
  undead?: boolean;
  turn_resistance?: number;
  humanoid?: boolean;
  theme?: string;
  xp_reward?: number;
  gold_min?: number;
  gold_max?: number;
  battle_scale?: number;
  post_attack_move?: number;
  difficulty?: string;
  /** Character-like attribute scores. See MonsterSpec for the convention. */
  strength?: number;
  dexterity?: number;
  constitution?: number;
  intelligence?: number;
  wisdom?: number;
  /** Links into monster_abilities.json. */
  abilities?: RawMonsterAbilityLink[] | null;
  /** Legacy inline special attacks (pre-catalog). */
  spells?: RawMonsterSpell[] | null;
  passives?: RawMonsterPassive[] | null;
  on_hit_effects?: RawMonsterOnHit[] | null;
}

/** One monster's use of a catalog ability: which one, how often, and
 *  any per-monster overrides (`damage_bonus`, `save_dc`, `name`, …). */
export interface RawMonsterAbilityLink {
  ability_id?: string;
  cast_chance?: number;
  [override: string]: unknown;
}

/** A monster_abilities.json record. `effect_type` picks the combat
 *  behavior (a MonsterSpellType); every other field is a default the
 *  monster's link can override. */
export interface MonsterAbilityRecord {
  id: string;
  name?: string;
  description?: string;
  effect_type?: string;
  fx_id?: string | null;
  [field: string]: unknown;
}

let _abilities: Map<string, MonsterAbilityRecord> | null = null;

/** Install the merged monster_abilities.json (`{ monster_abilities:
 *  [...] }` or the bare array). Clears the monster cache so specs
 *  re-resolve against the new catalog. */
export function setMonsterAbilities(raw: unknown): void {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? ((raw as { monster_abilities?: unknown }).monster_abilities ?? [])
      : [];
  const m = new Map<string, MonsterAbilityRecord>();
  if (Array.isArray(list)) {
    for (const r of list) {
      if (r && typeof r === "object" && typeof (r as MonsterAbilityRecord).id === "string") {
        m.set((r as MonsterAbilityRecord).id, r as MonsterAbilityRecord);
      }
    }
  }
  _abilities = m;
  _catalog = null;
}

export function getMonsterAbility(id: string): MonsterAbilityRecord | null {
  return _abilities?.get(id) ?? null;
}

/** Fetch the catalog if nothing installed it. Tries the active
 *  module, then the default module; never throws. */
export async function loadMonsterAbilities(): Promise<void> {
  if (_abilities) return;
  for (const url of [
    modulePath("monster_abilities.json"),
    withBase("/modules/default/monster_abilities.json"),
  ]) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      setMonsterAbilities(await res.json());
      return;
    } catch {
      /* try the next one */
    }
  }
  _abilities = new Map();
}

/** Resolve one `abilities` link into the runtime MonsterSpell: the
 *  catalog record's fields, then the link's overrides. Null when the
 *  ability id is unknown or its effect_type isn't a known behavior. */
export function abilityLinkToSpell(link: RawMonsterAbilityLink): MonsterSpell | null {
  if (!link || typeof link.ability_id !== "string") return null;
  const rec = _abilities?.get(link.ability_id);
  if (!rec) return null;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id: _id, description: _d, effect_type, ...defaults } = rec;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { ability_id: _a, ...overrides } = link;
  return spellFromRaw({
    ...defaults,
    ...overrides,
    type: effect_type,
  } as RawMonsterSpell);
}

const KNOWN_SPELL_TYPES: ReadonlySet<string> = new Set([
  "damage",
  "sleep",
  "curse",
  "poison",
  "heal_self",
  "heal_ally",
]);

/** Pre-merge damage behaviors → `damage` + the damage_type and FX they
 *  implied, so older data (and inline `spells`) keeps working. */
const LEGACY_DAMAGE_TYPES: Readonly<Record<string, { damage_type: string; fx_id: string }>> = {
  breath_fire: { damage_type: "fire", fx_id: "dragon_breath" },
  fireball: { damage_type: "fire", fx_id: "hellfire" },
  lightning_bolt: { damage_type: "lightning", fx_id: "lightning_strike" },
  magic_dart: { damage_type: "arcane", fx_id: "magic_dart" },
  magic_arrow: { damage_type: "arcane", fx_id: "magic_arrow" },
};

/**
 * Validate the discriminator + carry every other RawMonsterSpell
 * field through. Project principle: catalog fields are configured
 * in the data model — adding a new optional numeric to MonsterSpell
 * should just need an entry on the interface and in monsters.json,
 * with no separate copy point here to remember.
 */
function spellFromRaw(s: RawMonsterSpell): MonsterSpell | null {
  if (!s.type) return null;
  const legacy = LEGACY_DAMAGE_TYPES[s.type];
  if (legacy) {
    return {
      cast_chance: 0,
      ...s,
      type: "damage",
      damage_type: s.damage_type || legacy.damage_type,
      fx_id: s.fx_id || legacy.fx_id,
      name: s.name ?? s.type,
    };
  }
  if (!KNOWN_SPELL_TYPES.has(s.type)) return null;
  return {
    cast_chance: 0,
    ...s,
    type: s.type as MonsterSpellType,
    name: s.name ?? s.type,
  };
}

function passiveFromRaw(p: RawMonsterPassive): MonsterPassive | null {
  // v2 renamed the discriminator `type` → `effect_id` (an id into
  // effects.json). Read `effect_id` first, falling back to the legacy
  // `type` so older data still loads.
  const id = p.effect_id ?? p.type;
  if (id === "regen") {
    return {
      type: "regen",
      amount: typeof p.amount === "number" ? p.amount : 1,
    };
  }
  if (id === "fire_resistance") return { type: "fire_resistance" };
  if (id === "poison_immunity") return { type: "poison_immunity" };
  return null;
}

function onHitFromRaw(h: RawMonsterOnHit): MonsterOnHit | null {
  // v2 renamed the discriminator `type` → `effect_id` (an id into
  // effects.json). Read `effect_id` first, falling back to the legacy
  // `type` so older data still loads.
  const id = h.effect_id ?? h.type;
  if (id === "drain") {
    return {
      type: "drain",
      chance: typeof h.chance === "number" ? h.chance : 0,
      amount: typeof h.amount === "number" ? h.amount : 0,
    };
  }
  // effects.json names this effect "consumed"; the engine's internal
  // on-hit discriminator is "consume". Accept the legacy "consume" too.
  if (id === "consumed" || id === "consume") {
    return {
      type: "consume",
      chance: typeof h.chance === "number" ? h.chance : 0,
      damage_per_turn:
        typeof h.damage_per_turn === "number" ? h.damage_per_turn : 1,
      save_dc: typeof h.save_dc === "number" ? h.save_dc : 12,
    };
  }
  // Other effects.json on-hit ids (poisoned, slowed) aren't modelled by
  // the combat engine's applyOnHitEffects yet — drop them rather than
  // crash. (Tracked separately; this fn only wires up what the engine
  // can act on.)
  return null;
}

/** Resolve v2's sprite path ("monster/giant_rat.png") into a runtime
 *  URL Phaser's loader can fetch. v2 assets live under `/sprites/`. */
function resolveSpriteUrl(sprite: string | undefined): string {
  if (!sprite) return "";
  // spriteUrl handles http(s)/"/sprites/" normalisation and routes a
  // hosted module's custom uploads to the worker (stock stays on the
  // origin). Empty → "" is handled above.
  return spriteUrl(sprite);
}

let _catalog: Map<string, MonsterSpec> | null = null;

/**
 * Build a typed spec from a raw v2 monsters.json entry.
 *
 * Defaults come first so spread + JSON values override them; then a
 * second override block re-stamps validated identity, the resolved
 * sprite URL, and the discriminated-union sub-arrays whose runtime
 * shapes differ from the raw JSON. New plain-data fields can be
 * added to `MonsterSpec` + `RawMonster` + monsters.json with no
 * change to this hydrator — the spread carries them through.
 */
export function specFromRaw(raw: RawMonster): MonsterSpec | null {
  if (!raw.id || !raw.name) return null;
  return {
    // Defaults for required numeric fields when JSON omits them.
    hp: 10,
    ac: 11,
    attack_bonus: 2,
    damage_dice: 1,
    damage_sides: 6,
    damage_bonus: 0,
    move_range: 3,
    battle_scale: 1,
    post_attack_move: 0,
    ...raw,
    // Validated / computed / coerced fields re-stamped after spread.
    id: raw.id,
    name: raw.name,
    sprite: resolveSpriteUrl(raw.sprite),
    undead: !!raw.undead,
    humanoid: !!raw.humanoid,
    spells: Array.isArray(raw.abilities)
      ? raw.abilities.map(abilityLinkToSpell).filter((x): x is MonsterSpell => x !== null)
      : Array.isArray(raw.spells)
        ? raw.spells.map(spellFromRaw).filter((x): x is MonsterSpell => x !== null)
        : undefined,
    passives: Array.isArray(raw.passives)
      ? raw.passives.map(passiveFromRaw).filter((x): x is MonsterPassive => x !== null)
      : undefined,
    on_hit_effects: Array.isArray(raw.on_hit_effects)
      ? raw.on_hit_effects.map(onHitFromRaw).filter((x): x is MonsterOnHit => x !== null)
      : undefined,
  };
}

export async function loadMonsters(
  url = modulePath("monsters.json"),
): Promise<Map<string, MonsterSpec>> {
  if (_catalog) return _catalog;
  await loadMonsterAbilities();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  const raw = (await res.json()) as { monsters?: RawMonster[] };
  const m = new Map<string, MonsterSpec>();
  for (const r of raw.monsters ?? []) {
    const spec = specFromRaw(r);
    if (spec) m.set(spec.id, spec);
  }
  _catalog = m;
  return _catalog;
}

/** Test-only escape hatch. */
export function _clearMonstersCache(): void {
  _catalog = null;
}

/**
 * Build a fresh Combatant from a monster `id`. Falls back to a
 * generic stub if the id isn't in the loaded catalog so the scene
 * never crashes on missing data.
 */
export function makeMonsterByName(id: string, idSuffix = ""): Combatant {
  const spec: MonsterSpec =
    (_catalog && _catalog.get(id)) ?? {
      id,
      name: id,
      hp: 10,
      ac: 11,
      attack_bonus: 2,
      damage_dice: 1,
      damage_sides: 6,
      damage_bonus: 0,
      // No art for an id missing from the catalog — combat draws its
      // coloured placeholder square instead of borrowing a sprite.
      sprite: "",
      move_range: 3,
      battle_scale: 1,
      post_attack_move: 0,
    };
  // Roll gold per-spawn so duplicate monsters carry different purses.
  const goldMin = spec.gold_min ?? 0;
  const goldMax = spec.gold_max ?? goldMin;
  const goldReward =
    goldMax > goldMin
      ? goldMin + Math.floor(Math.random() * (goldMax - goldMin + 1))
      : goldMin;
  // When the spec carries attributes, derive the runtime dexMod from
  // them so AC + initiative read the same way they do for party
  // members. Combatant already accepts the full 5-stat block as
  // optional fields; threading them through here is what makes
  // `rollSpellSave` find a real modifier on the monster side.
  const dexMod =
    typeof spec.dexterity === "number"
      ? Math.floor((spec.dexterity - 10) / 2)
      : 0;
  return {
    id: `${spec.id}${idSuffix}`,
    monsterId: spec.id,
    name: spec.name,
    side: "enemies",
    maxHp: spec.hp,
    hp: spec.hp,
    ac: spec.ac,
    attackBonus: spec.attack_bonus,
    damage: {
      dice: spec.damage_dice,
      sides: spec.damage_sides,
      bonus: spec.damage_bonus,
    },
    dexMod,
    strength: spec.strength,
    dexterity: spec.dexterity,
    constitution: spec.constitution,
    intelligence: spec.intelligence,
    wisdom: spec.wisdom,
    // v2 doesn't model an RGB fallback; pick a neutral that reads as
    // "missing sprite" without screaming any specific creature type.
    color: [140, 140, 140],
    sprite: spec.sprite,
    baseMoveRange: spec.move_range,
    position: { col: 0, row: 0 }, // overwritten by Combat
    undead: spec.undead,
    turnResistance: spec.turn_resistance,
    xpReward: spec.xp_reward,
    goldReward,
    battleScale: spec.battle_scale,
    monsterSpells: spec.spells,
    passives: spec.passives,
    onHitEffects: spec.on_hit_effects,
    postAttackMove: spec.post_attack_move,
    humanoid: spec.humanoid,
  };
}

/** Sprites for every monster currently in the loaded catalog. */
export function loadedMonsterSprites(): string[] {
  if (!_catalog) return [];
  const set = new Set<string>();
  for (const s of _catalog.values()) if (s.sprite) set.add(s.sprite);
  return [...set];
}

export function makeSampleEncounter(): Combatant[] {
  return [
    makeMonsterByName("goblin", "-1"),
    makeMonsterByName("goblin", "-2"),
    makeMonsterByName("skeleton"),
  ];
}
