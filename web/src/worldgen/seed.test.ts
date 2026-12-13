import { describe, expect, it } from "vitest";
import { mulberry32 } from "@/battle/rng";
import {
  hashString,
  layerRng,
  layerSeed,
  newWorld,
  newWorldSeed,
  normalizeSeed,
  WORLD_GEN_VERSION,
} from "./seed";

const draws = (rng: () => number, n = 5) => Array.from({ length: n }, () => rng());

describe("world seed", () => {
  it("hashes strings stably across runs", () => {
    // Pinned so a change to the hash (which would change every world)
    // has to be deliberate and bump WORLD_GEN_VERSION.
    expect(hashString("")).toBe(2872998923);
    expect(hashString("abc")).toBe(482950588);
    expect(layerSeed("k3f9q2", "overview")).toBe(2750311344);
    expect(hashString("abc")).not.toBe(hashString("abd"));
    expect(layerSeed("k3f9q2", "overview")).toBe(hashString("k3f9q2|overview"));
  });

  it("gives the same stream for the same seed and layer", () => {
    expect(draws(layerRng("k3f9q2", "overview"))).toEqual(draws(layerRng("k3f9q2", "overview")));
  });

  it("gives each layer and each path its own stream", () => {
    const seeds = new Set([
      layerSeed("k3f9q2", "overview"),
      layerSeed("k3f9q2", "towns"),
      layerSeed("k3f9q2", "dungeons"),
      layerSeed("k3f9q2", "roll"),
      layerSeed("k3f9q2", "cast"),
      layerSeed("k3f9q2", "dungeons", "crypt"),
      layerSeed("k3f9q2", "dungeons", "crypt", 1),
      layerSeed("k3f9q2", "dungeons", "crypt", 2),
      layerSeed("other", "overview"),
    ]);
    expect(seeds.size).toBe(9);
  });

  it("treats case and surrounding spaces in a typed seed as the same world", () => {
    expect(normalizeSeed("  K3F9Q2 ")).toBe("k3f9q2");
    expect(layerSeed(" K3F9Q2", "roll")).toBe(layerSeed("k3f9q2", "roll"));
  });

  it("makes six-character seeds stamped with the generator version", () => {
    expect(newWorldSeed()).toMatch(/^[a-z0-9]{6}$/);
    expect(newWorldSeed(mulberry32(7))).toBe(newWorldSeed(mulberry32(7)));
    expect(newWorld().genVersion).toBe(WORLD_GEN_VERSION);
  });
});
