/**
 * People for a rolled module: where townsfolk stand, and what they say.
 *
 *   - `townSeats` finds open town cells the party can walk to, spread
 *     apart, for townsfolk the stage didn't place.
 *   - `seatTownsfolk` puts a stage's unplaced townsfolk (NPC records
 *     with a person sprite that stand on no map) onto those cells, so a
 *     stage drawn with records but no placements can still be rolled.
 *   - `dialogFor` writes a cast person's lines from their strings on the
 *     board: what they want, fear, know, and who stands against them.
 *
 * Pure and seeded, like the rest of the roll.
 */

import type { StoryAnnotations } from "../story/derive";
import { isCastableNpc } from "./stage";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export interface Seat {
  map: string;
  col: number;
  row: number;
}

/** Fields that make a cell "taken": something already stands or
 *  happens there. */
const BUSY_FIELDS = ["npc", "link", "dungeon", "lore", "board", "quest", "counter", "spawn", "item"] as const;
/** Tiles nobody should be put on, walkable or not (objects, fences,
 *  doors and the like). */
const NOT_A_SEAT = /(^|_)(object|fence|wall|door|gate|stairs|entrance|water|lake|river|lava|pit|bridge)(_|$)/;
const DEFAULT_WALKABLE = /(^|_)(grass|floor|road|path|dirt|sand|cobble|plank|stone|flagstone|ground|meadow)(_|$)/;

export type Walkable = (tileId: string) => boolean;

/** A walkable test from the map tile catalog, else a guess by tile name. */
export function walkableFromTiles(tiles?: readonly Rec[]): Walkable {
  if (!tiles?.length) return (id) => DEFAULT_WALKABLE.test(id);
  const ok = new Map(tiles.map((t) => [str(t.id), t.walkable === true]));
  return (id) => ok.get(id) ?? DEFAULT_WALKABLE.test(id);
}

const busy = (cell: Rec) => BUSY_FIELDS.some((k) => cell[k] !== undefined && cell[k] !== null && cell[k] !== "");

/** Open cells on a map that the party can walk to from its links (the
 *  ways in), in a seeded order that keeps people apart: each seat is at
 *  least two steps from every other person on the map. */
export function townSeats(map: Rec, walkable: Walkable, rand: () => number, count: number): Seat[] {
  const grid = (map.grid as Rec[][] | undefined) ?? [];
  const h = grid.length;
  const w = h ? grid[0].length : 0;
  const tile = (c: number, r: number) => str(grid[r]?.[c]?.id);
  const canWalk = (c: number, r: number) => r >= 0 && c >= 0 && r < h && c < w && walkable(tile(c, r));
  // Walkable area reached from the map's links (where the party arrives).
  const seen = new Set<string>();
  const queue: Array<[number, number]> = [];
  grid.forEach((row, r) => row.forEach((cell, c) => {
    if (cell?.link) {
      seen.add(`${c},${r}`);
      queue.push([c, r]);
    }
  }));
  while (queue.length) {
    const [c, r] = queue.shift()!;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nc = c + dc;
      const nr = r + dr;
      const k = `${nc},${nr}`;
      if (seen.has(k) || !canWalk(nc, nr)) continue;
      seen.add(k);
      queue.push([nc, nr]);
    }
  }
  const people: Array<[number, number]> = [];
  grid.forEach((row, r) => row.forEach((cell, c) => {
    if (str(cell?.npc)) people.push([c, r]);
  }));
  const links: Array<[number, number]> = [];
  grid.forEach((row, r) => row.forEach((cell, c) => {
    if (cell?.link) links.push([c, r]);
  }));
  const open = [...seen]
    .map((k) => k.split(",").map(Number) as [number, number])
    .filter(([c, r]) => {
      const cell = grid[r][c];
      // Not on a link, not on furniture, not blocking the way in.
      return !busy(cell) && !NOT_A_SEAT.test(tile(c, r)) && !links.some(([lc, lr]) => Math.abs(lc - c) + Math.abs(lr - r) <= 1);
    });
  // Seeded shuffle, then take seats greedily, keeping people apart.
  for (let i = open.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [open[i], open[j]] = [open[j], open[i]];
  }
  const out: Seat[] = [];
  const near = (c: number, r: number) => people.some(([pc, pr]) => Math.max(Math.abs(pc - c), Math.abs(pr - r)) < 2);
  for (const pass of [true, false]) {
    for (const [c, r] of open) {
      if (out.length >= count) break;
      if (out.some((s) => s.col === c && s.row === r)) continue;
      if (pass && near(c, r)) continue;
      out.push({ map: str(map.id), col: c, row: r });
      people.push([c, r]);
    }
  }
  return out;
}

/** Stage townsfolk who stand on no map: NPC records the roll can cast,
 *  in record order. */
export function unplacedTownsfolk(maps: readonly Rec[], npcs: readonly Rec[]): Rec[] {
  const placed = new Set<string>();
  for (const m of maps) for (const row of (m.grid as Rec[][] | undefined) ?? []) for (const cell of row ?? []) if (str(cell?.npc)) placed.add(str(cell.npc));
  return npcs.filter((n) => str(n.id) && !placed.has(str(n.id)) && isCastableNpc(n as never) && !(Array.isArray(n.tags) && (n.tags as unknown[]).includes("rolled")));
}

// ── Dialog ──────────────────────────────────────────────────────────

/** "fears" → "fear": the first word of a relation, said by the person. */
function firstPerson(rel: string): string {
  const [verb, ...rest] = rel.split(" ");
  const own: Record<string, string> = { caused: "caused", took: "took", knows: "know of", "accused of": "am accused of", "captive of": "was held by", "lives in": "live in" };
  if (own[rel]) return own[rel];
  if (own[verb]) return [own[verb], ...rest].join(" ");
  const v = /(ss|sh|ch|x)es$/.test(verb) ? verb.slice(0, -2) : /[^s]s$/.test(verb) ? verb.slice(0, -1) : verb;
  return [v, ...rest].join(" ");
}

/** Relations that aren't something a person would say about themselves
 *  (quest wiring, the board's own bookkeeping). */
const SILENT = new Set(["gives", "meet", "defeat", "delve into", "tells of", "found in", "in"]);

export interface DialogLine {
  id: string;
  title: string;
  text: string;
}

/** A cast person's dialog: who they are, then one line per string on
 *  them — theirs in their voice, others' about them. */
export function dialogFor(personId: string, name: string, story: StoryAnnotations, labelOf: (id: string) => string | undefined): DialogLine[] {
  const lines: DialogLine[] = [];
  const say = (title: string, text: string) => lines.push({ id: `rolled_${lines.length + 1}`, title, text });
  // A hidden truth (a situation's Reveal) isn't said until its quest is done.
  const mine = story.strings.filter((s) => s.from === personId && !s.hidden && !SILENT.has(s.rel.toLowerCase()));
  const theirs = story.strings.filter((s) => s.to === personId && !s.hidden && !SILENT.has(s.rel.toLowerCase()));
  const about = (id: string) => labelOf(id);
  for (const s of mine) {
    const o = about(s.to);
    if (!o) continue;
    const rel = s.rel.toLowerCase();
    if (rel === "wants destroyed") say("Wants", `I want ${o} destroyed.`);
    else say(TITLE[rel] ?? "Talk", `I ${firstPerson(rel)} ${o}.`);
  }
  for (const s of theirs) {
    const o = about(s.from);
    if (!o || s.from.startsWith("lore:") || s.from.startsWith("quest:")) continue;
    say("Rumor", `${o} ${s.rel.toLowerCase()} me.`);
  }
  if (!lines.length) say("Greeting", `Well met. I am ${name}.`);
  else lines[0].text = `I am ${name}. ${lines[0].text}`;
  return lines.slice(0, 4);
}

const TITLE: Record<string, string> = {
  wants: "Wants", fears: "Fears", knows: "Knows", hides: "Secret", caused: "Past", loves: "Heart", hates: "Grudge",
  opposes: "Grudge", accuses: "Grudge", "accused of": "Accused", "captive of": "Captive", holds: "Holds", guards: "Duty",
};
