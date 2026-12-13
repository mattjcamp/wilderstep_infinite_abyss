/**
 * Stage reader — works out what a rolled adventure can use in a module
 * from the content that's already drawn. No markup: the generator reads
 * the maps the way a designer would.
 *
 *   - Stage maps: the start map plus every map reachable from it by
 *     links (battle arenas excluded).
 *   - Dungeon sites: cells with a `dungeon` entrance, or — on an
 *     overview — a drawn entrance tile (cave entrance, mine, ruins,
 *     watchtower) with no id yet. The roll decides which dungeon goes
 *     there.
 *   - NPC spots: cells with an `npc` whose NPC is a person (a
 *     person/ sprite), has no shop counter and isn't a musician. The
 *     role is read from the sprite name (…_cleric → Priest).
 *     Shopkeepers, animals, monsters and performers stay as they are.
 *   - Lore spots: cells with `lore`, or a drawn readable object (book,
 *     signpost, gravestone, statue) with no id yet. Boards: cells with
 *     `board`.
 *   - Authored quests (cells with `quest`) are reported; they belong to
 *     a hand-written adventure and stay as they are.
 *
 * Pure: give it the module's merged maps / npcs / quests / party.
 */

export interface CellRef {
  map: string;
  col: number;
  row: number;
}

export interface StageMapInfo {
  id: string;
  name: string;
  kind: "overview" | "town" | "interior" | "other";
  width: number;
  height: number;
}

export interface NpcSpot extends CellRef {
  npcId: string;
  name: string;
  sprite: string;
  /** Role read from the sprite, e.g. "Priest". "Any" when unknown. */
  role: string;
  gender?: "male" | "female";
}

export interface StageProblem {
  message: string;
  at?: CellRef;
}

/** Why an NPC is kept as authored instead of being recast. */
export type FixedReason = "shop" | "animal" | "not a person" | "performer";

export interface Stage {
  start: CellRef | null;
  maps: StageMapInfo[];
  /** `dungeonId` is "" for a drawn entrance tile with no dungeon yet. */
  dungeonSites: Array<CellRef & { dungeonId: string; tile?: string }>;
  npcSpots: NpcSpot[];
  /** NPCs kept as authored: shopkeepers and animals. */
  fixedNpcs: Array<CellRef & { npcId: string; why: FixedReason }>;
  /** `loreId` is "" for a drawn readable object with no lore yet. */
  loreSpots: Array<CellRef & { loreId: string; tile?: string }>;
  boards: Array<CellRef & { boardId: string }>;
  authoredQuests: Array<CellRef & { questId: string }>;
  problems: StageProblem[];
}

interface RawMap {
  id: string;
  name?: string;
  tags?: string[];
  width?: number;
  height?: number;
  grid?: unknown;
}
interface RawNpc {
  id: string;
  name?: string;
  sprite?: string;
  counter?: string | null;
}

export interface StageInput {
  maps: readonly RawMap[];
  npcs: readonly RawNpc[];
  questIds: readonly string[];
  start?: { map_id?: string; col?: number; row?: number } | null;
}

/** Overview tiles that read as a way in: a dungeon site even with no
 *  dungeon id on the cell. */
const ENTRANCE_TILE = /(^|_)(cave_entrance|mine|ruins|watchtower|crypt|dungeon_entrance|tower_entrance)$/;
/** Tiles that read as something to read: a lore spot even with no
 *  lore id on the cell. (Notice boards are boards, not lore.) */
const READABLE_TILE = /(^|_)(book|book_closed|bookshelf|shelf|lectern|plaque|signpost|sign|gravestone|tombstone|statue(_r\d+c\d+)?|scroll|tablet|altar)$/;

/** Sprite word → role. Checked in order; first match wins. */
const ROLE_BY_SPRITE: Array<[RegExp, string]> = [
  [/_cleric\b/, "Priest"],
  [/_(fighter|paladin)\b/, "Guard captain"],
  [/_druid\b/, "Hermit"],
  [/_villager_noble\b/, "Elder"],
  [/_villager_wealthy\b/, "Merchant"],
  [/_villager_poor\b/, "Villager"],
  [/_villager_normal\b/, "Villager"],
  [/_(wizard|alchemist)\b/, "Scholar"],
  [/_ranger\b/, "Hunter"],
  [/_thief\b/, "Rogue"],
  [/_musician_/, "Musician"],
];

export function roleFromSprite(sprite: string): string {
  const base = sprite.replace(/\.png$/i, "").split("/").pop() ?? "";
  for (const [re, role] of ROLE_BY_SPRITE) if (re.test(base)) return role;
  return "Any";
}

export function genderFromSprite(sprite: string): "male" | "female" | undefined {
  const m = /_(male|female)(_|$|\.)/.exec(sprite);
  return m ? (m[1] as "male" | "female") : undefined;
}

/** Authored NPCs the roll leaves alone: shopkeepers, animals,
 *  non-person sprites (monsters, statues) and performers. */
function fixedReason(npc: RawNpc): FixedReason | null {
  const sprite = npc.sprite ?? "";
  if (/(^|\/)animal_/.test(sprite)) return "animal";
  if (str(npc.counter)) return "shop";
  if (!/(^|\/)person\//.test(sprite)) return "not a person";
  if (/_musician_/.test(sprite)) return "performer";
  return null;
}

/** A person the roll may recast: not a shopkeeper, animal, monster or
 *  performer. */
export function isCastableNpc(npc: RawNpc): boolean {
  return fixedReason(npc) === null;
}

function mapKind(m: RawMap): StageMapInfo["kind"] {
  const tags = (m.tags ?? []).map((t) => t.toLowerCase());
  if (tags.includes("overview")) return "overview";
  if (tags.includes("town")) return "town";
  if (tags.some((t) => /house|inn|shop|building|shrine/.test(t))) return "interior";
  return "other";
}

type Cell = Record<string, unknown>;

function cellsOf(m: RawMap): Array<{ col: number; row: number; cell: Cell }> {
  const out: Array<{ col: number; row: number; cell: Cell }> = [];
  if (!Array.isArray(m.grid)) return out;
  m.grid.forEach((row, r) => {
    if (!Array.isArray(row)) return;
    row.forEach((cell, c) => {
      if (cell && typeof cell === "object") out.push({ col: c, row: r, cell: cell as Cell });
    });
  });
  return out;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

export function readStage(input: StageInput): Stage {
  const problems: StageProblem[] = [];
  const byId = new Map(input.maps.map((m) => [m.id, m]));
  const npcById = new Map(input.npcs.map((n) => [n.id, n]));
  const quests = new Set(input.questIds);

  // Start, then every map reachable by links.
  const startMap = str(input.start?.map_id);
  const start: CellRef | null = startMap
    ? { map: startMap, col: input.start?.col ?? 0, row: input.start?.row ?? 0 }
    : null;
  if (!start) problems.push({ message: "No start position (party.json start_position)." });
  else if (!byId.has(startMap)) problems.push({ message: `Start map "${startMap}" doesn't exist.` });

  const reached: string[] = [];
  const queue = start && byId.has(startMap) ? [startMap] : [];
  const seen = new Set(queue);
  while (queue.length) {
    const id = queue.shift() as string;
    reached.push(id);
    const m = byId.get(id) as RawMap;
    for (const { col, row, cell } of cellsOf(m)) {
      const link = cell.link as { map_id?: string; x?: number; y?: number } | null | undefined;
      const to = str(link?.map_id);
      if (!to) continue;
      const target = byId.get(to);
      if (!target) {
        problems.push({ message: `Link to missing map "${to}".`, at: { map: id, col, row } });
        continue;
      }
      const w = target.width ?? 0;
      const h = target.height ?? 0;
      if (w && h && ((link?.x ?? 0) >= w || (link?.y ?? 0) >= h)) {
        problems.push({
          message: `Link lands at (${link?.x}, ${link?.y}), outside "${to}" (${w}×${h}).`,
          at: { map: id, col, row },
        });
      }
      const tags = (target.tags ?? []).map((t) => t.toLowerCase());
      if (tags.includes("battle_screen_arena")) continue;
      if (!seen.has(to)) {
        seen.add(to);
        queue.push(to);
      }
    }
  }

  const stage: Stage = {
    start,
    maps: reached.map((id) => {
      const m = byId.get(id) as RawMap;
      return { id, name: m.name ?? id, kind: mapKind(m), width: m.width ?? 0, height: m.height ?? 0 };
    }),
    dungeonSites: [],
    npcSpots: [],
    fixedNpcs: [],
    loreSpots: [],
    boards: [],
    authoredQuests: [],
    problems,
  };

  for (const id of reached) {
    const overview = mapKind(byId.get(id) as RawMap) === "overview";
    for (const { col, row, cell } of cellsOf(byId.get(id) as RawMap)) {
      const at = { map: id, col, row };
      const tile = str(cell.id);
      const dungeon = str(cell.dungeon);
      if (dungeon) stage.dungeonSites.push({ ...at, dungeonId: dungeon });
      else if (overview && ENTRANCE_TILE.test(tile) && !str((cell.link as { map_id?: string } | undefined)?.map_id))
        stage.dungeonSites.push({ ...at, dungeonId: "", tile });
      const lore = str(cell.lore);
      if (lore) stage.loreSpots.push({ ...at, loreId: lore });
      else if (READABLE_TILE.test(tile) && !str(cell.board) && !str(cell.npc)) stage.loreSpots.push({ ...at, loreId: "", tile });
      const board = str(cell.board);
      if (board) stage.boards.push({ ...at, boardId: board });
      const quest = str(cell.quest);
      if (quest) {
        stage.authoredQuests.push({ ...at, questId: quest });
        if (!quests.has(quest)) problems.push({ message: `Quest giver for missing quest "${quest}".`, at });
      }
      const npcId = str(cell.npc);
      if (!npcId) continue;
      const npc = npcById.get(npcId);
      if (!npc) {
        problems.push({ message: `Missing NPC "${npcId}".`, at });
        continue;
      }
      const sprite = npc.sprite ?? "";
      const why = fixedReason(npc);
      if (why) stage.fixedNpcs.push({ ...at, npcId, why });
      else
        stage.npcSpots.push({
          ...at,
          npcId,
          name: npc.name ?? npcId,
          sprite,
          role: roleFromSprite(sprite),
          gender: genderFromSprite(sprite),
        });
    }
  }

  if (!stage.maps.some((m) => m.kind === "overview")) problems.push({ message: "No map tagged Overview is reachable from the start." });
  if (!stage.maps.some((m) => m.kind === "town")) problems.push({ message: "No map tagged Town is reachable from the start." });
  if (stage.dungeonSites.length < 2) {
    problems.push({ message: `${stage.dungeonSites.length} dungeon entrance(s) found; a roll needs at least 2.` });
  }
  if (stage.npcSpots.length < 3) {
    problems.push({ message: `${stage.npcSpots.length} castable NPC(s) found; a roll needs at least 3.` });
  }
  if (!stage.boards.length) problems.push({ message: "No notice board; side quests will have nowhere to go." });

  return stage;
}
