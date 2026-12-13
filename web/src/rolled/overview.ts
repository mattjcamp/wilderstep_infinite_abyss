/**
 * Overview generator: a random overworld map in the same shape as a
 * hand-drawn one, so the stage reader and the roll use it unchanged.
 *
 *   - Land: smoothed value noise, pulled down toward the map's edges so
 *     the land is one island ringed by water (like the adventure-stage
 *     overview). Only the largest landmass is kept.
 *   - Coast: water cells take the lake shore tiles (edge, corner and
 *     inner corner) from their land neighbours. Water shapes no tile can
 *     draw (a one-cell channel, a lone notch) are filled in as land.
 *   - Mountains and hills on high ground away from the coast. A mountain
 *     is only placed where it doesn't cut the walkable land in two.
 *   - Forests in clumps, with single trees at their edges.
 *   - Town: one settlement tile linked to the town map. The party starts
 *     next to it.
 *   - Dungeon sites: entrance tiles (cave, mine, ruins, watchtower) with
 *     no dungeon id, spread out across the walkable land. readStage reads
 *     them as dungeon sites; the roll decides what goes there.
 *
 * Pure and seeded: the same seed and settings give the same map. The
 * seed is a 32-bit number, so a shared world seed plugs straight in:
 *
 *   generateOverview(layerSeed(world.seed, "overview"), settings)
 *
 * Each stage (land, relief, forest, placement) draws from its own
 * stream derived from that number.
 */

import { mulberry32, type RNG } from "../battle/rng";

/** A tile record, as in map_tiles.json and in a map's `grid`. */
export type TileRecord = Record<string, unknown> & { id: string };

export interface OverviewSettings {
  /** Map id. Default "overview". */
  id?: string;
  name?: string;
  /** Default 22×12, the size of the adventure-stage overview. */
  width?: number;
  height?: number;
  /** Share of the map that is land, 0.2–0.85. Default 0.6. */
  land?: number;
  /** Share of the land that is mountains or hills, 0–0.4. Default 0.1. */
  mountains?: number;
  /** Share of the land that is forest, 0–0.5. Default 0.18. */
  forest?: number;
  /** How many dungeon entrance sites to place. Default 5. */
  dungeonSites?: number;
  /** The town the settlement tile links to. Default: map "stonekeep",
   *  landing at (8, 11), as in the adventure stage. */
  town?: { mapId: string; x: number; y: number; tile?: string };
  /** The module's tile palette (merged map_tiles). Records found here
   *  are used as they are; others fall back to built-in copies of the
   *  default module's overworld tiles. */
  tiles?: readonly TileRecord[];
}

export interface OverviewCell {
  col: number;
  row: number;
}

export interface OverviewMapRecord {
  id: string;
  name: string;
  description: string;
  tags: string[];
  width: number;
  height: number;
  fog_of_war: boolean;
  grid: TileRecord[][];
}

export interface OverviewResult {
  map: OverviewMapRecord;
  /** The settlement cell that links to the town. Point the town's exit
   *  link here (see `pointLinksAt`). */
  town: OverviewCell;
  /** Where the party starts: next to the town. */
  start: OverviewCell;
  /** Dungeon entrance cells, nearest the town first. */
  sites: Array<OverviewCell & { tile: string; distance: number }>;
  /** Anything the generator couldn't do as asked. */
  problems: string[];
}

// ── Tiles ────────────────────────────────────────────────────────────

const GRASS_BG = "map/grass.png";

const CORNER_NAME = { tl: "top-left", tr: "top-right", bl: "bottom-left", br: "bottom-right" } as const;

/** id, name, sprite, flags (w walkable, o obstructs, ~ water), tag. */
const BUILTIN: Array<[string, string, string, string, string]> = [
  ["grass", "Grass", "map/grass.png", "w", "map"],
  ["water", "Water", "water/water.png", "~", "Water"],
  ...(["top", "bottom", "left", "right"] as const).map(
    (s): [string, string, string, string, string] => [`lake_edge_${s}`, `Lake Shore (${s} land)`, `water/lake/lake_edge_${s}.png`, "~", "Water:Lake"],
  ),
  ...(["tl", "tr", "bl", "br"] as const).flatMap((s): Array<[string, string, string, string, string]> => [
    [`lake_corner_${s}`, `Lake Corner (${CORNER_NAME[s]})`, `water/lake/lake_corner_${s}.png`, "~", "Water:Lake"],
    [`lake_inner_${s}`, `Lake Inner Corner (${CORNER_NAME[s]})`, `water/lake/lake_inner_${s}.png`, "~", "Water:Lake"],
  ]),
  ["overworld_village", "Village", "map/settlements/village.png", "w", "map:settlements"],
  ["overworld_town", "Town", "map/settlements/town.png", "w", "map:settlements"],
  ["overworld_cave_entrance", "Cave Entrance", "map/settlements/cave_entrance.png", "w", "map:settlements"],
  ["overworld_mine", "Mine", "map/settlements/mine.png", "w", "map:settlements"],
  ["overworld_ruins", "Ruins", "map/settlements/ruins.png", "w", "map:settlements"],
  ["overworld_watchtower", "Watchtower", "map/settlements/watchtower.png", "w", "map:settlements"],
  ["overworld_tree_oak", "Tree (Oak)", "map/trees_and_forests/tree_oak.png", "wo", "map:trees & forests"],
  ["overworld_tree_pine", "Tree (Pine)", "map/trees_and_forests/tree_pine.png", "wo", "map:trees & forests"],
  ["overworld_tree_fir", "Tree (Fir)", "map/trees_and_forests/tree_fir.png", "wo", "map:trees & forests"],
  ["overworld_forest", "Forest", "map/trees_and_forests/forest.png", "wo", "map:trees & forests"],
  ["overworld_pine_forest", "Pine Forest", "map/trees_and_forests/pine_forest.png", "wo", "map:trees & forests"],
  ["overworld_dense_forest", "Dense Forest", "map/trees_and_forests/dense_forest.png", "wo", "map:trees & forests"],
  ["overworld_hill_small", "Hill (Small)", "map/hills_and_mountains/hill_small.png", "w", "map:hills & mountains"],
  ["overworld_hills", "Hills", "map/hills_and_mountains/hills.png", "wo", "map:hills & mountains"],
  ["overworld_mountain_small", "Mountain (Small)", "map/hills_and_mountains/mountain_small.png", "o", "map:hills & mountains"],
  ["overworld_mountain_high", "Mountain (High)", "map/hills_and_mountains/mountain_high.png", "o", "map:hills & mountains"],
];

function builtinRecord([id, name, sprite, flags, tag]: [string, string, string, string, string]): TileRecord {
  const rec: TileRecord = {
    boat: false,
    id,
    name,
    walkable: flags.includes("w"),
    obstructs: flags.includes("o"),
    locked: false,
    light_source: false,
    light_range: 0,
    animation: "none",
    counter: null,
    encounter: null,
    spawn: null,
    sprite,
    tag,
  };
  if (flags.includes("~")) rec.water = true;
  if (id !== "grass" && id !== "water") rec.background_sprite = GRASS_BG;
  return rec;
}

// ── Randomness ───────────────────────────────────────────────────────

/** Smooth value noise on a lattice `cell` cells apart, in [0, 1). */
function valueNoise(rand: RNG, w: number, h: number, cell: number): number[][] {
  const gw = Math.ceil(w / cell) + 2;
  const gh = Math.ceil(h / cell) + 2;
  const lattice = Array.from({ length: gh }, () => Array.from({ length: gw }, () => rand()));
  const ox = rand() * cell;
  const oy = rand() * cell;
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return Array.from({ length: h }, (_, r) =>
    Array.from({ length: w }, (_, c) => {
      const x = (c + ox) / cell;
      const y = (r + oy) / cell;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const sx = smooth(x - x0);
      const sy = smooth(y - y0);
      const a = lattice[y0][x0] + (lattice[y0][x0 + 1] - lattice[y0][x0]) * sx;
      const b = lattice[y0 + 1][x0] + (lattice[y0 + 1][x0 + 1] - lattice[y0 + 1][x0]) * sx;
      return a + (b - a) * sy;
    }),
  );
}

/** Two octaves of value noise, scaled to the map. */
function fractal(rand: RNG, w: number, h: number): number[][] {
  const big = Math.max(3, Math.round(Math.min(w, h) / 2.5));
  const a = valueNoise(rand, w, h, big);
  const b = valueNoise(rand, w, h, Math.max(2, Math.round(big / 2)));
  return a.map((row, r) => row.map((v, c) => v * 0.7 + b[r][c] * 0.3));
}

// ── Grid helpers ─────────────────────────────────────────────────────

const N4: ReadonlyArray<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const N8: ReadonlyArray<[number, number]> = [...N4, [-1, -1], [1, -1], [-1, 1], [1, 1]];

/** Cells reachable from `from` through cells where `pass` holds, with
 *  their step distance. -1 = unreached. */
function flood(w: number, h: number, from: OverviewCell[], pass: (c: number, r: number) => boolean): number[][] {
  const dist = Array.from({ length: h }, () => new Array<number>(w).fill(-1));
  const queue: OverviewCell[] = [];
  for (const f of from) {
    if (dist[f.row][f.col] < 0) {
      dist[f.row][f.col] = 0;
      queue.push(f);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const { col, row } = queue[i];
    for (const [dc, dr] of N4) {
      const c = col + dc;
      const r = row + dr;
      if (c < 0 || r < 0 || c >= w || r >= h || dist[r][c] >= 0 || !pass(c, r)) continue;
      dist[r][c] = dist[row][col] + 1;
      queue.push({ col: c, row: r });
    }
  }
  return dist;
}

/** Which shore tile a water cell takes, from its land neighbours, or
 *  null when no tile can draw it. `land(c, r)` is false off the map. */
export function shoreTile(land: (c: number, r: number) => boolean, c: number, r: number): string | null {
  const t = land(c, r - 1);
  const b = land(c, r + 1);
  const l = land(c - 1, r);
  const rt = land(c + 1, r);
  const tl = land(c - 1, r - 1);
  const tr = land(c + 1, r - 1);
  const bl = land(c - 1, r + 1);
  const br = land(c + 1, r + 1);
  if ((t && b) || (l && rt)) return null;
  if (t && l) return br ? null : "lake_corner_tl";
  if (t && rt) return bl ? null : "lake_corner_tr";
  if (b && l) return tr ? null : "lake_corner_bl";
  if (b && rt) return tl ? null : "lake_corner_br";
  if (t) return bl || br ? null : "lake_edge_top";
  if (b) return tl || tr ? null : "lake_edge_bottom";
  if (l) return tr || br ? null : "lake_edge_left";
  if (rt) return tl || bl ? null : "lake_edge_right";
  const diag = [tl, tr, bl, br].filter(Boolean).length;
  if (diag > 1) return null;
  if (tl) return "lake_inner_tl";
  if (tr) return "lake_inner_tr";
  if (bl) return "lake_inner_bl";
  if (br) return "lake_inner_br";
  return "water";
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ── Generator ────────────────────────────────────────────────────────

type Terrain = "water" | "grass" | "forest" | "tree" | "hill" | "mountain" | "town" | "site";

export function generateOverview(seed: number, settings: OverviewSettings = {}): OverviewResult {
  const w = Math.max(8, Math.floor(settings.width ?? 22));
  const h = Math.max(8, Math.floor(settings.height ?? 12));
  const landShare = clamp(settings.land ?? 0.6, 0.2, 0.85);
  const mountainShare = clamp(settings.mountains ?? 0.1, 0, 0.4);
  const forestShare = clamp(settings.forest ?? 0.18, 0, 0.5);
  const siteCount = Math.max(0, Math.floor(settings.dungeonSites ?? 5));
  const town = settings.town ?? { mapId: "stonekeep", x: 8, y: 11 };
  const problems: string[] = [];

  const base = seed >>> 0;
  // One stream per stage, so changing one stage's draws (say, more
  // forest) leaves the coastline of the same seed as it was.
  const stream = (salt: number) => mulberry32((base ^ salt) >>> 0);
  const landRand = stream(0x1a4d);
  const reliefRand = stream(0x3e11);
  const forestRand = stream(0xf04e);
  const placeRand = stream(0x7c17);

  const inside = (c: number, r: number) => c >= 0 && r >= 0 && c < w && r < h;
  const terrain: Terrain[][] = Array.from({ length: h }, () => new Array<Terrain>(w).fill("water"));
  const isLand = (c: number, r: number) => inside(c, r) && terrain[r][c] !== "water";

  // ── Land ───────────────────────────────────────────────────────────
  const noise = fractal(landRand, w, h);
  const score: Array<{ c: number; r: number; v: number }> = [];
  for (let r = 1; r < h - 1; r++) {
    for (let c = 1; c < w - 1; c++) {
      // 0 at the border ring, 1 from a few cells in.
      const edge = Math.min(c, r, w - 1 - c, h - 1 - r);
      const fall = clamp(edge / Math.max(2, Math.min(w, h) / 4), 0, 1);
      score.push({ c, r, v: noise[r][c] * 0.55 + fall * 0.45 + landRand() * 0.02 });
    }
  }
  score.sort((a, b) => b.v - a.v);
  const wantLand = Math.round(w * h * landShare);
  for (const s of score.slice(0, wantLand)) terrain[s.r][s.c] = "grass";

  // Keep the largest landmass; the rest goes back under water.
  const keepLargest = () => {
    const seen = Array.from({ length: h }, () => new Array<boolean>(w).fill(false));
    let best: OverviewCell[] = [];
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        if (seen[r][c] || !isLand(c, r)) continue;
        const d = flood(w, h, [{ col: c, row: r }], isLand);
        const part: OverviewCell[] = [];
        d.forEach((row, rr) => row.forEach((v, cc) => {
          if (v >= 0) {
            seen[rr][cc] = true;
            part.push({ col: cc, row: rr });
          }
        }));
        if (part.length > best.length) best = part;
      }
    }
    const keep = new Set(best.map((p) => p.row * w + p.col));
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (isLand(c, r) && !keep.has(r * w + c)) terrain[r][c] = "water";
  };
  keepLargest();

  // Fill water no shore tile can draw. Land only grows, so this ends.
  const fillUndrawable = () => {
    for (let changed = true; changed; ) {
      changed = false;
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          if (terrain[r][c] === "water" && shoreTile(isLand, c, r) === null) {
            terrain[r][c] = "grass";
            changed = true;
          }
        }
      }
    }
  };
  fillUndrawable();
  // Filling can leave a cell of land touching the main island only at
  // a corner; drop those islets, then tidy the shore they leave.
  keepLargest();
  fillUndrawable();

  const landCells: OverviewCell[] = [];
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (isLand(c, r)) landCells.push({ col: c, row: r });
  if (!landCells.length) {
    // Can't happen with the clamps above, but keep the contract.
    terrain[Math.floor(h / 2)][Math.floor(w / 2)] = "grass";
    landCells.push({ col: Math.floor(w / 2), row: Math.floor(h / 2) });
    problems.push("No land came out of the noise; placed a single cell.");
  }

  // Distance from the coast, in steps over land.
  const water: OverviewCell[] = [];
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (!isLand(c, r)) water.push({ col: c, row: r });
  const coast = flood(w, h, water, isLand);

  // ── Mountains and hills ────────────────────────────────────────────
  const height = fractal(reliefRand, w, h);
  const walkable = (c: number, r: number) => isLand(c, r) && terrain[r][c] !== "mountain";
  const stillJoined = (): boolean => {
    const first = landCells.find((p) => walkable(p.col, p.row));
    if (!first) return false;
    const d = flood(w, h, [first], walkable);
    return landCells.every((p) => !walkable(p.col, p.row) || d[p.row][p.col] >= 0);
  };
  const high = landCells
    .filter((p) => coast[p.row][p.col] >= 2)
    .sort((a, b) => height[b.row][b.col] - height[a.row][a.col]);
  const wantRelief = Math.round(landCells.length * mountainShare);
  const wantMountains = Math.round(wantRelief * 0.6);
  let mountains = 0;
  let hills = 0;
  for (const p of high) {
    if (mountains + hills >= wantRelief) break;
    if (mountains < wantMountains) {
      terrain[p.row][p.col] = "mountain";
      if (stillJoined()) {
        mountains++;
        continue;
      }
    }
    terrain[p.row][p.col] = "hill";
    hills++;
  }

  // ── Forest ─────────────────────────────────────────────────────────
  const wood = fractal(forestRand, w, h);
  const open = landCells
    .filter((p) => terrain[p.row][p.col] === "grass")
    .sort((a, b) => wood[b.row][b.col] - wood[a.row][a.col]);
  const wantForest = Math.round(landCells.length * forestShare);
  for (const p of open.slice(0, wantForest)) terrain[p.row][p.col] = "forest";
  // Forest cells on the clump's edge become single trees.
  for (const p of open.slice(0, wantForest)) {
    const near = N4.filter(([dc, dr]) => inside(p.col + dc, p.row + dr) && terrain[p.row + dr][p.col + dc] === "forest").length;
    if (near <= 1) terrain[p.row][p.col] = "tree";
  }
  // A scatter of lone trees on open grass.
  for (const p of open.slice(wantForest)) if (terrain[p.row][p.col] === "grass" && forestRand() < forestShare * 0.12) terrain[p.row][p.col] = "tree";

  // ── Town and start ─────────────────────────────────────────────────
  const freeAround = (p: OverviewCell) =>
    N8.every(([dc, dr]) => walkable(p.col + dc, p.row + dr));
  let townCands = landCells.filter((p) => terrain[p.row][p.col] !== "mountain" && freeAround(p) && coast[p.row][p.col] >= 2);
  if (!townCands.length) townCands = landCells.filter((p) => walkable(p.col, p.row) && N4.some(([dc, dr]) => walkable(p.col + dc, p.row + dr)));
  if (!townCands.length) townCands = landCells.filter((p) => walkable(p.col, p.row));
  // Prefer the inner half of the land: a town on a spit leaves nowhere
  // to go.
  const cx = w / 2;
  const cy = h / 2;
  townCands.sort((a, b) => Math.hypot(a.col - cx, a.row - cy) - Math.hypot(b.col - cx, b.row - cy));
  const townAt = townCands[Math.floor(placeRand() * Math.max(1, Math.ceil(townCands.length / 2)))];
  terrain[townAt.row][townAt.col] = "town";
  // Clear the town's doorstep so it reads as approachable.
  for (const [dc, dr] of N4) {
    const c = townAt.col + dc;
    const r = townAt.row + dr;
    if (inside(c, r) && (terrain[r][c] === "forest" || terrain[r][c] === "tree" || terrain[r][c] === "hill")) terrain[r][c] = "grass";
  }
  const startAt =
    [[0, 1], [1, 0], [-1, 0], [0, -1]]
      .map(([dc, dr]) => ({ col: townAt.col + dc, row: townAt.row + dr }))
      .find((p) => walkable(p.col, p.row) && terrain[p.row][p.col] === "grass") ?? townAt;

  // ── Dungeon sites ──────────────────────────────────────────────────
  const fromTown = flood(w, h, [townAt], walkable);
  const nearRelief = (p: OverviewCell) => N8.some(([dc, dr]) => {
    const t = inside(p.col + dc, p.row + dr) ? terrain[p.row + dr][p.col + dc] : "water";
    return t === "mountain" || t === "hill";
  });
  const siteOk = (p: OverviewCell) =>
    fromTown[p.row][p.col] >= 3 &&
    (terrain[p.row][p.col] === "grass" || terrain[p.row][p.col] === "tree" || terrain[p.row][p.col] === "hill");
  const cands = landCells.filter(siteOk);
  const sites: OverviewCell[] = [];
  const spacing = (p: OverviewCell) =>
    Math.min(...[townAt, ...sites].map((q) => Math.abs(p.col - q.col) + Math.abs(p.row - q.row)));
  while (sites.length < siteCount) {
    const pool = cands.filter((p) => !sites.includes(p) && spacing(p) >= 2);
    if (!pool.length) break;
    // Farthest-point sampling with a little jitter: each site goes far
    // from the town and from the others.
    let best = pool[0];
    let bestV = -Infinity;
    for (const p of pool) {
      const v = spacing(p) + placeRand() * 1.5;
      if (v > bestV) {
        bestV = v;
        best = p;
      }
    }
    sites.push(best);
  }
  if (sites.length < siteCount) problems.push(`Room for ${sites.length} of ${siteCount} dungeon sites.`);

  const siteTiles: Array<OverviewCell & { tile: string; distance: number }> = sites.map((p) => {
    const tile = nearRelief(p)
      ? (placeRand() < 0.6 ? "overworld_cave_entrance" : "overworld_mine")
      : (placeRand() < 0.6 ? "overworld_ruins" : "overworld_watchtower");
    terrain[p.row][p.col] = "site";
    return { ...p, tile, distance: fromTown[p.row][p.col] };
  });
  siteTiles.sort((a, b) => a.distance - b.distance);

  // ── Tiles ──────────────────────────────────────────────────────────
  const palette = new Map<string, TileRecord>();
  for (const spec of BUILTIN) palette.set(spec[0], builtinRecord(spec));
  for (const t of settings.tiles ?? []) if (t && typeof t.id === "string") palette.set(t.id, t);
  const cellOf = (id: string): TileRecord => {
    const rec = palette.get(id) ?? builtinRecord([id, id, "", "w", "map"]);
    return JSON.parse(JSON.stringify(rec)) as TileRecord;
  };

  const forestKinds = ["overworld_forest", "overworld_pine_forest", "overworld_dense_forest"];
  const treeKinds = ["overworld_tree_oak", "overworld_tree_pine", "overworld_tree_fir"];
  // One forest look per map, with a dense core where the wood is thickest.
  const forestLook = forestKinds[Math.floor(forestRand() * 2)];
  const siteAt = new Map(siteTiles.map((s) => [s.row * w + s.col, s.tile]));

  const grid: TileRecord[][] = Array.from({ length: h }, (_, r) =>
    Array.from({ length: w }, (_, c) => {
      switch (terrain[r][c]) {
        case "water":
          return cellOf(shoreTile(isLand, c, r) ?? "water");
        case "grass":
          return cellOf("grass");
        case "forest":
          return cellOf(wood[r][c] > 0.72 ? "overworld_dense_forest" : forestLook);
        case "tree":
          return cellOf(treeKinds[Math.floor(forestRand() * treeKinds.length)]);
        case "hill":
          return cellOf(height[r][c] > 0.6 ? "overworld_hills" : "overworld_hill_small");
        case "mountain":
          return cellOf(height[r][c] > 0.7 ? "overworld_mountain_high" : "overworld_mountain_small");
        case "town": {
          const cell = cellOf(town.tile ?? "overworld_village");
          cell.link = { map_id: town.mapId, x: town.x, y: town.y };
          cell.show_link_placard = true;
          return cell;
        }
        case "site":
          return cellOf(siteAt.get(r * w + c) as string);
      }
    }),
  );

  return {
    map: {
      id: settings.id ?? "overview",
      name: settings.name ?? "Overview",
      description: `Generated overview (seed ${seed >>> 0}).`,
      tags: ["Overview"],
      width: w,
      height: h,
      fog_of_war: false,
      grid,
    },
    town: { col: townAt.col, row: townAt.row },
    start: startAt,
    sites: siteTiles,
    problems,
  };
}

/** A copy of `map` with every link to `toMapId` landing on `at`: use it
 *  to send the town's exit gate to the generated settlement cell. */
export function pointLinksAt<M extends { grid?: unknown }>(map: M, toMapId: string, at: OverviewCell): M {
  if (!Array.isArray(map.grid)) return map;
  const grid = (map.grid as unknown[][]).map((row) =>
    Array.isArray(row)
      ? row.map((cell) => {
          const link = (cell as { link?: { map_id?: string } } | null)?.link;
          if (!link || link.map_id !== toMapId) return cell;
          return { ...(cell as object), link: { ...link, x: at.col, y: at.row } };
        })
      : row,
  );
  return { ...map, grid };
}
