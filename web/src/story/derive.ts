/**
 * Story graph — derives a module's story structure from its game data,
 * with no annotation: who and what is where, and what each quest
 * touches. The Story Board (DM Mode → Simulations) draws it.
 *
 * Two kinds of edge:
 *   - "story": a quest and the things it involves (its giver, the
 *     encounters it sends you to fight, the item it wants found, the
 *     place it starts from, the board it's posted on), plus a
 *     dungeon's prisoner.
 *   - "space": where things are (an NPC on a map, a dungeon entrance
 *     on the overview, a link between maps).
 *
 * Story threads are the connected groups over story edges only. Two
 * quests in different threads share nothing but geography — the
 * "two stories that never touch" problem.
 *
 * Pure: give it the module's merged data (Module Source `load()`).
 */

import { spotOf } from "../play/adventurePlaces";

export type StoryNodeKind =
  | "quest"
  | "person"
  | "place"
  | "dungeon"
  | "creature"
  | "item"
  | "lore"
  | "board"
  // Kinds that exist only as drawn cards (story.json) for now — the
  // grammar's vocabulary for things the game data has no record for.
  | "faction"
  | "power"
  | "event"
  | "secret";

/** Kinds a hand-drawn card can be. */
export const DRAWN_KINDS: StoryNodeKind[] = [
  "person", "faction", "power", "event", "secret", "place", "item", "creature", "dungeon", "lore",
];

export interface CellRef {
  map: string;
  col: number;
  row: number;
}

export interface StoryNode {
  id: string;
  kind: StoryNodeKind;
  label: string;
  sub?: string;
  /** Model + record id this node comes from, when it has one. */
  ref?: { model: string; id: string };
  /** Cells it stands on, for "where is this?". */
  at: CellRef[];
  /** main (main quest), shop, animal, performer, unbuilt-ish markers. */
  flags: string[];
  /** Index into threads, or -1 when the node is in no story. */
  thread: number;
  /** Quests in a chain of `quest_done` triggers: 0 for one that starts
   *  on its own, n for one that opens after n quests in a row. */
  stage?: number;
}

export interface StoryEdge {
  from: string;
  to: string;
  rel: string;
  kind: "story" | "space";
  /** Set on strings drawn on the board (story.json), with their id. */
  drawn?: string;
}

// ── Hand-drawn annotations (story.json) ──────────────────────────────

/** A card drawn on the board for something the game data doesn't
 *  have (the Guild of Sorcerers, the theft of the Skull). */
export interface DrawnCard {
  id: string;
  kind: StoryNodeKind;
  label: string;
  note?: string;
  /** Id of the adventure whose storyboard it was drawn on. */
  adventure?: string;
}

/** A string drawn between two cards (derived or drawn): a relation
 *  that lives only in prose, e.g. Gareth "worships" the Deep Ones. */
export interface DrawnString {
  id: string;
  from: string;
  to: string;
  rel: string;
  note?: string;
  /** A truth kept out of dialog until a quest is done (a situation's
   *  Reveal): the quest card that reveals it, and who tells it. */
  hidden?: { by_quest: string; told_by?: string };
}

export interface StoryAnnotations {
  cards: DrawnCard[];
  strings: DrawnString[];
  /** Suggested strings the writer turned down (`${from}>${to}`), so the
   *  Suggestions list doesn't offer them again. */
  dismissed?: string[];
  /** Writing prompts (prompts.ts ids) the writer marked as written,
   *  where the name matching can't tell. */
  written?: string[];
  /** Real records kept on the board even with no strings yet (made
   *  from a drawn card with "Make it real"): card ids like npc:… */
  pins?: string[];
}

export const EMPTY_ANNOTATIONS: StoryAnnotations = { cards: [], strings: [] };

/** Tolerant reader for story.json. */
export function normalizeAnnotations(raw: unknown): StoryAnnotations {
  const r = (raw && typeof raw === "object" ? raw : {}) as Rec;
  const cards = arr(r.cards).flatMap((c): DrawnCard[] => {
    const id = str(c.id);
    const kind = str(c.kind) as StoryNodeKind;
    const label = str(c.label);
    if (!id || !label || !DRAWN_KINDS.includes(kind)) return [];
    return [{ id, kind, label, ...(str(c.note) ? { note: str(c.note) } : {}), ...(str(c.adventure) ? { adventure: str(c.adventure) } : {}) }];
  });
  const strings = arr(r.strings).flatMap((e): DrawnString[] => {
    const id = str(e.id);
    const from = str(e.from);
    const to = str(e.to);
    const rel = str(e.rel);
    if (!id || !from || !to || !rel || from === to) return [];
    const h = e.hidden && typeof e.hidden === "object" ? (e.hidden as Rec) : null;
    const hidden = h && str(h.by_quest) ? { by_quest: str(h.by_quest), ...(str(h.told_by) ? { told_by: str(h.told_by) } : {}) } : null;
    return [{ id, from, to, rel, ...(str(e.note) ? { note: str(e.note) } : {}), ...(hidden ? { hidden } : {}) }];
  });
  const dismissed = Array.isArray(r.dismissed) ? (r.dismissed as unknown[]).map(str).filter(Boolean) : [];
  const written = Array.isArray(r.written) ? (r.written as unknown[]).map(str).filter(Boolean) : [];
  const pins = Array.isArray(r.pins) ? (r.pins as unknown[]).map(str).filter(Boolean) : [];
  return { cards, strings, ...(dismissed.length ? { dismissed } : {}), ...(written.length ? { written } : {}), ...(pins.length ? { pins } : {}) };
}

/** File shape written by the board. */
export function annotationsToFile(a: StoryAnnotations): Record<string, unknown> {
  return {
    _comment:
      "Story Board annotations: cards and strings drawn by hand on DM Mode → Story → Story Board. Card ids are drawn cards (card:…); string endpoints may also be derived cards (npc:…, quest:…, map:…, enc:…, item:…, dungeon:…, lore:…, board:…).",
    cards: a.cards,
    strings: a.strings,
    ...(a.dismissed?.length ? { dismissed: a.dismissed } : {}),
    ...(a.written?.length ? { written: a.written } : {}),
    ...(a.pins?.length ? { pins: a.pins } : {}),
  };
}

/** A card id from a label, unique among `taken`. */
export function newCardId(label: string, taken: ReadonlySet<string>): string {
  const base = `card:${label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "card"}`;
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
  return id;
}

/** The relation that builds a drawn card: a string "<real card> tells
 *  of <drawn card>" says the game carries it (a placed lore piece, an
 *  NPC, a dungeon), so the card is no longer "only on the board". */
export const TELLS_OF = "tells of";

/** Relations suggested when drawing a string (any text is allowed). */
export const SUGGESTED_RELATIONS = [
  TELLS_OF,
  "unlocks",
  "worships", "serves", "leads", "member of", "rival of", "hired", "owes", "cares for", "fled",
  "captive of", "wants", "wants destroyed", "knows", "fears", "hides", "holds", "guards", "took", "took from",
  "stole", "caused", "woke", "lives in", "watches over",
];

export interface StoryThread {
  index: number;
  /** Quest names in this thread, main quest first. */
  quests: string[];
  main: boolean;
  /** Every quest in it is a side quest (`side_quest`: a beat of a side adventure):
   *  meant to stand alone, so not a hole when it doesn't touch the main
   *  story. */
  side: boolean;
}

export type StoryCheckLevel = "hole" | "warning";
export interface StoryCheck {
  level: StoryCheckLevel;
  message: string;
  nodes: string[];
}

export interface StoryGraph {
  nodes: StoryNode[];
  edges: StoryEdge[];
  threads: StoryThread[];
  checks: StoryCheck[];
}

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Rec[]) : []);

/** The record list of a merged model blob ({ maps: [...] } or a bare array). */
export function records(data: Record<string, unknown>, key: string): Rec[] {
  const blob = data[key];
  if (Array.isArray(blob)) return arr(blob);
  if (blob && typeof blob === "object") return arr((blob as Rec)[key]);
  return [];
}

export interface StoryInput {
  maps: Rec[];
  npcs: Rec[];
  quests: Rec[];
  items: Rec[];
  encounters: Rec[];
  spawns: Rec[];
  dungeons: Rec[];
  lore: Rec[];
  start?: { map_id?: string; col?: number; row?: number } | null;
}

export function storyInputFromModule(data: Record<string, unknown>): StoryInput {
  const party = (data.party && typeof data.party === "object" ? data.party : {}) as Rec;
  return {
    maps: records(data, "maps"),
    npcs: records(data, "npcs"),
    quests: records(data, "quests"),
    items: records(data, "items"),
    encounters: records(data, "encounters"),
    spawns: records(data, "spawns"),
    dungeons: records(data, "dungeons"),
    lore: records(data, "lore"),
    start: (party.start_position as StoryInput["start"]) ?? null,
  };
}

function npcFlags(n: Rec | undefined): string[] {
  if (!n) return [];
  const sprite = str(n.sprite);
  const f: string[] = [];
  if (/(^|\/)animal_/.test(sprite)) f.push("animal");
  if (str(n.counter)) f.push("shop");
  if (/_musician_/.test(sprite)) f.push("performer");
  return f;
}

export function deriveStoryGraph(input: StoryInput, drawn: StoryAnnotations = EMPTY_ANNOTATIONS): StoryGraph {
  const byId = <T extends Rec>(xs: T[]) => new Map(xs.map((x) => [str(x.id), x]));
  const maps = byId(input.maps);
  const npcs = byId(input.npcs);
  const items = byId(input.items);
  const encounters = byId(input.encounters);
  const spawns = byId(input.spawns);
  const dungeons = byId(input.dungeons);
  const lore = byId(input.lore);
  const quests = byId(input.quests);

  const nodes = new Map<string, StoryNode>();
  const edges: StoryEdge[] = [];
  const edgeKeys = new Set<string>();
  const checks: StoryCheck[] = [];

  const node = (id: string, kind: StoryNodeKind, label: string, extra: Partial<StoryNode> = {}): StoryNode => {
    let n = nodes.get(id);
    if (!n) {
      n = { id, kind, label, at: [], flags: [], thread: -1, ...extra };
      nodes.set(id, n);
    }
    return n;
  };
  const edge = (from: string, to: string, rel: string, kind: StoryEdge["kind"]) => {
    if (from === to) return;
    const k = `${from}|${to}|${rel}`;
    if (edgeKeys.has(k)) return;
    edgeKeys.add(k);
    edges.push({ from, to, rel, kind });
  };

  const placeNode = (id: string) => {
    const m = maps.get(id);
    return node(`map:${id}`, "place", str(m?.name) || id, {
      ref: { model: "maps", id },
      sub: (Array.isArray(m?.tags) ? (m?.tags as string[]) : []).filter((t) => t !== "battle_screen_arena")[0],
    });
  };
  const npcNode = (id: string) => {
    const n = npcs.get(id);
    const pn = node(`npc:${id}`, "person", str(n?.name) || id, { ref: { model: "npcs", id }, flags: npcFlags(n) });
    if (!n && !pn.flags.includes("missing")) pn.flags.push("missing");
    return pn;
  };
  const encNode = (id: string) => {
    const e = encounters.get(id);
    const n = node(`enc:${id}`, "creature", str(e?.name) || id, { ref: { model: "encounters", id }, sub: "encounter" });
    if (!e && !n.flags.includes("missing")) n.flags.push("missing");
    return n;
  };
  const itemNode = (id: string) => {
    const it = items.get(id);
    const n = node(`item:${id}`, "item", str(it?.name) || id, { ref: { model: "items", id }, sub: str(it?.item_type) || "item" });
    if (!it && !n.flags.includes("missing")) n.flags.push("missing");
    return n;
  };
  const dungeonNode = (id: string) => {
    const d = dungeons.get(id);
    const n = node(`dungeon:${id}`, "dungeon", str(d?.name) || id, {
      ref: { model: "dungeons", id },
      sub: [str(d?.style), Array.isArray(d?.levels) ? `${(d?.levels as unknown[]).length} floors` : ""].filter(Boolean).join(", "),
    });
    if (!d && !n.flags.includes("missing")) n.flags.push("missing");
    return n;
  };
  const loreNode = (id: string) => {
    const l = lore.get(id);
    const n = node(`lore:${id}`, "lore", str(l?.name) || str(l?.title) || id, { ref: { model: "lore", id }, sub: "lore" });
    if (!l && !n.flags.includes("missing")) n.flags.push("missing");
    return n;
  };

  // ── Maps reachable from the start (links), arenas skipped ──────────
  const isArena = (m: Rec | undefined) =>
    (Array.isArray(m?.tags) ? (m?.tags as string[]) : []).some((t) => t.toLowerCase() === "battle_screen_arena");
  const startMap = str(input.start?.map_id);
  const reached = new Set<string>();
  const queue: string[] = [];
  if (startMap && maps.has(startMap)) {
    reached.add(startMap);
    queue.push(startMap);
  } else {
    checks.push({ level: "warning", message: startMap ? `Start map "${startMap}" doesn't exist.` : "No start position.", nodes: [] });
  }
  const cellsOf = (m: Rec) => {
    const out: Array<{ col: number; row: number; cell: Rec }> = [];
    if (!Array.isArray(m.grid)) return out;
    (m.grid as unknown[]).forEach((row, r) => {
      if (Array.isArray(row)) row.forEach((cell, c) => cell && typeof cell === "object" && out.push({ col: c, row: r, cell: cell as Rec }));
    });
    return out;
  };
  while (queue.length) {
    const id = queue.shift() as string;
    for (const { cell } of cellsOf(maps.get(id) as Rec)) {
      const to = str((cell.link as Rec | null | undefined)?.map_id);
      if (to && maps.has(to) && !isArena(maps.get(to)) && !reached.has(to)) {
        reached.add(to);
        queue.push(to);
      }
    }
  }
  if (startMap && maps.has(startMap)) placeNode(startMap).flags.push("start");

  // ── What stands where ───────────────────────────────────────────────
  const questCells = new Map<string, CellRef[]>();
  /** Quest id → the NPCs standing on its cells: the people who give it. */
  const questGivers = new Map<string, string[]>();
  for (const mapId of reached) {
    const place = placeNode(mapId);
    for (const { col, row, cell } of cellsOf(maps.get(mapId) as Rec)) {
      const at = { map: mapId, col, row };
      const link = str((cell.link as Rec | null | undefined)?.map_id);
      if (link) {
        if (!maps.has(link)) checks.push({ level: "warning", message: `${place.label} links to missing map "${link}".`, nodes: [place.id] });
        else if (!isArena(maps.get(link))) edge(place.id, placeNode(link).id, "leads to", "space");
      }
      const npc = str(cell.npc);
      if (npc) {
        const n = npcNode(npc);
        n.at.push(at);
        edge(n.id, place.id, "in", "space");
      }
      const quest = str(cell.quest);
      if (quest) questCells.set(quest, [...(questCells.get(quest) ?? []), at]);
      if (quest && npc) questGivers.set(quest, [...(questGivers.get(quest) ?? []), npc]);
      const dungeon = str(cell.dungeon);
      if (dungeon) {
        const d = dungeonNode(dungeon);
        d.at.push(at);
        edge(d.id, place.id, "entrance in", "space");
      }
      const spawn = str(cell.spawn);
      if (spawn) {
        const s = spawns.get(spawn);
        const n = node(`spawn:${spawn}`, "creature", str(s?.name) || spawn, { ref: { model: "spawns", id: spawn }, sub: "lair" });
        n.at.push(at);
        edge(n.id, place.id, "in", "space");
      }
      const enc = str(cell.encounter);
      if (enc) {
        const n = encNode(enc);
        n.at.push(at);
        edge(n.id, place.id, "in", "space");
      }
      const item = str(cell.item);
      if (item && str(items.get(item)?.item_type) === "quest_item") {
        const n = itemNode(item);
        n.at.push(at);
        edge(n.id, place.id, "in", "space");
      }
      const l = str(cell.lore);
      if (l) {
        const n = loreNode(l);
        n.at.push(at);
        edge(n.id, place.id, "in", "space");
      }
      const board = str(cell.board);
      if (board) {
        const n = node(`board:${board}`, "board", "Notice board", { sub: board });
        n.at.push(at);
        edge(n.id, place.id, "in", "space");
      }
    }
  }

  // ── Dungeons: lore inside, prisoners, keepers ───────────────────────
  for (const n of Array.from(nodes.values())) {
    if (n.kind !== "dungeon" || !n.ref) continue;
    const d = dungeons.get(n.ref.id);
    if (!d) continue;
    for (const l of Array.isArray(d.lore) ? (d.lore as unknown[]) : []) {
      if (str(l)) edge(loreNode(str(l)).id, n.id, "found in", "space");
    }
    for (const w of Array.isArray(d.writings) ? (d.writings as Rec[]) : []) {
      if (str(w?.lore)) edge(loreNode(str(w.lore)).id, n.id, "found in", "space");
    }
    if (str(d.prisoner_npc)) edge(npcNode(str(d.prisoner_npc)).id, n.id, "held prisoner in", "story");
    if (str(d.sanctuary_npc)) edge(npcNode(str(d.sanctuary_npc)).id, n.id, "keeps sanctuary in", "space");
    if (str(d.trader_npc)) edge(npcNode(str(d.trader_npc)).id, n.id, "trades in", "space");
  }

  // ── Quests ──────────────────────────────────────────────────────────
  /** Quests that can start by themselves (placed giver, board, or an
   *  event trigger), and the quests each one waits on (`quest_done`). */
  const selfStart = new Set<string>();
  const after = new Map<string, string[]>();
  const requires = new Map<string, string[]>();
  for (const q of input.quests) {
    const qid = str(q.id);
    if (!qid) continue;
    const qn = node(`quest:${qid}`, "quest", str(q.name) || qid, { ref: { model: "quests", id: qid } });
    if (q.main_quest === true) qn.flags.push("main");
    else if (q.side_quest === true) qn.flags.push("side");
    // The giver is the NPC standing on a cell tagged with the quest.
    const cells = questCells.get(qid) ?? [];
    let startable = false;
    const givers = questGivers.get(qid) ?? [];
    for (const npcId of givers) {
      edge(npcNode(npcId).id, qn.id, "gives", "story");
      startable = true;
    }
    if (cells.length > givers.length) {
      checks.push({
        level: "warning",
        message: `${qn.label} is on a map cell with no NPC standing there: put the giver on that cell.`,
        nodes: [qn.id],
      });
      startable = true;
    }
    for (const b of Array.isArray(q.boards) ? (q.boards as unknown[]) : []) {
      if (!str(b)) continue;
      const bn = node(`board:${str(b)}`, "board", "Notice board", { sub: str(b) });
      edge(qn.id, bn.id, "posted on", "story");
      if (bn.at.length) startable = true;
      else checks.push({ level: "hole", message: `${qn.label} is posted on board "${str(b)}", which isn't on any reachable map.`, nodes: [qn.id] });
    }
    for (const t of arr(q.start_triggers)) {
      const kind = str(t.kind);
      if (kind === "game_start") startable = true;
      if ((kind === "enter_map" || kind === "leave_map") && str(t.map_id)) {
        edge(qn.id, placeNode(str(t.map_id)).id, kind === "enter_map" ? "starts on entering" : "starts on leaving", "story");
        startable = true;
      }
      if (kind === "read_lore" && str(t.lore_id)) {
        edge(qn.id, loreNode(str(t.lore_id)).id, "starts on reading", "story");
        startable = true;
      }
      if (kind === "quest_done" && str(t.quest_id)) after.set(qid, [...(after.get(qid) ?? []), str(t.quest_id)]);
    }
    if (startable) selfStart.add(qid);
    const nSteps = arr(q.steps).length;
    if (nSteps > 1) {
      checks.push({
        level: "warning",
        message: `${qn.label} has ${nSteps} steps — the board shows them as one quest. One objective per quest, chained, lets the board see and rearrange each one.`,
        nodes: [qn.id],
      });
    }
    const req = (Array.isArray(q.requires) ? (q.requires as unknown[]) : []).map(str).filter(Boolean);
    if (req.length) {
      requires.set(qid, req);
      // A trigger that fires while the quest is still locked is simply
      // missed — these only fire once (or when the party happens back).
      const once = arr(q.start_triggers).map((t) => str(t.kind)).filter((k) => k === "game_start" || k === "enter_map" || k === "leave_map" || k === "read_lore");
      if (once.length) {
        checks.push({
          level: "warning",
          message: `${qn.label} is only available after other quests but starts on ${Array.from(new Set(once)).join(", ")} — if that happens before then, it's missed until it happens again. A giver, a board or "after a quest" trigger is safer.`,
          nodes: [qn.id],
        });
      }
    }

    for (const s of arr(q.steps)) {
      const params = (s.params && typeof s.params === "object" ? s.params : {}) as Rec;
      const p = (k: string) => str(s[k]) || str(params[k]);
      const kind = str(s.kind);
      const stepName = str(s.name);
      if (kind === "kill" && p("encounter_id")) {
        const e = encNode(p("encounter_id"));
        edge(qn.id, e.id, "defeat", "story");
        if (p("map_id")) edge(e.id, placeNode(p("map_id")).id, "in", "space");
        else if (p("dungeon_id")) edge(e.id, dungeonNode(p("dungeon_id")).id, "in", "space");
      } else if (kind === "retrieve" && p("item_id")) {
        const it = itemNode(p("item_id"));
        edge(qn.id, it.id, "find", "story");
        if (p("map_id")) {
          it.at.push({ map: p("map_id"), col: Number(s.col ?? params.col ?? 0), row: Number(s.row ?? params.row ?? 0) });
          edge(it.id, placeNode(p("map_id")).id, "in", "space");
        } else if (p("dungeon_id")) edge(it.id, dungeonNode(p("dungeon_id")).id, "in", "space");
      } else if (kind === "discover" && p("map_id")) {
        edge(qn.id, placeNode(p("map_id")).id, "reach", "story");
      } else if (kind === "reach" && p("dungeon_id")) {
        edge(qn.id, dungeonNode(p("dungeon_id")).id, "delve into", "story");
      } else if ((kind === "meet" || kind === "free") && p("npc_id")) {
        const who = npcNode(p("npc_id"));
        edge(qn.id, who.id, kind, "story");
        const spot = spotOf(s);
        if (spot?.floor) {
          if (kind === "free") edge(who.id, dungeonNode(spot.floor.dungeon).id, "held prisoner in", "story");
          else edge(who.id, dungeonNode(spot.floor.dungeon).id, "in", "space");
        } else if (spot) {
          who.at.push({ map: spot.map, col: spot.col, row: spot.row });
          edge(who.id, placeNode(spot.map).id, "in", "space");
        }
      } else if (kind === "read_lore" && p("lore_id")) {
        edge(qn.id, loreNode(p("lore_id")).id, "read", "story");
      } else if (kind === "clear_dungeon") {
        if (p("dungeon_id")) edge(qn.id, dungeonNode(p("dungeon_id")).id, "clear", "story");
        else {
          const any = node("dungeon:*", "dungeon", "Any dungeon", { sub: "clear_dungeon" });
          edge(qn.id, any.id, "clear", "story");
        }
      } else if (kind) {
        checks.push({ level: "warning", message: `${qn.label}: step "${stepName || kind}" (${kind}) has no target the board can show.`, nodes: [qn.id] });
      }
      const travel = (s.rewards as Rec | undefined)?.travel as Rec | undefined;
      if (str(travel?.map)) edge(qn.id, placeNode(str(travel?.map)).id, "sends you to", "story");
    }
    const travel = (q.rewards as Rec | undefined)?.travel as Rec | undefined;
    if (str(travel?.map)) edge(qn.id, placeNode(str(travel?.map)).id, "sends you to", "story");
  }
  for (const [qid, cells] of questCells) {
    if (!quests.has(qid)) {
      checks.push({ level: "warning", message: `A quest giver on ${cells.map((c) => c.map).join(", ")} offers missing quest "${qid}".`, nodes: [] });
    }
  }

  // ── Quest order: one quest's turn-in starts the next ───────────────
  const questLabel = (id: string) => nodes.get(`quest:${id}`)?.label ?? id;
  const chained = new Set<string>();
  const link = (from: Map<string, string[]>, what: string) => {
    for (const [qid, prev] of from) {
      for (const p of prev) {
        if (!quests.has(p)) {
          checks.push({ level: "warning", message: `${questLabel(qid)} ${what} quest "${p}", which doesn't exist.`, nodes: [`quest:${qid}`] });
          continue;
        }
        edge(`quest:${p}`, `quest:${qid}`, "unlocks", "story");
        chained.add(p).add(qid);
      }
    }
  };
  link(after, "starts after");
  link(requires, "is only available after");
  // Stage: how many quests in a row come before it. A quest can start
  // at its earliest way in (on its own = 0, or after a quest_done
  // trigger's quest), but never before every quest it requires is
  // done. Recomputed until stable; quests in a loop never get one.
  const stage = new Map<string, number>();
  for (let round = 0; round <= input.quests.length + 1; round++) {
    let changed = false;
    for (const q of input.quests) {
      const qid = str(q.id);
      if (!qid) continue;
      const ways = (after.get(qid) ?? []).filter((p) => stage.has(p)).map((p) => (stage.get(p) as number) + 1);
      if (selfStart.has(qid)) ways.push(0);
      if (!ways.length) continue;
      let s = Math.min(...ways);
      const req = (requires.get(qid) ?? []).filter((p) => quests.has(p));
      if (req.some((p) => !stage.has(p))) continue;
      if (req.length) s = Math.max(s, ...req.map((p) => (stage.get(p) as number) + 1));
      if (stage.get(qid) !== s) {
        stage.set(qid, s);
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const q of input.quests) {
    const qid = str(q.id);
    if (!qid) continue;
    const qn = nodes.get(`quest:${qid}`) as StoryNode;
    const s = stage.get(qid);
    if (s === undefined) {
      const prev = (after.get(qid) ?? []).filter((p) => quests.has(p));
      const blocked = (requires.get(qid) ?? []).filter((p) => quests.has(p) && !stage.has(p));
      checks.push(
        blocked.length
          ? { level: "hole", message: `${qn.label} is only available after ${blocked.map(questLabel).join(" and ")}, which can never be done (or loops back to it).`, nodes: [qn.id] }
          : prev.length
            ? { level: "hole", message: `${qn.label} only starts after ${prev.map(questLabel).join(" or ")}, which can never start (or loops back to it).`, nodes: [qn.id] }
            : { level: "hole", message: `${qn.label} has no way to start (no placed giver, board or trigger).`, nodes: [qn.id] },
      );
    } else if (chained.has(qid)) {
      qn.stage = s;
      qn.flags.push(`stage ${s + 1}`);
    }
  }

  // ── Hand-drawn cards and strings ────────────────────────────────────
  for (const c of drawn.cards) {
    const n = node(c.id, c.kind, c.label, { sub: c.note });
    if (!n.flags.includes("drawn")) n.flags.push("drawn");
  }
  // A drawn string may point at a record no map shows yet (lore not
  // placed, a person not on a map): give it its card rather than calling
  // the string broken. The record's own checks then say what's left.
  // Pinned records (made from a drawn card) show even with no strings.
  for (const id of [...drawn.strings.flatMap((e) => [e.from, e.to]), ...(drawn.pins ?? [])]) {
    if (nodes.has(id)) continue;
    const [prefix, rid] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
    if (prefix === "lore" && lore.has(rid)) loreNode(rid);
    else if (prefix === "npc" && npcs.has(rid)) npcNode(rid);
    else if (prefix === "item" && items.has(rid)) itemNode(rid);
    else if (prefix === "enc" && encounters.has(rid)) encNode(rid);
    else if (prefix === "dungeon" && dungeons.has(rid)) dungeonNode(rid);
    else if (prefix === "map" && maps.has(rid)) placeNode(rid);
  }
  for (const e of drawn.strings) {
    const missingEnd = [e.from, e.to].filter((id) => !nodes.has(id));
    if (missingEnd.length) {
      checks.push({ level: "warning", message: `A drawn string (${e.rel}) points at a card that no longer exists: ${missingEnd.join(", ")}.`, nodes: [] });
      continue;
    }
    // The game already says the same thing (e.g. an NPC on a quest's
    // cell gives it): one edge, which the drawn string can still remove.
    const same = edges.find((x) => !x.drawn && x.from === e.from && x.to === e.to && x.rel === e.rel);
    if (same) same.drawn = e.id;
    else edges.push({ from: e.from, to: e.to, rel: e.rel, kind: "story", drawn: e.id });
  }
  // A drawn card the game tells of is built: the player can learn it.
  // The teller must be real (not drawn, not missing), and a lore piece
  // must be placed somewhere the party can read it.
  for (const e of edges) {
    if (!e.drawn || e.rel.trim().toLowerCase() !== TELLS_OF) continue;
    const teller = nodes.get(e.from) as StoryNode;
    const told = nodes.get(e.to) as StoryNode;
    if (!told.flags.includes("drawn")) continue;
    if (teller.flags.includes("drawn") || teller.flags.includes("missing")) continue;
    const unplacedLore = teller.kind === "lore" && !teller.at.length && !edges.some((x) => x.from === teller.id && x.rel === "found in");
    if (unplacedLore) {
      checks.push({ level: "warning", message: `${teller.label} tells of ${told.label}, but isn't placed anywhere the party can read it.`, nodes: [teller.id, told.id] });
      continue;
    }
    if (!told.flags.includes("told")) told.flags.push("told");
  }

  // ── Real but not built out yet (often just made from a drawn card) ──
  for (const n of nodes.values()) {
    if (n.flags.includes("missing") || !n.ref) continue;
    if (n.ref.model === "npcs" && !n.at.length && !edges.some((e) => e.from === n.id && /prisoner|sanctuary|trades|^in$/.test(e.rel))) {
      checks.push({ level: "warning", message: `${n.label} isn't placed on any map yet.`, nodes: [n.id] });
    }
    if (n.ref.model === "encounters" && Array.isArray(encounters.get(n.ref.id)?.monsters) && !(encounters.get(n.ref.id)?.monsters as unknown[]).length) {
      checks.push({ level: "warning", message: `${n.label} has no monsters yet.`, nodes: [n.id] });
    }
  }

  // ── Missing records ─────────────────────────────────────────────────
  for (const n of nodes.values()) {
    if (n.flags.includes("missing")) checks.push({ level: "warning", message: `${n.kind} "${n.ref?.id ?? n.id}" is referenced but doesn't exist.`, nodes: [n.id] });
    if (n.kind === "place" && n.ref && !reached.has(n.ref.id) && maps.has(n.ref.id)) {
      n.flags.push("unreachable");
      const byQuest = edges.some((e) => e.to === n.id && e.from.startsWith("quest:"));
      checks.push({
        level: "hole",
        message: byQuest
          ? `${n.label} is used by a quest but can't be reached from the start.`
          : `${n.label} can't be reached from the start yet — link it from a map the party can get to.`,
        nodes: [n.id],
      });
    }
  }

  // ── Threads: connected groups over story edges ─────────────────────
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.kind !== "story") continue;
    // A bare "mentions" says nothing about the story; it doesn't make
    // two stories one (a side quest naming the town isn't the main plot).
    if (e.drawn && e.rel === "mentions") continue;
    adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
    adj.set(e.to, [...(adj.get(e.to) ?? []), e.from]);
  }
  // Generic hubs (a shared notice board, "any dungeon") don't make two
  // quests one story.
  const isHub = (id: string) => id.startsWith("board:") || id === "dungeon:*";
  const groups: string[][] = [];
  const seen = new Set<string>();
  const questIds = Array.from(nodes.values()).filter((n) => n.kind === "quest").map((n) => n.id);
  for (const q of questIds) {
    if (seen.has(q)) continue;
    const group: string[] = [];
    const stack = [q];
    seen.add(q);
    while (stack.length) {
      const id = stack.pop() as string;
      group.push(id);
      if (isHub(id) && id !== q) continue;
      for (const nb of adj.get(id) ?? []) {
        if (seen.has(nb) && !isHub(nb)) continue;
        if (isHub(nb)) {
          if (!group.includes(nb)) group.push(nb);
          continue;
        }
        seen.add(nb);
        stack.push(nb);
      }
    }
    groups.push(group);
  }
  const quest = (id: string) => nodes.get(id) as StoryNode;
  groups.sort((a, b) => {
    const am = a.some((id) => quest(id).flags.includes("main")) ? 1 : 0;
    const bm = b.some((id) => quest(id).flags.includes("main")) ? 1 : 0;
    return bm - am || b.length - a.length;
  });
  const threads: StoryThread[] = groups.map((g, i) => {
    for (const id of g) {
      const n = nodes.get(id) as StoryNode;
      if (!isHub(id) || n.thread === -1) n.thread = n.thread === -1 ? i : n.thread;
    }
    const qs = g.map((id) => nodes.get(id) as StoryNode).filter((n) => n.kind === "quest");
    qs.sort((a, b) => Number(b.flags.includes("main")) - Number(a.flags.includes("main")));
    const main = qs.some((n) => n.flags.includes("main"));
    return { index: i, quests: qs.map((n) => n.label), main, side: !main && qs.length > 0 && qs.every((n) => n.flags.includes("side")) };
  });

  const mainThread = threads.find((t) => t.main);
  if (!mainThread) checks.push({ level: "warning", message: "No quest is marked as the main quest.", nodes: [] });
  const separate = threads.filter((t) => !t.main && !t.side && t.quests.length);
  if (mainThread && separate.length) {
    checks.push({
      level: "hole",
      message: `The main story (${mainThread.quests.join(" + ")}) shares nothing with ${separate.length} other thread(s): ${separate.map((t) => t.quests.join(" + ")).join("; ")}.`,
      nodes: [],
    });
  }

  // ── Loose people ───────────────────────────────────────────────────
  const loose = Array.from(nodes.values()).filter(
    (n) => n.kind === "person" && n.thread === -1 && !n.flags.some((f) => f === "animal" || f === "shop" || f === "performer"),
  );
  if (loose.length) {
    checks.push({ level: "hole", message: `${loose.length} character(s) take part in no quest: ${loose.map((n) => n.label).join(", ")}.`, nodes: loose.map((n) => n.id) });
  }
  // Story edges outside every thread: a set-up no quest pays off
  // (a prisoner nobody is sent to free).
  const hooks = edges.filter(
    (e) => e.kind === "story" && (nodes.get(e.from) as StoryNode).thread === -1 && (nodes.get(e.to) as StoryNode).thread === -1,
  );
  if (hooks.length) {
    checks.push({
      level: "hole",
      message: `Unused hook(s), no quest leads here: ${hooks
        .map((e) => `${(nodes.get(e.from) as StoryNode).label} ${e.rel} ${(nodes.get(e.to) as StoryNode).label}`)
        .join("; ")}.`,
      nodes: hooks.flatMap((e) => [e.from, e.to]),
    });
  }
  const unbuilt = Array.from(nodes.values()).filter((n) => n.flags.includes("drawn") && !n.flags.includes("told") && n.thread >= 0);
  if (unbuilt.length) {
    checks.push({
      level: "hole",
      message: `Only on the board, not in the game yet: ${unbuilt.map((n) => n.label).join(", ")} — a story depends on ${unbuilt.length === 1 ? "it" : "them"}.`,
      nodes: unbuilt.map((n) => n.id),
    });
  }
  const loreLoose = Array.from(nodes.values()).filter((n) => n.kind === "lore" && n.thread === -1);
  if (loreLoose.length) {
    checks.push({ level: "warning", message: `${loreLoose.length} lore piece(s) placed but tied to no quest: ${loreLoose.map((n) => n.label).join(", ")}.`, nodes: loreLoose.map((n) => n.id) });
  }

  return { nodes: Array.from(nodes.values()), edges, threads, checks };
}
