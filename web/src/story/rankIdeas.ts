/**
 * Suggest mode, ranked (world_grammar.md, build step 6). Every story
 * pattern runs against every card on the board; the ideas that fit are
 * ranked so a few useful moves come first instead of a wall of them:
 *
 *   1. ideas that join a separate story thread to the main story
 *      (a role filled with a card from the other thread — the
 *      "missing link"),
 *   2. ideas that join two other threads, or bring a loose card (in no
 *      story) into one,
 *   3. ideas that close a story hole,
 *   4. the rest (flavor), more concrete ones (more roles already
 *      filled) first.
 *
 * A suggestion is an Idea with some roles filled in for you; using it
 * opens the Ideas form on the card it starts from, where every choice
 * can still be changed. Pure.
 */

import type { StoryGraph, StoryInput, StoryNode } from "./derive";
import { contradicts, ideasFor, villainFreeRoles, type StoryIdea, type StoryPattern } from "./ideas";

export interface RankedIdea {
  /** `idea:<pattern>><anchor>` — also the key stored when dismissed. */
  key: string;
  idea: StoryIdea;
  score: number;
  /** Why it ranks where it does, most important first. */
  reasons: string[];
  /** Strings it would draw from the starting card, for ghosting on
   *  the board: to a filled role's card, labeled with the relation. */
  ghosts: Array<{ from: string; to: string; rel: string }>;
}

const LINK_KINDS = new Set(["person", "creature", "item", "place", "dungeon", "lore", "quest", "event", "secret", "faction", "power"]);

/** `rand`, when given, breaks ties between equally good ideas at random
 *  (the roll); without it ties go by pattern ID (the editor). */
export function rankIdeas(
  patterns: StoryPattern[],
  graph: StoryGraph,
  input: StoryInput,
  dismissed: ReadonlySet<string> = new Set(),
  rand?: () => number,
): RankedIdea[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const main = graph.threads.find((t) => t.main)?.index ?? -2;
  const side = new Set(graph.threads.filter((t) => t.side).map((t) => t.index));
  const threadName = (i: number) => (i === main ? "the main story" : graph.threads[i]?.quests.join(" + ") || "a story");
  // How central a card is to its story: its story strings.
  const degree = new Map<string, number>();
  for (const e of graph.edges) {
    if (e.kind !== "story") continue;
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }
  // The main quest and its villain belong to the main story: a link
  // never hands the main quest to an idea (it would get a new giver or
  // objective), nor the villain to a role the idea's own quest defeats.
  // The idea's own (payoff) quest is always a new quest.
  const mainQuests = new Set(graph.nodes.filter((x) => x.kind === "quest" && x.flags.includes("main")).map((x) => x.id));
  const mainVillains = new Set(graph.edges.filter((e) => mainQuests.has(e.from) && e.rel === "defeat").map((e) => e.to));
  const offLimits = (p: StoryPattern, role: string, c: StoryNode) =>
    role === p.payoff?.quest ||
    mainQuests.has(c.id) ||
    (mainVillains.has(c.id) && (villainFreeRoles(p).has(role) || p.adds.some((a) => "rel" in a && a.rel.toLowerCase() === "defeat" && a.to === role)));
  const usable = (n: StoryNode) => !n.flags.includes("missing") && n.id !== "dungeon:*" && n.kind !== "board" && LINK_KINDS.has(n.kind);
  const out: RankedIdea[] = [];

  for (const n of graph.nodes) {
    if (!usable(n)) continue;
    for (const base of ideasFor(n.id, patterns, graph, input)) {
      const key = `idea:${base.pattern.id}>${n.id}`;
      if (dismissed.has(key)) continue;
      const p = base.pattern;
      const prefill = { ...base.prefill };
      const taken = new Set([n.id, ...Object.values(prefill)]);

      // The missing link: fill one open role with a card from a thread
      // the starting card isn't in — the main story first.
      const want = (c: StoryNode) => {
        if (c.thread === n.thread || side.has(c.thread)) return 0;
        if (n.thread === -1) return c.thread === main ? 3 : c.thread >= 0 ? 2 : 0;
        if (c.thread === main) return 3;
        if (n.thread === main && c.thread >= 0) return 2;
        if (c.thread === -1 && c.kind === "person" && !c.flags.some((f) => f === "animal" || f === "shop" || f === "performer")) return 1;
        return 0;
      };
      let linked: { role: string; card: StoryNode } | null = null;
      if (!side.has(n.thread)) {
        for (const r of p.roles) {
          if (r.name === p.starts_from || prefill[r.name]) continue;
          const cand = graph.nodes
            .filter((c) => usable(c) && !taken.has(c.id) && r.kinds.includes(c.kind) && want(c) > 0 && !offLimits(p, r.name, c) && !contradicts(p, r.name, c, graph, { ...prefill, [p.starts_from]: n.id }))
            .sort((a, b) => want(b) - want(a) || (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.label.localeCompare(b.label))[0];
          if (cand && (!linked || want(cand) > want(linked.card))) linked = { role: r.name, card: cand };
        }
      }
      if (linked) prefill[linked.role] = linked.card.id;

      let score = 0;
      const reasons: string[] = [];
      if (linked) {
        const c = linked.card;
        const toMain = c.thread === main || n.thread === main;
        const other = c.thread === main ? n.thread : c.thread;
        if (toMain && other >= 0) {
          score += 100;
          reasons.push(`Joins ${threadName(other)} to the main story`);
        } else if (n.thread >= 0 && c.thread >= 0) {
          score += 60;
          reasons.push(`Joins ${threadName(n.thread)} to ${threadName(c.thread)}`);
        } else {
          const loose = n.thread === -1 ? n : c;
          const into = n.thread === -1 ? c.thread : n.thread;
          score += 40;
          reasons.push(`Brings ${loose.label} into ${threadName(into)}`);
        }
      }
      if (base.closes.length) {
        score += 30;
        reasons.push(`Closes a hole: ${base.closes[0]}`);
      }
      score += 5 * Object.keys(prefill).length;
      if (!reasons.length) reasons.push("Adds detail");

      const ghosts = Object.entries(prefill).map(([role, to]) => {
        const add = p.adds.find((a) => "rel" in a && ((a.from === p.starts_from && a.to === role) || (a.to === p.starts_from && a.from === role)));
        if (add && "rel" in add) return add.from === p.starts_from ? { from: n.id, to, rel: add.rel } : { from: to, to: n.id, rel: add.rel };
        return { from: n.id, to, rel: `[${role}]` };
      });
      out.push({ key, idea: { ...base, prefill }, score, reasons, ghosts });
    }
  }
  const tie = new Map(out.map((r) => [r, rand ? rand() : 0]));
  out.sort((a, b) => b.score - a.score || tie.get(a)! - tie.get(b)! || a.idea.pattern.id.localeCompare(b.idea.pattern.id) || a.idea.anchor.localeCompare(b.idea.anchor));
  // Variety: one per starting card first, then the rest.
  const seen = new Set<string>();
  const first = out.filter((r) => !seen.has(r.idea.anchor) && seen.add(r.idea.anchor));
  return [...first, ...out.filter((r) => !first.includes(r))];
}
