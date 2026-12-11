/**
 * Casting a roll onto the stage (world_grammar.md, step 7, slice 2): the
 * rolled story becomes things the game can play.
 *
 *   - Places and dungeons the roll made → dungeon records on the stage's
 *     dungeon sites; the antagonist's lair goes farthest from town, the
 *     rest nearer, difficulty rising with distance.
 *   - The antagonist → an encounter (monsters borrowed from a catalog
 *     encounter of a fitting level), waiting on the lair's bottom floor:
 *     the main quest's objective is to kill it there.
 *   - Quests with no objective → reach the bottom of a dungeon tied to
 *     them, else the nearest free one.
 *   - A captive the antagonist holds → the lair's prisoner.
 *   - Quest givers → the quest goes on their townsperson's own cell
 *     (one cell can hold both: the same person hands out the quest).
 *   - Rolled lore → a dungeon's lore list when it's "found in" one, else
 *     a free lore spot (a drawn book or signpost).
 *
 * Pure and seeded. Everything made here is marked rolled.
 */

import type { DrawnCard, StoryAnnotations, StoryInput } from "../story/derive";
import { ROLLED_TAG, type RollResult } from "./rollWorld";
import type { Stage } from "./stage";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");
const slug = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "x";

export interface MapEdit {
  map: string;
  col: number;
  row: number;
  patch: Rec;
}

export interface CastResult {
  story: StoryAnnotations;
  quests: Rec[];
  lore: Rec[];
  dungeons: Rec[];
  encounters: Rec[];
  mapEdits: MapEdit[];
  log: string[];
}

function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STYLES = ["dungeon", "dungeon", "cavern", "cavern", "deep_ones_hall", "manor"];
/** Placard lines for a dungeon the story says nothing about, by look. */
const STYLE_LINES: Record<string, string[]> = {
  dungeon: ["Old stone halls lead down into the dark.", "A stair of worn stone descends into silence."],
  cavern: ["A cold cave mouth breathes damp air.", "Tunnels wind down into the rock."],
  deep_ones_hall: ["Drowned halls, carved with the sigils of the Deep Ones.", "Sea-stained stone steps lead below."],
  manor: ["A shuttered house, long abandoned.", "A grand old manor gone to ruin."],
};

export function castRoll(roll: RollResult, input: StoryInput, stage: Stage, seed: string): CastResult {
  const rand = rng(`${seed}#cast`);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  const log: string[] = [];
  const story: StoryAnnotations = { ...roll.story, cards: [...roll.story.cards], strings: roll.story.strings.map((s) => ({ ...s })) };
  const quests = roll.quests.map((q) => ({ ...q }));
  const lore = roll.lore.map((l) => ({ ...l }));
  const dungeons: Rec[] = [];
  const encounters: Rec[] = [];
  const mapEdits: MapEdit[] = [];
  const pins = new Set(story.pins ?? []);

  /** Replace a drawn card by a real card id everywhere in the story. */
  const realize = (card: DrawnCard, realId: string) => {
    story.cards = story.cards.filter((c) => c.id !== card.id);
    for (const s of story.strings) {
      if (s.from === card.id) s.from = realId;
      if (s.to === card.id) s.to = realId;
    }
    pins.add(realId);
  };
  const touching = (id: string) => story.strings.filter((s) => s.from === id || s.to === id);
  const other = (s: { from: string; to: string }, id: string) => (s.from === id ? s.to : s.from);

  const main = quests.find((q) => q.main_quest === true);
  const antagonistId = main ? story.strings.find((s) => s.from === `quest:${main.id}` && s.rel === "defeat")?.to : undefined;
  const antagonist = story.cards.find((c) => c.id === antagonistId);

  // ── Sites, nearest the town first ──────────────────────────────────
  const town = stage.maps.find((m) => m.kind === "town");
  const overview = stage.maps.find((m) => m.kind === "overview");
  const ovMap = input.maps.find((m) => str(m.id) === overview?.id);
  let gate = { col: 0, row: 0 };
  for (const [r, row] of ((ovMap?.grid as Rec[][] | undefined) ?? []).entries()) {
    for (const [c, cell] of (row ?? []).entries()) {
      if (str((cell?.link as Rec | undefined)?.map_id) === town?.id) gate = { col: c, row: r };
    }
  }
  const sites = stage.dungeonSites
    .filter((s) => !s.dungeonId)
    .map((s) => ({ ...s, d: Math.abs(s.col - gate.col) + Math.abs(s.row - gate.row) }))
    .sort((a, b) => a.d - b.d);

  /** A line for a dungeon's entrance placard, from what the story says
   *  about its place (not the pattern's question for the role). */
  const labelOf = (id: string) => story.cards.find((c) => c.id === id)?.label ?? input.npcs.find((n) => `npc:${str(n.id)}` === id)?.name as string | undefined;
  const placeLine = (place: DrawnCard, isLair: boolean): string => {
    if (isLair && antagonist) return `The lair of ${antagonist.label}.`;
    const lines: string[] = [];
    for (const s of touching(place.id)) {
      const who = labelOf(other(s, place.id));
      if (!who) continue;
      const rel = s.rel.toLowerCase();
      if (s.to === place.id && (rel === "lives in" || rel === "in")) lines.push(`${who} dwells here.`);
      else if (s.to === place.id && rel === "took from") lines.push(`Something was taken from here.`);
      else if (s.to === place.id && rel === "guards") lines.push(`${who} guards it.`);
      else if (s.from === place.id && rel === "hides") lines.push(`It hides ${who}.`);
    }
    if (!lines.length && place.note && !place.note.trim().endsWith("?")) lines.push(place.note.trim());
    return lines.slice(0, 2).join(" ");
  };

  // ── Places → dungeons; the antagonist's lair farthest out ─────────
  let places = story.cards.filter((c) => c.kind === "place" || c.kind === "dungeon");
  let lair = antagonistId ? places.find((p) => touching(p.id).some((s) => other(s, p.id) === antagonistId)) : undefined;
  if (!lair && antagonist) {
    lair = { id: `card:${slug(antagonist.label)}_lair`, kind: "dungeon", label: `${antagonist.label}'s Lair` };
    story.cards.push(lair);
    story.strings.push({ id: `s${story.strings.length + 1}_lair`, from: antagonistId as string, to: lair.id, rel: "lives in" });
    places = [...places, lair];
  }
  const order = [...(lair ? [lair] : []), ...places.filter((p) => p !== lair)];
  const freeSites = [...sites];
  const dungeonOf = new Map<string, Rec>();
  const diffs = ["easy", "normal", "hard"];
  for (const [i, place] of order.entries()) {
    const site = i === 0 && lair ? freeSites.pop() : freeSites.shift();
    if (!site) {
      log.push(`No dungeon site left for ${place.label}; it stays on the board.`);
      continue;
    }
    const isLair = place === lair;
    const rank = sites.indexOf(sites.find((s) => s.col === site.col && s.row === site.row && s.map === site.map)!);
    const difficulty = isLair ? "hard" : diffs[Math.min(2, Math.floor((rank / Math.max(1, sites.length - 1)) * 3))];
    let id = slug(place.label);
    for (let n = 2; input.dungeons.some((d) => str(d.id) === id) || dungeons.some((d) => d.id === id); n++) id = `${slug(place.label)}_${n}`;
    const floors = isLair ? 3 : 2;
    const style = pick(STYLES);
    const rec: Rec = {
      id, name: place.label, description: placeLine(place, isLair) || pick(STYLE_LINES[style] ?? STYLE_LINES.dungeon), tags: [ROLLED_TAG], style, difficulty,
      size: { width: 24, height: 18 }, torch_density: 0.15, locked_doors: 0.1, doors: 0.6, pits: 0.1, pit_falls: true,
      traps: 0.3, objects: 0.25, floor_variety: 0.3, wall_decor: 0.3, room_roles: 0.4,
      loot: { chest_item: "treasure_chest", chest_frequency: 0.25 }, bottom_exit: "opening",
      levels: Array.from({ length: floors }, (_, k) => ({
        id: `${id}_l${k + 1}`, name: `${place.label} — Level ${k + 1}`, depth: k + 1,
        ...(isLair && k === floors - 1 ? { difficulty: "boss" } : {}),
      })),
    };
    dungeons.push(rec);
    dungeonOf.set(place.id, rec);
    // The entrance announces itself (name, description, explored badge).
    mapEdits.push({ map: site.map, col: site.col, row: site.row, patch: { dungeon: id, show_link_placard: true } });
    realize(place, `dungeon:${id}`);
    const look = style === "dungeon" ? "dungeon" : `${style.replace(/_/g, " ")} dungeon`;
    log.push(`${place.label} → ${isLair ? "the lair, " : ""}${difficulty === "easy" ? "an" : "a"} ${difficulty} ${look} on ${site.map} (${site.col}, ${site.row})`);
  }
  const lairDungeon = lair ? dungeonOf.get(lair.id) : undefined;

  // ── Antagonist (and other creatures) → encounters ─────────────────
  const pool = input.encounters.filter((e) => Array.isArray(e.monsters) && (e.monsters as unknown[]).length > 0 && (str(e.area) || "dungeon") === "dungeon");
  // A starting party: the villain is a level 3–5 fight, other creatures
  // 1–3 (else the nearest levels the catalog has).
  const inBand = (lo: number, hi: number) => {
    const band = pool.filter((e) => Number(e.level ?? 1) >= lo && Number(e.level ?? 1) <= hi);
    if (band.length) return band;
    const mid = (lo + hi) / 2;
    return [...pool].sort((a, b) => Math.abs(Number(a.level ?? 1) - mid) - Math.abs(Number(b.level ?? 1) - mid)).slice(0, 3);
  };
  const makeEncounter = (card: DrawnCard, strong: boolean): Rec | null => {
    const options = strong ? inBand(3, 5) : inBand(1, 3);
    const from = options.length ? pick(options) : undefined;
    if (!from) return null;
    let id = slug(card.label);
    for (let n = 2; input.encounters.some((e) => str(e.id) === id) || encounters.some((e) => e.id === id); n++) id = `${slug(card.label)}_${n}`;
    // weight 0: never rolled as a random fight, only where a quest puts it.
    const rec: Rec = {
      id, name: card.label, description: card.note ?? "", area: "dungeon", theme: from.theme ?? "", tags: [ROLLED_TAG],
      level: from.level ?? 1, weight: 0, monster_party_tile: from.monster_party_tile ?? "", monsters: [...(from.monsters as unknown[])],
      custom_map: "", darkness: false,
    };
    encounters.push(rec);
    realize(card, `enc:${id}`);
    log.push(`${card.label} → an encounter like "${str(from.name)}" (level ${String(from.level ?? 1)})`);
    return rec;
  };
  const antagonistEnc = antagonist ? makeEncounter(antagonist, true) : null;
  for (const c of [...story.cards]) if (c.kind === "creature") makeEncounter(c, false);

  // ── Objectives ─────────────────────────────────────────────────────
  if (main && antagonistEnc && lairDungeon) {
    const levels = (lairDungeon.levels as unknown[]).length;
    main.steps = [{
      id: `${main.id}_step_1`, name: `Defeat ${str(antagonistEnc.name)}`, kind: "kill", encounter_id: antagonistEnc.id, count: 1,
      location_kind: "dungeon", dungeon_id: lairDungeon.id, dungeon_level: levels,
      description: `${str(antagonistEnc.name)} waits on the lowest floor of ${str(lairDungeon.name)}.`,
    }];
    log.push(`Main quest: defeat ${str(antagonistEnc.name)} on floor ${levels} of ${str(lairDungeon.name)}`);
  }
  const used = new Set(lairDungeon ? [lairDungeon.id] : []);
  for (const q of quests) {
    if (q === main || (Array.isArray(q.steps) && (q.steps as unknown[]).length)) continue;
    const qid = `quest:${str(q.id)}`;
    // A dungeon the quest (or its giver) is tied to, else the nearest free one.
    const near = new Set([qid, ...touching(qid).map((s) => other(s, qid))]);
    const tied = dungeons.find((d) => [...near].some((n) => touching(n).some((s) => other(s, n) === `dungeon:${d.id}`)) || near.has(`dungeon:${d.id}`));
    const target = tied ?? dungeons.find((d) => !used.has(String(d.id))) ?? dungeons.find((d) => d !== lairDungeon);
    if (!target) {
      log.push(`${str(q.name)}: no dungeon to send the party to; it has no objective yet.`);
      continue;
    }
    used.add(String(target.id));
    const levels = (target.levels as unknown[]).length;
    q.steps = [{ id: `${str(q.id)}_step_1`, name: `Reach the bottom of ${str(target.name)}`, kind: "reach", dungeon_id: target.id, dungeon_level: levels }];
    story.strings.push({ id: `s_${str(q.id)}_reach`, from: qid, to: `dungeon:${target.id}`, rel: "delve into" });
    log.push(`${str(q.name)}: reach the bottom of ${str(target.name)}`);
  }

  // ── Captives of the antagonist → the lair's prisoner ──────────────
  if (lairDungeon && antagonistEnc) {
    const captive = story.strings.find((s) => s.rel === "captive of" && s.to === `enc:${antagonistEnc.id}` && s.from.startsWith("npc:"));
    if (captive) {
      lairDungeon.prisoner_npc = captive.from.slice(4);
      log.push(`${captive.from.slice(4)} is held prisoner in ${str(lairDungeon.name)}`);
    }
  }

  // ── Quest givers → their townsperson's cell ───────────────────────
  for (const q of quests) {
    const qid = `quest:${str(q.id)}`;
    const giver = story.strings.find((s) => s.rel === "gives" && s.to === qid && s.from.startsWith("npc:"));
    const spot = giver ? stage.npcSpots.find((n) => `npc:${n.npcId}` === giver.from) : undefined;
    if (!spot) continue;
    mapEdits.push({ map: spot.map, col: spot.col, row: spot.row, patch: { quest: q.id } });
    delete q.boards;
    log.push(`${str(q.name)}: given by the townsperson at ${spot.map} (${spot.col}, ${spot.row})`);
  }

  // ── Lore → a dungeon it's found in, else a free lore spot ─────────
  const freeSpots = stage.loreSpots.filter((l) => !l.loreId).sort(() => rand() - 0.5);
  for (const l of lore) {
    const lid = `lore:${str(l.id)}`;
    const inDungeon = story.strings.find((s) => s.from === lid && s.rel === "found in" && s.to.startsWith("dungeon:"));
    const d = inDungeon ? dungeons.find((x) => `dungeon:${x.id}` === inDungeon.to) : undefined;
    if (d) {
      d.lore = [...((d.lore as string[]) ?? []), l.id];
      log.push(`${str(l.name)}: readable in ${str(d.name)}`);
      continue;
    }
    const spot = freeSpots.shift();
    if (!spot) {
      log.push(`${str(l.name)}: no free lore spot; place it by hand.`);
      continue;
    }
    mapEdits.push({ map: spot.map, col: spot.col, row: spot.row, patch: { lore: l.id } });
    log.push(`${str(l.name)}: on the ${spot.tile ?? "object"} at ${spot.map} (${spot.col}, ${spot.row})`);
  }

  story.pins = [...pins];
  return { story, quests, lore, dungeons, encounters, mapEdits, log };
}

// ── Applying / undoing a roll's map edits ───────────────────────────

/** What a cell held before a roll changed it, per field (absent field =
 *  the roll added it). Kept on the map record as `rolled_cells`. */
export interface RolledCell {
  col: number;
  row: number;
  prev: Rec;
}

const CELL_FIELDS = ["dungeon", "quest", "lore", "show_link_placard"] as const;

/** The map as it was before any roll: only the cells a roll changed are
 *  put back, so the module's own edits to the map stay. */
export function unrollMap(map: Rec, rolledIds?: ReadonlySet<string>): Rec {
  // Maps rolled before cells were remembered carry only `rolled: true`.
  // A cast only ever writes into empty spots, so clearing the fields
  // that point at rolled records puts them back.
  if (map.rolled === true && !("rolled_cells" in map)) {
    const { rolled: _r, ...rest } = map;
    if (!rolledIds) return rest;
    const grid = (map.grid as Rec[][]).map((row) =>
      row.map((cell) => {
        if (!CELL_FIELDS.some((k) => rolledIds.has(String(cell[k] ?? "")))) return cell;
        const out: Rec = { ...cell };
        for (const k of CELL_FIELDS) if (rolledIds.has(String(cell[k] ?? ""))) delete out[k];
        return out;
      }),
    );
    return { ...rest, grid };
  }
  const cells = (map.rolled_cells as RolledCell[] | undefined) ?? [];
  if (!cells.length && !("rolled_cells" in map)) return map;
  const grid = (map.grid as Rec[][]).map((row, ri) =>
    row.map((cell, ci) => {
      const c = cells.find((x) => x.col === ci && x.row === ri);
      if (!c) return cell;
      const out: Rec = { ...cell };
      for (const k of CELL_FIELDS) {
        if (k in c.prev) out[k] = c.prev[k];
        else delete out[k];
      }
      return out;
    }),
  );
  const { rolled_cells: _drop, ...rest } = map;
  return { ...rest, grid };
}

/** Apply a roll's edits to one map, remembering what each cell held. */
export function rollMap(map: Rec, edits: MapEdit[]): Rec {
  if (!edits.length) return map;
  const remembered: RolledCell[] = [];
  const grid = (map.grid as Rec[][]).map((row, ri) =>
    row.map((cell, ci) => {
      const e = edits.filter((x) => x.col === ci && x.row === ri);
      if (!e.length) return cell;
      const prev: Rec = {};
      for (const k of CELL_FIELDS) if (k in cell) prev[k] = cell[k];
      remembered.push({ col: ci, row: ri, prev });
      return Object.assign({ ...cell }, ...e.map((x) => x.patch));
    }),
  );
  return { ...map, grid, rolled_cells: remembered };
}

