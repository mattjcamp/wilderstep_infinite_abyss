Yes. I think this is a much clearer vocabulary, particularly for people who don't have a background in narrative design or procedural generation. It also resolves the issue we had earlier, where a Story Recipe felt too small to really be considered a recipe.

You're establishing five distinct layers, each with a different purpose.

## **The Wilderstep narrative model**

## **1. Story Fragments**

The raw material — individual pieces of authored content.

Town names

People names

Rumors

Dialogue

Lore

Descriptions

Example: Saltmere, Malrec, the Tide Stone.

## **2. Story Ingredients**

Small, reusable narrative situations that establish meaningful relationships.

Sacred theft

Frightened witness

False accusation

Hidden evidence

Example: Someone steals a sacred object, causing a curse.

## **3. Story Recipes**

Collections of connected ingredients that form a larger story framework.

Still abstract and reusable across different game worlds.

## **4. Story Board**

A graphical representation of the specific story that exists in the current game.

Specific people, objects, events and relationships.

## **5. Game Instances**

The playable realization of the story within the game engine.

Maps

Quests

Items

NPCs

The actual prison map, rescue quest, stolen relic and interactive characters.

## **A common vocabulary**

Each layer answers a different question.

| Layer                 | Question it answers                                        |
| --------------------- | ---------------------------------------------------------- |
| **Story Fragments**   | What content do we have available?                         |
| **Story Ingredients** | What interesting things could happen?                      |
| **Story Recipes**     | How can those things fit together into a story?            |
| **Story Board**       | What is happening in this particular world?                |
| **Game Instances**    | What can the player actually experience and interact with? |

This also creates a natural separation between writing, narrative design and game development.

## **Are Story Ingredients the same as story beats?**

Almost. There is a subtle distinction worth preserving.

In traditional fiction, a **story beat** is a meaningful moment in the progression of a story. Your ingredients can be slightly broader because they can establish circumstances, relationships and background events that the player may not directly experience.

| Story Ingredient   | Narrative function                     |
| ------------------ | -------------------------------------- |
| Sacred theft       | Establishes a past event               |
| Frightened witness | Establishes a character's situation    |
| Hidden identity    | Establishes a secret                   |
| Rival factions     | Establishes an ongoing conflict        |
| Betrayal           | Establishes a change in a relationship |
| Unexpected rescue  | Establishes a dramatic event           |

Some ingredients are beats. Others establish the circumstances that make those beats possible.

That is actually another reason I prefer **Story Ingredients** over **Story Beats** as the application terminology. It doesn't impose an unnecessarily narrow definition.

## **How a recipe differs from a collection of ingredients**

A recipe needs to define more than which ingredients to use. It needs to establish how they connect.

For example:

### **Recipe: The Innocent Prisoner**

Required ingredients

1

**Sacred theft**

A villain steals an important object.

2

**False accusation**

An innocent person is blamed for the theft.

3

**Imprisonment**

The accused is held captive.

4

**Frightened witness**

Someone knows who committed the theft.

5

**Hidden evidence**

Evidence exists that could expose the villain.

**How the ingredients connect**

The recipe specifies which elements are shared across ingredients, ensuring that they contribute to the same story.

Without those connections, the engine could generate five unrelated situations. With them, it can generate a coherent narrative.

## **What this means for your application's screens**

I would now revise my earlier naming recommendation.

| Screen                | Purpose                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| **Fragment Library**  | Write and manage individual content fragments.                                                  |
| **Story Ingredients** | Define reusable narrative situations. This is the screen you previously called Situation Board. |
| **Story Recipes**     | Combine ingredients into larger reusable story frameworks.                                      |
| **Story Board**       | View and edit the actual story within a generated world.                                        |
| **Game Instances**    | Inspect the playable content produced from that story.                                          |

You could also make the distinction between the screens explicit with a short introductory sentence on each.

## **Fragment Library**

Create the names, dialogue, rumors and descriptions that bring your world to life.

## **Story Ingredients**

Define small, reusable story situations that can become part of many different adventures.

## **Story Recipes**

Combine story ingredients to create reusable frameworks for adventures.

## **Story Board**

Explore the characters, events and relationships that make up your current story.

## **Game Instances**

Explore the maps, quests, characters and objects that bring your story into the game.

## **Who needs to create each type of content?**

This hierarchy also helps address your earlier concern about asking people to think abstractly.

| Creative role      | Primary area   | Skill required                |
| ------------------ | -------------- | ----------------------------- |
| Content writer     | Fragments      | Creative writing              |
| System designer    | Ingredients    | Abstract and logical thinking |
| Adventure designer | Recipes        | Storytelling and composition  |
| World builder      | Story Board    | Creative worldbuilding        |
| Game developer     | Game Instances | Gameplay and systems design   |

I suspect most creative contributors would enjoy working with Fragments, Recipes and the Story Board. Creating entirely new Ingredients could remain a more specialized activity.

## **One architectural consideration**

I would treat your hierarchy as a **generation pipeline**, but not necessarily a strictly one-way process.

For example, if the player kills a faction leader, that gameplay event could update the Story Board. The resulting circumstances could make new Story Ingredients applicable, such as a power vacuum, a succession dispute or revenge.

That is where procedural storytelling starts to become emergent storytelling. I'm describing a potential architectural direction here, rather than assuming your engine already supports it.

## **The advantage of this terminology**

I particularly like that you can now explain the entire system to someone without using any technical narrative theory:

**Fragments provide the details. Ingredients provide the situations. Recipes combine the situations into stories. The Story Board shows the story. Game Instances make it playable.**

I would adopt this vocabulary throughout Wilderstep, including the spreadsheet, application interface and design documentation. It is approachable enough for a beginner while remaining precise enough for the people developing the underlying engine.