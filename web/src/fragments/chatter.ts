/**
 * Rolled NPC chatter: picks a few Ready dialog fragments that suit the
 * module's themes and the speaker's role, fills their tokens, and
 * returns them as ordinary dialog lines for the NPC dialog overlay.
 *
 * Deterministic for a given seed (save + NPC), so a villager says the
 * same things for the rest of a playthrough and something different in
 * the next one.
 */

import { mulberry32, type RNG } from "@/battle/rng";
import { bindingsFor, fillFragment, type FillContext, type Person } from "./fill";
import { tagMatches, type Fragment } from "./types";

export interface ChatterLine {
  id: string;
  text: string;
}

export interface ChatterOptions {
  fragments: readonly Fragment[];
  /** Module themes, e.g. ["Deep Ones"]. "Any"-themed lines always fit. */
  themes: readonly string[];
  /** The speaker's roles (sprite role, tags), e.g. ["Fisher"]. */
  roles: readonly string[];
  /** How many Rumor/Chat lines to roll. */
  count: number;
  /** Stable seed, e.g. `${saveId}:${npcId}`. */
  seed: string;
  /** Module tokens and the party leader. `npc` is chosen from `subjects`. */
  ctx: Omit<FillContext, "npc">;
  /** People the speaker might talk about ({npc}); one is picked. */
  subjects?: readonly Person[];
  /** Put one Greeting first (for NPCs with no authored lines). */
  greeting?: boolean;
  /** Statuses allowed. Default: Ready only. */
  statuses?: readonly string[];
}

const BODY_TYPES = ["rumor", "chat"];

/** FNV-1a — string seed to a 32-bit number for mulberry32. */
export function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function shuffled<T>(items: readonly T[], rng: RNG): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Dialog fragments this speaker could say (before token filling). */
export function eligibleDialog(
  fragments: readonly Fragment[],
  themes: readonly string[],
  roles: readonly string[],
  statuses: readonly string[] = ["Ready"],
): Fragment[] {
  return fragments.filter(
    (f) =>
      f.kind === "dialog" &&
      statuses.includes(f.status ?? "Draft") &&
      tagMatches(f.theme, themes) &&
      tagMatches(f.speaker_role, roles) &&
      // Hostile lines need a reason to be hostile; plain chatter
      // shouldn't snap at the party out of nowhere.
      (f.mood ?? "").toLowerCase() !== "hostile",
  );
}

export function rollChatter(opts: ChatterOptions): ChatterLine[] {
  if (opts.count <= 0 && !opts.greeting) return [];
  const rng = mulberry32(hashSeed(opts.seed));
  const subjects = opts.subjects ?? [];
  const npc = subjects.length
    ? subjects[Math.floor(rng() * subjects.length)]
    : undefined;
  const bindings = bindingsFor({ ...opts.ctx, npc });
  const pool = shuffled(
    eligibleDialog(opts.fragments, opts.themes, opts.roles, opts.statuses),
    rng,
  );

  const take = (types: string[], n: number): ChatterLine[] => {
    const out: ChatterLine[] = [];
    const seenText = new Set<string>();
    for (const f of pool) {
      if (out.length >= n) break;
      if (!types.includes((f.line_type ?? "").toLowerCase())) continue;
      const r = fillFragment(f.text, bindings);
      if (!r.ok || seenText.has(r.text)) continue;
      seenText.add(r.text);
      out.push({ id: `rolled_${f.id}`, text: r.text });
    }
    return out;
  };

  return [
    ...(opts.greeting ? take(["greeting"], 1) : []),
    ...take(BODY_TYPES, Math.max(0, opts.count)),
  ];
}
