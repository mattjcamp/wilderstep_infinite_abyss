import { describe, expect, it } from "vitest";
import { mulberry32 } from "@/battle/rng";
import type { WorldSave } from "./saveTypes";
import { dungeonRunSeed, ensureWorldSeed, isWorldSeed } from "./worldSeed";
import { parseImportedSave } from "./save";
import { WORLD_GEN_VERSION } from "@/worldgen/seed";

const baseSave = (): WorldSave => ({
  schemaVersion: 1,
  savedAt: "2026-12-13T00:00:00.000Z",
  moduleId: "m",
  clockMinutes: 0,
  party: { currentMapId: "overworld" } as WorldSave["party"],
  maps: {},
  dungeons: {},
});

describe("save world seed", () => {
  it("keeps a save's world seed", () => {
    const save = { ...baseSave(), world: { seed: "abc123", genVersion: 1 } };
    const r = ensureWorldSeed(save);
    expect(r.added).toBe(false);
    expect(r.save).toBe(save);
    expect(r.world.seed).toBe("abc123");
  });

  it("gives an older save a new world seed", () => {
    const r = ensureWorldSeed(baseSave(), mulberry32(1));
    expect(r.added).toBe(true);
    expect(r.save.world).toEqual(r.world);
    expect(r.world.genVersion).toBe(WORLD_GEN_VERSION);
  });

  it("rebuilds the same dungeon seed from the same world", () => {
    const w = { seed: "abc123", genVersion: 1 };
    expect(dungeonRunSeed(w, "crypt@overworld:3,4")).toBe(dungeonRunSeed({ ...w }, "crypt@overworld:3,4"));
    expect(dungeonRunSeed(w, "crypt@overworld:3,4")).not.toBe(dungeonRunSeed(w, "crypt@overworld:9,9"));
    expect(dungeonRunSeed(w, "crypt@overworld:3,4")).not.toBe(dungeonRunSeed({ ...w, seed: "zzz999" }, "crypt@overworld:3,4"));
  });

  it("gives a respawned dungeon new halls", () => {
    const w = { seed: "abc123", genVersion: 1 };
    const first = dungeonRunSeed(w, "crypt");
    expect(dungeonRunSeed(w, "crypt", 5000)).not.toBe(first);
    expect(dungeonRunSeed(w, "crypt", 5000)).toBe(dungeonRunSeed(w, "crypt", 5000));
  });

  it("drops a malformed world seed from an imported save", () => {
    const good = { ...baseSave(), world: { seed: "abc123", genVersion: 1 } };
    expect(parseImportedSave(JSON.stringify(good))?.world).toEqual(good.world);
    const bad = { ...baseSave(), world: { seed: 42 } };
    const parsed = parseImportedSave(JSON.stringify(bad));
    expect(parsed).not.toBeNull();
    expect(parsed && "world" in parsed).toBe(false);
    expect(isWorldSeed({ seed: "", genVersion: 1 })).toBe(false);
  });
});
