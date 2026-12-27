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

Gameplay doesn't read this file yet. A beat's goal, text and rewards live in its [Quest](quest.md) record, which the game plays.

## Fields

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | Unique identifier |
| `name` | string | yes | The adventure's name |
| `kind` | `"main"` \| `"side"` | yes | `side` stands on its own and isn't asked for a villain |
| `levels` | string | no | Suggested party levels, e.g. `"1-3"` |
| `premise`, `stakes`, `opening`, `ending` | string | no | Designer's notes; players never see them |
| `villain` | object | no | `{ name, goal, npc, fight }`. `npc` (`npc:…`) is who the party talks to, `fight` (`enc:…` or `spawn:…`) is what it fights |
| `beats` | object[] | yes | In story order: `{ quest, learn }`. `quest` is a quests.json id; `learn` is what the party finds out. One goal per beat; a quest belongs to one adventure |
| `cast` | object[] | yes | Linked records: `{ ref, role, note }`. `ref` is a Story Board card id (`map:`, `dungeon:`, `npc:`, `enc:`, `spawn:`, `item:`, `lore:`); `role` is free text, and a fight with the role `boss` is a boss fight |

List order is story order for the designer. What starts a beat in the game is its quest's giver, boards and `start_triggers`.

## Checks

The page lists what an adventure still needs: no premise or villain, a villain with no fight, a fight nobody is sent to, a beat with no goal, text or way to start, a beat used twice, a prisoner nobody looks for, and links to records that are missing, unplaced or unreachable.
