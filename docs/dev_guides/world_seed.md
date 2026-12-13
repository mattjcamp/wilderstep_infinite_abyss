# World seed

Everything that generates a world draws from one seed, in
`web/src/worldgen/seed.ts`. A world is reproduced by its seed plus
`WORLD_GEN_VERSION`.

## Using it in a generator

Each generator layer gets its own stream, so extra draws in one layer never
change another layer's output:

```ts
import { layerRng, layerSeed } from "@/worldgen/seed";

const rand = layerRng(world.seed, "overview");           // () => number in [0, 1)
const crypt = layerRng(world.seed, "dungeons", "crypt"); // one thing inside a layer
const n = layerSeed(world.seed, "towns", 2);             // a 32-bit number seed
```

The layers are `overview`, `towns`, `dungeons`, `roll` and `cast`. Add a name
to `WorldLayer` when a new generator starts drawing from the seed.

Bump `WORLD_GEN_VERSION` when a change makes an existing seed build a
different world (a new or reordered draw, a changed table).

## Who uses it today

- Rolled adventures: `rollWorld` draws from `roll`, `castRoll` from `cast`.
  The Story Board's New seed button makes seeds with `newWorldSeed()`.
- Play: New Game stores `world: { seed, genVersion }` on the save. A dungeon
  run's seed is `layerSeed(world.seed, "dungeons", instanceId)` (plus the
  respawn minute for a respawned run), see `web/src/play/worldSeed.ts`.
  Saves from before this get a world seed the first time the party enters a
  dungeon.

## Not yet

Saves still store each dungeon's generated levels in full. Dropping them and
regenerating from the seed on load needs the generation inputs that are not
in the seed today (the quest monsters placed at entry time) to be saved too.
