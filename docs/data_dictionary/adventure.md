# Adventure

## Purpose

One complete story set in a module's world: a premise, a cast, and **beats**. A module is a *world* (maps, NPCs, dungeons, lore, …) plus the *adventures* that take place in it.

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
| `kind` | `"main"` \| `"side"` | yes | `main` carries the module's story and needs a beat that ends it; `side` stands on its own |
| `premise` | string | no | What the story is about, and any notes. Players never see it (they do see `name`) |
| `beats` | object[] | yes | [Quest](quest.md) records in story order, one goal each. The one with `main_quest` ends the main adventure |
| `cast` | object[] | yes | Linked records: `{ ref, role, note }`. `ref` is a Story Board card id (`map:`, `dungeon:`, `npc:`, `enc:`, `spawn:`, `item:`, `lore:`); `role` is free text, and a fight with the role `boss` is a boss fight |

Files from before 2027 may also have `stakes`, `villain`, `opening`, `ending` and `levels`. They are read as lines at the end of the premise, the villain's `npc` and `fight` as `cast` links (roles `villain` and `boss`), and are written that way the next time the adventure is edited.

The Storyboard view (`web/src/editor/AdventureStoryboard.tsx`) draws the adventure as a corkboard; its hand-drawn cards and strings live in story.json (see `story.md`), and game records added there become `cast` links. Selecting a card opens a panel with Story Situations told with the cards around it, each of which can be added as the next beat (`web/src/adventures/nextBeats.ts`), and with things elsewhere in the module that are tied to it. While a beat is written, [Story Details](fragment.md) offer names, lines and lore (`web/src/adventures/beatDetails.ts`).

List order is story order for the designer. What starts a beat in the game is its quest's giver, boards and `start_triggers`.

## Checks

The page lists what an adventure still needs: no premise, a beat with no goal, text or way to start, someone to meet who has nothing to say about the beat, a goal without an exact spot or on a cell that can't be used (with a button that opens the map), two beats with one id, a main adventure that no beat ends, a prisoner nobody looks for, and links to records that are missing, unplaced or unreachable.
