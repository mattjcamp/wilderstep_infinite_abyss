import { describe, it, expect } from "vitest";
import {
  generateDungeonFromRecord,
  resolveLevelOptions,
} from "./generateFromRecord";
import {
  torchProfileFromProbability,
  TILE_STAIRS,
  TILE_DWALL,
  TILE_PIT,
  TILE_STAIRS_DOWN,
  TILE_CHEST,
} from "@/battle/world/Dungeon";
import { TILE_DDOOR } from "@/battle/world/Tiles";

/** First [col,row] of a tile id on a floor's grid, or null. */
function findTile(
  floor: { tiles: number[][] },
  id: number,
): [number, number] | null {
  for (let r = 0; r < floor.tiles.length; r++) {
    const row = floor.tiles[r];
    for (let c = 0; c < row.length; c++) {
      if (row[c] === id) return [c, r];
    }
  }
  return null;
}

/** Min distance from a cell to any map border. 0/1 = on the perimeter
 *  band the edge-placer uses; >=2 = interior. */
function borderDistance(
  col: number,
  row: number,
  width: number,
  height: number,
): number {
  return Math.min(col, row, width - 1 - col, height - 1 - row);
}
import { DUNGEON_DEFAULTS, type DungeonRecord } from "./types";

/** Count tiles of a given id on a floor's grid. */
function countTile(
  floor: { tiles: number[][] },
  id: number,
): number {
  let n = 0;
  for (const row of floor.tiles) for (const t of row) if (t === id) n += 1;
  return n;
}

/** Build a record with sensible defaults so each test can override
 *  just the fields it cares about. */
function makeRecord(over: Partial<DungeonRecord> = {}): DungeonRecord {
  return {
    id: "test_dungeon",
    name: "Test Dungeon",
    style: "dungeon",
    difficulty: "normal",
    size: { width: 30, height: 20 },
    torch_density: 0.15,
    locked_doors: 0.25,
    levels: [
      { id: "lvl_1", name: "Level 1", depth: 1 },
    ],
    ...over,
  };
}

describe("resolveLevelOptions", () => {
  it("returns the parent's values when the level overrides nothing", () => {
    const record = makeRecord({
      style: "cavern",
      difficulty: "hard",
      size: { width: 40, height: 24 },
      torch_density: 0.5,
      locked_doors: 0.1,
    });
    const r = resolveLevelOptions(record, record.levels[0], 0);
    expect(r.style).toBe("cavern");
    expect(r.difficulty).toBe("hard");
    expect(r.size).toEqual({ width: 40, height: 24 });
    expect(r.torch_density).toBe(0.5);
    expect(r.locked_doors).toBe(0.1);
    expect(r.name).toBe("Level 1");
    expect(r.depth).toBe(1);
    expect(r.floorIdx).toBe(0);
  });

  it("level overrides win over parent values", () => {
    const record = makeRecord({
      style: "dungeon",
      size: { width: 30, height: 20 },
      levels: [
        {
          id: "lvl_1",
          name: "Boss Floor",
          depth: 1,
          style: "cavern",
          size: { width: 50, height: 50 },
          difficulty: "boss",
          torch_density: 0,
          locked_doors: 1,
        },
      ],
    });
    const r = resolveLevelOptions(record, record.levels[0], 0);
    expect(r.style).toBe("cavern");
    expect(r.size).toEqual({ width: 50, height: 50 });
    expect(r.difficulty).toBe("boss");
    expect(r.torch_density).toBe(0);
    expect(r.locked_doors).toBe(1);
  });

  it("falls back to DUNGEON_DEFAULTS when both parent + level are missing", () => {
    // Stand-in for an older record (the_hole) missing style /
    // difficulty / size on the parent. The resolver must hand back
    // editor-default values so the dungeon still generates.
    const record: DungeonRecord = {
      id: "partial",
      name: "Partial",
      levels: [{ id: "p_1", name: "Partial 1", depth: 1 }],
    };
    const r = resolveLevelOptions(record, record.levels[0], 0);
    expect(r.style).toBe(DUNGEON_DEFAULTS.style);
    expect(r.difficulty).toBe(DUNGEON_DEFAULTS.difficulty);
    expect(r.size).toEqual(DUNGEON_DEFAULTS.size);
    expect(r.torch_density).toBe(DUNGEON_DEFAULTS.torch_density);
    expect(r.locked_doors).toBe(DUNGEON_DEFAULTS.locked_doors);
  });

  it("retired legacy styles fall back to dungeon", () => {
    for (const legacy of ["caves", "ruins", "forest", "custom", "bogus"]) {
      const record = makeRecord({
        style: legacy as DungeonRecord["style"],
      });
      expect(resolveLevelOptions(record, record.levels[0], 0).style).toBe(
        "dungeon",
      );
    }
    // A legacy Level override also normalizes, and cavern survives.
    const rec = makeRecord({
      style: "cavern",
      levels: [{ id: "l", name: "L", depth: 1, style: "forest" as DungeonRecord["style"] }],
    });
    expect(resolveLevelOptions(rec, rec.levels[0], 0).style).toBe("dungeon");
    const rec2 = makeRecord({ style: "cavern" });
    expect(resolveLevelOptions(rec2, rec2.levels[0], 0).style).toBe("cavern");
  });

  it("clamps bad authored sizes to a playable floor (regression: -40 width hung the game)", () => {
    const rec = makeRecord({
      levels: [
        { id: "a", name: "A", depth: 1, size: { width: -40, height: 16 } },
        { id: "b", name: "B", depth: 2, size: { width: 0, height: 9999 } },
        { id: "c", name: "C", depth: 3, size: { width: 20.6, height: 5 } },
      ],
    });
    expect(resolveLevelOptions(rec, rec.levels[0], 0).size).toEqual({ width: 12, height: 16 });
    expect(resolveLevelOptions(rec, rec.levels[1], 1).size).toEqual({ width: 12, height: 128 });
    expect(resolveLevelOptions(rec, rec.levels[2], 2).size).toEqual({ width: 21, height: 12 });
    const floors = generateDungeonFromRecord(rec, { seed: 3 });
    for (const f of floors) {
      expect(f.width).toBeGreaterThan(0);
      expect(f.height).toBeGreaterThan(0);
      expect(findTile(f, TILE_STAIRS)).not.toBeNull();
    }
  });

  it("door frequency defaults to 1", () => {
    const record = makeRecord();
    const r = resolveLevelOptions(record, record.levels[0], 0);
    expect(r.doorFrequency).toBe(DUNGEON_DEFAULTS.doors);
    expect(r.doorFrequency).toBe(1);
  });

  it("edge_transitions defaults to interior rooms and honors overrides", () => {
    for (const style of ["dungeon", "cavern"] as const) {
      const rec = makeRecord({ style });
      expect(resolveLevelOptions(rec, rec.levels[0], 0).edgeTransitions).toBe(
        false,
      );
    }
    // Parent override flips to edge…
    const rec = makeRecord({ edge_transitions: true });
    expect(resolveLevelOptions(rec, rec.levels[0], 0).edgeTransitions).toBe(true);
    // …and a Level override beats the parent.
    const rec2 = makeRecord({
      edge_transitions: true,
      levels: [{ id: "l", name: "L", depth: 1, edge_transitions: false }],
    });
    expect(resolveLevelOptions(rec2, rec2.levels[0], 0).edgeTransitions).toBe(
      false,
    );
  });

  it("inherits door frequency from the parent, level overrides win", () => {
    const record = makeRecord({
      doors: 0.3,
      levels: [
        { id: "lvl_1", name: "Level 1", depth: 1, doors: 0 },
        { id: "lvl_2", name: "Level 2", depth: 2 },
      ],
    });
    expect(resolveLevelOptions(record, record.levels[0], 0).doorFrequency).toBe(0);
    expect(resolveLevelOptions(record, record.levels[1], 1).doorFrequency).toBe(0.3);
  });
});

describe("generateDungeonFromRecord", () => {
  it("produces one level per entry in record.levels[]", () => {
    const record = makeRecord({
      levels: [
        { id: "a", name: "A", depth: 1 },
        { id: "b", name: "B", depth: 2 },
        { id: "c", name: "C", depth: 3 },
      ],
    });
    const out = generateDungeonFromRecord(record, { seed: 1 });
    expect(out.length).toBe(3);
  });

  it("passes the parent's authored size straight through to the generator", () => {
    const record = makeRecord({
      size: { width: 28, height: 24 },
      levels: [{ id: "x", name: "X", depth: 1 }],
    });
    const [floor] = generateDungeonFromRecord(record, { seed: 7 });
    expect(floor.width).toBe(28);
    expect(floor.height).toBe(24);
  });

  it("honors a per-Level size override on just that floor", () => {
    const record = makeRecord({
      size: { width: 30, height: 20 },
      levels: [
        { id: "a", name: "A", depth: 1 },
        {
          id: "b",
          name: "B",
          depth: 2,
          size: { width: 48, height: 36 },
        },
        { id: "c", name: "C", depth: 3 },
      ],
    });
    const [f0, f1, f2] = generateDungeonFromRecord(record, { seed: 11 });
    // Parent's size applies to floors 0 and 2…
    expect({ w: f0.width, h: f0.height }).toEqual({ w: 30, h: 20 });
    expect({ w: f2.width, h: f2.height }).toEqual({ w: 30, h: 20 });
    // …but floor 1's override wins.
    expect({ w: f1.width, h: f1.height }).toEqual({ w: 48, h: 36 });
  });

  it("places no doors when doors frequency is 0, but does at the default", () => {
    // doors: 0 → an open layout with zero doorframes.
    const open = makeRecord({
      style: "dungeon",
      size: { width: 40, height: 30 },
      doors: 0,
      levels: [{ id: "x", name: "X", depth: 1 }],
    });
    const [openFloor] = generateDungeonFromRecord(open, { seed: 5 });
    expect(countTile(openFloor, TILE_DDOOR)).toBe(0);

    // Same record at the default (doors omitted → 1) places doors. A
    // rooms-and-corridors floor of this size reliably has at
    // least one room entrance.
    const doored = makeRecord({
      style: "dungeon",
      size: { width: 40, height: 30 },
      levels: [{ id: "x", name: "X", depth: 1 }],
    });
    const [dooredFloor] = generateDungeonFromRecord(doored, { seed: 5 });
    expect(countTile(dooredFloor, TILE_DDOOR)).toBeGreaterThan(0);
  });

  it("edge_transitions=true puts the transitions on the map perimeter", () => {
    // A dungeon would normally drop stairs in interior rooms;
    // forcing edge placement moves the up + down transitions to the
    // border band the edge-placer carves from.
    const record = makeRecord({
      style: "dungeon",
      size: { width: 40, height: 30 },
      edge_transitions: true,
      levels: [
        { id: "a", name: "A", depth: 1 },
        { id: "b", name: "B", depth: 2 },
      ],
    });
    const [f0] = generateDungeonFromRecord(record, { seed: 9 });
    const up = findTile(f0, TILE_STAIRS);
    const down = findTile(f0, TILE_STAIRS_DOWN);
    expect(up).not.toBeNull();
    expect(down).not.toBeNull();
    expect(borderDistance(up![0], up![1], f0.width, f0.height)).toBeLessThanOrEqual(1);
    expect(
      borderDistance(down![0], down![1], f0.width, f0.height),
    ).toBeLessThanOrEqual(1);
  });

  it("edge_transitions=false (the default) keeps the entrance interior", () => {
    const record = makeRecord({
      style: "dungeon",
      size: { width: 40, height: 30 },
      // no edge_transitions → default false
      levels: [{ id: "a", name: "A", depth: 1 }],
    });
    const [f0] = generateDungeonFromRecord(record, { seed: 9 });
    const up = findTile(f0, TILE_STAIRS);
    expect(up).not.toBeNull();
    // Interior placement sits well inside the wall ring.
    expect(
      borderDistance(up![0], up![1], f0.width, f0.height),
    ).toBeGreaterThanOrEqual(2);
  });

  it("uses the Level's authored name on the produced floor", () => {
    const record = makeRecord({
      levels: [{ id: "x", name: "Tomb Hall", depth: 1 }],
    });
    const [floor] = generateDungeonFromRecord(record, { seed: 1 });
    expect(floor.name).toBe("Tomb Hall");
  });

  it("falls back to defaults when the parent's size is missing", () => {
    const record: DungeonRecord = {
      id: "partial",
      name: "Partial",
      levels: [{ id: "p", name: "P", depth: 1 }],
    };
    const [floor] = generateDungeonFromRecord(record, { seed: 1 });
    expect(floor.width).toBe(DUNGEON_DEFAULTS.size.width);
    expect(floor.height).toBe(DUNGEON_DEFAULTS.size.height);
  });

  it("seeds floor N as (seed + N)", () => {
    // Same record, same seed → same output. Different seed → diff.
    const record = makeRecord({
      levels: [
        { id: "a", name: "A", depth: 1 },
        { id: "b", name: "B", depth: 2 },
      ],
    });
    const runA = generateDungeonFromRecord(record, { seed: 100 });
    const runB = generateDungeonFromRecord(record, { seed: 100 });
    const runC = generateDungeonFromRecord(record, { seed: 101 });
    expect(JSON.stringify(runA[0].tiles)).toBe(
      JSON.stringify(runB[0].tiles),
    );
    expect(JSON.stringify(runA[0].tiles)).not.toBe(
      JSON.stringify(runC[0].tiles),
    );
  });

  it("every non-bottom floor has a way DOWN — incl. small edge-transition maps (regression)", () => {
    // Regression: an edge-placed descent stair is placed BEFORE doors,
    // and its edge-carved trail looked like a corridor mouth to
    // `placeDoors`, which overwrote the stair with a door — leaving
    // small dungeons with no way to the next area. Sweep many seeds +
    // sizes across both styles and placements and assert floor 0 of
    // every 2-level dungeon carries a down-stair.
    const cases: Array<{
      style: DungeonRecord["style"];
      edge: boolean;
      size: { width: number; height: number };
    }> = [
      { style: "dungeon", edge: true, size: { width: 30, height: 20 } }, // small
      { style: "dungeon", edge: true, size: { width: 40, height: 30 } }, // medium
      { style: "cavern", edge: true, size: { width: 30, height: 20 } },
      { style: "dungeon", edge: false, size: { width: 30, height: 20 } },
      { style: "cavern", edge: false, size: { width: 30, height: 20 } },
    ];
    for (const c of cases) {
      for (let seed = 1; seed <= 25; seed++) {
        const record = makeRecord({
          style: c.style,
          edge_transitions: c.edge,
          size: c.size,
          torch_density: 0.1,
          locked_doors: 0,
          levels: [
            { id: "f0", name: "Area 1", depth: 1 },
            { id: "f1", name: "Area 2", depth: 2 },
          ],
        });
        const [f0] = generateDungeonFromRecord(record, { seed });
        const downs = countTile(f0, TILE_STAIRS_DOWN);
        expect(
          downs,
          `no down-stair: style=${c.style} edge=${c.edge} ${c.size.width}x${c.size.height} seed=${seed}`,
        ).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe("loot — chests", () => {
  function countChests(floor: { tiles: number[][] }): number {
    return countTile(floor, TILE_CHEST);
  }

  it("places NO chests when loot is unconfigured (opt-in)", () => {
    // No `loot` block → chests are off everywhere, every seed.
    for (let seed = 1; seed <= 15; seed++) {
      const record = makeRecord({
        size: { width: 40, height: 30 },
        levels: [{ id: "f0", name: "F0", depth: 1 }],
      });
      const [f0] = generateDungeonFromRecord(record, { seed });
      expect(countChests(f0)).toBe(0);
      expect(f0.chestItem).toBe("");
    }
  });

  it("places chests + binds the chest item when loot.chest_item is set", () => {
    // A high frequency makes a placement near-certain across rooms; we
    // assert at least one seed in the sweep yields a chest and that the
    // floor records the configured chest item id.
    let sawChest = false;
    for (let seed = 1; seed <= 15; seed++) {
      const record = makeRecord({
        size: { width: 40, height: 30 },
        loot: { chest_item: "iron_chest", chest_frequency: 1 },
        levels: [{ id: "f0", name: "F0", depth: 1 }],
      });
      const [f0] = generateDungeonFromRecord(record, { seed });
      expect(f0.chestItem).toBe("iron_chest");
      if (countChests(f0) > 0) sawChest = true;
    }
    expect(sawChest).toBe(true);
  });

  it("frequency 0 places no chests even with a chest item set", () => {
    for (let seed = 1; seed <= 15; seed++) {
      const record = makeRecord({
        size: { width: 40, height: 30 },
        loot: { chest_item: "iron_chest", chest_frequency: 0 },
        levels: [{ id: "f0", name: "F0", depth: 1 }],
      });
      const [f0] = generateDungeonFromRecord(record, { seed });
      // The item id still rides on the floor (so any manually-placed
      // chest would bind), but the probability-0 loop places none.
      expect(countChests(f0)).toBe(0);
    }
  });

  it("resolveLevelOptions inherits + overrides loot field-by-field", () => {
    const record = makeRecord({
      loot: { chest_item: "iron_chest", chest_frequency: 0.4 },
      levels: [
        { id: "a", name: "A", depth: 1 }, // inherits both
        {
          id: "b",
          name: "B",
          depth: 2,
          loot: { chest_frequency: 0.9 }, // overrides freq, inherits item
        },
        {
          id: "c",
          name: "C",
          depth: 3,
          loot: { chest_item: "" }, // explicit "no chests" on this floor
        },
      ],
    });
    const a = resolveLevelOptions(record, record.levels[0], 0);
    expect(a.chestItem).toBe("iron_chest");
    expect(a.chestFrequency).toBe(0.4);

    const b = resolveLevelOptions(record, record.levels[1], 1);
    expect(b.chestItem).toBe("iron_chest"); // inherited
    expect(b.chestFrequency).toBe(0.9); // overridden

    const c = resolveLevelOptions(record, record.levels[2], 2);
    expect(c.chestItem).toBe(""); // explicitly cleared → no chests
  });

  it("defaults chest_frequency when an item is set but frequency omitted", () => {
    const record = makeRecord({
      loot: { chest_item: "iron_chest" },
      levels: [{ id: "f0", name: "F0", depth: 1 }],
    });
    const r = resolveLevelOptions(record, record.levels[0], 0);
    expect(r.chestItem).toBe("iron_chest");
    expect(r.chestFrequency).toBe(DUNGEON_DEFAULTS.loot.chest_frequency);
  });
});

describe("torchProfileFromProbability", () => {
  it("returns a zero-count profile for p === 0", () => {
    const prof = torchProfileFromProbability(0);
    expect(prof.maxMultiplier).toBe(0);
    expect(prof.includeCorridors).toBe(false);
    // minSpacing is effectively infinite so the placement loop
    // never accepts a candidate even if the multiplier rounds up.
    expect(prof.minSpacing).toBeGreaterThan(100);
  });

  it("scales the torch count linearly with the probability", () => {
    const low = torchProfileFromProbability(0.1);
    const mid = torchProfileFromProbability(0.5);
    const high = torchProfileFromProbability(1);
    expect(low.maxMultiplier).toBeLessThan(mid.maxMultiplier);
    expect(mid.maxMultiplier).toBeLessThan(high.maxMultiplier);
  });

  it("tightens minSpacing as probability rises", () => {
    const low = torchProfileFromProbability(0.05);
    const high = torchProfileFromProbability(0.9);
    expect(low.minSpacing).toBeGreaterThanOrEqual(high.minSpacing);
  });

  it("includes corridor walls only at higher probabilities", () => {
    expect(torchProfileFromProbability(0.1).includeCorridors).toBe(false);
    expect(torchProfileFromProbability(0.6).includeCorridors).toBe(true);
  });

  it("clamps minSpacing at a hard floor (≥ 2)", () => {
    expect(torchProfileFromProbability(1).minSpacing).toBeGreaterThanOrEqual(2);
  });
});

describe("bottom_exit — a way out on the bottom floor", () => {
  const threeFloors = [
    { id: "f0", name: "Area 1", depth: 1 },
    { id: "f1", name: "Area 2", depth: 2 },
    { id: "f2", name: "Area 3", depth: 3 },
  ];

  it("places no exit by default", () => {
    const floors = generateDungeonFromRecord(makeRecord({ levels: threeFloors }), { seed: 7 });
    for (const f of floors) expect(f.overworldExits.size).toBe(0);
  });

  it("only resolves the exit for the bottom floor", () => {
    const record = makeRecord({ levels: threeFloors, bottom_exit: "ladder" });
    // "ladder" / "stairs" are legacy names for the opening.
    expect(resolveLevelOptions(record, threeFloors[0], 0).bottomExit).toBe("");
    expect(resolveLevelOptions(record, threeFloors[1], 1).bottomExit).toBe("");
    expect(resolveLevelOptions(record, threeFloors[2], 2).bottomExit).toBe("opening");
    expect(
      resolveLevelOptions(makeRecord({ levels: threeFloors, bottom_exit: "none" }), threeFloors[2], 2).bottomExit,
    ).toBe("");
  });

  it("puts exactly one way out on the bottom floor, on an up-stair cell, never on a pit / monster / the entrance", () => {
    const cases: Array<{ style: DungeonRecord["style"]; edge: boolean }> = [
      { style: "dungeon", edge: false },
      { style: "dungeon", edge: true },
      { style: "cavern", edge: false },
      { style: "cavern", edge: true },
    ];
    for (const c of cases) {
      for (let seed = 1; seed <= 20; seed++) {
        const record = makeRecord({
          style: c.style,
          edge_transitions: c.edge,
          size: { width: 36, height: 28 },
          pits: 0.6,
          bottom_exit: "stairs",
          levels: threeFloors,
        });
        const floors = generateDungeonFromRecord(record, { seed });
        const label = `style=${c.style} edge=${c.edge} seed=${seed}`;
        expect(floors[0].overworldExits.size, label).toBe(0);
        expect(floors[1].overworldExits.size, label).toBe(0);
        const bottom = floors[2];
        expect(bottom.overworldExits.size, label).toBe(1);
        expect(bottom.exitAppearance, label).toBe("opening");
        const [key] = [...bottom.overworldExits];
        const [col, row] = key.split(",").map(Number);
        expect(bottom.tiles[row][col], label).toBe(TILE_STAIRS);
        // Cut into a room's top wall: wall either side, open floor in
        // front of it (never a pit), wall or the map edge behind it.
        const t = (c: number, r: number) => bottom.tiles[r]?.[c] ?? -1;
        expect(t(col - 1, row), label).toBe(TILE_DWALL);
        expect(t(col + 1, row), label).toBe(TILE_DWALL);
        expect([TILE_DWALL, -1], label).toContain(t(col, row - 1));
        expect(t(col, row + 1), label).not.toBe(TILE_PIT);
        expect([TILE_DWALL, TILE_STAIRS, TILE_STAIRS_DOWN, TILE_PIT], label).not.toContain(t(col, row + 1));
        expect(`${col},${row}`, label).not.toBe(`${bottom.entryCol},${bottom.entryRow}`);
        expect(bottom.monsters.some((m) => m.col === col && m.row === row), label).toBe(false);
        // Still no way further down on the bottom floor.
        expect(countTile(bottom, TILE_STAIRS_DOWN), label).toBe(0);
      }
    }
  });
});

describe("required encounters (a quest's named fight on a floor)", () => {
  const villain = { id: "copper_compact", area: "dungeon", name: "The Copper Compact", level: 3, weight: 1, monsters: ["cultist", "cultist"], monsterPartyTile: "cultist" };
  const levels = [
    { id: "a", name: "A", depth: 1 },
    { id: "b", name: "B", depth: 2 },
  ];
  it("places exactly that encounter, as itself, on the floor asked for", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const out = generateDungeonFromRecord(makeRecord({ levels }), {
        seed,
        encounters: { dungeon: [] },
        requiredEncountersByFloor: new Map([[1, [villain]]]),
      });
      expect(out[0].monsters.some((m) => m.encounterId === "copper_compact")).toBe(false);
      const placed = out[1].monsters.filter((m) => m.encounterId === "copper_compact");
      expect(placed).toHaveLength(1);
      expect(placed[0].encounterName).toBe("The Copper Compact");
      expect(placed[0].name).toBe("cultist");
    }
  });

  it("waits at the end of the bottom floor, as many as asked for", () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const bottom = generateDungeonFromRecord(makeRecord({ levels }), {
        seed,
        encounters: { dungeon: [villain] },
        requiredEncountersByFloor: new Map([[1, [villain, villain]]]),
      })[1];
      const placed = bottom.monsters.filter((m) => m.encounterId === "copper_compact");
      expect(placed.length).toBeGreaterThanOrEqual(2);
      expect(placed.filter((m) => m.questName)).toHaveLength(2);
      expect(new Set(placed.map((m) => `${m.col},${m.row}`)).size).toBe(placed.length);
      expect(new Set(placed.map((m) => m.id)).size).toBe(placed.length);
    }
  });

  it("draws a raw record's sprite (monster_party_tile only)", () => {
    const raw = { id: "lethiel", area: "dungeon", name: "Lethiel", level: 3, weight: 0, monsters: ["gnoll"], monster_party_tile: "monster/gnoll.png" };
    const out = generateDungeonFromRecord(makeRecord({ levels }), {
      seed: 1,
      encounters: { dungeon: [] },
      requiredEncountersByFloor: new Map([[1, [raw as never]]]),
    });
    expect(out[1].monsters.find((m) => m.encounterId === "lethiel")?.name).toBe("monster/gnoll.png");
  });
});
