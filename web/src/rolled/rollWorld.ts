/**
 * World roll, first slice (world_grammar.md, step 7): Premise → Expand →
 * Quests → Validate, on top of a stage, with no map changes. The roll is
 * an automatic Story Board user: it starts from a premise pattern, then
 * keeps taking one of the best-ranked Ideas (Suggest mode) and filling
 * its form the way a designer would — townsfolk from the stage for
 * people, fresh names from the fragment library for the rest.
 *
 * Pure and seeded: the same input, patterns, fragments and seed give the
 * same roll. The Story Board writes the result into the module's drafts.
 * Everything a roll makes is marked rolled so it can be cleared.
 */

import { deriveStoryGraph, DRAWN_KINDS, type DrawnCard, type StoryAnnotations, type StoryCheck, type StoryInput, type StoryNodeKind } from "../story/derive";
import { MAIN_QUEST, planIdea, type IdeaForm, type StoryPattern } from "../story/ideas";
import { rankIdeas } from "../story/rankIdeas";
import { midName } from "./writings";
import type { Stage } from "./stage";
import { layerRng } from "../worldgen/seed";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export const ROLLED_TAG = "rolled";

export interface RollOptions {
  seed: string;
  /** How many Ideas to apply after the premise. */
  ideas?: number;
}

export interface RollResult {
  seed: string;
  premise: string;
  /** How the adventure opens, from the premise's Openings: plea,
   *  bounty, arrival or writing (castRoll falls back to a plea when
   *  the stage can't stage it). */
  opening?: string;
  /** What the villain is up to, in a townsperson's words (the
   *  premise's Stakes, filled in). */
  stakes?: string;
  /** story.json for the rolled module. */
  story: StoryAnnotations;
  /** New quest records (tagged rolled). */
  quests: Rec[];
  /** New lore records (tagged rolled). */
  lore: Rec[];
  /** The side quest the main story waits on: whoever it frees or
   *  confronts knows where the villain lairs. None = no situation that
   *  unlocks the main quest fits, and the opening names the lair. */
  lead?: { quest: string };
  /** Stage NPCs the roll cast, with the names it gave them. */
  npcNames: Record<string, string>;
  /** What happened, step by step. */
  log: string[];
  checks: StoryCheck[];
  /** Main story joins every non-side quest, and every quest can start. */
  ok: boolean;
}

const slug = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "x";
const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface NameFragment {
  kind: string;
  text: string;
  name_kind?: string;
  status?: string;
  /** Dialog lines: the sheet's Line type (castRoll's quest dialog). */
  line_type?: string;
}

export function rollWorld(
  base: StoryInput,
  stage: Stage,
  patterns: StoryPattern[],
  fragments: NameFragment[],
  opts: RollOptions,
): RollResult {
  const rand = layerRng(opts.seed, "roll");
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  const log: string[] = [];
  // A roll starts from the stage alone: it never reads or edits quests
  // the module already has (a hand-made test quest stays untouched).
  const input: StoryInput = { ...base, quests: [], lore: [...base.lore], npcs: [...base.npcs] };
  const story: StoryAnnotations = { cards: [], strings: [], dismissed: [] };
  const quests: Rec[] = [];
  const lore: Rec[] = [];
  const npcNames: Record<string, string> = {};
  const board = stage.boards[0]?.boardId;

  // Names from the fragment library, each used once.
  const pool: Record<string, string[]> = {};
  for (const f of fragments) {
    if (f.kind !== "name" || (f.status ?? "") === "Cut" || !f.name_kind) continue;
    // Kind is matched without case: "event" and "Event" are one pool.
    (pool[f.name_kind.trim().toLowerCase()] ??= []).push(f.text);
  }
  const takeName = (kind: string): string | null => {
    const list = pool[kind.toLowerCase()];
    if (!list?.length) return null;
    const i = Math.floor(rand() * list.length);
    return cap(list.splice(i, 1)[0]);
  };
  // Stage townsfolk not yet in the story, shuffled.
  const free = stage.npcSpots.map((s) => s.npcId).sort(() => rand() - 0.5);
  /** Bring a stage townsperson into the story: off the free list, and
   *  named if the stage left them nameless. */
  const claim = (cardId: string) => {
    if (!cardId.startsWith("npc:")) return;
    const id = cardId.slice(4);
    const at = free.indexOf(id);
    if (at < 0) return;
    free.splice(at, 1);
    const rec = input.npcs.find((n) => str(n.id) === id);
    if (rec && !str(rec.name)) {
      const name = takeName("Person") ?? `Townsperson ${id}`;
      npcNames[id] = name;
      input.npcs[input.npcs.indexOf(rec)] = { ...rec, name };
    }
  };
  const castNpc = (): string | null => {
    const id = free[0];
    if (!id) return null;
    claim(`npc:${id}`);
    return `npc:${id}`;
  };
  /** Names for quests and lore a pattern adds, by role. */
  const QUEST_NAME: Record<string, (a: string) => string> = {
    rescue: (a) => `Rescue ${a}`, favor: (a) => `A Favor for ${a}`, quest: (a) => `Face ${a}`, "next quest": (a) => `After ${a}`,
  };
  const questName = (role: string, anchor: string) => (QUEST_NAME[role] ?? ((a: string) => `${title(role)}: ${a}`))(anchor);
  const loreName = (anchor: string) => pick([`An Account of ${midName(anchor)}`, `Notes on ${midName(anchor)}`, `The Tale of ${midName(anchor)}`]);
  const nameFor = (role: string, kinds: string[]): string => {
    if (kinds.includes("person")) return takeName("Person") ?? title(`the ${role}`);
    if (kinds.includes("faction")) return takeName("Faction") ?? title(`the ${role}`);
    if (kinds.some((k) => k === "place" || k === "dungeon")) return takeName("Place") ?? title(`the ${role}`);
    if (kinds.includes("item")) return takeName("Item") ?? title(`the ${role}`);
    if (kinds.includes("creature")) return title(takeName("Monster") ?? `the ${role}`);
    // Events, secrets and powers have Names kinds of their own; without
    // them the card is named for its role ("The Discovery").
    if (kinds.includes("event")) return takeName("Event") ?? title(`the ${role}`);
    if (kinds.includes("secret")) return takeName("Secret") ?? title(`the ${role}`);
    if (kinds.includes("power")) return takeName("Power") ?? title(`the ${role}`);
    return title(`the ${role}`);
  };
  let sn = 0;
  const addString = (from: string, rel: string, to: string, hidden?: { by_quest: string; told_by?: string }) =>
    story.strings.push({ id: `s${++sn}`, from, to, rel, ...(hidden ? { hidden } : {}) });
  const takenCards = new Set<string>();
  /** A new drawn card for a role: one of its kinds (picked), named to fit. */
  const newCard = (role: string, kinds: string[], note?: string): string => {
    const drawable = kinds.filter((k) => (DRAWN_KINDS as string[]).includes(k));
    const kind = (drawable.length ? pick(drawable) : "secret") as StoryNodeKind;
    const label = nameFor(role, [kind]);
    let id = `card:${slug(label)}`;
    for (let i = 2; takenCards.has(id); i++) id = `card:${slug(label)}_${i}`;
    takenCards.add(id);
    const card: DrawnCard = { id, kind, label, ...(note ? { note } : {}) };
    story.cards.push(card);
    return id;
  };
  const label = (id: string) => story.cards.find((c) => c.id === id)?.label ?? input.npcs.find((n) => `npc:${str(n.id)}` === id)?.name as string ?? id;

  // ── Premise ─────────────────────────────────────────────────────────
  const premises = patterns.filter((p) => !p.starts_from && (p.status ?? "") !== "Cut");
  if (!premises.length) {
    return { seed: opts.seed, premise: "", story, quests, lore, npcNames, log: ["No premise patterns (rows with a blank Starts from) to start from."], checks: [], ok: false };
  }
  const premise = pick(premises);
  const roleCard: Record<string, string> = {};
  premise.roles.forEach((r, i) => {
    const person = r.kinds.includes("person");
    if (i > 0 && person && free.length) roleCard[r.name] = castNpc() as string;
    else roleCard[r.name] = newCard(r.name, r.kinds, premise.prompts[r.name]);
  });
  for (const a of premise.adds) if ("rel" in a && roleCard[a.from] && roleCard[a.to]) addString(roleCard[a.from], a.rel, roleCard[a.to]);
  const antagonist = roleCard[premise.roles[0].name];
  const named = (text: string) => text.replace(/\[([^\]]+)\]/g, (_m, r: string) => label(roleCard[r.trim().toLowerCase()] ?? r));
  const shape = named(premise.shape);
  const stakes = named(premise.stakes ?? "");
  log.push(`Premise ${premise.id} ${premise.name}: ${shape}`);
  // Its own random stream, so the choice changes nothing else in the roll.
  const openings = premise.openings?.length ? premise.openings : ["plea"];
  const opening = openings[Math.floor(layerRng(opts.seed, "roll", "opening")() * openings.length)];
  log.push(`Opening: ${opening}`);

  // ── Main quest: defeat the antagonist ─────────────────────────────
  const mainId = `defeat_${slug(label(antagonist))}`;
  quests.push({
    id: mainId, name: `Defeat ${label(antagonist)}`, description: shape, tags: [ROLLED_TAG], main_quest: true,
    start_triggers: [{ kind: "game_start" }], steps: [],
  });
  input.quests.push(quests[0]);
  addString(`quest:${mainId}`, "defeat", antagonist);
  log.push(`Main quest: Defeat ${label(antagonist)}`);

  // ── Expand: apply the best-ranked ideas, one at a time ────────────
  const ideas = patterns.filter((p) => !!p.starts_from && (p.status ?? "") !== "Cut");
  const budget = opts.ideas ?? 4;
  const usedPatterns = new Set<string>();
  // The lead: one idea whose quest unlocks the main quest. Any idea the
  // roll picks may turn out to be one; if none has by the last pick,
  // that pick is made among those that can.
  const leads: Array<{ p: StoryPattern; cards: Record<string, string> }> = [];
  const touches = (a: string, b: string) => story.strings.some((s) => (s.from === a && s.to === b) || (s.from === b && s.to === a));
  /** Can this idea be the lead, with these cards in its roles? Someone
   *  in town must give it, and it can't send the party to the villain's
   *  own lair: that would take the lair to learn where the lair is. */
  const canLead = (p: StoryPattern, cards: Record<string, string>): boolean => {
    const po = p.payoff;
    if (po?.unlocks !== MAIN_QUEST || po.or || !po.giver || !po.target) return false;
    const giver = cards[po.giver];
    if (giver ? !giver.startsWith("npc:") && story.cards.find((c) => c.id === giver)?.kind !== "person" : !p.roles.find((r) => r.name === po.giver)?.kinds.includes("person")) return false;
    if (po.objective !== "rescue") return true;
    const roleBy = (from: string, rel: string) => p.adds.flatMap((a) => ("rel" in a && a.from === from && a.rel.toLowerCase() === rel ? [a.to] : []))[0];
    const captorRole = roleBy(po.target, "captive of");
    if (!captorRole) return false;
    const captor = cards[captorRole];
    if (captor === antagonist) return false;
    const homes = [
      cards[roleBy(captorRole, "lives in") ?? ""],
      ...(captor ? story.strings.filter((s) => s.from === captor && s.rel.toLowerCase() === "lives in").map((s) => s.to) : []),
    ].filter(Boolean);
    return !homes.some((h) => touches(h, antagonist));
  };
  for (let n = 0; n < budget; n++) {
    const g = deriveStoryGraph(input, story);
    // One idea per pattern (its best-ranked anchor), and patterns this
    // roll hasn't used yet first: a pattern that fits almost any card
    // (Forbidden knowledge: anyone who knows nothing) would otherwise
    // fill the short list on several anchors and crowd the rest out.
    const bestPer = new Map<string, ReturnType<typeof rankIdeas>[number]>();
    // Ties break at random, so two patterns that fit the same cards
    // equally well (Forbidden knowledge and Hidden identity: anyone who
    // knows nothing) take turns rather than the first by ID always winning.
    const needLead = n === budget - 1 && !leads.some((l) => canLead(l.p, l.cards));
    const all = rankIdeas(ideas, g, input, new Set(story.dismissed ?? []), rand);
    const leading = needLead ? all.filter((r) => canLead(r.idea.pattern, { ...r.idea.prefill, [r.idea.pattern.starts_from]: r.idea.anchor })) : [];
    // A rescue sends the party into a dungeon for the answer; asking
    // around town is the fallback.
    const rescues = leading.filter((r) => r.idea.pattern.payoff?.objective === "rescue");
    for (const r of rescues.length ? rescues : leading.length ? leading : all) if (!bestPer.has(r.idea.pattern.id)) bestPer.set(r.idea.pattern.id, r);
    const fresh = [...bestPer.values()].filter((r) => !usedPatterns.has(r.idea.pattern.id));
    // The best eight, weighted by score below: with only five, a
    // situation that links one card less than the leaders (Desperate
    // bargain) almost never came up.
    const ranked = (fresh.length ? fresh : [...bestPer.values()]).slice(0, 8);
    if (!ranked.length) {
      log.push("No more ideas fit.");
      break;
    }
    // Weighted by score: better ideas are likelier, not certain.
    const total = ranked.reduce((s, r) => s + r.score + 10, 0);
    let x = rand() * total;
    const chosen = ranked.find((r) => (x -= r.score + 10) < 0) ?? ranked[0];
    const p = chosen.idea.pattern;
    usedPatterns.add(p.id);
    const form: IdeaForm = { roles: {}, text: {} };
    // The starting card is in the story now: never cast them again for
    // another role of the same idea.
    claim(chosen.idea.anchor);
    for (const r of p.roles) {
      if (r.name === p.starts_from) continue;
      const pre = chosen.idea.prefill[r.name];
      if (pre) {
        claim(pre);
        form.roles[r.name] = { card: pre };
      } else if (r.kinds.includes("person") && free.length) form.roles[r.name] = { card: castNpc() as string };
      else if (r.kinds.length === 1 && r.kinds[0] === "quest") form.roles[r.name] = { name: questName(r.name, label(chosen.idea.anchor)) };
      else if (r.kinds.length === 1 && r.kinds[0] === "lore") form.roles[r.name] = { name: loreName(label(chosen.idea.anchor)) };
      else form.roles[r.name] = { name: nameFor(r.name, r.kinds) };
    }
    const plan = planIdea(chosen.idea, form, deriveStoryGraph(input, story), input);
    for (const q of plan.quests) {
      const rec: Rec = { ...q, tags: [ROLLED_TAG] };
      // Side quests go on the stage's notice board: until the roll is
      // cast onto the stage, a giver has nowhere to stand.
      if (!rec.start_triggers && board) rec.boards = [board];
      quests.push(rec);
      input.quests.push(rec);
    }
    for (const e of plan.questEdits) {
      input.quests = input.quests.map((q) => (str(q.id) === e.questId ? e.edit(q) : q));
      const i = quests.findIndex((q) => str(q.id) === e.questId);
      if (i >= 0) quests[i] = input.quests.find((q) => str(q.id) === e.questId) as Rec;
    }
    for (const l of plan.lore) {
      const rec = { ...l, tags: [ROLLED_TAG] };
      lore.push(rec);
      input.lore.push(rec);
    }
    for (const c of plan.cards) {
      takenCards.add(c.id);
      story.cards.push(c);
    }
    for (const s of plan.strings) addString(s.from, s.rel, s.to, s.hidden);
    // A Reveal on a string the story already had (the villain caused
    // the harm everyone blames on the suspect): that string goes quiet
    // until the payoff quest is done.
    if (p.payoff?.unlocks === MAIN_QUEST) leads.push({ p, cards: plan.roleCards });
    const byQuest = p.payoff ? plan.roleCards[p.payoff.quest] : undefined;
    for (const h of p.reveal?.hidden ?? []) {
      const from = plan.roleCards[h.from];
      const to = plan.roleCards[h.to];
      const s = story.strings.find((x) => x.from === from && x.to === to && x.rel === h.rel && !x.hidden);
      const teller = p.reveal?.by ? plan.roleCards[p.reveal.by] : undefined;
      if (s && byQuest) s.hidden = { by_quest: byQuest, ...(teller ? { told_by: teller } : {}) };
    }
    story.dismissed!.push(chosen.key);
    const names: Record<string, string> = { [p.starts_from]: label(chosen.idea.anchor) };
    for (const [role, c] of Object.entries(form.roles)) names[role] = "card" in c ? label(c.card) : c.name;
    log.push(`Idea ${p.id} ${p.name} on ${label(chosen.idea.anchor)}: ${p.shape.replace(/\[([^\]]+)\]/g, (_m, r: string) => names[r.toLowerCase()] ?? r)} (${chosen.reasons[0]})`);
  }

  // ── The lead ────────────────────────────────────────────────────────
  // A captor who isn't the villain turns out to serve them: that is how
  // their prisoner knows where the lair is. Hidden until they're free.
  let lead: RollResult["lead"];
  const able = leads.filter((l) => canLead(l.p, l.cards));
  const leadIdea = able.find((l) => l.p.payoff?.objective === "rescue") ?? able[0];
  if (leadIdea) {
    const po = leadIdea.p.payoff!;
    const questCard = leadIdea.cards[po.quest];
    const target = leadIdea.cards[po.target!];
    lead = { quest: questCard.slice("quest:".length) };
    const captor = po.objective === "rescue" ? story.strings.find((s) => s.from === target && s.rel.toLowerCase() === "captive of")?.to : undefined;
    if (captor && !touches(captor, antagonist)) addString(captor, "serves", antagonist, { by_quest: questCard, told_by: target });
    log.push(`Lead: ${leadIdea.p.name}, through ${label(target)}, shows the way to ${label(antagonist)}`);
  }

  // ── Validate ────────────────────────────────────────────────────────
  const g = deriveStoryGraph(input, story);
  const checks = g.checks;
  const separate = checks.some((c) => c.level === "hole" && /shares nothing with/.test(c.message));
  const cantStart = checks.some((c) => c.level === "hole" && /no way to start|can never/.test(c.message));
  const ok = !separate && !cantStart;
  log.push(ok ? "Valid: one main story, every quest can start." : `Not valid yet:${separate ? " separate story threads;" : ""}${cantStart ? " a quest can't start;" : ""}`);
  if (!story.dismissed!.length) delete story.dismissed;
  return { seed: opts.seed, premise: premise.id, opening, ...(stakes ? { stakes } : {}), ...(lead ? { lead } : {}), story, quests, lore, npcNames, log, checks, ok };
}
