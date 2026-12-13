/**
 * The save's world seed, and the dungeon seeds derived from it.
 *
 * A new game records a world seed (see `worldgen/seed`). Every dungeon
 * run then takes its seed from that world seed and the run's instance
 * key, instead of from Math.random, so the same world seed rebuilds the
 * same dungeons.
 */

import type { WorldSave } from "./saveTypes";
import {
  layerSeed,
  newWorld,
  type WorldSeed,
} from "@/worldgen/seed";
import type { RNG } from "@/battle/rng";

/** The save's world seed, adding a new one when the save predates world
 *  seeds. `added` is true when the returned save is new and needs to be
 *  written back. */
export function ensureWorldSeed(
  save: WorldSave,
  rand: RNG = Math.random,
): { save: WorldSave; world: WorldSeed; added: boolean } {
  if (isWorldSeed(save.world)) return { save, world: save.world, added: false };
  const world = newWorld(rand);
  return { save: { ...save, world }, world, added: true };
}

/** Seed for one dungeon run. `respawnedAt` (the game-clock minute a
 *  cleared dungeon was reclaimed) gives a respawned run fresh halls,
 *  while every first run of an entrance stays tied to the world seed. */
export function dungeonRunSeed(
  world: WorldSeed,
  instanceId: string,
  respawnedAt?: number,
): number {
  return respawnedAt === undefined
    ? layerSeed(world.seed, "dungeons", instanceId)
    : layerSeed(world.seed, "dungeons", instanceId, "respawn", respawnedAt);
}

/** True for a well-formed WorldSeed (an imported save may carry junk). */
export function isWorldSeed(v: unknown): v is WorldSeed {
  if (!v || typeof v !== "object") return false;
  const w = v as { seed?: unknown; genVersion?: unknown };
  return (
    typeof w.seed === "string" &&
    w.seed.trim() !== "" &&
    typeof w.genVersion === "number" &&
    Number.isInteger(w.genVersion)
  );
}
