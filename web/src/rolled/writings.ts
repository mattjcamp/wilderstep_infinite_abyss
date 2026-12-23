/**
 * What the party reads in a rolled adventure: the library's History and
 * Lore story details as the text of books and carvings.
 *
 *   - A roll has one past: two histories of the town, told in a book in
 *     town ("A History of Stonekeep"). The writings in its dungeons are
 *     traces of that past first: lore whose "Ties to" is the event type
 *     of one of the two, with the same people and places in it.
 *   - A record of one of the story's own events (a Buried secret) says
 *     what the story already tells openly about it.
 *
 * Every token is bound once for the roll. The past keeps clear of the
 * story: {npc} is nobody living, {item} is a thing the story doesn't
 * use, {place} is a dungeon a quest sends the party to, and nothing here
 * ever names the villain's lair. A text with a token that can't be bound
 * is left out, and so is one that reads as a job nobody can do: a player
 * who follows it up would find nothing.
 */

import { bindingsFor, fillFragment, tokensIn, type Person } from "../fragments/fill";
import { BUILTIN, MONSTERS } from "../fragments/preview";
import type { Fragment } from "../fragments/types";
import type { DrawnCard, StoryAnnotations } from "../story/derive";

const lc = (s: string | undefined) => (s ?? "").trim().toLowerCase();

/** "The Night of Bells" → "the Night of Bells", for inside a sentence. */
export const midName = (name: string) => name.replace(/^The /, "the ");
/** The same for every name inside a finished sentence. */
export const lowerThe = (text: string) => text.replace(/(?<=[\p{L},;:] )The (?=\p{Lu})/gu, "the ");

export interface WritingsInput {
  fragments: readonly Fragment[];
  story: Pick<StoryAnnotations, "cards" | "strings">;
  town: string;
  villain?: string;
  /** Dungeons in the adventure. The lair's name is never written;
   *  `quest` = a quest sends the party there. */
  dungeons: ReadonlyArray<{ id: string; name: string; style: string; lair: boolean; quest: boolean }>;
  /** Every name the story uses. */
  taken: ReadonlySet<string>;
  labelOf: (id: string) => string | undefined;
  rand: () => number;
}

export interface Writing {
  title: string;
  paragraphs: string[];
  /** The detail's Lore type ("Letter"), as the reader's tag. */
  type: string;
  /** Cut into stone, or on paper. */
  on: "stone" | "book";
}

export interface Writings {
  /** The town's own history. Null when the library has none that fits. */
  history: string[] | null;
  /** Up to `each` writings per dungeon, by dungeon id. */
  inDungeons: Record<string, Writing[]>;
  /** The text of a record that tells of a story card. */
  accountOf: (cardId: string) => string[];
}

export function writeWritings(w: WritingsInput, each = 2): Writings {
  const { rand, story } = w;
  const pick = <T,>(xs: readonly T[]): T | undefined => xs[Math.floor(rand() * xs.length)];
  const shuffled = <T,>(xs: readonly T[]): T[] => xs.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  const ready = w.fragments.filter((f) => (f.status ?? "Ready") === "Ready");
  const taken = new Set([...w.taken].map(lc));
  const unused = (kind: string) => ready.filter((f) => f.kind === "name" && lc(f.name_kind) === kind && !taken.has(lc(f.text)));

  // ── The past, bound once ──────────────────────────────────────────
  const told = story.strings.filter((s) => !s.hidden);
  const secret = new Set(story.strings.filter((s) => s.hidden).flatMap((s) => [s.from, s.to]));
  const open = (kind: DrawnCard["kind"]) => story.cards.filter((c) => c.kind === kind && !secret.has(c.id)).map((c) => midName(c.label));
  const person = pick(unused("person").flatMap((f): Person[] => (lc(f.gender) === "male" || lc(f.gender) === "female" ? [{ name: f.text, gender: lc(f.gender) as "male" | "female" }] : [])));
  const [monster, monsters] = pick(MONSTERS)!;
  const tokens: Record<string, string> = {
    town: w.town, monster, monsters,
    years: pick(BUILTIN.years)!,
    // A power or a band the story already has is the one in its past.
    god: pick(open("power")) ?? "the Deep Ones",
  };
  const bind = (key: string, value: string | undefined) => { if (value) tokens[key] = midName(value); };
  bind("villain", w.villain);
  bind("place", pick(w.dungeons.filter((d) => !d.lair && d.quest))?.name);
  bind("faction", pick(open("faction")) ?? pick(unused("faction"))?.text);
  bind("disaster", pick(open("event")) ?? pick(unused("event"))?.text);
  bind("item", pick(unused("item"))?.text);
  const fill = (text: string, over: Record<string, string> = {}): string | null => {
    const r = fillFragment(text, bindingsFor({ tokens: { ...tokens, ...over }, npc: person }));
    return r.ok ? r.text : null;
  };

  // One theme for the roll, as common as its histories are.
  const histories = ready.filter((f) => f.kind === "history");
  // A notice asking after a missing person is a quest the game doesn't have.
  const lores = ready.filter((f) => f.kind === "lore" && !(lc(f.lore_type) === "notice" && tokensIn(f.text).some((t) => t.startsWith("npc"))));
  const isAny = (f: Fragment) => !lc(f.theme) || lc(f.theme) === "any";
  const theme = lc(pick(histories.filter((f) => !isAny(f)))?.theme);
  const fits = (f: Fragment, t = theme) => isAny(f) || lc(f.theme) === t;
  const used = new Set<string>();

  // ── Records of the story's own events ─────────────────────────────
  // Before the history, so the two never tell the same thing.
  const lairs = new Set(w.dungeons.filter((d) => d.lair).map((d) => `dungeon:${d.id}`));
  const accounts = new Map<string, string[]>();
  const accountOf = (cardId: string): string[] => {
    const had = accounts.get(cardId);
    if (had) return had;
    const card = story.cards.find((c) => c.id === cardId);
    const label = card?.label ?? w.labelOf(cardId) ?? "those days";
    const facts: string[] = [];
    const say = (id: string, line: (name: string) => string) => {
      const name = lairs.has(id) ? undefined : w.labelOf(id);
      if (name) facts.push(line(midName(name)));
    };
    for (const s of told) {
      const rel = lc(s.rel);
      if (s.to === cardId && rel === "caused") {
        say(s.from, (n) => (story.cards.some((c) => c.id === s.from && c.kind === "event") ? `It began with ${n}.` : `It was the work of ${n}.`));
      } else if (s.from === cardId) {
        const thing = story.cards.some((c) => c.id === s.to && c.kind === "item");
        if (rel === "took") say(s.to, (n) => (thing ? `It was then that ${n} was lost.` : `It was then that ${n} went missing.`));
        else if (rel === "took from") say(s.to, (n) => (s.to.startsWith("dungeon:") ? `Little was left of ${n} afterwards.` : `${n} lost more than most.`));
        else if (rel === "caused") say(s.to, (n) => `After it came ${n}.`);
      }
    }
    const capped = facts.map((f) => f.charAt(0).toUpperCase() + f.slice(1));
    const about = `This is a true record of ${midName(label)}, set down so that it cannot be denied.`;
    const out = [[about, ...capped].join(" ")];
    // What people did about it, from a detail written about a disaster.
    if (card?.kind === "event") {
      const after = shuffled([...histories, ...lores]).find((f) => !used.has(f.id) && tokensIn(f.text).includes("disaster") && fill(f.text));
      const text = after ? fill(after.text, { disaster: midName(label) }) : null;
      if (after && text) {
        used.add(after.id);
        out.push(after.kind === "lore" ? `A letter is pinned to the last page. “${text}”` : text);
      }
    }
    accounts.set(cardId, out);
    return out;
  };
  for (const s of told) if (s.from.startsWith("lore:") && lc(s.rel) === "tells of") accountOf(s.to);

  // ── Two histories of the town ─────────────────────────────────────
  // Different events, and no one person, place or thing in both: the
  // two would tell different stories about it.
  const ALONE = ["npc", "place", "item", "years", "villain", "disaster"];
  const alone = (f: Fragment) => new Set(tokensIn(f.text).map((t) => t.split(".")[0]).filter((t) => ALONE.includes(t)));
  const candidates = shuffled(histories.filter((f) => fits(f) && !used.has(f.id) && fill(f.text)));
  // The first is about the town itself when one fits.
  const first = candidates.find((f) => tokensIn(f.text).includes("town")) ?? candidates[0];
  const second = first && candidates.find((f) => f !== first && lc(f.event_type) !== lc(first.event_type) && ![...alone(f)].some((t) => alone(first).has(t)));
  const past = [first, second].filter((f): f is Fragment => !!f);
  for (const f of past) used.add(f.id);
  const events = new Set(past.map((f) => lc(f.event_type)));
  const history = past.length ? past.map((f) => fill(f.text)!) : null;

  // ── Traces of it in the dungeons ──────────────────────────────────
  const inDungeons: Record<string, Writing[]> = {};
  const write = (f: Fragment, over?: Record<string, string>): Writing | null => {
    const text = fill(f.text, over);
    if (!text) return null;
    used.add(f.id);
    const type = f.lore_type?.trim() || "Writing";
    return {
      title: f.title?.trim() || type, type,
      paragraphs: [text],
      on: lc(type) === "inscription" ? "stone" : "book",
    };
  };
  for (const d of w.dungeons) inDungeons[d.id] = [];
  // The story's stolen thing leaves its mark on the place it came from.
  for (const d of w.dungeons) {
    const theft = told.filter((s) => lc(s.rel) === "took from" && s.to === `dungeon:${d.id}`).map((s) => s.from);
    const lost = told.find((s) => theft.includes(s.from) && lc(s.rel) === "took" && story.cards.some((c) => c.id === s.to && c.kind === "item"));
    const item = lost && w.labelOf(lost.to);
    const mark = item && lores.find((f) => !used.has(f.id) && lc(f.ties_to) === "theft" && tokensIn(f.text).includes("item"));
    const made = mark ? write(mark, { item: midName(item) }) : null;
    if (made) inDungeons[d.id].push(made);
  }
  // Round by round, so a thin theme still gives every dungeon something.
  const order = shuffled(lores);
  for (let round = 0; round < each; round++) {
    for (const d of w.dungeons) {
      if (inDungeons[d.id].length > round) continue;
      const look = d.style === "deep_ones_hall" ? "deep ones" : theme;
      const able = order.filter((f) => !used.has(f.id) && fits(f, look) && fill(f.text));
      // Every dungeon has something to read, in another theme if need be.
      const next = able.find((f) => events.has(lc(f.ties_to))) ?? able[0] ?? (round ? undefined : order.find((f) => !used.has(f.id) && fill(f.text)));
      const made = next ? write(next) : null;
      if (made) inDungeons[d.id].push(made);
    }
  }
  return { history, inDungeons, accountOf };
}
