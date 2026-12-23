/**
 * Rule Board core (world_grammar.md, build step 4). A rule is a story
 * pattern (patterns.json) seen as two small boards:
 *
 *   Looks for — the role the rule starts from and its "fits when" checks
 *   Adds      — the other roles and the strings the rule draws
 *
 * The Story Situations screen is the source of truth: the board edits a
 * working copy and publishes it to patterns.json (see patternFile.ts).
 * The text view is one row of cells (the old Patterns tab's columns),
 * read with the sheet parser (scripts/lib/patternSheet.mjs), so the
 * text and the boards always agree.
 *
 * Pure.
 */

import { CATEGORIES, CHECKS, FRAGMENT_KINDS, OBJECTIVES, OPENINGS, patternsFromSheets, PATTERNS_TAB, payoffText, revealText, ROLE_KINDS, SETS } from "../../scripts/lib/patternSheet.mjs";
import type { StoryGraph, StoryInput } from "./derive";
import { ideasFor, MAIN_QUEST, normalizePatterns, withPayoffAdds, type StoryPattern } from "./ideas";

export const RULE_ROLE_KINDS = ROLE_KINDS as string[];
/** Checks a rule can look for; `true` = takes an argument ("has fears"). */
export const RULE_CHECKS = CHECKS as Record<string, boolean>;
export const RULE_SETS = SETS as string[];
export const RULE_FRAGMENT_KINDS = FRAGMENT_KINDS as string[];
export const RULE_CATEGORIES = CATEGORIES as string[];
export const RULE_OPENINGS = OPENINGS as string[];
/** Payoff objectives: what the player does to the target role. */
export const RULE_OBJECTIVES = Object.keys(OBJECTIVES) as Array<"meet" | "rescue" | "defeat">;

/** The Patterns tab's columns, in the sheet's order. */
export const SHEET_COLUMNS = [
  "ID", "Name", "Category", "Description", "Shape", "Roles", "Starts from", "Fits when", "Adds", "Payoff", "Reveal", "Openings", "Stakes", "Prompts", "Fragments", "Theme", "Tone", "Writer", "Status", "Notes",
] as const;
export type SheetColumn = (typeof SHEET_COLUMNS)[number];
export type SheetRow = Record<SheetColumn, string>;

/** A pattern as it was imported may carry a description, tone and notes too. */
type Rule = StoryPattern & { description?: string; tone?: string; writer?: string; notes?: string };

/** The sheet row a pattern came from (or would come from). */
export function ruleToRow(p: Rule): SheetRow {
  return {
    ID: p.id,
    Name: p.name,
    Category: p.category ?? "",
    Description: p.description ?? "",
    Shape: p.shape,
    Roles: p.roles.map((r) => `${r.name}: ${r.kinds.join(", ")}`).join("; "),
    "Starts from": p.starts_from,
    "Fits when": p.fits_when.map((c) => (c.arg ? `${c.check} ${c.arg}` : c.check)).join("; "),
    Adds: p.adds.map((a) => ("set" in a ? `set: ${a.set}` : `${a.from} ${a.rel} ${a.to}`)).join("; "),
    Payoff: payoffText(p.payoff ?? null),
    Reveal: revealText(p.reveal ?? null),
    Openings: (p.openings ?? []).join("; "),
    Stakes: p.stakes ?? "",
    Prompts: Object.entries(p.prompts).map(([k, v]) => `${k}: ${v}`).join("; "),
    Fragments: p.fragments.map((f) => `${f.role}: ${f.kind}${f.type ? ` ${f.type}` : ""}`).join("; "),
    Theme: p.theme ?? "",
    Tone: p.tone ?? "",
    Writer: p.writer ?? "",
    Status: p.status ?? "",
    Notes: p.notes ?? "",
  };
}

/** The imported patterns as rules, keeping the cells the game doesn't
 *  use (tone, writer, notes) so a copied row doesn't blank them. */
export function importedRules(raw: unknown): Rule[] {
  const rules = normalizePatterns(raw, { payoff: false }) as Rule[];
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? (raw as { patterns?: unknown }).patterns : null;
  const byId = new Map<string, Record<string, unknown>>();
  for (const x of Array.isArray(list) ? list : []) {
    if (x && typeof x === "object") byId.set(String((x as Record<string, unknown>).id ?? "").trim(), x as Record<string, unknown>);
  }
  for (const r of rules) {
    const src = byId.get(r.id);
    if (!src) continue;
    for (const k of ["description", "tone", "writer", "notes"] as const) {
      const v = src[k];
      if (typeof v === "string" && v.trim()) r[k] = v.trim();
    }
  }
  return rules;
}

/** True when a working row says the same as the imported rule — the
 *  edits have reached the sheet (or were undone by hand). Compared after
 *  reading both the same way, so spacing and order of writing don't matter. */
export function sameAsImported(row: SheetRow, imported: Rule): boolean {
  const { rule } = rowToRule(row);
  return !!rule && rowToTsv(ruleToRow(rule)) === rowToTsv(ruleToRow(imported));
}

/** Read a row with the importer's parser: the rule and its warnings. */
export function rowToRule(row: SheetRow): { rule: Rule | null; warnings: string[] } {
  const r = parseRow(row);
  const raw = r.patterns[0] as Record<string, unknown> | undefined;
  const warnings = (r.warnings as string[]).map((w) => w.replace(/^Patterns row 2 \([^)]*\): |^Patterns row 2: /, ""));
  if (!raw) return { rule: null, warnings: warnings.length ? warnings : ["Give the rule a name or a shape."] };
  const [rule] = normalizePatterns([{ ...raw, status: raw.status === "Cut" ? "" : raw.status }], { payoff: false }) as Rule[];
  for (const k of ["description", "tone", "writer", "notes"] as const) if (typeof raw[k] === "string") rule[k] = raw[k] as string;
  if (raw.status === "Cut" || String(raw.status ?? "").toLowerCase() === "cut") rule.status = "Cut";
  return { rule, warnings };
}

/** Parse one row with the sheet parser. A Cut row is read like any
 *  other (the parser skips Cut rows), with its status put back. */
function parseRow(row: SheetRow): { patterns: Array<Record<string, unknown>>; warnings: string[] } {
  const cut = (row.Status ?? "").trim().toLowerCase() === "cut";
  const cells = SHEET_COLUMNS.map((c) => (cut && c === "Status" ? "" : row[c] ?? ""));
  const r = patternsFromSheets(new Map([[PATTERNS_TAB, [[...SHEET_COLUMNS], cells]]])) as { patterns: Array<Record<string, unknown>>; warnings: string[] };
  if (cut && r.patterns[0]) r.patterns[0].status = "Cut";
  return r;
}

/** The patterns.json record for a row, exactly as the sheet import
 *  wrote them (null when the row doesn't read as a situation). */
export function rowToRecord(row: SheetRow): Record<string, unknown> | null {
  return parseRow(row).patterns[0] ?? null;
}

/** Every rule in a patterns.json collection, Cut ones included (play
 *  skips them; the board still lists them so they can be brought back). */
export function allRules(raw: unknown): Rule[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? (raw as { patterns?: unknown }).patterns : null;
  const recs = (Array.isArray(list) ? list : []).filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
  const live = importedRules(recs.map((r) => (String(r.status ?? "").toLowerCase() === "cut" ? { ...r, status: "" } : r)));
  for (const r of live) if (recs.some((x) => String(x.id ?? "").trim() === r.id && String(x.status ?? "").toLowerCase() === "cut")) r.status = "Cut";
  return live;
}

/** The row as one tab-separated line, to paste into the sheet. Cells
 *  can't hold tabs or line breaks there, so those become spaces. */
export function rowToTsv(row: SheetRow): string {
  return SHEET_COLUMNS.map((c) => (row[c] ?? "").replace(/[\t\r\n]+/g, " ").trim()).join("\t");
}

/** Problems the parser doesn't flag but the board will run into. */
export function ruleProblems(p: Rule): string[] {
  const out: string[] = [];
  const names = new Set(p.roles.map((r) => r.name));
  for (const r of p.roles) if (!r.kinds.length) out.push(`Role "${r.name}" can't be any kind of card yet.`);
  // A premise starts from nothing: everything should tie to its first
  // role, the main antagonist.
  const root = p.starts_from || p.roles[0]?.name || "";
  const joined = new Set([root]);
  // Roles the adds never reach from the starting role are left floating.
  let grew = true;
  while (grew) {
    grew = false;
    for (const a of withPayoffAdds(p).adds) {
      if ("set" in a) continue;
      if (joined.has(a.from) !== joined.has(a.to)) {
        joined.add(a.from).add(a.to);
        grew = true;
      }
    }
  }
  const loose = [...names].filter((n) => !joined.has(n));
  if (root && loose.length) out.push(`Nothing the rule adds ties ${loose.map((n) => `[${n}]`).join(", ")} to [${root}].`);
  if (!p.starts_from && p.fits_when.length) out.push("A premise starts from nothing, so its checks are never used.");
  const unused = [...names].filter((n) => n !== p.starts_from && !new RegExp(`\\[${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]`, "i").test(p.shape));
  if (p.shape && unused.length) out.push(`The shape doesn't mention ${unused.map((n) => `[${n}]`).join(", ")}.`);
  if (p.starts_from && !p.payoff) out.push("No payoff yet: say what the player does (rescue, meet or defeat a role) so the situation becomes a quest.");
  else if (p.payoff && !p.payoff.objective) out.push(`The payoff quest [${p.payoff.quest}] has no objective yet (rescue, meet or defeat a role).`);
  return out;
}

/** A premise: no starting card. It starts a rolled world; its first
 *  role is the main antagonist. */
export const isPremise = (p: StoryPattern) => !p.starts_from;

/** Cards on this module's board the rule fits (would show as an Idea). */
export function ruleFits(p: StoryPattern, graph: StoryGraph, input: StoryInput): Array<{ id: string; label: string; closesHole: boolean }> {
  return graph.nodes.flatMap((n) => {
    const idea = ideasFor(n.id, [withPayoffAdds(p)], graph, input)[0];
    return idea ? [{ id: n.id, label: n.label, closesHole: idea.closes.length > 0 }] : [];
  });
}

/** Stand-ins for a role when the board has no card of its kind. */
const SAMPLES: Record<string, string[]> = {
  person: ["a scholar", "a merchant", "the village elder", "a young squire", "a wandering priest"],
  creature: ["a forgotten spirit", "a hungry wyrm", "a pack of wolves", "an old troll"],
  item: ["a silver amulet", "a cracked crown", "a sealed letter", "a jeweled dagger"],
  place: ["a ruined temple", "the old mill", "a moonlit grove", "the harbor"],
  dungeon: ["the sunken crypt", "a goblin warren", "the collapsed mine"],
  lore: ["an old prophecy", "a forbidden chronicle", "a drinking song"],
  quest: ["the search for the lost heir", "the hunt for the beast"],
  event: ["the night of the eclipse", "the great fire", "a royal wedding"],
  secret: ["an ancient ritual", "a hidden bloodline", "a buried treasure"],
  faction: ["the Ashen Order", "the thieves' guild", "the river clans"],
  power: ["a pact with the dark", "a dragon's blessing", "a cursed gift"],
};

/** A worked example of a rule: its shape with each [role] filled by a
 *  card of the right kind from the board (different cards, picked by
 *  `seed`), or a stand-in when the board has none. `fromBoard` counts
 *  the roles the board filled. */
export function exampleFor(
  p: StoryPattern,
  nodes: ReadonlyArray<{ id: string; kind: string; label: string }>,
  seed = 0,
): { text: string; fromBoard: number; roles: number } {
  let s = (seed * 2654435761 + p.id.length * 97 + 1) >>> 0;
  const rand = (n: number) => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return n ? s % n : 0;
  };
  const used = new Set<string>();
  const filled = new Map<string, string>();
  let fromBoard = 0;
  const fill = (name: string): string => {
    const hit = filled.get(name);
    if (hit) return hit;
    const kinds = p.roles.find((r) => r.name === name)?.kinds ?? [];
    const pool = nodes.filter((n) => kinds.includes(n.kind) && n.label && !used.has(n.id));
    let out: string;
    if (pool.length) {
      const n = pool[rand(pool.length)];
      used.add(n.id);
      out = n.label;
      fromBoard++;
    } else {
      const samples = kinds.flatMap((k) => SAMPLES[k] ?? []).filter((x) => !used.has(`sample:${x}`));
      out = samples.length ? samples[rand(samples.length)] : `a ${name}`;
      used.add(`sample:${out}`);
    }
    filled.set(name, out);
    return out;
  };
  let text = p.shape.replace(/\[([^\]]+)\]/g, (_, name: string) => fill(name.trim())).trim();
  if (text) text = text[0].toUpperCase() + text.slice(1) + (/[.!?]$/.test(text) ? "" : ".");
  return { text, fromBoard, roles: filled.size };
}

/** A blank rule to start from. */
export function newRule(taken: ReadonlySet<string>): Rule {
  let n = 1;
  while (taken.has(`P${String(n).padStart(3, "0")}`)) n++;
  return {
    id: `P${String(n).padStart(3, "0")}`,
    name: "New rule",
    shape: "[hero] fears [threat]",
    roles: [
      { name: "hero", kinds: ["person"] },
      { name: "threat", kinds: ["creature", "person"] },
    ],
    starts_from: "hero",
    fits_when: [],
    adds: [{ from: "hero", rel: "fears", to: "threat" }],
    prompts: {},
    fragments: [],
    status: "Draft",
  };
}

const roleRe = (name: string) => new RegExp(`\\[${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]`, "gi");

/** Rename a role everywhere it's used: roles, start, adds, prompts,
 *  fragments and the shape's [brackets]. */
export function renameRole(p: Rule, from: string, to: string): Rule {
  const name = to.trim().toLowerCase().replace(/\s+/g, " ");
  if (!name || name === from || p.roles.some((r) => r.name === name)) return p;
  const r = (n: string) => (n === from ? name : n);
  return {
    ...p,
    shape: p.shape.replace(roleRe(from), `[${name}]`),
    ...(p.stakes ? { stakes: p.stakes.replace(roleRe(from), `[${name}]`) } : {}),
    roles: p.roles.map((x) => ({ ...x, name: r(x.name) })),
    starts_from: r(p.starts_from),
    adds: p.adds.map((a) => ("set" in a ? a : { ...a, from: r(a.from), to: r(a.to) })),
    prompts: Object.fromEntries(Object.entries(p.prompts).map(([k, v]) => [r(k), v])),
    fragments: p.fragments.map((f) => ({ ...f, role: r(f.role) })),
    ...(p.payoff
      ? { payoff: Object.fromEntries(Object.entries(p.payoff).map(([k, v]) => [k, k === "objective" || (k === "unlocks" && v === MAIN_QUEST) ? v : r(v as string)])) as Rule["payoff"] }
      : {}),
    ...(p.reveal ? { reveal: { hidden: p.reveal.hidden.map((a) => ({ ...a, from: r(a.from), to: r(a.to) })), ...(p.reveal.by ? { by: r(p.reveal.by) } : {}) } } : {}),
  };
}

/** Remove a role and everything that uses it (its strings, prompt and
 *  fragments; the shape keeps its text for you to reword). */
export function removeRole(p: Rule, name: string): Rule {
  return {
    ...p,
    roles: p.roles.filter((x) => x.name !== name),
    starts_from: p.starts_from === name ? "" : p.starts_from,
    adds: p.adds.filter((a) => "set" in a || (a.from !== name && a.to !== name)),
    prompts: Object.fromEntries(Object.entries(p.prompts).filter(([k]) => k !== name)),
    fragments: p.fragments.filter((f) => f.role !== name),
    payoff: (() => {
      const po = p.payoff;
      if (!po || po.quest === name) return undefined;
      const next = { ...po };
      if (next.or === name) delete next.or;
      if (next.target === name) {
        // The choice's other side becomes the one target.
        if (next.or) (next.target = next.or), delete next.or;
        else delete next.objective, delete next.target;
      }
      if (next.giver === name) delete next.giver;
      if (next.unlocks === name) delete next.unlocks;
      return next;
    })(),
    reveal: (() => {
      const hidden = (p.reveal?.hidden ?? []).filter((a) => a.from !== name && a.to !== name);
      return hidden.length ? { hidden, ...(p.reveal?.by && p.reveal.by !== name ? { by: p.reveal.by } : {}) } : undefined;
    })(),
  };
}

// ── Make rule from a selection (build step 5) ───────────────────────

/** Role names by card kind; a second card of a kind is "other …". */
const ROLE_WORD: Record<string, string> = {
  person: "person", creature: "foe", item: "thing", place: "place", dungeon: "dungeon", lore: "lore",
  quest: "quest", event: "event", secret: "secret", faction: "faction", power: "power",
};
const ORDINAL = ["", "other ", "third ", "fourth ", "fifth "];

export interface SelectionRule {
  rule: Rule;
  /** Selected cards left out, with why. */
  skipped: Array<{ label: string; why: string }>;
}

/**
 * Lift a rule out of cards picked on a real module's board ("authoring
 * by example"): each card becomes a role of its kind, the strings
 * between them become what the rule adds, and the first card picked is
 * where it starts. Checks are proposed so the rule fits cards that
 * don't have this story yet. Names become examples in the form's
 * questions; nothing module-specific stays in the rule.
 */
export function ruleFromSelection(ids: string[], graph: StoryGraph, taken: ReadonlySet<string>, moduleName = ""): SelectionRule {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const skipped: SelectionRule["skipped"] = [];
  const picked = ids.flatMap((id) => {
    const n = byId.get(id);
    if (!n) return [];
    if (!ROLE_WORD[n.kind]) {
      skipped.push({ label: n.label, why: `a ${n.kind} can't be a role` });
      return [];
    }
    return [n];
  });
  const count: Record<string, number> = {};
  const roleOf = new Map<string, string>();
  for (const n of picked) {
    const i = (count[n.kind] = (count[n.kind] ?? 0) + 1) - 1;
    roleOf.set(n.id, `${ORDINAL[i] ?? `${i + 1}th `}${ROLE_WORD[n.kind]}`);
  }
  // Strings between picked cards: story strings, and where lore is found.
  const seen = new Set<string>();
  const adds = graph.edges.flatMap((e) => {
    const from = roleOf.get(e.from);
    const to = roleOf.get(e.to);
    const rel = e.rel.trim().toLowerCase();
    if (!from || !to || rel === "mentions") return [];
    if (e.kind === "space" && rel !== "found in") return [];
    const key = `${from}|${rel}|${to}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ from, rel, to }];
  });
  const touched = new Set(adds.flatMap((a) => [a.from, a.to]));
  const anchor = picked[0];
  const anchorRole = anchor ? (roleOf.get(anchor.id) as string) : "";
  // Read outward from the starting card: strings on it first, then the
  // next ring, so the shape tells the story in order.
  const dist = new Map([[anchorRole, 0]]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const a of adds) {
      const [x, y] = [dist.get(a.from), dist.get(a.to)];
      if (x !== undefined && y === undefined) dist.set(a.to, x + 1), (grew = true);
      if (y !== undefined && x === undefined) dist.set(a.from, y + 1), (grew = true);
    }
  }
  const ring = (a: { from: string; to: string }) => Math.min(dist.get(a.from) ?? 99, dist.get(a.to) ?? 99);
  adds.sort((a, b) => ring(a) - ring(b));
  const roles = picked.filter((n) => n === anchor || touched.has(roleOf.get(n.id) as string));
  for (const n of picked) if (!roles.includes(n)) skipped.push({ label: n.label, why: "no string joins it to the other cards" });

  // Checks: what's true of the starting card that says "this story
  // hasn't happened here yet", plus the kind of card it is.
  const fits: Rule["fits_when"] = [];
  if (anchor) {
    const touching = graph.edges.filter((e) => e.from === anchor.id || e.to === anchor.id);
    const firstRel = adds.find((a) => a.from === anchorRole || a.to === anchorRole)?.rel;
    const mainQuests = new Set(graph.nodes.filter((x) => x.kind === "quest" && x.flags.includes("main")).map((x) => x.id));
    if (graph.edges.some((e) => mainQuests.has(e.from) && e.to === anchor.id && e.rel === "defeat")) fits.push({ check: "main villain" });
    if (touching.some((e) => e.from === anchor.id && (e.rel === "held prisoner in" || e.rel === "captive of"))) fits.push({ check: "prisoner" });
    if (firstRel && firstRel !== "found in") fits.push({ check: "lacks", arg: firstRel });
  }

  const label = (role: string) => picked.find((n) => roleOf.get(n.id) === role)?.label ?? role;
  const base = newRule(taken);
  const rule: Rule = {
    id: base.id,
    name: anchor ? `Like ${anchor.label}` : "New rule",
    shape: adds.map((a) => `[${a.from}] ${a.rel} [${a.to}]`).join(", and ") || (anchorRole ? `[${anchorRole}]` : ""),
    roles: roles.map((n) => ({ name: roleOf.get(n.id) as string, kinds: [n.kind] })),
    starts_from: anchorRole,
    fits_when: fits,
    adds,
    prompts: Object.fromEntries(
      roles.filter((n) => n !== anchor).map((n) => [roleOf.get(n.id) as string, `Who or what plays the part of ${label(roleOf.get(n.id) as string)}?`]),
    ),
    fragments: [],
    status: "Draft",
    notes: `Made from ${roles.map((n) => n.label).join(", ")}${moduleName ? ` on ${moduleName}` : ""}`,
  };
  return { rule, skipped };
}
