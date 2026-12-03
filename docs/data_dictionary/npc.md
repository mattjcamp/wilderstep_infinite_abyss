# NPC

## Purpose

TBD

## Location

Future location: `web/public/modules/<module_id>/npcs.json` (per-module). The NPC data model has not been formally designed yet — in v1, NPCs were embedded inside town map files. This doc is a placeholder.

## Scope of this document

The "Used?" column reflects the v2 TypeScript implementation under `web/`. The codebase is in its early stages, so every field is currently `TBD` until it is wired up.

## File shape

The canonical stub is a single example record:

```json
{
  "id": "",
  "name": ""
}
```

The on-disk representation in a real module will collect many records of this type (see `docs/dev_guides/game_architecture_plan.md` for the per-module file layout). The shape of that collection file is TBD.

## Fields

| Field | Type | Required | Description | Used? |
|---|---|---|---|---|
| `id` | string | yes | Unique identifier for this record, scoped to its module | TBD |
| `name` | string | yes | Human-readable display name | TBD |
| `behavior` | `"wander"` \| `"dance"` \| `"still"` | no | How the NPC acts on the map. `wander` (default when absent) rolls `NPC_WANDER_CHANCE` each party step to drift one tile; `dance` stays on its cell and sways in place; `still` stays on its cell without animating. See `web/src/sim/npcBehavior.ts`. | Yes |
| `chatter_lines` | number | no | Rolled dialog lines from the fragment library, added after the NPC's own `dialogs`. 0 = none. Absent → the module's `settings.fragments.chatter_lines`, but only when the NPC has no authored dialogs. Speaker role comes from the sprite's role word plus `tags`. See [fragment.md](fragment.md). | Yes |

## Polymorphic discriminators

TBD.

## Cross-references to other models

TBD. As fields are added, this section will list which other models this one points at (by id) and which models reference it.

## Example record

```json
{
  "id": "",
  "name": ""
}
```

## Notes and open questions

- Schema is a placeholder. Fields beyond `id` and `name` are still to be decided.
