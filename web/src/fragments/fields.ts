/**
 * How a Story Detail (fragment) is edited: which fields each kind has,
 * which are dropdowns or long text, and what must be right to save.
 * Used by the record form in DM Mode → Story Board → Story Details, which is
 * the source of truth for fragments.json.
 */

import { KNOWN_TOKENS, tokenProblems } from "./fill";
import { FRAGMENT_KIND_LABELS, FRAGMENT_KINDS, FRAGMENT_STATUSES, type FragmentKind } from "./types";

type Rec = Record<string, unknown>;

/** Each kind's own fields, on top of the shared ones. */
const KIND_FIELDS: Record<FragmentKind, readonly string[]> = {
  history: ["text", "event_type", "leaves_behind"],
  plot: ["title", "text", "beats"],
  twist: ["title", "text", "changes", "fires_when"],
  npc: ["role", "text", "motive", "secret"],
  dialog: ["text", "line_type", "speaker_role", "mood"],
  lore: ["title", "text", "lore_type", "ties_to"],
  place: ["text", "place_type", "map_style"],
  name: ["text", "name_kind", "culture", "gender"],
};
const SHARED_FIELDS = ["theme", "tone", "status", "writer", "notes"] as const;

const isKind = (v: unknown): v is FragmentKind => (FRAGMENT_KINDS as readonly unknown[]).includes(v);

/** The form's fields, in order, for a detail of this kind. The id is
 *  left out: it carries no meaning and is made on create. */
export function fragmentFieldsFor(kind: unknown): string[] {
  return ["kind", ...KIND_FIELDS[isKind(kind) ? kind : "dialog"], ...SHARED_FIELDS];
}

export const FRAGMENT_LONG_FIELDS: ReadonlySet<string> = new Set([
  "text", "beats", "leaves_behind", "changes", "fires_when", "motive", "secret", "notes",
]);

export const FRAGMENT_CHOICES: Record<string, ReadonlyArray<{ value: string; label: string }>> = {
  kind: FRAGMENT_KINDS.map((k) => ({ value: k, label: FRAGMENT_KIND_LABELS[k] })),
  status: FRAGMENT_STATUSES.map((s) => ({ value: s, label: s })),
};

export const FRAGMENT_HELP: Record<string, string> = {
  text: `What the player reads. Tokens filled in play: ${KNOWN_TOKENS.map((t) => `{${t}}`).join(" ")}`,
  theme: "Any (or blank) fits every module.",
  status: "Dialog is only used when Ready. Cut takes one out of play without deleting it.",
};

/** Starting values for "+ New Story Detail". */
export const NEW_FRAGMENT: Rec = { kind: "dialog", status: "Ready" };

/** Fields whose existing values are offered as suggestions. */
const FREE_TEXT = new Set([...FRAGMENT_LONG_FIELDS, "title", "kind", "status"]);

/** Values already used for each short field, so spellings stay the same
 *  (play matches several of them, such as line_type, by text). */
export function fragmentSuggestions(records: readonly Rec[]): Record<string, string[]> {
  const sets: Record<string, Set<string>> = {};
  for (const r of records) {
    for (const [k, v] of Object.entries(r)) {
      if (k === "id" || FREE_TEXT.has(k) || typeof v !== "string" || !v.trim()) continue;
      (sets[k] ??= new Set()).add(v.trim());
    }
  }
  return Object.fromEntries(Object.entries(sets).map(([k, s]) => [k, [...s].sort()]));
}

/** Problems that would keep a detail out of play, by field. */
export function fragmentErrors(rec: Rec): Record<string, string> {
  const out: Record<string, string> = {};
  const text = typeof rec.text === "string" ? rec.text : "";
  if (!text.trim()) out.text = "Write the text the player reads.";
  for (const key of ["text", "title", "leaves_behind"]) {
    const v = rec[key];
    const bad = typeof v === "string" ? tokenProblems(v) : [];
    if (bad.length) out[key] = `Unknown token ${bad.join(", ")}. The game would skip this line.`;
  }
  return out;
}

const ID_PREFIX: Record<FragmentKind, string> = {
  history: "H", plot: "P", twist: "T", npc: "N", dialog: "D", lore: "L", place: "PL", name: "NM",
};

/** An unused id for a new detail: one past the highest of its kind. */
export function newFragmentId(kind: unknown, records: readonly Rec[]): string {
  const prefix = ID_PREFIX[isKind(kind) ? kind : "dialog"];
  const re = new RegExp(`^${prefix}(\\d+)$`);
  let max = 0;
  for (const r of records) {
    const m = re.exec(String(r.id ?? ""));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

/** The record to save: id first, only this kind's fields, blanks and
 *  another kind's leftovers dropped, unknown extras kept. */
export function cleanFragment(values: Rec, original: Rec, id: string): Rec {
  const fields = fragmentFieldsFor(values.kind);
  const known = new Set<string>([...FRAGMENT_KINDS.flatMap((k) => fragmentFieldsFor(k)), "id"]);
  const out: Rec = { id };
  for (const k of fields) {
    const v = values[k];
    const t = typeof v === "string" ? v.trim() : v;
    if (t !== "" && t !== null && t !== undefined) out[k] = t;
  }
  for (const [k, v] of Object.entries(original)) if (!known.has(k)) out[k] = v;
  return out;
}
