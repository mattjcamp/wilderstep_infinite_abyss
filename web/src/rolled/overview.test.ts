import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateOverview, pointLinksAt, shoreTile, type TileRecord } from "./overview";
import { readStage } from "./stage";

const modules = join(__dirname, "../../public/modules");
const load = (mod: string, file: string) => JSON.parse(readFileSync(join(modules, mod, file), "utf8"));
const palette: TileRecord[] = load("default", "map_tiles.json").map_tiles;
const stageMaps: Array<Record<string, unknown>> = load("adventure-stage", "maps.json").maps;
const stageNpcs = load("adventure-stage", "npcs.json");
const npcs = (Array.isArray(stageNpcs) ? stageNpcs : stageNpcs.npcs) as Array<{ id: string }>;

const SEEDS = Array.from({ length: 40 }, (_, i) => (i * 2654435761) >>> 0);
const N4 = [[0, -1], [1, 0], [0, 1], [-1, 0]];

describe("generateOverview", () => {
  it("is deterministic per seed and varies between seeds", () => {
    const a = generateOverview(42);
    expect(generateOverview(42)).toEqual(a);
    expect(generateOverview(43).map.grid).not.toEqual(a.map.grid);
  });

  it("makes a map in the overview format", () => {
    const { map } = generateOverview(7, { width: 30, height: 18 });
    expect(map).toMatchObject({ id: "overview", tags: ["Overview"], width: 30, height: 18 });
    expect(map.grid).toHaveLength(18);
    for (const row of map.grid) expect(row).toHaveLength(30);
  });

  it("uses only tiles the default palette has, copied as they are", () => {
    const ids = new Set(palette.map((t) => t.id));
    const { map } = generateOverview(9, { tiles: palette });
    for (const row of map.grid) {
      for (const cell of row) {
        expect(ids.has(cell.id)).toBe(true);
        const rec = palette.find((t) => t.id === cell.id) as TileRecord;
        expect(cell.sprite).toBe(rec.sprite);
        expect(cell.walkable).toBe(rec.walkable);
      }
    }
  });

  it("built-in tiles match the default palette", () => {
    const { map } = generateOverview(11, { dungeonSites: 8 });
    for (const row of map.grid) {
      for (const cell of row) {
        const rec = palette.find((t) => t.id === cell.id) as TileRecord;
        expect(rec, cell.id).toBeDefined();
        for (const k of ["sprite", "walkable", "obstructs", "water", "background_sprite"]) {
          expect(cell[k], `${cell.id}.${k}`).toEqual(rec[k]);
        }
      }
    }
  });

  it.each(SEEDS)("seed %i: shores draw, town and every site are reachable", (seed) => {
    const r = generateOverview(seed);
    const { grid, width: w, height: h } = r.map;
    const land = (c: number, rr: number) => c >= 0 && rr >= 0 && c < w && rr < h && !grid[rr][c].water;
    // Every water cell's tile is the one its land neighbours call for.
    for (let rr = 0; rr < h; rr++) {
      for (let c = 0; c < w; c++) {
        if (grid[rr][c].water) expect(grid[rr][c].id).toBe(shoreTile(land, c, rr));
      }
    }
    // The town links to the town map, and the party starts beside it.
    expect(grid[r.town.row][r.town.col].link).toEqual({ map_id: "stonekeep", x: 8, y: 11 });
    expect(Math.abs(r.start.col - r.town.col) + Math.abs(r.start.row - r.town.row)).toBe(1);
    // Walk from the start: every site and the town can be reached.
    const seen = new Set([`${r.start.col},${r.start.row}`]);
    const queue = [r.start];
    while (queue.length) {
      const p = queue.shift()!;
      for (const [dc, dr] of N4) {
        const c = p.col + dc;
        const rr = p.row + dr;
        if (!land(c, rr) || !grid[rr][c].walkable || seen.has(`${c},${rr}`)) continue;
        seen.add(`${c},${rr}`);
        queue.push({ col: c, row: rr });
      }
    }
    expect(seen.has(`${r.town.col},${r.town.row}`)).toBe(true);
    expect(r.sites).toHaveLength(5);
    for (const s of r.sites) {
      expect(seen.has(`${s.col},${s.row}`)).toBe(true);
      expect(grid[s.row][s.col].id).toBe(s.tile);
      expect(s.distance).toBeGreaterThanOrEqual(3);
    }
    // Spread out: no two sites side by side.
    for (const a of r.sites) for (const b of r.sites) if (a !== b) expect(Math.abs(a.col - b.col) + Math.abs(a.row - b.row)).toBeGreaterThan(1);
    expect(r.problems).toEqual([]);
  });

  it("scales to a bigger map with more sites", () => {
    const r = generateOverview(5, { width: 64, height: 40, dungeonSites: 12 });
    expect(r.sites).toHaveLength(12);
    expect(r.problems).toEqual([]);
  });

  it("says when there isn't room for every site", () => {
    const r = generateOverview(3, { width: 8, height: 8, dungeonSites: 30 });
    expect(r.sites.length).toBeLessThan(30);
    expect(r.problems[0]).toMatch(/dungeon sites/);
  });
});

describe("a generated overview on the adventure stage", () => {
  it.each(SEEDS.slice(0, 10))("seed %i: readStage finds the town and the sites", (seed) => {
    const r = generateOverview(seed, { tiles: palette });
    const town = pointLinksAt(stageMaps.find((m) => m.id === "stonekeep")!, "overview", r.town);
    const s = readStage({
      maps: [r.map, town] as never,
      npcs: npcs as never,
      questIds: [],
      start: { map_id: "overview", col: r.start.col, row: r.start.row },
    });
    expect(s.maps.map((m) => [m.id, m.kind])).toEqual([["overview", "overview"], ["stonekeep", "town"]]);
    expect(s.dungeonSites.map((d) => [d.col, d.row, d.dungeonId])).toEqual(
      expect.arrayContaining(r.sites.map((x) => [x.col, x.row, ""])),
    );
    expect(s.dungeonSites).toHaveLength(r.sites.length);
    expect(s.problems.filter((p) => /Link|Overview|Town|dungeon entrance/.test(p.message))).toEqual([]);
  });

  it("pointLinksAt sends the town gate to the settlement cell", () => {
    const town = pointLinksAt(stageMaps.find((m) => m.id === "stonekeep")!, "overview", { col: 4, row: 6 });
    const links = (town.grid as Array<Array<{ link?: { map_id: string; x: number; y: number } }>>)
      .flat()
      .map((c) => c.link)
      .filter((l) => l?.map_id === "overview");
    expect(links).toEqual([{ map_id: "overview", x: 4, y: 6 }]);
  });
});
