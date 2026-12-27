"use client";

/**
 * Client component that fetches one model's layered data (inherited
 * from ancestors + this module's own file) and renders an editable
 * browse view with inheritance badges.
 *
 * Mental model: this module's "own file" is an overlay on top of the
 * inherited records. Each row's badge tells you where it came from:
 *
 *   - inherited  → the id exists only in an ancestor; this module
 *                  hasn't touched it. Edits become overrides.
 *   - overridden → the id exists in an ancestor AND in this module's
 *                  own file. The module's version wins. Revert puts
 *                  it back to the inherited record.
 *   - new        → the id exists only in this module's own file.
 *                  Remove deletes it.
 *
 * Editing flow:
 *   - "Add new" creates a blank record (templated from the first
 *     row) in this module's overlay.
 *   - "Edit" on any row opens the auto-generated form (RecordForm)
 *     pre-filled with the displayed values; saving writes the record
 *     into the overlay (copy-on-write).
 *   - "Revert" on an overridden row removes that id from the overlay
 *     so the row falls back to the inherited record.
 *   - "Remove" on a new row drops it from the overlay entirely.
 *   - "Discard draft" clears the in-memory overlay back to whatever
 *     is on disk for this module's own file.
 *   - "Export" downloads the overlay (this module's own file shape)
 *     so the author can drop it into the repo and commit.
 *
 * Deletion of inherited records (subtractive override) isn't wired
 * in this pass — would need a `removed: [...ids]` mechanism in the
 * merge layer.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import {
  DraftBanner,
  deleteRecordConfirmMessage,
  discardDraftConfirmMessage,
} from "./editorShell";
import { RecordSummary } from "./RecordSummary";
import {
  discardDraft,
  downloadJson,
  hasDraft,
  loadDraft,
  saveDraft,
} from "@/data_model/draft";
import { NEW_FRAGMENT } from "@/fragments/fields";
import { extractRecords, mergeModel } from "@/data_model/merge";
import {
  MODELS,
  type ModelKey,
  DIFFICULTY_TIERS,
  encounterDifficultyTier,
} from "@/data_model/models";
import { singularModelLabel } from "@/data_model/models";
import type { LibraryCatalogEntry } from "@/data_model/ModuleSource";
import { publishItems } from "@/data_model/publishClient";
import { RecordForm } from "./RecordForm";
import { normalizeTags } from "./recordTags";
import {
  SPRITE_TAG_CATEGORIES,
  parseCategoryTag,
  spriteTags,
  type SpriteTag,
} from "@/data_model/spriteTags";
import {
  getSpriteFieldConfig,
  resolveSpritePath,
} from "./spriteFields";
import { usePublishServer } from "./usePublishServer";

type Record_ = Record<string, unknown>;

/** Every monster field the engine reads (src/battle/data/monsters.ts),
 *  in form order, with new-record defaults. */
const MONSTER_FIELDS: Record<string, unknown> = {
  id: "",
  name: "",
  description: "",
  sprite: "",
  theme: "",
  difficulty: "normal",
  tags: [],
  hp: 10,
  ac: 10,
  attack_bonus: 0,
  damage_dice: 1,
  damage_sides: 6,
  damage_bonus: 0,
  move_range: 3,
  post_attack_move: 0,
  battle_scale: 1,
  xp_reward: 10,
  gold_min: 0,
  gold_max: 0,
  strength: 10,
  dexterity: 10,
  constitution: 10,
  intelligence: 10,
  wisdom: 10,
  undead: false,
  humanoid: false,
  turn_resistance: 0,
  spells: [],
  passives: [],
  on_hit_effects: [],
};

/** Every spawn (monster lair) field the game reads — see
 *  docs/data_dictionary/spawn.md — in form order, with new-record
 *  defaults. */
const SPAWN_FIELDS: Record<string, unknown> = {
  id: "",
  name: "",
  description: "",
  // Lair marker drawn over the spawn's map cell (sprites/map/spawns/).
  sprite: "",
  spawn_monsters: [],
  spawn_chance: 5,
  spawn_radius: 5,
  max_spawned: 2,
  boss_monsters: [],
  xp_reward: 0,
  gold_reward: 0,
  loot: [],
  custom_map: "",
  active_time_of_day: [],
  active_moon_phases: [],
};

/** Every encounter field the game reads (src/battle/world/Encounters.ts
 *  + MapSimulation's custom_map), in form order, with new-record
 *  defaults. */
const ENCOUNTER_FIELDS: Record<string, unknown> = {
  id: "",
  name: "",
  description: "",
  area: "",
  theme: "",
  tags: [],
  level: 1,
  weight: 1,
  monster_party_tile: "",
  monsters: [],
  custom_map: "",
  darkness: false,
};

/**
 * Per-model field defaults that must surface in the auto-generated
 * record form even when no existing record carries them yet.
 *
 * The auto-generator (RecordForm) infers field types by walking
 * `Object.keys(template)` where `template` is the first record in
 * the catalog. That works for fields every record carries (walkable,
 * sprite, etc.) but misses sparse fields — a boolean that only one
 * record toggles ends up invisible everywhere else.
 *
 * Listing the field here with a sensible default makes the form
 * surface it with the right input type (boolean → checkbox, number
 * → number input, …) on every record of that model. Existing
 * records keep their JSON unchanged; new records pick up the
 * default at create time via blankFromTemplate.
 */
const EXTRA_FIELD_DEFAULTS: Partial<Record<ModelKey, Record<string, unknown>>> = {
  // Items: `lore` makes an item readable (a book, scroll or letter) —
  // blank on every item until an author picks a Lore record.
  items: { lore: "" },
  // Traps: `fx_id` — the effect (fx.json) played when the trap goes
  // off. Surfaced on every trap so the FX picker always shows.
  traps: { fx_id: "" },
  // Tile Palette: `boat` marks a tile that should render as a boat
  // by default when painted onto a map (water-spanning movement,
  // boarding mechanics). One tile in the default module already
  // uses it ("boat"); surfacing the field across the catalog lets
  // authors mark additional water-craft palette tiles without
  // hand-editing JSON. `boat_passable` is the bridge counterpart —
  // tiles a vessel can sail UNDER (walkable on foot, sail-through
  // for a boat) such as wooden footbridges.
  // The rest mirror the per-cell inspector in the Map Editor, so any
  // default a painted cell can carry is settable on the palette tile
  // (painting copies every palette field onto the cell).
  map_tiles: {
    boat: false,
    boat_passable: false,
    water: false,
    background_sprite: "",
    show_link_placard: false,
    text: "",
    item: "",
    npc: "",
    quest: "",
    dungeon: "",
    trap_id: "",
    lore: "",
  },
  // Character Classes: the portrait the character creator suggests for
  // this class (blank = no suggestion; the player picks one).
  character_classes: { default_sprite: "" },
  // Log Events: map + repeat mode + the (steps, text) lines, so a new
  // record shows the map picker and the lines editor straight away.
  log_events: { id: "", name: "", map_id: "", repeat: "once", entries: [] },
  // Lore: title, player-facing tags, first-read XP (default 25) and the
  // paragraph editor, so a new record is ready to write.
  lore: { id: "", name: "", tags: [], xp: 25, paragraphs: [] },
  // Monsters and Encounters list every field the game reads, so the
  // form shows them all even when existing records are sparse (e.g.
  // a freshly started catalog). Values double as the defaults for a
  // brand-new record. Fields an existing record lacks and the author
  // leaves blank are not written (see RecordForm).
  monsters: MONSTER_FIELDS,
  encounters: ENCOUNTER_FIELDS,
  spawns: SPAWN_FIELDS,
  // NPCs: every field the game reads, so the form always offers the
  // sprite picker, counter picker, backstory textarea and dialogs
  // editor — even when the first record in the catalog is sparse
  // (e.g. a freshly started module whose only NPC has id + name).
  npcs: {
    id: "",
    name: "",
    sprite: "",
    counter: "",
    personal_history: "",
    dialogs: [],
    // wander (default) | dance | still — see sim/npcBehavior.
    behavior: "",
  },
};


type Layers = {
  inherited: Record_ | null;
  ownFile: Record_ | null;
  parentId?: string;
  usedLibraryIds: string[];
};

type LoadState =
  | { kind: "loading" }
  | {
      kind: "ok";
      layers: Layers;
      ownDraft: Record_ | null;
      catalog: LibraryCatalogEntry[];
    }
  | { kind: "error"; message: string };

type RowProvenance = "inherited" | "overridden" | "new";

export function ModelView({
  moduleId,
  modelKey,
}: {
  moduleId: string;
  modelKey: ModelKey;
}) {
  const def = MODELS[modelKey];
  const { available: publishAvailable } = usePublishServer();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  // `&id=` opens one record (links from Adventures).
  const linkedId = useSearchParams().get("id");
  const [openId, setOpenId] = useState<string | null>(linkedId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  /** Tag-section collapse state for models that group by tag (the Tile
   *  Palette today). Seeded to ALL collapsed on first load of a grouped
   *  model (see `seededCollapseFor` below) so the screen opens as a
   *  compact, drill-down index; this Set then tracks the author's own
   *  expand/collapse choices. */
  const [collapsedTags, setCollapsedTags] = useState<Set<string>>(
    () => new Set(),
  );
  /** modelKey the collapse set was last seeded for. Guards the
   *  default-collapse so it runs once per grouped model (re-seeding on a
   *  model switch) without clobbering the author's manual toggles on
   *  filter changes / re-renders. */
  const seededCollapseFor = useRef<string | null>(null);
  /** Free-text filter over the browse table (matches id, name, tags,
   *  and any displayed column value). Empty = show everything. */
  const [query, setQuery] = useState(linkedId ?? "");
  /** Click-to-sort column state. `field` null = natural order (and, for
   *  grouped models, the collapsible tag sections). Setting a field
   *  flattens the table and sorts by that column. */
  const [sortField, setSortField] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  /** Dropdown filters: difficulty tier (encounters only) + a single
   *  tag. "" = no filter. Combined with the free-text query + sort. */
  const [difficultyFilter, setDifficultyFilter] = useState<string>("");
  const [tagFilter, setTagFilter] = useState<string>("");
  /** NPCs only: one dropdown per tag category (Race, Gender, Role,
   *  Detail) — category → selected value, "" = any. */
  const [categoryFilters, setCategoryFilters] = useState<
    Record<string, string>
  >({});
  /** Models with `filters` in their def: field → selected value, "" = any. */
  const [fieldFilters, setFieldFilters] = useState<Record<string, string>>({});

  // Load layers + library catalog in parallel. `loadDraft` is async
  // (gzip), so the whole load runs inside an async IIFE rather than
  // the previous `.then` chain — keeps the await for the draft on
  // the same code path as the layers + catalog fetches.
  useEffect(() => {
    let cancelled = false;
    const src = getEditorModuleSource();
    setState({ kind: "loading" });
    (async () => {
      try {
        const [rawLayers, catalog] = await Promise.all([
          src.loadModelLayers(moduleId, modelKey),
          src.listLibraryRecords(moduleId, modelKey),
        ]);
        if (cancelled) return;
        const layers: Layers = {
          inherited: (rawLayers.inherited as Record_ | null) ?? null,
          ownFile: (rawLayers.ownFile as Record_ | null) ?? null,
          parentId: rawLayers.parentId,
          usedLibraryIds: rawLayers.usedLibraryIds ?? [],
        };
        const draft = await loadDraft<Record_ | null>(moduleId, modelKey);
        if (cancelled) return;
        setState({
          kind: "ok",
          layers,
          ownDraft: draft ?? null,
          catalog,
        });
      } catch (e: unknown) {
        if (cancelled) return;
        setState({
          kind: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [moduleId, modelKey]);

  // ── derived state ────────────────────────────────────────────────
  const derived = useMemo(() => {
    if (state.kind !== "ok") return null;
    const { layers, ownDraft } = state;
    const isDraft = ownDraft !== null;
    const ownEffective: Record_ | null = ownDraft ?? layers.ownFile;
    const displayedFull = mergeModel(
      def.collectionKey,
      layers.inherited,
      ownEffective,
    ) as Record_ | null;

    if (def.collectionKey === null) {
      // Singleton.
      const inheritedRec = layers.inherited as Record_ | null;
      const displayedRec = displayedFull;
      let singletonProvenance: RowProvenance | null;
      if (ownEffective != null && inheritedRec != null)
        singletonProvenance = "overridden";
      else if (ownEffective != null) singletonProvenance = "new";
      else if (inheritedRec != null) singletonProvenance = "inherited";
      else singletonProvenance = null;
      return {
        isDraft,
        ownEffective,
        displayedSingleton: displayedRec,
        inheritedSingleton: inheritedRec,
        singletonProvenance,
        records: [] as Record_[],
        rowProv: new Map<string, RowProvenance>(),
        counts: { total: 0, inherited: 0, overridden: 0, own: 0 },
      };
    }

    const collectionKey = def.collectionKey;
    const inheritedRecords = extractRecords(
      collectionKey,
      layers.inherited,
    );
    const ownRecords = extractRecords(collectionKey, ownEffective);
    const displayedRecords = extractRecords(collectionKey, displayedFull);

    const inheritedIds = new Set(
      inheritedRecords.map((r) => String(r.id ?? "")).filter(Boolean),
    );
    const ownIds = new Set(
      ownRecords.map((r) => String(r.id ?? "")).filter(Boolean),
    );

    const rowProv = new Map<string, RowProvenance>();
    let inheritedCount = 0;
    let overriddenCount = 0;
    let newCount = 0;
    for (const r of displayedRecords) {
      const id = String(r.id ?? "");
      if (!id) continue;
      const inIn = inheritedIds.has(id);
      const inOwn = ownIds.has(id);
      if (inOwn && inIn) {
        rowProv.set(id, "overridden");
        overriddenCount++;
      } else if (inOwn) {
        rowProv.set(id, "new");
        newCount++;
      } else if (inIn) {
        rowProv.set(id, "inherited");
        inheritedCount++;
      }
    }

    return {
      isDraft,
      ownEffective,
      displayedSingleton: null,
      inheritedSingleton: null,
      singletonProvenance: null,
      records: displayedRecords,
      rowProv,
      counts: {
        total: displayedRecords.length,
        inherited: inheritedCount,
        overridden: overriddenCount,
        own: newCount,
      },
    };
  }, [state, def.collectionKey]);

  // ── mutators (all go through saveOwn so localStorage stays in sync) ─
  // `saveDraft` is async (gzip compression — see data_model/draft.ts).
  // We fire it off without awaiting because the UI's source of truth
  // is the in-memory `state` we update synchronously below; the
  // localStorage flush is just for navigation survival.
  const saveOwn = (next: Record_ | null) => {
    void saveDraft(moduleId, modelKey, next);
    setState((s) =>
      s.kind === "ok" ? { ...s, ownDraft: next } : s,
    );
  };

  const upsertRecord = (id: string, updated: Record_) => {
    if (state.kind !== "ok" || def.collectionKey === null) return;
    const collectionKey = def.collectionKey;
    const current = (state.ownDraft ?? state.layers.ownFile) as Record_ | null;
    const currentRecords = extractRecords(collectionKey, current);
    const exists = currentRecords.some((r) => String(r.id ?? "") === id);
    const nextRecords = exists
      ? currentRecords.map((r) =>
          String(r.id ?? "") === id ? updated : r,
        )
      : [...currentRecords, updated];
    const next: Record_ = {
      ...(current ?? {}),
      [collectionKey]: nextRecords,
    };
    saveOwn(next);
  };

  const removeFromOwn = (id: string) => {
    if (state.kind !== "ok" || def.collectionKey === null) return;
    const collectionKey = def.collectionKey;
    const current = (state.ownDraft ?? state.layers.ownFile) as Record_ | null;
    if (current === null) return;
    const filtered = extractRecords(collectionKey, current).filter(
      (r) => String(r.id ?? "") !== id,
    );
    const next: Record_ = { ...current, [collectionKey]: filtered };
    saveOwn(next);
  };

  /** Copy a library record into this module's overlay. Deep-cloned so
   *  later edits don't accidentally mutate the library's in-memory
   *  data. Once imported, the record is just a regular own record —
   *  no link back to the library, no future tracking. */
  const importFromLibrary = (rec: Record_) => {
    const id = String(rec.id ?? "");
    if (!id) return;
    const cloned = JSON.parse(JSON.stringify(rec)) as Record_;
    upsertRecord(id, cloned);
  };

  const updateSingleton = (updated: Record_ | null) => {
    saveOwn(updated);
  };

  const onDiscardDraft = () => {
    if (!hasDraft(moduleId, modelKey)) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(discardDraftConfirmMessage(def.fileName))
    ) {
      return;
    }
    discardDraft(moduleId, modelKey);
    setState((s) =>
      s.kind === "ok" ? { ...s, ownDraft: null } : s,
    );
    setEditingId(null);
    setCreating(false);
  };

  const onExport = () => {
    if (state.kind !== "ok" || !derived) return;
    const payload = derived.ownEffective;
    if (payload === null) return; // nothing to export
    downloadJson(def.fileName, payload);
  };

  const onPublish = async () => {
    if (state.kind !== "ok" || !derived) return;
    const payload = derived.ownEffective;
    if (payload === null) return;
    setPublishing(true);
    try {
      const res = await publishItems([
        {
          kind: "model",
          moduleId,
          modelKey,
          fileName: def.fileName,
          content: payload,
        },
      ]);
      const result = res.results[0];
      if (!result.ok) {
        window.alert(`Publish failed: ${result.error}`);
        return;
      }
      // Successful write — clear the draft so the editor reloads from
      // the on-disk file we just wrote. Re-fetch via the source so
      // the layered view reflects the new ownFile.
      discardDraft(moduleId, modelKey);
      const src = getEditorModuleSource();
      const fresh = await src.loadModelLayers(moduleId, modelKey);
      setState((s) =>
        s.kind === "ok"
          ? {
              ...s,
              layers: {
                inherited: (fresh.inherited as Record_ | null) ?? null,
                ownFile: (fresh.ownFile as Record_ | null) ?? null,
                parentId: fresh.parentId,
                usedLibraryIds: fresh.usedLibraryIds ?? [],
              },
              ownDraft: null,
            }
          : s,
      );
    } catch (e) {
      window.alert(
        `Publish error: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setPublishing(false);
    }
  };

  // ── render ────────────────────────────────────────────────────────
  if (state.kind === "loading")
    return <p className="p-4 text-parchment/80">Loading {def.label}…</p>;

  if (state.kind === "error") {
    return (
      <div className="p-4">
        <p className="text-ember">Failed to load {def.label}.</p>
        <p className="mt-2 font-mono text-sm text-parchment/80">
          {state.message}
        </p>
      </div>
    );
  }

  if (!derived) return null;

  const inheritedRecordsForTemplate = extractRecords(
    def.collectionKey ?? "",
    state.layers.inherited,
  );
  // Compose the template from (a) per-model extras that must always
  // surface as form fields and (b) the first available record from
  // the merged view (own draft first, then inherited). Spread order
  // puts the actual record AFTER the extras so existing values win;
  // extras only contribute fields that the record didn't carry.
  const extras = EXTRA_FIELD_DEFAULTS[modelKey];
  const baseTemplate =
    derived.records[0] ?? inheritedRecordsForTemplate[0] ?? undefined;
  const template: Record_ | undefined = baseTemplate
    ? extras
      ? { ...extras, ...baseTemplate }
      : baseTemplate
    : extras && Object.keys(extras).length > 0
      ? { ...extras }
      : undefined;
  const canExport = derived.ownEffective !== null;
  // Whether the table should grow a leading thumbnail column. Yes if
  // any displayed record or the template has a known sprite field.
  const hasSpriteColumn =
    derived.records.some((r) => recordHasSpriteField(r, modelKey)) ||
    (template ? recordHasSpriteField(template, modelKey) : false);
  // Suppress per-row provenance when there's no extends parent —
  // every record would be "new" and the badges would be noise. Used
  // libraries don't affect provenance because their records aren't
  // in the resolved view (they live in the import catalog).
  const showProvenance = state.layers.parentId !== undefined;

  // Union of every record's `tags` — feeds the RecordForm tag picker's
  // autocomplete so authors reuse existing labels instead of spawning
  // near-duplicates ("forest" vs "Forest") that would fragment the
  // grouping. Cheap; recomputed per render off the resolved records.
  const existingTags: string[] = (() => {
    const s = new Set<string>();
    for (const r of derived.records) {
      for (const x of normalizeTags((r as Record<string, unknown>)["tags"])) s.add(x);
    }
    return [...s].sort();
  })();

  // The records actually shown in the table = resolved records, narrowed
  // by the free-text filter and (when a sort column is active) reordered.
  // Meta computations above (existingTags, sprite column, presentIds)
  // intentionally keep using the FULL `derived.records` so filtering the
  // view never changes autocomplete suggestions or library de-duping.
  const isEncounters = modelKey === "encounters";
  const isNpcs = modelKey === "npcs";
  // NPC tag categories actually present (from sprites + manual tags),
  // in category order with values sorted — feeds the category dropdowns.
  const npcCategoryValues: [string, string[]][] = isNpcs
    ? SPRITE_TAG_CATEGORIES.map((cat): [string, string[]] => {
        const vals = new Set<string>();
        for (const r of derived.records) {
          for (const t of npcCategoryTags(r)) {
            if (t.category === cat) vals.add(t.value);
          }
        }
        return [cat, [...vals].sort()];
      }).filter(([, vals]) => vals.length > 0)
    : [];
  const anyCategoryFilter = Object.values(categoryFilters).some(Boolean);
  // Difficulty tiers actually present in the data (encounters only),
  // kept in Easy→Deadly order so the dropdown reads naturally.
  const availableDifficulties: string[] = isEncounters
    ? DIFFICULTY_TIERS.filter((d) =>
        derived.records.some((r) => encounterDifficultyTier(r["level"]) === d),
      )
    : [];
  const NONE = "(none)";
  const fieldValue = (r: Record_, field: string): string => {
    const v = r[field];
    return v === undefined || v === null || String(v).trim() === "" ? NONE : String(v).trim();
  };
  const fieldFilterValues: [{ field: string; label: string }, string[]][] = (def.filters ?? [])
    .map((f): [{ field: string; label: string }, string[]] => {
      const vals = new Set(derived.records.map((r) => fieldValue(r, f.field)));
      return [f, [...vals].sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : a.localeCompare(b)))];
    })
    .filter(([, vals]) => vals.length > 1);
  const anyFieldFilter = Object.values(fieldFilters).some(Boolean);
  const visibleRecords: Record_[] = (() => {
    let rows = derived.records;
    for (const [field, val] of Object.entries(fieldFilters)) {
      if (val) rows = rows.filter((r) => fieldValue(r, field) === val);
    }
    const q = query.trim().toLowerCase();
    if (q) {
      rows = rows.filter((r) => recordMatchesQuery(r, def, q));
    }
    if (isEncounters && difficultyFilter) {
      rows = rows.filter(
        (r) => encounterDifficultyTier(r["level"]) === difficultyFilter,
      );
    }
    if (tagFilter) {
      rows = rows.filter((r) => recordHasTag(r, tagFilter));
    }
    if (isNpcs) {
      for (const [cat, val] of Object.entries(categoryFilters)) {
        if (!val) continue;
        rows = rows.filter((r) =>
          npcCategoryTags(r).some((t) => t.category === cat && t.value === val),
        );
      }
    }
    if (sortField) {
      const dir = sortDir === "asc" ? 1 : -1;
      rows = [...rows].sort((a, b) => compareByField(a, b, sortField) * dir);
    }
    return rows;
  })();
  // Group into collapsible tag sections only in the natural (unsorted)
  // order — sorting flattens the table so the sort is global, and an
  // active tag filter already narrows to one tag so grouping by tag
  // would be redundant.
  const grouped = isGroupedModel(modelKey) && !sortField && !tagFilter;
  // Default the collapsible tag sections to COLLAPSED the first time a
  // grouped model's records are available, so the list opens compact and
  // the author drills in. Re-running setState during render (guarded by
  // the ref) is React's endorsed pattern for resetting state when a key
  // input changes; the ref keys on modelKey so the author's manual
  // toggles survive filters + re-renders, and a different model re-seeds.
  if (
    isGroupedModel(modelKey) &&
    derived.records.length > 0 &&
    seededCollapseFor.current !== (modelKey ?? "")
  ) {
    seededCollapseFor.current = modelKey ?? "";
    const paths = new Set<string>();
    for (const r of derived.records) {
      const raw = groupTagOf(modelKey, r) ?? "(untagged)";
      const segs = raw.split(":").map((s) => s.trim()).filter(Boolean);
      let path = "";
      for (const seg of segs.length > 0 ? segs : ["(untagged)"]) {
        path = path ? `${path}: ${seg}` : seg;
        paths.add(path);
      }
    }
    setCollapsedTags(paths);
  }
  const toggleSort = (field: string) => {
    if (sortField !== field) {
      setSortField(field);
      setSortDir("asc");
    } else if (sortDir === "asc") {
      setSortDir("desc");
    } else {
      setSortField(null); // third click clears back to grouped/natural
    }
  };

  // Compute the available-from-libraries catalog: each library's
  // records, filtered to exclude ids already present in the resolved
  // view (inherited or own). Once a record is imported into own,
  // it disappears from this list.
  const presentIds = new Set<string>();
  if (def.collectionKey !== null) {
    for (const r of derived.records) {
      const id = String(r.id ?? "");
      if (id) presentIds.add(id);
    }
  }
  const availableCatalog =
    def.collectionKey === null
      ? []
      : state.catalog
          .map((entry) => ({
            libraryId: entry.libraryId,
            records: entry.records.filter((r) => {
              const id = String(r.id ?? "");
              return id && !presentIds.has(id);
            }),
          }))
          .filter((entry) => entry.records.length > 0);

  return (
    <div className="p-4">
      <Header
        def={def}
        counts={derived.counts}
        isDraft={derived.isDraft}
        isSingleton={def.collectionKey === null}
        parentId={state.layers.parentId}
        usedLibraryIds={state.layers.usedLibraryIds}
        showProvenance={showProvenance}
        canExport={canExport}
        canPublish={canExport && publishAvailable === true && derived.isDraft}
        publishing={publishing}
        onAdd={
          def.collectionKey === null || def.readOnlyNote
            ? undefined
            : () => {
                setCreating(true);
                setEditingId(null);
                setOpenId(null);
              }
        }
        onDiscardDraft={derived.isDraft ? onDiscardDraft : undefined}
        onExport={onExport}
        onPublish={onPublish}
      />
      {derived.isDraft ? <DraftBanner /> : null}
      {def.readOnlyNote ? (
        <p className="mt-3 rounded border border-sky-400/30 bg-sky-950/30 px-3 py-2 text-sm text-parchment/85">
          <span className="mr-1.5 font-semibold text-sky-200">Read only.</span>
          {def.readOnlyNote.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : <span key={i}>{part}</span>))}
        </p>
      ) : null}

      {/* Singleton */}
      {def.collectionKey === null ? (
        <SingletonView
          moduleId={moduleId}
          displayed={derived.displayedSingleton}
          inherited={derived.inheritedSingleton}
          ownEffective={derived.ownEffective as Record_ | null}
          provenance={showProvenance ? derived.singletonProvenance : null}
          editing={editingId === "__singleton__"}
          modelKey={modelKey}
          onStartEdit={() => setEditingId("__singleton__")}
          onCancelEdit={() => setEditingId(null)}
          onSave={(updated) => {
            updateSingleton(updated);
            setEditingId(null);
          }}
          onRevert={() => {
            updateSingleton(null);
          }}
        />
      ) : (
        <>
          {creating ? (
            <div className="mt-4">
              <p className="mb-2 text-sm text-parchment/85">New record</p>
              <RecordForm
                record={
                  modelKey === "fragments"
                    ? NEW_FRAGMENT
                    : {
                        ...blankFromTemplate(template),
                        ...structuredClone(EXTRA_FIELD_DEFAULTS[modelKey] ?? {}),
                      }
                }
                template={template}
                submitLabel="Create"
                modelKey={modelKey}
                moduleId={moduleId}
                existingTags={existingTags}
                existingRecords={derived.records}
                onSave={(rec) => {
                  const newId = String(rec.id ?? "");
                  if (newId) upsertRecord(newId, rec);
                  setCreating(false);
                  setOpenId(newId);
                }}
                onCancel={() => setCreating(false)}
              />
            </div>
          ) : null}

          {def.collectionKey !== null && derived.records.length > 0 ? (
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Filter ${def.label.toLowerCase()}…`}
                className="min-w-[12rem] flex-1 rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-sm text-parchment placeholder:text-parchment/50 focus:border-parchment/60 focus:outline-none"
              />
              {availableDifficulties.length > 0 ? (
                <select
                  value={difficultyFilter}
                  onChange={(e) => setDifficultyFilter(e.target.value)}
                  title="Filter by difficulty"
                  className={`shrink-0 rounded border bg-ink/50 px-2 py-1 text-sm focus:outline-none ${
                    difficultyFilter
                      ? "border-ember/50 text-parchment"
                      : "border-parchment/20 text-parchment/85"
                  }`}
                >
                  <option value="">All difficulties</option>
                  {availableDifficulties.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              ) : null}
              {existingTags.length > 0 ? (
                <select
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  title="Filter by tag"
                  className={`shrink-0 rounded border bg-ink/50 px-2 py-1 text-sm focus:outline-none ${
                    tagFilter
                      ? "border-ember/50 text-parchment"
                      : "border-parchment/20 text-parchment/85"
                  }`}
                >
                  <option value="">All tags</option>
                  {existingTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              ) : null}
              {fieldFilterValues.map(([f, vals]) => {
                const v = fieldFilters[f.field] ?? "";
                return (
                  <select
                    key={f.field}
                    value={v}
                    onChange={(e) => setFieldFilters((prev) => ({ ...prev, [f.field]: e.target.value }))}
                    title={`Filter by ${f.label}`}
                    className={`shrink-0 rounded border bg-ink/50 px-2 py-1 text-sm focus:outline-none ${
                      v ? "border-ember/50 text-parchment" : "border-parchment/20 text-parchment/85"
                    }`}
                  >
                    <option value="">Any {f.label}</option>
                    {vals.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                );
              })}
              {anyFieldFilter ? (
                <button
                  type="button"
                  onClick={() => setFieldFilters({})}
                  className="shrink-0 rounded border border-parchment/20 px-2 py-1 text-[13px] text-parchment/80 hover:bg-ink/40 hover:text-parchment/90"
                >
                  Clear filters
                </button>
              ) : null}
              {npcCategoryValues.map(([cat, vals]) => {
                const v = categoryFilters[cat] ?? "";
                return (
                  <select
                    key={cat}
                    value={v}
                    onChange={(e) =>
                      setCategoryFilters((prev) => ({
                        ...prev,
                        [cat]: e.target.value,
                      }))
                    }
                    title={`Filter by ${cat.toLowerCase()} (from the sprite's file name)`}
                    className={`shrink-0 rounded border bg-ink/50 px-2 py-1 text-sm focus:outline-none ${
                      v
                        ? "border-ember/50 text-parchment"
                        : "border-parchment/20 text-parchment/85"
                    }`}
                  >
                    <option value="">Any {cat.toLowerCase()}</option>
                    {vals.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                );
              })}
              {anyCategoryFilter ? (
                <button
                  type="button"
                  onClick={() => setCategoryFilters({})}
                  className="shrink-0 rounded border border-parchment/20 px-2 py-1 text-[13px] text-parchment/80 hover:bg-ink/40 hover:text-parchment/90"
                  title="Clear the race / gender / role / detail filters"
                >
                  Clear tags
                </button>
              ) : null}
              {query.trim() || difficultyFilter || tagFilter || anyCategoryFilter || anyFieldFilter ? (
                <span className="shrink-0 text-[13px] text-parchment/65">
                  {visibleRecords.length} of {derived.records.length}
                </span>
              ) : null}
              {sortField ? (
                <button
                  type="button"
                  onClick={() => setSortField(null)}
                  className="shrink-0 rounded border border-parchment/20 px-2 py-1 text-[13px] text-parchment/80 hover:bg-ink/40 hover:text-parchment/90"
                  title="Clear sort and return to the grouped/natural order"
                >
                  Clear sort
                </button>
              ) : null}
              {grouped
                ? (() => {
                    const UNTAGGED = "(untagged)";
                    // Every node path in the tag tree (e.g. "shop" and
                    // "shop: Armorer") so "Collapse all" flips the whole
                    // nested tree, not just the leaf tags.
                    const allTags = new Set<string>();
                    for (const r of visibleRecords) {
                      const raw = groupTagOf(modelKey, r) ?? UNTAGGED;
                      const segs = raw.split(":").map((s) => s.trim()).filter(Boolean);
                      let path = "";
                      for (const seg of segs.length > 0 ? segs : [UNTAGGED]) {
                        path = path ? `${path}: ${seg}` : seg;
                        allTags.add(path);
                      }
                    }
                    if (allTags.size <= 1) return null;
                    const allCollapsed = collapsedTags.size >= allTags.size;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedTags(allCollapsed ? new Set() : allTags)
                        }
                        className="shrink-0 rounded border border-parchment/20 px-2 py-1 text-[13px] uppercase tracking-wide text-parchment/80 hover:bg-ink/40 hover:text-parchment/90"
                        title={
                          allCollapsed
                            ? "Expand every tag section"
                            : "Collapse every tag section"
                        }
                      >
                        {allCollapsed ? "Expand all" : "Collapse all"}
                      </button>
                    );
                  })()
                : null}
            </div>
          ) : null}

          <div className="mt-4 overflow-auto rounded border border-parchment/10">
            <table className="w-full text-left text-sm">
              <thead className="bg-ink/60 text-parchment/85">
                <tr>
                  <th className="w-6 px-2 py-1"></th>
                  {hasSpriteColumn ? (
                    <th className="w-12 px-2 py-1"></th>
                  ) : null}
                  {def.columns.map((c) => {
                    const active = sortField === c.field;
                    return (
                      <th
                        key={c.field}
                        onClick={() => toggleSort(c.field)}
                        className="cursor-pointer select-none px-2 py-1 font-semibold hover:text-parchment"
                        title={`Sort by ${c.label}`}
                      >
                        {c.label}
                        <span className="ml-1 text-parchment/60">
                          {active ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                        </span>
                      </th>
                    );
                  })}
                  <th className="w-24 px-2 py-1"></th>
                </tr>
              </thead>
              {(() => {
                // Total cells per row — used by tag-header colSpan so
                // the header spans the whole table width.
                const totalCols =
                  2 + def.columns.length + (hasSpriteColumn ? 1 : 0);
                // Helper that produces the <RowGroup> for one record so
                // both the grouped (tile palette) and flat paths render
                // identical rows.
                const renderRow = (r: Record_, i: number) => {
                  const id = String(r.id ?? i);
                  const isOpen = openId === id;
                  const isEditing = editingId === id;
                  return (
                    <RowGroup
                      moduleId={moduleId}
                      key={id}
                      record={r}
                      isOpen={isOpen}
                      isEditing={isEditing}
                      provenance={derived.rowProv.get(id) ?? "inherited"}
                      showProvenance={showProvenance}
                      hasSpriteColumn={hasSpriteColumn}
                      modelKey={modelKey}
                      onToggle={() => {
                        if (isEditing) return;
                        setOpenId(isOpen ? null : id);
                      }}
                      onStartEdit={() => {
                        setEditingId(id);
                        setOpenId(id);
                      }}
                      onCancelEdit={() => setEditingId(null)}
                      onSaveEdit={(updated) => {
                        upsertRecord(id, updated);
                        setEditingId(null);
                      }}
                      onRevert={() => {
                        removeFromOwn(id);
                        setEditingId(null);
                        if (openId === id) setOpenId(null);
                      }}
                      def={def}
                      template={template ?? r}
                      existingTags={existingTags}
                      existingRecords={derived.records}
                      readOnly={!!def.readOnlyNote}
                    />
                  );
                };
                // Tile Palette gets tag-grouped, collapsible sections —
                // mirrors the bucketing used by the MapEditor's tile
                // palette side panel so authors see the same structure
                // in both views.
                if (grouped) {
                  const UNTAGGED = "(untagged)";
                  // Build a nested tree from the group tag, split on ":"
                  // so a tag like "shop: Armorer" nests as Shop › Armorer
                  // with the tiles at the leaf. A node can hold both child
                  // nodes and records that sit directly at its level.
                  interface GNode {
                    label: string;
                    path: string;
                    recs: Array<{ rec: Record_; idx: number }>;
                    children: GNode[];
                  }
                  const root: GNode = { label: "", path: "", recs: [], children: [] };
                  const byPath = new Map<string, GNode>();
                  visibleRecords.forEach((r, i) => {
                    const raw = groupTagOf(modelKey, r) ?? UNTAGGED;
                    const segs = raw.split(":").map((s) => s.trim()).filter(Boolean);
                    let parent = root;
                    let path = "";
                    for (const seg of segs.length > 0 ? segs : [UNTAGGED]) {
                      path = path ? `${path}: ${seg}` : seg;
                      let node = byPath.get(path);
                      if (!node) {
                        node = { label: seg, path, recs: [], children: [] };
                        byPath.set(path, node);
                        parent.children.push(node);
                      }
                      parent = node;
                    }
                    parent.recs.push({ rec: r, idx: i });
                  });
                  const sortNodes = (nodes: GNode[]): void => {
                    nodes.sort((a, b) =>
                      a.label === UNTAGGED
                        ? 1
                        : b.label === UNTAGGED
                          ? -1
                          : a.label.localeCompare(b.label),
                    );
                    for (const n of nodes) sortNodes(n.children);
                  };
                  sortNodes(root.children);
                  const countNode = (n: GNode): number =>
                    n.recs.length +
                    n.children.reduce((s, c) => s + countNode(c), 0);
                  const emit = (nodes: GNode[], depth: number): ReactNode[] => {
                    const out: ReactNode[] = [];
                    for (const node of nodes) {
                      const isCollapsed = collapsedTags.has(node.path);
                      const count = countNode(node);
                      out.push(
                        <tr
                          key={`tag-${node.path}`}
                          className="cursor-pointer border-t border-parchment/10 bg-ink/40 hover:bg-ink/55"
                          onClick={() =>
                            setCollapsedTags((prev) => {
                              const next = new Set(prev);
                              if (next.has(node.path)) next.delete(node.path);
                              else next.add(node.path);
                              return next;
                            })
                          }
                          title={
                            isCollapsed
                              ? `Expand "${node.path}"`
                              : `Collapse "${node.path}"`
                          }
                        >
                          <td
                            colSpan={totalCols}
                            className="py-1 pr-2 text-[13px] uppercase tracking-wide text-parchment/85"
                            style={{ paddingLeft: 8 + depth * 16 }}
                          >
                            <span className="mr-2 text-parchment/75">
                              {isCollapsed ? "▸" : "▾"}
                            </span>
                            <span className="text-parchment/85">{node.label}</span>
                            <span className="ml-2 normal-case tracking-normal text-parchment/65">
                              {count}
                              {count === 1 ? " entry" : " entries"}
                            </span>
                          </td>
                        </tr>,
                      );
                      if (!isCollapsed) {
                        out.push(...emit(node.children, depth + 1));
                        for (const { rec, idx } of node.recs) {
                          out.push(renderRow(rec, idx));
                        }
                      }
                    }
                    return out;
                  };
                  return <tbody>{emit(root.children, 0)}</tbody>;
                }
                return (
                  <tbody>
                    {visibleRecords.length === 0 ? (
                      <tr>
                        <td
                          colSpan={totalCols}
                          className="px-2 py-3 text-center text-[13px] text-parchment/65"
                        >
                          {query.trim()
                            ? `No matches for “${query}”.`
                            : "No matches for the current filters."}
                        </td>
                      </tr>
                    ) : (
                      visibleRecords.map((r, i) => renderRow(r, i))
                    )}
                  </tbody>
                );
              })()}
            </table>
          </div>

          {availableCatalog.length > 0 ? (
            <LibraryCatalog
              entries={availableCatalog}
              def={def}
              modelKey={modelKey}
              onImport={importFromLibrary}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

/** Does this record have any known sprite-typed field with a value?
 *  Used to decide whether the browse table grows a thumbnail column. */
function recordHasSpriteField(record: Record_, modelKey?: string): boolean {
  for (const key of Object.keys(record)) {
    if (getSpriteFieldConfig(key, modelKey) !== null) return true;
  }
  return false;
}

/** Renders a small sprite thumbnail for a row. The main image is the
 *  record's first known sprite field OTHER than `background_sprite`;
 *  when the record also has a `background_sprite` (map tiles drawn over
 *  a floor / wall), it's drawn underneath, so the thumbnail looks like
 *  the painted cell. Renders an empty slot when nothing resolves.
 *  Tracks broken-image state in React (not via direct DOM mutation) so
 *  the hidden flag clears when src changes to a working URL. */
function RecordSpriteThumb({
  record,
  modelKey,
}: {
  record: Record_;
  modelKey?: string;
}) {
  let src: string | null = null;
  let alt = "";
  let bgSrc: string | null = null;
  for (const [key, value] of Object.entries(record)) {
    const config = getSpriteFieldConfig(key, modelKey);
    if (!config) continue;
    if (typeof value !== "string" || !value.trim()) continue;
    if (key === "background_sprite") {
      bgSrc = bgSrc ?? resolveSpritePath(value, config);
      continue;
    }
    if (src) continue;
    src = resolveSpritePath(value, config);
    if (src) alt = value;
  }
  // A tile with only a background still shows something.
  if (!src && bgSrc) {
    src = bgSrc;
    bgSrc = null;
  }
  const [broken, setBroken] = useState(false);
  const [bgBroken, setBgBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
    setBgBroken(false);
  }, [src, bgSrc]);
  return (
    <div className="relative h-8 w-8 shrink-0 rounded border border-parchment/10 bg-ink/80">
      {bgSrc && !bgBroken ? (
        <img
          src={bgSrc}
          alt=""
          width={32}
          height={32}
          style={{ imageRendering: "pixelated" }}
          className="absolute inset-0 h-8 w-8 object-contain"
          onError={() => setBgBroken(true)}
        />
      ) : null}
      {src && !broken ? (
        <img
          src={src}
          alt={alt}
          width={32}
          height={32}
          style={{ imageRendering: "pixelated" }}
          className="relative h-8 w-8 object-contain"
          onError={() => setBroken(true)}
        />
      ) : null}
    </div>
  );
}

function blankFromTemplate(template?: Record_): Record_ {
  if (!template) return { id: "", name: "" };
  const out: Record_ = {};
  for (const [k, v] of Object.entries(template)) {
    if (k === "_comment") continue;
    if (typeof v === "string") out[k] = "";
    else if (typeof v === "number") out[k] = 0;
    else if (typeof v === "boolean") out[k] = false;
    else if (Array.isArray(v)) out[k] = [];
    else if (v !== null && typeof v === "object") out[k] = {};
    else out[k] = null;
  }
  return out;
}

function ProvenanceBadge({ kind }: { kind: RowProvenance }) {
  if (kind === "new") {
    return (
      <span
        title="This record exists only in this module — not in any ancestor."
        className="rounded bg-ember/40 px-1.5 py-0.5 text-xs uppercase tracking-wide text-parchment/95"
      >
        new
      </span>
    );
  }
  if (kind === "overridden") {
    return (
      <span
        title="This module overrides an inherited record with the same id."
        className="rounded bg-ember/25 px-1.5 py-0.5 text-xs uppercase tracking-wide text-parchment/90"
      >
        override
      </span>
    );
  }
  return (
    <span
      title="Inherited from an ancestor module — this module hasn't modified it."
      className="rounded bg-parchment/10 px-1.5 py-0.5 text-xs uppercase tracking-wide text-parchment/75"
    >
      inherited
    </span>
  );
}

function Header({
  def,
  counts,
  isDraft,
  isSingleton,
  parentId,
  usedLibraryIds,
  showProvenance,
  canExport,
  canPublish,
  publishing,
  onAdd,
  onDiscardDraft,
  onExport,
  onPublish,
}: {
  def: (typeof MODELS)[ModelKey];
  counts: { total: number; inherited: number; overridden: number; own: number };
  isDraft: boolean;
  isSingleton: boolean;
  parentId?: string;
  usedLibraryIds: string[];
  showProvenance: boolean;
  canExport: boolean;
  canPublish: boolean;
  publishing: boolean;
  onAdd?: () => void;
  onDiscardDraft?: () => void;
  onExport: () => void;
  onPublish: () => void;
}) {
  return (
    <header className="flex flex-wrap items-baseline justify-between gap-3">
      <div>
        <h1 className="font-display text-3xl text-parchment">{def.label}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-parchment/80">
          {!isSingleton ? (
            <span>
              {counts.total} records
              {showProvenance &&
              counts.inherited + counts.overridden + counts.own > 0 ? (
                <span className="ml-1 text-parchment/65">
                  ({counts.inherited} inherited
                  {counts.overridden ? `, ${counts.overridden} overridden` : ""}
                  {counts.own ? `, ${counts.own} new` : ""})
                </span>
              ) : null}
            </span>
          ) : null}
          {parentId ? (
            <>
              {!isSingleton ? (
                <span className="text-parchment/60">·</span>
              ) : null}
              <span>
                inherits from{" "}
                <span className="text-parchment/85">{parentId}</span>
              </span>
            </>
          ) : null}
          {usedLibraryIds.length > 0 ? (
            <>
              <span className="text-parchment/60">·</span>
              <span>
                library:{" "}
                {usedLibraryIds.map((id, i) => (
                  <span key={id}>
                    <span className="text-parchment/85">{id}</span>
                    {i < usedLibraryIds.length - 1 ? ", " : ""}
                  </span>
                ))}
              </span>
            </>
          ) : null}
          <span className="text-parchment/60">·</span>
          <span>{def.fileName}</span>
          {isDraft ? (
            <span className="rounded bg-ember/30 px-2 py-0.5 text-[13px] text-parchment/90">
              draft active
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {onAdd ? (
          <button
            type="button"
            onClick={onAdd}
            className="rounded border border-parchment/30 px-3 py-1 text-sm text-parchment/90 hover:bg-ink/40"
          >
            + New {singularModelLabel(def.key)}
          </button>
        ) : null}
        {onDiscardDraft ? (
          <button
            type="button"
            onClick={onDiscardDraft}
            className="rounded border border-parchment/20 px-3 py-1 text-sm text-parchment/85 hover:bg-ink/40"
          >
            Discard draft
          </button>
        ) : null}
        {def.readOnlyNote ? null : (
        <button
          type="button"
          onClick={onExport}
          disabled={!canExport}
          title={
            canExport
              ? "Download the overlay file for this module"
              : "Nothing to export — this module has no overrides for this model"
          }
          className="rounded border border-parchment/30 px-3 py-1 text-sm text-parchment/90 hover:bg-ink/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          ⬇ Export
        </button>
        )}
        {canPublish && !def.readOnlyNote ? (
          <button
            type="button"
            onClick={onPublish}
            disabled={publishing}
            title="Write this model's overlay directly to disk via the local publish-server."
            className="rounded border border-ember/60 bg-ember/30 px-3 py-1 text-sm text-parchment hover:bg-ember/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {publishing ? "Publishing…" : "Publish"}
          </button>
        ) : null}
      </div>
    </header>
  );
}

function SingletonView({
  displayed,
  inherited,
  ownEffective,
  provenance,
  editing,
  modelKey,
  moduleId,
  onStartEdit,
  onCancelEdit,
  onSave,
  onRevert,
}: {
  displayed: Record_ | null;
  inherited: Record_ | null;
  ownEffective: Record_ | null;
  provenance: RowProvenance | null;
  editing: boolean;
  modelKey?: string;
  moduleId?: string;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: (updated: Record_) => void;
  onRevert: () => void;
}) {
  return (
    <div className="mt-4">
      {provenance ? (
        <div className="mb-2 flex items-center gap-2">
          <ProvenanceBadge kind={provenance} />
          {provenance === "inherited" ? (
            <span className="text-[13px] text-parchment/75">
              Editing will create an override in this module.
            </span>
          ) : null}
        </div>
      ) : null}
      {editing ? (
        <RecordForm
          record={displayed ?? inherited ?? {}}
          modelKey={modelKey}
          moduleId={moduleId}
          onSave={onSave}
          onCancel={onCancelEdit}
        />
      ) : (
        <>
          <RecordSummary record={displayed} />
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={onStartEdit}
              className="rounded border border-ember/60 bg-ember/30 px-3 py-1 text-sm text-parchment hover:bg-ember/50"
            >
              Edit
            </button>
            {ownEffective !== null && inherited !== null ? (
              <button
                type="button"
                onClick={onRevert}
                className="rounded border border-parchment/30 px-3 py-1 text-sm text-parchment/80 hover:bg-ink/40"
                title="Drop this module's override and use the inherited record."
              >
                Revert to inherited
              </button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

/** Substring match of `q` (already lower-cased) against a record's id,
 *  every displayed column value (post-format), and its tags. Powers the
 *  browse-table filter box. */
function recordMatchesQuery(
  r: Record_,
  def: (typeof MODELS)[ModelKey],
  q: string,
): boolean {
  const hay: string[] = [String(r.id ?? "")];
  for (const c of def.columns) {
    const v = r[c.field];
    hay.push(
      c.compute
        ? c.compute(r)
        : c.format
          ? c.format(v)
          : v == null
            ? ""
            : String(v),
    );
  }
  const tags = r["tags"];
  if (Array.isArray(tags)) hay.push(tags.join(" "));
  return hay.join("  ").toLowerCase().includes(q);
}

/** Read a column's value off a record, supporting dotted paths
 *  (e.g. "stat_modifiers.strength") for columns whose display is driven
 *  by a `compute` accessor over a nested object. A plain key falls back
 *  to a direct lookup, preserving the original behavior. */
function resolveField(r: Record_, field: string): unknown {
  if (!field.includes(".")) return r[field];
  return field
    .split(".")
    .reduce<unknown>(
      (o, k) =>
        o != null && typeof o === "object"
          ? (o as Record<string, unknown>)[k]
          : undefined,
      r,
    );
}

/** Comparator for click-to-sort. Numbers sort numerically, arrays
 *  (e.g. tags) by their first entry, everything else lexically. Empty /
 *  missing values sort last so untagged rows sink to the bottom. */
function compareByField(a: Record_, b: Record_, field: string): number {
  const av = resolveField(a, field);
  const bv = resolveField(b, field);
  const aEmpty = av == null || (Array.isArray(av) && av.length === 0);
  const bEmpty = bv == null || (Array.isArray(bv) && bv.length === 0);
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  if (typeof av === "number" && typeof bv === "number") return av - bv;
  const as = (Array.isArray(av) ? String(av[0] ?? "") : String(av)).toLowerCase();
  const bs = (Array.isArray(bv) ? String(bv[0] ?? "") : String(bv)).toLowerCase();
  return as.localeCompare(bs);
}

/** Models whose table is split into collapsible sections. Tile
 *  palette groups by its singular `tag`; encounters AND monsters group
 *  by their `theme` (devil, undead, animal, …) rather than tags. */
function isGroupedModel(modelKey: string | undefined): boolean {
  return (
    modelKey === "map_tiles" ||
    modelKey === "encounters" ||
    modelKey === "monsters" ||
    modelKey === "items" ||
    modelKey === "abilities" ||
    modelKey === "spells"
  );
}

/** An NPC's categorized tags: derived from its sprite's file name,
 *  plus any hand-added "Category: Value" editor tags. */
function npcCategoryTags(r: Record_): SpriteTag[] {
  const out = spriteTags(typeof r["sprite"] === "string" ? r["sprite"] : "");
  for (const t of normalizeTags(r["tags"])) {
    const parsed = parseCategoryTag(t);
    if (
      parsed &&
      !out.some((o) => o.category === parsed.category && o.value === parsed.value)
    ) {
      out.push(parsed);
    }
  }
  return out;
}

/** True when a record carries `tag` — checks the `tags` array (when
 *  present) and the singular `tag` (tile palette). */
function recordHasTag(r: Record_, tag: string): boolean {
  if (normalizeTags(r["tags"]).includes(tag)) return true;
  return r["tag"] === tag;
}

/** The section key a record belongs under, or null → "(untagged)". */
function groupTagOf(modelKey: string | undefined, r: Record_): string | null {
  if (modelKey === "map_tiles") {
    const t = r["tag"];
    return typeof t === "string" && t.trim() ? t : null;
  }
  if (modelKey === "encounters" || modelKey === "monsters") {
    // Encounters and monsters group by `theme` (devil, undead,
    // animal, …) — it also drives themed-dungeon encounter picks. With
    // no theme set, fall back to the first editor tag so freshly
    // tagged records don't all land in "(untagged)".
    const t = r["theme"];
    if (typeof t === "string" && t.trim()) return t;
    return normalizeTags(r["tags"])[0] ?? null;
  }
  if (modelKey === "items") {
    // Items group by `category` (weapons, armors, general, …).
    const c = r["category"];
    return typeof c === "string" && c.trim() ? c : null;
  }
  if (modelKey === "abilities") {
    // Abilities group by `type` (class, race, …).
    const t = r["type"];
    return typeof t === "string" && t.trim() ? t : null;
  }
  if (modelKey === "spells") {
    // Spells group by `casting_type` catalog (sorcerer, priest, …).
    // Tolerate either a plain string or an array (first entry).
    const c = r["casting_type"];
    if (typeof c === "string" && c.trim()) return c;
    if (Array.isArray(c)) {
      const first = c.find((x) => typeof x === "string" && x.trim());
      return typeof first === "string" ? first : null;
    }
    return null;
  }
  return null;
}

function RowGroup({
  record,
  isOpen,
  isEditing,
  provenance,
  showProvenance,
  hasSpriteColumn,
  modelKey,
  moduleId,
  onToggle,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onRevert,
  def,
  template,
  existingTags = [],
  existingRecords,
  readOnly = false,
}: {
  record: Record_;
  isOpen: boolean;
  isEditing: boolean;
  provenance: RowProvenance;
  showProvenance: boolean;
  hasSpriteColumn: boolean;
  modelKey?: string;
  moduleId?: string;
  onToggle: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (updated: Record_) => void;
  onRevert: () => void;
  def: (typeof MODELS)[ModelKey];
  template: Record_;
  existingTags?: string[];
  existingRecords?: ReadonlyArray<Record_>;
  readOnly?: boolean;
}) {
  return (
    <>
      <tr
        className={`cursor-pointer border-t border-parchment/5 ${
          isOpen ? "bg-ember/10" : "hover:bg-ink/30"
        }`}
        onClick={onToggle}
      >
        <td className="px-2 py-1 text-parchment/70">{isOpen ? "▾" : "▸"}</td>
        {hasSpriteColumn ? (
          <td className="px-2 py-1">
            <RecordSpriteThumb record={record} modelKey={modelKey} />
          </td>
        ) : null}
        {def.columns.map((c) => {
          const v = record[c.field];
          const display = c.compute
            ? c.compute(record)
            : c.format
              ? c.format(v)
              : v == null
                ? ""
                : String(v);
          return (
            <td
              key={c.field}
              className="max-w-md truncate px-2 py-1 text-parchment/90"
            >
              {display}
            </td>
          );
        })}
        <td className="px-2 py-1 text-right">
          {showProvenance ? <ProvenanceBadge kind={provenance} /> : null}
        </td>
      </tr>
      {isOpen && (
        <tr className="border-t border-parchment/5">
          <td></td>
          {hasSpriteColumn ? <td></td> : null}
          <td colSpan={def.columns.length + 1} className="px-2 pb-3">
            {isEditing ? (
              <RecordForm
                record={record}
                template={template}
                modelKey={modelKey}
                moduleId={moduleId}
                existingTags={existingTags}
                existingRecords={existingRecords}
                onSave={onSaveEdit}
                onCancel={onCancelEdit}
              />
            ) : (
              <div>
                <RecordSummary record={record} />
                <div className={readOnly ? "hidden" : "mt-2 flex items-center gap-2"}>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onStartEdit();
                    }}
                    className="rounded border border-ember/60 bg-ember/30 px-3 py-1 text-sm text-parchment hover:bg-ember/50"
                  >
                    Edit
                  </button>
                  {showProvenance && provenance === "overridden" ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRevert();
                      }}
                      className="rounded border border-parchment/30 px-3 py-1 text-sm text-parchment/80 hover:bg-ink/40"
                      title="Drop this module's override and use the inherited record."
                    >
                      Revert to inherited
                    </button>
                  ) : null}
                  {provenance === "new" ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (
                          typeof window !== "undefined" &&
                          !window.confirm(
                            deleteRecordConfirmMessage({
                              kind: singularModelLabel(def.key).toLowerCase(),
                              name: String(record.id ?? ""),
                              fileName: def.fileName,
                            }),
                          )
                        )
                          return;
                        onRevert();
                      }}
                      className="rounded border border-parchment/30 px-3 py-1 text-sm text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
                      title="Delete this record from this module's file."
                    >
                      Delete
                    </button>
                  ) : null}
                </div>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

/** Catalog of library records the author can import into this module.
 *  Grouped by library; ids already in the resolved view are filtered
 *  out by the caller. Click Import → record gets copied into the
 *  module's own file as a regular new record. From that point on the
 *  record is "native" to this module — no link back to the library,
 *  no future tracking. */
function LibraryCatalog({
  entries,
  def,
  modelKey,
  onImport,
}: {
  entries: Array<{
    libraryId: string;
    records: Record_[];
  }>;
  def: (typeof MODELS)[ModelKey];
  modelKey?: string;
  onImport: (record: Record_) => void;
}) {
  const total = entries.reduce((sum, e) => sum + e.records.length, 0);
  // Same column heuristic as the main table: show the thumb column
  // if any library record carries a known sprite field.
  const hasSpriteColumn = entries.some((e) =>
    e.records.some((r) => recordHasSpriteField(r, modelKey)),
  );
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-[13px] uppercase tracking-wide text-parchment/65">
        Available from libraries
        <span className="ml-2 text-parchment/55 normal-case tracking-normal">
          ({total} record{total === 1 ? "" : "s"} ready to import)
        </span>
      </h2>
      <div className="space-y-3">
        {entries.map((entry) => (
          <div
            key={entry.libraryId}
            className="overflow-auto rounded border border-parchment/10 bg-ink/20"
          >
            <div className="border-b border-parchment/10 bg-ink/40 px-3 py-1 text-[13px] text-parchment/85">
              <span className="text-parchment/85">{entry.libraryId}</span>
              <span className="ml-2 text-parchment/60">
                ({entry.records.length} available)
              </span>
            </div>
            <table className="w-full text-left text-sm">
              <thead className="text-parchment/75">
                <tr>
                  {hasSpriteColumn ? (
                    <th className="w-12 px-2 py-1"></th>
                  ) : null}
                  {def.columns.map((c) => (
                    <th key={c.field} className="px-2 py-1 font-normal">
                      {c.label}
                    </th>
                  ))}
                  <th className="w-20 px-2 py-1"></th>
                </tr>
              </thead>
              <tbody>
                {entry.records.map((r, i) => {
                  const id = String(r.id ?? `lib-${entry.libraryId}-${i}`);
                  return (
                    <tr key={id} className="border-t border-parchment/5">
                      {hasSpriteColumn ? (
                        <td className="px-2 py-1">
                          <RecordSpriteThumb record={r} modelKey={modelKey} />
                        </td>
                      ) : null}
                      {def.columns.map((c) => {
                        const v = r[c.field];
                        const display = c.compute
                          ? c.compute(r)
                          : c.format
                            ? c.format(v)
                            : v == null
                              ? ""
                              : String(v);
                        return (
                          <td
                            key={c.field}
                            className="max-w-md truncate px-2 py-1 text-parchment/75"
                          >
                            {display}
                          </td>
                        );
                      })}
                      <td className="px-2 py-1 text-right">
                        <button
                          type="button"
                          onClick={() => onImport(r)}
                          className="rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-[13px] text-parchment hover:bg-ember/40"
                          title={`Copy this record from ${entry.libraryId} into this module as a new record.`}
                        >
                          + Import
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </section>
  );
}
