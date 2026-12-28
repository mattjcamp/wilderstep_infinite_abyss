# Adventure

## Purpose

One complete story set in a module's world: a premise, a villain, a cast, and **beats**. A module is a *world* (maps, NPCs, dungeons, lore, …) plus the *adventures* that take place in it.

| Word | Meaning |
|---|---|
| World | The places, people, creatures and history, whether or not a story uses them |
| Adventure | One complete story set in the world |
| Beat | One goal that moves the adventure along, with the text before and after it |

An adventure **links** to records and never copies them, so one town or character can be in several adventures.

## Location

`web/public/modules/<module_id>/adventures.json`, merged up the `extends` chain and `uses` libraries by id like every other catalog. Edited in **DM Mode → Story → Adventures** (`web/src/editor/AdventuresBrowse.tsx`; logic in `web/src/adventures/adventure.ts`).

Each beat is a whole [Quest](quest.md) record: goal, text, rewards and what starts it. The game plays it as a quest, and the player's quest log shows one entry per adventure, by name, with the beats taken so far as its goals. Beats still to come are never listed.

The file starts with `"format": 2`. Without it, a browser draft is from when a beat was `{ quest, learn }` pointing into quests.json, and DM Mode brings it up to date when it opens it (`upgradeDraft` in `beats.ts`).

## Fields

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | Unique identifier |
| `name` | string | yes | The adventure's name |
| `kind` | `"main"` \| `"side"` | yes | `side` stands on its own and isn't asked for a villain |
| `levels` | string | no | Suggested party levels, e.g. `"1-3"` |
| `premise`, `stakes`, `opening`, `ending` | string | no | Designer's notes; players never see them (they do see `name`) |
| `villain` | object | no | `{ name, goal, npc, fight }`. `npc` (`npc:…`) is who the party talks to, `fight` (`enc:…` or `spawn:…`) is what it fights |
| `beats` | object[] | yes | [Quest](quest.md) records in story order, one goal each. The one with `main_quest` ends the main adventure |
| `cast` | object[] | yes | Linked records: `{ ref, role, note }`. `ref` is a Story Board card id (`map:`, `dungeon:`, `npc:`, `enc:`, `spawn:`, `item:`, `lore:`); `role` is free text, and a fight with the role `boss` is a boss fight |

The Storyboard view draws the adventure as a corkboard; its hand-drawn cards and strings live in story.json (see `story.md`), and game records added there become `cast` links.

List order is story order for the designer. What starts a beat in the game is its quest's giver, boards and `start_triggers`.

## Checks

The page lists what an adventure still needs: no premise or villain, a villain with no fight, a fight nobody is sent to, a beat with no goal, text or way to start, someone to meet who has nothing to say about the beat, a goal without an exact spot or on a cell that can't be used (with a button that opens the map), two beats with one id, a main adventure that no beat ends, a prisoner nobody looks for, and links to records that are missing, unplaced or unreachable.
