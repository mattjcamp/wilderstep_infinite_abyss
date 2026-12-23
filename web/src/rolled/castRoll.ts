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
 *     (one cell holds both: bumping the person offers the quest).
 *   - Rolled lore → a dungeon's lore list when it's "found in" one, else
 *     a free lore spot (a drawn book or signpost).
 *   - The library's History and Lore → a history of the town on a lore
 *     spot, and books and carved stones in the dungeons (writings.ts).
 *
 * Pure and seeded. Everything made here is marked rolled.
 */

import type { DrawnCard, StoryAnnotations, StoryInput } from "../story/derive";
import { UNWRITTEN } from "../story/ideas";
import { ROLLED_TAG, type RollResult } from "./rollWorld";
import { lairLine, questDialog, type DialogFragment, type GiverTie, type QuestSituation } from "./questDialog";
import { dialogFor, townSeats, walkableFromTiles, type Seat, type Walkable } from "./people";
import type { Stage } from "./stage";
import { layerRng } from "../worldgen/seed";
import { lowerThe, midName, writeWritings } from "./writings";
import type { Fragment } from "../fragments/types";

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
  /** New NPC records (tagged rolled) for people the stage had no
   *  townsperson for. */
  npcs: Rec[];
  /** Changes to the stage's own NPCs, by id (their rolled dialog). */
  npcEdits: Record<string, Rec>;
  mapEdits: MapEdit[];
  log: string[];
}

export interface CastOptions {
  /** Which tiles people can stand on (default: guessed by tile name). */
  walkable?: Walkable;
  /** Names the roll gave stage townsfolk (RollResult.npcNames). */
  npcNames?: Record<string, string>;
  /** The fragment library: Dialog lines for what quest givers say. */
  fragments?: readonly DialogFragment[];
}

const STYLES = ["dungeon", "dungeon", "cavern", "cavern", "deep_ones_hall", "manor"];
/** Placard lines for a dungeon the story says nothing about, by look. */
const STYLE_LINES: Record<string, string[]> = {
  dungeon: ["Old stone halls lead down into the dark.", "A stair of worn stone descends into silence."],
  cavern: ["A cold cave mouth breathes damp air.", "Tunnels wind down into the rock."],
  deep_ones_hall: ["Drowned halls, carved with the sigils of the Deep Ones.", "Sea-stained stone steps lead below."],
  manor: ["A shuttered house, long abandoned.", "A grand old manor gone to ruin."],
};

/** The most an item handed out as a rolled quest reward may cost (its
 *  shop buy price), by how hard the quest is: easy, normal, hard. */
export const REWARD_ITEM_CAP = [25, 40, 60];
/** Kinds of item a quest giver hands over: supplies, not gear. */
const REWARD_CATEGORIES = new Set(["potion", "ammo", "general", "reagent"]);

/** Catalog items fit to be a rolled quest reward: modest supplies with
 *  a shop price up to `cap` (never free, never keys or quest items). */
export function rewardItems(items: readonly Rec[], cap: number): Rec[] {
  return items.filter((it) => {
    const buy = Number(it.buy);
    return str(it.id) && REWARD_CATEGORIES.has(str(it.category)) && str(it.item_type) !== "key" && buy > 0 && buy <= cap;
  });
}

/** A direction in words, from map steps (rows run south): "to the
 *  east", "far to the north-west". "" when there's no distance. */
export function bearing(dc: number, dr: number): string {
  const [x, y] = [Math.abs(dc), Math.abs(dr)];
  if (!x && !y) return "";
  // A side counts when it's at least half as long as the other.
  const ns = y * 2 >= x && y ? (dr < 0 ? "north" : "south") : "";
  const ew = x * 2 >= y && x ? (dc < 0 ? "west" : "east") : "";
  return `${Math.max(x, y) >= 8 ? "far " : ""}to the ${[ns, ew].filter(Boolean).join("-")}`;
}

/** Sprites for people the stage has no townsperson for. */
const FALLBACK_SPRITES = [
  "person/person_male_villager_normal.png", "person/person_female_villager_normal.png",
  "person/person_male_villager_poor.png", "person/person_female_villager_wealthy.png",
];

export function castRoll(roll: RollResult, input: StoryInput, stage: Stage, seed: string, opts: CastOptions = {}): CastResult {
  const rand = layerRng(seed, "cast");
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  const log: string[] = [];
  const story: StoryAnnotations = { ...roll.story, cards: [...roll.story.cards], strings: roll.story.strings.map((s) => ({ ...s, ...(s.hidden ? { hidden: { ...s.hidden } } : {}) })) };
  const quests = roll.quests.map((q) => ({ ...q }));
  const lore = roll.lore.map((l) => ({ ...l }));
  const dungeons: Rec[] = [];
  const encounters: Rec[] = [];
  const mapEdits: MapEdit[] = [];
  const npcs: Rec[] = [];
  const npcEdits: Record<string, Rec> = {};
  const npcNames = { ...roll.npcNames, ...(opts.npcNames ?? {}) };
  const pins = new Set(story.pins ?? []);

  /** Replace a drawn card by a real card id everywhere in the story. */
  const realize = (card: DrawnCard, realId: string) => {
    story.cards = story.cards.filter((c) => c.id !== card.id);
    for (const s of story.strings) {
      if (s.from === card.id) s.from = realId;
      if (s.to === card.id) s.to = realId;
      if (s.hidden?.told_by === card.id) s.hidden = { ...s.hidden, told_by: realId };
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
  let gateFound = false;
  for (const [r, row] of ((ovMap?.grid as Rec[][] | undefined) ?? []).entries()) {
    for (const [c, cell] of (row ?? []).entries()) {
      if (str((cell?.link as Rec | undefined)?.map_id) === town?.id) (gate = { col: c, row: r }), (gateFound = true);
    }
  }
  const sites = stage.dungeonSites
    .filter((s) => !s.dungeonId)
    .map((s) => ({ ...s, d: Math.abs(s.col - gate.col) + Math.abs(s.row - gate.row) }))
    .sort((a, b) => a.d - b.d);

  /** A line for a dungeon's entrance placard, from what the story says
   *  about its place (not the pattern's question for the role). */
  const labelOf = (id: string): string | undefined => {
    const card = story.cards.find((c) => c.id === id)?.label;
    if (card) return card;
    if (id.startsWith("npc:")) {
      const nid = id.slice(4);
      return npcNames[nid] || str(npcs.find((n) => n.id === nid)?.name) || str(input.npcs.find((n) => str(n.id) === nid)?.name) || undefined;
    }
    const rid = id.slice(id.indexOf(":") + 1);
    if (id.startsWith("dungeon:")) return str(dungeons.find((d) => d.id === rid)?.name) || undefined;
    if (id.startsWith("enc:")) return str(encounters.find((e) => e.id === rid)?.name) || undefined;
    return undefined;
  };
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
    // A place name of its own: "The Ash Queen lairs in The Ash Queen's
    // Lair" tells the party nothing.
    const taken = new Set(story.cards.map((c) => c.label.toLowerCase()));
    const unused = (names: string[]) => names.filter((n) => !taken.has(n.toLowerCase()));
    const written = unused((opts.fragments ?? []).filter((f) => f.kind === "name" && (f as { name_kind?: string }).name_kind?.toLowerCase() === "place" && f.status !== "Cut").map((f) => f.text));
    const names = written.length ? written : unused(["The Black Stair", "The Bone Cellars", "The Howling Deep"]);
    const label = names.length ? names[Math.floor(layerRng(seed, "cast", "lair")() * names.length)] : `${antagonist.label}'s Lair`;
    lair = { id: `card:${slug(antagonist.label)}_lair`, kind: "dungeon", label };
    story.cards.push(lair);
    story.strings.push({ id: `s${story.strings.length + 1}_lair`, from: antagonistId as string, to: lair.id, rel: "lives in" });
    places = [...places, lair];
  }
  const order = [...(lair ? [lair] : []), ...places.filter((p) => p !== lair)];
  const freeSites = [...sites];
  const dungeonOf = new Map<string, Rec>();
  // Tiers for a starting party (the villain is a level 3–5 fight): the
  // nearer side dungeons are easy, the farther ones and the lair
  // normal. The generator's "hard" floors (trolls, demons, wyverns) and
  // "boss" floors (dragons) would outclass the party long before the
  // villain does, so a roll never uses them.
  const diffs = ["easy", "normal"];
  const placeDungeon = (place: DrawnCard, site: (typeof sites)[number], isLair: boolean): Rec => {
    const rank = sites.indexOf(sites.find((s) => s.col === site.col && s.row === site.row && s.map === site.map)!);
    const difficulty = isLair ? "normal" : diffs[Math.min(diffs.length - 1, Math.floor((rank / Math.max(1, sites.length - 1)) * diffs.length))];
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
      })),
    };
    dungeons.push(rec);
    dungeonOf.set(place.id, rec);
    // The entrance announces itself (name, description, explored badge).
    mapEdits.push({ map: site.map, col: site.col, row: site.row, patch: { dungeon: id, show_link_placard: true } });
    realize(place, `dungeon:${id}`);
    const look = style === "dungeon" ? "dungeon" : `${style.replace(/_/g, " ")} dungeon`;
    log.push(`${place.label} → ${isLair ? "the lair, " : ""}${difficulty === "easy" ? "an" : "a"} ${difficulty} ${look} on ${site.map} (${site.col}, ${site.row})`);
    return rec;
  };
  for (const [i, place] of order.entries()) {
    const site = i === 0 && lair ? freeSites.pop() : freeSites.shift();
    if (!site) {
      log.push(`No dungeon site left for ${place.label}; it stays on the board.`);
      continue;
    }
    placeDungeon(place, site, place === lair);
  }
  /** A side dungeon for a quest with nowhere else to go (the story drew
   *  no place but the lair): a fresh place name on a free site. */
  const spareDungeon = (): Rec | undefined => {
    const site = freeSites.shift();
    if (!site) return undefined;
    const taken = new Set([...story.cards.map((c) => c.label.toLowerCase()), ...dungeons.map((d) => str(d.name).toLowerCase())]);
    const names = (opts.fragments ?? [])
      .filter((f) => f.kind === "name" && (f as { name_kind?: string }).name_kind?.toLowerCase() === "place" && f.status !== "Cut" && /^the\s/i.test(f.text) && !taken.has(f.text.toLowerCase()))
      .map((f) => f.text);
    const label = names.length ? pick(names) : pick(["The Old Workings", "The Sunken Cellars", "The Hollow Barrow"].filter((n) => !taken.has(n.toLowerCase())).concat("The Old Workings"));
    let id = `card:${slug(label)}`;
    for (let n = 2; story.cards.some((c) => c.id === id); n++) id = `card:${slug(label)}_${n}`;
    const card: DrawnCard = { id, kind: "dungeon", label };
    story.cards.push(card);
    return placeDungeon(card, site, false);
  };
  const lairDungeon = lair ? dungeonOf.get(lair.id) : undefined;
  /** Where the lair lies from town, as people would say it: "far to the
   *  north-east" ("" when the town isn't on the lair's map). */
  const lairWhere = (() => {
    const at = mapEdits.find((e) => lairDungeon && e.patch.dungeon === lairDungeon.id);
    return at && gateFound && at.map === overview?.id ? bearing(at.col - gate.col, at.row - gate.row) : "";
  })();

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
      id, name: card.label, description: card.note && !card.note.trim().endsWith("?") ? card.note.trim() : "", area: "dungeon", theme: from.theme ?? "", tags: [ROLLED_TAG],
      level: from.level ?? 1, weight: 0, monster_party_tile: from.monster_party_tile ?? "", monsters: [...(from.monsters as unknown[])],
      custom_map: "", darkness: false,
    };
    encounters.push(rec);
    realize(card, `enc:${id}`);
    log.push(`${card.label} → an encounter like "${str(from.name)}" (level ${String(from.level ?? 1)})`);
    return rec;
  };
  const antagonistEnc = antagonist ? makeEncounter(antagonist, true) : null;
  // Creatures, and any band or bandit chief a quest sets out to defeat,
  // are fights. A person is one only with a den of their own; anyone
  // else lives in town, and is confronted there (Objectives, below).
  const defeated = new Set(story.strings.filter((s) => s.rel.toLowerCase() === "defeat" && s.from.startsWith("quest:")).map((s) => s.to));
  const hasDen = (id: string) => story.strings.some((s) => s.from === id && s.rel.toLowerCase() === "lives in" && s.to.startsWith("dungeon:"));
  const isFoe = (c: DrawnCard) => defeated.has(c.id) && (c.kind === "faction" || (c.kind === "person" && hasDen(c.id)));
  for (const c of [...story.cards]) if (c.kind === "creature" || isFoe(c)) makeEncounter(c, false);

  // A captor who roams the wilds (its home is a whole map) still needs
  // somewhere to hold a prisoner: a den of its own.
  for (const captor of new Set(story.strings.filter((s) => s.rel.toLowerCase() === "captive of" && s.to.startsWith("enc:")).map((s) => s.to))) {
    if (captor === `enc:${str(antagonistEnc?.id)}` || touching(captor).some((s) => other(s, captor).startsWith("dungeon:"))) continue;
    const den = spareDungeon();
    if (den) story.strings.push({ id: `s_${captor.slice(4)}_den`, from: captor, to: `dungeon:${str(den.id)}`, rel: "lives in" });
  }

  // ── People the stage had no townsperson for → new NPCs ────────────
  // A captive is held in the dungeon of their captor (the lair, for the
  // antagonist); everyone else gets an open cell in town.
  const townRec = input.maps.find((m) => str(m.id) === town?.id);
  const walkable = opts.walkable ?? walkableFromTiles();
  const placedAt = new Map<string, Seat>(stage.npcSpots.map((n) => [`npc:${n.npcId}`, { map: n.map, col: n.col, row: n.row }]));
  const drawnPeople = story.cards.filter((c) => c.kind === "person");
  const seats = townRec && drawnPeople.length ? townSeats(townRec, walkable, rand, drawnPeople.length) : [];
  const sprites = [...new Set(input.npcs.map((n) => str(n.sprite)).filter((sp) => /(^|\/)person\//.test(sp) && !/_musician_/.test(sp)))];
  /** The dungeon a person is held captive in: their captor's (the
   *  lair, for the antagonist), or one they're held in directly. */
  const prisonFor = (personId: string): Rec | undefined => {
    const captor = touching(personId).find((s) => s.from === personId && s.rel.toLowerCase() === "captive of")?.to;
    if (!captor) return undefined;
    if (captor.startsWith("dungeon:")) return dungeons.find((d) => `dungeon:${d.id}` === captor);
    if (captor === `enc:${str(antagonistEnc?.id)}` || touching(captor).some((s) => other(s, captor) === lair?.id || other(s, captor) === `dungeon:${str(lairDungeon?.id)}`)) return lairDungeon;
    // A captor with more than one dungeon keeps each prisoner in a
    // different one (a dungeon holds one).
    const theirs = dungeons.filter((d) => touching(captor).some((s) => other(s, captor) === `dungeon:${d.id}`));
    return theirs.find((d) => !d.prisoner_npc) ?? theirs[0];
  };
  for (const person of drawnPeople) {
    let id = `rolled_${slug(person.label)}`;
    for (let n = 2; input.npcs.some((x) => str(x.id) === id) || npcs.some((x) => x.id === id); n++) id = `rolled_${slug(person.label)}_${n}`;
    const rec: Rec = { id, name: person.label, sprite: pick(sprites.length ? sprites : FALLBACK_SPRITES), counter: null, dialogs: [], behavior: "wander", tags: [ROLLED_TAG] };
    const prison = prisonFor(person.id);
    if (prison && !prison.prisoner_npc) {
      prison.prisoner_npc = id;
      rec.behavior = "still";
      npcs.push(rec);
      realize(person, `npc:${id}`);
      log.push(`${person.label} → held prisoner on the bottom floor of ${str(prison.name)}`);
      continue;
    }
    const seat = seats.shift();
    if (!seat) {
      log.push(`${person.label}: no open cell in town; they stay on the board.`);
      continue;
    }
    npcs.push(rec);
    mapEdits.push({ map: seat.map, col: seat.col, row: seat.row, patch: { npc: id } });
    placedAt.set(`npc:${id}`, seat);
    realize(person, `npc:${id}`);
    log.push(`${person.label} → a new townsperson at ${seat.map} (${seat.col}, ${seat.row})`);
  }

  // Townsfolk the story says are held captive leave town for their
  // captor's dungeon, as its prisoner.
  for (const [key, seat] of [...placedAt]) {
    const prison = prisonFor(key);
    if (!prison || prison.prisoner_npc || seat.map !== town?.id) continue;
    prison.prisoner_npc = key.slice(4);
    mapEdits.push({ map: seat.map, col: seat.col, row: seat.row, patch: { npc: null } });
    placedAt.delete(key);
    log.push(`${labelOf(key) ?? key.slice(4)} → taken from town, held prisoner on the bottom floor of ${str(prison.name)}`);
  }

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
  /** What kind of ask each side quest is, for its giver's words. */
  const situation = new Map<Rec, QuestSituation>();
  const prisonOf = (npcKey: string) => dungeons.find((d) => `npc:${str(d.prisoner_npc)}` === npcKey);
  /** Meeting someone in town: a search when something took them, else a
   *  word with a neighbor everyone can see is right there. */
  const meetingWith = (npcKey: string): "find" | "talk" => (story.strings.some((s) => s.to === npcKey && s.rel.toLowerCase() === "took") ? "find" : "talk");
  const MEETING = { find: "Find", talk: "Speak with", confront: "Confront" };
  const captorOf = (npcId: string) => story.strings.find((s) => s.from === `npc:${npcId}` && s.rel.toLowerCase() === "captive of")?.to;
  const foesTaken = new Set(antagonistEnc ? [`enc:${str(antagonistEnc.id)}`] : []);
  for (const q of quests) {
    // A choice (complete_on "any"): one step per person it could save,
    // and the first one reached is the one saved. With fewer than two
    // to reach, it is an ordinary quest after all.
    if (q !== main && q.complete_on === "any") {
      const qid = `quest:${str(q.id)}`;
      // The people sought: met by a step already (a townsperson the
      // idea knew), or by a story string (someone the roll drew).
      const stepNpcs = ((q.steps as Rec[] | undefined) ?? []).filter((st) => st.kind === "meet" && str(st.npc_id)).map((st) => `npc:${str(st.npc_id)}`);
      const sides = [...new Set([...stepNpcs, ...story.strings.filter((s) => s.from === qid && s.rel.toLowerCase() === "meet" && s.to.startsWith("npc:")).map((s) => s.to)])]
        .filter((k) => placedAt.has(k) || prisonOf(k));
      if (sides.length >= 2) {
        const names = sides.map((k) => labelOf(k) ?? k.slice(4));
        q.name = `Save ${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
        q.steps = sides.map((k, i) => {
          const prison = prisonOf(k);
          if (prison) used.add(String(prison.id));
          return {
            id: `${str(q.id)}_step_${i + 1}`, name: prison ? `Free ${names[i]} from ${str(prison.name)}` : `Find ${names[i]}`, kind: "meet", npc_id: k.slice(4),
            description: `${prison ? `${names[i]} is held on the lowest floor of ${str(prison.name)}.` : `${names[i]} is somewhere in town.`} There's only time to save one.`,
            meet_dialog: "You came for me. I won't forget it.",
          };
        });
        situation.set(q, "choice");
        log.push(`${str(q.name)}: a choice, whoever the party reaches first is saved`);
        continue;
      }
      delete q.complete_on;
      q.steps = (q.steps as Rec[] | undefined)?.slice(0, 1) ?? [];
    }
    const first = (q.steps as Rec[] | undefined)?.[0];
    // An idea that already set a meeting with someone now held prisoner
    // is a rescue.
    if (q !== main && first?.kind === "meet" && (q.steps as Rec[]).length === 1 && prisonOf(`npc:${str(first.npc_id)}`)) {
      const who = labelOf(`npc:${str(first.npc_id)}`) ?? str(first.npc_id);
      const prison = prisonOf(`npc:${str(first.npc_id)}`)!;
      q.name = `Rescue ${who}`;
      q.steps = [{ ...first, name: `Free ${who} from ${str(prison.name)}`, description: `${who} is held on the lowest floor of ${str(prison.name)}.` }];
      used.add(String(prison.id));
      situation.set(q, "rescue");
      log.push(`${str(q.name)}: free them on the bottom floor of ${str(prison.name)}`);
      continue;
    }
    // A meeting with someone who stands in town is named for them (not
    // for whoever the idea started from: "Rescue <monster>").
    if (q !== main && first?.kind === "meet" && (q.steps as Rec[]).length === 1 && placedAt.has(`npc:${str(first.npc_id)}`)) {
      const who = labelOf(`npc:${str(first.npc_id)}`) ?? str(first.npc_id);
      const kind = meetingWith(`npc:${str(first.npc_id)}`);
      q.name = `${MEETING[kind]} ${who}`;
      q.steps = [{ ...first, name: str(q.name), description: `${who} is somewhere in ${str(town?.name) || "town"}.` }];
      situation.set(q, kind);
      log.push(`${str(q.name)}: meet them in town`);
      continue;
    }
    if (q === main || (Array.isArray(q.steps) && (q.steps as unknown[]).length)) continue;
    const qid = `quest:${str(q.id)}`;
    const aim = (rel: string, prefix: string) => story.strings.find((s) => s.from === qid && s.rel.toLowerCase() === rel && s.to.startsWith(prefix))?.to;
    // Each foe is one quest's fight: a second quest after the same one
    // delves instead.
    const foe = [aim("defeat", "enc:")].find((f) => f && !foesTaken.has(f));
    if (foe) foesTaken.add(foe);
    const sought = aim("meet", "npc:") ?? aim("defeat", "npc:");
    // Someone to find: a prisoner is rescued in their dungeon, anyone
    // else is met where they stand.
    if (sought && placedAt.has(sought) || (sought && prisonOf(sought))) {
      const who = labelOf(sought) ?? sought.slice(4);
      const prison = prisonOf(sought);
      const kind = aim("defeat", "npc:") ? "confront" : meetingWith(sought);
      q.name = prison ? `Rescue ${who}` : `${MEETING[kind]} ${who}`;
      q.steps = [{
        id: `${str(q.id)}_step_1`, name: prison ? `Free ${who} from ${str(prison.name)}` : str(q.name), kind: "meet", npc_id: sought.slice(4),
        description: prison ? `${who} is held on the lowest floor of ${str(prison.name)}.` : `${who} is somewhere in ${str(town?.name) || "town"}.`,
      }];
      if (prison) used.add(String(prison.id));
      situation.set(q, prison ? "rescue" : kind);
      log.push(`${str(q.name)}: ${prison ? `free them on the bottom floor of ${str(prison.name)}` : "meet them in town"}`);
      continue;
    }
    // A dungeon the quest (its giver, its foe) is tied to, else the nearest free one.
    const near = new Set([qid, ...touching(qid).map((s) => other(s, qid))]);
    const isTied = (d: Rec) => [...near].some((n) => touching(n).some((s) => other(s, n) === `dungeon:${d.id}`)) || near.has(`dungeon:${d.id}`);
    // The lair belongs to the main quest: a side quest goes there only
    // when no other dungeon is left.
    // A foe with several dungeons is hunted where they hold a prisoner.
    const holdsForFoe = (d: Rec) => !!foe && !!d.prisoner_npc && captorOf(str(d.prisoner_npc)) === foe;
    const tied = dungeons.find((d) => d !== lairDungeon && holdsForFoe(d)) ?? dungeons.find((d) => d !== lairDungeon && isTied(d));
    const target = tied ?? dungeons.find((d) => !used.has(String(d.id))) ?? dungeons.find((d) => d !== lairDungeon) ?? spareDungeon();
    if (!target) {
      log.push(`${str(q.name)}: no dungeon to send the party to; it has no objective yet.`);
      continue;
    }
    used.add(String(target.id));
    const levels = (target.levels as unknown[]).length;
    const enc = foe ? encounters.find((e) => `enc:${str(e.id)}` === foe) : undefined;
    if (enc) {
      // A fight that waits on the bottom floor, like the villain's.
      q.name = `Defeat ${str(enc.name)}`;
      q.steps = [{
        id: `${str(q.id)}_step_1`, name: `Defeat ${str(enc.name)}`, kind: "kill", encounter_id: enc.id, count: 1,
        location_kind: "dungeon", dungeon_id: target.id, dungeon_level: levels,
        description: `${str(enc.name)} waits on the lowest floor of ${str(target.name)}.`,
      }];
      situation.set(q, "hunt");
      if (!isTied(target)) story.strings.push({ id: `s_${str(q.id)}_lives`, from: foe as string, to: `dungeon:${target.id}`, rel: "lives in" });
      log.push(`${str(q.name)}: on floor ${levels} of ${str(target.name)}`);
      continue;
    }
    q.name = `Delve into ${str(target.name)}`;
    q.steps = [{ id: `${str(q.id)}_step_1`, name: `Reach the bottom of ${str(target.name)}`, kind: "reach", dungeon_id: target.id, dungeon_level: levels, description: `Go down to floor ${levels}, the lowest of ${str(target.name)}.` }];
    story.strings.push({ id: `s_${str(q.id)}_reach`, from: qid, to: `dungeon:${target.id}`, rel: "delve into" });
    situation.set(q, "delve");
    log.push(`${str(q.name)}: reach the bottom of ${str(target.name)}`);
  }

  // ── Captives of the antagonist → the lair's prisoner ──────────────
  if (lairDungeon && antagonistEnc) {
    const captive = story.strings.find((s) => s.rel === "captive of" && s.to === `enc:${antagonistEnc.id}` && s.from.startsWith("npc:"));
    if (captive && !lairDungeon.prisoner_npc) {
      lairDungeon.prisoner_npc = captive.from.slice(4);
      log.push(`${captive.from.slice(4)} is held prisoner in ${str(lairDungeon.name)}`);
    }
  }

  // ── The lead: the side quest that shows the way to the lair ───────
  const inLair = (q: Rec) =>
    !!lairDungeon && ((q.steps as Rec[] | undefined) ?? []).some((s) => s.dungeon_id === lairDungeon.id || (str(s.npc_id) && prisonOf(`npc:${str(s.npc_id)}`) === lairDungeon));
  const giverOf = (q: Rec) => story.strings.find((s) => s.rel === "gives" && s.to === `quest:${str(q.id)}` && s.from.startsWith("npc:"))?.from;
  let lead = main && antagonistEnc && lairDungeon ? quests.find((q) => q !== main && q.id === roll.lead?.quest) : undefined;
  const leadGiver = lead ? giverOf(lead) : undefined;
  if (lead && (!leadGiver || placedAt.get(leadGiver)?.map !== town?.id || !["rescue", "confront", "hunt"].includes(situation.get(lead) ?? "") || inLair(lead))) {
    log.push(`${str(lead.name)} can't lead to the lair; the opening names it instead`);
    lead = undefined;
  }

  // ── Captors no quest hunts → on guard over their prisoner ─────────
  // A captor with a quest to defeat them is placed by that quest. Any
  // other would never appear, so their prison names them as its keeper.
  // Each is in one place only: with two prisoners, the lead's comes first.
  const present = new Set(quests.flatMap((q) => ((q.steps as Rec[] | undefined) ?? []).filter((s) => s.kind === "kill").map((s) => str(s.encounter_id))));
  const leadNpc = str((lead?.steps as Rec[] | undefined)?.[0]?.npc_id);
  for (const d of [...dungeons].sort((a, b) => Number(!!leadNpc && b.prisoner_npc === leadNpc) - Number(!!leadNpc && a.prisoner_npc === leadNpc))) {
    const captor = d.prisoner_npc ? captorOf(str(d.prisoner_npc)) : undefined;
    const enc = encounters.find((e) => `enc:${str(e.id)}` === captor);
    if (!enc || present.has(str(enc.id))) continue;
    present.add(str(enc.id));
    d.prisoner_keeper = enc.id;
    log.push(`${str(enc.name)} → guards their prisoner on the bottom floor of ${str(d.name)}`);
  }

  // Work inside the lair waits until someone knows where it is.
  if (lead) for (const q of quests) {
    if (q === main || !inLair(q)) continue;
    q.requires = [...((q.requires as string[]) ?? []), str(lead.id)];
    q.locked_dialog = `${str(antagonistEnc!.name)} is behind my trouble, and nobody knows where to look. If you ever learn the way, come back to me.`;
    log.push(`${str(q.name)}: waits until the way to ${str(lairDungeon!.name)} is known`);
  }

  // ── Quest givers → their townsperson's cell ───────────────────────
  // The lead first: it never waits behind its giver's other quest.
  const givenAt = new Map<string, string>();
  for (const q of lead ? [lead, ...quests.filter((x) => x !== lead)] : quests) {
    const qid = `quest:${str(q.id)}`;
    const giver = story.strings.find((s) => s.rel === "gives" && s.to === qid && s.from.startsWith("npc:"));
    const spot = giver ? placedAt.get(giver.from) : undefined;
    if (!spot) continue;
    // One cell gives one quest: a giver's second goes on the notice
    // board, or opens once their first is done.
    const first = givenAt.get(`${spot.map}:${spot.col}:${spot.row}`);
    if (first) {
      if (!Array.isArray(q.boards) || !q.boards.length) q.start_triggers = [{ kind: "quest_done", quest_id: first }];
      log.push(`${str(q.name)}: ${Array.isArray(q.boards) && q.boards.length ? "on the notice board" : "opens after their first quest"} (its giver already offers one)`);
      continue;
    }
    givenAt.set(`${spot.map}:${spot.col}:${spot.row}`, str(q.id));
    mapEdits.push({ map: spot.map, col: spot.col, row: spot.row, patch: { quest: q.id } });
    delete q.boards;
    log.push(`${str(q.name)}: given by the townsperson at ${spot.map} (${spot.col}, ${spot.row})`);
  }

  let stakes = "";
  // ── The main quest as a chain of beats ────────────────────────────
  // One objective per quest, chained by "starts after": hear the plea
  // of someone the antagonist wrongs, find the lair, defeat the
  // antagonist on its bottom floor. All three share a storyline.
  if (main && lairDungeon && antagonistEnc) {
    const storyline = str(main.name);
    main.storyline = storyline;
    const antKey = `enc:${str(antagonistEnc.id)}`;
    const antName = str(antagonistEnc.name);
    const lairName = str(lairDungeon.name);
    const whereabouts = lairWhere ? `${lairWhere} of ${str(town?.name) || "town"}` : `out in the wilds, beyond ${str(town?.name) || "town"}`;
    const inStory = (k: string) => story.strings.some((s) => s.from === k || s.to === k);
    const townSpot = (k: string) => placedAt.get(k)?.map === town?.id;
    const wronged = touching(antKey).map((s) => other(s, antKey)).filter((k) => k.startsWith("npc:") && townSpot(k));
    const giverKey = (lead ? leadGiver : undefined) ?? wronged[0] ?? [...placedAt.keys()].find((k) => inStory(k) && townSpot(k)) ?? [...placedAt.keys()].find(townSpot);
    const giverName = giverKey ? labelOf(giverKey) ?? "a townsperson" : "";
    const townName = town?.name ?? "town";
    const beats: Rec[] = [];
    // How the story opens (the premise's Openings, picked by the roll),
    // falling back to a plea when the stage can't stage it.
    const boardId = stage.boards[0]?.boardId;
    const loreNeedingSpots = lore.filter((l) => !story.strings.some((s) => s.from === `lore:${str(l.id)}` && s.rel === "found in" && s.to.startsWith("dungeon:"))).length;
    const spareLoreSpot = stage.loreSpots.filter((l) => !l.loreId).length > loreNeedingSpots;
    let opening = roll.opening ?? "plea";
    if ((opening === "bounty" && !boardId) || (opening === "arrival" && !overview) || (opening === "writing" && !spareLoreSpot)) opening = "plea";
    if (opening === "plea" && !giverKey) opening = boardId ? "bounty" : "none";
    // With a lead, nobody can name the lair yet: not the opening, and
    // not a premise that says where the villain strikes from.
    const unnamed = (text: string) => (lead ? text.split(lairName).join("a hidden lair") : text);
    const premiseText = unnamed(str(main.description));
    // What the villain is up to. People and the quest log say this, not
    // the premise, which can name places with nothing to do there.
    stakes = roll.stakes ? `${unnamed(roll.stakes)}.` : "";
    const told = (text: string) => [text, stakes].filter(Boolean).join(" ");
    const ask = `Ask ${giverName}.`;
    let hearStart: Rec = { start_triggers: [{ kind: "game_start", message: `${giverName} in ${townName} is asking for help.` }] };
    let findStart: Rec[] | undefined;
    let findExtra: Rec = {};
    const hearOut = () => {
      beats.push({
        id: `${str(main.id)}_plea`, name: `${giverName}'s Plea`, description: `${giverName} in ${townName} is asking for help.`, tags: [ROLLED_TAG], storyline,
        ...hearStart,
        steps: [{
          id: `${str(main.id)}_plea_step_1`, name: `Hear ${giverName} out`, kind: "meet", npc_id: giverKey!.slice(4), ...(town ? { map_id: town.id } : {}),
          description: `${giverName} is in ${townName}.`,
        }],
        rewards: { xp: 25 },
      });
      story.strings.push({ id: `s_${str(main.id)}_plea`, from: `quest:${str(main.id)}_plea`, to: giverKey!, rel: "meet" });
    };
    if (opening === "plea" && giverKey) {
      hearOut();
    } else if (opening === "bounty") {
      // A notice on the town board: taking it starts the hunt.
      const notice = `A notice on the board in ${townName}: “REWARD for whoever puts an end to ${antName}. ${stakes ? `${stakes} ` : ""}${lead ? `Lair unknown. ${ask}` : `Last seen near ${lairName}.`}”`;
      findExtra = { boards: [boardId], start_dialog: notice, description: notice };
      main.description = notice;
    } else if (opening === "arrival") {
      // Word reaches the party once they set out into the wilds.
      const word = `A frightened traveller on the road: “Turn back! ${antName} is abroad${lead ? `, and nobody knows from where. ${giverName} in ${townName} may know more.` : `, out of ${lairName}.`}${stakes ? ` ${stakes}` : ""}”`;
      findStart = [{ kind: "enter_map", map_id: overview!.id, message: word }];
      findExtra = { description: word };
      main.description = word;
    } else if (opening === "writing") {
      // Something readable in town tells the tale; reading it starts the hunt.
      const loreId = `${str(main.id)}_account`;
      lore.push({
        id: loreId, name: `An Account of ${midName(antName)}`, tags: [ROLLED_TAG], xp: 25,
        paragraphs: [...(premiseText ? [`${premiseText}.`] : []), lead ? `${antName} must be stopped, but the lair was never found. ${giverName} in ${townName} may know more.` : `Whoever reads this: ${antName} lairs in ${lairName}. Someone must go.`].map(lowerThe),
      });
      const read = `You read An Account of ${midName(antName)}: ${lead ? `the lair was never found. ${giverName} in ${townName} may know more.` : `${antName} lairs in ${lairName}.`}`;
      findStart = [{ kind: "read_lore", lore_id: loreId, message: read }];
      findExtra = { description: told(read) };
      main.description = read;
    }
    log.push(`Opening: ${opening}${roll.opening && roll.opening !== opening ? ` (the stage can't stage ${roll.opening})` : ""}`);
    // With a lead, every opening sends the party to its giver, and the
    // way to the lair opens when the lead is done.
    let leadFind: Rec = {};
    if (lead) {
      if (opening !== "plea") {
        hearStart = { ...(findStart ? { start_triggers: findStart } : {}), ...findExtra };
        hearOut();
        findStart = undefined;
        findExtra = {};
      }
      const step = (lead.steps as Rec[])[0];
      const teller = str(step.npc_id) ? labelOf(`npc:${str(step.npc_id)}`) : undefined;
      // Hearing the giver out starts the lead itself, so the party always
      // has a quest under way: what to do next is in the quest log.
      lead.start_triggers = [{ kind: "quest_done", quest_id: `${str(main.id)}_plea`, message: `It may lead you to ${antName}.` }];
      lead.storyline = storyline;
      const word = `${teller ? `${teller} told you` : "Now you know"} where ${antName} hides: ${lairName}, ${whereabouts}.`;
      leadFind = { description: word, start_triggers: [{ kind: "quest_done", quest_id: str(lead.id), message: word }] };
      story.strings.push({ id: `s_${str(main.id)}_lead`, from: `quest:${str(lead.id)}`, to: `quest:${str(main.id)}_find`, rel: "unlocks" });
    }
    const prev = beats[0];
    beats.push({
      id: `${str(main.id)}_find`, name: `Find ${lairName}`, description: `${antName} lairs in ${lairName}.`, tags: [ROLLED_TAG], storyline,
      // A bounty starts when taken from the board, so it has no trigger.
      ...(findExtra.boards && !prev ? {} : { start_triggers: prev ? [{ kind: "quest_done", quest_id: prev.id }] : findStart ?? [{ kind: "game_start", message: `${antName} lairs in ${lairName}.` }] }),
      ...findExtra,
      ...leadFind,
      steps: [{ id: `${str(main.id)}_find_step_1`, name: `Enter ${lairName}`, kind: "reach", location_kind: "dungeon", dungeon_id: lairDungeon.id, dungeon_level: 1, description: `The way in is ${whereabouts}.` }],
      rewards: { xp: 50 },
    });
    story.strings.push({ id: `s_${str(main.id)}_find`, from: `quest:${str(main.id)}_find`, to: `dungeon:${str(lairDungeon.id)}`, rel: "delve into" });
    main.start_triggers = [{ kind: "quest_done", quest_id: beats[beats.length - 1].id }];
    main.rewards = { xp: 300, gold: 200 };
    quests.splice(quests.indexOf(main), 0, ...beats);
    log.push(`Main story: ${[...beats.slice(0, -1), ...(lead ? [lead] : []), ...beats.slice(-1), main].map((b) => str(b.name)).join(" → ")}`);
  }
  // ── What each quest giver says ────────────────────────────────────
  // The offer and the thanks, in the giver's voice, from the story
  // around the quest and the fragment library's Dialog lines.
  let leadAsk = "";
  const talkRand = layerRng(seed, "cast", "dialog");
  const fragments = opts.fragments ?? [];
  const townName = str(town?.name) || "town";
  const dungeonName = (id: unknown) => str(dungeons.find((d) => d.id === id)?.name);
  const tiesOf = (giverKey: string, about: Set<string>): GiverTie[] => {
    const ties: GiverTie[] = [];
    for (const s of story.strings.filter((x) => x.from === giverKey)) {
      const rel = s.rel.toLowerCase();
      const name = labelOf(s.to);
      if (!name) continue;
      const isItem = story.cards.some((c) => c.id === s.to && c.kind === "item");
      if (rel === "wants" && isItem) ties.push({ rel: "wants", what: name });
      else if (!about.has(s.to)) continue;
      else if (rel === "loves" || rel === "fears" || rel === "hates" || rel === "accuses") ties.push({ rel, who: name });
    }
    return ties;
  };
  for (const q of quests) {
    const kind = situation.get(q);
    const qid = `quest:${str(q.id)}`;
    const giverKey = story.strings.find((s) => s.rel === "gives" && s.to === qid && s.from.startsWith("npc:"))?.from;
    const giver = giverKey ? labelOf(giverKey) : undefined;
    if (!kind || !giverKey || !giver) continue;
    const step = ((q.steps as Rec[] | undefined) ?? [])[0] ?? {};
    const soughtKey = str(step.npc_id) ? `npc:${str(step.npc_id)}` : undefined;
    const prison = soughtKey ? prisonOf(soughtKey) : undefined;
    const placeId = prison?.id ?? step.dungeon_id;
    const foeKey = step.encounter_id
      ? `enc:${str(step.encounter_id)}`
      : soughtKey && prison
        ? story.strings.find((s) => s.from === soughtKey && s.rel.toLowerCase() === "captive of")?.to
        : placeId
          ? story.strings.find((s) => s.to === `dungeon:${str(placeId)}` && s.rel.toLowerCase() === "lives in" && s.from.startsWith("enc:"))?.from
          : undefined;
    const item = story.strings
      .filter((s) => (s.from === giverKey && s.rel.toLowerCase() === "wants") || (s.from === foeKey && /^took$|^holds$|^guards$/.test(s.rel.toLowerCase())))
      .map((s) => story.cards.find((c) => c.id === s.to && c.kind === "item")?.label)
      .find(Boolean);
    const talk = questDialog({
      situation: kind, giver, town: townName,
      npc: soughtKey ? labelOf(soughtKey) : undefined,
      other: kind === "choice" ? labelOf(`npc:${str(((q.steps as Rec[])[1] ?? {}).npc_id)}`) : undefined,
      villain: foeKey ? labelOf(foeKey) : undefined,
      place: placeId ? dungeonName(placeId) : undefined,
      item,
      ties: tiesOf(giverKey, new Set([soughtKey, foeKey].filter((k): k is string => !!k))),
    }, fragments, talkRand);
    q.start_dialog = talk.start;
    q.end_dialog = talk.end;
    q.done_dialog = talk.done;
    // The quest log's reminder of who asked and why, in their words.
    q.description = `Asked by ${giver} in ${townName}: “${talk.start}”`;
    if (q === lead) {
      leadAsk = talk.ask;
      q.description = `Asked by ${giver} in ${townName}: “${talk.ask}” This may lead you to ${str(antagonistEnc?.name)}.`;
    }
  }
  // A quest no one in town gives (a notice-board posting) keeps its
  // offer as its quest log reminder.
  // One no one gives or posts says where its first step leads.
  for (const q of quests) {
    if (str(q.description)) continue;
    const first = ((q.steps as Rec[] | undefined) ?? [])[0];
    q.description = str(q.start_dialog) || str(first?.description) || `${str(q.name)}.`;
  }
  // The main story's opening plea, in the same voice.
  // (meet_dialog: said when the party finds them.)
  const pleaQuest = main ? quests.find((q) => q.id === `${str(main.id)}_plea`) : undefined;
  const pleaStep = (pleaQuest?.steps as Rec[] | undefined)?.[0];
  if (pleaStep && antagonistEnc && lairDungeon) {
    const giverKey = `npc:${str(pleaStep.npc_id)}`;
    const antKey = `enc:${str(antagonistEnc.id)}`;
    const talk = questDialog({
      situation: lead ? "lead" : "villain", giver: labelOf(giverKey) ?? "a townsperson", town: townName,
      villain: str(antagonistEnc.name), place: str(lairDungeon.name),
      // With a lead, their own trouble comes next, with its own tie.
      ties: lead ? [] : tiesOf(giverKey, new Set([antKey])),
      stakes,
    }, fragments, talkRand);
    // With a lead, they go straight on to what they need done.
    pleaStep.meet_dialog = [talk.start, leadAsk].filter(Boolean).join(" ");
    const pleaGiver = labelOf(giverKey) ?? "a townsperson";
    const villain = str(antagonistEnc.name);
    if (lead) {
      pleaQuest!.learned = `${stakes ? `${stakes} ` : ""}${villain} must be stopped, but nobody knows where to look. Start with what ${pleaGiver} asked of you: ${str(lead.name)}.`;
      main!.description = `${stakes ? `${stakes} ` : ""}Put an end to it.`;
    } else {
      // Once heard, the main quest keeps their words.
      main!.description = `${pleaGiver} told you: “${talk.start}”`;
    }
  }

  // Reveals: a truth hidden by a situation comes out when its quest is
  // done — said by the teller when they're the one the party meets,
  // else at the turn-in.
  for (const q of quests) {
    const qid = `quest:${str(q.id)}`;
    const truths = story.strings.filter((s) => s.hidden?.by_quest === qid);
    if (!truths.length) continue;
    const said = truths
      // The lead's teller says this one in their own words, below.
      .filter((s) => !(q === lead && s.rel.toLowerCase() === "serves"))
      .map((s) => {
        const a = labelOf(s.from);
        const b = labelOf(s.to);
        return a && b ? `${a} ${s.rel.toLowerCase()} ${b}.` : null;
      })
      .filter((x): x is string => !!x);
    if (!said.length) continue;
    const truth = `The truth: ${said.join(" ")}`;
    const step = ((q.steps as Rec[] | undefined) ?? []).find((st) => st.kind === "meet" && truths.some((t) => t.hidden?.told_by === `npc:${str(st.npc_id)}`));
    if (step) step.meet_dialog = [str(step.meet_dialog), truth].filter(Boolean).join(" ");
    else q.end_dialog = [str(q.end_dialog), truth].filter(Boolean).join(" ");
    // Kept in the quest log once the quest is done, so the party can
    // look it up later.
    q.learned = said.join(" ");
    log.push(`${str(q.name)}: reveals "${said.join(" ")}"`);
  }

  // The lead ends with the way to the lair, from whoever was freed or
  // confronted; the quest log keeps it.
  if (lead && antagonistEnc && lairDungeon) {
    const step = (lead.steps as Rec[])[0];
    const who = `npc:${str(step.npc_id)}`;
    const kind = situation.get(lead) === "rescue" ? "rescue" : "confront";
    const captor = story.strings.find((s) => s.from === who && s.rel.toLowerCase() === "captive of")?.to;
    const villain = str(antagonistEnc.name);
    const place = str(lairDungeon.name);
    if (step.kind === "meet") {
      const line = lairLine(kind, { villain, place, monster: captor ? labelOf(captor) : undefined }, fragments, layerRng(seed, "cast", "lead"));
      const tip = lairWhere ? `${place} is ${lairWhere} of ${townName}.` : "";
      step.meet_dialog = [line, tip, str(step.meet_dialog)].filter(Boolean).join(" ");
    } else lead.end_dialog = [str(lead.end_dialog), `And now we know the way to ${place}, where ${villain} hides.`].filter(Boolean).join(" ");
    const serves = story.strings.find((s) => s.hidden?.by_quest === `quest:${str(lead!.id)}` && s.rel.toLowerCase() === "serves");
    const servant = serves ? labelOf(serves.from) : undefined;
    lead.learned = [servant ? `${servant} serves ${villain}.` : "", `${villain} hides in ${place}${lairWhere ? `, ${lairWhere} of ${townName}` : ""}.`, str(lead.learned)].filter(Boolean).join(" ");
    log.push(`${str(lead.name)}: shows the way to ${place}`);
  }

  // Side quests pay by how deep they send the party: XP, gold and one
  // modest item (the main quest one a little better).
  const rewardRand = layerRng(seed, "cast", "rewards");
  const giftFor = (tier: number) => {
    const cap = REWARD_ITEM_CAP[Math.min(REWARD_ITEM_CAP.length, Math.max(1, tier)) - 1];
    const options = rewardItems(input.items, cap);
    return options.length ? [str(options[Math.floor(rewardRand() * options.length)].id)] : [];
  };
  for (const q of quests) {
    if (q.rewards) continue;
    const step = (q.steps as Rec[] | undefined)?.[0];
    const d = dungeons.find((x) => x.id === step?.dungeon_id);
    const tier = d ? diffs.indexOf(str(d.difficulty)) + 1 : 1;
    const items = giftFor(tier);
    q.rewards = { xp: 60 * Math.max(1, tier), gold: 30 * Math.max(1, tier), ...(items.length ? { items } : {}) };
  }
  if (main?.rewards && !(main.rewards as Rec).items) {
    const items = giftFor(REWARD_ITEM_CAP.length);
    if (items.length) main.rewards = { ...(main.rewards as Rec), items };
  }

  // ── Books and carvings, from the library's History and Lore ───────
  // Their own random stream, so they change nothing else in the roll.
  const writings = writeWritings({
    fragments: fragments as unknown as Fragment[], story, town: townName,
    villain: antagonistEnc ? str(antagonistEnc.name) : undefined,
    dungeons: dungeons.map((d) => ({ id: str(d.id), name: str(d.name), style: str(d.style), lair: d === lairDungeon, quest: quests.some((q) => ((q.steps as Rec[] | undefined) ?? []).some((s) => s.dungeon_id === d.id || (str(s.npc_id) && str(s.npc_id) === d.prisoner_npc))) })),
    taken: new Set([
      ...story.cards.map((c) => c.label), ...Object.values(npcNames),
      ...[...npcs, ...input.npcs, ...encounters, ...dungeons].map((r) => str(r.name)),
    ]),
    labelOf, rand: layerRng(seed, "cast", "writings"),
  });
  for (const l of lore) {
    const about = story.strings.find((s) => s.from === `lore:${str(l.id)}` && s.rel.toLowerCase() === "tells of")?.to;
    if ((l.paragraphs as string[])[0] === UNWRITTEN) l.paragraphs = writings.accountOf(about ?? "");
  }
  const newLore = (name: string, type: string, xp: number, paragraphs: string[]): string => {
    let id = `rolled_${slug(name)}`;
    for (let n = 2; [...input.lore, ...lore].some((l) => str(l.id) === id); n++) id = `rolled_${slug(name)}_${n}`;
    lore.push({ id, name, tags: [ROLLED_TAG, type], xp, paragraphs });
    return id;
  };
  if (writings.history) newLore(`A History of ${townName}`, "History", 25, writings.history);
  const inDungeon = new Set<string>();
  for (const d of dungeons) {
    const list = (writings.inDungeons[str(d.id)] ?? []).map((x) => ({ lore: newLore(x.title, x.type, 10, x.paragraphs), on: x.on, title: x.title }));
    if (!list.length) continue;
    d.writings = list.map(({ lore: id, on }) => ({ lore: id, on }));
    for (const x of list) inDungeon.add(x.lore);
    log.push(`${str(d.name)}: ${list.map((x) => `${x.title} (${x.on === "stone" ? "a carved stone" : "a book"})`).join(", ")}`);
  }

  // ── Lore → a dungeon it's found in, else a free lore spot ─────────
  const freeSpots = stage.loreSpots.filter((l) => !l.loreId).sort(() => rand() - 0.5);
  for (const l of lore) {
    if (inDungeon.has(str(l.id))) continue;
    const lid = `lore:${str(l.id)}`;
    const foundIn = story.strings.find((s) => s.from === lid && s.rel === "found in" && s.to.startsWith("dungeon:"));
    const d = foundIn ? dungeons.find((x) => `dungeon:${x.id}` === foundIn.to) : undefined;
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

  // ── Every cast person speaks to the story ─────────────────────────
  const people = new Set(story.strings.flatMap((s) => [s.from, s.to]).filter((k) => k.startsWith("npc:")));
  for (const key of people) {
    const id = key.slice(4);
    const name = labelOf(key) ?? id;
    const dialogs = dialogFor(key, name, story, labelOf);
    const rec = npcs.find((n) => n.id === id);
    if (rec) rec.dialogs = dialogs;
    // A stage townsperson's own lines are kept; a blank placeholder
    // gets the rolled ones.
    else if (input.npcs.some((n) => str(n.id) === id && !(Array.isArray(n.dialogs) && n.dialogs.length))) npcEdits[id] = { dialogs };
  }

  // Townsfolk outside the story still pass on the word about the lair.
  if (antagonistEnc && lairDungeon) {
    for (const spot of stage.npcSpots) {
      const rec = input.npcs.find((n) => str(n.id) === spot.npcId);
      if (people.has(`npc:${spot.npcId}`) || !rec || (Array.isArray(rec.dialogs) && rec.dialogs.length)) continue;
      npcEdits[spot.npcId] = { dialogs: [{ id: "rolled_1", title: "Rumor", text: pick(lead ? [
        `They say ${str(antagonistEnc.name)} is out there somewhere. Nobody knows where.`,
        `If anyone can help you with ${str(antagonistEnc.name)}, it's ${labelOf(leadGiver!) ?? "someone in trouble"}. Ask around.`,
      ] : [
        `They say ${str(antagonistEnc.name)} lairs in ${str(lairDungeon.name)}. Keep clear of it.`,
        `Folk won't go near ${str(lairDungeon.name)} any more. ${str(antagonistEnc.name)} is down there.`,
      ]) }] };
    }
  }

  story.pins = [...pins];
  return { story, quests, lore, dungeons, encounters, npcs, npcEdits, mapEdits, log };
}

// ── Applying / undoing a roll's map edits ───────────────────────────

/** What a cell held before a roll changed it, per field (absent field =
 *  the roll added it). Kept on the map record as `rolled_cells`. */
export interface RolledCell {
  col: number;
  row: number;
  prev: Rec;
}

const CELL_FIELDS = ["dungeon", "quest", "lore", "show_link_placard", "npc", "link"] as const;

/** The map as it was before any roll: only the cells a roll changed are
 *  put back, so the module's own edits to the map stay. */
export function unrollMap(map: Rec, rolledIds?: ReadonlySet<string>): Rec {
  // A generated overview (stageOverview.ts) goes back to the drawn grid
  // whole; the cells a roll changed on it go with it.
  const drawn = map.rolled_overview as { grid?: unknown } | undefined;
  if (drawn && Array.isArray(drawn.grid)) {
    const { rolled_overview: _o, rolled_cells: _c, ...rest } = map;
    return { ...rest, grid: drawn.grid };
  }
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

