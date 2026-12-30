/**
 * Adventures (adventures.json) — one complete story set in the
 * module's world: a premise, a villain, a cast, and beats.
 *
 * An adventure LINKS to game records and never copies them. Links use
 * the Story Board's card ids (npc:bjorn, map:town_1, enc:the_orc_king…),
 * so the board and the adventure talk about the same things. Its beats
 * are its own: each is a whole quest record (goal, text, rewards, what
 * starts it), which the game plays as a quest (beats.ts).
 *
 * Pure: no storage, no React.
 */

import { questsFromAdventures, slug } from "./beats";
import { aboutPerson } from "../play/adventurePlaces";
import { canUseFloors, goalFloor, goalPlaceProblem, goalSpots, goalSpotUse, loreReadAt, meetPlaceProblem, withGoalFloor, withGoalSpots } from "./placing";
import { wordsWhenMet, type MeetBeat } from "../play/meetWords";
import { deriveStoryGraph, EMPTY_ANNOTATIONS, type StoryGraph, type StoryInput, type StoryNode } from "../story/derive";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Rec[]) : []);

/** One goal of an adventure: a quest record, stored in the adventure. */
export type Beat = Rec & {
  /** Unique in the module: saves, cells and triggers name it. */
  id: string;
  /** What the party knows after this beat that it didn't before. The
   *  quest log shows it once the beat is done. */
  learned?: string;
};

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
    beats: arr(raw.beats).filter((b) => str(b.id)) as Beat[],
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
  { kind: "free", label: "Free a prisoner" },
  { kind: "kill", label: "Defeat" },
  { kind: "retrieve", label: "Find an item" },
  { kind: "discover", label: "Reach a place" },
  { kind: "reach", label: "Explore a dungeon" },
  { kind: "read_lore", label: "Read lore" },
  { kind: "clear_dungeon", label: "Clear dungeons" },
];

const field = (s: Rec, k: string) => str(s[k]) || str((s.params as Rec | undefined)?.[k]);

/** One goal in words: "Defeat The Orc King in the tower". */
export function goalText(step: Rec, input: StoryInput): string {
  const kind = str(step.kind);
  const map = field(step, "map_id");
  const place = map ? `map:${map}` : field(step, "dungeon_id") ? `dungeon:${field(step, "dungeon_id")}` : "";
  const where = place ? ` in ${refName(place, input)}` : "";
  const count = Number(step.count ?? 1);
  const name = (prefix: string, key: string) => (field(step, key) ? refName(`${prefix}:${field(step, key)}`, input) : "…");
  switch (kind) {
    case "meet": return `Meet ${name("npc", "npc_id")}`;
    case "free": return `Free ${name("npc", "npc_id")}${where}`;
    case "kill": return `Defeat ${name("enc", "encounter_id")}${count > 1 ? ` ×${count}` : ""}${where}`;
    case "retrieve":
    case "collect": return `Find ${name("item", "item_id")}${where}`;
    case "discover": return `Reach ${map ? refName(`map:${map}`, input) : "…"}`;
    case "reach": return `Explore ${name("dungeon", "dungeon_id")}`;
    case "read_lore": return `Read ${name("lore", "lore_id")}`;
    case "clear_dungeon": return field(step, "dungeon_id") ? `Clear ${name("dungeon", "dungeon_id")}` : count > 1 ? `Clear any ${count} dungeons` : "Clear any dungeon";
    default: return str(step.name) || kind || "No goal yet";
  }
}

export const stepsOf = (quest: Rec | undefined): Rec[] => arr(quest?.steps);

/** Who says a beat's lines (play/meetWords.ts). */
export function meetBeat(beat: Rec, g: StoryGraph): MeetBeat {
  return {
    given: g.edges.some((e) => e.rel === "gives" && e.to === `quest:${str(beat.id)}`),
    posted: Array.isArray(beat.boards) && beat.boards.length > 0,
    start: str(beat.start_dialog),
    end: str(beat.end_dialog),
  };
}

/** The name of someone the party must meet who has nothing to say about it. */
function silentMeeting(beat: Rec, g: StoryGraph, input: StoryInput): string | null {
  for (const s of stepsOf(beat)) {
    const npc = aboutPerson(s.kind) ? input.npcs.find((n) => n.id === field(s, "npc_id")) : undefined;
    if (npc && !wordsWhenMet(str(s.meet_dialog), meetBeat(beat, g))) return str(npc.name) || str(npc.id);
  }
  return null;
}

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

/** A new beat: one goal, opening after the beat before it. */
export function newBeat(name: string, a: Adventure, all: readonly Adventure[]): Beat {
  const id = slug(name, new Set(all.flatMap((x) => x.beats.map((b) => b.id))));
  const before = a.beats.at(-1)?.id;
  return {
    id,
    name,
    description: "",
    tags: [],
    ...(before ? { start_triggers: [{ kind: "quest_done", quest_id: before }] } : {}),
    steps: [{ id: `${id}_goal`, name, kind: "meet" }],
  };
}

/** The goal fields of a step, reset for a new kind. */
export function withGoalKind(step: Rec, kind: string): Rec {
  const { id, name, description, tags, rewards } = step;
  const next = Object.fromEntries(Object.entries({ id, name, kind, description, tags, rewards }).filter(([, v]) => v !== undefined));
  // Meeting someone or freeing them: the same person, place and words.
  if (aboutPerson(step.kind) && aboutPerson(kind)) {
    const { npc_id, meet_dialog, location_kind, map_id, col, row, dungeon_id, dungeon_level } = step;
    return Object.fromEntries(Object.entries({ ...next, npc_id, meet_dialog, location_kind, map_id, col, row, dungeon_id, dungeon_level }).filter(([, v]) => v !== undefined));
  }
  // A fight, an item and a place to reach all sit somewhere: keep it.
  const explored = step.kind === "reach" && str(step.dungeon_id);
  const floor = explored ? { dungeon: explored, level: 0 } : goalFloor(step);
  if (floor && canUseFloors(goalSpotUse(kind))) return withGoalFloor(next, floor);
  return goalSpotUse(step.kind) && goalSpotUse(kind) ? withGoalSpots(next, str(step.map_id), goalSpots(step)) : next;
}

/** Add or remove "opens after `before`" on a quest. */
export function withOpensAfter(quest: Rec, before: string, add: boolean): Rec {
  const isIt = (t: Rec) => t.kind === "quest_done" && t.quest_id === before;
  const rest = arr(quest.start_triggers).filter((t) => !isIt(t));
  const next: Rec = { ...quest, start_triggers: add ? [...rest, { kind: "quest_done", quest_id: before }] : rest };
  if (!(next.start_triggers as Rec[]).length) delete next.start_triggers;
  return next;
}

/** A beat with a new name. Its one goal follows when it had the same name. */
export function withBeatName(beat: Rec, name: string): Rec {
  const steps = stepsOf(beat);
  const same = steps.length === 1 && str(steps[0].name) === str(beat.name);
  return { ...beat, name, ...(same ? { steps: [{ ...steps[0], name }] } : {}) };
}

/** Delete beats, and take "after" / "only once" links to them off the
 *  beats that stay (they could never open otherwise). */
export function withoutBeats(all: readonly Rec[], ids: ReadonlySet<string>): Rec[] {
  return all.map((a) => ({
    ...a,
    beats: arr(a.beats).filter((b) => !ids.has(str(b.id))).map((b) => {
      let next = b;
      for (const t of arr(b.start_triggers)) if (t.kind === "quest_done" && ids.has(str(t.quest_id))) next = withOpensAfter(next, str(t.quest_id), false);
      if (Array.isArray(b.requires) && b.requires.some((r) => ids.has(str(r)))) {
        const requires = b.requires.filter((r) => !ids.has(str(r)));
        next = { ...next, requires };
        if (!requires.length) delete next.requires;
      }
      return next;
    }),
  }));
}

/** Make one beat the end of the main adventure (its finale), or none. */
export function withFinale(all: readonly Rec[], beatId: string, on: boolean): Rec[] {
  return all.map((a) => ({
    ...a,
    beats: arr(a.beats).map((b) => {
      const { main_quest: _m, ...rest } = b;
      return on && b.id === beatId ? { ...b, main_quest: true } : b.main_quest && (on || b.id === beatId) ? rest : b;
    }),
  }));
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
      if (e.from === `quest:${b.id}`) add(e.to);
      if (e.to === `quest:${b.id}`) add(e.from);
    }
    for (const s of stepsOf(b)) {
      if (field(s, "map_id")) add(`map:${field(s, "map_id")}`);
    }
  }
  // Where a prisoner the party must meet or free is held.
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
  /** The beat it is about. */
  beat?: string;
  /** The goal to place on a map, when that fixes it. */
  place?: { beat: string; step: number };
}

export function adventureChecks(a: Adventure, all: readonly Adventure[], g: StoryGraph, input: StoryInput): AdventureCheck[] {
  const out: AdventureCheck[] = [];
  const add = (tab: AdventureCheck["tab"], message: string, beat?: string, step?: number) => {
    if (!out.some((c) => c.message === message)) out.push({ tab, message, ...(beat ? { beat } : {}), ...(beat && step !== undefined ? { place: { beat, step } } : {}) });
  };
  const nodes = new Map<string, StoryNode>(g.nodes.map((n) => [n.id, n]));

  if (!str(a.premise)) add("overview", "No premise yet: what is wrong in the world?");

  // Villain
  const v = a.villain ?? {};
  if (a.kind === "main" && !v.name && !v.npc && !v.fight) add("overview", "No villain yet.");
  else if ((v.name || v.npc) && !v.fight) add("overview", `${v.name || refName(v.npc as string, input)} has no fight.`);
  if (v.fight && recordOf(v.fight, input)) {
    const target = parseRef(v.fight)?.id;
    const sent = a.beats.some((b) => stepsOf(b).some((s) => s.kind === "kill" && field(s, "encounter_id") === target));
    if (!sent && !nodes.get(v.fight)?.at.length) add("overview", `The fight with ${v.name || refName(v.fight, input)} isn't on a map, and no beat sends the party to it.`);
  }

  // Beats
  if (!a.beats.length) add("beats", "No beats yet: the party has nothing to do.");
  if (a.kind === "main" && a.beats.length && !a.beats.some((b) => b.main_quest === true)) add("beats", "No beat ends this adventure: edit the last one and tick “Ends the main adventure”.");
  for (const q of a.beats) {
    const name = str(q.name) || q.id;
    const others = all.filter((o) => o.id !== a.id && o.beats.some((x) => x.id === q.id));
    if (others.length) add("beats", `${name} has the same id (${q.id}) as a beat of ${others.map((o) => o.name).join(" and ")}.`, q.id);
    if (!stepsOf(q).length) add("beats", `${name} has no goal.`, q.id);
    if (stepsOf(q).length > 1 && q.complete_on !== "any") add("beats", `${name} has ${stepsOf(q).length} goals: split it, so each beat has one.`, q.id);
    stepsOf(q).forEach((s, step) => {
      const person = meetPlaceProblem(s, input);
      if (person) add("beats", person, q.id, step);
      const place = goalPlaceProblem(s, input.maps, input.dungeons);
      if (place) add("beats", `${name}: ${place}.`, q.id, step);
      const lore = s.kind === "read_lore" ? field(s, "lore_id") : "";
      if (lore && recordOf(`lore:${lore}`, input) && !Object.values(loreReadAt(lore, input)).some((at) => at.length)) {
        add("beats", `${refName(`lore:${lore}`, input)} isn't placed anywhere the party can read it.`, q.id);
      }
    });
    const quiet = silentMeeting(q, g, input);
    if (quiet) add("beats", `${name}: write what ${quiet} says when ${stepsOf(q).some((s) => s.kind === "free") ? "freed" : "met"}.`, q.id);
    if (!str(q.description) && !str(q.start_dialog)) add("beats", `${name} has no text telling the party what to do.`, q.id);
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
    if (cell && !g.edges.some((e) => e.to === ref && (e.rel === "meet" || e.rel === "free"))) {
      add("beats", `${name} is held prisoner in ${nodes.get(cell.to)?.label ?? cell.to}, and no beat sends the party to find them.`);
    }
  }

  // The Story Board's own checks about these beats and records. Its
  // module-wide ones name many cards or none; those stay on the board.
  const beatIds = new Set(a.beats.map((b) => `quest:${b.id}`));
  for (const c of g.checks) {
    if (c.nodes.length !== 1 || / steps — the board shows|placed but tied to no quest|take part in no quest/.test(c.message)) continue;
    // Said above, with the button that fixes it.
    if (/has no target the board can show/.test(c.message) && out.some((o) => o.place && `quest:${o.place.beat}` === c.nodes[0])) continue;
    if (beatIds.has(c.nodes[0])) add("beats", /has no target the board can show/.test(c.message) ? `${nodes.get(c.nodes[0])?.label}: choose who or what the goal is about.` : c.message, c.nodes[0].slice("quest:".length));
    else if (refs.has(c.nodes[0]) && nodes.get(c.nodes[0]) && !nodes.get(c.nodes[0])?.flags.includes("missing")) add("cast", c.message);
  }
  return out;
}
