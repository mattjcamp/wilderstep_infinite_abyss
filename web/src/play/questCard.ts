/**
 * The words on the pop-up that says a beat has started, moved on or
 * ended. The player follows one adventure, so its first beat announces
 * the adventure, the last one closes it, and those between are its
 * goals. A line that only says the title again is left out. Pure.
 */

import type { LogQuest } from "./questLog";

export type QuestCardKind = "quest-new" | "quest-accept" | "step" | "step-final" | "quest";

export interface QuestCard {
  /** The small heading. */
  label: string;
  title: string;
  subtitle?: string;
}

export interface QuestCardData {
  quests: ReadonlyArray<LogQuest>;
  acceptedQuests?: ReadonlyArray<string>;
  turnedInQuests?: ReadonlyArray<string>;
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** `line` without the title it opens with ("Attack the Hideout: Level
 *  2" → "Level 2"); undefined when nothing else is left. */
export function withoutTitle(line: string | undefined, title: string): string | undefined {
  const text = line?.trim() ?? "";
  if (!text || plain(text) === plain(title)) return undefined;
  if (!title || !text.toLowerCase().startsWith(title.toLowerCase())) return text;
  const rest = text.slice(title.length);
  // Only a separate part: "Rats (1/2)", not "Rats and mice".
  return /^\s*[:—–(-]/.test(rest) ? rest.replace(/^[\s:—–-]+/, "") || undefined : text;
}

/** Where a beat stands in its adventure. */
export function beatPlace(id: string, data: QuestCardData): { adventure: string; first: boolean; last: boolean } {
  const beat = data.quests.find((q) => q.id === id);
  const beats = beat?.adventure_id ? data.quests.filter((q) => q.adventure_id === beat.adventure_id) : beat ? [beat] : [];
  const ids = new Set(beats.map((b) => b.id));
  const done = new Set(data.turnedInQuests ?? []);
  const firstTaken = data.acceptedQuests?.find((x) => ids.has(x));
  return {
    adventure: beat?.adventure || beat?.name || id,
    first: !firstTaken || firstTaken === id,
    last: beat?.main_quest === true || beats.every((b) => b.id === id || done.has(b.id)),
  };
}

/** What the party has to do, said once: not the title again. */
function aim(beat: LogQuest | undefined, title: string): string | undefined {
  const step = beat?.steps?.[0];
  for (const line of [step?.name, beat?.description, step?.description]) {
    // A step that opens with the title ("…: Level 1") adds too little.
    if (line?.trim() && withoutTitle(line, title) === line.trim()) return line.trim();
  }
  return undefined;
}

/** `line`: the trigger's message, the step done, or the rewards. */
export function questCard(kind: QuestCardKind, id: string, line: string | undefined, data: QuestCardData): QuestCard {
  const beat = data.quests.find((q) => q.id === id);
  const name = beat?.name ?? id;
  const { adventure, first, last } = beatPlace(id, data);
  const card = (label: string, title: string, subtitle?: string): QuestCard => ({ label, title, ...(subtitle ? { subtitle } : {}) });
  switch (kind) {
    case "quest-new":
    case "quest-accept": {
      if (!first) return card(adventure, name, withoutTitle(line, name) ?? aim(beat, name));
      const goal = withoutTitle(name, adventure);
      const said = withoutTitle(line, goal ?? adventure);
      return card("New Adventure", adventure, goal ? [goal, said].filter(Boolean).join("\n") : said ?? aim(beat, adventure));
    }
    case "quest":
      return last ? card("Adventure Complete", adventure, line) : card("Goal Complete", name, line);
    case "step-final":
      return card("Goal Reached", name, withoutTitle(line, name));
    case "step":
      return card("Step Complete", name, withoutTitle(line, name));
  }
}

/** The log's line for a beat that has started. */
export function beatStartedLine(id: string, message: string | undefined, data: QuestCardData): string {
  const name = data.quests.find((q) => q.id === id)?.name ?? id;
  const { adventure, first } = beatPlace(id, data);
  const goal = withoutTitle(name, adventure);
  const said = withoutTitle(message, name);
  return `${first ? "New adventure: " : ""}${adventure}${goal ? ` — ${goal}` : ""}${said ? ` — ${said}` : ""}`.replace(/([^.!?])$/, "$1.");
}
