/**
 * Editor preview fills: shows how a fragment reads with several
 * different token values, so awkward lines show up while writing.
 *
 * Module tokens that are set (settings.fragments.tokens) are always
 * used as-is. Unset ones get a sample — from the library's own Names
 * where possible, else a small built-in list — and are reported so the
 * preview can say "sample" and warn that play would skip the line.
 */

import type { RNG } from "@/battle/rng";
import { bindingsFor, fillFragment, MODULE_TOKENS, tokensIn, type Person } from "./fill";
import type { Fragment } from "./types";

export const BUILTIN: Record<string, string[]> = {
  town: ["Hallowmere", "Saltmere", "Greywater Hollow"],
  place: ["the Drowned Chapel", "the Salt Caves", "the old lighthouse"],
  faction: ["the Tidebound", "the Lantern Watch", "the Pale Brotherhood"],
  god: ["the Deep Ones", "the Varn", "the Lost Gods"],
  disaster: ["the Black Tide", "the Long Winter", "the Burning"],
  villain: ["Abbot Morrow", "the Pale Witch", "Captain Varga"],
  item: ["the Pearl Reliquary", "the Crown of Salt", "the Drowned Bell"],
  years: ["forty years", "seven years", "a hundred years"],
};
export const MONSTERS: Array<[string, string]> = [
  ["ghoul", "ghouls"],
  ["owlbear", "owlbears"],
  ["wolf", "wolves"],
  ["drowned one", "drowned ones"],
];
export const PEOPLE: Person[] = [
  { name: "Wenna", gender: "female" },
  { name: "Tobin", gender: "male" },
  { name: "Maren", gender: "female" },
  { name: "Corrin", gender: "male" },
];
export const HEROES = ["Aldric", "Mira", "Bran"];

const pick = <T>(xs: readonly T[], rng: RNG): T => xs[Math.floor(rng() * xs.length)];

/** Sample pools from the library's Names (Person/Place/Faction). */
export function namePools(fragments: readonly Fragment[]) {
  const names = fragments.filter((f) => f.kind === "name" && f.status !== "Cut");
  const people: Person[] = names
    .filter((n) => (n.name_kind ?? "").toLowerCase() === "person")
    .flatMap((n) => {
      const g = (n.gender ?? "").toLowerCase();
      return g === "male" || g === "female" ? [{ name: n.text, gender: g }] : [];
    });
  const places = names.filter((n) => (n.name_kind ?? "").toLowerCase() === "place").map((n) => n.text);
  const factions = names.filter((n) => (n.name_kind ?? "").toLowerCase() === "faction").map((n) => n.text);
  return { people, places, factions };
}

export interface PreviewFill {
  text: string;
  /** Module tokens this fill had to sample because the module doesn't set them. */
  sampled: string[];
}

export function previewFills(
  fragment: Fragment,
  library: readonly Fragment[],
  moduleTokens: Record<string, string>,
  rng: RNG,
  count = 5,
): PreviewFill[] {
  const pools = namePools(library);
  const used = new Set(tokensIn(fragment.text));
  const out: PreviewFill[] = [];
  const seen = new Set<string>();
  for (let attempt = 0; attempt < count * 4 && out.length < count; attempt++) {
    const tokens: Record<string, string> = { ...moduleTokens };
    const sampled: string[] = [];
    for (const t of MODULE_TOKENS) {
      if (tokens[t]) continue;
      if (t === "monster" || t === "monsters") continue;
      const pool =
        t === "place" && pools.places.length ? pools.places
        : t === "faction" && pools.factions.length ? pools.factions
        : BUILTIN[t];
      if (pool) tokens[t] = pick(pool, rng);
      if (used.has(t)) sampled.push(t);
    }
    if (!tokens.monster || !tokens.monsters) {
      const [one, many] = pick(MONSTERS, rng);
      tokens.monster = tokens.monster || one;
      tokens.monsters = tokens.monsters || many;
      for (const t of ["monster", "monsters", "a_monster"]) if (used.has(t)) sampled.push(t);
    }
    const npc = pick(pools.people.length ? pools.people : PEOPLE, rng);
    const r = fillFragment(fragment.text, bindingsFor({ tokens, npc, hero: pick(HEROES, rng) }));
    if (!r.ok || seen.has(r.text)) continue;
    seen.add(r.text);
    out.push({ text: r.text, sampled });
  }
  return out;
}

/** Module tokens the line uses that this module doesn't set — play
 *  would skip the line until they're set. */
export function unsetModuleTokens(fragment: Fragment, moduleTokens: Record<string, string>): string[] {
  const used = new Set(tokensIn(fragment.text));
  if (used.has("a_monster")) used.add("monster");
  return MODULE_TOKENS.filter((t) => used.has(t) && !moduleTokens[t]);
}
