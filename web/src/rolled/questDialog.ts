/**
 * What a rolled quest giver says: who they are, what happened, and what
 * they want done, in their own voice. The offer (start_dialog) and the
 * thanks (end_dialog) are written when a roll is cast, from the story
 * around the quest and the fragment library's Dialog lines:
 *
 *   - a Greeting line, now and then, to open;
 *   - "I'm <name>." and one line on what ties them to it (they love
 *     the captive, fear the beast, want the stolen thing back);
 *   - a plea line for the kind of quest, from the sheet's Dialog tab
 *     with Line type "Rescue plea", "Hunt plea", "Find plea"
 *     (someone missing), "Talk plea" (someone in town to speak with),
 *     "Confront plea", "Delve plea", "Villain plea" (the main
 *     quest's opening), "Lead plea" (the opening when nobody knows
 *     where the villain lairs yet) or "Choice plea" (save {npc} or {other}). Tokens: {npc} the person sought, {villain} the
 *     foe, {place} the dungeon, {item} the thing at stake, {town}.
 *
 * The giver also has a line ready for when the party has already done
 * the job before taking it (done_dialog): a Dialog line with Line type
 * "Already done" (surprise that it's done), then the thanks. That one
 * is picked by a hash of the giver and quest kind rather than the
 * roll's random stream, so adding it changed no other line of a roll.
 *
 * Only Ready lines are used, and a line whose tokens the quest can't
 * fill is skipped (never shown half-filled); with no line that fits,
 * a plain built-in one stands in. Pure and seeded.
 */

import { fillFragment } from "../fragments/fill";

export type QuestSituation = "rescue" | "find" | "talk" | "confront" | "hunt" | "delve" | "villain" | "lead" | "choice";

/** The sheet's Line type for each kind of quest offer. */
export const PLEA_LINE_TYPES: Record<QuestSituation, string> = {
  rescue: "Rescue plea",
  find: "Find plea",
  talk: "Talk plea",
  confront: "Confront plea",
  hunt: "Hunt plea",
  delve: "Delve plea",
  villain: "Villain plea",
  lead: "Lead plea",
  choice: "Choice plea",
};

/** How the giver is tied to the quest, said in their voice. */
export type GiverTie =
  | { rel: "loves"; who: string }
  | { rel: "fears"; who: string }
  | { rel: "hates"; who: string }
  | { rel: "wants"; what: string }
  | { rel: "accuses"; who: string };

export interface QuestTalk {
  situation: QuestSituation;
  giver: string;
  /** Token values; a blank one leaves lines that need it out. {other}
   *  is a choice's second person ({npc} or {other}: only one is saved). */
  npc?: string;
  other?: string;
  villain?: string;
  place?: string;
  item?: string;
  town?: string;
  ties?: GiverTie[];
  /** What the villain is up to, a full sentence said before anything
   *  else (the main story's opening). */
  stakes?: string;
}

export interface DialogFragment {
  kind: string;
  text: string;
  line_type?: string;
  speaker_role?: string;
  mood?: string;
  status?: string;
}

const FALLBACK: Record<QuestSituation, string[]> = {
  rescue: ["{villain} has {npc} down in {place}. Please, bring them home.", "{npc} is held somewhere at the bottom of {place}. Please, bring them home."],
  find: ["I need {npc} found. They're somewhere in {town}. Will you look?"],
  talk: ["{npc} is here in {town}. Would you speak with them for me?"],
  confront: ["{npc} has a lot to answer for. Go and make them answer."],
  hunt: ["Something has to be done about {villain}. Go down to the bottom of {place} and end this."],
  delve: ["Something waits at the bottom of {place}. Go down and find out what."],
  villain: ["All of this goes back to {villain}. Find {place}, out in the wilds, and put an end to it."],
  lead: ["All of this goes back to {villain}, and nobody in {town} can say where to look. Help me with my own trouble first. It may lead you there."],
  choice: ["{npc} and {other} are both in danger, and there's only time to reach one of them. I can't choose. You'll have to."],
};

const THANKS: Record<QuestSituation, string[]> = {
  rescue: ["You brought {npc} back to me. I'll never be able to repay you."],
  find: ["You found {npc}. Thank you. I can rest easier now."],
  talk: ["You spoke with {npc}? Thank you. That was more than I could manage alone."],
  confront: ["So {npc} finally had to answer. Thank you."],
  hunt: ["No more {villain}? Then we can sleep again. Thank you."],
  delve: ["You came back from {place}! Sit, tell me everything."],
  villain: ["It's over. Thank you."],
  lead: ["It's over. Thank you."],
  choice: ["You saved one of them. I'll grieve for the other, but not today. Thank you."],
};

const TIE_LINES: Record<GiverTie["rel"], string[]> = {
  loves: ["{x} means the world to me.", "{x} is all the family I have left.", "I'd give anything to see {x} safe."],
  fears: ["I haven't slept a full night since {x} came.", "I'm frightened. Of {x}, and of what comes next.", "Everyone here lives in fear of {x}. Me most of all."],
  hates: ["I'll not rest while {x} goes unpunished.", "What {x} did to me, I won't forgive."],
  wants: ["{x} is mine, and I want it back.", "I need {x}. You don't know how badly."],
  accuses: ["I know what {x} did, whatever they say.", "Don't let {x} fool you."],
};

const tieWho = (t: GiverTie) => ("who" in t ? t.who : t.what);

function bindings(talk: QuestTalk): Record<string, string> {
  const b: Record<string, string> = {};
  for (const k of ["npc", "other", "villain", "place", "item", "town"] as const) {
    const v = talk[k]?.trim();
    if (v) b[k] = v;
  }
  return b;
}

/** Ready dialog lines of one Line type (case ignored) that fill, said
 *  by anyone (a Fisher's or a Guard captain's line isn't every giver's).
 *  `friendly` leaves out Hostile ones (a greeting from someone asking a
 *  favor). */
function linesOf(fragments: readonly DialogFragment[], lineType: string, b: Record<string, string>, friendly = false): string[] {
  const want = lineType.toLowerCase();
  const out: string[] = [];
  for (const f of fragments) {
    if (f.kind !== "dialog" || (f.status ?? "") !== "Ready" || (f.line_type ?? "").trim().toLowerCase() !== want) continue;
    if (!/^(any)?$/i.test((f.speaker_role ?? "").trim()) || (friendly && /hostile/i.test(f.mood ?? ""))) continue;
    const r = fillFragment(f.text, b);
    if (r.ok) out.push(r.text);
  }
  return out;
}

function fillAny(texts: readonly string[], b: Record<string, string>): string[] {
  return texts.flatMap((t) => {
    const r = fillFragment(t, b);
    return r.ok ? [r.text] : [];
  });
}

/** Line types for whoever the lead quest frees or confronts, telling
 *  the party the way to the lair. Tokens: {villain}, {place} the lair,
 *  {monster} the captor who serves the villain. */
export const LAIR_LINE_TYPES = { rescue: "Freed tells the lair", confront: "Confronted tells the lair" };

const LAIR_LINES: Record<keyof typeof LAIR_LINE_TYPES, string[]> = {
  rescue: [
    "You came for me! {monster} answers to {villain}. I heard them speak of {place}, and I can tell you the way.",
    "I heard everything down here. {villain} hides in {place}. I'll show you on your map.",
  ],
  confront: ["All right! I serve {villain}. The way to {place}? Here, I'll mark it for you. Just let me be."],
};

/** What they say, in the library's words when a line fits. */
export function lairLine(kind: keyof typeof LAIR_LINE_TYPES, tokens: { villain: string; place: string; monster?: string }, fragments: readonly DialogFragment[], rand: () => number): string {
  const b = Object.fromEntries(Object.entries(tokens).filter(([, v]) => v)) as Record<string, string>;
  const lines = linesOf(fragments, LAIR_LINE_TYPES[kind], b);
  const pool = lines.length ? lines : fillAny(LAIR_LINES[kind], b);
  return pool[Math.floor(rand() * pool.length)];
}

/** The sheet's Line type for the giver's "already done?" opener. */
export const DONE_EARLY_LINE_TYPE = "Already done";

const DONE_EARLY: string[] = [
  "Wait. It's already done? Before I even asked?",
  "You've already seen to it? I was about to beg you.",
];

/** A small stable hash, so the "already done" pick doesn't draw on the
 *  roll's random stream. */
function hashOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The giver's offer (`ask` is the offer without greeting or name, for
 *  someone already talking) and thanks for one quest, and what they say when
 *  the party did it before being asked. */
export function questDialog(talk: QuestTalk, fragments: readonly DialogFragment[], rand: () => number): { start: string; ask: string; end: string; done: string } {
  const pick = <T,>(xs: readonly T[]): T | undefined => (xs.length ? xs[Math.floor(rand() * xs.length)] : undefined);
  const b = bindings(talk);
  const parts: string[] = [];

  // Now and then a greeting first (one the roll can fill: no {hero}).
  const greet = pick(linesOf(fragments, "Greeting", b, true));
  if (greet && rand() < 0.3) parts.push(greet);
  parts.push(`I'm ${talk.giver}.`);
  if (talk.stakes) parts.push(talk.stakes);
  const intro = parts.length;

  const tie = pick((talk.ties ?? []).filter((t) => tieWho(t)));
  if (tie) parts.push(pick(TIE_LINES[tie.rel])!.replace("{x}", tieWho(tie)));

  const plea = pick(linesOf(fragments, PLEA_LINE_TYPES[talk.situation], b)) ?? pick(fillAny(FALLBACK[talk.situation], b));
  if (plea) parts.push(plea);
  else parts.push("I need your help.");

  const thanks = pick(fillAny(THANKS[talk.situation], b)) ?? "Thank you. I won't forget this.";
  const openers = linesOf(fragments, DONE_EARLY_LINE_TYPE, b, true);
  const pool = openers.length ? openers : fillAny(DONE_EARLY, b);
  const opener = pool[hashOf(`${talk.giver}|${talk.situation}`) % pool.length];
  return { start: parts.join(" "), ask: parts.slice(intro).join(" "), end: thanks, done: `${opener} ${thanks}` };
}
