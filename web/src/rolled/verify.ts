/**
 * Can a rolled module be played from start to finish? (world_grammar.md,
 * generation step 10: "an abstract solver walks the main quest".)
 *
 * Walks the module the way a party would: from the start position along
 * map links, then quest by quest — a quest is open once it can start
 * (game start, a board or giver the party can reach, or a quest it
 * follows that is itself done), and done once its every step points at
 * something real and reachable. The main quest must end up done.
 *
 * Pure. Works on any module's merged records, rolled or not.
 */

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export interface PlayableInput {
  maps: readonly Rec[];
  npcs: readonly Rec[];
  quests: readonly Rec[];
  dungeons: readonly Rec[];
  encounters: readonly Rec[];
  start: { map_id?: string } | null;
  /** Monster ids in the catalog, to check encounters (optional). */
  monsters?: ReadonlySet<string>;
}

export interface PlayableReport {
  ok: boolean;
  /** Quests in the order a party could finish them. */
  order: string[];
  problems: string[];
}

export function checkPlayable(m: PlayableInput): PlayableReport {
  const problems: string[] = [];
  const maps = new Map(m.maps.map((x) => [str(x.id), x]));
  const grid = (x: Rec | undefined) => (x?.grid as Rec[][] | undefined) ?? [];

  // Maps the party can walk to from the start.
  const reach = new Set<string>();
  const startMap = str(m.start?.map_id);
  if (!maps.has(startMap)) problems.push(`The start map "${startMap}" doesn't exist.`);
  const todo = maps.has(startMap) ? [startMap] : [];
  while (todo.length) {
    const id = todo.pop()!;
    if (reach.has(id)) continue;
    reach.add(id);
    for (const row of grid(maps.get(id))) for (const cell of row ?? []) {
      const to = str((cell?.link as Rec | undefined)?.map_id);
      if (to && maps.has(to) && !reach.has(to)) todo.push(to);
    }
  }
  // What stands where, on reachable maps.
  const placedNpcs = new Set<string>();
  const entrances = new Set<string>();
  const boards = new Set<string>();
  const cellQuests = new Set<string>();
  /** Lore the party can read: on a reachable map, or in a dungeon they can enter. */
  const readable = new Set<string>();
  for (const id of reach) for (const row of grid(maps.get(id))) for (const cell of row ?? []) {
    if (str(cell?.npc)) placedNpcs.add(str(cell.npc));
    if (str(cell?.dungeon)) entrances.add(str(cell.dungeon));
    if (str(cell?.board)) boards.add(str(cell.board));
    if (str(cell?.quest)) cellQuests.add(str(cell.quest));
    if (str(cell?.lore)) readable.add(str(cell.lore));
  }
  const dungeons = new Map(m.dungeons.map((d) => [str(d.id), d]));
  const reachableDungeon = (id: string) => entrances.has(id) && dungeons.has(id);
  // Prisoners can be met once their dungeon can be reached.
  for (const d of m.dungeons) if (str(d.prisoner_npc) && reachableDungeon(str(d.id))) placedNpcs.add(str(d.prisoner_npc));
  for (const d of m.dungeons) if (reachableDungeon(str(d.id))) {
    for (const l of (d.lore as unknown[] | undefined) ?? []) readable.add(String(l));
    for (const w of (d.writings as Rec[] | undefined) ?? []) readable.add(str(w.lore));
  }
  const npcIds = new Set(m.npcs.map((n) => str(n.id)));
  const encounters = new Map(m.encounters.map((e) => [str(e.id), e]));

  /** Why a step can't be done, or "" when it can. */
  const stepProblem = (s: Rec): string => {
    const kind = str(s.kind);
    const dungeonId = str(s.dungeon_id);
    const floorOk = () => {
      const levels = ((dungeons.get(dungeonId)?.levels as unknown[]) ?? []).length;
      const want = Number(s.dungeon_level ?? 1);
      return want >= 1 && want <= levels ? "" : `floor ${want} of "${dungeonId}", which has ${levels}`;
    };
    if (kind === "meet" || kind === "free") {
      const id = str(s.npc_id);
      if (!npcIds.has(id)) return `meets a missing NPC "${id}"`;
      if (dungeonId && s.dungeon_level !== undefined) return !reachableDungeon(dungeonId) ? `meets "${id}" in "${dungeonId}", which the party can't reach` : floorOk() && `meets "${id}" on ${floorOk()}`;
      if (kind === "free") {
        const held = str(s.map_id) ? reach.has(str(s.map_id)) : m.dungeons.some((d) => str(d.prisoner_npc) === id && reachableDungeon(str(d.id)));
        return held ? "" : `frees "${id}", who is held nowhere the party can reach`;
      }
      return placedNpcs.has(id) ? "" : `meets "${id}", who stands nowhere the party can reach`;
    }
    if (kind === "reach" || (kind === "kill" && dungeonId)) {
      if (!dungeons.has(dungeonId)) return `goes to a missing dungeon "${dungeonId}"`;
      if (!entrances.has(dungeonId)) return `goes to "${dungeonId}", which has no entrance the party can reach`;
      if (s.dungeon_level !== undefined) {
        const f = floorOk();
        if (f) return `goes to ${f}`;
      }
    }
    if (kind === "kill") {
      const enc = encounters.get(str(s.encounter_id));
      if (!enc) return `fights a missing encounter "${str(s.encounter_id)}"`;
      const mons = (enc.monsters as unknown[] | undefined) ?? [];
      if (!mons.length) return `fights "${str(enc.id)}", which has no monsters`;
      const missing = m.monsters ? mons.map(String).filter((x) => !m.monsters!.has(x)) : [];
      if (missing.length) return `fights "${str(enc.id)}" with unknown monsters: ${missing.join(", ")}`;
      if (!dungeonId) {
        const map = str(s.map_id);
        if (map && !reach.has(map)) return `fights on "${map}", which the party can't reach`;
      }
    }
    if (kind === "discover" || kind === "retrieve") {
      const map = maps.get(str(s.map_id));
      if (!map || !reach.has(str(s.map_id))) return `goes to "${str(s.map_id)}", which the party can't reach`;
      const row = grid(map)[Number(s.row)];
      if (!row?.[Number(s.col)]) return `goes to a cell off the map "${str(s.map_id)}"`;
    }
    if (kind === "read_lore" && !readable.has(str(s.lore_id))) return `reads lore "${str(s.lore_id)}", which is nowhere the party can read it`;
    if (kind === "clear_dungeon" && !m.dungeons.some((d) => entrances.has(str(d.id)))) return "clears a dungeon, but none can be reached";
    if (!["meet", "free", "reach", "kill", "discover", "retrieve", "read_lore", "clear_dungeon"].includes(kind)) return `has a step kind "${kind}" the game doesn't play`;
    return "";
  };

  // Walk quests until nothing more opens.
  const done = new Set<string>();
  const order: string[] = [];
  const blocked = new Map<string, string>();
  const questIds = new Set(m.quests.map((q) => str(q.id)));
  const canStart = (q: Rec): boolean => {
    const id = str(q.id);
    // Not offered until every quest it requires (that exists) is done.
    if (((q.requires as unknown[] | undefined) ?? []).some((r) => questIds.has(String(r)) && !done.has(String(r)))) return false;
    const triggers = (q.start_triggers as Rec[] | undefined) ?? [];
    if (triggers.some((t) => t.kind === "game_start" || (t.kind === "enter_map" && reach.has(str(t.map_id))))) return true;
    if (triggers.some((t) => t.kind === "quest_done" && done.has(str(t.quest_id)))) return true;
    if (triggers.some((t) => t.kind === "read_lore" && readable.has(str(t.lore_id)))) return true;
    if (((q.boards as string[] | undefined) ?? []).some((b) => boards.has(b))) return true;
    return cellQuests.has(id);
  };
  for (let progress = true; progress;) {
    progress = false;
    for (const q of m.quests) {
      const id = str(q.id);
      if (done.has(id) || !canStart(q)) continue;
      const steps = (q.steps as Rec[] | undefined) ?? [];
      const why = steps.length ? steps.map(stepProblem).find(Boolean) : "has no steps";
      if (why) {
        blocked.set(id, why);
        continue;
      }
      blocked.delete(id);
      done.add(id);
      order.push(id);
      progress = true;
    }
  }
  for (const q of m.quests) {
    const id = str(q.id);
    if (done.has(id)) continue;
    problems.push(blocked.has(id) ? `"${str(q.name) || id}" ${blocked.get(id)}.` : `"${str(q.name) || id}" can never start.`);
  }
  // A quest to find a dungeon can't wait on work inside that dungeon:
  // the party would need the way there to learn the way there.
  const byId = new Map(m.quests.map((q) => [str(q.id), q]));
  const waitsOn = (q: Rec) => [
    ...((q.requires as unknown[] | undefined) ?? []).map(String),
    ...((q.start_triggers as Rec[] | undefined) ?? []).filter((t) => t.kind === "quest_done").map((t) => str(t.quest_id)),
  ];
  const goesInto = (q: Rec) =>
    ((q.steps as Rec[] | undefined) ?? []).flatMap((s) => [str(s.dungeon_id), ...(s.kind === "meet" || s.kind === "free" ? m.dungeons.filter((d) => str(d.prisoner_npc) === str(s.npc_id)).map((d) => str(d.id)) : [])]).filter(Boolean);
  for (const q of m.quests) {
    const entry = ((q.steps as Rec[] | undefined) ?? []).find((s) => s.kind === "reach" && Number(s.dungeon_level ?? 1) === 1);
    if (!entry) continue;
    const before = new Set<string>();
    for (const todo = waitsOn(q); todo.length;) {
      const id = todo.pop()!;
      if (before.has(id) || !byId.has(id)) continue;
      before.add(id);
      todo.push(...waitsOn(byId.get(id)!));
    }
    for (const id of before) if (goesInto(byId.get(id)!).includes(str(entry.dungeon_id))) problems.push(`"${str(q.name)}" waits on "${str(byId.get(id)!.name)}", which already goes there.`);
  }
  const mains = m.quests.filter((q) => q.main_quest === true);
  if (!mains.length) problems.push("No main quest.");
  const ok = mains.length > 0 && mains.every((q) => done.has(str(q.id))) && problems.length === 0;
  return { ok, order, problems };
}
