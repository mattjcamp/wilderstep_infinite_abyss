# Story (story.json)

## Purpose

Hand-drawn annotations for the **Story Board** (DM Mode → Simulations → Story
Board). The board derives most of a module's story structure from its game
data — quests and the people, places, fights and items they involve. This file
holds the rest: cards for things the game data has no record of (a faction, a
god, a past event, a secret) and strings for relations that live only in prose
("Gareth *worships* the Deep Ones", "the Orc King *hired* the Guild").

Gameplay never reads it. It feeds the board's story threads and checks, and is
the first piece of the world grammar (see
`docs/dev_guides/world_grammar.md`).

## Location

`web/public/modules/<module_id>/story.json` — this module's own file only (no
merge up the extends chain). Edited on the board: changes land in a browser
draft; **Publish story.json** writes the file through the local publish server
(`npm run dev:all`), or **Download story.json** saves it to commit by hand.

## Shape

```json
{
  "_comment": "…",
  "cards": [
    { "id": "card:guild_of_sorcerers", "kind": "faction", "label": "Guild of Sorcerers", "note": "Stole the Skull" }
  ],
  "strings": [
    { "id": "s1", "from": "enc:the_orc_king", "to": "card:guild_of_sorcerers", "rel": "hired" },
    { "id": "s2", "from": "card:guild_of_sorcerers", "to": "item:crystal_skull", "rel": "stole" }
  ]
}
```

### cards

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | `card:<slug>`, made from the label when the card is added |
| `kind` | string | yes | `person`, `faction`, `power`, `event`, `secret`, `place`, `item`, `creature`, `dungeon`, `lore` |
| `label` | string | yes | Name shown on the card |
| `note` | string | no | Short description shown under the name |

### strings

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | `s<n>`, unique in the file |
| `from`, `to` | string | yes | Card ids: a drawn card (`card:…`) or a card the board derives from game data (below) |
| `rel` | string | yes | The relation, read as "from *rel* to" — e.g. `worships`, `hired`, `fled`, `captive of`. Any text; the board suggests a starting vocabulary |
| `note` | string | no | Reserved |

### written

Optional list of writing-prompt ids (`string:<string id>`,
`string:<string id>:<teller card id>`, `card:<card id>`) marked written on the
board — text that is in the game where the name matching can't find it. See
`web/src/story/prompts.ts`.

### pins

Optional list of real card ids (`npc:…`, `map:…`, `item:…`, `lore:…`,
`enc:…`, `dungeon:…`) the board shows even with no strings yet. **Make it
real** on a drawn card (person, item, lore, creature, dungeon, place) creates
the game record in the module's draft, moves the card's strings to the real
card and pins it, so it stays on the board until it's built into the game.
The board then flags what's left: an NPC not placed on any map, an encounter
with no monsters, a map the party can't reach. See
`web/src/story/makeReal.ts`.

### dismissed

Optional list of mentions (`<from>><to>`) turned down as false matches, and
suggestions (`idea:<pattern id>><card id>`) dismissed from the Suggestions
list.

### Derived card ids

| Prefix | Comes from |
|---|---|
| `quest:<id>` | quests.json |
| `giver:<quest id>` | a quest's `quest_giver` (placed with a map cell `quest`) |
| `npc:<id>` | npcs.json (placed with a map cell `npc`, a dungeon prisoner/keeper, or a quest `meet` step) |
| `map:<id>` | maps.json |
| `dungeon:<id>` | dungeons.json (entrance cells, quest steps) |
| `enc:<id>` / `spawn:<id>` | encounters.json / spawns.json |
| `item:<id>` | items.json (quest items on maps, `retrieve` steps) |
| `lore:<id>` | lore.json (map cells, dungeon `lore`, `read_lore` triggers) |
| `board:<id>` | notice-board ids |

A string whose card no longer exists (renamed or deleted record) is skipped and
reported as a data warning on the board.

## Effects on the board

- Drawn strings count as story strings: they can join two story threads into
  one (drawing *the Orc King hired the Guild* + *the Guild stole the Skull*
  merges the Crystal Skull quest into The Crystal Skull module's main story).
- Drawn cards that a story depends on are flagged "only on the board, not in
  the game yet" — the unbuilt parts of the story.
- Strings between cards outside every story are listed as unused hooks.
