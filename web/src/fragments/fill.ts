/**
 * Token filling for fragment text: "{npc} hasn't paid {npc.his} tab"
 * → "Tobin hasn't paid his tab". The rules match the sheet's Tokens tab:
 *
 *   - Name-like values already carry "the" where they need it
 *     ({place} = "the Drowned Chapel"), so nothing is added.
 *   - A value that lands at the start of a sentence is capitalized
 *     ("{god} sent…" → "The Deep Ones sent…").
 *   - {a_monster} picks "a" or "an" from {monster}.
 *   - {npc.he}/{npc.him}/{npc.his} need the subject's gender; with no
 *     gender they stay unbound rather than guessing "they", which
 *     breaks verb agreement ("they hasn't").
 *
 * A line with any unbound token is rejected, never shown half-filled:
 * the caller simply picks another line.
 */

export const KNOWN_TOKENS = [
  "town",
  "place",
  "faction",
  "god",
  "disaster",
  "villain",
  "item",
  "monster",
  "monsters",
  "a_monster",
  "npc",
  "npc.he",
  "npc.him",
  "npc.his",
  "hero",
  "years",
] as const;

/** Tokens a module sets once in `settings.fragments.tokens`. The rest
 *  come from the situation (who is speaking about whom, the party). */
export const MODULE_TOKENS = [
  "town",
  "place",
  "faction",
  "god",
  "disaster",
  "villain",
  "item",
  "monster",
  "monsters",
  "years",
] as const;

const TOKEN_RE = /\{([a-z_]+(?:\.[a-z]+)?)\}/g;

/** Every token in the text, in order, without braces (duplicates kept). */
export function tokensIn(text: string): string[] {
  return Array.from(text.matchAll(TOKEN_RE), (m) => m[1]);
}

/** Brace-wrapped words that aren't known tokens, plus tokens written
 *  with the wrong case or brackets ({Town}, [town]) — the authoring
 *  mistakes the editor preview flags. */
export function tokenProblems(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
    const t = m[1];
    if (!(KNOWN_TOKENS as readonly string[]).includes(t)) out.push(`{${t}}`);
  }
  for (const m of text.matchAll(/\[([a-z_.]+)\]/gi)) {
    if ((KNOWN_TOKENS as readonly string[]).includes(m[1].toLowerCase())) {
      out.push(`[${m[1]}]`);
    }
  }
  return out;
}

export interface Person {
  name: string;
  gender?: "male" | "female";
}

export interface FillContext {
  /** Module-level values ({town}, {god}, {monster}…). */
  tokens?: Record<string, string>;
  /** Who {npc} refers to. */
  npc?: Person;
  /** The party leader's name for {hero}. */
  hero?: string;
}

const PRONOUNS = {
  male: { he: "he", him: "him", his: "his" },
  female: { he: "she", him: "her", his: "her" },
} as const;

/** Flatten a context into token → value. Blank values are left out. */
export function bindingsFor(ctx: FillContext): Record<string, string> {
  const b: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx.tokens ?? {})) {
    if (typeof v === "string" && v.trim()) b[k] = v.trim();
  }
  if (b.monster && !b.a_monster) {
    b.a_monster = `${/^[aeiou]/i.test(b.monster) ? "an" : "a"} ${b.monster}`;
  }
  if (ctx.npc?.name) {
    b.npc = ctx.npc.name;
    if (ctx.npc.gender) {
      const p = PRONOUNS[ctx.npc.gender];
      b["npc.he"] = p.he;
      b["npc.him"] = p.him;
      b["npc.his"] = p.his;
    }
  }
  if (ctx.hero) b.hero = ctx.hero;
  return b;
}

export type FillResult =
  | { ok: true; text: string }
  | { ok: false; missing: string[] };

/** Start of the text or of a sentence, optionally inside an opening quote. */
const SENTENCE_START = /(^|[.!?]["'”’)]?\s+)["'“‘(]?$/;

export function fillFragment(
  text: string,
  bindings: Record<string, string>,
): FillResult {
  const missing = tokensIn(text).filter((t) => !(t in bindings));
  if (missing.length > 0) {
    return { ok: false, missing: Array.from(new Set(missing)) };
  }
  const filled = text.replace(TOKEN_RE, (_m, token: string, offset: number) => {
    const value = bindings[token];
    return SENTENCE_START.test(text.slice(0, offset))
      ? value.charAt(0).toUpperCase() + value.slice(1)
      : value;
  });
  return { ok: true, text: filled };
}
