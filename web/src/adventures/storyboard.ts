/**
 * An adventure's storyboard: the Story Board's graph cut down to the
 * cards of one adventure. On it are
 *
 *   - its beats, and what the game data ties them to (givers, notice
 *     boards, goals);
 *   - the records it links to (cast and villain);
 *   - cards drawn on its storyboard (`adventure` on the card), and older
 *     drawn cards that belong to no adventure but are strung to one of
 *     the above.
 *
 * All storyboards share the module's story.json, so a string drawn on
 * one shows wherever both its cards do. Pure.
 */

import { linkedRefs, type Adventure } from "./adventure";
import { MENTIONS } from "../story/suggest";
import type { DrawnString, StoryAnnotations, StoryGraph } from "../story/derive";

export function storyboardIds(a: Adventure, all: readonly Adventure[], g: StoryGraph, story: StoryAnnotations): Set<string> {
  const known = new Set(g.nodes.map((n) => n.id));
  const beats = new Set(a.beats.map((b) => `quest:${b.id}`));
  const ids = new Set([...beats, ...linkedRefs(a)].filter((id) => known.has(id)));
  for (const e of g.edges) {
    if (e.kind !== "story" || e.drawn) continue;
    if (beats.has(e.from) && !e.to.startsWith("quest:")) ids.add(e.to);
    if (beats.has(e.to) && !e.from.startsWith("quest:")) ids.add(e.from);
  }
  const owner = (adventure: string | undefined) => (all.some((x) => x.id === adventure) ? adventure : undefined);
  const free = new Set(story.cards.filter((c) => !owner(c.adventure)).map((c) => c.id));
  for (const c of story.cards) if (c.adventure === a.id) ids.add(c.id);
  // A free card can hang on another free card: repeat until none joins.
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of story.strings) {
      for (const [card, other] of [[s.from, s.to], [s.to, s.from]]) {
        if (free.has(card) && !ids.has(card) && ids.has(other)) {
          ids.add(card);
          grew = true;
        }
      }
    }
  }
  return ids;
}

/** The graph the storyboard shows: one thread (the adventure), its
 *  beats in the adventure's order, and cards tied to no beat apart. */
export function storyboardGraph(a: Adventure, all: readonly Adventure[], g: StoryGraph, story: StoryAnnotations): StoryGraph {
  const ids = storyboardIds(a, all, g, story);
  const edges = g.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  const order = new Map(a.beats.map((b, i) => [`quest:${b.id}`, i]));
  const tied = new Set([...order.keys()].filter((id) => ids.has(id)));
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of edges) {
      if (e.kind !== "story" || (e.drawn && e.rel === MENTIONS) || tied.has(e.from) === tied.has(e.to)) continue;
      tied.add(e.from).add(e.to);
      grew = true;
    }
  }
  const shared = new Set(all.filter((o) => o.id !== a.id).flatMap(linkedRefs));
  return {
    nodes: g.nodes.filter((n) => ids.has(n.id)).map((n) => {
      const beat = order.get(n.id);
      const flags = n.flags.filter((f) => !f.startsWith("stage "));
      if (beat !== undefined) flags.push(`beat ${beat + 1}`);
      if (shared.has(n.id)) flags.push("shared");
      return { ...n, flags, thread: tied.has(n.id) ? 0 : -1, stage: beat };
    }),
    edges,
    threads: a.beats.length ? [{ index: 0, quests: [a.name], main: a.kind === "main", side: a.kind === "side" }] : [],
    checks: g.checks.filter((c) => c.nodes.length === 1 && ids.has(c.nodes[0])),
  };
}

/** Cards strung by hand to this storyboard that aren't on it, with the
 *  string that says so. Other adventures' beats stay on their own. */
export function nearbyCards(board: StoryGraph, g: StoryGraph): Array<{ id: string; label: string; because: string }> {
  const on = new Set(board.nodes.map((n) => n.id));
  const label = new Map(g.nodes.map((n) => [n.id, n.label]));
  const out = new Map<string, { id: string; label: string; because: string }>();
  for (const e of g.edges) {
    if (!e.drawn || on.has(e.from) === on.has(e.to)) continue;
    const id = on.has(e.from) ? e.to : e.from;
    if (id.startsWith("quest:") || out.has(id)) continue;
    out.set(id, { id, label: label.get(id) ?? id, because: `${label.get(e.from) ?? e.from} ${e.rel} ${label.get(e.to) ?? e.to}` });
  }
  return [...out.values()];
}

/** Strings on this storyboard whose other card is gone. */
export function brokenStrings(board: StoryGraph, g: StoryGraph, story: StoryAnnotations): DrawnString[] {
  const on = new Set(board.nodes.map((n) => n.id));
  const known = new Set(g.nodes.map((n) => n.id));
  return story.strings.filter((s) => (on.has(s.from) && !known.has(s.to)) || (on.has(s.to) && !known.has(s.from)));
}

/** Drawn cards this story depends on that the game never mentions. */
export const unbuiltCards = (board: StoryGraph) =>
  board.nodes.filter((n) => n.flags.includes("drawn") && !n.flags.includes("told") && n.thread >= 0);
