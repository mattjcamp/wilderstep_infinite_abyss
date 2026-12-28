/**
 * What the quest log shows, worked out once for both of its screens
 * (the painted one and the phone one). One entry per adventure the
 * party has taken a beat of, with those beats as its goals: beats still
 * to come are never listed, so the log doesn't give the story away. A
 * quest with no adventure, or an adventure that is one beat of the same
 * name, is an entry of its own with its steps as the goals. Pure.
 */

export interface QuestStep {
  /** Per-step id, looked up in `questStepsDone` so completion doesn't
   *  depend on order. Falls back to the index. */
  id?: string;
  name?: string;
  description?: string;
}

/** The part of a quest record the log reads. */
export interface LogQuest {
  id: string;
  name: string;
  description?: string;
  steps?: QuestStep[];
  /** "any": a choice, done when one step is. */
  complete_on?: string;
  /** What the party learned by finishing it. */
  learned?: string;
  /** Finishing it ends the main adventure. */
  main_quest?: boolean;
  /** The adventure it is a beat of (adventures/beats.ts). */
  adventure_id?: string;
  adventure?: string;
}

export interface QuestLogData {
  quests: ReadonlyArray<LogQuest>;
  acceptedQuests: ReadonlyArray<string>;
  /** `questId → steps done from the start`: the legacy record, used
   *  only for quests absent from `questStepsDone`. */
  questStepProgress: Readonly<Record<string, number>>;
  /** `questId → completed step ids`, in any order. */
  questStepsDone?: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Quests whose rewards have been claimed. */
  turnedInQuests: ReadonlyArray<string>;
}

export type EntryState = "active" | "rewards-pending" | "turned-in";
export type GoalStatus = "done" | "current" | "pending";

export interface LogGoal {
  key: string;
  name: string;
  status: GoalStatus;
  details: string[];
  learned?: string;
  /** A step inside a beat that has several. */
  inner?: boolean;
}

export interface LogEntry {
  id: string;
  name: string;
  /** The module's main adventure: pinned to the top. */
  main: boolean;
  state: EntryState;
  /** The tag beside the name: "1/2 steps", "Return to the giver"… */
  status: string;
  complete: boolean;
  description?: string;
  learned?: string;
  goals: LogGoal[];
}

const key = (s: QuestStep, i: number) => s.id ?? `__idx_${i}`;

function doneSteps(data: QuestLogData, q: LogQuest): Set<string> {
  const explicit = data.questStepsDone?.[q.id];
  if (explicit) return new Set(explicit);
  return new Set((q.steps ?? []).slice(0, data.questStepProgress[q.id] ?? 0).map(key));
}

/** Where one taken quest stands. */
function progress(data: QuestLogData, q: LogQuest) {
  const steps = q.steps ?? [];
  const done = doneSteps(data, q);
  const count = steps.filter((s, i) => done.has(key(s, i))).length;
  const complete = steps.length > 0 && (q.complete_on === "any" ? count > 0 : count === steps.length);
  const state: EntryState = data.turnedInQuests.includes(q.id) ? "turned-in" : complete ? "rewards-pending" : "active";
  const current = state === "active" ? steps.findIndex((s, i) => !done.has(key(s, i))) : -1;
  const goals = steps.map((s, i): LogGoal => {
    // A finished choice leaves the steps not taken undone.
    const isDone = done.has(key(s, i)) || (state !== "active" && !(q.complete_on === "any" && complete));
    // A step nobody named ("Step 1") goes by its description.
    const named = s.name && !/^step \d+$/i.test(s.name);
    return {
      key: `${q.id}/${key(s, i)}`, name: (named ? s.name : s.description || s.name) ?? `Step ${i + 1}`,
      status: isDone ? "done" : i === current ? "current" : "pending",
      details: s.description ? [s.description] : [],
    };
  });
  return { state, complete, count, goals };
}

function questEntry(data: QuestLogData, q: LogQuest, id: string): LogEntry {
  const p = progress(data, q);
  // Don't repeat a description that already stands as the goal's name.
  const goals = p.goals.map((g) => ({ ...g, details: g.details.filter((d) => d !== g.name) }));
  const total = q.steps?.length ?? 0;
  return {
    id, name: q.name, main: q.main_quest === true, state: p.state, complete: p.complete, description: q.description, goals,
    ...(q.learned && p.state !== "active" ? { learned: q.learned } : {}),
    status:
      p.state === "rewards-pending" ? "Return to the giver"
        : p.state === "turned-in" ? "Complete"
          : q.complete_on === "any" ? "Choose one"
            : total ? `${p.count}/${total} steps` : "In progress",
  };
}

function adventureEntry(data: QuestLogData, id: string, beats: LogQuest[]): LogEntry {
  const accepted = new Set(data.acceptedQuests);
  const taken = beats.filter((b) => accepted.has(b.id));
  const goals: LogGoal[] = [];
  let done = 0;
  let open = 0;
  let toReturn = 0;
  for (const b of taken) {
    const p = progress(data, b);
    if (p.state === "turned-in") {
      done++;
      goals.push({ key: b.id, name: b.name, status: "done", details: [], ...(b.learned ? { learned: b.learned } : {}) });
      continue;
    }
    open++;
    const details = b.description ? [b.description] : [];
    if (p.state === "rewards-pending") {
      toReturn++;
      goals.push({ key: b.id, name: b.name, status: "current", details: ["Done. Return to the giver."] });
      continue;
    }
    const single = p.goals.length === 1 ? p.goals[0].details[0] : undefined;
    if (single && single !== b.description) details.push(single);
    if (b.complete_on === "any") details.push("Choose one:");
    goals.push({ key: b.id, name: b.name, status: "current", details });
    if (p.goals.length > 1) goals.push(...p.goals.map((g) => ({ ...g, details: g.details.filter((d) => d !== g.name), inner: true })));
  }
  const over = open === 0 && (done === beats.length || taken.some((b) => b.main_quest === true));
  if (!open && !over) goals.push({ key: "none", name: "Nothing to do for now", status: "pending", details: [] });
  const state: EntryState = over ? "turned-in" : open > 0 && open === toReturn ? "rewards-pending" : "active";
  return {
    id, name: beats[0].adventure ?? id, main: beats.some((b) => b.main_quest === true), state, complete: over, goals,
    status: over ? "Complete" : state === "rewards-pending" ? "Return to the giver" : done ? `${done} goal${done === 1 ? "" : "s"} done` : "In progress",
  };
}

/** One entry per adventure (or lone quest), first taken first. */
export function questLogEntries(data: QuestLogData): LogEntry[] {
  const byId = new Map(data.quests.map((q) => [q.id, q]));
  const out = new Map<string, LogEntry>();
  for (const questId of data.acceptedQuests) {
    const q = byId.get(questId);
    if (!q) continue;
    const id = entryId(q);
    if (out.has(id)) continue;
    const beats = q.adventure_id ? data.quests.filter((b) => b.adventure_id === q.adventure_id) : [q];
    const lone = beats.length === 1 && (!q.adventure || q.adventure === q.name);
    out.set(id, lone ? questEntry(data, q, id) : adventureEntry(data, id, beats));
  }
  return [...out.values()];
}

const entryId = (q: LogQuest): string => q.adventure_id ?? q.id;

/** The entry of the quest taken last that is still under way. */
export function newestOpenEntryId(data: QuestLogData): string | null {
  const byId = new Map(data.quests.map((q) => [q.id, q]));
  const last = [...data.acceptedQuests].reverse().find((id) => byId.has(id) && !data.turnedInQuests.includes(id));
  return last ? entryId(byId.get(last)!) : null;
}

/** The log's sections, top to bottom; empty ones are left out. */
export function questLogSections(entries: readonly LogEntry[]): Array<{ title: string; entries: LogEntry[] }> {
  const main = entries.find((e) => e.main && e.state === "active") ?? entries.find((e) => e.main && e.state === "rewards-pending");
  const rest = (state: EntryState) => entries.filter((e) => e !== main && e.state === state);
  return [
    { title: "Main adventure", entries: main ? [main] : [] },
    { title: "Active", entries: rest("active") },
    { title: "Ready to turn in", entries: rest("rewards-pending") },
    { title: "Completed", entries: rest("turned-in") },
  ].filter((s) => s.entries.length);
}
