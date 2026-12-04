/**
 * Adventure Roll — a text-only dry run of the rolled ("roguelike")
 * module generator. It picks one fragment of each kind, binds every
 * token once for the whole roll (so {villain} and {place} mean the same
 * thing in the history, the hook, the lore and the rumors), and lays
 * the result out as an adventure outline.
 *
 * It is a writing tool, not the generator: no maps or encounters. Its
 * main output is the gaps — slots the library couldn't fill, or could
 * only fill with a fragment that isn't linked to the rest of the roll
 * (lore whose "Ties to event" doesn't match the history, a twist whose
 * "Can fire when" names a different plot). `rollCoverage` runs many
 * rolls and counts those, which is the writing to-do list.
 *
 * Linking rules (all case-insensitive):
 *   - Lore is "linked" when its ties_to equals the history's event_type.
 *   - A twist's fires_when is scanned for plot titles and history event
 *     types the library knows. If it names any, the roll must have them
 *     all; if it names none, the twist is used "unchecked".
 *   - Rumors prefer lines whose speaker_role matches a rolled NPC role.
 *   - Names come from one culture per roll when it has enough of them.
 */

import { mulberry32, type RNG } from "@/battle/rng";
import { hashSeed } from "./chatter";
import { bindingsFor, fillFragment, MODULE_TOKENS, type Person } from "./fill";
import { BUILTIN, HEROES, MONSTERS, PEOPLE } from "./preview";
import { tagMatches, type Fragment } from "./types";

export type Link = "linked" | "loose" | "unchecked";

export interface RolledPiece {
  fragment: Fragment;
  /** Filled text, or null when a token couldn't be bound. */
  text: string | null;
  link?: Link;
  /** Who says it / who it's about, when that matters. */
  who?: string;
  /** Extra columns, filled where they carry tokens. */
  details: Array<{ label: string; value: string }>;
}

export interface RollGap {
  /** Stable slot key, used by the coverage counts. */
  slot: string;
  message: string;
}

export interface CastEntry {
  token: string;
  value: string;
  /** "module" = set in module.json; "sampled" = rolled for this preview. */
  source: "module" | "sampled";
}

export interface AdventureRoll {
  seed: string;
  theme: string;
  culture: string | null;
  cast: CastEntry[];
  people: Array<Person & { role: string }>;
  history: RolledPiece | null;
  leavesBehind: string[];
  plot: RolledPiece | null;
  beats: string[];
  townsfolk: RolledPiece[];
  twist: RolledPiece | null;
  lore: RolledPiece[];
  places: Array<RolledPiece & { slot: string }>;
  rumors: RolledPiece[];
  gaps: RollGap[];
}

export interface RollOptions {
  fragments: readonly Fragment[];
  seed: string;
  /** Themes that fit. Empty → one non-Any theme from the library, per roll. */
  themes: readonly string[];
  /** Fixed module tokens (settings.fragments.tokens). */
  moduleTokens: Record<string, string>;
  /** Statuses that may be used. Default: everything except Cut. */
  statuses?: readonly string[];
  townsfolk?: number;
  lore?: number;
  rumors?: number;
  rooms?: number;
}

export const ROLL_SLOTS = [
  "history",
  "plot",
  "townsfolk",
  "twist",
  "lore",
  "place.town",
  "place.road",
  "place.room",
  "rumors",
  "tokens",
] as const;

const lc = (s: string | undefined) => (s ?? "").trim().toLowerCase();
const pick = <T>(xs: readonly T[], rng: RNG): T => xs[Math.floor(rng() * xs.length)];

function shuffled<T>(items: readonly T[], rng: RNG): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function splitList(s: string | undefined, sep: RegExp): string[] {
  return (s ?? "").split(sep).map((x) => x.trim()).filter(Boolean);
}

/** Library themes other than Any, for rolls when the module sets none. */
export function libraryThemes(fragments: readonly Fragment[]): string[] {
  return Array.from(
    new Set(fragments.map((f) => (f.theme ?? "").trim()).filter((t) => t && lc(t) !== "any")),
  ).sort();
}

interface NamePool {
  people: Person[];
  places: string[];
  factions: string[];
}

function names(fragments: readonly Fragment[], culture: string | null): NamePool {
  const ns = fragments.filter(
    (f) => f.kind === "name" && (!culture || lc(f.culture) === lc(culture)),
  );
  const ofKind = (k: string) => ns.filter((n) => lc(n.name_kind) === k);
  return {
    people: ofKind("person").flatMap((n) => {
      const g = lc(n.gender);
      return g === "male" || g === "female" ? [{ name: n.text, gender: g } as Person] : [];
    }),
    places: ofKind("place").map((n) => n.text),
    factions: ofKind("faction").map((n) => n.text),
  };
}

export function rollAdventure(opts: RollOptions): AdventureRoll {
  const rng = mulberry32(hashSeed(`adventure:${opts.seed}`));
  const statuses = (opts.statuses ?? ["Draft", "Needs edit", "Ready"]).map(lc);
  const usable = opts.fragments.filter((f) => statuses.includes(lc(f.status || "Draft")));
  const gaps: RollGap[] = [];

  // Theme: the module's, else one library theme for this whole roll.
  const allThemes = libraryThemes(usable);
  const theme = opts.themes.length
    ? opts.themes.join(", ")
    : allThemes.length ? pick(allThemes, rng) : "Any";
  const themes = opts.themes.length ? opts.themes : [theme];
  const fits = (f: Fragment) => tagMatches(f.theme, themes);
  const ofKind = (k: Fragment["kind"]) => shuffled(usable.filter((f) => f.kind === k && fits(f)), rng);

  // Names: one culture per roll when it has people to cast.
  const cultures = Array.from(
    new Set(usable.filter((f) => f.kind === "name" && f.culture).map((f) => f.culture as string)),
  );
  let culture: string | null = cultures.length ? pick(cultures, rng) : null;
  let pool = names(usable, culture);
  if (pool.people.length < 3) {
    culture = null;
    pool = names(usable, null);
  }
  const people = shuffled(pool.people.length >= 3 ? pool.people : [...pool.people, ...PEOPLE], rng);
  let personIdx = 0;
  const nextPerson = (): Person => people[personIdx++ % people.length];

  // Cast: every module token bound once for the roll.
  const cast: CastEntry[] = [];
  const tokens: Record<string, string> = {};
  // Town names are the ones without "the" (or noted as a town); the
  // rest ("the Drowned Chapel") read as sites. Either can stand in.
  const placeNames = shuffled(pool.places, rng);
  const isTownName = (n: string) => !/^the\s/i.test(n);
  const townNames = placeNames.filter(isTownName);
  const siteNames = placeNames.filter((n) => !isTownName(n));
  for (const t of MODULE_TOKENS) {
    const fixed = opts.moduleTokens[t]?.trim();
    if (fixed) {
      tokens[t] = fixed;
      cast.push({ token: t, value: fixed, source: "module" });
      continue;
    }
    if (t === "monster" || t === "monsters") continue;
    let value: string | undefined;
    if (t === "town") value = townNames[0] ?? pick(BUILTIN.town, rng);
    else if (t === "place") {
      value = [...siteNames, ...townNames].find((p) => p !== tokens.town) ?? pick(BUILTIN.place, rng);
    }
    else if (t === "faction" && pool.factions.length) value = pick(pool.factions, rng);
    else if (BUILTIN[t]) value = pick(BUILTIN[t], rng);
    if (value) {
      tokens[t] = value;
      cast.push({ token: t, value, source: "sampled" });
    }
  }
  if (!tokens.monster || !tokens.monsters) {
    const [one, many] = pick(MONSTERS, rng);
    for (const [t, v] of [["monster", one], ["monsters", many]] as const) {
      if (!tokens[t]) {
        tokens[t] = v;
        cast.push({ token: t, value: v, source: "sampled" });
      }
    }
  }
  const hero = pick(HEROES, rng);

  const fill = (text: string | undefined, npc?: Person): string | null => {
    if (!text) return null;
    const r = fillFragment(text, bindingsFor({ tokens, npc, hero }));
    return r.ok ? r.text : null;
  };
  const piece = (
    f: Fragment,
    npc: Person | undefined,
    details: Array<[string, string | undefined]>,
    extra: Partial<RolledPiece> = {},
  ): RolledPiece => {
    const text = fill(f.text, npc);
    if (text === null) gaps.push({ slot: "tokens", message: `${f.id}: a token couldn't be filled in this roll.` });
    return {
      fragment: f,
      text,
      details: details
        .filter((d): d is [string, string] => !!d[1])
        .map(([label, v]) => ({ label, value: fill(v, npc) ?? v })),
      ...extra,
    };
  };

  // Backstory. {npc} in the history is a figure from the past, reused by its lore.
  const pastFigure = nextPerson();
  const historyF = ofKind("history")[0];
  const history = historyF
    ? piece(historyF, pastFigure, [["Event", historyF.event_type]], { who: historyF.text.includes("{npc") ? pastFigure.name : undefined })
    : null;
  if (!history) gaps.push({ slot: "history", message: `No history events for theme ${theme}.` });
  const leavesBehind = splitList(historyF?.leaves_behind, /;/).map((x) => fill(x, pastFigure) ?? x);
  const eventType = lc(historyF?.event_type);

  // Townsfolk: distinct roles. The first one gives the hook.
  const townsfolk: RolledPiece[] = [];
  const cardPeople: Array<Person & { role: string }> = [];
  const seenRoles = new Set<string>();
  for (const f of ofKind("npc")) {
    if (townsfolk.length >= (opts.townsfolk ?? 3)) break;
    if (seenRoles.has(lc(f.role))) continue;
    seenRoles.add(lc(f.role));
    const who = nextPerson();
    cardPeople.push({ ...who, role: f.role ?? "Villager" });
    townsfolk.push(piece(f, who, [["Motive", f.motive], ["Secret", f.secret]], { who: `${who.name}, ${f.role ?? "villager"}` }));
  }
  if (townsfolk.length < (opts.townsfolk ?? 3)) {
    gaps.push({ slot: "townsfolk", message: `Only ${townsfolk.length} NPC type(s) with different roles for theme ${theme}.` });
  }
  const giver: Person = cardPeople[0] ?? nextPerson();

  // Plot.
  const plotF = ofKind("plot")[0];
  const plot = plotF
    ? piece(plotF, giver, [["Shape", plotF.title]], { who: cardPeople[0] ? `${giver.name} (${cardPeople[0].role})` : giver.name })
    : null;
  if (!plot) gaps.push({ slot: "plot", message: `No plot shapes for theme ${theme}.` });
  const beats = splitList(plotF?.beats, />/);
  const plotTitle = lc(plotF?.title);

  // Twist: check the plot titles and event types its condition names.
  const knownPlots = Array.from(new Set(usable.filter((f) => f.kind === "plot" && f.title).map((f) => lc(f.title))));
  const knownEvents = Array.from(new Set(usable.filter((f) => f.kind === "history" && f.event_type).map((f) => lc(f.event_type))));
  let twist: RolledPiece | null = null;
  let uncheckedTwist: Fragment | null = null;
  for (const f of ofKind("twist")) {
    const cond = lc(f.fires_when);
    const plotsNamed = knownPlots.filter((t) => cond.includes(t));
    const eventsNamed = knownEvents.filter((t) => cond.includes(t));
    if (plotsNamed.length + eventsNamed.length === 0) {
      uncheckedTwist ??= f;
      continue;
    }
    const ok = plotsNamed.every((t) => t === plotTitle) && eventsNamed.every((t) => t === eventType);
    if (ok) {
      twist = piece(f, giver, [["Twist", f.title], ["Changes", f.changes], ["Fires when", f.fires_when]], { link: "linked" });
      break;
    }
  }
  if (!twist && uncheckedTwist) {
    const f = uncheckedTwist;
    twist = piece(f, giver, [["Twist", f.title], ["Changes", f.changes], ["Fires when", f.fires_when]], { link: "unchecked" });
    gaps.push({ slot: "twist", message: `No twist whose "Can fire when" names this roll's plot (${plotF?.title ?? "none"}) or event (${historyF?.event_type ?? "none"}); used one whose condition can't be checked.` });
  }
  if (!twist) gaps.push({ slot: "twist", message: `No twist fits this roll.` });

  // Lore: tied to the history first.
  const loreWanted = opts.lore ?? 2;
  const loreAll = ofKind("lore");
  const linkedLore = loreAll.filter((f) => eventType && lc(f.ties_to) === eventType);
  const looseLore = loreAll.filter((f) => !linkedLore.includes(f));
  const lore: RolledPiece[] = [
    ...linkedLore.map((f) => ({ f, link: "linked" as Link })),
    ...looseLore.map((f) => ({ f, link: "loose" as Link })),
  ]
    .slice(0, loreWanted)
    .map(({ f, link }) => piece(f, pastFigure, [["Found as", f.title], ["Type", f.lore_type], ["Ties to", f.ties_to]], { link }));
  if (linkedLore.length === 0) {
    gaps.push({ slot: "lore", message: `No lore tied to "${historyF?.event_type ?? "?"}" for theme ${theme}.` });
  } else if (linkedLore.length < loreWanted) {
    gaps.push({ slot: "lore", message: `Only ${linkedLore.length} lore piece(s) tied to "${historyF?.event_type}".` });
  }

  // Places: the town, the road, and rooms in the destination.
  const placesAll = ofKind("place");
  const places: Array<RolledPiece & { slot: string }> = [];
  const usedPlaces = new Set<string>();
  const takePlace = (slot: string, label: string, test: (f: Fragment) => boolean, n = 1) => {
    const found = placesAll.filter((f) => !usedPlaces.has(f.id) && test(f)).slice(0, n);
    for (const f of found) {
      usedPlaces.add(f.id);
      places.push({ ...piece(f, giver, [["Type", f.place_type], ["Map", f.map_style]]), slot: label });
    }
    if (found.length < n) {
      gaps.push({ slot, message: `${found.length ? `Only ${found.length}` : "No"} ${label.toLowerCase()} description(s) for theme ${theme}.` });
    }
  };
  takePlace("place.town", "In town", (f) => lc(f.map_style) === "town" || ["village", "town", "city"].includes(lc(f.place_type)));
  takePlace("place.road", "On the road", (f) => lc(f.map_style) === "overworld");
  takePlace("place.room", "Dungeon room", (f) => lc(f.place_type) === "room", opts.rooms ?? 3);

  // Rumors: prefer lines a rolled townsperson would say.
  const rumorsWanted = opts.rumors ?? 3;
  const roles = cardPeople.map((p) => lc(p.role));
  const rumorLines = ofKind("dialog").filter((f) => lc(f.line_type) === "rumor");
  const ranked = [
    ...rumorLines.filter((f) => roles.includes(lc(f.speaker_role))),
    ...rumorLines.filter((f) => !roles.includes(lc(f.speaker_role)) && tagMatches(f.speaker_role, [])),
  ];
  const rumors: RolledPiece[] = [];
  const seenText = new Set<string>();
  for (const f of ranked) {
    if (rumors.length >= rumorsWanted) break;
    const speaker = cardPeople.find((p) => lc(p.role) === lc(f.speaker_role));
    const about = pick([pastFigure, giver], rng);
    const text = fill(f.text, about);
    if (!text || seenText.has(text)) continue;
    seenText.add(text);
    rumors.push({ fragment: f, text, details: [], who: speaker ? `${speaker.name}, ${speaker.role}` : "a villager" });
  }
  if (rumors.length < rumorsWanted) {
    gaps.push({ slot: "rumors", message: `Only ${rumors.length} rumor line(s) fit theme ${theme} and fill cleanly.` });
  }

  return {
    seed: opts.seed,
    theme,
    culture,
    cast,
    people: cardPeople,
    history,
    leavesBehind,
    plot,
    beats,
    townsfolk,
    twist,
    lore,
    places,
    rumors,
    gaps,
  };
}

export interface Coverage {
  rolls: number;
  /** Rolls with at least one gap in the slot. */
  gapRolls: Record<string, number>;
  /** Most common gap messages. */
  topGaps: Array<{ message: string; count: number }>;
  /** Times each fragment was used. */
  used: Record<string, number>;
  /** Usable fragments of the rolled kinds that never came up. */
  neverUsed: Fragment[];
  /** Rolls per theme. */
  themes: Record<string, number>;
}

export function rollCoverage(opts: Omit<RollOptions, "seed">, rolls = 200, baseSeed = "coverage"): Coverage {
  const gapRolls: Record<string, number> = {};
  const messages = new Map<string, number>();
  const used: Record<string, number> = {};
  const themes: Record<string, number> = {};
  for (let i = 0; i < rolls; i++) {
    const r = rollAdventure({ ...opts, seed: `${baseSeed}:${i}` });
    themes[r.theme] = (themes[r.theme] ?? 0) + 1;
    for (const slot of new Set(r.gaps.map((g) => g.slot))) gapRolls[slot] = (gapRolls[slot] ?? 0) + 1;
    for (const g of r.gaps) {
      const key = g.message.replace(/\bfor theme .+?\.$/, "(some themes).");
      messages.set(key, (messages.get(key) ?? 0) + 1);
    }
    const pieces = [r.history, r.plot, r.twist, ...r.townsfolk, ...r.lore, ...r.places, ...r.rumors];
    for (const p of pieces) if (p) used[p.fragment.id] = (used[p.fragment.id] ?? 0) + 1;
  }
  const statuses = (opts.statuses ?? ["Draft", "Needs edit", "Ready"]).map(lc);
  const rolledKinds = new Set(["history", "plot", "twist", "npc", "lore", "place"]);
  const neverUsed = opts.fragments.filter(
    (f) =>
      statuses.includes(lc(f.status || "Draft")) &&
      (rolledKinds.has(f.kind) || (f.kind === "dialog" && lc(f.line_type) === "rumor")) &&
      !used[f.id],
  );
  const topGaps = Array.from(messages, ([message, count]) => ({ message, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
  return { rolls, gapRolls, topGaps, used, neverUsed, themes };
}

/** Plain-text outline, for pasting into a note or sending to a writer. */
export function rollToText(r: AdventureRoll): string {
  const out: string[] = [];
  const line = (p: RolledPiece | null, label: string) => {
    if (!p) return;
    out.push(`${label}: ${p.text ?? `[could not fill] ${p.fragment.text}`}  (${p.fragment.id}${p.link ? `, ${p.link}` : ""})`);
    for (const d of p.details) out.push(`    ${d.label}: ${d.value}`);
  };
  out.push(`ADVENTURE ROLL ${r.seed} — theme ${r.theme}${r.culture ? `, names ${r.culture}` : ""}`);
  out.push(`Cast: ${r.cast.map((c) => `${c.token}=${c.value}`).join("; ")}`);
  out.push("");
  line(r.history, "Backstory");
  if (r.leavesBehind.length) out.push(`    Left behind: ${r.leavesBehind.join("; ")}`);
  line(r.plot, "Hook");
  if (r.beats.length) out.push(`    Beats: ${r.beats.join(" > ")}`);
  for (const t of r.townsfolk) line(t, `NPC — ${t.who}`);
  line(r.twist, "Twist");
  for (const l of r.lore) line(l, "Lore");
  for (const p of r.places) line(p, p.slot);
  for (const rm of r.rumors) line(rm, `Rumor (${rm.who})`);
  if (r.gaps.length) {
    out.push("");
    out.push("Gaps:");
    for (const g of r.gaps) out.push(`  - ${g.message}`);
  }
  return out.join("\n");
}
