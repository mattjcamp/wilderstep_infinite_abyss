/**
 * Writing prompts for the Story Board (world_grammar.md, build step 3).
 *
 * A drawn string, an unbuilt card or a character in no quest becomes a
 * small, concrete writing task with its context attached, so it can be
 * handed to a writer who never sees the board:
 *
 *   Write what Bjorn tells the party about the Theft of the Skull.
 *   Goes in: Bjorn's dialog · 2–4 lines
 *   - Bjorn (person): a half-elf who survived by playing for the Orc King…
 *
 * Writers write plain prose with real names; tokens are added later by
 * the tool. A string whose cards' own writing already names each other
 * is marked written (the same scan as the board's mentions).
 *
 * Pure — the board shows the prompts and exports them.
 */

import { TELLS_OF, type StoryAnnotations, type StoryGraph, type StoryInput, type StoryNode } from "./derive";
import { findMentions, MENTIONS, type Mention } from "./suggest";
import { UNLOCKS } from "./questEdits";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export interface PromptCard {
  id: string;
  label: string;
  kind: string;
  /** Short facts a writer needs: what it is, where, what it's tied to. */
  facts: string[];
}

/** The game record a prompt's text is written into. */
export type PromptTarget =
  | { kind: "npc_dialog"; npcId: string; title: string }
  | { kind: "giver_dialog"; questId: string }
  | { kind: "lore_add"; loreId: string }
  | { kind: "quest_description"; questId: string }
  | { kind: "encounter_description"; encounterId: string }
  /** A new lore record that tells of these cards; placed on `placeOn`'s
   *  map when it has a free readable object, else by hand. */
  | { kind: "new_lore"; name: string; tellsOf: string[]; placeOn?: string };

export interface WritingPrompt {
  /** `string:<id>` for a drawn string, `card:<node id>` for a card. */
  id: string;
  source: "string" | "card";
  /** The story fact the text has to carry, e.g. "Bjorn fears The Orc King". */
  fact: string;
  /** What to write, one sentence. */
  task: string;
  /** Where the text goes in the game. */
  lands: string;
  /** How much to write. */
  length: string;
  /** Where entered text is saved; none when the card has no record yet
   *  (a person only on the board) — copy the prompt instead. */
  target?: PromptTarget;
  /** Context, the cards the task is about first. */
  cards: PromptCard[];
  /** The writing already names this (where and a short quote). */
  written?: Mention;
  /** Marked written by hand on the board (story.json `written`). */
  marked?: boolean;
}

const isPerson = (n: StoryNode) => n.kind === "person";
const isGiver = (n: StoryNode) => n.id.startsWith("giver:");

/** The prose a card's record carries, for context. */
function recordText(n: StoryNode, input: StoryInput): string {
  const find = (list: Rec[], id: string) => list.find((r) => str(r.id) === id);
  const [prefix, id] = [n.id.slice(0, n.id.indexOf(":")), n.id.slice(n.id.indexOf(":") + 1)];
  switch (prefix) {
    case "npc":
      return str(find(input.npcs, id)?.personal_history);
    case "quest":
      return str(find(input.quests, id)?.description);
    case "giver": {
      const g = (find(input.quests, id)?.quest_giver ?? null) as Rec | null;
      return g ? `Gives the quest ${str(find(input.quests, id)?.name) || id}. Says: “${str(g.start_dialog)}”` : "";
    }
    case "enc":
      return str(find(input.encounters, id)?.description);
    case "item":
      return str(find(input.items, id)?.description);
    case "dungeon":
      return str(find(input.dungeons, id)?.description);
    case "lore": {
      const ps = (find(input.lore, id)?.paragraphs ?? []) as unknown[];
      return ps.map(str).filter(Boolean).join(" ");
    }
    case "card":
      return n.sub ?? "";
    default:
      return "";
  }
}

const clip = (s: string, n = 220) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function cardFacts(n: StoryNode, graph: StoryGraph, input: StoryInput, skip: Set<string>): PromptCard {
  const byId = new Map(graph.nodes.map((x) => [x.id, x]));
  const label = (id: string) => byId.get(id)?.label ?? id;
  const facts: string[] = [];
  const kind = [n.kind, n.id.startsWith("card:") || n.sub === n.kind ? "" : n.sub].filter(Boolean).join(", ");
  const text = recordText(n, input);
  if (text) facts.push(/[.!?…”"]$/.test(clip(text)) ? clip(text) : `${clip(text)}.`);
  const places = Array.from(new Set(n.at.map((c) => label(`map:${c.map}`))));
  if (places.length) facts.push(`Found in ${places.slice(0, 3).join(", ")}${places.length > 3 ? "…" : ""}.`);
  const ties = graph.edges
    .filter((e) => e.kind === "story" && (e.from === n.id || e.to === n.id) && !(e.drawn && skip.has(e.drawn)) && e.rel !== MENTIONS)
    .map((e) => `${label(e.from)} ${e.rel} ${label(e.to)}`);
  const uniq = Array.from(new Set(ties));
  if (uniq.length) facts.push(`${uniq.slice(0, 6).join("; ")}${uniq.length > 6 ? "; and more" : ""}.`);
  if (n.thread === -1) facts.push("Not part of any story yet.");
  else if (n.kind !== "quest") {
    const t = graph.threads[n.thread];
    if (t?.quests.length) facts.push(`${t.main ? "Part of the main story" : "Part of the story"}: ${t.quests.join(", ")}.`);
  }
  return { id: n.id, label: n.label, kind, facts };
}

/** The node's own text, as a target; `title` names a new dialog. */
function targetOf(n: StoryNode, title: string): PromptTarget | undefined {
  const id = n.ref?.id;
  if (!id) return undefined;
  if (n.id.startsWith("giver:")) return { kind: "giver_dialog", questId: id };
  if (n.id.startsWith("npc:")) return { kind: "npc_dialog", npcId: id, title };
  if (n.id.startsWith("quest:")) return { kind: "quest_description", questId: id };
  if (n.id.startsWith("enc:")) return { kind: "encounter_description", encounterId: id };
  if (n.id.startsWith("lore:")) return { kind: "lore_add", loreId: id };
  return undefined;
}
const mapOf = (n: StoryNode) => (n.id.startsWith("map:") ? n.ref?.id : undefined);

type Task = Pick<WritingPrompt, "task" | "lands" | "length" | "target">;

/** What to write for "from rel to", and where it goes. */
function taskFor(from: StoryNode, rel: string, to: StoryNode, hasText: boolean): Task {
  const fact = `${from.label} ${rel} ${to.label}`;
  const dialog = (who: StoryNode) =>
    isGiver(who) ? `${who.label}'s quest-giver dialog (start or end)` : `${who.label}'s dialog`;
  if (rel.toLowerCase() === TELLS_OF) {
    if (from.kind === "lore")
      return hasText
        ? { task: `Add to “${from.label}” so it tells of ${to.label}.`, lands: `Lore “${from.label}” (add to its paragraphs)`, length: "1–3 sentences", target: targetOf(from, to.label) }
        : { task: `Write “${from.label}”: the text that tells of ${to.label}.`, lands: `Lore “${from.label}” (its paragraphs)`, length: "1–3 short paragraphs", target: targetOf(from, to.label) };
    if (isPerson(from))
      return { task: `Write what ${from.label} tells the party about ${to.label}.`, lands: dialog(from), length: "2–4 lines of dialog", target: targetOf(from, to.label) };
    if (from.kind === "quest")
      return { task: `Write the quest-log description of ${from.label} so it tells of ${to.label}.`, lands: `${from.label} (quest description)`, length: "2–3 sentences", target: targetOf(from, to.label) };
    return {
      task: `Write a short piece the party can find at ${from.label} — an inscription, a note, a carving — that tells of ${to.label}.`,
      lands: `A new lore record placed at ${from.label}`,
      length: "1–2 short paragraphs",
      target: { kind: "new_lore", name: to.label, tellsOf: [to.id], ...(mapOf(from) ? { placeOn: mapOf(from) } : {}) },
    };
  }
  const speaker = isPerson(from) ? from : isPerson(to) ? to : null;
  if (speaker)
    return {
      task: `Write what ${speaker.label} says that lets the party learn that ${fact}.`,
      lands: dialog(speaker),
      length: "2–4 lines of dialog",
      target: targetOf(speaker, (speaker === from ? to : from).label),
    };
  const quest = from.kind === "quest" ? from : to.kind === "quest" ? to : null;
  if (quest)
    return { task: `Write the quest-log description of ${quest.label} so it hints that ${fact}.`, lands: `${quest.label} (quest description)`, length: "2–3 sentences", target: targetOf(quest, "") };
  const enc = from.id.startsWith("enc:") ? from : to.id.startsWith("enc:") ? to : null;
  if (enc)
    return { task: `Write the encounter description of ${enc.label} so it shows that ${fact}.`, lands: `${enc.label} (encounter description, shown when the fight starts)`, length: "1–2 sentences", target: targetOf(enc, "") };
  const place = mapOf(from) ?? mapOf(to);
  return {
    task: `Write a lore piece — a letter, a chronicle page, an inscription — that reveals that ${fact}.`,
    lands: "A new lore record, placed where the party will find it",
    length: "1–3 short paragraphs",
    target: { kind: "new_lore", name: fact, tellsOf: [from.id], ...(place ? { placeOn: place } : {}) },
  };
}

/** Where text added to an existing teller goes. */
function landIn(teller: StoryNode, about: string): Omit<Task, "task"> {
  const target = targetOf(teller, about);
  if (teller.kind === "lore") return { lands: `Lore “${teller.label}” (add to its paragraphs)`, length: "1–3 sentences", target };
  if (teller.kind === "quest") return { lands: `${teller.label} (quest description)`, length: "1–2 sentences", target };
  if (isGiver(teller)) return { lands: `${teller.label}'s quest-giver dialog`, length: "1–3 lines of dialog", target };
  if (isPerson(teller)) return { lands: `${teller.label}'s dialog`, length: "1–3 lines of dialog", target };
  return { lands: `${teller.label}'s description`, length: "1–2 sentences", target };
}

/** Every writing prompt the board has, strings first (in drawing order),
 *  then cards. Written ones are included, marked `written`. */
export function writingPrompts(input: StoryInput, graph: StoryGraph, drawn: StoryAnnotations): WritingPrompt[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const mentions = new Map(findMentions(input, graph, drawn).map((m) => [`${m.from}>${m.to}`, m]));
  const out: WritingPrompt[] = [];

  for (const s of drawn.strings) {
    const rel = s.rel.trim();
    const low = rel.toLowerCase();
    if (low === MENTIONS || low === UNLOCKS) continue;
    const from = byId.get(s.from);
    const to = byId.get(s.to);
    if (!from || !to) continue;
    const skip = new Set([s.id]);
    // A string on a drawn card (an event, a secret, a faction): the fact
    // is written where the game tells of that card. Untold, it's part of
    // the card's own prompt instead.
    const card = low === TELLS_OF ? null : [from, to].find((n) => n.flags.includes("drawn") && !isPerson(n));
    if (card) {
      const other = card === from ? to : from;
      const tellers = graph.edges
        .filter((e) => e.drawn && e.to === card.id && e.rel.trim().toLowerCase() === TELLS_OF)
        .map((e) => byId.get(e.from))
        .filter((n): n is StoryNode => !!n && !n.flags.includes("drawn"));
      if (!tellers.length) continue;
      for (const teller of tellers) {
        out.push({
          id: `string:${s.id}:${teller.id}`,
          source: "string",
          fact: `${from.label} ${rel} ${to.label}`,
          task: `Add to ${teller.label} that ${from.label} ${rel} ${to.label}.`,
          ...landIn(teller, card.label),
          cards: [cardFacts(teller, graph, input, new Set()), cardFacts(from, graph, input, skip), cardFacts(to, graph, input, skip)],
          written: mentions.get(`${teller.id}>${other.id}`),
        });
      }
      continue;
    }
    out.push({
      id: `string:${s.id}`,
      source: "string",
      fact: `${from.label} ${rel} ${to.label}`,
      ...taskFor(from, rel, to, !!recordText(from, input)),
      cards: [cardFacts(from, graph, input, skip), cardFacts(to, graph, input, skip)],
      written: mentions.get(`${s.from}>${s.to}`) ?? mentions.get(`${s.to}>${s.from}`),
    });
  }

  // Drawn cards a story depends on that nothing in the game tells of.
  for (const n of graph.nodes) {
    if (!(n.flags.includes("drawn") && !n.flags.includes("told") && n.thread >= 0)) continue;
    out.push({
      id: `card:${n.id}`,
      source: "card",
      fact: `${n.label} is only on the board`,
      task: `Write a lore piece — a letter, a chronicle page, an inscription — that tells of ${n.label}${n.sub ? ` (${n.sub.replace(/\.$/, "")})` : ""}, and of what the board ties to it (below).`,
      lands: `A new lore record that tells of ${n.label}`,
      length: "1–3 short paragraphs",
      target: { kind: "new_lore", name: n.label, tellsOf: [n.id] },
      cards: [cardFacts(n, graph, input, new Set())],
    });
  }

  // Characters in no quest (not shopkeepers, animals or musicians).
  const main = graph.threads.find((t) => t.main);
  for (const n of graph.nodes) {
    if (n.kind !== "person" || n.thread !== -1 || n.flags.some((f) => f === "animal" || f === "shop" || f === "performer")) continue;
    out.push({
      id: `card:${n.id}`,
      source: "card",
      fact: `${n.label} takes part in no quest`,
      task: `Write what ${n.label} says that ties them to the story${main ? ` (${main.quests[0]})` : ""}: something they know, want or fear.`,
      lands: `${n.label}'s dialog`,
      length: "2–4 lines of dialog",
      target: targetOf(n, main?.quests[0] ?? "News"),
      cards: [cardFacts(n, graph, input, new Set())],
    });
  }
  const marked = new Set(drawn.written ?? []);
  for (const p of out) if (marked.has(p.id)) p.marked = true;
  return out;
}

// ── Entering text ────────────────────────────────────────────────────

export type GiverWhich = "start" | "end";
export type TextModel = "npcs" | "quests" | "lore" | "encounters";

/** What saving entered text changes: one model's records (applied to
 *  the module's draft), plus, for new lore, its "tells of" strings and
 *  where to place it. */
export interface TextWrite {
  model: TextModel;
  edit: (records: Rec[]) => Rec[];
  strings: Array<{ from: string; to: string; rel: string }>;
  newLore?: { id: string; placeOn?: string };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "lore";
const join = (old: unknown, text: string, sep: string) => (str(old) ? `${str(old)}${sep}${text}` : text);
/** Paragraphs from entered text: blank lines split them. */
export const paragraphsOf = (text: string) => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

/** Plan saving `text` into `target`. Pure. Throws when the record is gone. */
export function planTextWrite(target: PromptTarget, text: string, opts: { giver?: GiverWhich; loreIds?: string[] } = {}): TextWrite {
  const t = text.trim();
  if (!t) throw new Error("Nothing to save.");
  const patch = (model: TextModel, id: string, fn: (r: Rec) => Rec): TextWrite => ({
    model,
    strings: [],
    edit: (rs) => {
      if (!rs.some((r) => str(r.id) === id)) throw new Error(`No ${model} record "${id}" in this module.`);
      return rs.map((r) => (str(r.id) === id ? fn(r) : r));
    },
  });
  switch (target.kind) {
    case "npc_dialog":
      return patch("npcs", target.npcId, (n) => {
        const dialogs = Array.isArray(n.dialogs) ? (n.dialogs as Rec[]) : [];
        const taken = new Set(dialogs.map((d) => str(d.id)));
        let i = dialogs.length + 1;
        while (taken.has(`dialog_${i}`)) i++;
        return { ...n, dialogs: [...dialogs, { id: `dialog_${i}`, title: target.title || "Talk", text: t }] };
      });
    case "giver_dialog": {
      const key = opts.giver === "end" ? "end_dialog" : "start_dialog";
      return patch("quests", target.questId, (q) => {
        const g = (q.quest_giver && typeof q.quest_giver === "object" ? q.quest_giver : {}) as Rec;
        return { ...q, quest_giver: { ...g, [key]: join(g[key], t, " ") } };
      });
    }
    case "lore_add":
      return patch("lore", target.loreId, (l) => ({
        ...l,
        paragraphs: [...(Array.isArray(l.paragraphs) ? (l.paragraphs as unknown[]).map(str).filter(Boolean) : []), ...paragraphsOf(t)],
      }));
    case "quest_description":
      return patch("quests", target.questId, (q) => ({ ...q, description: join(q.description, t, " ") }));
    case "encounter_description":
      return patch("encounters", target.encounterId, (e) => ({ ...e, description: join(e.description, t, " ") }));
    case "new_lore": {
      const taken = new Set(opts.loreIds ?? []);
      const base = slug(target.name);
      let id = base;
      for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
      return {
        model: "lore",
        edit: (rs) => [...rs, { id, name: target.name, tags: [], xp: 25, paragraphs: paragraphsOf(t) }],
        strings: target.tellsOf.map((to) => ({ from: `lore:${id}`, to, rel: TELLS_OF })),
        newLore: { id, ...(target.placeOn ? { placeOn: target.placeOn } : {}) },
      };
    }
  }
}

/** Done: the writing names it, or it was marked written. */
export const isDone = (p: WritingPrompt) => !!p.written || !!p.marked;

/** Prompts about one card (as either end of a string, or the card itself). */
export function promptsFor(nodeId: string, prompts: WritingPrompt[]): WritingPrompt[] {
  return prompts.filter((p) => p.cards.some((c) => c.id === nodeId));
}

/** One prompt as plain text, ready to paste to a writer. */
export function promptToText(p: WritingPrompt): string {
  const lines = [
    p.task,
    `Goes in: ${p.lands} · Length: ${p.length}`,
    "",
    "Context:",
    ...p.cards.map((c) => `- ${c.label} (${c.kind})${c.facts.length ? `: ${c.facts.join(" ")}` : ""}`),
  ];
  return lines.join("\n");
}

/** A Markdown brief of open prompts, for handing to writers. */
export function promptsToMarkdown(prompts: WritingPrompt[], moduleName: string): string {
  const open = prompts.filter((p) => !isDone(p));
  const head = [
    `# Writing prompts — ${moduleName}`,
    "",
    "Each prompt is one small piece of writing for the game. Write plain prose and use the names as given; don't worry about game formatting.",
    "Keep to the length shown. The context lists what's already true in the story; don't contradict it, but feel free to add detail.",
    "",
  ];
  return [...head, ...open.flatMap((p, i) => [`## ${i + 1}. ${p.fact}`, "", promptToText(p), "", "Your text:", "", "> ", ""])].join("\n");
}
