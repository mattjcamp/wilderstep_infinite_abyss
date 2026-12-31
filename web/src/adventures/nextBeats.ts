/**
 * What the storyboard suggests for the selected card:
 *
 *   - `suggestBeats`: Story Situations (patterns.json) told with the
 *     cards around it, each ready to add as the next beat;
 *   - `related`: records and cards tied to it elsewhere in the module
 *     that aren't on this storyboard yet.
 *
 * Pure: the storyboard writes what is chosen.
 */

import { newBeat, parseRef, stepsOf, type Adventure, type Beat } from "./adventure";
import { withGoalFloor } from "./placing";
import { contradicts, type StoryPattern } from "../story/ideas";
import type { StoryGraph, StoryInput, StoryNode } from "../story/derive";
import type { StorySuggestion } from "../story/suggest";

type Rec = Record<string, unknown>;

export interface BeatSuggestion {
  pattern: StoryPattern;
  /** role → the card that plays it. */
  cast: Record<string, string>;
  /** The situation in words: "Goblins carried a captive off to…". */
  text: string;
}

const QUESTS_ARE_HELP = /\b(asks? for|begs for) $/;
/** Role names that don't read well after "a". */
const SOMEONE_NEW: Record<string, string> = {
  kin: "a relative", harm: "harm", corruption: "corruption", "restless dead": "the restless dead",
  first: "one person", second: "another", decider: "someone", person: "someone", goods: "goods",
  missing: "someone", ward: "someone", petitioner: "a villager", seeker: "a stranger", lore: "an old record", site: "a hidden place",
};
const newOne = (role: string) => SOMEONE_NEW[role] ?? `${/^[aeiou]/i.test(role) ? "an" : "a"} ${role}`;
const again = (role: string) => (/^(someone|one person|another)$/.test(newOne(role)) ? "they" : `the ${newOne(role).replace(/^(an?|the) /, "")}`);

/** The situation's sentence with known roles named and the rest as
 *  "a raider", then "the raider". */
export function situationText(p: StoryPattern, names: Record<string, string>): string {
  const said = new Set<string>();
  // "In a theft, …" says nothing until the event has a name.
  const unnamed = (role: string) => !names[role.toLowerCase()] && p.roles.some((r) => r.name === role.toLowerCase() && r.kinds.join() === "event");
  const shape = p.shape
    .replace(/^In \[([^\]]+)\], /, (m, role: string) => (unnamed(role) ? "" : m))
    .replace(/ in \[([^\]]+)\]/g, (m, role: string) => (unnamed(role) ? "" : m));
  const text = shape.replace(/\[([^\]]+)\]/g, (_m, raw: string, at: number, all: string) => {
    const role = raw.toLowerCase();
    if (names[role]) return names[role];
    if (role === p.payoff?.quest && QUESTS_ARE_HELP.test(all.slice(0, at))) return "help";
    if (said.has(role)) return again(role);
    said.add(role);
    return newOne(role);
  });
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

const isStory = (n: StoryNode | undefined): n is StoryNode => !!n && n.kind !== "quest" && n.kind !== "board" && !n.flags.includes("missing") && n.id !== "dungeon:*";

/** Where a beat's goal is. The board has no card for it unless the
 *  adventure links it. */
const goalPlaces = (b: Beat | undefined): string[] =>
  stepsOf(b).flatMap((s) => [...(s.dungeon_id ? [`dungeon:${String(s.dungeon_id)}`] : []), ...(s.map_id ? [`map:${String(s.map_id)}`] : [])]);

/** The cards a suggestion for `id` can be about (`anchors`), and those
 *  that may fill its other roles: the rest of the same beats. */
function around(id: string, a: Adventure, board: StoryGraph, whole: StoryGraph) {
  const byId = new Map(whole.nodes.map((n) => [n.id, n]));
  const places = (quests: string[]) => quests.flatMap((q) => goalPlaces(a.beats.find((b) => `quest:${b.id}` === q)));
  const next = (x: string) => board.edges.flatMap((e) => (e.from === x ? [e.to] : e.to === x ? [e.from] : []));
  const quests = id.startsWith("quest:") ? [id] : next(id).filter((x) => x.startsWith("quest:"));
  const near = [...new Set([...next(id), ...quests.flatMap(next), ...places(quests)])].filter((x) => x !== id);
  const cards = (ids: string[]) => ids.map((x) => byId.get(x)).filter(isStory);
  return id.startsWith("quest:")
    ? { anchors: cards(next(id)), others: cards(near.flatMap((x) => (x.startsWith("quest:") ? [] : [x, ...next(x)]))) }
    : { anchors: cards([id]), others: cards(near) };
}

/** A place or item isn't a secret someone knows, and a character isn't
 *  cast as the villain when a creature could be. */
const plays = (role: { name: string; kinds: string[] }, n: StoryNode) =>
  !(role.name === "secret" && n.kind !== "secret") && !(/^(villain|threat)$/.test(role.name) && n.kind === "person" && role.kinds.includes("creature"));

/** Situations that fit around card `id`, best first. */
export function suggestBeats(id: string, patterns: readonly StoryPattern[], a: Adventure, board: StoryGraph, whole: StoryGraph): BeatSuggestion[] {
  const { anchors, others } = around(id, a, board, whole);
  const fought = new Set(a.beats.flatMap(stepsOf).filter((s) => s.kind === "kill").map((s) => `enc:${String(s.encounter_id)}`));
  const out: Array<BeatSuggestion & { score: number }> = [];
  for (const p of patterns) {
    if (!p.payoff) continue;
    const quest = p.payoff.quest;
    const roles = p.roles.filter((r) => r.name !== quest);
    let best: (BeatSuggestion & { score: number }) | null = null;
    for (const anchor of anchors) {
      for (const role of roles) {
        if (!role.kinds.includes(anchor.kind) || contradicts(p, role.name, anchor, board)) continue;
        if (!plays(role, anchor)) continue;
        const cast: Record<string, string> = { [role.name]: anchor.id };
        for (const r of roles) {
          if (cast[r.name]) continue;
          const card = [...anchors, ...others].find((n) => r.kinds.includes(n.kind) && plays(r, n) && !Object.values(cast).includes(n.id) && !contradicts(p, r.name, n, board, cast));
          if (card) cast[r.name] = card.id;
        }
        const filled = Object.keys(cast).length;
        // Concrete ones first; then those about this card, and those
        // whose goal is already known.
        const score = filled * 2 - (roles.length - filled) + (role.name === p.starts_from ? 2 : 0) + (p.payoff.target && cast[p.payoff.target] ? 1 : 0)
          // A fight the adventure already has isn't news.
          - (p.payoff.objective === "defeat" && fought.has(cast[p.payoff.target ?? ""]) ? 6 : 0);
        if (!best || score > best.score) best = { pattern: p, cast, text: "", score };
      }
    }
    if (best) out.push(best);
  }
  const named = (n: StoryNode | undefined, id: string) => (n?.kind === "item" && !/^(the|an?) /i.test(n.label) ? `the ${n.label}` : n?.label ?? id);
  return out
    .sort((a, b) => b.score - a.score || a.pattern.id.localeCompare(b.pattern.id))
    .map(({ pattern, cast }) => ({ pattern, cast, text: situationText(pattern, Object.fromEntries(Object.entries(cast).map(([r, c]) => [r, named(whole.nodes.find((n) => n.id === c), c)]))) }));
}

/** The beat a suggestion becomes, and the adventure with it in place:
 *  after the selected beat, or the last beat the card is part of. It
 *  never comes after the beat that ends the main adventure. */
export function withSuggestedBeat(a: Adventure, all: readonly Adventure[], s: BeatSuggestion, selected: string, board: StoryGraph, input: StoryInput): { adventure: Adventure; beat: Beat } {
  const touches = (b: Beat) => selected.startsWith("quest:") ? selected === `quest:${b.id}` : board.edges.some((e) => (e.from === selected && e.to === `quest:${b.id}`) || (e.to === selected && e.from === `quest:${b.id}`));
  let at = a.beats.map(touches).lastIndexOf(true);
  if (at < 0) at = a.beats.length - 1;
  if (a.beats[at]?.main_quest) at -= 1;
  const before = a.beats.slice(0, at + 1);
  const { pattern: p, cast } = s;
  // The ids are unique in the whole module, not only before this beat.
  const beat = newBeat(p.name, { ...a, beats: before }, all);
  const name = p.name;
  const kind = { meet: "meet", rescue: "free", defeat: "kill" }[p.payoff?.objective ?? "meet"];
  const goal = (role: string | undefined, i: number): Rec => {
    const target = role && cast[role] ? parseRef(cast[role]) : null;
    let step: Rec = { id: `${beat.id}_goal${i ? `_${i + 1}` : ""}`, name: i ? `${name} ${i + 1}` : name, kind };
    if (target?.model === "npcs" && kind !== "kill") step.npc_id = target.id;
    if (target?.model === "encounters" && kind === "kill") step.encounter_id = target.id;
    // Someone held or hiding in a dungeon is on its bottom floor.
    const lair = Object.values(cast).map(parseRef).find((r) => r?.model === "dungeons");
    const levels = input.dungeons.find((d) => d.id === lair?.id)?.levels;
    if (lair && kind !== "meet") step = withGoalFloor(step, { dungeon: lair.id, level: Math.max(0, (Array.isArray(levels) ? levels.length : 1) - 1) });
    return step;
  };
  const next: Beat = {
    ...beat,
    // A situation with something to find out doesn't give it away.
    description: p.reveal ? "" : s.text,
    steps: [p.payoff?.target, ...(p.payoff?.or ? [p.payoff.or] : [])].map(goal),
    ...(p.payoff?.or ? { complete_on: "any" } : {}),
  };
  return { beat: next, adventure: { ...a, beats: [...before, next, ...a.beats.slice(at + 1)] } };
}

export interface Related {
  id: string;
  label: string;
  kind: StoryNode["kind"];
  /** Why it is offered: "in North Post", "named in Richard's dialog". */
  because: string;
}

/** Things tied to card `id` that aren't on this storyboard: what stands
 *  in the same place, what it is strung to, what the writing names. */
export function related(id: string, a: Adventure, board: StoryGraph, whole: StoryGraph, mentions: readonly StorySuggestion[]): Related[] {
  const on = new Set(board.nodes.map((n) => n.id));
  const byId = new Map(whole.nodes.map((n) => [n.id, n]));
  const label = (x: string) => byId.get(x)?.label ?? x;
  const out = new Map<string, Related>();
  const offer = (x: string, because: string) => {
    const n = byId.get(x);
    if (on.has(x) || out.has(x) || !isStory(n) || !(x.startsWith("card:") || parseRef(x))) return;
    if (n.flags.some((f) => f === "animal" || f === "performer")) return;
    out.set(x, { id: x, label: n.label, kind: n.kind, because });
  };
  // A beat's neighbours are what its people and places bring in.
  const from = id.startsWith("quest:") ? [id, ...around(id, a, board, whole).anchors.map((n) => n.id)] : [id];
  for (const x of from) {
    for (const e of whole.edges) if (e.drawn && (e.from === x || e.to === x)) offer(e.from === x ? e.to : e.from, `${label(e.from)} ${e.rel} ${label(e.to)}`);
    for (const m of mentions) {
      if (m.from === x) offer(m.to, `named in ${m.where}`);
      if (m.to === x) offer(m.from, `names ${label(x)}`);
    }
    for (const e of whole.edges) if (!e.drawn && (e.from === x || e.to === x)) offer(e.from === x ? e.to : e.from, e.from === x ? (e.kind === "space" ? `${label(x)} is there` : `${label(x)} ${e.rel} it`) : `${e.rel} ${label(x)}`);
  }
  return [...out.values()];
}
