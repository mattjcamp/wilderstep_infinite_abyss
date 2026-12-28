/**
 * Ideas for the Story Board: story patterns (patterns.json, edited on
 * the Story Situations screen) that fit the selected card, and the
 * plan of what using one adds. Pure — the board does the writing.
 *
 * A pattern names roles ("villain", "sacred thing"…). The selected card
 * fills the pattern's `starts_from` role; the writer fills the rest in
 * a short form, each with an existing card or a new name. Using the
 * idea then adds, per the pattern's `adds`:
 *   - real records for new quests and lore (module drafts),
 *   - drawn cards for everything else new,
 *   - game data for strings that mean something to the game
 *     (unlocks → requires, meet/defeat → a quest step, gives → giver),
 *   - drawn strings for the rest, and
 *   - `set: locked line` → the quest giver's locked line.
 */

import type { StoryGraph, StoryInput, StoryNode, StoryNodeKind } from "./derive";
import { DRAWN_KINDS } from "./derive";
import { MAIN_QUEST as SHEET_MAIN_QUEST, payoffAdds as sheetPayoffAdds } from "../../scripts/lib/patternSheet.mjs";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export interface PatternRole {
  name: string;
  kinds: string[];
}
export type PatternAdd = { from: string; rel: string; to: string } | { set: string };
/** What the player does: the quest role's objective (meet, rescue or
 *  defeat a role), who gives it and the quest it opens. */
export interface PatternPayoff {
  quest: string;
  objective?: "meet" | "rescue" | "defeat";
  target?: string;
  /** A choice: the quest goes to `target` or to this role, and
   *  whichever the party reaches first is the one saved. */
  or?: string;
  giver?: string;
  /** Another quest role, or MAIN_QUEST: in a roll, this quest can be
   *  the lead that tells the party where the main villain lairs. */
  unlocks?: string;
}
/** Stands in for a new lore record's text until someone writes it. */
export const UNWRITTEN = "(To be written.)";
export const MAIN_QUEST: string = SHEET_MAIN_QUEST;
/** Strings kept hidden until the payoff quest is done, and who tells. */
export interface PatternReveal {
  hidden: Array<{ from: string; rel: string; to: string }>;
  by?: string;
}
export interface StoryPattern {
  id: string;
  name: string;
  shape: string;
  roles: PatternRole[];
  starts_from: string;
  fits_when: Array<{ check: string; arg?: string }>;
  adds: PatternAdd[];
  prompts: Record<string, string>;
  fragments: Array<{ role: string; kind: string; type?: string }>;
  status?: string;
  theme?: string;
  category?: string;
  /** For a premise: how its adventure can open (plea, bounty, arrival,
   *  writing); the roll picks one. None = a plea. */
  openings?: string[];
  /** For a premise: what the villain is up to, as a townsperson would
   *  say it ("[cult] means to set [power] loose"). Quest givers and the
   *  quest log say this rather than the shape, which can name places
   *  with nothing to do there. */
  stakes?: string;
  payoff?: PatternPayoff;
  reveal?: PatternReveal;
}

/** The strings a payoff stands for (gives / meet / defeat / unlocks). */
export const payoffAdds = (payoff: PatternPayoff | undefined): Array<{ from: string; rel: string; to: string }> =>
  sheetPayoffAdds(payoff ?? null) as Array<{ from: string; rel: string; to: string }>;

/** The pattern as the game reads it: its Adds plus the strings its
 *  Payoff stands for (once each). */
export function withPayoffAdds(p: StoryPattern): StoryPattern {
  const extra = payoffAdds(p.payoff).filter((x) => !p.adds.some((a) => "rel" in a && a.from === x.from && a.rel === x.rel && a.to === x.to));
  return extra.length ? { ...p, adds: [...p.adds, ...extra] } : p;
}

/** Tolerant reader for patterns.json's records. The game reads each
 *  pattern with its Payoff's strings added to its Adds; the Story
 *  Situations editor reads them apart (`payoff: false`). */
export function normalizePatterns(raw: unknown, opts: { payoff?: boolean } = {}): StoryPattern[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? (raw as Rec).patterns : null;
  if (!Array.isArray(list)) return [];
  return list.flatMap((p): StoryPattern[] => {
    if (!p || typeof p !== "object") return [];
    const r = p as Rec;
    const id = str(r.id);
    const roles = (Array.isArray(r.roles) ? r.roles : [])
      .map((x) => x as Rec)
      .map((x) => ({ name: str(x.name), kinds: (Array.isArray(x.kinds) ? x.kinds : []).map(str).filter(Boolean) }))
      .filter((x) => x.name);
    if (!id || !roles.length || str(r.status).toLowerCase() === "cut") return [];
    const payoff = r.payoff && typeof r.payoff === "object" && str((r.payoff as Rec).quest) ? (r.payoff as PatternPayoff) : undefined;
    const reveal = r.reveal && typeof r.reveal === "object" && Array.isArray((r.reveal as Rec).hidden) ? (r.reveal as PatternReveal) : undefined;
    const pat: StoryPattern = {
        id,
        name: str(r.name) || id,
        shape: str(r.shape),
        roles,
        starts_from: str(r.starts_from),
        fits_when: (Array.isArray(r.fits_when) ? r.fits_when : []).map((c) => c as { check: string; arg?: string }),
        adds: (Array.isArray(r.adds) ? r.adds : []) as PatternAdd[],
        prompts: (r.prompts && typeof r.prompts === "object" ? r.prompts : {}) as Record<string, string>,
        fragments: (Array.isArray(r.fragments) ? r.fragments : []) as StoryPattern["fragments"],
        ...(str(r.status) ? { status: str(r.status) } : {}),
        ...(str(r.theme) ? { theme: str(r.theme) } : {}),
        ...(str(r.category) ? { category: str(r.category) } : {}),
        ...(Array.isArray(r.openings) && r.openings.length ? { openings: (r.openings as unknown[]).map(str).filter(Boolean) } : {}),
        ...(str(r.stakes) ? { stakes: str(r.stakes) } : {}),
        ...(payoff ? { payoff } : {}),
        ...(reveal ? { reveal } : {}),
      };
    return [opts.payoff === false ? pat : withPayoffAdds(pat)];
  });
}

/** One idea: a pattern that fits the selected card. */
export interface StoryIdea {
  pattern: StoryPattern;
  /** The selected card, in the pattern's `starts_from` role. */
  anchor: string;
  /** Roles the board could fill from cards already on it. */
  prefill: Record<string, string>;
  /** Holes the idea could close (their messages). */
  closes: string[];
}

const kindOk = (role: PatternRole, kind: StoryNodeKind) => role.kinds.includes(kind);

/** Context the checks need beyond the graph. */
function questFacts(input: StoryInput) {
  const byId = new Map(input.quests.map((q) => [str(q.id), q]));
  // Quests an NPC gives: an NPC stands on a cell tagged with them.
  const givenByNpc = new Set<string>();
  for (const m of input.maps) {
    for (const row of Array.isArray(m.grid) ? (m.grid as unknown[]) : []) {
      for (const cell of Array.isArray(row) ? (row as Rec[]) : []) {
        if (cell && str(cell.quest) && str(cell.npc)) givenByNpc.add(str(cell.quest));
      }
    }
  }
  return {
    gatedWithoutLine: (questId: string) => {
      const q = byId.get(questId);
      if (!q) return false;
      const req = Array.isArray(q.requires) ? q.requires.length : 0;
      return req > 0 && givenByNpc.has(questId) && !str(q.locked_dialog);
    },
  };
}

/** Does `check` hold for node `n`? */
function checkHolds(c: { check: string; arg?: string }, n: StoryNode, g: StoryGraph, facts: ReturnType<typeof questFacts>): boolean {
  const touching = g.edges.filter((e) => e.from === n.id || e.to === n.id);
  const rel = (c.arg ?? "").toLowerCase();
  switch (c.check) {
    case "in no quest":
      return n.thread === -1 || !touching.some((e) => e.kind === "story" && (e.from.startsWith("quest:") || e.to.startsWith("quest:")));
    case "has":
      return touching.some((e) => e.rel.toLowerCase() === rel);
    case "lacks":
      return !touching.some((e) => e.rel.toLowerCase() === rel);
    case "prisoner":
      return touching.some((e) => e.from === n.id && (e.rel === "held prisoner in" || e.rel === "captive of"));
    case "main villain": {
      const main = g.nodes.filter((x) => x.kind === "quest" && x.flags.includes("main")).map((x) => x.id);
      return g.edges.some((e) => main.includes(e.from) && e.to === n.id && e.rel === "defeat");
    }
    case "one quest":
      return new Set(touching.map((e) => (e.from === n.id ? e.to : e.from)).filter((id) => id.startsWith("quest:"))).size === 1;
    case "untold":
      return n.flags.includes("drawn") && !n.flags.includes("told");
    case "gated, no locked line":
      return n.kind === "quest" && !!n.ref && facts.gatedWithoutLine(n.ref.id);
    default:
      return false;
  }
}

/** Roles the main villain never plays: whoever gives the situation's
 *  quest, and whoever that quest goes to meet or defeat. */
export function villainFreeRoles(p: StoryPattern): Set<string> {
  const out = new Set<string>();
  if (p.payoff?.giver) out.add(p.payoff.giver);
  if (p.payoff?.target) out.add(p.payoff.target);
  if (p.payoff?.or) out.add(p.payoff.or);
  return out;
}

/** Relations that put a thing in someone's keeping. */
const KEEPS = new Set(["holds", "guards", "took"]);
/** Is this card a person who isn't at home: held captive, or missing
 *  (an event took them)? */
const isAway = (n: StoryNode, g: StoryGraph): boolean =>
  n.kind === "person" &&
  g.edges.some((e) => {
    const rel = e.rel.toLowerCase();
    return (e.from === n.id && (rel === "captive of" || rel === "held prisoner in")) || (e.to === n.id && rel === "took");
  });

/** Would putting card `n` in `role` contradict the story so far?
 *
 *   - Someone held captive or missing can't be the one who gives the
 *     pattern's quest or is sought by it, nor be taken again.
 *   - Someone who gives a quest, or is sought by one, stays where the
 *     party can find them: the pattern can't take them away.
 *   - A thing has one keeper: what somebody holds, guards or took
 *     can't also be held, guarded or taken by somebody else.
 *
 * `cards` is the roles filled so far, so a keeper the story already has
 * may play the pattern's keeper. */
export function contradicts(p: StoryPattern, role: string, n: StoryNode, g: StoryGraph, cards: Record<string, string> = {}): boolean {
  const adds = p.adds.flatMap((a) => ("rel" in a ? [{ ...a, rel: a.rel.toLowerCase() }] : []));
  if (n.kind === "person") {
    const takenAway = adds.some((a) => (a.from === role && a.rel === "captive of") || (a.to === role && a.rel === "took"));
    const inQuest = role === p.payoff?.giver || role === p.payoff?.target || role === p.payoff?.or;
    // A pattern about a prisoner (its Fits when says so) starts from one.
    const aboutPrisoner = role === p.starts_from && p.fits_when.some((c) => c.check === "prisoner" || (c.check === "has" && c.arg?.toLowerCase() === "captive of"));
    if ((takenAway || inQuest) && !aboutPrisoner && isAway(n, g)) return true;
    return takenAway && g.edges.some((e) => {
      const rel = e.rel.toLowerCase();
      return (e.from === n.id && rel === "gives") || (e.to === n.id && e.from.startsWith("quest:") && (rel === "meet" || rel === "defeat"));
    });
  }
  const keepers = g.edges.filter((e) => e.to === n.id && KEEPS.has(e.rel.toLowerCase())).map((e) => e.from);
  return keepers.length > 0 && adds.some((a) => a.to === role && KEEPS.has(a.rel) && !keepers.includes(cards[a.from]));
}

/** The patterns that fit card `nodeId`, ideas that close a hole first. */
export function ideasFor(nodeId: string, patterns: StoryPattern[], g: StoryGraph, input: StoryInput): StoryIdea[] {
  const n = g.nodes.find((x) => x.id === nodeId);
  if (!n) return [];
  const facts = questFacts(input);
  const holes = g.checks.filter((c) => c.level === "hole" && c.nodes.includes(nodeId)).map((c) => c.message);
  const mainQuests = g.nodes.filter((x) => x.kind === "quest" && x.flags.includes("main")).map((x) => x.id);
  const mainVillains = new Set(g.edges.filter((e) => mainQuests.includes(e.from) && e.rel === "defeat").map((e) => e.to));
  const out: StoryIdea[] = [];
  for (const p of patterns) {
    const anchorRole = p.roles.find((r) => r.name === p.starts_from);
    if (!anchorRole || !kindOk(anchorRole, n.kind)) continue;
    if (!p.fits_when.every((c) => checkHolds(c, n, g, facts))) continue;
    if (contradicts(p, p.starts_from, n, g)) continue;
    // Prefill: a card already joined to the anchor by a relation the
    // pattern uses (in its adds or a "has" check) fills the first open
    // role whose kinds allow it.
    const rels = new Set([
      ...p.adds.flatMap((a) => ("rel" in a && (a.from === p.starts_from || a.to === p.starts_from) ? [a.rel] : [])),
      ...p.fits_when.filter((c) => c.check === "has" && c.arg).map((c) => (c.arg as string).toLowerCase()),
    ]);
    const prefill: Record<string, string> = {};
    for (const e of g.edges) {
      const rel = e.rel.toLowerCase();
      if (!rels.has(rel)) continue;
      const other = e.from === n.id ? e.to : e.to === n.id ? e.from : null;
      const on = other ? g.nodes.find((x) => x.id === other) : undefined;
      if (!on) continue;
      const open = (name: string) =>
        name !== p.starts_from &&
        // The situation's own quest is always a new one.
        name !== p.payoff?.quest &&
        !prefill[name] &&
        !Object.values(prefill).includes(on.id) &&
        !contradicts(p, name, on, g, { ...prefill, [p.starts_from]: n.id });
      // The role the pattern joins to the anchor by this same relation,
      // in the same direction: whoever caused the crime is the culprit,
      // not the first person role (the accuser).
      const byRel = p.adds.find(
        (a) =>
          "rel" in a &&
          a.rel.toLowerCase() === rel &&
          (e.to === n.id ? a.to === p.starts_from && a.from !== p.starts_from : a.from === p.starts_from && a.to !== p.starts_from),
      ) as { from: string; to: string } | undefined;
      const relRole = byRel ? p.roles.find((r) => r.name === (e.to === n.id ? byRel.from : byRel.to)) : undefined;
      if (byRel) {
        // The pattern says which role this card plays: take it if the
        // card fits, and never put it in another role.
        if (relRole && open(relRole.name) && kindOk(relRole, on.kind)) prefill[relRole.name] = on.id;
        continue;
      }
      // The pattern uses this relation on the anchor, but the other way
      // round (it caused something; the pattern wants who caused it):
      // the card plays no role here.
      if (p.adds.some((a) => "rel" in a && a.rel.toLowerCase() === rel && (a.from === p.starts_from || a.to === p.starts_from))) continue;
      // A relation only a "has" check names: the first open role whose
      // kinds allow the card.
      const role = p.roles.find((r) => open(r.name) && kindOk(r, on.kind));
      if (role) prefill[role.name] = on.id;
    }
    // Defeating the main villain is the main quest's job: an idea whose
    // own quest would set out to defeat them (Revenge on the villain's
    // crime) is left out rather than doubling it.
    const defeatsMain = p.adds.some((a) => {
      if (!("rel" in a) || a.rel.toLowerCase() !== "defeat") return false;
      const target = a.to === p.starts_from ? nodeId : prefill[a.to];
      return !!target && mainVillains.has(target);
    });
    if (defeatsMain) continue;
    // Nor does the main villain hand the party a side quest, or wait to
    // be met in town as one: the villain is fought in their lair.
    const villainFree = villainFreeRoles(p);
    if ([p.starts_from, ...Object.keys(prefill)].some((r) => villainFree.has(r) && mainVillains.has(r === p.starts_from ? nodeId : prefill[r]))) continue;
    out.push({ pattern: p, anchor: nodeId, prefill, closes: holes });
  }
  return out.sort((a, b) => Number(b.closes.length > 0) - Number(a.closes.length > 0));
}

/** The shape with the known roles filled in: "[villain]" → "The Orc King". */
export function fillShape(shape: string, names: Record<string, string>): string {
  return shape.replace(/\[([^\]]+)\]/g, (m, role: string) => names[role.toLowerCase()] ?? m);
}

// ── Using an idea ───────────────────────────────────────────────────

/** The writer's answer for one role: an existing card, or a new name. */
export type RoleChoice = { card: string } | { name: string };

export interface IdeaForm {
  roles: Record<string, RoleChoice>;
  /** Starting text per role (and for "locked line"), optional. */
  text: Record<string, string>;
}

export interface IdeaPlan {
  /** The card each role ended up as (existing or made here). */
  roleCards: Record<string, string>;
  /** Drawn cards to add. */
  cards: Array<{ id: string; kind: StoryNodeKind; label: string; note?: string }>;
  /** New quest records (module quests draft). */
  quests: Rec[];
  /** New lore records (module lore draft). */
  lore: Rec[];
  /** Changes to existing quests: id → patch fn applied to the record. */
  questEdits: Array<{ questId: string; edit: (q: Rec) => Rec }>;
  /** Drawn strings to add. */
  strings: Array<{ from: string; to: string; rel: string; hidden?: { by_quest: string; told_by?: string } }>;
  /** Lore to make readable where the pattern says it is found (on a map
   *  object — spot null = no free object found, place it by hand — or in
   *  a dungeon's lore list), and quests to put on their giver's cell. */
  placements: Array<
    | { loreId: string; mapId: string; spot: { col: number; row: number; tile: string } | null }
    | { loreId: string; dungeonId: string }
    /** A quest given by an NPC: tag the cell they stand on (null = not
     *  placed on any map yet). */
    | { questId: string; npcId: string; at: { mapId: string; col: number; row: number } | null }
  >;
}

/** Tile words for objects a party can read lore from, best first. */
const READABLE = ["notice", "book", "shelf", "lectern", "plaque", "sign", "desk", "table", "counter", "bar", "altar", "statue", "grave", "fireplace"];
/** Fields that already make a cell do something. */
const BUSY = ["npc", "lore", "quest", "board", "link", "counter", "dungeon", "encounter", "spawn", "item"];

/** A map object to carry lore: a free cell whose tile reads as a
 *  readable object (a notice, shelf, table…) and that the party can
 *  bump from a walkable neighbour. Best tile word first, then top-left. */
export function findLoreSpot(map: Rec): { col: number; row: number; tile: string } | null {
  const grid = Array.isArray(map.grid) ? (map.grid as Rec[][]) : [];
  let best: { col: number; row: number; tile: string; rank: number } | null = null;
  for (let row = 0; row < grid.length; row++) {
    for (let col = 0; col < (grid[row]?.length ?? 0); col++) {
      const cell = grid[row][col];
      if (!cell || BUSY.some((k) => cell[k])) continue;
      const tile = `${str(cell.id)} ${str(cell.name)}`.toLowerCase();
      const rank = READABLE.findIndex((w) => tile.includes(w));
      if (rank < 0) continue;
      const near = [[0, 1], [1, 0], [0, -1], [-1, 0]].some(([dc, dr]) => {
        const n = grid[row + dr]?.[col + dc];
        return n && n.walkable === true && !n.npc; // someone standing there would block the bump
      });
      if (!near) continue;
      if (!best || rank < best.rank) best = { col, row, tile: str(cell.name) || str(cell.id), rank };
    }
  }
  return best ? { col: best.col, row: best.row, tile: best.tile } : null;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "x";
function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
  taken.add(id);
  return id;
}

/**
 * Plan what using `idea` with `form` adds. Pure: the board writes the
 * plan's drafts and story.json, then re-reads the module. `taken` are
 * card ids in use beyond `g` (an adventure's storyboard is part of it).
 */
export function planIdea(idea: StoryIdea, form: IdeaForm, g: StoryGraph, input: StoryInput, taken: Iterable<string> = []): IdeaPlan {
  const p = idea.pattern;
  const plan: IdeaPlan = { roleCards: {}, cards: [], quests: [], lore: [], questEdits: [], strings: [], placements: [] };
  const takenCards = new Set([...g.nodes.map((n) => n.id), ...taken]);
  const takenQuests = new Set(input.quests.map((q) => str(q.id)));
  const takenLore = new Set(input.lore.map((l) => str(l.id)));
  const nodeOf = new Map(g.nodes.map((n) => [n.id, n]));

  // Resolve every role to a card id (existing or created here).
  const cardFor: Record<string, string> = { [p.starts_from]: idea.anchor };
  for (const role of p.roles) {
    if (role.name === p.starts_from) continue;
    const choice = form.roles[role.name];
    if (choice && "card" in choice && nodeOf.has(choice.card)) {
      cardFor[role.name] = choice.card;
      continue;
    }
    const label = choice && "name" in choice && choice.name.trim() ? choice.name.trim() : `[${role.name}]`;
    const text = (form.text[role.name] ?? "").trim();
    if (role.kinds.includes("quest") && role.kinds.length === 1) {
      const id = uniqueId(slug(label.replace(/[[\]]/g, "")), takenQuests);
      // A payoff with two targets is a choice: done when either is.
      const choice = p.payoff?.quest === role.name && !!p.payoff.or;
      plan.quests.push({ id, name: label, description: text, tags: [], steps: [], ...(choice ? { complete_on: "any" } : {}) });
      cardFor[role.name] = `quest:${id}`;
    } else if (role.kinds.includes("lore") && role.kinds.length === 1) {
      const id = uniqueId(slug(label.replace(/[[\]]/g, "")), takenLore);
      plan.lore.push({ id, name: label, tags: [], xp: 25, paragraphs: [text || UNWRITTEN] });
      cardFor[role.name] = `lore:${id}`;
    } else {
      const kind = (role.kinds.find((k) => (DRAWN_KINDS as string[]).includes(k)) ?? "secret") as StoryNodeKind;
      const id = uniqueId(`card:${slug(label.replace(/[[\]]/g, ""))}`, takenCards);
      const note = [p.prompts[role.name], text].filter(Boolean).join(" — ");
      plan.cards.push({ id, kind, label, ...(note ? { note } : {}) });
      cardFor[role.name] = id;
    }
  }

  plan.roleCards = cardFor;
  const realId = (cardId: string, prefix: string) => (cardId.startsWith(prefix) ? cardId.slice(prefix.length) : null);
  const newQuest = (cardId: string) => plan.quests.find((q) => `quest:${q.id}` === cardId);
  /** Apply a change to a quest, new (in the plan) or existing (an edit). */
  const editQuest = (cardId: string, edit: (q: Rec) => Rec) => {
    const created = newQuest(cardId);
    if (created) Object.assign(created, edit({ ...created }));
    else {
      const qid = realId(cardId, "quest:");
      if (qid) plan.questEdits.push({ questId: qid, edit });
    }
  };
  const npcRecord = (cardId: string) => {
    const id = realId(cardId, "npc:");
    return id ? input.npcs.find((x) => str(x.id) === id) : undefined;
  };

  for (const a of p.adds) {
    if ("set" in a) {
      if (a.set === "locked line") {
        const line = (form.text["locked line"] ?? "").trim();
        // The quest it gates: the selected card if it is a quest, else
        // the pattern's first quest role.
        const quest = idea.anchor.startsWith("quest:")
          ? idea.anchor
          : cardFor[p.roles.find((r) => r.kinds.includes("quest") && cardFor[r.name]?.startsWith("quest:"))?.name ?? ""];
        if (line && quest) {
          editQuest(quest, (q) => ({ ...q, locked_dialog: line }));
        }
      }
      continue;
    }
    const from = cardFor[a.from];
    const to = cardFor[a.to];
    if (!from || !to || from === to) continue;
    // Already joined by this relation? Nothing to add.
    if (g.edges.some((e) => e.from === from && e.to === to && e.rel === a.rel)) continue;
    const rel = a.rel.toLowerCase();
    if (rel === "unlocks" && from.startsWith("quest:") && to.startsWith("quest:")) {
      const before = from.slice(6);
      editQuest(to, (q) => {
        const req = Array.isArray(q.requires) ? (q.requires as string[]) : [];
        return req.includes(before) ? q : { ...q, requires: [...req, before] };
      });
      continue;
    }
    // One objective per quest: a quest that already has one keeps it,
    // and the idea's meet/defeat stays a drawn string to chain later.
    const hasObjective = (qid: string) => {
      const q = plan.quests.find((x) => `quest:${str(x.id)}` === qid) ?? input.quests.find((x) => `quest:${str(x.id)}` === qid);
      return Array.isArray(q?.steps) && (q?.steps as unknown[]).length > 0;
    };
    const isChoice = (qid: string) => {
      const q = plan.quests.find((x) => `quest:${str(x.id)}` === qid);
      return q?.complete_on === "any";
    };
    if ((rel === "meet" || rel === "defeat") && from.startsWith("quest:") && hasObjective(from) && !isChoice(from)) {
      plan.strings.push({ from, to, rel: a.rel });
      continue;
    }
    if (rel === "meet" && from.startsWith("quest:") && realId(to, "npc:")) {
      const npcId = realId(to, "npc:") as string;
      editQuest(from, (q) => ({
        ...q,
        steps: [...((q.steps as Rec[]) ?? []), { id: `${str(q.id)}_meet_${npcId}`, name: `Find ${nodeOf.get(to)?.label ?? npcId}`, kind: "meet", npc_id: npcId }],
      }));
      continue;
    }
    if (rel === "defeat" && from.startsWith("quest:") && realId(to, "enc:")) {
      const encId = realId(to, "enc:") as string;
      editQuest(from, (q) => ({
        ...q,
        steps: [...((q.steps as Rec[]) ?? []), { id: `${str(q.id)}_defeat_${encId}`, name: `Defeat ${nodeOf.get(to)?.label ?? encId}`, kind: "kill", encounter_id: encId }],
      }));
      continue;
    }
    if (rel === "found in" && from.startsWith("lore:")) {
      const loreId = from.slice(5);
      const mapId = realId(to, "map:");
      const dungeonId = realId(to, "dungeon:");
      const map = mapId ? input.maps.find((m) => str(m.id) === mapId) : undefined;
      if (map) {
        plan.placements.push({ loreId, mapId: mapId as string, spot: findLoreSpot(map) });
        continue;
      }
      if (dungeonId && input.dungeons.some((d) => str(d.id) === dungeonId)) {
        plan.placements.push({ loreId, dungeonId });
        continue;
      }
    }
    if (rel === "gives" && to.startsWith("quest:") && npcRecord(from)) {
      // The NPC gives the quest by standing on a cell tagged with it:
      // tag the cell they stand on (their first placement).
      const npcId = str((npcRecord(from) as Rec).id);
      const questId = to.slice("quest:".length);
      let at: { mapId: string; col: number; row: number } | null = null;
      for (const m of input.maps) {
        const grid = Array.isArray(m.grid) ? (m.grid as unknown[]) : [];
        grid.forEach((row, r) => {
          if (at || !Array.isArray(row)) return;
          const c = (row as Rec[]).findIndex((cell) => cell && str(cell.npc) === npcId);
          if (c >= 0) at = { mapId: str(m.id), col: c, row: r };
        });
        if (at) break;
      }
      plan.placements.push({ questId, npcId, at });
      editQuest(to, (q) => (str(q.start_dialog) ? q : { ...q, start_dialog: str(q.description) }));
      // Keep the string too: the board draws the giver as its own card,
      // and this is what ties the quest to the NPC in the story.
      plan.strings.push({ from, to, rel: a.rel });
      continue;
    }
    const hide = p.reveal?.hidden.some((h) => h.from === a.from && h.rel === a.rel && h.to === a.to);
    const byQuest = p.payoff ? cardFor[p.payoff.quest] : undefined;
    const teller = p.reveal?.by ? cardFor[p.reveal.by] : undefined;
    plan.strings.push({ from, to, rel: a.rel, ...(hide && byQuest ? { hidden: { by_quest: byQuest, ...(teller ? { told_by: teller } : {}) } } : {}) });
  }
  return plan;
}

/** Token bindings for seeding a pattern's fragments: the module's
 *  tokens, with role names that are tokens ({villain}, {item},
 *  {place}…) bound to the cards in those roles. */
export function roleTokens(p: StoryPattern, names: Record<string, string>, moduleTokens: Record<string, string>): Record<string, string> {
  const t: Record<string, string> = { ...moduleTokens };
  for (const r of p.roles) {
    const raw = names[r.name];
    if (!raw || raw.startsWith("[")) continue;
    // Token values carry a lower-case "the"; filling capitalizes it at
    // the start of a sentence.
    const v = raw.replace(/^The /, "the ");
    if (/villain/.test(r.name)) t.villain = v;
    if (r.kinds.length === 1 && r.kinds[0] === "item") t.item = v;
    if (r.kinds.length === 1 && r.kinds[0] === "place") t.place = v;
    if (r.name === "town") t.town = v;
    if (r.kinds.length === 1 && r.kinds[0] === "person" && r.name === p.starts_from) t.npc = v;
  }
  return t;
}
