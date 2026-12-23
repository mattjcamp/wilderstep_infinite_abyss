# World Grammar — Notes and Ideas

Status: **brainstorm / learning notes**, Dec 2026. Not a build plan yet — the
story board (below) is the likely first build. This is
where the "roll an entire world" idea is being worked out. Related:
[rolled_module_plan.md](rolled_module_plan.md) (an earlier, narrower plan,
on hold while this settles).

## The core idea

The world designer and a world roller need **two different languages**.

- The **world designer** describes *things*: this map, this cell, this NPC
  with this id, this quest step. That's the module format we have, and it
  stays exactly as it is.
- A **world roller** has to describe *kinds of things and how they fit*:
  "a walled farm town near a haunted ruin, whose shrine lost a relic that kept
  the dead asleep."

The second language **compiles to the first**. Its output is an ordinary
module, so the core game, the editor and saves are unchanged. The new
architecture lives entirely above the module format.

The "1000 bowls of oatmeal" problem — generated content that's endlessly
different and all the same — is solved by never rolling a story whole:
**rules build situations, and stories are found in them.** Many writers
contributing small rules and fragments multiply each other.

## The representation: a world graph

Before maps or text, a world is a graph.

### Nodes

One type from a small closed set, plus tags from one shared vocabulary.

| Group | Types |
|---|---|
| Places | `Region`, `Settlement`, `Site` (dungeon, ruin, lair), `Landmark` (inn, shrine, graveyard) |
| Agents | `Person`, `Faction`, `Creature` (a monster group), `Power` (a god, a curse, an ancient thing) |
| Things | `Item`, `Secret`, `Event` (something that happened in the past) |

### Edges

Typed relations. Almost everything that makes an adventure hang together is an
edge.

| Kind | Relations (starting set) |
|---|---|
| Space | `in`, `near`, `far`, `leads_to` |
| Possession | `holds`, `hides`, `guards`, `took_from` |
| Social | `member_of`, `leads`, `serves`, `worships`, `rival_of`, `owes`, `cares_for`, `captive_of`, `fled` |
| Mind | `wants`, `knows`, `fears` |
| Cause | `caused`, `because_of`, `watches` (keeps something in check) |

### The shared vocabulary

One controlled set of tags used by **every** asset: themes, terrains, roles,
site types, event types, tones. Today each library has its own (monster
`theme`, fragment `theme`, sprite names, map tags). Unifying these is the most
important step, because everything else is pieces that speak it.

## The grammar: rules that rewrite the graph

A rule matches a pattern in the graph and adds to it. Each has a weight, theme
tags and a cost (against a size budget). Notation used in these notes:

```
rule sealed_evil                 # a premise rule
  themes: Any
  match:  S: Settlement
  add:    D: Site [sealed]   near S
          P: Power [ancient]  in D
          F: Faction          in S
          E: Event [Sealing]  F caused E,  E hides P
          K: Person [Elder]   in S,  K knows (way into D)
  text:   history[Sealing]

rule cult_wants_it
  match:  P: Power,  D: Site,  P in D
  add:    C: Faction [cult],  C wants P
          M: Person in S,  M member_of C [secret]

rule captive_taken
  match:  C: Faction,  D: Site,  C wants (something in D)
  add:    V: Person,  V captive_of C,  V in D
          G: Person in S,  G cares_for V
```

### Quests are matches on tensions

Quests aren't chosen first. A quest rule matches a **tension** that already
exists in the graph — someone wants what another holds, someone was taken, a
secret, a threat near a town:

```
quest rescue
  match:  V captive_of X,  V in D,  G cares_for V,  G in S
  steps:  meet G > travel D > delve D > free V > return G
  giver:  G
```

A Rescue only exists in a world where someone was taken, by someone, for a
reason that leads back to the premise.

### Text is attached to rules and relations

Fragments become text **for a node or relation** in a theme. Tokens stop being
global strings and become **roles in the rule** that produced them:
`{captive}`, `{captive.his}`, `{cult}`, `{site}`. This is why free-text tokens
like `{monster}` felt wrong: in a world, the monster is a specific node.

## The generation algorithm (sketch)

1. **Axiom** — seed, theme, size budget (e.g. 1 region, 1–2 settlements,
   3–5 sites, a main quest and 2–3 side quests).
2. **Premise** — apply one premise rule: the core conflict.
3. **Expand** — repeatedly pick a weighted rule whose pattern matches and
   apply it until the budget is met. Match conditions keep it consistent.
4. **Extract quests** — match quest rules; the main quest must involve the
   premise's Power or Faction, side quests come from other tensions.
5. **Validate** — every step points at real nodes; keys before locks (the
   dependency graph has no cycles); difficulty rises with distance. Reroll or
   backtrack on failure.
6. **Embed in space** — assign places to hand-made pieces and generators
   (towns, set pieces, the dungeon generator, an overview). Graph distance
   decides placement.
7. **Populate** — creatures, NPC records with sprites by role, items, all
   chosen from catalogs by vocabulary tags.
8. **Render text** — fragments by node type, tags and relation; tokens bound
   to rule roles.
9. **Compile** — write an ordinary module.
10. **Verify** — an abstract solver walks the main quest from the start.

Steps 1–5 and 8 need no maps, so the grammar can be tested as text before any
spatial work.

### Story first or world first

- **World first:** generate a world, find stories in it. Varied, but stories
  can feel bolted on.
- **Story first:** roll a premise, build the world it needs. The world exists
  *because of* the story, which is what makes hand-written modules feel good.
- **Mixed:** premise sets the character, world is assembled to fit, side
  content is found in what got built.

Leaning story-first (the algorithm above), not decided.

## Who writes what

| Contributor | Writes | Volume |
|---|---|---|
| Writers (sheet) | Fragments: text for a node or relation in a theme | Many, easy |
| Designers | Rules: structure. One good rule multiplies every other rule | Fewer, skilled |
| Matt | Pieces: towns, set pieces, dungeon settings, monsters — tagged in the shared vocabulary | Ongoing |

An open question is how big a hand-made piece is: whole maps, small set pieces
stitched together (a ruined chapel, a dock, a crossroads shrine), or tiles.
Set pieces are probably the sweet spot.

## Grammar as an analysis tool first

The same graph can be **derived from a hand-made module**. That makes the
grammar useful before it generates anything:

1. Author a module the normal way with the world designer.
2. Derive its graph. Much of it comes for free from existing data: maps and
   links, dungeon entrances, NPCs and where they stand, quest steps and their
   targets, encounters, spawns, quest items, where lore is placed.
3. Annotate what lives only in prose — *who worships whom, who caused what,
   who's hiding something* — in a small per-module `story.json` that refers to
   existing records by id and can name nodes that don't exist yet:

   ```json
   { "nodes": [{ "id": "guild_of_sorcerers", "type": "Faction", "unbuilt": true }],
     "edges": [{ "from": "guild_of_sorcerers", "rel": "caused", "to": "theft_of_skull" },
               { "from": "npc:bjorn", "rel": "served", "to": "faction:orc_kingdom" }] }
   ```

4. Run **story checks** and patch the holes:
   - The main quest shares no nodes with another quest line
   - A secret or relation no quest uses (an unused hook)
   - An unbuilt node that an event or quest depends on
   - An NPC with no edges
   - Lore that describes nothing in the graph, or a key fact no lore describes

This also grows the language **from the bottom up**: every relation needed to
annotate a real module goes into the vocabulary, and patterns that repeat
across modules (stolen relic → curse; turncoat held captive) become the first
rules — drawn from content that works, not invented in the abstract.

## Worked example: The Crystal Skull as a graph

Built from the module's actual data (quests, NPCs, maps, lore, dungeons).
`[unbuilt]` marks things mentioned only in text.

```
# ── Places ────────────────────────────────────────────
R   Region      "the Willowbrook lands"            [farmland, hills, haunted]
C   Site        "Destroyed Caravan"   in R         [battlefield, start]
W   Settlement  "Willowbrook"         in R         [farm_town, walled]
I   Landmark    "the Inn"             in W
SH  Landmark    "Deep Ones Shrine"    in W         [temple]
GY  Landmark    "the graveyard"       in W         [haunted]
T   Site        "Orc King's Tower"    in R  far    [fortress, 3 floors]
D   Site        "the Dungeon"         in R  east   [ruin, 2 floors]
G1  Site        "Hidden Grotto"       in R         [cavern, generated]
G2  Site        "Stone Halls"         in R         [dungeon, generated]

# ── Agents ────────────────────────────────────────────
P   Party                              from C
OK  Person      "the Orc King"        in T         [villain, boss]
OF  Faction     "the Orc Kingdom"     in T,  OK leads OF
V   Person      "the Voice"           in T,  V member_of OF   [herald]
DO  Power       "the Deep Ones"                    [gods, water, stone]
SO  Faction     "Guild of Sorcerers"               [unbuilt]
UD  Creature    "the restless dead"   in R, in GY  [undead]
GB  Creature    "goblins & orcs"      near T,  GB member_of OF
GA  Person      "Gareth"              in W,  GA worships DO   [quest giver]
EA  Person      "Earnest"             in W,  EA worships DO   [quest giver]
OL  Person      "the Old Lady"        in R               [quest giver]
CY  Person      "Cybil"               in SH, CY serves DO      [healer, secret]
TR  Person      "the Traveler"        in C               [survivor, dying]
CE  Person      "Cercie"              in W               [dreamer]
FR  Person      "Frida"               in I,  FR fled OF
BJ  Person      "Bjorn"               in I,  BJ served OF;  captive_in G2

# ── Things ────────────────────────────────────────────
SK  Item        "the Crystal Skull"   in D (floor 2)       [relic]
E1  Event       "the caravan massacre"   OF caused E1, E1 at C, P survivor_of E1
E2  Event       "the theft of the Skull" SO caused E2, E2 took SK from SH
E3  Event       "the Orc King's rise"    OK caused E3
S1  Secret      "Cybil's pact"           CY made_pact_with DO, CY hides S1

# ── Causal edges ──────────────────────────────────────
SK watches UD          # while the Skull is in the shrine, the dead sleep
E2 caused (UD rises)   # stolen Skull → the dead walk
OF wants (W destroyed) # raids from the hills; why Willowbrook has walls

# ── Lore attached to graph facts ──────────────────────
lore "Caravan Master's Ledger"  tells E1
lore "The Watcher in Crystal"   tells (SK watches UD)
lore "Hymns to the Deep Ones"   tells DO
lore "Chronicle of Willowbrook" tells W, OF wants W
lore "The Orc King's Rise"      tells E3, V
```

### Its quests as matches

```
quest avengers [main]        match: P survivor_of E1, OF caused E1, OK leads OF
  starts: P leaves C
  steps:  reach W > enter T > kill OK

quest the_crystal_skull      match: SK took_from SH, UD rises because SK, GA worships DO
  giver: GA
  steps:  retrieve SK in D > (return GA)

quest the_wandering_corpse   match: UD in GY, EA in W
  giver: EA
  steps:  kill UD ×2 in W > kill UD at GY

quest bats_in_the_inn        match: Creature in I            board: W
quest the_north_grotto       match: G1 dangerous to W        board: W
quest clear_the_dungeon      match: Sites near W, OL in R    giver: OL
```

### A derivation that could have rolled it

```
premise    massacre_survivors   → C, P, E1, OF, OK, TR          (Orc Wars theme)
expand     villain_fortress     → T, V, GB                      (match: Faction OF)
expand     frontier_town        → W, I, SH, GY                  (match: Region R)
expand     stolen_relic         → SK, E2, SO, D                 (match: Power DO, Landmark SH)
expand     relic_holds_curse    → UD, (SK watches UD)           (match: Item SK [relic])
expand     shrine_keeper_secret → CY, S1                        (match: Landmark SH [temple])
expand     refugee_from_villain → FR                            (match: Faction OF, Landmark I)
expand     turncoat_captive     → BJ in G2                      (match: Faction OF, Site G2)
quests     revenge(OF) [main], recover_relic(SK), lay_dead(UD), board ×2, clear_sites
```

### What the graph shows

1. **Two stories that never touch.** The main quest (Orc King, revenge) and
   the Skull plot (Deep Ones, undead) share only Willowbrook. One edge would
   join them — e.g. `OF hired SO`: the Orc King paid the Guild to steal the
   Skull and weaken the town, so the dead walking is part of his war.
2. **Unbuilt nodes.** The Guild of Sorcerers caused the central event but has
   no place, person or encounter.
3. **Unused hooks.** Cybil's pact; Bjorn, who served the Orc King and is held
   captive in the Stone Halls; Frida, who fled him. Each is a quest waiting:
   free Bjorn and learn the Tower's weakness; expose Cybil.
4. **Edgeless people.** Cercie and the Old Lady connect to nothing — fine for
   flavor, but exactly what oatmeal looks like.
5. **Lore already attaches to facts.** Each book tells a node or an edge, the
   same relationship fragments would have.

## The story board: a visual tool (intermediate step)

The graph is easier to grasp as a picture than as notation or as a list of
records. Drawn as a **corkboard** — cards for people, places, things and
events, labeled strings between them — The Crystal Skull's structure is
readable at a glance (see *What the board showed* below). That suggests a tool,
and probably the next real step: valuable on its own, long before anything is
rolled.

### Why it matters

- **The content bottleneck.** Designing NPCs, items and lore one at a time, in
  isolation, is slow and produces disconnected content. A board shows what a
  new piece connects to and turns content work into specific, small tasks.
- **Different people, different views.** Writers don't need the notation; they
  need a situation. Designers need the bird's-eye view. The generator needs the
  data. One board serves all three.
- **Possibly a product of its own.** A "writing helper" for anyone building
  stories with many moving parts (RPG modules, tabletop campaigns, interactive
  fiction). For Wilderstep, it's the answer to the content bottleneck.

### Three modes, one canvas

1. **Story board — one real module.** Cards derived automatically from game data
   (maps, NPCs, quests, items, encounters, lore placement). Strings that live
   only in prose (*worships*, *hired*, *fled*) and placeholder cards (the Guild)
   are drawn by hand and saved to the module's `story.json`. Story checks show
   on the board: dashed strings for unused hooks, loose cards with fewer than
   two strings, clusters that never touch. Fixing a hole = drawing a string.
2. **Rule board.** A rule is just two small boards side by side — **Looks for**
   and **Adds** — with the text form updating live beside it and editable in
   either direction:

   ```
   rule stolen_relic
     match:  S: Landmark [temple],  P: Power,  S honors P
     add:    R: Item [relic] took_from S,  T: Faction [thieves] caused (theft)
   ```

   Nobody has to write the notation; it's another view of the same data, good
   for diffs, search and git.
3. **Make rule from a selection.** Select cards on a real module's board
   (Shrine, Deep Ones, Crystal Skull, the theft, the Guild), choose *Make rule*:
   names become roles ("the Crystal Skull" → `R: Item [relic]`), the tool
   proposes what to look for and what to add, and opens it on the rule board.
   **Authoring by example** — build concrete stories the usual way and lift
   reusable patterns out of them.

### Suggest mode

The same rules that would roll a world can run against a hand-made module and
**propose connections** — *mixed-initiative design*: the designer decides, the
system offers moves. Suggestions appear as ghosted strings to accept, edit or
dismiss. No LLM: a suggestion is a rule whose pattern matches.

On The Crystal Skull, for example:

| Rule | Matches | Suggestion |
|---|---|---|
| informant | Bjorn served the Orc King; Bjorn is a captive | Freeing Bjorn reveals a way into the Tower — a side quest that feeds the main quest |
| betrayal | Cybil has a secret pact; the Deep Ones are a Power | Cybil let the Skull be taken |
| unbuilt agent | The Guild caused the theft; the Guild has no place | Give the Guild a site — the Dungeon holding the Skull is a candidate |
| witness | Frida fled the Orc King; Frida is at the inn | Frida carries a rumor about the Tower's weakness |
| missing link | Two clusters share only one card | The Orc King hired the Guild to steal the Skull |

**Ranking** keeps it from becoming noise: first suggestions that join
disconnected clusters, then ones that use unused hooks, then flavor. A few at a
time.

### Writing prompts from strings

Accepting a suggestion (or drawing any string) creates a small, concrete
writing task with its context attached — work that can be handed to paid
writers:

> *Bjorn, a half-elf musician who once played for the Orc King, has just been
> freed from a cell in the Stone Halls. Write what he tells the party about the
> Tower.*

The tokens are added afterward, by the tool. Writers write for a moment; the
system knows which relation the moment came from. Whether a rule's text lives
*on* the rule (each card and string in the Adds panel carrying its fragments)
is an open question, but it would tie designers, writers and the generator to
the same board.

### Architecture sketch

- **Source of truth:** data files — `story.json` per module, rule files in a
  grammar library. Never the picture. The canvas and the text are both editors
  of the data.
- **Canvas:** a node-graph library inside the existing DM Mode editor (React
  Flow is the usual choice for React/Next.js: drag, connect, zoom), with an
  automatic-layout library so boards don't need arranging by hand. Large boards
  need grouping and filtering (by story thread, by place, by quest).
- **Text view:** generated from the data, parsed back on edit.
- **Checks and suggestions:** pure functions over the graph, like the stage
  reader and Adventure Roll.

### Build path (each step useful on its own)

1. **Read-only story board** for one module, derived from game data — shows how
   much structure comes for free. **Built (Dec 2026):** DM Mode → Story →
   Story Board (`web/src/story/derive.ts`, `layout.ts`,
   `web/src/editor/StoryBoard.tsx`). Cards are grouped into bands by story
   thread (quests that share people, places or things), main story first, then
   "Not in any story". Checks: threads that never touch the main story,
   characters in no quest, unused hooks (e.g. a dungeon prisoner no quest
   leads to), quests with no way to start, quest places that can't be reached,
   missing records. Toggles add where-things-are strings and background cards.
2. **Draw strings and placeholder cards**, saved to `story.json`; live story
   checks. **Built (Dec 2026):** add cards (person, faction, power, event,
   secret…), draw strings from the selected card (pick the other card on the
   board or from a list, any relation text with suggestions), edit/delete drawn
   ones; draft in the browser → Publish / Download `story.json` (see
   `docs/data_dictionary/story.md`). Threads and checks recompute as you draw;
   drawn cards a story depends on are flagged as unbuilt.
   **Make it real (Dec 2026):** a drawn person, item, lore piece, creature,
   dungeon or place becomes its game record (NPC, quest item, lore,
   encounter, dungeon, blank map) in the module's draft; its strings move
   to the real card and `story.json` pins it on the board. Events,
   secrets, factions and powers are built by whatever *tells of* them.
3. **Writing prompts** from strings and cards. **Built (Dec 2026):** the
   selected card's panel lists a prompt for each drawn string on it, each
   drawn card nothing in the game tells of yet, and each character in no
   quest — one task sentence, where the text goes (a dialog, lore, a quest
   or encounter description), a length, and context for every card
   involved. A string on a drawn card (an event, a secret) is written into
   whatever tells of that card; untold, it folds into the card's prompt.
   Prompts the writing already covers (the mention scan) or that are
   marked written show as done. **Export writing prompts** downloads the
   open ones as a Markdown brief for writers (`web/src/story/prompts.ts`,
   `web/src/editor/StoryPrompts.tsx`). Not yet: text coming back into the
   game automatically.
4. **Rule board** with the live text view. **Built (Dec 2026):** DM Mode →
   Story → Story Recipes (was the Rule Board). A rule is a story pattern (the Ideas
   patterns): **Looks for** shows the starting role and its "fits when"
   checks; **Adds** draws every role as a card and the pattern's strings as
   arrows. Edit roles (rename, kinds, form question, start, remove), checks
   and strings on the boards, or edit the text view — the Patterns tab's
   own cells, read with the importer's parser so warnings match the
   import. A live "fits on this module" list shows which cards would get
   the rule as an Idea. The spreadsheet stays the source of truth: edits
   are a working copy in the browser, and **Copy sheet row** gives the
   line to paste into the Patterns tab before `npm run import-fragments`
   (`web/src/story/rules.ts`, `web/src/editor/RuleBoard.tsx`).
   **Source of truth moved (Dec 2026):** Story Situations (this screen)
   now own `patterns.json`: working copies are mirrored into the
   module's `patterns` draft and **Publish** writes the file
   (`web/src/story/patternFile.ts`). The sheet's Patterns tab is no
   longer imported. Story Details (`fragments.json`) followed: they are
   edited and published on their own screen, and the import is gone.
   **Category, Payoff and Reveal (Dec 2026):** every situation can carry
   a *Category* (a free label: Premise, Twist, Side quest…), a *Payoff*
   (what the player does: one quest role's objective — meet, rescue or
   defeat a role — who gives it and what it unlocks; the game reads it
   as the matching gives / meet / defeat / unlocks strings) and a
   *Reveal* (strings kept out of dialog until the payoff quest is done;
   then the teller says them, or the quest's turn-in does). Edited with
   pickers on the Story Situations screen; written in `patterns.json`
   as `category`, `payoff` and `reveal`. A payoff can be a *choice*
   ("rescue first or second", `payoff.or`): its quest gets
   `complete_on: "any"`, one step per person, and whichever the party
   reaches first is the one saved. The main villain never gives a
   situation's quest or is its target, and a situation's own quest is
   always a new one.
   **The lead (Dec 2026), the first Story Recipe:** a payoff can unlock the
   *main quest*. Every roll picks one such situation as its lead: the opening
   sends the party to whoever gives it, nobody can name the villain's lair,
   and whoever the lead frees or confronts shows the way ("Find <lair>"
   starts when it is done). A rescue is preferred to a confrontation in town.
   The lead never goes to the villain's own lair, and side quests that do
   wait for it (`requires`). Entrances aren't locked: a party that finds the
   lair early can still win. Set on Carried off and Betrayed ally. Text:
   Dialog details with Line type "Lead plea", "Freed tells the lair" and
   "Confronted tells the lair". On the Story Board, using such a situation by
   hand makes no link; draw the "unlocks" string between the two quests.
5. **Make rule from a selection.** **Built (Dec 2026):** shift-click cards
   on the Story Board (numbered in pick order), then **Make rule**. Each
   card becomes a role named for its kind ("foe", "event", "thing", "other
   foe"…); the strings between picked cards become what the rule adds,
   ordered outward from the first card picked, which is where the rule
   starts; checks are proposed so it fits cards that don't have the story
   yet (main villain / prisoner, and "lacks" its first relation). Names
   survive only as examples in the form's questions ("Who or what plays
   the part of The Crystal Skull?"). Cards no string joins are left out,
   with a note. The draft opens on the Rule Board as a new working copy
   (`ruleFromSelection` in `web/src/story/rules.ts`). Picking the Orc
   King, the Theft, the Skull and the Restless Dead on Test Stage
   rebuilds P001 "Sacred theft" almost exactly.
6. **Suggest mode**, ranked. **Built (Dec 2026):** Ideas — story patterns
   that fit the selected card, used through a short form that creates real
   records (`web/src/story/ideas.ts`, `web/src/editor/StoryIdeas.tsx`) —
   plus a **Suggestions** list on the Story Board that runs every pattern
   on every card and ranks the ideas (`web/src/story/rankIdeas.ts`):
   first ones that join a separate thread to the main story, then ones
   joining two threads or bringing a loose card in, then ones closing a
   hole, then flavor; one per starting card before repeats, three at a
   time. The "missing link" is filled in: one open role gets a card from
   the thread the idea would join (the most connected one). Shown as green
   dashed strings on the board; **Use…** opens the Ideas form with the
   roles filled; **Dismiss** is remembered in `story.json` (`idea:` keys
   in `dismissed`). On the original The Crystal Skull module the top
   suggestions are Sacred theft (Orc King + Skull) and Captive who knows
   (Bjorn) — the two fixes made by hand on Test Stage.
7. **Rolling worlds.** Design settled (Dec 2026), see *Rolling worlds* below.
   **Built so far:** premises (a Patterns row with a blank "Starts from";
   the import, Rule Board and Ideas understand it) and three starter
   premises in `resources/fragments/premises-to-paste.tsv`. The stage:
   **Adventure Stage** (overview + Stonekeep), used by Test Stage; the stage
   reader now also reads drawn entrance tiles and readable objects with no
   ids. **First slice built (Dec 2026):** Story Board → **Roll a world**
   (seed, Ideas budget) runs Premise → main quest → Expand → Validate
   (`web/src/rolled/rollWorld.ts`) and writes quests and lore (tagged
   `rolled`), the cast townsfolk's names (`rolled_name` on the NPC) and
   `story.json` into the module's drafts; **Clear roll** takes it all out.
   A roll ignores the module's own quests and never edits them. On the
   stage, 40 of 40 seeds validate (one main story, every quest can start).
   **Casting built (Dec 2026)** (`web/src/rolled/castRoll.ts`): rolled
   places become dungeons on the stage's dungeon sites (the antagonist's
   lair on the farthest, 3 floors, a boss bottom floor; the rest 2 floors,
   difficulty rising with distance; every entrance gets
   `show_link_placard` and a description from the story — "The lair of
   …", "… dwells here." — or, failing that, a line for its look); the
   antagonist becomes an encounter
   (monsters from a level 3–5 catalog encounter, weight 0 so it's never a
   random fight) that the main quest kills on the lair's bottom floor;
   quests with no objective reach the bottom of a dungeon tied to them (else
   the nearest free one); a captive of the antagonist is the lair's
   prisoner; givers get the quest on their townsperson's own cell; rolled
   lore goes in a dungeon it's found in, else on a free book or signpost.
   Map edits remember each cell's previous value (`rolled_cells`), so Clear
   roll puts back only what the roll changed. **Engine change:** a dungeon
   kill step that names `encounter_id` + `dungeon_level` now gets exactly
   that encounter placed on that floor (`requiredEncounters`), for
   hand-written quests too.
   **Playable rolls built (Dec 2026)** (`web/src/rolled/rollModule.ts`,
   `people.ts`, `verify.ts`): the Roll button now runs
   `rollModule` — seat → roll → cast → walk — and a roll is a module you
   can play from New Game to the end:
   - **Townsfolk seated.** NPC records with a person sprite that stand on
     no map (Adventure Stage's six placeholders today) are put on open,
     reachable town cells before the roll, so they become castable spots.
   - **Every person is real.** A person card the stage had no townsperson
     for becomes a new NPC (tagged rolled) on an open town cell, or, when
     the story says they're a captive, the prisoner on the bottom floor
     of their captor's dungeon. No person is left only on the board.
   - **People talk.** Everyone in the story gets dialog written from their
     strings, in their own voice ("I am Edda. I want The Deep Voice.",
     "Veyr accuses me."); townsfolk outside the story pass on a rumor
     about the lair. Authored lines are never replaced.
   - **The main quest is a chain** (one objective per quest, one
     storyline): *<Giver>'s Plea* (meet a townsperson the villain wrongs,
     starts at game start) → *Find <Lair>* (reach floor 1) → *Defeat
     <Villain>* (kill on the bottom floor; the `main_quest`). Every rolled
     quest has rewards (XP, gold by dungeon difficulty). Side quests go to
     a dungeon other than the lair when one is free.
   - **Always a next step.** With a lead, the plea says what the villain
     is up to (the premise's *Stakes*, a townsperson's sentence that names
     no place) and goes straight on to the lead, which starts by itself
     when the plea is done. The quest log repeats what was said, never the
     premise's Shape, which can name places with nothing to do there.
   - **Playthrough check** (`checkPlayable`): walks the module from the
     start position along links, then quest by quest (game start, a
     reachable board or giver, or a finished quest it follows), and checks
     every step's target exists and can be reached (NPC placed, dungeon
     entrance on a reachable map, floor in range, encounter with catalog
     monsters). The roll log ends with the order a party could finish the
     quests in, or what blocks it. On the real stage, 30 of 30 seeds are
     playable (`rollModule.test.ts`).
   - **Clear roll** takes it all back: rolled NPCs removed, rolled names
     and lines taken off the townsfolk (`rolled_name`, `rolled_dialogs`),
     and seated cells restored (`npc` is now one of the remembered cell
     fields).
   Play it by publishing the module's drafts (the game reads published
   files only).
   **Varied side quests (Dec 2026).** Side quests now get an objective
   from the pattern that made them instead of always "reach the bottom of
   a dungeon": a quest that *defeats* someone fights them on the bottom
   floor of their dungeon (people and factions a quest defeats become
   encounters, not townsfolk), one that *meets* a captive is a rescue
   (a captive townsperson leaves town to be the prisoner of their
   captor's dungeon), one that meets anyone else is a meeting in town.
   A captor no quest hunts still guards their prisoner (the dungeon's
   `prisoner_keeper`), so every rescue has its captor to fight.
   Each is renamed for its objective ("Defeat The Beast", "Rescue
   Brokk", "Confront Reed"). A giver offers one quest from their cell;
   a second goes on the notice board or opens after the first. Eight
   new side-quest patterns (P221–P228:
   `resources/fragments/patterns-side-quests-to-paste.tsv`) start from
   cards a roll already has (a dungeon, a creature, an item, an event).
   Over 100 seeds on the real stage: 176 side quests, 71 fights, 52
   rescues, 52 meetings, all 100 playable.

Steps 1–3 are the narrative-hole patcher for The Crystal Skull and every module
after it, even if the generator never ships.

## What the board showed (The Crystal Skull, Dec 2026)

Drawn as a corkboard from the module's real data (graph above):

- **Two stories, one meeting point.** The Orc King story (caravan massacre →
  revenge → the Tower) and the Crystal Skull story (Deep Ones → stolen Skull →
  the restless dead) touch only at Willowbrook. Readable at a glance on the
  board; it took paragraphs in notation.
- **One string fixes it.** *The Orc King hired the Guild to steal the Skull* —
  the walking dead become part of his war, and the module has one story.
- **Unused hooks:** Frida (fled the Orc King), Bjorn (served him, now held in
  the Stone Halls), Cybil (secret pact). Each is a quest no rule has found yet.
- **Unbuilt node:** the Guild of Sorcerers causes the central event but has no
  place, person or fight.
- **Loose cards:** Cercie and the Old Lady have no strings.
- **Context:** The Crystal Skull was built as a quick playable demo, not a
  thought-out story, so this is expected — and exactly the kind of gap the
  board, the checks and suggest mode are meant to catch while building.

Lessons for the tool: the bird's-eye view works; hand layout won't scale, so
automatic layout and filtering are required; problems are most legible as board
features (dashed strings, loose cards, separate clusters), not as a list.

## How the existing pieces fit

- **Fragment Library** → the text layer; tokens become rule roles; linking
  columns (`ties_to`, `fires_when`, `leaves_behind`) are early edges.
- **Adventure Roll** → an early text preview of a compiled story; its fragment
  preview becomes the writing-prompt side of the story board.
- **Stage reader** (`web/src/rolled/stage.ts`) → shows authored content can be
  read as building blocks; most of the "derive a graph" step starts here.
- **Module format** → the compile target, unchanged.

## Open questions

- How small should the node and edge vocabulary stay?
- What size is a hand-made piece: town, set piece, room?
- Should two rolls ever share geography, or is a new map part of the promise?
- Story first, world first, or mixed?
- Where do rules live: the sheet (one row per rule with a mini-syntax), YAML
  files, or eventually an editor?
- Who writes in the language: Matt, paid writers, other module authors?
- Does a rule's text live on the rule (fragments per card and string)?
- Is the story board a Wilderstep feature, a standalone "writing helper", or
  both (a shared core with a Wilderstep data adapter)?

## Rolling worlds (step 7) — design, Dec 2026

**The generator is an automatic Story Board user.** Everything built in
steps 1–6 is its engine; a rolled module is an ordinary module that opens on
the Story Board like any other, with its threads, holes and writing prompts.

| Generator step | What it does | Built from |
|---|---|---|
| **Stage** | The fixed world: an overview map and a town, drawn by hand. Rolls cast onto it. | `readStage` (`web/src/rolled/stage.ts`): dungeon sites, NPC spots with roles, lore spots, the notice board |
| **Premise** | One premise rule starts the world: the core conflict. Its first role is the main antagonist. | Patterns tab rows with a blank "Starts from" |
| **Expand** | Repeatedly pick (weighted, seeded) from the top-ranked ideas on the graph so far and apply them, until a budget is met. Open roles prefer existing cards, else new ones. | `rankIdeas`, `planIdea` — the ranking that helps the designer keeps rolls coherent |
| **Quests** | One objective each, chained, from the patterns that add quests; plus the main quest: *defeat* the antagonist. | Patterns (meet / defeat / unlocks), one-objective convention |
| **Validate** | No separate threads, no unbuilt cards, no unreachable places; otherwise backtrack or reroll. | The board's checks |
| **Cast** | People to NPC spots by role, places and dungeons to dungeon sites, lore to lore spots, side quests to the board, creatures to catalog encounters by theme and level. | Make it real + `readStage` |
| **Text** | Each writing prompt filled from a matching fragment where one exists; the rest left open. | Writing prompts + fragments |
| **Compile** | Records + `story.json` into the rolled module (Test Stage, which extends the stage). Same seed, same module. | The module format, unchanged |

**Decisions (Matt, Dec 2026):** Matt draws a new stage; premises live in the
Patterns tab (blank "Starts from"); rolls land in the Test Stage sandbox and
are viewed on the Story Board (Discard undoes one).

**First slice, once the stage exists:** a **Roll** button that runs Stage →
Premise → Expand → Quests → Validate into Test Stage — gold cards, strings and
quest records, seeded and rerollable — with no map changes. Expect repeats
with the first handful of patterns: the slice is how the library's gaps show.

### What the stage needs (checklist for drawing it)

A stage is a module drawn the normal way (it `extends` default); Test Stage
then extends the stage. The stage reader finds everything below with no
markup:

- **Start position** (`party.json`) on a map from which the overview and the
  town are reachable by links. Battle arenas are ignored.
- **One map tagged `Overview`** and **one tagged `Town`**, linked both ways;
  interiors (tagged house / inn / shop / building / shrine) linked from the
  town are fine.
- **Dungeon entrances** on the overview: at least 3, better 5–6, spread by
  distance from town (distance will set difficulty). Just draw the tile — a
  cave entrance, mine, ruins or watchtower counts with no dungeon id (a cell
  with a `dungeon` id counts too). Entrance tiles that `link` somewhere are
  left alone.
- **Townsfolk placeholders** — NPCs **placed on the town map** (a cell's
  NPC field; records alone aren't spots) whose sprite is a
  `person/` sprite, no shop counter, not a musician. The sprite sets the
  role: `_cleric` Priest, `_fighter`/`_paladin` Guard captain, `_druid`
  Hermit, `_villager_noble` Elder, `_villager_wealthy` Merchant,
  `_villager_poor`/`_villager_normal` Villager, `_wizard`/`_alchemist`
  Scholar, `_ranger` Hunter, `_thief` Rogue. Aim for 6–8 covering several
  roles; at least 3.
- **Lore spots** — readable objects drawn as tiles (book, signpost,
  gravestone, statue, plaque, shelf); no `lore` id needed. A few in town or its
  interiors, one or two on the overview.
- **A notice board** — a cell with `board` — in town, for side quests.
- **Kept as authored:** shopkeepers (`counter`), animals, musicians,
  monsters and statues stay as you draw them.
- **No authored quests** — leave `quest` cells off the stage.

## References and further reading

- **Joris Dormans, "Adventures in Level Design: Generating Missions and Spaces
  for Action Adventure Games"** (PCG Workshop, 2010) — the core reference.
  Separates a level's *mission* (what the player does, generated by a graph
  grammar) from its *space* (the layout, built to fit the mission). Our
  "world graph → embed in space" split is the same idea one level up.
  https://pcgworkshop.com/archive/dormans2010adventures.pdf
- **Unexplored** (Ludomotion, 2017) — Dormans' own roguelike, built on
  *cyclic dungeon generation*: levels composed of loops of gameplay rather than
  a single path, so generated dungeons feel designed.
  - Boris the Brave, "Dungeon Generation in Unexplored" — a detailed
    walkthrough of how it works.
    https://www.boristhebrave.com/2021/04/10/dungeon-generation-in-unexplored/
  - AI and Games, "The Secret Behind Unexplored: Cyclic Dungeon Generation"
    (video) and the Game Developer write-up.
    https://gamedeveloper.com/design/unexplored-s-secret-cyclic-dungeon-generation-
- **Karavolos, Bouwer & Bidarra, "Mixed-Initiative Design of Game Levels:
  Integrating Mission and Space into Level Generation"** (2015) — turning a
  designer-made mission into a level with LudoScope, Dormans' grammar tool.
  Relevant to "author by hand, let the grammar help."
  https://research.hva.nl/en/publications/mixed-initiative-design-of-game-levels-integrating-mission-and-sp/
- **Cooper & Bazzaz, "A Constraint-Based Graph Grammar Approach Unifying Level
  and Playthrough Generation"** — rebuilds Dormans' mission grammar so it also
  produces a playthrough, i.e. proof the level can be finished (our step 10).
  https://ceur-ws.org/Vol-4090/short5.pdf
- Broader reading (not looked up for these notes): Joris Dormans' PhD thesis
  *Engineering Emergence* (2012); *Procedural Storytelling in Game Design*,
  ed. Tanya X. Short & Tarn Adams (2019); Emily Short's writing on
  quality-based and salience-based narrative (close to how fragments get
  chosen); Kate Compton's Tracery (text grammars).
