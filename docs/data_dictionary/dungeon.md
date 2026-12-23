# Dungeon

## Purpose

A **procedurally generated** multi-level dungeon. A Dungeon record holds the *defaults* the runtime generator uses (style, difficulty, size, torch density, locked-door probability) plus an ordered list of inline [Dungeon Level](dungeon_level.md) records under `levels[]`. Each Level can override any of the parent's parameters for floor-by-floor variation; an omitted/null field on a Level inherits the parent's value.

There is no authored tile data on Dungeons — the runtime generator produces each floor at play time from these parameters. This supersedes the older "authored multi-level dungeon" framing and the separate `Dungeon Config` placeholder.

## Location

`web/public/modules/default/dungeons.json` — real data drives the schema. Catalog ships empty in the seed module; adventures populate it.

## Scope of this document

The "Used?" column reflects the v2 TypeScript implementation under `web/`. The codebase is in its early stages, so every field is currently `TBD` until it is wired up. This model is a **stub** — fields beyond the ones below are open, and the procedural generator that consumes them hasn't been written yet.

## File shape

```
{
  "_comment": "optional authoring notes",
  "dungeons": [ <dungeon_record>, ... ]
}
```

## Fields

| Field | Type | Required | Description | Used? |
|---|---|---|---|---|
| `id` | string | yes | Stable identifier in snake_case (e.g. `"crypt_of_dagorn"`) | TBD |
| `name` | string | yes | Display name shown when the party enters | TBD |
| `description` | string | no | Flavor text shown on entry or in a quest log | TBD |
| `tags` | string[] | no | Editor-side organizational labels (e.g. `["main_story", "act_1"]`). Same convention as [Map](map.md) `tags`; gameplay doesn't read them. | TBD |
| `style` | string | yes | Visual / thematic family the generator uses to pick a tileset. Closed enum: `"dungeon"`, `"cavern"`, `"deep_ones_hall"`, `"manor"`. `"dungeon"` carves a rooms-and-corridors layout and paints it with the Dungeon Tileset: flagstone floor, tileset doors and stairs, and **autotiled walls** — each wall picks its piece from its neighbours (brick face above a room, thin side strips beside it, corners / tees where they meet, solid black rock where no room touches). `"cavern"` is the cave counterpart of `"dungeon"`: the same layout with its rock walls roughened by random notches (carve-only, so every path stays open), painted with the Cave Tileset — patchy dirt / gravel / rock / moss floors, cave door and steps, the same autotiled walls (cave pieces), and a sparse scatter of stalagmites and rubble placed only in open floor where they can never block a route. `"deep_ones_hall"` carves the same built rooms-and-corridors layout as `"dungeon"` and paints it with the Deep Ones Hall tileset (Tile Palette › Dungeons › deep ones hall): plain grey stone floors with rooms of teal-sigil, carved and cobbled floors, grey brick walls autotiled the same way (the plain brick `deep_ones_hall_wall` is the face; carved glyph panels and glowing windows are its wall decorations), the Hall's door, stairs, ladders and a deep-teal abyss for pits, pillars and rubble for clutter, and a sea-teal throne on boss floors. Its dressing dials default to a fully dressed look (`objects` 0.25, `floor_variety` 0.6, `wall_decor` 0.5). `"manor"` carves the same built layout and paints it with the Manor tileset (Tile Palette › Dungeons › manor): plank floors with most rooms in parquet, herringbone, carpet, checker, marble or tiles, wallpapered walls autotiled like the others (tapestries and windows as wall decorations), the Manor door, stairs and ladders, broken-floorboard pits, columns (block sight) and potted plants for clutter, and the grand chair on boss floors. Dials default to `objects` 0.2, `floor_variety` 0.7, `wall_decor` 0.4. Any other value (including the retired `"caves"`, `"ruins"`, `"forest"`, `"custom"`) renders as `"dungeon"`. | TBD |
| `difficulty` | string | yes | Difficulty tier. The [Monster](monster.md) `difficulty` enum — `"easy"`, `"normal"`, `"hard"`, `"deadly"`, `"boss"` — plus `"any"`. Drives the encounter pool the generator samples from: a tiered floor only places monsters of exactly that tier; `"any"` ignores monster difficulty (encounters of every level, monsters of every tier) and otherwise lays out like `"normal"`. The tier alone sets each floor's room count, encounter level band, and fight chance — floor depth does **not** ramp it, so a 10-floor `"easy"` dungeon stays easy throughout. To scale a dungeon, set `difficulty` on individual Levels. | TBD |
| `battle_maps` | string[] | no | Arena maps (ids of [Maps](map.md) tagged `battle_screen_arena`) that fights in this dungeon run on. Each monster group gets one, picked by a stable hash of the group (the same fight keeps its arena on re-entry; layouts for a seed are unaffected). A Level's list replaces the Dungeon's. Empty / absent → each encounter's own `custom_map`, else the default arena. | TBD |
| `size` | `{ width: int, height: int }` | yes | Tile dimensions for each generated floor (default; per-level overrides allowed). | TBD |
| `torch_density` | number (0–1) | yes | Probability that an eligible wall tile carries a torch. `0` = pitch dark, `1` = every wall lit. Drives ambient brightness. | TBD |
| `locked_doors` | number (0–1) | yes | Probability that an interior door is locked. Pairs with the Thief / Ranger Pick Locks ability and the Knock spell. Only doors that `doors` actually placed can be locked, so a low `doors` value caps how many locks can appear. | TBD |
| `doors` | number (0–1) | no | Probability that each eligible room opening gets a door. Defaults to `1` (doors always — the historical behaviour, so existing dungeons are unchanged). `0` leaves an open layout with no doorframes; in-between rolls per opening. Applies to every style. | TBD |
| `pits` | number (0–1) | no | Probability that each room past the entrance gets a pit (chasm). Defaults to `0` (no pits — existing dungeons are unchanged). A pit is a rectangle (2×2 up to ~60% of the room) or a single-cell hole, drawn with the style's pit rim pieces. Pits block movement but not sight, and are only carved where a full ring of walkable floor surrounds them, so they never cut off a route, stairs, chest or monster. Applies to every style. | TBD |
| `traps` | number (0–1) | no | Probability that each room past the entrance gets one hidden trap near its centre. Defaults to `0.35` (the rate the generator has always used). `0` turns traps off. Traps look like the surrounding floor until Detect Traps reveals them, and each one fires once. Changing the rate never moves anything else on the floor. | TBD |
| `trap_types` | array of `{ trap_id, weight? }` | no | Which `traps.json` records generated traps use, with relative weights (default weight `1`) — e.g. `[{ "trap_id": "dart_trap", "weight": 3 }, { "trap_id": "fire_trap" }]` makes three dart traps for every fire trap. Absent / empty → every trap is the default record (`dart_trap`). A Level's list **replaces** the parent's (it doesn't merge). | TBD |
| `vault_key` | string | no | Item id (an `item_type: "key"` item — a key opens any locked door and is used up) dropped on a floor as the key to that floor's **treasure vault**. It lies outside the vault: in a guard post when the floor has one (take it from the guards), else in the room farthest from the vault. Absent → vaults are still locked, with no key (pick the lock or cast Knock). New dungeons default to `iron_key`. Dungeon-wide. | TBD |
| `trader_npc` | string | no | [NPC](npc.md) id — one with a `counter` shop — who sets up a **trader's camp** on the dungeon's middle floor (floor 2 of 2–3, floor 3 of 4–5, floor 1 of 1): a quiet room with no monsters, traps, chests or stairs, furnished with a fire, a table and stacked goods. Bumping the trader opens their dialog with its Visit Counter button, so the party can buy and sell mid-run. Their stock belongs to the **run**: every generated dungeon (and each entrance, and each rerun after the dungeon is reclaimed) opens with the counter's full stock; within a run, what's bought and sold stays. Placed only where they keep every route open, and they don't wander. Dungeon-wide. | TBD |
| `sanctuary_npc` | string | no | [NPC](npc.md) id — usually one with a `counter` (a healer's `kind: "service"` counter, or a shop of rare goods) — who keeps a **sanctuary** on the **bottom floor**, the reward for fighting all the way down. That floor is safe: no random encounters, no traps (their rolls still happen, so the layout doesn't shift) and no guard-post fights; quest-required monsters still appear so a quest can't become unfinishable. The keeper is **always** placed: in a furnished sanctuary room (statue against the back wall flanked by braziers, a table beside the keeper; a rug runner in a manor) in the best quiet room — else the biggest room past the entrance, never a boss floor's throne room — and, if that still can't seat them without cutting a route, on the open floor cell farthest from the entrance that keeps every route open. Bumping them opens their dialog with its Visit Counter button; like the trader's, their stock is fresh in every dungeon run. They don't wander. Combines with `prisoner_npc` and `bottom_exit`. Dungeon-wide. | TBD |
| `prisoner_npc` | string | no | [NPC](npc.md) id held **prisoner** on the bottom floor, in a 3×3 cell carved into the rock behind a locked door (when the rock has no room, in an ordinary room instead). The cell's key lies elsewhere on the floor like a vault's (needs `vault_key`; otherwise pick the lock or cast Knock). The first talk frees them: instead of their usual dialog a **Prisoner Freed** card says they were held prisoner and that the party is setting them free, quotes their first dialog line as thanks, and lists the rewards — their meeting XP and `prisoner_reward` (both also logged); when the dialog closes they slip away toward the surface and never appear in this dungeon again (`WorldSave.rescuedPrisoners`). They don't wander while held. Dungeon-wide. | TBD |
| `prisoner_keeper` | string | no | [Encounter](encounter.md) id of whoever holds the prisoner: a named fight that waits on the **bottom floor**, with or without a quest to defeat them, until the prisoner is freed. Ignored without `prisoner_npc`. Set by rolled adventures when no quest hunts the captor. Dungeon-wide. | TBD |
| `prisoner_reward` | string | no | [Item](item.md) id the freed prisoner gives the party. Optional — without it, freeing them gives just their XP. | TBD |
| `lore` | string[] | no | [Lore](lore.md) ids made readable in furnished rooms: each library's book and each shrine's statue, floor by floor, takes the next entry (each used once; later rooms stay plain). Bumping it opens the reading screen (first read adds it to the journal and grants its XP). Dungeon-wide. | TBD |
| `writings` | { lore, on }[] | no | [Lore](lore.md) ids the party can always find here, unlike `lore`, which needs a library or shrine to roll. `on` is `"book"` or `"stone"`. Each gets its own spot, spread over the floors: a library's book, or a shrine's statue or a gravestone, when the floor has one free; otherwise a book or stone is set down in a room, reachable without passing a locked door and never blocking the way. Written by the adventure roll; no editor field yet. Dungeon-wide. | TBD |
| `loops` | number (0–1) | no | Extra corridors joining nearby rooms so a floor has circuits (route choices, ways around a fight, shorter walks back) instead of one chain of rooms with dead ends. About `0.4 × loops × rooms` extra links, nearest pairs first, never between rooms already joined, at most two extra per room. Default `0.35` (every style). `0` = the plain chain. | TBD |
| `room_roles` | number (0–1) | no | Chance each room past the entrance (with a 4×4 or bigger floor) is given a purpose and furnished for it, using shared palette art (objects, the Shop tables, the Manor rugs, the town statue and gravestones): **storeroom** (crates, barrels, pots along the walls), **library** (reading tables, lanterns, books — one book readable when the dungeon lists `lore`), **mess hall** (long tables with benches), **shrine** (statue against the back wall flanked by braziers — readable when the dungeon lists `lore`; a rug runner in a manor), **crypt** (rows of gravestones, bones), **guard post** (watch fire, benches, supplies — and always a fight: if the room's encounter roll missed, one is placed; the vault key is kept here when there is one), **treasure vault** (only when the floor has chests: a small 3×3 chamber carved into solid rock behind a **locked door** off a room's top or bottom wall — or a dead-end room whose every way in can take a door — with a chest inside; the door opens with the floor's `vault_key`, a picked lock or Knock; at most one per floor, and locking it never cuts anything else off), **parlour** (rug, potted plants, armchair — manor), **camp** (fire, benches, gear — cavern). Each style rolls from its own mix and avoids repeating a role on a floor. Furnishings never block a route: each blocking piece is only kept if everything the party could reach before is still reachable, and the cells just inside a room's openings stay clear. Pits and clutter leave furnished rooms alone; a boss floor's throne room isn't furnished. Default `0.4` (manor `0.5`). `0` = bare rooms. | TBD |
| `pit_falls` | boolean | no | When `true` (the default), stepping into a pit drops the party to the **floor below**, landing on the nearest open floor cell under the pit, and every conscious member takes 1–4 fall damage (never below 1 HP). `false` keeps pits as solid chasms. Pits on the bottom floor are always solid. Monsters never step into pits. | TBD |
| `objects` | number (0–1) | no | Room clutter. Dungeon: pillars (block sight) and rubble. Cavern: stalagmites (block sight) and rubble. At `1` roughly one open floor cell in ten gets an object. Objects are only placed on open floor with open floor all around, so they never block a route, stairs, chest or monster. Default: `0` for `"dungeon"`, `0.5` for `"cavern"`. Separately, every `"boss"`-difficulty floor gets a throne against the back wall of its last room (stone for `"dungeon"`, rock-hewn for `"cavern"`). | TBD |
| `floor_variety` | number (0–1) | no | Alternate floors. Dungeon: the chance each room gets its own floor (cobble, smooth, pebbles, brick, planks, grate); corridors stay flagstone. Cavern: how much of the floor is soft patches of gravel, rock, moss, sand, slab or crystal over the dirt. Default: `0` for `"dungeon"`, `0.6` for `"cavern"`. | TBD |
| `wall_decor` | number (0–1) | no | Share of brick wall faces (those looking onto open floor, not next to a door) carrying a decoration — up to ~30% at `1`. Dungeon: banners, windows. Cavern: glowing cracks (a small light source), crystal veins, webs. Default `0`. | TBD |
| `edge_transitions` | boolean | no | Where the floor's entrance + exit stairs are placed: `true` = at the map **edge** (carving a short trail inward), `false` = in the **interior rooms**. Applies to every style. Absent → `false` (interior rooms). | TBD |
| `bottom_exit` | string | no | A way straight out of the dungeon on the **bottom floor**, so the party doesn't have to climb back up through every floor. `"opening"` cuts a broken gap into a wall with daylight beyond — the tileset's `<prefix>_wall_exit` tile (Tile Palette › Dungeons › *style* › walls), a softly glowing light source with drifting dust motes (`animation: "daylight"`). The older values `"stairs"` and `"ladder"` (and `true`) now build the same opening; absent / `"none"` = no exit. It goes in the top wall of the bottom floor's last room — a wall face with the room's floor in front, solid wall on both sides and nothing behind — falling back to the wall face farthest from the entrance; the floor in front is kept clear of pits and clutter. Stepping into it shows a "Way Out" placard ("You have found a way out!") saying it leaves the area and returns the party to the surface (the dungeon's entrance on the overworld); the party only leaves on **Leave**. Dungeon-wide — Levels can't override it. If a module's palette lacks the opening tile, the stairs-up art is used. | TBD |
| `loot` | `{ chest_item?: string, chest_frequency?: number }` | no | Procedural loot chests. `chest_item` is the id of an item authored with `is_chest: true` (its `contents` are what the party finds on open); `chest_frequency` (0–1) is the per-room chance a chest is placed. **Chests are opt-in** — with no `loot.chest_item`, no chests generate. When an item is set but `chest_frequency` is omitted it defaults to `0.5`. | TBD |
| `levels` | object[] | yes | Ordered list of inline [Dungeon Level](dungeon_level.md) records; index 0 is the entrance floor, deeper floors follow. Each Level may override any of the parent's parameters for floor-by-floor variation. | TBD |

## Inheritance into Levels

Every Level inherits its parent Dungeon's parameter values by default. A Level may set any subset of `style`, `difficulty`, `battle_maps`, `size`, `torch_density`, `locked_doors`, `doors`, `pits`, `pit_falls`, `traps`, `trap_types`, `loops`, `room_roles`, `objects`, `floor_variety`, `wall_decor`, `edge_transitions`, `loot` to override per floor. `loot` merges field-by-field — a Level that sets only `loot.chest_frequency` keeps the parent's `chest_item`. A Level can opt out of chests on one floor with `loot: { chest_item: "" }`. Examples of why you'd override:

- The final floor is a `"boss"` difficulty floor inside an otherwise `"hard"` dungeon.
- A side wing changes `style` from `"dungeon"` to `"cavern"` for one floor.
- The bottom floor has `torch_density: 0` for the climactic dark encounter.
- The treasury floor sets `locked_doors: 1` so every door is locked.
- An open-plan floor sets `doors: 0` so it has no doorframes, while deeper floors keep the default.
- The deepest floor sets a richer `loot.chest_item` (or a higher `chest_frequency`) than the upper floors.

An undefined / missing field on a Level means "use the Dungeon's value" — there's no separate `inherited: true` marker.

## Cross-references to other models

- `difficulty` shares the [Monster](monster.md) `difficulty` enum, plus the dungeon-only `"any"`.
- Referenced *by* [Map Tile](map_tile.md) — a cell with `dungeon: "<dungeon_id>"` is a dungeon-entrance trigger on a normal Map (entering kicks off generation of `levels[0]`).
- The generator will sample from [Encounter](encounter.md), [Spawn](spawn.md), and [Item](item.md) pools at runtime, gated by `difficulty` and (eventually) `style`.

## Example record

```json
{
  "id": "crypt_of_dagorn",
  "name": "Crypt of Dagorn",
  "description": "An ancient burial vault sealed against the rising tide of undeath.",
  "tags": ["main_story", "act_1"],
  "style": "dungeon",
  "difficulty": "hard",
  "size": { "width": 32, "height": 32 },
  "torch_density": 0.15,
  "locked_doors": 0.3,
  "levels": [
    {
      "id": "crypt_of_dagorn_l1",
      "name": "Tomb Hall",
      "depth": 1
    },
    {
      "id": "crypt_of_dagorn_l2",
      "name": "Vault Approach",
      "depth": 2,
      "size": { "width": 40, "height": 40 },
      "locked_doors": 0.5
    },
    {
      "id": "crypt_of_dagorn_l3",
      "name": "The Inner Vault",
      "depth": 3,
      "difficulty": "deadly",
      "torch_density": 0.0
    }
  ]
}
```

In this example, L1 inherits everything from the parent; L2 overrides size + locked_doors; L3 overrides difficulty + torch_density (and is pitch-dark).

## Notes and open questions

- **Procedural, not authored.** Earlier drafts framed Dungeons as hand-painted multi-floor maps. The model pivoted to procedural generation; the previous [Dungeon Config](dungeon_config.md) model is now superseded by this one.
- **Levels are inline, not a separate catalog.** No other record references a Dungeon Level by global id, so the children live as inline objects under their parent.
- **`style` is a closed enum today.** Values are `"dungeon"`, `"cavern"`, `"deep_ones_hall"` and `"manor"`. Add new values here (and in `DungeonsBrowse`'s dropdown) when the generator gains support for additional tilesets. The legacy `"caves"`, `"ruins"`, `"forest"` and `"custom"` styles (built for the old tile sets) were removed; records still carrying them load as `"dungeon"`.
- **`size` is fixed per generation.** No min/max range yet — every level either uses the inherited size or sets its own. Adding `{ min_width, max_width, ... }` for "random within a range" is a natural future extension.
- **`difficulty: "boss"` is the boss-floor convention.** Matches Monster's note that `"boss"` is intentionally outside the random-encounter pool. A Level overriding to `"boss"` flags it as the final floor for generator/UI purposes.
- **Schema is a stub.** Likely future additions: per-dungeon encounter table overrides, loot multiplier, scripted-event hooks for specific levels, seed/RNG knob.
