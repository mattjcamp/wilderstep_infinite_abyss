# Fragment

## Purpose

Short, hand-written pieces of text that the game combines instead of writing whole adventures: history events, plot shapes, twists, NPC types, dialog lines, lore, place descriptions and names. They are the content library for the rolled ("roguelike") adventures, and in the meantime give unscripted NPCs something to say.

Fragments are edited in **Story Details** (linked from DM Mode → Story → Story Board), which writes `fragments.json`. That file is the source of truth. (Until Dec 2026 they came from a spreadsheet and an import; both are retired.)

## Location

`web/public/modules/<module_id>/fragments.json`, collection key `fragments`. Records merge by `id` up the extends chain like other models, so the `default` module can hold the shared library and a child module can add or override lines. Editing an inherited detail saves an override in the module you have open; to change it for every module, edit it in `default`.

## Fields

`text` is always the player-facing text, with `{tokens}`; the other fields belong to one kind each (`web/src/fragments/fields.ts`).

| Field | Type | Kinds | Notes |
|---|---|---|---|
| `id` | string | all | Made by the editor; carries no meaning |
| `kind` | `history` \| `plot` \| `twist` \| `npc` \| `dialog` \| `lore` \| `place` \| `name` | all | Decides which fields the form shows |
| `text` | string | all | The line, hook, reveal, intro, description or name |
| `theme` | string | all | `Any` or blank fits every module |
| `tone` | string | most | |
| `status` | `Draft` \| `Needs edit` \| `Ready` \| `Cut` | all | Play uses `Ready`; `Cut` takes one out of play without deleting it |
| `writer`, `notes` | string | all | |
| `title` | string | plot, twist, lore | |
| `line_type`, `speaker_role`, `mood` | string | dialog | |
| `event_type`, `leaves_behind` | string | history | |
| `beats` | string | plot | |
| `changes`, `fires_when` | string | twist | |
| `role`, `motive`, `secret` | string | npc | |
| `lore_type`, `ties_to` | string | lore | |
| `place_type`, `map_style` | string | place | |
| `name_kind`, `culture`, `gender` | string | name | |

## Tokens

`{town} {place} {faction} {god} {disaster} {villain} {item} {monster} {monsters} {a_monster} {npc} {npc.he} {npc.him} {npc.his} {hero} {years}` — see `web/src/fragments/fill.ts`. A value at the start of a sentence is capitalized; a line with any token that can't be filled is skipped, never shown with a raw `{token}`.

## Module settings

A module turns fragments on in `module.json`, resolved up the extends chain (`web/src/fragments/settings.ts`):

```json
"settings": {
  "fragments": {
    "themes": ["Deep Ones"],
    "chatter_lines": 2,
    "tokens": { "town": "Hallowmere", "god": "the Deep Ones" }
  }
}
```

- `themes` — which themes fit; `Any`-themed fragments always fit.
- `chatter_lines` — rolled dialog lines for NPCs with no authored dialogs (0/absent = off). An NPC's own `chatter_lines` overrides it (see [npc.md](npc.md)).
- `tokens` — fixed values for the module-level tokens.

## Used in play

Only `Ready` dialog fragments of type Greeting, Rumor or Chat (and not Hostile) are used, as rolled NPC chatter (`web/src/fragments/npcChatter.ts`). Lines are chosen per NPC per in-game day. Names and quest-giver Dialog also go into rolled adventures, and so do `Ready` History and Lore, as the books and carvings the party finds (`web/src/rolled/writings.ts`):

- **A History of <town>**, on a book in town: two history events, of different event types.
- **Two writings in each dungeon**: lore whose `ties_to` matches one of those two events first, then any that fits the theme. `Inscription` is cut in stone; every other `lore_type` is a book. The `title` is its name in the journal.
- **Records of the story's own events** (the Buried secret situation): what the story tells openly about the event, then a history or letter that mentions `{disaster}`.

One theme per roll (`Any` always fits; Deep Ones halls use Deep Ones). `{npc}` is someone from the past who isn't in the story, `{item}` a thing the story doesn't use (except on the spot its own relic was stolen from), and `{place}` a dungeon a quest sends the party to, never the villain's lair. A `Notice` with `{npc}` in it (a missing person) is left out: it reads as a quest the game doesn't have.

Plots and twists are design notes and aren't shown to players. Those, NPCs and Places are previewable (DM Mode → Simulations → Fragment Preview) but not used in play.

## Adventure Roll (DM Mode → Simulations)

A text-only dry run of the rolled-module generator (`web/src/fragments/roll.ts`). One roll picks a history, a plot (hook + beats), townsfolk with different roles, a twist, lore, places (town, road, dungeon rooms) and rumors, and binds every token once for the whole roll: one `{villain}`, one `{place}`, one culture's names. Module tokens from `settings.fragments.tokens` are used as-is; the rest are sampled and shown in amber.

How pieces link (case-insensitive):

- **Lore** is *linked* when `ties_to` equals the history's `event_type`; otherwise *loose*.
- **Twists**: `fires_when` is scanned for plot titles (`title` on plot rows) and history event types the library contains. If it names some, the roll must have all of them; if it names none, the twist is *unchecked*. Writing conditions with those exact words is what lets the generator use them.
- **History `{npc}`** is a figure from the past and is the same person in the lore; the plot's `{npc}` is the first townsperson (the quest giver).
- **Town vs place names**: a Place name without "the" is used for `{town}`, one with "the" for `{place}`.

Each roll lists its **gaps**; *Run 200 rolls* shows how often each part comes up short and which fragments are never picked — the writing to-do list. *Copy as text* gives a plain outline to share with a writer.

