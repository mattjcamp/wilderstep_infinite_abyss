# Wilderstep: Infinite Abyss — Dungeon Master's Manual

<p align="center">
  <img src="assets/cover_art_transparent.png" alt="A party of adventurers — wizard, dwarf, ranger, and young archer — on the shore beneath a distant keep" width="720">
</p>

Wilderstep: Infinite Abyss is not just a game — it is a platform for building your own adventures. Where the [Player's Manual](manual.pdf) teaches you how to *play* Wilderstep, this manual teaches you how to *make* it: to design worlds, populate them with monsters and treasure, weave quests through their towns and dungeons, and hand the result to other players. This is the Dungeon Master's craft.

This manual is a living document. Right now it is deliberately sparse — the bones of a guide that will grow as the toolset matures and as we learn what authors most need explained. Expect it to fill in over time.

---

**Contents**

- [Introduction](#introduction)
  - [What You Can Build](#what-you-can-build)
  - [How This Manual Is Organized](#how-this-manual-is-organized)
- [Getting Started](#getting-started)
  - [Entering Dungeon Master Mode](#entering-dungeon-master-mode)
  - [Modules: How Content Is Organized](#modules-how-content-is-organized)
  - [Inheritance: Building on the Default Module](#inheritance-building-on-the-default-module)
  - [The Building Blocks of an Adventure](#the-building-blocks-of-an-adventure)
  - [Quest Steps at a Glance](#quest-steps-at-a-glance)
  - [Dungeons: Generated or Hand-Painted](#dungeons-generated-or-hand-painted)
  - [The Author's Loop: Edit, Save, Test](#the-authors-loop-edit-save-test)
  - [Where to Go Next](#where-to-go-next)

---

## Introduction

Every adventure in Wilderstep is data. The monsters you fight, the maps you walk, the shops you barter in, the quests you chase, the very races and classes your heroes belong to — all of it lives in plain, editable records rather than being baked into the game's code. Dungeon Master mode is the toolset that lets you create and shape that data. If you have ever wanted to run players through a dungeon of your own design, this is where you do it.

You do not start from a blank page. Wilderstep ships with a complete, playable baseline — the **Default module** — containing a full catalog of races, classes, spells, items, monsters, and the rules that tie them together. Your adventure builds *on top of* that baseline: you inherit everything Default provides, then add, change, or replace only the pieces that make your story your own. A new author can have a working adventure in minutes, because the hard parts already exist.

### What You Can Build

An adventure in Wilderstep is assembled from a handful of content types, each of which you can author:

- **Maps** — the overworld, towns, building interiors, and battle arenas players explore tile by tile.
- **Dungeons** — multi-floor dungeons the game generates from a recipe you write, laid out fresh for every playthrough.
- **Monsters** — the creatures that inhabit your world, with their stats, abilities, and on-hit effects.
- **Encounters** — curated groups of monsters that appear as a single fight, whether triggered by a quest or rolled at random while exploring.
- **Quests** — the threads that give players purpose: objectives, steps, and the rewards for completing them, including the **main quest** that ends your story.
- **NPCs and dialog** — the people who populate your towns and give the world its voice.
- **Lore** — the histories, letters, and legends players can read in your world, collected in their journal.
- **Items, shops, and treasure** — the gear players find, buy, and loot.
- **The rules themselves** — races, classes, spells, abilities, and effects, all of which you can tune or extend.

You don't have to touch all of these to make something worth playing. A satisfying first adventure might be nothing more than a new town, a dungeon beneath it, a monster or two, and a quest to tie them together — everything else inherited, unchanged, from Default.

### How This Manual Is Organized

The rest of this manual is, for now, a single **Getting Started** chapter that orients you in the toolset and the core concepts you'll rely on no matter what you build. As the manual grows, it will branch into focused guides — designing maps, balancing encounters, structuring quests, and publishing for others — each going deeper than this overview can. Until then, treat Getting Started as your map of the territory.

---

## Getting Started

Wilderstep's authoring toolset is built around one central idea: you assemble an adventure as a **module** that inherits from a shared baseline and overrides only what it needs. Understand that idea and the rest of the toolset falls into place. This chapter walks you from signing in, through the module and inheritance model, to the loop of editing, saving, and testing your work.

### Entering Dungeon Master Mode

Dungeon Master mode is unlocked by signing in to your account. Once signed in, the **Editor** becomes available from the landing page — this is Wilderstep's game development kit, where every piece of authorable content can be browsed and changed. The Editor is the home base for everything in this manual.

If you have only ever played Wilderstep, the Editor will feel like looking behind the curtain: the same races, classes, monsters, and maps you met as a player are all here as editable records, laid out in browsable tables you can sort, filter, and open.

### Modules: How Content Is Organized

A **module** is a self-contained adventure — a named bundle of all the content types listed above. The game's play menu lists the modules a player can choose from; each one is a separate world to step into.

There are a few flavors of module, distinguished by their role:

- **Core** — the **Default module**. It holds the canonical record set every other module builds on. It is editable but is hidden from the play menu; you don't play Default directly, you play something built from it.
- **Playable** — a runnable adventure, shown in the play menu. This is what you are usually making.
- **Library** — an importable collection of reusable content (a pack of maps, a set of NPCs) that other modules can pull records from on demand, without inheriting the whole thing.

Every module declares its own identity and its relationships to others. The two relationships that matter most are **`extends`** — the single parent module it inherits from — and **`uses`** — an optional palette of library modules it can import individual records from.

### Inheritance: Building on the Default Module

This is the most important concept in the toolset, so it's worth getting right.

When your module `extends` Default, it does **not** copy Default's content. Instead, at the moment a player loads your adventure, the game layers your module's records on top of Default's, **matching by record id**:

- A record id that exists only in Default is **inherited** — your module uses Default's version as-is.
- A record id your module also defines **overrides** the inherited one — your version wins, completely.
- A record id that exists only in your module is **new** — it's added to the world.

The practical payoff is that you only ever author the *difference* between your adventure and the baseline. Want the Default goblin, but tougher? Override just the goblin. Want a brand-new boss? Add it as a new record. Everything you don't touch — hundreds of items, dozens of monsters, every spell and class — comes along for free, and stays current with the baseline.

The Editor surfaces this provenance directly: as you browse a content type, each record is badged as **inherited**, **overridden**, or **new**, so you always know whether you're looking at the baseline, your change to it, or something only you have. Editing an inherited record turns it into an override (a copy-on-write you own); reverting an override drops your copy and falls back to the inherited version.

A consequence worth internalizing early: because inheritance is resolved live at load time, your adventure tracks the parent. If the baseline changes, the inherited parts of your adventure change with it. That is usually exactly what you want — but if you ever need an adventure that is frozen and immune to baseline changes, the move is to override (own a copy of) every record it depends on, so nothing is left inherited.

### The Building Blocks of an Adventure

Each content type is browsed and edited the same way — a table of records you can open and modify — but each plays a distinct role in an adventure:

- **Maps** are the stage. The overworld is the open world players cross; towns and interiors are the places they visit; arenas are the boards fights play out on. Maps reference the other content types — a town's shop points at items, a dungeon entrance points at a dungeon. A road or entrance can show a **placard** before the party travels, naming the destination and flagging whether it's explored, quest-relevant, or (for dungeons) already cleared.
- **Dungeons** are recipes rather than drawings: a style, a difficulty, a size, a list of floors, and loot settings. The game builds the actual halls when a party first walks in. See [Dungeons: Generated or Hand-Painted](#dungeons-generated-or-hand-painted).
- **Monsters** are individual creatures: hit points, armor, attacks, and special traits like regeneration, resistances, or on-hit effects (the kind of thing that lets a creature swallow a hero whole).
- **Encounters** bundle monsters into a fight. An encounter has a roster, a difficulty, and an *area* that determines which random-spawn pool it belongs to (dungeon, overworld, and so on). Encounters are used two ways: pinned to a quest step by id, or rolled at random from their area pool as players explore.
- **Quests** give the adventure shape. A quest is a set of steps — defeat a named encounter, recover an item, reach a place, meet a person, clear dungeons — that players can usually complete in any order. A step can pay out immediately (an item, or a tile change such as a new bridge), while the quest's own experience, gold, and items arrive when the last step is done. Either one can also **send the party somewhere**: a Travel reward moves them to a chosen spot on any map — the way to reach a hidden place that no road or door leads to (give that place a way back out). By default a finished quest turns itself in on the spot; set **Return to giver** to make the party walk back for the reward. Flag one quest per module as the **main quest**: it's pinned atop the player's quest log, and completing it plays a celebration with a recap of the whole adventure before the player carries on exploring. See [Quest Steps at a Glance](#quest-steps-at-a-glance).
- **NPCs and dialog** make the world feel inhabited: the townsfolk who hand out quests, sell goods, or simply have something to say.
- **Lore** is your world's written history: a titled set of paragraphs with tags such as *History* or *Legends*. Place it on a map cell (a bookshelf, plaque, or gravestone the party walks into) or give it to an item such as a book (read with Use from the Party screen). The first read pays experience (25 by default, set per record) and adds the entry to the player's **Journal** (`J`), where the tags become filters.
- **Items** are everything players wield, wear, drink, and carry — and the stock that fills your shops and the loot that fills your chests. A shop (a **counter**) lists its stock as item ids, and repeating an id stocks more of it: four Leather and two Plate seeds that mix. Each shop then keeps its own stock for the rest of the playthrough, so what players buy is gone and what they sell stays on the counter.
- **Races, classes, spells, abilities, and effects** are the rules layer. Most adventures inherit these unchanged, but they're fully yours to retune or expand when your story calls for a new kind of hero or a new kind of magic.

You will rarely build all of these at once. A good first adventure leans heavily on what's inherited and adds just enough new content — a place, a foe, and a reason to go there — to feel like its own world.

Players also earn a little experience simply for exploring: the first time they enter each map, the first time they talk to each person, and (much more) for clearing a generated dungeon. The module sets the amounts (`exploration_xp` in the module's settings), and any single map, person, or dungeon can override its own reward — or set it to `0` to turn it off.

### Quest Steps at a Glance

Each step has a **kind** that decides what completes it:

| Kind | Completes when… | You set |
|---|---|---|
| **kill** | The party defeats the named encounter the given number of times. The game places the foes for you, at cells you choose or at random. | Encounter, count, location, optional positions |
| **retrieve** | The party picks up a quest item the game places on a specific cell. | Item, map, cell |
| **discover** | The party steps onto a specific cell. Nothing marks it, so players must explore to find it. | Map, cell |
| **meet** | The party talks to a particular person, on any map. They can say a special line when it happens. | Person, optional line |
| **reach** | The party arrives on a dungeon floor. Leave the floor blank and one step becomes "reach floor 1, 2, 3…" for every floor of that dungeon, which is handy for spelunking quests. | Dungeon, optional floor |
| **clear_dungeon** | The party clears **any** generated dungeon (every foe on every floor) after accepting the quest. Hand-painted maps don't count. | How many dungeons |

Accepted quests make their targets glow gold in the world, and their destinations get the gold quest treatment on place placards, so players are never left guessing where to go.

### Dungeons: Generated or Hand-Painted

You can build a dungeon two ways.

**Generated dungeons** are written as a recipe in the Dungeons editor: a visual style, a difficulty and size, how many torches and locked doors to scatter, a list of floors (each with a name and depth), and loot settings that choose which chest item appears and how often. Place the dungeon's entrance on a map, and the first time a party walks in, the game lays out every floor and populates it from your **dungeon-area encounters**. Each entrance gets its own layout, fixed for the rest of that playthrough, and the dungeon remembers what the party did inside: explored floors, defeated foes, sprung traps, and opened chests. A new playthrough rolls new halls from the same recipe. When the party defeats every foe on every floor, the dungeon counts as **cleared**: it pays a one-time experience bonus (the dungeon's own `clear_xp`, or the module amount), marks its entrance placard **✓ Cleared**, and credits any `clear_dungeon` quest steps. A map can bring its dungeons back: set **dungeon respawn (days)** in the map's properties, and any generated dungeon whose entrance is on that map is **reclaimed** by monsters that many in-game days after the party clears it. Its placard then shows **⟳ Reclaimed**, and the next visit rolls a brand-new dungeon (new halls, foes and loot) whose clear bonus can be earned again. Leave it blank and cleared dungeons stay cleared.

**Hand-painted dungeons** are ordinary maps you draw tile by tile, for set pieces that need an exact layout. The **Generate Dungeon Maps** tool in the Maps editor gives you a head start: it runs the generator once and saves each floor as a regular, editable map with the stairs between floors and the encounters already wired (you connect the entrance and the bottom floor's stairs yourself), so you can polish it by hand. Remember that hand-painted maps are maps, not generated dungeons, so they don't count toward `clear_dungeon` steps or the clear bonus.

### The Author's Loop: Edit, Save, Test

Authoring in Wilderstep is iterative. The rhythm looks like this:

1. **Edit.** Open a content type in the Editor and make a change — add a monster, place it in an encounter, write a quest step that hunts it. Your unsaved changes are kept in the browser, and two buttons appear at the top of the left toolbar: **Save** and **Discard**. They cover everything you've changed in the module, on every screen.
2. **Save.** Press Save to write the changes to your module, which is what the game plays. Press Discard to go back to the last save.
3. **Test.** Play your adventure to see the change in context. The Editor includes tools for trying out battles and dungeons in isolation, so you can check an encounter's balance or a map's flow without replaying your whole adventure to reach it. To preview the main-quest ending against your current save, open the play screen with `?finale` added to its address.

Then you go back to step one. Most of building an adventure is small loops like this: a change, a playtest, a tweak.

### Where to Go Next

For now, the best next step is to open the Editor and explore. Browse the Monsters table to see how a creature is defined; open an Encounter to see how monsters are grouped into a fight; trace a Quest from its first step to its reward. Seeing how the Default module is built is the fastest way to learn how to build your own — every adventure that ships with Wilderstep is made of exactly the same parts you have in front of you.

As this manual grows, this is where the deeper guides will live: designing maps, tuning encounters, scripting quests, and sharing finished adventures with other players. Until then — welcome behind the curtain. The world is yours to make.
