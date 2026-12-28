/**
 * Beats ⇄ quests. A beat is stored inside its adventure
 * (adventures.json `beats`); the game, the Story Board and the sim read
 * one flat list of quests. This file is the only place that converts
 * between the two. Pure, and imported by the module loader, so it
 * depends on nothing.
 */

type Rec = Record<string, unknown>;
const list = (v: unknown): Rec[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Rec[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Beats of one adventure as quests, each carrying its adventure. */
function beatsOf(a: Rec): Rec[] {
  return list(a.beats)
    .filter((b) => str(b.id))
    .map((b) => ({
      ...b,
      adventure_id: a.id,
      adventure: str(a.name) || a.id,
      ...(a.kind === "side" ? { side_quest: true } : {}),
    }));
}

export const questsFromAdventures = (adventures: readonly Rec[]): Rec[] => adventures.flatMap(beatsOf);

/** The derived `quests` model of a merged adventures.json, or null. */
export function questsFile(adventuresFile: unknown): { quests: Rec[] } | null {
  const file = adventuresFile as Rec | null | undefined;
  return file ? { quests: questsFromAdventures(list(file.adventures)) } : null;
}

/** A quest as it is stored: without what its adventure already says. */
export function beatFromQuest(q: Rec): Rec {
  const { adventure_id: _a, adventure: _n, side_quest: _s, storyline: _l, ...beat } = q;
  return beat;
}

/** Files whose beats are stored inside the adventure say so
 *  (`"format": 2`). Before that a beat was `{ quest, learn }`, naming a
 *  record in quests.json. */
export const ADVENTURES_FORMAT = 2;

/** Names of beats in the old shape, which can't be read. */
export const oldBeats = (adventures: readonly Rec[]): string[] =>
  adventures.flatMap((a) => list(a.beats).filter((b) => !str(b.id) && str(b.quest)).map((b) => str(b.quest)));

/**
 * An unpublished draft from before format 2, brought up to date: its
 * beats are filled in from the old quests draft or the published
 * adventures, and published beats it doesn't mention are put back, so an
 * old draft can neither hide nor overwrite them. The draft's own
 * adventures, order and links stay as they were.
 */
export function upgradeDraft(draft: Rec, ownFile: Rec | null, inherited: Rec | null, questsDraft: Rec | null): Rec {
  if (Number(draft.format ?? 1) >= ADVENTURES_FORMAT) return draft;
  const own = list(ownFile?.adventures);
  const published = new Map([...list(inherited?.adventures), ...own].flatMap((a) => list(a.beats).filter((b) => str(b.id)).map((b) => [str(b.id), b])));
  const edited = new Map(list(questsDraft?.quests).map((q) => [str(q.id), beatFromQuest(q)]));
  const adventures = list(draft.adventures).map((a) => ({
    ...a,
    beats: list(a.beats).map((b) => {
      if (str(b.id) || !str(b.quest)) return b;
      const id = str(b.quest);
      const learned = published.get(id)?.learned ?? b.learn;
      // Known to neither: keep it, empty, so the checks ask for it.
      return { ...(edited.get(id) ?? published.get(id) ?? { id, name: id, steps: [] }), ...(learned ? { learned } : {}) };
    }),
  }));
  const have = new Set(adventures.flatMap((a) => a.beats.map((b) => str(b.id))));
  for (const a of own) {
    const missing = list(a.beats).filter((b) => str(b.id) && !have.has(str(b.id)));
    if (!missing.length) continue;
    const mine = adventures.find((x) => (x as Rec).id === a.id);
    if (mine) mine.beats.push(...missing);
    else adventures.push({ ...a, beats: missing });
  }
  return { ...draft, _comment: ownFile?._comment ?? draft._comment, format: ADVENTURES_FORMAT, adventures };
}

export function slug(s: string, taken: ReadonlySet<string>): string {
  const base = s.toLowerCase().replace(/['’]/g, "").replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "untitled";
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
  return id;
}

/** Beats in the order they can happen: one that starts after another
 *  (or requires it) comes behind it; otherwise the given order holds. */
function inStoryOrder(beats: Rec[]): Rec[] {
  const byId = new Map(beats.map((b) => [str(b.id), b]));
  const out = new Set<Rec>();
  const visiting = new Set<Rec>();
  const visit = (b: Rec) => {
    if (out.has(b) || visiting.has(b)) return;
    visiting.add(b);
    const before = [...list(b.start_triggers).filter((t) => t.kind === "quest_done").map((t) => str(t.quest_id)), ...(Array.isArray(b.requires) ? b.requires.map(str) : [])];
    for (const id of before) if (byId.has(id)) visit(byId.get(id)!);
    out.add(b);
  };
  beats.forEach(visit);
  return [...out];
}

/**
 * Put an edited quest list back into the adventures: changed quests
 * update their beat, missing ones are taken out, and new ones join the
 * adventure they name (`adventure_id`), else start a side adventure of
 * their own. New quests sharing a `storyline` (a roll's main quest)
 * start one adventure together. An adventure emptied this way is
 * removed only when it was rolled (every beat it had was `isRolled`).
 */
export function withQuests(adventures: readonly Rec[], quests: readonly Rec[], isRolled: (q: Rec) => boolean = () => false): Rec[] {
  const next = new Map(quests.map((q) => [str(q.id), q]));
  const known = new Set<string>();
  const out: Rec[] = [];
  for (const a of adventures) {
    const had = list(a.beats);
    had.forEach((b) => known.add(str(b.id)));
    const beats = had.filter((b) => next.has(str(b.id))).map((b) => beatFromQuest(next.get(str(b.id))!));
    if (had.length && !beats.length && had.every(isRolled)) continue;
    const added = quests.filter((q) => str(q.adventure_id) === str(a.id) && !had.some((b) => b.id === q.id));
    added.forEach((q) => known.add(str(q.id)));
    out.push({ ...a, beats: [...beats, ...added.map(beatFromQuest)] });
  }
  const groups = new Map<string, Rec[]>();
  for (const q of quests) {
    if (!str(q.id) || known.has(str(q.id))) continue;
    const key = str(q.storyline) ? `storyline:${str(q.storyline)}` : `quest:${str(q.id)}`;
    groups.set(key, [...(groups.get(key) ?? []), q]);
  }
  const taken = new Set(out.map((a) => str(a.id)));
  for (const qs of groups.values()) {
    const name = str(qs[0].storyline) || str(qs[0].name) || str(qs[0].id);
    const id = slug(name, taken);
    taken.add(id);
    const main = qs.some((q) => q.main_quest === true);
    const adventure: Rec = {
      id, name, kind: main ? "main" : "side",
      premise: str((qs.find((q) => q.main_quest === true) ?? qs[0]).description),
      beats: inStoryOrder(qs).map(beatFromQuest), cast: [],
    };
    if (main) out.unshift(adventure);
    else out.push(adventure);
  }
  return out;
}
