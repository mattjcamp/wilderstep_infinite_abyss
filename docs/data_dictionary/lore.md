# Lore

## Purpose

A piece of world writing the party can find and read: a history, a letter, a legend, an inscription. Each record is a titled series of paragraphs. The **first** time the party reads a lore record it is added to their **Journal** (the `J` key) and every living party member earns experience. Re-reading is always free.

## Location

`web/public/modules/<module_id>/lore.json` — `{ "lore": [ ... ] }`. Edited in the editor's **Lore** node (paragraph editor, tag chips, XP).

## Fields

| Field | Type | Required | Description | Used? |
|---|---|---|---|---|
| `id` | string | yes | Unique identifier, referenced by map cells and items. | Yes |
| `name` | string | no | Title shown on the reading screen and in the journal. Falls back to the id. | Yes |
| `tags` | string[] | no | **Player-facing** labels ("History", "The Orc Wars", "Letters"). The journal lists them as filters, so players can find related lore quickly. | Yes |
| `xp` | int | no | Experience each living party member earns on the **first** read. Default **25**; `0` turns it off. | Yes |
| `known_from_start` | bool | no | `true` puts the record in every party's journal from the first step, without being found or read, and pays no XP. Editor: the **known_from_start** checkbox. Default `false`. | Yes |
| `paragraphs` | string[] | yes | The text, one entry per paragraph, read top to bottom. Blank entries are skipped. (Hand-written JSON may instead give a single `text` string; blank lines split it into paragraphs.) | Yes |

## How to Play entries (generated from the Player's Manual)

The Default module's records with ids starting `howto_` are **generated** from `docs/manual/manual.md`, so the journal's "How to Play" entries never drift from the manual. Don't edit them in the editor; edit the manual and re-sync.

- Mark a manual section for the journal with `<!-- lore: howto_<name> | <Title> -->` … `<!-- /lore -->`. Several blocks with one id are joined in order. Inside a block, `<!-- lore:skip -->` … `<!-- /lore:skip -->` leaves out manual-only text (screenshots and the prose describing them).
- The text is flattened: headings, images and HTML are dropped, bold / code / links lose their markup, each table row becomes "Key: Action. Touch: …", and list items become "• …".
- Each generated record is `known_from_start: true`, `xp: 0`, tagged "How to Play".
- Sync: `npm run sync:howto-lore` in `web/` (also run by `npm run build:manual`). `web/src/play/manualLore.test.ts` fails in CI when lore.json and the manual disagree. Code: `web/src/play/manualLore.ts`.

## How players discover lore

| Where | How to author | What the player does |
|---|---|---|
| **Map object** | In the Map Editor, set a cell's **Lore** to the record's id (a bookshelf, plaque, gravestone, statue…). | Bumps the cell; the party stays put and the reading screen opens. Works on walkable and non-walkable tiles. |
| **Readable item** | Give an Item a `lore` field with the record's id (a book, a scroll, a letter). Books live in the `books` item category, one item per lore record (e.g. `book_chronicle_willowbrook` → `chronicle_of_willowbrook`). | Uses it from the Party screen (shared stash or a character's pack). The item is **not** consumed and can be read again. |

The reading screen shows the title, tags and paragraphs, and on a first read a "+N XP" note. The read is saved (`party.readLore` in the save) the moment the screen opens.

## The Journal (`J`)

Lists every lore record the party has read, newest first, followed by any `known_from_start` records they haven't read elsewhere (in catalog order), with:
- tag filter chips (built from the tags of the lore discovered so far),
- a search box (title, tags and text),
- the full text of the selected entry.

Lore that is later removed from the module simply drops out of the journal.

## Enemy entries (bestiary)

The journal also holds generated entries about the enemies the party has beaten — nothing to author. After each battle the party **wins**, what the fight revealed about each kind of monster in it is added to the save's `party.bestiary` (keyed by monster id) and builds up across fights:

- how many battles it appeared in, how many the party faced and slew,
- its armour, narrowed from the party's hits and misses (e.g. "AC 12–15"),
- its attacks: how often they landed and for how much (and any special damage type),
- spells and special attacks it used, and traits that showed themselves (regeneration, fire resistance, poison immunity, life drain, swallowing whole, undead),
- how much damage the party has dealt it.

Each kind of enemy is one entry, id `enemy:<monster_id>`, tagged **Enemies** (one tag for all of them — find a particular enemy with the journal's search box), shown with its sprite. When the monster has a `description` (monsters.json), the entry opens with it (blank lines split it into paragraphs), ahead of what the party has learned. The first time one is recorded the log says "New journal entry: … (Enemies)" and it joins the journal like newly read lore (its id goes into `party.readLore` for ordering). No XP — the fight already paid. Code: `web/src/play/bestiary.ts`.

## Cross-references to other models

- Referenced *by* map cells: `cell.lore` → Lore `id` ([Map](map.md), [Map Tile](map_tile.md)).
- Referenced *by* items: `item.lore` → Lore `id` ([Item](item.md)).

## Example record

```json
{
  "id": "fall_of_kel_marrow",
  "name": "The Fall of Kel Marrow",
  "tags": ["History", "The Orc Wars"],
  "xp": 25,
  "paragraphs": [
    "Kel Marrow stood for three hundred years at the edge of the Ashen Wood.",
    "When the orc host came down from the passes, the gates held for nine days."
  ]
}
```
