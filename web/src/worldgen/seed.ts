/**
 * World seed — the one source of randomness for everything that builds
 * a world (overview map, towns, dungeons, the rolled adventure).
 *
 * A world is reproduced by two values: its seed (a short string such as
 * "k3f9q2") and the generator version that used it. Each generator
 * layer draws from its own stream, derived from the seed plus the
 * layer's name and an optional path, so adding draws to one layer never
 * shifts the output of another:
 *
 *   const rand = layerRng(world.seed, "overview");          // whole layer
 *   const rand = layerRng(world.seed, "dungeons", "crypt"); // one dungeon
 *   const n    = layerSeed(world.seed, "towns", 2);         // a number seed
 *
 * Every stream is a `() => number` in [0, 1), the same contract as
 * Math.random, so it drops into any `rng` parameter that already
 * exists in the codebase.
 *
 * Bump WORLD_GEN_VERSION whenever a change makes an existing seed build
 * a different world (a new draw, a reordered draw, a changed table).
 * Saves record the version they were made with, so a loader can tell
 * whether the seed alone still rebuilds the same world.
 */

import { mulberry32, type RNG } from "@/battle/rng";

/** Version of the world generators. See the module comment. */
export const WORLD_GEN_VERSION = 1;

/** The generator layers that draw from a world seed. Add a name here
 *  when a new generator starts drawing from the seed. */
export type WorldLayer =
  | "overview" // the overworld map
  | "towns" // town maps and their contents
  | "dungeons" // dungeon layouts, monsters and loot
  | "roll" // the rolled story (quests, lore, names)
  | "cast"; // placing the rolled story onto the stage

/** What a save or a module stores to rebuild its world. */
export interface WorldSeed {
  seed: string;
  genVersion: number;
}

/** A fresh random seed: six lowercase letters and digits. Pass `rand`
 *  for a reproducible pick in tests. */
export function newWorldSeed(rand: RNG = Math.random): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += chars[Math.floor(rand() * chars.length)];
  return s;
}

/** A new WorldSeed stamped with the current generator version. */
export function newWorld(rand: RNG = Math.random): WorldSeed {
  return { seed: newWorldSeed(rand), genVersion: WORLD_GEN_VERSION };
}

/** A typed-in seed as the generators see it: trimmed, and lowercase so
 *  "Abc" and "abc" build the same world. */
export function normalizeSeed(seed: string): string {
  return seed.trim().toLowerCase();
}

/** Stable 32-bit hash of a string (FNV-1a, then a murmur3 finaliser so
 *  near-identical inputs such as "x|dungeons|1" and "x|dungeons|2"
 *  land far apart). Does not depend on the JS engine. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** The 32-bit seed of one layer, or of one thing inside a layer when
 *  `path` names it (a dungeon id, a floor number). Use it where a
 *  generator takes a number seed, as generateDungeonLevel does. */
export function layerSeed(
  seed: string,
  layer: WorldLayer,
  ...path: ReadonlyArray<string | number>
): number {
  return hashString([normalizeSeed(seed), layer, ...path].join("|"));
}

/** The random stream of one layer, or of one thing inside it. */
export function layerRng(
  seed: string,
  layer: WorldLayer,
  ...path: ReadonlyArray<string | number>
): RNG {
  return mulberry32(layerSeed(seed, layer, ...path));
}
