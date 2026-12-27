/**
 * Adventures (adventures.json) — one complete story set in the
 * module's world: a premise, a villain, a cast, and beats.
 *
 * An adventure LINKS to game records and never copies them. Links use
 * the Story Board's card ids (npc:bjorn, map:town_1, enc:the_orc_king…),
 * so the board and the adventure talk about the same things. A beat is
 * a quest record: the goal, its text and its rewards live in
 * quests.json, where the game already plays them; the adventure holds
 * the order and what the party learns.
 *
 * Gameplay never reads this file. Pure: no storage, no React.
 */

import { deriveStoryGraph, EMPTY_ANNOTATIONS, type StoryGraph, type StoryInput, type StoryNode } from "../story/derive";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Rec[]) : []);

export interface Beat {
  /** quests.json id. */
  quest: string;
  /** What the party knows after this beat that it didn't before. */
  learn?: string;
}

export interface CastLink {
  /** Card id of a game record: npc:…, map:…, dungeon:…, enc:…, spawn:…, item:…, lore:… */
  ref: string;
  /** Its part in this adventure ("asks for help", "lair", "boss"…). */
  role?: string;
  note?: string;
}

export interface Villain {
  name?: string;
  /** What they want. */
  goal?: string;
  /** The villain as someone who talks: npc:… */
  npc?: string;
  /** The villain as a fight: enc:… or spawn:… */
  fight?: string;
}

export interface Adventure {
  id: string;
  name: string;
  /** "main" carries the module's story; "side" stands on its own. */
  kind: "main" | "side";
  /** Suggested party levels, free text ("1-3"). */
  levels?: string;
  premise?: string;
  stakes?: string;
  opening?: string;
  ending?: string;
  villain?: Villain;
  beats: Beat[];
  cast: CastLink[];
}

/** Tolerant reader; fields this version doesn't know are kept. */
export function normalizeAdventure(raw: Rec): Adventure {
  return {
    ...raw,
    id: str(raw.id),
    name: str(raw.name) || str(raw.id),
    kind: raw.kind === "side" ? "side" : "main",
    beats: arr(raw.beats).filter((b) => str(b.quest)) as unknown as Beat[],
    cast: arr(raw.cast).filter((c) => str(c.ref)) as unknown as CastLink[],
  };
}

// ── Links ────────────────────────────────────────────────────────────

export type LinkModel = "maps" | "dungeons" | "npcs" | "encounters" | "spawns" | "items" | "lore";
const PREFIX: Record<string, LinkModel> = {
  map: "maps", dungeon: "dungeons", npc: "npcs", enc: "encounters", spawn: "spawns", item: "items", lore: "lore",
};

export function parseRef(ref: string): { model: LinkModel; id: string } | null {
  const i = ref.indexOf(":");
  const model = PREFIX[ref.slice(0, i)];
  const id = ref.slice(i + 1);
  return i > 0 && model && id && id !== "*" ? { model, id } : null;
}

export function recordOf(ref: string, input: StoryInput): Rec | undefined {
  const p = parseRef(ref);
  return p ? input[p.model].find((r) => r.id === p.id) : undefined;
}

export function refName(ref: string, input: StoryInput): string {
  return str(recordOf(ref, input)?.name) || parseRef(ref)?.id || ref;
}

/** Every record an adventure links to, villain included. */
export function linkedRefs(a: Adventure): string[] {
  return Array.from(new Set([...a.cast.map((c) => c.ref), a.villain?.npc ?? "", a.villain?.fight ?? ""].filter(Boolean)));
}

/** The story graph with every linked record on it, placed or not. */
export function adventureGraph(input: StoryInput, adventures: readonly Adventure[]): StoryGraph {
  return deriveStoryGraph(input, { ...EMPTY_ANNOTATIONS, pins: Array.from(new Set(adventures.flatMap(linkedRefs))) });
}

/** Other adventures that use the same record. */
export function alsoIn(ref: string, a: Adventure, all: readonly Adventure[]): Adventure[] {
  return all.filter((o) => o.id !== a.id && linkedRefs(o).includes(ref));
}

// ── Beats ────────────────────────────────────────────────────────────

export const GOAL_KINDS: Array<{ kind: string; label: string }> = [
  { kind: "meet", label: "Meet someone" },
  { kind: "kill", label: "Defeat" },
  { kind: "retrieve", label: "Find an item" },
  { kind: "discover", label: "Reach a place" },
  { kind: "reach", label: "Explore a dungeon" },
  { kind: "clear_dungeon", label: "Clear dungeons" },
];

const field = (s: Rec, k: string) => str(s[k]) || str((s.params as Rec | undefined)?.[k]);

/** One goal in words: "Defeat The Orc King in the tower". */
export function goalText(step: Rec, input: StoryInput): string {
  const kind = str(step.kind);
  const map = field(step, "map_id");
  const where = map ? ` in ${refName(`map:${map}`, input)}` : "";
  const count = Number(step.count ?? 1);
  const name = (prefix: string, key: string) => (field(step, key) ? refName(`${prefix}:${field(step, key)}`, input) : "…");
  switch (kind) {
    case "meet": return `Meet ${name("npc", "npc_id")}`;
    case "kill": return `Defeat ${name("enc", "encounter_id")}${count > 1 ? ` ×${count}` : ""}${where}`;
    case "retrieve":
    case "collect": return `Find ${name("item", "item_id")}${where}`;
    case "discover": return `Reach ${map ? refName(`map:${map}`, input) : "…"}`;
    case "reach": return `Explore ${name("dungeon", "dungeon_id")}`;
    case "clear_dungeon": return field(step, "dungeon_id") ? `Clear ${name("dungeon", "dungeon_id")}` : count > 1 ? `Clear any ${count} dungeons` : "Clear any dungeon";
    default: return str(step.name) || kind || "No goal yet";
  }
}

export const stepsOf = (quest: Rec | undefined): Rec[] => arr(quest?.steps);

/** How a beat opens, in words, from the game data. */
export function openings(questId: string, quest: Rec, g: StoryGraph, input: StoryInput): string[] {
  const label = (id: string) => g.nodes.find((n) => n.id === id)?.label ?? id;
  const quests = (id: string) => str(input.quests.find((q) => q.id === id)?.name) || id;
  const out: string[] = [];
  for (const e of g.edges) {
    if (e.rel === "gives" && e.to === `quest:${questId}`) out.push(`${label(e.from)} asks`);
    if (e.rel === "posted on" && e.from === `quest:${questId}`) {
      const at = g.nodes.find((n) => n.id === e.to)?.at[0];
      out.push(at ? `Notice board in ${refName(`map:${at.map}`, input)}` : "A notice board that isn't on any map");
    }
  }
  for (const t of arr(quest.start_triggers)) {
    if (t.kind === "game_start") out.push("When the game starts");
    if (t.kind === "enter_map") out.push(`On entering ${refName(`map:${str(t.map_id)}`, input)}`);
    if (t.kind === "leave_map") out.push(`On leaving ${refName(`map:${str(t.map_id)}`, input)}`);
    if (t.kind === "read_lore") out.push(`On reading ${refName(`lore:${str(t.lore_id)}`, input)}`);
    if (t.kind === "quest_done") out.push(`After ${quests(str(t.quest_id))}`);
  }
  return out;
}

export function slug(s: string, taken: ReadonlySet<string>): string {
  const base = s.toLowerCase().replace(/['’]/g, "").replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "untitled";
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
  return id;
}

/** A new beat's quest: one goal, opening after the beat before it. */
export function newBeatQuest(name: string, a: Adventure, quests: readonly Rec[]): Rec {
  const id = slug(name, new Set(quests.map((q) => str(q.id))));
  const before = a.beats.at(-1)?.quest;
  return {
    id,
    name,
    description: "",
    tags: [],
    ...(a.kind === "side" ? { side_quest: true } : {}),
    ...(before ? { start_triggers: [{ kind: "quest_done", quest_id: before }] } : {}),
    steps: [{ id: `${id}_goal`, name, kind: "meet" }],
  };
}

/** The goal fields of a step, reset for a new kind. */
export function withGoalKind(step: Rec, kind: string): Rec {
  const { id, name, description, tags, rewards } = step;
  return Object.fromEntries(Object.entries({ id, name, kind, description, tags, rewards }).filter(([, v]) => v !== undefined));
}

/** Add or remove "opens after `before`" on a quest. */
export function withOpensAfter(quest: Rec, before: string, add: boolean): Rec {
  const isIt = (t: Rec) => t.kind === "quest_done" && t.quest_id === before;
  const rest = arr(quest.start_triggers).filter((t) => !isIt(t));
  const next: Rec = { ...quest, start_triggers: add ? [...rest, { kind: "quest_done", quest_id: before }] : rest };
  if (!(next.start_triggers as Rec[]).length) delete next.start_triggers;
  return next;
}

/** Quests no adventure uses as a beat. */
export function looseQuests(quests: readonly Rec[], all: readonly Adventure[]): Rec[] {
  const used = new Set(all.flatMap((a) => a.beats.map((b) => b.quest)));
  return quests.filter((q) => str(q.id) && !used.has(str(q.id)));
}

/** Records the beats already involve that the adventure doesn't link. */
export function linksFromBeats(a: Adventure, g: StoryGraph, input: StoryInput): string[] {
  const have = new Set(linkedRefs(a));
  const out = new Set<string>();
  const add = (ref: string) => {
    if (!have.has(ref) && recordOf(ref, input)) out.add(ref);
  };
  for (const b of a.beats) {
    for (const e of g.edges) {
      if (e.kind !== "story") continue;
      if (e.from === `quest:${b.quest}`) add(e.to);
      if (e.to === `quest:${b.quest}`) add(e.from);
    }
    for (const s of stepsOf(input.quests.find((q) => q.id === b.quest))) {
      if (field(s, "map_id")) add(`map:${field(s, "map_id")}`);
    }
  }
  // Where a prisoner the party must meet is held.
  for (const e of g.edges) {
    if (e.rel === "held prisoner in" && (out.has(e.from) || have.has(e.from))) add(e.to);
  }
  return Array.from(out);
}

// ── What's missing before it can be played ───────────────────────────

export interface AdventureCheck {
  message: string;
  /** The view that fixes it. */
  tab: "overview" | "beats" | "cast";
}

export function adventureChecks(a: Adventure, all: readonly Adventure[], g: StoryGraph, input: StoryInput): AdventureCheck[] {
  const out: AdventureCheck[] = [];
  const add = (tab: AdventureCheck["tab"], message: string) => {
    if (!out.some((c) => c.message === message)) out.push({ tab, message });
  };
  const nodes = new Map<string, StoryNode>(g.nodes.map((n) => [n.id, n]));
  const quests = new Map(input.quests.map((q) => [str(q.id), q]));

  if (!str(a.premise)) add("overview", "No premise yet: what is wrong in the world?");

  // Villain
  const v = a.villain ?? {};
  if (a.kind === "main" && !v.name && !v.npc && !v.fight) add("overview", "No villain yet.");
  else if ((v.name || v.npc) && !v.fight) add("overview", `${v.name || refName(v.npc as string, input)} has no fight.`);
  if (v.fight && recordOf(v.fight, input)) {
    const target = parseRef(v.fight)?.id;
    const sent = a.beats.some((b) => stepsOf(quests.get(b.quest)).some((s) => s.kind === "kill" && field(s, "encounter_id") === target));
    if (!sent && !nodes.get(v.fight)?.at.length) add("overview", `The fight with ${v.name || refName(v.fight, input)} isn't on a map, and no beat sends the party to it.`);
  }

  // Beats
  if (!a.beats.length) add("beats", "No beats yet: the party has nothing to do.");
  for (const b of a.beats) {
    const q = quests.get(b.quest);
    if (!q) {
      add("beats", `Beat "${b.quest}" doesn't exist any more.`);
      continue;
    }
    const name = str(q.name) || b.quest;
    const others = all.filter((o) => o.id !== a.id && o.beats.some((x) => x.quest === b.quest));
    if (others.length) add("beats", `${name} is also a beat of ${others.map((o) => o.name).join(" and ")}.`);
    if (!stepsOf(q).length) add("beats", `${name} has no goal.`);
    if (stepsOf(q).length > 1 && q.complete_on !== "any") add("beats", `${name} has ${stepsOf(q).length} goals: split it, so each beat has one.`);
    for (const s of stepsOf(q)) {
      if ((s.kind === "discover" || s.kind === "retrieve") && field(s, "map_id") && (s.col ?? (s.params as Rec | undefined)?.col) === undefined) {
        add("beats", `${name}: pick the exact spot for "${goalText(s, input)}" in the Quests editor.`);
      }
    }
    if (!str(q.description) && !str(q.start_dialog)) add("beats", `${name} has no text telling the party what to do.`);
  }

  // Cast
  const refs = new Set(linkedRefs(a));
  for (const ref of refs) {
    const name = refName(ref, input);
    const where: AdventureCheck["tab"] = ref === v.npc || ref === v.fight ? "overview" : "cast";
    if (!recordOf(ref, input)) {
      add(where, `${name} is linked but doesn't exist any more.`);
      continue;
    }
    const n = nodes.get(ref);
    if (ref.startsWith("dungeon:") && n && !n.at.length) add(where, `${name} has no entrance on a map the party can reach.`);
    if (ref.startsWith("lore:") && n && !n.at.length && !g.edges.some((e) => e.from === ref && e.rel === "found in") && !input.items.some((i) => `lore:${str(i.lore)}` === ref)) {
      add(where, `${name} isn't placed anywhere the party can read it.`);
    }
    const cell = g.edges.find((e) => e.from === ref && e.rel === "held prisoner in");
    if (cell && !g.edges.some((e) => e.to === ref && e.rel === "meet")) {
      add("beats", `${name} is held prisoner in ${nodes.get(cell.to)?.label ?? cell.to}, and no beat sends the party to find them.`);
    }
  }

  // The Story Board's own checks about these beats and records. Its
  // module-wide ones name many cards or none; those stay on the board.
  const beatIds = new Set(a.beats.map((b) => `quest:${b.quest}`));
  for (const c of g.checks) {
    if (c.nodes.length !== 1 || / steps — the board shows|placed but tied to no quest|take part in no quest/.test(c.message)) continue;
    if (beatIds.has(c.nodes[0])) add("beats", /has no target the board can show/.test(c.message) ? `${nodes.get(c.nodes[0])?.label}: choose who or what the goal is about.` : c.message);
    else if (refs.has(c.nodes[0]) && nodes.get(c.nodes[0]) && !nodes.get(c.nodes[0])?.flags.includes("missing")) add("cast", c.message);
  }
  return out;
}
