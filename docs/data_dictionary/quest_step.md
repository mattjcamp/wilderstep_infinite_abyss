# Quest Step

## Purpose

One objective inside a [Quest](quest.md). A Quest Step describes a single task the party has to complete — kill a monster, fetch an item, visit a tile, talk to an NPC — and lives as an inline object inside its parent Quest's `steps[]` array.

Quest Steps are not a top-level catalog; they have no meaning outside the Quest that owns them.

## Location

Inline under [Quest](quest.md) records, which are the beats in `adventures.json`. The `quest_steps.json` file is a deprecated stub kept empty so old fetches don't 404.

## Scope of this document

The "Used?" column reflects the v2 TypeScript implementation under `web/`. The codebase is in its early stages, so every field is currently `TBD` until it is wired up. This model is a **stub** — the `kind` enum is open, and `params` shape per kind is also TBD.

## Inline shape

Each entry in a parent Quest's `steps[]` is an object with the fields below.

## Fields

| Field | Type | Required | Description | Used? |
|---|---|---|---|---|
| `id` | string | yes | Stable identifier in snake_case (e.g. `"lost_amulet_enter_crypt"`). Unique within the parent Quest's `steps[]` — there is no global Quest Step catalog, so the id only needs to disambiguate among siblings. Convention: `<quest_id>_<step_slug>`. | TBD |
| `name` | string | yes | Display name shown in the quest log for this step (e.g. `"Enter the crypt"`) | TBD |
| `tags` | string[] | no | Editor-side organizational labels. Optional; gameplay doesn't read them. | TBD |
| `kind` | string | yes | Discriminator for what the step is. See *kind values* below. | TBD |
| `description` | string | no | Player-facing detail / tooltip text | TBD |
| `params` | object | no | Kind-specific parameters (encounter id to clear, item id to fetch, map cell to visit, …). Shape depends on `kind`. | TBD |
| `rewards` | object | no | Per-step rewards applied **immediately** when the step completes (the moment its progress flag flips true). Same shape as the quest-level `rewards` block but narrowed to `items`, `return_items`, `tile_add`, and `travel`. XP and gold stay on the quest-level rewards so the big numerical payoff still arrives at turn-in. See *Step rewards* below. | yes |
| `positions` | object[] | no | For `kind: "kill"` only — author-anchored cells the spawn pass uses to place the step's encounter copies. Each entry is `{ "col": <int>, "row": <int> }` on the step's `map_id`. Consumed in order: `positions[0]` for the first copy, `positions[1]` for the second, and so on. Copies beyond `positions.length` (and any position whose cell isn't walkable at spawn time) fall back to random walkable selection. Empty / omitted = pure random placement. | yes |

## Step rewards

The optional `rewards` block lets a step grant items or mutate the world the moment the step completes — gating the next step on a map change ("a bridge appears so the party can reach the next dungeon") or seeding inventory the next step needs ("here's the key for the door you're about to find"). Unlike quest-level rewards, which are deferred until the player returns to the giver and turns the quest in, **step rewards apply immediately**.

| Key | Type | Description |
|---|---|---|
| `items` | string[] | Item catalog ids granted to the party on step completion. Merges into existing stacks via the same `addToInventory` path quest-level rewards use. |
| `tile_add` | object[] | Cells on named maps to paint with a named palette tile. Each entry: `{ "map": "<map_id>", "col": <int>, "row": <int>, "tile_id": "<palette_tile_id>" }`. Recorded into `save.maps[<map_id>].tileOverrides` so the mutation survives reload + re-entry. If the affected cell is on the currently-mounted map the live grid + cell sprite update in the same frame the step completes. |
| `travel` | object | Send the party to a map cell when the step completes: `{ "map": "<map_id>", "col": <int>, "row": <int>, "message": "<optional giver line>" }`. Same announcement placard and behaviour as the quest-level `travel` reward — see [Quest › Travel rewards](quest.md#travel-rewards). |

Step rewards are **only** items, tile mutations, and travel. XP and gold are not authored at the step level — those stay on the quest-level rewards. Both fields are optional; absent JSON authors as `{ items: [], tile_add: [] }`.

## Kill-step placement (`positions`)

Kill steps spawn `count` copies of the named encounter on the step's map. By default each copy lands on a random walkable cell. To author specific cells, list them under `positions` — the runtime consumes them in order, one per copy.

```json
{
  "id": "ratking_step_1_clear_rats",
  "name": "Clear the rat patrols",
  "kind": "kill",
  "encounter_id": "giant_rat",
  "count": 3,
  "location_kind": "map",
  "map_id": "sewer_map",
  "positions": [
    { "col": 5,  "row": 12 },
    { "col": 8,  "row": 12 },
    { "col": 11, "row": 12 }
  ]
}
```

With this authoring, the three rat encounters appear at the three named cells when the quest is accepted. If only two positions are listed for a count of three, the first two copies land at the authored cells and the third picks a random walkable cell. If an authored cell isn't walkable at spawn time (a wall got painted over it after the quest was authored, or another spawn consumed it first) that copy quietly falls back to random selection too — defensive against the map evolving after the quest was authored.

### On a dungeon floor (`kill`, `retrieve`)

A generated dungeon has no cells to name in advance, so these steps name a floor: `location_kind: "dungeon"`, `dungeon_id` and `dungeon_level` (1 = the entrance floor).

- **Fights** are part of the floor from the start, before the beat opens, `count` of them, with the gold halo of a quest target. On the bottom floor they wait in the last rooms, else in the first free room past the entrance. A random fight that is the same encounter counts as one of them. Winning it early counts (`web/src/play/questFloorEncounters.ts`). In a run whose floors were laid out before the beat was written, they are added when the party is on the floor and the beat is open.
- **Items** appear when the beat opens, on the open cell farthest from the stairs up that no locked door cuts off (`web/src/play/dungeonItems.ts`).
- **People** to meet or set free stand on the open cell farthest from the stairs up that no locked door cuts off and where they block nothing, while the adventure runs (next section).

### Where people stand (`meet`, `free`)

Someone's home is the map cell that has them as its `npc`. A `meet` or `free` step with `map_id`, `col` and `row`, or with a dungeon floor (above), gives them a spot of its own (`web/src/play/adventurePlaces.ts`):

- They stand there from the moment the adventure's first beat is taken until the adventure ends (its `main_quest` beat, or all of its beats, turned in with none open). Their home cell is empty meanwhile, and a quest they give goes with them. The module's maps never change.
- They appear at once when the party is already on that map. They leave a map when the party does.
- Several spots in one adventure: the goal under way wins, then the last one done, then the first to come.
- Two adventures that want the same person: the one that started first has them.
- On a `free` step they are a prisoner there: they offer no quest and don't wander. The first talk sets them free (`WorldSave.rescuedPrisoners`), and from then on they are at home, or gone for good when they have no home.
- Someone who stands in several places (a generic villager) keeps those as well. If the cell is taken in play, they stand on the nearest free one.

### "Report back and get sent somewhere" (meet + travel)

Steps complete on the spot — there's no per-step turn-in — so a mid-quest hand-off to the giver is a `meet` step on the giver's NPC with a `travel` reward. The `meet_dialog` plays, then the travel placard appears:

```json
{
  "id": "chart_step_2_report_back",
  "name": "Report back to the cartographer",
  "kind": "meet",
  "npc_id": "cartographer",
  "meet_dialog": "You found the compass! Then you're ready. Here — this chart shows the way.",
  "rewards": {
    "travel": {
      "map": "sunken_vault",
      "col": 4,
      "row": 9,
      "message": "Take this chart. It leads to the Sunken Vault — no road goes there."
    }
  }
}
```

Later steps can then target the hidden map (`kill`, `retrieve`, `discover` on `sunken_vault`).

### Example step with rewards

```json
{
  "id": "amulet_step_2_cross_river",
  "name": "Find a way across the river",
  "kind": "retrieve",
  "params": { "item_id": "river_stone" },
  "rewards": {
    "items": ["lockpick"],
    "tile_add": [
      { "map": "forest_map", "col": 14, "row": 7, "tile_id": "bridge" }
    ]
  }
}
```

After the party picks up the river stone, a Lockpick lands in inventory and a bridge tile is painted at (14, 7) on `forest_map`. The next step can then route the party across that cell.

## `kind` values

Open-ended enum. Anticipated values:

| Value | Meaning | Likely `params` |
|---|---|---|
| `"kill"` | Clear a specific encounter the listed number of times | `{ "encounter_id": "...", "count": 1 }` |
| `"retrieve"` | Pick up an item stamped on a specific `(map_id, col, row)` cell | top-level `item_id` / `col` / `row` |
| `"reach"` | Credited simply by arriving on a dungeon floor — the basis of "spelunking" quests. See *Spelunking (`reach`) steps* below. | `dungeon_id` (+ runtime-filled `dungeon_level`) |
| `"discover"` | Step on a specific `(map_id, col, row)` cell — no marker, no item | top-level `map_id` / `col` / `row` |
| `"meet"` | "Meet person" — talk to (bump) a specific NPC, on any map. The optional `meet_dialog` line is what the NPC says when the meeting credits, shown ahead of their usual dialog. Without it, a beat that no NPC gives and no notice board posts has them say the beat's `start_dialog` instead, and from then on its `end_dialog` (`web/src/play/meetWords.ts`). An optional `map_id` only flags that map's entrances on the place placard. With `map_id`, `col` and `row` together, or `dungeon_id` and `dungeon_level`, the person stands there while the adventure runs; see *Where people stand* above. Someone who waits in a dungeon has to be met there: an earlier talk elsewhere doesn't count. Nor does an earlier talk count in a beat that follows another one (`quest_done` or `requires`), so the same person can be met again in a later beat. | top-level `npc_id` (npcs.json id), optional `meet_dialog`, optional `map_id` / `col` / `row` or `dungeon_id` / `dungeon_level` |
| `"free"` | "Free a prisoner" — set someone free. They are held where the step says, on a cell (`map_id`, `col`, `row`) or a dungeon floor (`dungeon_id`, `dungeon_level`); without either they must be a dungeon's own [`prisoner_npc`](dungeon.md). The first talk frees them: the **Prisoner Freed** card shows the step's `meet_dialog`, then they leave. Freed before the beat opens, they say it all the same and the step counts at once; having only met them doesn't. | top-level `npc_id`, optional `meet_dialog`, a place |
| `"read_lore"` | Read a [Lore](lore.md) record, on a map object, in a dungeon or in a book. Credits when the page is closed. Lore the party has read before the beat opens counts at once. | top-level `lore_id` (lore.json id) |
| `"clear_dungeon"` | Clear **any** procedurally generated dungeon (every monster on every floor) after the quest is accepted. Hand-painted maps never count. Each clear counts once (at the same moment as the one-time "Dungeon Cleared!" bonus); the step completes when the tally reaches `count`. Progress persists in the save's `questStepKills`. | top-level `count` (default 1) |
| `"fetch"` | *(legacy, unsupported)* Obtain an item and bring it back | `{ "item_id": "...", "count": 1 }` |
| `"visit"` | *(legacy, unsupported — use `discover`)* Step on a specific map cell | `{ "map_id": "...", "col": 0, "row": 0 }` |
| `"talk"` | *(legacy, unsupported — use `meet`)* Talk to a specific NPC | `{ "npc_id": "..." }` |

Add new kinds as needed; the runtime branches on `kind` for completion-check logic.

## Spelunking (`reach`) steps

Procedurally generated dungeons are hard to write kill/retrieve quests for — you don't know the layout in advance. A `reach` step sidesteps that: the objective is simply to **arrive on a dungeon floor**, credited the moment the party steps onto it. No encounter, no item, no cell.

Because the floor *count* of a dungeon is authored (a Dungeon's `levels[]`) even though each floor's *layout* is random, one `reach` step can be fanned out into one step per floor automatically. This is the "spelunking" pattern:

- Author **one** step with `kind: "reach"` and a `dungeon_id`, and **leave `dungeon_level` unset**.
- At load time the runtime (`expandSpelunkingQuests`) replaces that single step with one `reach` step per floor of the named dungeon — `dungeon_level` 1..N (from each level's `depth`), `location_kind: "dungeon"`, and a per-floor name derived from the level's authored name.
- The party credits each floor's step on first arrival. Since floors are reached in order and the steps are in floor order, the strict-linear `steps[]` model advances exactly one step per descent. Backtracking up and re-entering can't double-credit — the active step has already moved past that floor.

The number of steps always matches the dungeon's floor count, so regenerating the dungeon for a new game (new layout, same floor count) doesn't change the quest's shape.

If you instead pin a concrete `dungeon_level` on a `reach` step, it stays a single explicit "reach floor N" objective and is **not** expanded — useful for a one-off "get to the bottom" beat inside a larger quest.

> **Instance scope.** A `reach` step targets the dungeon *record* (`dungeon_id`), not a specific placement on the map. The same dungeon record can be planted at multiple map entrances — each becomes an independent instance with its own layout and explored/cleared state — and **entering any one of them credits the step**. This is intentional: the objective is "get the party into a Grotto," not "into this particular Grotto." There is currently no way to require a specific instance; if you need that, it would be a future schema addition (an optional entrance map + cell on the step).

```json
{
  "id": "spelunk_grotto",
  "name": "Spelunk the Grotto",
  "description": "Map every floor of the grotto.",
  "steps": [
    {
      "id": "descend",
      "name": "Descend",
      "kind": "reach",
      "dungeon_id": "grotto"
    }
  ]
}
```

For a 3-floor `grotto`, this authors as one step but plays as three: "Descend: Mouth", "Descend: Tunnels", "Descend: The Deep" (using each floor's authored name), credited as the party reaches floors 1, 2, and 3.

## Cross-references to other models

- Owned *by* [Quest](quest.md) `steps[]` (inline, not by reference)
- `params` keys reference other models depending on `kind` (Monster, Item, Map, NPC ids) — those refs use the same id conventions as the rest of v2

## Example record (inline under a Quest)

```json
{
  "id": "lost_amulet_enter_crypt",
  "name": "Enter the crypt",
  "kind": "visit",
  "description": "The hermit's family crypt is east of the village.",
  "params": { "map_id": "crypt_of_dagorn_l1_map", "col": 8, "row": 4 }
}
```

## Notes and open questions

- **Inline, not a separate catalog.** An earlier pass stored Quest Steps in their own `quest_steps.json` catalog. The model collapsed to inline objects because steps have no meaning outside their owning Quest. The standalone catalog file is deprecated.
- **Schema is a stub.** `kind` enum and `params` shapes are placeholder. Real values will solidify when the quest-completion runtime is implemented.
- **Step state is not in this record.** Whether a step is completed lives in the runtime [Game](game.md) save, not here. The Quest Step record is the *definition*; the in-progress state is per-playthrough.
- **Branching/parallel objectives** would need explicit prerequisite ids on the step (or moved to the Quest's structure). Today the Quest's `steps[]` is a strict linear ordering.
