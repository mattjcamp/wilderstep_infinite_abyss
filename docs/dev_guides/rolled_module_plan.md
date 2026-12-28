# Rolled Modules — Proof of Concept Plan

Status: **on hold**, Dec 2026. Owner: Matt. The broader direction — rolling a
whole world with a grammar — is being worked out in
[world_grammar.md](world_grammar.md); this plan may be folded into it.

## Goal

Roll a complete, playable adventure from a seed, using reusable assets and the
Fragment Library, with no LLM at runtime. Two rolls should feel like two
different adventures, and each one should hold together: the history explains
the threat, the threat is what you fight, and the lore and rumors talk about
places that actually exist.

This document scopes a **proof of concept** small enough to finish, and sets the
architecture so later versions grow from it instead of replacing it.

## The core decision: fixed world, new adventure

For the proof of concept the **world is fixed and the adventure is rolled**.

Matt provides a *stage*: one overview map and one town, hand-drawn the normal
way. Every roll uses the same stage. What changes from roll to roll is
everything that happens on it: which dungeons open up and where, what they are
called and what lives in them, who in town matters and what they want, the
main quest, the side quests, the twist, the lore, the rumors.

Why not build the world new each roll:

- Map generation is the hardest part and the least important for "does this
  feel like a new adventure?" Players remember the story, the villain and the
  dungeon more than the shape of the coastline.
- A fixed stage lets every layer be tested in isolation. If a roll is bad, it
  is the content or the rules, not the map.
- Variety in the world comes later and cheaply: more stages (towns and
  overview maps drawn once, reused forever). A stage is a reusable asset like a
  monster or a fragment.

Growth path: **one stage → several stages (pick one per roll) → stages stitched
together → generated overview maps.** Nothing in this plan blocks any of those.

## What a roll produces

A roll outputs an **ordinary module**: a child module that `extends` the stage
module and adds or overrides records in the normal files (`dungeons.json`,
`adventures.json`, `npcs.json`, `lore.json`, `encounters.json`, `maps.json`). The
game plays it with no special runtime, and the editor can open it to see what
went wrong.

The generator is a pure function:

```ts
generateModule(stage, library, seed, generatorVersion) → ModuleRecords
```

Same inputs, same module. That gives two big wins:

- **Saves stay small.** A save stores the stage id, the seed and the generator
  version, and the module is regenerated on load.
- **Bugs are reproducible.** "Seed k3x9p is broken" is a complete bug report.

Changing the generator changes old rolls, so a save keeps the version it was
made with; old versions are kept until saves on them are retired (or the save
falls back to a stored copy of its module).

## Proof of concept scope

In scope:

| Part | What the roll does | Engine feature it uses |
|---|---|---|
| Premise | Theme, threat, history event | Fragments (history) |
| Dungeons | 1–2 generated dungeons placed on marked overview sites, named, themed, tiered | `dungeons.json`, map cell `dungeon`, `show_link_placard` |
| Bestiary | The threat's signature monster, minions and a boss, from the monster catalog | `monsters.json`, `encounters.json`, dungeon `difficulty` |
| Townsfolk | NPCs cast onto the town's placeholder townsfolk by role, with fragment intro, motive, secret and chatter | `npcs.json`, cell `npc`, `chatter_lines` |
| Main quest | 4–6 steps from a plot shape, mapped to existing step kinds | `adventures.json`, `main_quest`, step kinds |
| Side quests | 1–2 posted on the town notice board | `boards`, cell `board` |
| Lore | Linked lore in dungeon libraries/shrines and on town objects | dungeon `lore`, cell `lore` |
| Rumors | Fragment chatter that names the rolled places and threat | NPC chatter |
| Twist | One twist that fits the roll, delivered through dialog or lore | quest dialogs, lore |
| Opening | Module trailer text from the history and hook | `module.json` `trailer` |

Out of scope for the proof of concept: drawing or changing map terrain,
multiple towns, branching quests and faction choices, new step kinds, twists
that change mechanics mid-quest, and rolling at New Game time (phase 4).

## The stage (what Matt provides)

A stage is a normal module drawn the normal way: an overview map and a town,
linked, with a start position. **There is no markup.** The generator reads
what's there (see [Phase 1](rolled_module_phase1.md#1-reading-the-stage)):
dungeon entrances on the overview are places a rolled dungeon can go,
placeholder townsfolk are spots for the rolled cast (their sprite sets the
role), readable objects are spots for lore, and the notice board takes side
quests. Shopkeepers, animals and musicians are left as they are.

Plus stage settings in `module.json`: which fragment themes fit the stage, the
name culture, and per-theme profiles (which monsters, bosses, dungeon styles
and quest items fit).

The first stage is **Test Stage**: Willowbrook plus an overview with 4–6
dungeon entrances and 6–8 placeholder townsfolk.

## How a roll works (the layers)

Each layer picks from real assets and hands **entities** to the next. Text
comes last and only describes entities that already exist.

1. **Premise.** Pick a theme the stage allows. Pick a history event (fragment)
   and a threat type (villain-led, cult/faction, curse/creature).
2. **Places.** Pick 1–2 `dungeon_site` cells. For each, build a dungeon record
   (style, tier, size, levels) from the theme and the threat, and name it from
   the Names tab. The main one becomes `{place}`.
3. **Bestiary.** From the monster catalog, filtered by theme: the signature
   monster (`{monster}`/`{monsters}`), 2–4 minion types, and a boss for the
   bottom floor. Build the encounter pool from them.
4. **Cast.** Fill the town's NPC spots with NPC fragments of matching roles; give
   each a name, sprite (by role, from the Person sprites) and chatter. Pick the
   quest giver from the cast. `{villain}` is the boss or, for some plots, a
   townsperson. `{faction}` is rolled from Names.
5. **Plot.** Pick a plot shape that suits the premise and map its beats to
   quest steps (see below), pointed at real places, NPCs and encounters.
6. **Twist.** Pick a twist whose conditions the roll meets; attach it to the
   giver's end dialog, the boss, or a lore piece.
7. **Dressing.** Lore into dungeon `lore` lists and the town's lore spots (linked to
   the history first), rumors into chatter, side quests onto the board, the
   trailer text.

The Adventure Roll page (DM Mode → Simulations) is the text-only version of
this pipeline and becomes its preview: every layer shows up there before it
writes files.

## Tokens become roles

Today the sheet's tokens are free strings set per module. In a rolled module
each token is a **role** in the roll, filled from an entity:

| Token | Filled from |
|---|---|
| `{town}` | The stage town's name (fixed per stage) |
| `{place}` | The main rolled dungeon's name |
| `{monster}`, `{monsters}`, `{a_monster}` | The threat's signature monster (catalog name, singular/plural) — not "a monster" in general |
| `{villain}` | The boss or the villain NPC |
| `{faction}` | The rolled faction |
| `{item}` | The quest's MacGuffin — an item from the catalog tagged as a quest item |
| `{god}`, `{disaster}`, `{years}` | Premise values (from Names / small lists) |
| `{npc}` | Depends on the fragment: the history's past figure, the quest giver, or whoever a rumor is about |
| `{hero}` | The party leader |

Most existing fragments keep working; only the meaning of the tokens gets
sharper. Likely additions later: `{boss}`, `{place2}` (a second dungeon),
`{giver}`.

## Plot beats become quest steps

A plot's Beats column is free text today. To build quests, each beat needs a
**beat type** that maps to an existing step kind. Proposed controlled list for
the sheet:

| Beat type | Step kind | Filled with |
|---|---|---|
| Meet | `meet` | A cast NPC (often the giver or a witness) |
| Learn | `meet` or `read_lore` trigger | An NPC who knows, or a lore piece |
| Travel | `discover` | The dungeon site's entrance cell |
| Delve | `reach` | A floor of the main dungeon |
| Fight | `kill` | An encounter from the bestiary |
| Clear | `clear_dungeon` | The main dungeon |
| Retrieve | `retrieve` | The MacGuffin, placed on the bottom floor |
| Rescue | `reach` + dungeon `prisoner_npc` | A cast NPC as the prisoner |
| Return | `return_to_giver` | The quest giver |

The Beats column would then read like `Meet > Learn > Travel > Delve > Rescue >
Return`, with the flavor (the beat's name in the quest log) coming from a short
per-beat text. This is a sheet change and should happen before the Plot tab
grows much.

## Content the proof of concept needs

| Library | Minimum for one theme | Notes |
|---|---|---|
| History events | 6 | Each with an event type |
| Plot shapes | 4 | With typed beats |
| Twists | 4 | "Can fire when" written in the exact plot and event names |
| NPC types | 8 roles | Roles match the roles the stage reader reads from sprites |
| Lore | 2 per event type | `ties_to` = event type |
| Places | 6 dungeon rooms, 2 town, 2 road | |
| Rumors | 8 | |
| Names | 10 people, 6 places, 3 factions | One culture |
| Monsters | ~8 tagged with the theme across tiers, 1–2 boss-capable | Catalog change: see open questions |
| Quest items | 3–4 MacGuffins | Tagged so the generator can find them |

Pick one theme (Deep Ones fits Varnfell) and fill it to these counts before
widening to more themes. The coverage panel on Adventure Roll measures this.

## Build phases

| Phase | Delivers | Done when |
|---|---|---|
| 0 | Adventure Roll text preview + coverage | Done (Dec 2026) |
| 1 ([details](rolled_module_phase1.md)) | Stage reader (no markup); the roll produces entities (dungeon sites, monster ids, casting, typed beats) and the preview shows them | A roll on the real stage shows which site gets which dungeon, which monsters, who stands where, and the quest steps — all real ids |
| 2 | `generateModule` writes a child module (DM Mode → Generate) with dungeons, entrances, cast NPCs and the main quest | A generated module plays start to finish: talk to the giver, travel, delve, win, turn in |
| 3 | Side quests on the board, lore placement, rumors, twist, trailer; coverage counts per layer | 10 rolls in a row play without errors, and a tester finds 3 rolls feel like different adventures |
| 4 | Roll at New Game: "New rolled adventure" picks a seed, the save stores seed + version, the module regenerates on load | Works in the itch.io build and on mobile |
| Later | More stages; then stitched or generated overview maps | |

## Open questions

1. **Monster themes.** The catalog's `theme` is one of undead/devil/elemental/
   humanoid/cryptid/magical; the fragment themes are Deep Ones, Dwarven,
   Undead… Either add a `fragment_themes` list to monsters, or keep a mapping
   from fragment theme to monster themes in the stage settings. The first is
   more work up front but easier for writers to reason about.
2. **Boss monsters.** Dungeon tiers place `boss` monsters only where placed by
   hand. The bottom floor needs a placed boss fight (a `kill` step with
   positions, or a new dungeon field).
3. **Where the generated module lives in phase 2.** Written to disk as a
   normal module folder (easy to inspect, needs the dev server), or kept in the
   browser only. Disk first is the recommendation.
4. **Villain as a person.** Some plots want the villain to be a townsperson
   (the twist "the quest giver is the villain"). That needs an NPC who can
   turn hostile, or the twist stays text-only in the proof of concept.
5. **How much the stage dictates.** Should a stage say which plots fit it
   (a coastal stage might rule out "Delving"), or does theme filtering cover it?
