/**
 * Mentions for the Story Board: connections the module's own writing
 * makes but no string shows yet. The board draws them as faint strings
 * and asks the writer to name each (fears, serves, tells of…).
 *
 * Scans the prose the game carries — lore paragraphs, NPC dialog and
 * histories, quest descriptions and quest-giver lines, item and
 * encounter descriptions, drawn-card notes — for the names of other
 * cards on the board. Each mention between two cards that no string
 * (from the data or drawn) already joins becomes a mention, until the
 * writer names it (a drawn string) or dismisses it as a false match.
 * Plain name matching, no guessing: the writer decides what it means.
 */

import { TELLS_OF, type StoryAnnotations, type StoryGraph, type StoryInput, type StoryNode } from "./derive";

/** The placeholder relation of a mention nobody has named yet. */
export const MENTIONS = "mentions";

export interface StorySuggestion {
  /** `${from}>${to}` — also the key stored when dismissed. */
  id: string;
  from: string;
  to: string;
  /** Proposed relation: "tells of" for a drawn card, else "mentions". */
  rel: string;
  /** Where the mention is, e.g. "Gareth's start dialog". */
  where: string;
  /** A short excerpt around the mention. */
  quote: string;
}

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Rec[]) : []);

/** Lowercase words only, with possessives dropped ("Orc King's" → "orc
 *  king", "Deep Ones'" → "deep ones"), plus a map from each normalized
 *  character back to its index in the original. */
export function normalize(text: string): { norm: string; index: number[] } {
  let norm = "";
  const index: number[] = [];
  let space = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" || ch === "’") {
      if (/s/i.test(text[i + 1] ?? "") && !/[a-z0-9]/i.test(text[i + 2] ?? "")) i++;
      continue;
    }
    if (/[a-z0-9]/i.test(ch)) {
      norm += ch.toLowerCase();
      index.push(i);
      space = false;
    } else if (!space) {
      norm += " ";
      index.push(i);
      space = true;
    }
  }
  return { norm: norm.trimEnd(), index };
}

/** The forms a card's name is matched by: its label without a leading
 *  "the". Too-short or generic names are skipped. */
function nameOf(n: StoryNode): string | null {
  const name = normalize(n.label).norm.replace(/^the /, "");
  if (name.length < 4) return null;
  return name;
}

/** Kinds preferred when two cards share a name (the quest "The Crystal
 *  Skull" and the item "Crystal Skull": prose means the item). */
const PREFER: StoryNode["kind"][] = ["event", "secret", "faction", "power", "item", "creature", "person", "dungeon", "place", "lore", "board", "quest"];

interface Text {
  from: string;
  where: string;
  text: string;
}

function textsOf(input: StoryInput, drawn: StoryAnnotations): Text[] {
  const out: Text[] = [];
  const add = (from: string, where: string, text: unknown) => {
    if (str(text)) out.push({ from, where, text: str(text) });
  };
  for (const l of input.lore) {
    const id = str(l.id);
    for (const p of Array.isArray(l.paragraphs) ? l.paragraphs : []) add(`lore:${id}`, `${str(l.name) || id} (lore)`, p);
  }
  for (const n of input.npcs) {
    const id = str(n.id);
    const name = str(n.name) || id;
    for (const d of arr(n.dialogs)) add(`npc:${id}`, `${name}'s dialog${str(d.title) ? ` "${str(d.title)}"` : ""}`, d.text);
    add(`npc:${id}`, `${name}'s history`, n.personal_history);
  }
  for (const q of input.quests) {
    const id = str(q.id);
    const name = str(q.name) || id;
    add(`quest:${id}`, `${name} (quest description)`, q.description);
    for (const s of arr(q.steps)) add(`quest:${id}`, `${name}: step "${str(s.name) || str(s.kind)}"`, s.description);
    const g = (q.quest_giver ?? null) as Rec | null;
    if (g) {
      const who = str(g.npc_name) || "giver";
      add(`giver:${id}`, `${who}'s start dialog (${name})`, g.start_dialog);
      add(`giver:${id}`, `${who}'s end dialog (${name})`, g.end_dialog);
    }
  }
  for (const it of input.items) add(`item:${str(it.id)}`, `${str(it.name) || str(it.id)} (item)`, it.description);
  for (const e of input.encounters) add(`enc:${str(e.id)}`, `${str(e.name) || str(e.id)} (encounter)`, e.description);
  for (const c of drawn.cards) add(c.id, `${c.label} (card note)`, c.note);
  return out;
}

function excerpt(text: string, start: number, end: number): string {
  const a = Math.max(0, start - 45);
  const b = Math.min(text.length, end + 45);
  return `${a > 0 ? "…" : ""}${text.slice(a, b).trim()}${b < text.length ? "…" : ""}`;
}

/** A place where one card's writing names another card. */
export interface Mention {
  from: string;
  to: string;
  where: string;
  quote: string;
}

/** Every pair of cards where the first one's writing names the second
 *  (first occurrence each), whether or not a string joins them yet.
 *  The Story Board's mentions and the writing prompts' "already
 *  written" both come from this. */
export function findMentions(input: StoryInput, graph: StoryGraph, drawn: StoryAnnotations): Mention[] {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  // Name → the card it means (one card per name, by kind preference).
  const byName = new Map<string, StoryNode>();
  for (const n of graph.nodes) {
    if (n.kind === "board" || n.id === "dungeon:*" || n.flags.includes("missing") || n.flags.includes("animal")) continue;
    const name = nameOf(n);
    if (!name) continue;
    const had = byName.get(name);
    if (!had || PREFER.indexOf(n.kind) < PREFER.indexOf(had.kind)) byName.set(name, n);
  }
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);

  const out = new Map<string, Mention>();
  for (const t of textsOf(input, drawn)) {
    const src = nodes.get(t.from);
    if (!src) continue; // not on the board (unplaced lore, unused item…)
    const { norm, index } = normalize(t.text);
    const padded = ` ${norm} `;
    const taken: [number, number][] = [];
    for (const name of names) {
      let at = padded.indexOf(` ${name} `);
      while (at !== -1) {
        const s = at;
        const e = at + name.length;
        const overlaps = taken.some(([a, b]) => s < b && e > a);
        // A one-word name ("Traveler", "Goblins") counts only written as
        // a name, capitalized: "a fellow traveler" isn't the Traveler.
        const oneWord = !name.includes(" ");
        const capital = /[A-Z]/.test(t.text[index[s] ?? 0] ?? "");
        if (!overlaps && (!oneWord || capital)) {
          taken.push([s, e]);
          const target = byName.get(name) as StoryNode;
          const key = `${src.id}>${target.id}`;
          if (target.id !== src.id && !out.has(key)) {
            const start = index[s] ?? 0;
            const end = (index[e - 1] ?? start) + 1;
            out.set(key, { from: src.id, to: target.id, where: t.where, quote: excerpt(t.text, start, end) });
          }
        }
        at = padded.indexOf(` ${name} `, at + 1);
      }
    }
  }
  return [...out.values()];
}

export function suggestStrings(input: StoryInput, graph: StoryGraph, drawn: StoryAnnotations): StorySuggestion[] {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const joined = new Set<string>();
  for (const e of graph.edges) {
    // A drawn string still saying only "mentions" (accepted before
    // mentions could be named) is still unnamed: keep offering it.
    if (e.drawn && e.rel === MENTIONS) continue;
    joined.add(`${e.from}|${e.to}`);
    joined.add(`${e.to}|${e.from}`);
  }
  const dismissed = new Set(drawn.dismissed ?? []);
  return findMentions(input, graph, drawn).flatMap((m): StorySuggestion[] => {
    const id = `${m.from}>${m.to}`;
    if (joined.has(`${m.from}|${m.to}`) || dismissed.has(id)) return [];
    const target = nodes.get(m.to) as StoryNode;
    return [{ id, ...m, rel: target.flags.includes("drawn") ? TELLS_OF : MENTIONS }];
  });
}
