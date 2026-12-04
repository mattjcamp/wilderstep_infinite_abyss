# Rolled Modules — Phase 1: Stage and Entities

Status: draft, Dec 2026. Parent plan: [rolled_module_plan.md](rolled_module_plan.md).

## What Phase 1 delivers

At the end of Phase 1, a roll is no longer just text. It is a **plan made of
real things**: which cell on the overview map becomes which dungeon, which
monsters live there, which townsperson stands where wearing which sprite,
what the MacGuffin is, and the main quest as a list of real steps. The
Adventure Roll page shows all of it, with ids and map coordinates, and checks
it. **No module files are written yet** (that is Phase 2).

Phase 1 is where the "tokens come from content" problem gets solved: every
token value is read off an entity the roll created.

**Done when:** on the real stage, ten rolls in a row produce plans where every
id exists in the merged catalogs, every cell reference is a real spot the stage reader found, every
quest step points at something real, and the Adventure Roll page shows it all
in a way Matt can sanity-check in a minute.

## Parts

1. **Reading the stage** — what the roll can use, worked out from the drawn content.
2. **Stage settings** — per-theme profiles.
3. **Sheet changes** — typed plot beats and fixed role names.
4. **The planner** — `planAdventure(stage, library, seed)` builds the entity plan.
5. **Preview and checks** — Adventure Roll shows the plan and flags problems.

## 1. Reading the stage

**No markup.** A stage is any playable module drawn the normal way, and the
generator reads it the way a designer would (`web/src/rolled/stage.ts`,
`readStage`):

| What | Read from |
|---|---|
| Stage maps | The start position (`party.json` `start_position`) plus every map reachable from it by links. Battle arenas are skipped. Maps tagged `Overview` and `Town` are the overview and the town. |
| Dungeon sites | Every cell with a `dungeon` entrance on those maps. The roll decides which dungeon goes there; the authored id is just a placeholder. |
| NPC spots | Every cell with an `npc` who is a person (a `person/` sprite), has no shop `counter`, and isn't a musician. The role comes from the sprite: cleric → Priest, fighter/paladin → Guard captain, druid → Hermit, villager_noble → Elder, villager_wealthy → Merchant, other villagers → Villager, wizard/alchemist → Scholar, ranger → Hunter, thief → Rogue. |
| Kept as authored | Shopkeepers (`counter`), animals, non-person sprites (monsters, statues) and musicians. |
| Lore spots | Every cell with `lore`. |
| Notice board | Every cell with `board`. Side quests are posted there. |
| Authored quests | Cells with `quest`. Reported and left alone; a clean stage shouldn't have any. |

So building a stage means drawing it normally: put placeholder NPCs where
townsfolk should stand (their sprite sets the role), dungeon entrances where
dungeons could be, readable objects where lore could go, and a board.

The reader also reports problems: links that land off a map, missing NPCs or
quests, no overview or town reachable, fewer than 2 dungeon sites or 3
castable NPCs, no board.

**Status: built** (with tests). On Test Stage today it finds the overview
(inherited `overview_1`) with 4 dungeon entrances, Willowbrook with 2 castable
NPCs (Cercie, the Traveler) and the notice board, and flags the
overview → town link landing outside the 24×24 town.

**Overrides later, only if needed.** If inference gets something wrong often
(a guard who should be an Elder, a site that must stay fixed), a small optional
per-cell override can come later. Not part of Phase 1.

## 2. Stage settings

In the stage module's `module.json`:

```json
"settings": {
  "fragments": {
    "themes": ["Deep Ones"],
    "tokens": { "town": "Hallowmere" }
  },
  "stage": {
    "culture": "Varnfell coast",
    "themes": {
      "Deep Ones": {
        "monsters": ["sahuagin", "deep_one", "giant_crab", "ghoul"],
        "bosses": ["kraken_priest"],
        "dungeon_styles": ["deep_ones_hall", "cavern"],
        "site_tags": ["coast", "swamp"],
        "quest_items": ["pearl_reliquary"],
        "battle_maps": ["dungeon_battle_arena"]
      }
    }
  }
}
```

(Monster and item ids above are illustrative.)

**Theme profiles** answer the parent plan's open question about monster
themes, for now: rather than retagging the monster catalog, each stage lists,
per fragment theme, exactly which monsters, bosses, dungeon styles, quest items
and arenas fit. It's explicit, small, and needs no catalog migration. If the
lists start repeating across stages, move them onto the catalog records later
(a `themes` list on monsters and items).

`fragments.tokens` should now only hold true constants of the stage (`town`).
Everything else comes from the plan.

### Settings resolution

`settings.stage` resolves up the extends chain like `settings.fragments`
(nearest module wins per key; `themes` merge by theme name). A module with a
`settings.stage` block, or any playable module the reader finds a start, an
overview and a town in, can be used as a stage.

## 3. Sheet changes

These need to land before the Plot and NPC tabs grow.

### Plots: typed beats

The Beats column becomes a list of **beat types** separated by `>`:

| Beat type | Becomes (step kind) | Target |
|---|---|---|
| `Meet` | `meet` | A cast NPC other than the giver (a witness, an expert) |
| `Learn` | `meet` | A cast NPC who knows, with a linked lore piece as the "meet dialog" |
| `Travel` | `discover` | The main dungeon's entrance cell |
| `Delve` | `reach` | The main dungeon, floor ≥ 2 |
| `Fight` | `kill` | An encounter built from the bestiary |
| `Clear` | `clear_dungeon` | The main dungeon |
| `Retrieve` | `retrieve` | The MacGuffin, on the bottom floor |
| `Rescue` | `reach` (bottom floor) | A cast NPC as the dungeon's `prisoner_npc` |
| `Return` | quest `return_to_giver: true` | The quest giver |

A new optional **Beat names** column holds the quest-log names in the same
order, with tokens: `Ask {npc} about the tide > Find the way into {place} > …`.
Blank → a default name per beat type ("Travel to {place}").

The importer validates beat types and warns on unknown ones. Rescue must be
preceded by a Delve or Travel; a plot must contain at least one of Clear,
Retrieve or Rescue (something that ends it).

### NPCs: fixed role list

The NPC tab's Role column and dialog Speaker role use one controlled list
(data validation in the sheet, importer warning otherwise). Starting list,
from the current fragments: `Elder, Priest, Innkeeper, Smith, Fisher,
Guard captain, Hermit, Child, Merchant, Farmer`. The reader's roles use the
same list, and the sprite → role table in the stage reader maps onto it.

### Names: towns vs sites

Add `Site` to the Names tab's Kind (dungeon and ruin names: "the Drowned
Chapel", "the Salt Caves"). `Place` stays for towns and regions. Dungeons are
named from `Site` names of the stage's culture.

## 4. The planner

New module `web/src/fragments/plan.ts` (beside `roll.ts`), pure and
deterministic:

```ts
planAdventure({ stage, catalogs, fragments, seed }): AdventurePlan
```

`stage` = resolved stage settings + `readStage` output.
`catalogs` = merged monsters, items, encounters, dungeons (as templates).

### The plan (entities)

```ts
interface AdventurePlan {
  seed: string;
  theme: string;
  premise: { history: Fragment; eventType: string; threat: "villain" | "cult" | "creature" };
  dungeons: Array<{
    id: string;                 // "rolled_main", "rolled_side_1"
    name: string;               // from Names (Site)
    site: CellRef;              // { map, col, row } of a dungeon entrance the reader found
    role: "main" | "side";
    style: string;              // from the theme profile
    difficulty: string;         // easy → hard by role
    floors: number;             // main 3, side 1–2
  }>;
  bestiary: { signature: string; minions: string[]; boss: string };  // monster ids
  encounters: Array<{ id: string; monsters: string[]; area: "dungeon" | "overworld" }>;
  macguffin?: string;           // item id, when the plot needs one
  cast: Array<{
    spot: CellRef;              // an NPC spot the reader found
    fragment: Fragment;         // NPC fragment (role, motive, secret, intro)
    name: string; gender: "male" | "female";
    sprite: string;             // from the role → sprite table
    giver?: true; prisoner?: true; villain?: true;
  }>;
  faction?: string;
  plot: Fragment;
  mainQuest: { name: string; giver: number /* cast index */; steps: StepDraft[] };
  sideQuests: StepDraft[][];    // Phase 1: at most one, a single Clear of the side dungeon
  twist?: { fragment: Fragment; attachTo: "giver_end_dialog" | "boss" | "lore" };
  lore: Array<{ fragment: Fragment; at: CellRef | { dungeon: string } }>;
  rumors: Array<{ fragment: Fragment; speaker: number /* cast index */ }>;
  bindings: Record<string, string>;  // token → value, derived from the entities above
  problems: PlanProblem[];
}

interface StepDraft {
  beat: BeatType;
  kind: "meet" | "discover" | "reach" | "kill" | "clear_dungeon" | "retrieve";
  name: string;                 // filled quest-log name
  target: CellRef | { npc: number } | { dungeon: string; floor?: number } | { encounter: string } | { item: string };
}
```

### Order of work inside the planner

1. **Theme** — from the stage's fragment themes (one per roll if several).
2. **History** — a history fragment of the theme; its event type drives lore.
3. **Plot** — a plot of the theme whose beats the stage can satisfy (e.g. no
   Rescue if there are no prisoners possible; no Retrieve without a quest item
   in the profile).
4. **Dungeons** — pick a main and a side entrance from the reader's dungeon
   sites (spread apart; later, prefer sites whose surroundings match the
   profile's `site_tags`). Style and name per dungeon.
5. **Bestiary** — signature monster and minions from the profile's monsters,
   boss from `bosses` (fallback: the highest-tier profile monster). Encounters:
   3–5 groups of 1–4 monsters built from them.
6. **Cast** — fill the reader's NPC spots: role-matched NPC fragments first,
   Villager/Any spots last; names from the stage culture; sprites from the role table. Mark the
   giver (an NPC whose fragment fits the plot's hook, else the first), the
   prisoner (Rescue plots: a cast member *not* placed on a town spot), the
   villain if the plot wants a person.
7. **Bindings** — tokens from entities (table in the parent plan). `{npc}`
   stays per-fragment: history → the past figure, plot → the giver, rumors →
   the person they're about.
8. **Steps** — map each beat to a StepDraft with a real target; fill names.
9. **Twist, lore, rumors** — as in `roll.ts` today, but lore is placed: linked
   lore into the main dungeon's `lore` list and the stage's lore spots; rumors assigned to cast speakers.
10. **Checks** — collect problems (below).

`roll.ts` stays as the "no stage" text mode; the shared helpers (picking,
filling, linking) move into a small common file.

### Role → sprite table

Sprites are named `<race>_<gender>_<class or villager_wealth>`, so occupation
roles need a mapping. In code at first (`plan.ts`), later in data:

| Role | Sprite pattern |
|---|---|
| Elder | `person_*_villager_noble`, `*_villager_wealthy` |
| Priest | `*_cleric` |
| Innkeeper, Merchant | `*_villager_wealthy` |
| Smith, Farmer, Fisher | `*_villager_normal` |
| Guard captain | `*_fighter`, `*_paladin` |
| Hermit | `*_druid`, `*_villager_poor` |
| Child | `halfling_*` or `*_villager_poor` (no child sprite yet) |
| Any | `*_villager_*` |

Race comes from the stage culture (mostly `person_`; Dwarven theme → `dwarf_`).
Gaps here (child, fisher, smith art) are a sprite to-do, not a blocker.

## 5. Preview and checks

The Adventure Roll page gets a **Stage** selector (none = today's text mode).
With a stage chosen, the page shows the plan:

- **Map strip:** the overview with the chosen sites marked (main/side), and
  the town with the cast on their spots — reusing the editor's map renderer at
  a small scale. A list fallback (map, col, row) is fine for the first cut.
- **Dungeons:** name, site, style, tier, floors, encounters, boss.
- **Cast:** spot → name, role, sprite thumbnail, intro, motive, secret; giver
  and prisoner badges.
- **Main quest:** the steps in order with their kind and target, and a
  "jump to cell" link into the map editor for cell targets.
- Twist, lore placement, rumors as today; the token table now shows where each
  value came from (dungeon, monster, item, stage).

**Checks** (shown as problems on the roll, counted in coverage):

- Stage: everything `readStage` reports, plus no NPC spot for a role the plot
  needs.
- Profile: a monster/boss/item/style id that isn't in the merged catalogs;
  a theme with no profile.
- Plan: a step with no valid target; a beat type the stage can't satisfy; two
  cast members on one spot; a token that couldn't bind.
- Content: the existing gap checks (lore links, twists, places, rumors).

Coverage (200 rolls) adds: how often each site and spot is used, and which
NPC roles never get cast.

## Tests

- Determinism: same stage + library + seed → identical plan.
- Every id in a plan exists in the catalogs; every CellRef is a spot the stage reader found.
- Every beat type maps to a step with a target, or produces a problem.
- Stage reading (done) and settings resolution up the extends chain.
- Importer: beat-type validation, role-list validation, `Site` names.
- A fixture stage (a tiny overview + town in the `test` module) so tests don't
  depend on Varnfell.

## Work order

| # | Task | Size |
|---|---|---|
| 1 | Stage reader (`src/rolled/stage.ts`) + tests | Done |
| 2 | Show the stage reader's findings on Adventure Roll (a Stage section: maps, sites, castable NPCs, kept NPCs, problems) | S |
| 3 | `settings.stage` + theme profiles: types, sanitize, resolve up the chain (mirrors `settings.ts`) | S |
| 4 | Sheet: typed beats + Beat names column, role list validation, `Site` names; importer warnings | S |
| 5 | Build out Test Stage (Matt): its own overview with 4–6 entrances, Willowbrook with 6–8 placeholder townsfolk, the Deep Ones profile | M (authoring) |
| 6 | `plan.ts`: layers 1–8 with real ids; shared helpers out of `roll.ts` | L |
| 7 | Twist/lore/rumor placement on the plan (layer 9) + checks (layer 10) | M |
| 8 | Adventure Roll: plan sections, list-style locations | M |
| 9 | Map strip on Adventure Roll (small rendered maps with markers) | M, optional |
| 10 | Tests + fixture stage; data dictionary updates (module `settings.stage`, fragment beat types) | S |

## Out of scope for Phase 1

Writing module files, dungeon/quest/NPC records, playing a rolled adventure,
rolling at New Game, more than one stage, changes to the sim or play host.

## Decisions for Matt

1. ~~Stage module~~ — Test Stage (decided).
2. **Theme profiles in stage settings** for now, instead of retagging the
   monster catalog — agree?
3. **Role list:** is the starting list right, and which roles matter most for
   the first stage?
4. **Prisoners:** for Rescue plots, is the prisoner a rolled NPC who is *not*
   in town (recommended), or can the planner pull someone off a town spot?
5. **Map strip:** worth doing in Phase 1, or is a coordinate list enough until
   Phase 2 makes the module playable?
