/**
 * Fragment library — the short, hand-written pieces (history events,
 * plot shapes, twists, NPC types, dialog lines, lore, place notes and
 * names) that the roguelike generator combines. Authored in the
 * "Wilderstep Fragment Library" spreadsheet and brought into a module
 * with `npm run import-fragments` (scripts/import-fragments.mjs), which
 * writes `fragments.json`. Records merge by id across the module
 * extends chain like every other model, so a library module can carry
 * a shared fragment set and a child module can add or override lines.
 *
 * One flat record shape serves every kind: `text` is always the
 * player-facing text (the line, the hook, the reveal, the intro line,
 * the description, the name) and the optional fields carry each
 * spreadsheet tab's extra columns.
 */

export const FRAGMENT_KINDS = [
  "history",
  "plot",
  "twist",
  "npc",
  "dialog",
  "lore",
  "place",
  "name",
] as const;
export type FragmentKind = (typeof FRAGMENT_KINDS)[number];

export const FRAGMENT_KIND_LABELS: Record<FragmentKind, string> = {
  history: "History Events",
  plot: "Plot Shapes",
  twist: "Twists",
  npc: "NPCs",
  dialog: "Dialog",
  lore: "Lore",
  place: "Places",
  name: "Names",
};

/** Review state from the sheet's Status column. Play only uses
 *  "Ready" fragments; the editor preview shows them all. */
export const FRAGMENT_STATUSES = ["Draft", "Needs edit", "Ready", "Cut"] as const;

export interface Fragment {
  id: string;
  kind: FragmentKind;
  /** Player-facing text, with {tokens}. */
  text: string;
  theme?: string;
  tone?: string;
  status?: string;
  writer?: string;
  notes?: string;
  /** Plot name, twist name or lore title. */
  title?: string;
  // dialog
  line_type?: string;
  speaker_role?: string;
  mood?: string;
  // history
  event_type?: string;
  leaves_behind?: string;
  // plot
  beats?: string;
  // twist
  changes?: string;
  fires_when?: string;
  // npc
  role?: string;
  motive?: string;
  secret?: string;
  // lore
  lore_type?: string;
  ties_to?: string;
  // place
  place_type?: string;
  map_style?: string;
  // name
  name_kind?: string;
  culture?: string;
  gender?: string;
}

/** Tolerant reader for a fragments.json collection (after merge). */
export function normalizeFragments(value: unknown): Fragment[] {
  if (!Array.isArray(value)) return [];
  const out: Fragment[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.text !== "string") continue;
    if (!(FRAGMENT_KINDS as readonly string[]).includes(String(r.kind))) continue;
    if (!r.text.trim()) continue;
    out.push(r as unknown as Fragment);
  }
  return out;
}

/** Case-insensitive "matches one of these, or is Any / blank". */
export function tagMatches(value: string | undefined, wanted: readonly string[]): boolean {
  const v = (value ?? "").trim().toLowerCase();
  if (!v || v === "any") return true;
  return wanted.some((w) => w.trim().toLowerCase() === v);
}
