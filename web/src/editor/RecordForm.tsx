"use client";

/**
 * Auto-generated record form. Inspects an existing record (or a
 * template from a peer record) to infer each field's type, then
 * renders an appropriate input:
 *
 *   string + key === "description"  → multi-line textarea
 *   string                          → single-line text input
 *   number                          → number input
 *   boolean                         → checkbox
 *   array | object                  → JSON textarea with parse validation
 *   null                            → text input (treated as empty string)
 *
 * The form returns a typed record on submit. Each value is coerced
 * back to its inferred type (numbers parsed, booleans normalized,
 * JSON-typed fields re-parsed).
 *
 * Forms aren't aware of cross-references or domain validation yet —
 * those would arrive with a Zod layer.
 */

import {
  cleanFragment,
  FRAGMENT_CHOICES,
  FRAGMENT_HELP,
  FRAGMENT_LONG_FIELDS,
  fragmentErrors,
  fragmentFieldsFor,
  fragmentSuggestions,
  newFragmentId,
} from "@/fragments/fields";
import { useMemo, useState } from "react";
import { SpritePicker } from "./SpritePicker";
import { getSpriteFieldConfig } from "./spriteFields";
import { FxPicker } from "./FxPicker";
import { getFxFieldConfig } from "./fxFields";
import { CounterPicker } from "./CounterPicker";
import { getCounterFieldConfig } from "./counterFields";
import { MapPicker } from "./MapPicker";
import { getMapFieldConfig } from "./mapFields";
import { TagsPicker } from "./TagsPicker";
import { normalizeTags } from "./recordTags";
import { DialogsEditor } from "./DialogsEditor";
import { LogEventEntriesEditor } from "./LogEventEntriesEditor";
import { LoreParagraphsEditor } from "./LoreParagraphsEditor";
import { LorePicker } from "./LorePicker";
import {
  LOG_EVENT_REPEAT_CHOICES,
  normalizeLogEventEntries,
} from "@/play/logEvents";
import { npcDialogLinesForEditing } from "@/data_model/npcDialogs";
import { IdListPicker } from "./IdListPicker";
import { getIdListFieldConfig } from "./idListFields";
import { InventoryEditor, type InventoryEntry } from "./InventoryEditor";
import { getInventoryFieldConfig } from "./inventoryFields";
import { ChestContentsEditor, isChestContents } from "./ChestContentsEditor";
import { KeyMapEditor } from "./KeyMapEditor";
import { getKeyMapFieldConfig } from "./keyMapFields";
import { NPC_BEHAVIORS } from "@/sim/npcBehavior";
import { ParamsEditor } from "./ParamsEditor";
import { MonsterAbilitiesEditor, isAbilityLinkList } from "./MonsterAbilitiesEditor";
import { getParamsFieldConfig } from "./paramsFields";
import {
  SPAWN_MOON_PHASE_CHOICES,
  SPAWN_TIME_OF_DAY_CHOICES,
} from "@/sim/spawn";

/** Models whose records carry a free-form `tags: string[]` for editor
 *  organization. The form injects the field (even when a record hasn't
 *  set it yet) and renders the chip-style TagsPicker for it. */
const TAGGED_MODELS = new Set(["encounters", "monsters", "lore", "npcs"]);

/** Optional numeric fields injected per model even when a record
 *  hasn't set them, so authors can discover + fill them from the form.
 *  Left blank they're dropped from the saved record (not written as
 *  `null`), so untouched records stay shape-clean.
 *    - npcs.exploration_xp — one-time "first conversation" XP override
 *      (blank = module default, 0 = none). See play/explorationXp.ts.
 *    - npcs.chatter_lines — rolled lines from the fragment library
 *      added after the NPC's own dialogs (blank = module default for
 *      NPCs with no dialogs, 0 = none). See fragments/npcChatter.ts. */
const OPTIONAL_NUMBER_FIELDS: Record<string, readonly string[]> = {
  npcs: ["exploration_xp", "chatter_lines"],
};

/** Optional checkbox fields injected per model even when a record
 *  hasn't set them. Left unchecked on a record that never had the
 *  field, nothing is written. Each has a help line under the box.
 *    - lore.known_from_start — in every player's journal from the
 *      start of the game (how-to-play entries). See play/lore.ts. */
const OPTIONAL_BOOLEAN_FIELDS: Record<string, Record<string, string>> = {
  lore: {
    known_from_start:
      "In every player's journal from the start of the game, without being found or read (no XP). Use it for how-to-play entries.",
  },
};

function getOptionalBooleanHelp(key: string, modelKey?: string): string | null {
  return (modelKey && OPTIONAL_BOOLEAN_FIELDS[modelKey]?.[key]) ?? null;
}

/** Combat behaviors a monster ability can have (MonsterSpellType). */
const MONSTER_ABILITY_BEHAVIORS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "damage", label: "Damage — dice at one target; save_dc = DEX save for half" },
  { value: "sleep", label: "Sleep — WIS save vs save_dc or asleep" },
  { value: "curse", label: "Curse — AC / attack penalties, no save" },
  { value: "poison", label: "Poison — CON save vs save_dc or poisoned" },
  { value: "heal_ally", label: "Heal an ally" },
  { value: "heal_self", label: "Heal self" },
];

/** Damage flavours for `damage` monster abilities. Resistances match
 *  on these (fire_resistance halves "fire"). */
const MONSTER_DAMAGE_TYPES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "physical", label: "Physical" },
  { value: "fire", label: "Fire" },
  { value: "lightning", label: "Lightning" },
  { value: "arcane", label: "Arcane" },
  { value: "cold", label: "Cold" },
  { value: "poison", label: "Poison" },
];

/** Fixed-choice string fields rendered as a dropdown, per model.
 *  The first option is the default; a record that hasn't set the
 *  field shows it selected and, if left untouched, stays unwritten
 *  (so older records keep their shape). */
const CHOICE_FIELDS: Record<
  string,
  Record<string, ReadonlyArray<{ value: string; label: string }>>
> = {
  npcs: { behavior: NPC_BEHAVIORS },
  fragments: FRAGMENT_CHOICES,
  log_events: { repeat: LOG_EVENT_REPEAT_CHOICES },
  monster_abilities: {
    effect_type: MONSTER_ABILITY_BEHAVIORS,
    damage_type: MONSTER_DAMAGE_TYPES,
  },
};

/** Fixed-choice string-ARRAY fields rendered as a row of toggle
 *  chips, per model. Stored as a JSON string[]; nothing selected =
 *  empty array (which, for the spawn gates, means "always"). */
const MULTI_CHOICE_FIELDS: Record<
  string,
  Record<
    string,
    { options: ReadonlyArray<{ value: string; label: string }>; help?: string }
  >
> = {
  spawns: {
    active_time_of_day: {
      options: SPAWN_TIME_OF_DAY_CHOICES,
      help: "Lair only spawns during these hours. None selected = any time.",
    },
    active_moon_phases: {
      options: SPAWN_MOON_PHASE_CHOICES,
      help: "Lair only spawns during these moon phases (each lasts 3.5 days). None selected = any phase.",
    },
  },
};

function getMultiChoiceField(key: string, modelKey?: string) {
  return (modelKey && MULTI_CHOICE_FIELDS[modelKey]?.[key]) || null;
}

function getChoiceField(
  key: string,
  modelKey?: string,
): ReadonlyArray<{ value: string; label: string }> | null {
  return (modelKey && CHOICE_FIELDS[modelKey]?.[key]) || null;
}

function isOptionalNumberField(key: string, modelKey?: string): boolean {
  return !!modelKey && (OPTIONAL_NUMBER_FIELDS[modelKey] ?? []).includes(key);
}

type FieldKind =
  | "string"
  | "string-long"
  | "number"
  | "boolean"
  | "json"
  | "null";

interface FieldSpec {
  key: string;
  kind: FieldKind;
}

function inferKind(
  key: string,
  value: unknown,
  sample?: unknown,
  modelKey?: string,
): FieldKind {
  // `tags` is always a string[] — never infer it from a value, or a
  // record whose tags were saved as a string would keep saving one.
  if (key === "tags") return "json";
  // Multi-choice fields are always string[] (JSON).
  if (getMultiChoiceField(key, modelKey) !== null) return "json";
  // Story Details are all text; which fields show depends on the kind.
  if (modelKey === "fragments") {
    return FRAGMENT_LONG_FIELDS.has(key) ? "string-long" : "string";
  }
  // Known sprite-typed fields are always strings, so the picker can
  // render even when the field is currently null/empty (e.g., a
  // freshly-added `avatar` on Party).
  if (getSpriteFieldConfig(key, modelKey) !== null) return "string";
  // FX-typed fields are likewise always strings (FX id). The picker
  // renders an empty-state when the value is null/"".
  if (getFxFieldConfig(key, modelKey) !== null) return "string";
  // Counter-typed fields are strings too (Counter id). The CounterPicker
  // handles a null/"" value as "(none)".
  if (getCounterFieldConfig(key, modelKey) !== null) return "string";
  // An item's `lore` is a Lore id string (LorePicker handles "").
  if ((modelKey === "items" || modelKey === "map_tiles") && key === "lore") {
    return "string";
  }
  // Map-typed fields (e.g., spawn.custom_map, encounter.custom_map)
  // are Map id strings. The MapPicker handles null/"" as "(none)".
  if (getMapFieldConfig(key, modelKey) !== null) return "string";
  // Id-list fields are always JSON (string arrays) so the picker can
  // render even when the record's current value is null.
  if (getIdListFieldConfig(key, modelKey) !== null) return "json";
  // Inventory fields are JSON ({ item, charges }[]) so the editor can
  // render — and so submit re-parses the string back into an array —
  // even when the record's current value is null/empty.
  if (getInventoryFieldConfig(key, modelKey) !== null) return "json";
  // A container item's default `contents` ({ gold, items }) — JSON so
  // the ChestContentsEditor renders even before the field exists.
  if (modelKey === "items" && key === "contents") return "json";
  // Key-map fields (reagents, stat_modifiers, equipped) likewise.
  if (getKeyMapFieldConfig(key, modelKey) !== null) return "json";
  // Params fields (effects/abilities/traps params, spell action
  // params) likewise.
  if (getParamsFieldConfig(key, modelKey) !== null) return "json";
  if (isOptionalNumberField(key, modelKey)) return "number";
  if (getOptionalBooleanHelp(key, modelKey) !== null) return "boolean";
  // Prefer the actual record's value; fall back to a sample peer.
  const v = value ?? sample;
  if (Array.isArray(v) || (v !== null && typeof v === "object")) return "json";
  if (typeof v === "string") {
    // Prose-shaped fields render as a multi-line textarea instead of
    // a single-line input. `description` and `_comment` are universal;
    // `personal_history` is the NPC backstory field. Add new prose
    // keys here as new models introduce them.
    if (
      key === "description" ||
      key === "_comment" ||
      key === "personal_history"
    ) {
      return "string-long";
    }
    return "string";
  }
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (v === null || v === undefined) return "null";
  return "string";
}

function buildFieldList(
  record: Record<string, unknown>,
  template: Record<string, unknown>,
  modelKey?: string,
): FieldSpec[] {
  // Union of keys, in the order they appear in the template first,
  // then any extra keys on the record.
  const seen = new Set<string>();
  const fields: FieldSpec[] = [];
  for (const k of Object.keys(template)) {
    if (k === "_comment") continue;
    seen.add(k);
    fields.push({ key: k, kind: inferKind(k, record[k], template[k], modelKey) });
  }
  for (const k of Object.keys(record)) {
    if (seen.has(k) || k === "_comment") continue;
    fields.push({ key: k, kind: inferKind(k, record[k], undefined, modelKey) });
  }
  // Tagged models always expose a `tags` field even when the record
  // hasn't set one yet, so authors can start tagging without first
  // editing the JSON. Stored + parsed as a JSON array (string[]).
  if (modelKey && TAGGED_MODELS.has(modelKey) && !fields.some((f) => f.key === "tags")) {
    fields.push({ key: "tags", kind: "json" });
  }
  for (const k of (modelKey && OPTIONAL_NUMBER_FIELDS[modelKey]) || []) {
    if (!fields.some((f) => f.key === k)) fields.push({ key: k, kind: "number" });
  }
  for (const k of Object.keys((modelKey && OPTIONAL_BOOLEAN_FIELDS[modelKey]) || {})) {
    if (!fields.some((f) => f.key === k)) fields.push({ key: k, kind: "boolean" });
  }
  return fields;
}

function isEmptyValue(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

function valueToInput(kind: FieldKind, v: unknown): string {
  if (v === null || v === undefined) return "";
  if (kind === "json") return JSON.stringify(v, null, 2);
  return String(v);
}

function inputToValue(
  kind: FieldKind,
  raw: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  if (kind === "boolean") {
    return { ok: true, value: raw === "true" };
  }
  if (kind === "number") {
    if (raw.trim() === "") return { ok: true, value: null };
    const n = Number(raw);
    if (Number.isNaN(n)) return { ok: false, error: "not a number" };
    return { ok: true, value: n };
  }
  if (kind === "json") {
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed === "null") return { ok: true, value: null };
    try {
      return { ok: true, value: JSON.parse(trimmed) };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "invalid JSON",
      };
    }
  }
  if (kind === "null" || kind === "string" || kind === "string-long") {
    if (raw === "") return { ok: true, value: null };
    return { ok: true, value: raw };
  }
  return { ok: true, value: raw };
}

export function RecordForm({
  record,
  template,
  onSave,
  onCancel,
  submitLabel = "Save",
  modelKey,
  moduleId,
  existingTags = [],
  existingRecords = [],
}: {
  record: Record<string, unknown>;
  /** A peer record used to fill in field types when `record` has nulls. */
  template?: Record<string, unknown>;
  onSave: (updated: Record<string, unknown>) => void;
  onCancel: () => void;
  submitLabel?: string;
  /** The model this record belongs to. Threads through to sprite-field
   *  config so per-model overrides (e.g., map_tiles.sprite → category
   *  "map" vs Character.sprite → category "person") apply correctly. */
  modelKey?: string;
  /** Module whose resolved catalogs feed reference pickers (id-list
   *  options respect module inheritance). Optional — pickers fall
   *  back to the base module when absent. */
  moduleId?: string;
  /** Tag suggestions (union of sibling records' tags) for the tags
   *  picker's autocomplete — keeps tag spelling consistent so the
   *  grouping doesn't fragment. */
  existingTags?: string[];
  /** The model's other records. Story Details use them for value
   *  suggestions and to pick an unused id for a new one. */
  existingRecords?: ReadonlyArray<Record<string, unknown>>;
}) {
  const isFragment = modelKey === "fragments";
  // A Story Detail's fields follow its kind, which can change in the form.
  const [fragmentKind, setFragmentKind] = useState(() => String(record.kind || "dialog"));
  const fields = useMemo(
    () =>
      isFragment
        ? fragmentFieldsFor(fragmentKind).map((key): FieldSpec => ({ key, kind: inferKind(key, record[key], undefined, modelKey) }))
        : buildFieldList(record, template ?? record, modelKey),
    [record, template, modelKey, isFragment, fragmentKind],
  );
  const suggestions = useMemo(
    () => (isFragment ? fragmentSuggestions(existingRecords) : {}),
    [isFragment, existingRecords],
  );

  // String state per field — every input is a string, coerced on submit.
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    const seed: Record<string, string> = {};
    for (const f of fields) seed[f.key] = valueToInput(f.kind, record[f.key]);
    // Tags may be stored in a legacy string shape — seed the picker
    // with the decoded array so the next save writes a real array.
    if (fields.some((f) => f.key === "tags")) {
      seed.tags = JSON.stringify(normalizeTags(record.tags));
    }
    // Also seed booleans as "true"/"false" strings.
    for (const f of fields)
      if (f.kind === "boolean") seed[f.key] = String(Boolean(record[f.key]));
    return seed;
  });

  // Per-field parse errors, surfaced inline.
  const [errors, setErrors] = useState<Record<string, string>>({});

  const update = (key: string, raw: string) => {
    setDrafts((d) => ({ ...d, [key]: raw }));
    if (isFragment && key === "kind") {
      // Values the record already has in the new kind's fields come back.
      setDrafts((d) => {
        const next = { ...d };
        for (const k of fragmentFieldsFor(raw)) next[k] ??= valueToInput("string", record[k]);
        return next;
      });
      setFragmentKind(raw);
    }
    setErrors((e) => {
      if (!e[key]) return e;
      const { [key]: _drop, ...rest } = e;
      return rest;
    });
  };

  const handleSubmit = () => {
    if (isFragment) {
      const values: Record<string, unknown> = {};
      for (const f of fields) {
        values[f.key] = drafts[f.key] ?? "";
      }
      values.kind = fragmentKind;
      const problems = fragmentErrors(values);
      if (Object.keys(problems).length) {
        setErrors(problems);
        return;
      }
      const id = String(record.id || "") || newFragmentId(fragmentKind, existingRecords);
      onSave(cleanFragment(values, record, id));
      return;
    }
    const next: Record<string, unknown> = {};
    const nextErrors: Record<string, string> = {};
    for (const f of fields) {
      const choices = getChoiceField(f.key, modelKey);
      if (choices && !(drafts[f.key] ?? "")) {
        // Untouched dropdown on a record that never had the field →
        // leave it unwritten; otherwise persist the shown default.
        if (f.key in record && record[f.key] != null) {
          next[f.key] = choices[0].value;
        }
        continue;
      }
      const r = inputToValue(f.kind, drafts[f.key] ?? "");
      if (!r.ok) nextErrors[f.key] = r.error;
      else if (r.value === null && isOptionalNumberField(f.key, modelKey)) {
        // Blank optional field → omit rather than persist `null`.
        continue;
      } else if (!(f.key in record) && isEmptyValue(r.value)) {
        // A field the record never had (shown because the model lists
        // it) and left empty → don't write it, so sparse records stay
        // sparse instead of filling up with nulls / false / [].
        continue;
      } else next[f.key] = r.value;
    }
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    onSave(next);
  };

  return (
    <div className="rounded border border-parchment/20 bg-ink/60 p-4">
      <div className="grid gap-3">
        {fields.map((f) => (
          <FieldRow
            key={f.key}
            spec={f}
            value={drafts[f.key] ?? ""}
            error={errors[f.key]}
            modelKey={modelKey}
            moduleId={moduleId}
            existingTags={existingTags}
            suggestions={suggestions[f.key]}
            help={isFragment ? FRAGMENT_HELP[f.key] : undefined}
            onChange={(v) => update(f.key, v)}
          />
        ))}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          onClick={handleSubmit}
          className="rounded border border-ember/60 bg-ember/30 px-3 py-1 text-sm text-parchment hover:bg-ember/50"
        >
          {submitLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded border border-parchment/20 px-3 py-1 text-sm text-parchment/85 hover:bg-ink/40"
        >
          Cancel
        </button>
        {Object.keys(errors).length > 0 ? (
          <span className="ml-2 text-[13px] text-ember">
            Fix {Object.keys(errors).length} field
            {Object.keys(errors).length === 1 ? "" : "s"} above
          </span>
        ) : null}
      </div>
    </div>
  );
}

function FieldRow({
  spec,
  value,
  error,
  modelKey,
  moduleId,
  existingTags = [],
  suggestions,
  help,
  onChange,
}: {
  spec: FieldSpec;
  value: string;
  error?: string;
  modelKey?: string;
  moduleId?: string;
  existingTags?: string[];
  /** Values offered while typing in a plain text field. */
  suggestions?: string[];
  /** A line shown under the field. */
  help?: string;
  onChange: (v: string) => void;
}) {
  const labelClasses =
    "min-w-[10rem] shrink-0 pt-1 text-sm text-parchment/85 font-mono";

  // Multi-choice fields (spawn time / moon gates) render toggle chips.
  // Draft stays a JSON string[]. Unparseable values fall through to
  // the textarea so a bad hand-edit is still fixable.
  {
    const multi = getMultiChoiceField(spec.key, modelKey);
    if (multi) {
      let picked: string[] | null = null;
      try {
        const parsed = value.trim() === "" ? [] : JSON.parse(value);
        if (parsed === null) picked = [];
        else if (
          Array.isArray(parsed) &&
          parsed.every((x) => typeof x === "string")
        ) {
          picked = parsed as string[];
        }
      } catch {
        picked = null;
      }
      if (picked !== null) {
        const sel = new Set(picked);
        const toggle = (v: string) => {
          // Keep the saved order matching the option order.
          const next = multi.options
            .map((o) => o.value)
            .filter((x) => (x === v ? !sel.has(x) : sel.has(x)));
          onChange(JSON.stringify(next));
        };
        return (
          <div className="flex items-start gap-3">
            <span className={labelClasses}>{spec.key}</span>
            <div className="flex-1">
              <div className="flex flex-wrap gap-1.5">
                {multi.options.map((o) => {
                  const on = sel.has(o.value);
                  return (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(o.value)}
                      className={
                        "rounded border px-2 py-0.5 text-[13px] " +
                        (on
                          ? "border-ember/70 bg-ember/30 text-parchment"
                          : "border-parchment/20 text-parchment/70 hover:bg-ink/40")
                      }
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
              {multi.help ? (
                <p className="mt-1 text-xs text-parchment/60">{multi.help}</p>
              ) : null}
              {error ? <p className="mt-1 text-[13px] text-ember">{error}</p> : null}
            </div>
          </div>
        );
      }
    }
  }
  // Id-list fields (encounter rosters, spawn lists, race abilities,
  // item slots, …) render the IdListPicker — chips + a filterable
  // catalog panel — instead of a raw JSON textarea. Draft stays a
  // JSON string (same contract as every json field). Values that
  // aren't a plain string array (legacy hand-edits with objects
  // inside) fall through to the textarea so nothing is uneditable.
  {
    const idListCfg = getIdListFieldConfig(spec.key, modelKey);
    if (idListCfg) {
      let ids: string[] | null = null;
      try {
        const parsed = value.trim() === "" ? [] : JSON.parse(value);
        if (parsed === null) ids = [];
        else if (
          Array.isArray(parsed) &&
          parsed.every((x) => typeof x === "string")
        ) {
          ids = parsed as string[];
        }
      } catch {
        ids = null;
      }
      if (ids !== null) {
        return (
          <div className="flex items-start gap-3">
            <span className={labelClasses}>{spec.key}</span>
            <IdListPicker
              value={ids}
              source={idListCfg.source}
              moduleId={moduleId}
              allowDuplicates={idListCfg.allowDuplicates}
              help={idListCfg.help}
              onChange={(next) => onChange(JSON.stringify(next))}
            />
          </div>
        );
      }
    }
  }
  // Container contents ({ gold, items: [{ id, qty }] }) on an item
  // render a Gold field + the item picker instead of raw JSON. A value
  // in some other shape falls through to the textarea.
  if (modelKey === "items" && spec.key === "contents") {
    let parsed: unknown = null;
    try {
      parsed = value.trim() === "" ? {} : JSON.parse(value);
      if (parsed === null) parsed = {};
    } catch {
      parsed = undefined;
    }
    if (isChestContents(parsed)) {
      return (
        <div className="flex items-start gap-3">
          <span className={labelClasses}>{spec.key}</span>
          <ChestContentsEditor
            value={parsed}
            moduleId={moduleId}
            onChange={(next) => onChange(JSON.stringify(next, null, 1))}
          />
        </div>
      );
    }
  }
  // Inventory fields ({ item, charges }[]) render the InventoryEditor —
  // an item picker (with sprites) + a per-row quantity — instead of a
  // raw JSON textarea. A value that isn't an array of `{ item: string }`
  // objects (legacy hand-edits) falls through to the textarea so it
  // stays editable.
  {
    const invCfg = getInventoryFieldConfig(spec.key, modelKey);
    if (invCfg) {
      let entries: InventoryEntry[] | null = null;
      try {
        const parsed = value.trim() === "" ? [] : JSON.parse(value);
        if (parsed === null) entries = [];
        else if (
          Array.isArray(parsed) &&
          parsed.every(
            (x) =>
              x !== null &&
              typeof x === "object" &&
              !Array.isArray(x) &&
              typeof (x as { item?: unknown }).item === "string",
          )
        ) {
          entries = parsed as InventoryEntry[];
        }
      } catch {
        entries = null;
      }
      if (entries !== null) {
        return (
          <div className="flex items-start gap-3">
            <span className={labelClasses}>{spec.key}</span>
            <InventoryEditor
              value={entries}
              moduleId={moduleId}
              help={invCfg.help}
              onChange={(next) => onChange(JSON.stringify(next, null, 1))}
            />
          </div>
        );
      }
    }
  }
  // A monster's special abilities ({ ability_id, cast_chance, … }[])
  // render the MonsterAbilitiesEditor. Other shapes fall through.
  if (modelKey === "monsters" && spec.key === "abilities") {
    let parsed: unknown;
    try {
      parsed = value.trim() === "" ? [] : JSON.parse(value);
      if (parsed === null) parsed = [];
    } catch {
      parsed = undefined;
    }
    if (isAbilityLinkList(parsed)) {
      return (
        <div className="flex items-start gap-3">
          <span className={labelClasses}>{spec.key}</span>
          <MonsterAbilitiesEditor
            value={parsed}
            moduleId={moduleId}
            onChange={(next) => onChange(JSON.stringify(next, null, 1))}
          />
        </div>
      );
    }
  }
  // Params fields render the ParamsEditor — typed rows from the
  // model's knob vocabulary plus a custom-key escape hatch — instead
  // of a raw JSON textarea. Any flat object (or null) qualifies;
  // non-object values (legacy hand-edits) fall through to the
  // textarea.
  {
    const paramsCfg = getParamsFieldConfig(spec.key, modelKey);
    if (paramsCfg) {
      let obj: Record<string, unknown> | null = null;
      try {
        const parsed = value.trim() === "" ? {} : JSON.parse(value);
        if (parsed === null) obj = {};
        else if (
          parsed &&
          typeof parsed === "object" &&
          !Array.isArray(parsed)
        ) {
          obj = parsed as Record<string, unknown>;
        }
      } catch {
        obj = null;
      }
      if (obj !== null) {
        return (
          <div className="flex items-start gap-3">
            <span className={labelClasses}>{spec.key}</span>
            <ParamsEditor
              value={obj}
              config={paramsCfg}
              moduleId={moduleId}
              onChange={(next) => onChange(JSON.stringify(next, null, 1))}
            />
          </div>
        );
      }
    }
  }
  // Key-map fields (recipe reagents, stat modifiers, equipment
  // slots) render the KeyMapEditor — rows of key → number / key →
  // catalog-id — instead of a raw JSON textarea. Same parse-or-fall-
  // through policy as the id-list branch: a value that isn't a flat
  // map of numbers (number mode) or strings (id mode) keeps the
  // textarea so legacy hand-edits stay editable.
  {
    const keyMapCfg = getKeyMapFieldConfig(spec.key, modelKey);
    if (keyMapCfg) {
      let map: Record<string, string | number> | null = null;
      try {
        const parsed = value.trim() === "" ? {} : JSON.parse(value);
        if (parsed === null) map = {};
        else if (
          parsed &&
          typeof parsed === "object" &&
          !Array.isArray(parsed)
        ) {
          const entries = Object.entries(parsed as Record<string, unknown>);
          const want = keyMapCfg.value.kind === "number" ? "number" : "string";
          if (entries.every(([, v]) => typeof v === want)) {
            map = parsed as Record<string, string | number>;
          }
        }
      } catch {
        map = null;
      }
      if (map !== null) {
        return (
          <div className="flex items-start gap-3">
            <span className={labelClasses}>{spec.key}</span>
            <KeyMapEditor
              value={map}
              config={keyMapCfg}
              moduleId={moduleId}
              onChange={(next) => onChange(JSON.stringify(next, null, 1))}
            />
          </div>
        );
      }
    }
  }
  // NPC `dialogs` render the structured DialogsEditor instead of a
  // raw JSON textarea — the textarea invited the shape mistake of a
  // bare single-dialog object (no `[ ]`), which played back as the
  // silent fallback. The draft stays a JSON string (same contract as
  // every other json field); normalizeNpcDialogs coerces whatever
  // shape the record carried (object / string / array) into the
  // canonical array, so the first save through this editor also
  // FIXES a malformed record. Unparseable raw JSON falls through to
  // the plain textarea so it's still recoverable by hand.
  if (spec.key === "dialogs" && modelKey === "npcs") {
    let parsed: unknown = null;
    let parseable = true;
    try {
      parsed = value.trim() === "" ? [] : JSON.parse(value);
    } catch {
      parseable = false;
    }
    if (parseable) {
      return (
        <div className="flex items-start gap-3">
          <span className={labelClasses}>dialogs</span>
          <DialogsEditor
            lines={npcDialogLinesForEditing(parsed)}
            onChange={(next) => onChange(JSON.stringify(next, null, 2))}
          />
        </div>
      );
    }
  }
  // Log Event `entries` — rows of (steps, text) instead of raw JSON.
  // Unparseable JSON falls through to the textarea so it's recoverable.
  if (spec.key === "entries" && modelKey === "log_events") {
    let parsed: unknown = null;
    let parseable = true;
    try {
      parsed = value.trim() === "" ? [] : JSON.parse(value);
    } catch {
      parseable = false;
    }
    if (parseable) {
      const raw = Array.isArray(parsed) ? parsed : [];
      // Keep blank-text rows while editing (normalize drops them).
      const entries = raw.map((e) => {
        const n = normalizeLogEventEntries([{ ...(e as object), text: "x" }])[0];
        const text = (e as { text?: unknown })?.text;
        return { steps: n?.steps ?? 0, text: typeof text === "string" ? text : "" };
      });
      return (
        <div className="flex items-start gap-3">
          <span className={labelClasses}>entries</span>
          <LogEventEntriesEditor
            entries={entries}
            onChange={(next) => onChange(JSON.stringify(next, null, 2))}
          />
        </div>
      );
    }
  }
  // Lore `paragraphs` — one textarea per paragraph instead of raw JSON.
  // Unparseable JSON falls through to the textarea so it's recoverable.
  if (spec.key === "paragraphs" && modelKey === "lore") {
    let parsed: unknown = null;
    let parseable = true;
    try {
      parsed = value.trim() === "" ? [] : JSON.parse(value);
    } catch {
      parseable = false;
    }
    if (parseable) {
      const paragraphs = Array.isArray(parsed)
        ? parsed.map((p) => (typeof p === "string" ? p : ""))
        : [];
      return (
        <div className="flex items-start gap-3">
          <span className={labelClasses}>paragraphs</span>
          <LoreParagraphsEditor
            paragraphs={paragraphs}
            onChange={(next) => onChange(JSON.stringify(next, null, 2))}
          />
        </div>
      );
    }
  }
  // A `tags` field renders the chip-style TagsPicker instead of a raw
  // JSON textarea. The on-disk value stays a JSON string[] so the
  // submit-time `inputToValue("json", …)` round-trips it unchanged.
  if (spec.key === "tags") {
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(value || "[]");
      if (Array.isArray(parsed)) {
        tags = parsed.filter((t): t is string => typeof t === "string");
      }
    } catch {
      tags = [];
    }
    return (
      <div className="flex items-start gap-3">
        <span className={labelClasses}>tags</span>
        <div className="flex-1">
          <TagsPicker
            tags={tags}
            existing={existingTags}
            onChange={(next) => onChange(JSON.stringify(next))}
          />
          <p className="mt-1 text-xs text-parchment/60">
            {modelKey === "lore"
              ? "Shown to players — the journal (J) filters lore by these tags."
              : modelKey === "npcs"
                ? "Race, Gender, Role and Detail tags come from the sprite's file name automatically. Add extras here — use \"Category: Value\" (e.g. \"Role: Guard\") to join a category filter. Editor-only."
              : "Editor-only labels for grouping. Gameplay ignores them."}
          </p>
        </div>
      </div>
    );
  }
  const inputBase =
    "flex-1 rounded border bg-ink/40 px-2 py-1 text-sm text-parchment placeholder:text-parchment/50 focus:outline-none";
  const inputColor = error
    ? "border-ember focus:border-ember"
    : "border-parchment/20 focus:border-parchment/60";

  if (spec.kind === "boolean") {
    return (
      <div className="flex items-start gap-3">
        <label htmlFor={spec.key} className={labelClasses}>
          {spec.key}
        </label>
        <div className="flex-1">
          <label className="inline-flex items-center gap-2 text-sm text-parchment/90">
            <input
              id={spec.key}
              type="checkbox"
              checked={value === "true"}
              onChange={(e) => onChange(String(e.target.checked))}
              className="h-4 w-4"
            />
            <span className="text-parchment/80">{value}</span>
          </label>
          {getOptionalBooleanHelp(spec.key, modelKey) ? (
            <p className="mt-1 text-xs text-parchment/60">
              {getOptionalBooleanHelp(spec.key, modelKey)}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  if (spec.kind === "string-long" || spec.kind === "json") {
    return (
      <div className="flex items-start gap-3">
        <label htmlFor={spec.key} className={labelClasses}>
          {spec.key}
          {spec.kind === "json" ? (
            <span className="block text-xs text-parchment/60">JSON</span>
          ) : null}
        </label>
        <div className="flex-1">
          <textarea
            id={spec.key}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            rows={spec.kind === "json" ? Math.min(10, value.split("\n").length + 1) : 3}
            className={`${inputBase} ${inputColor} ${modelKey === "fragments" ? "w-full" : "font-mono"}`}
          />
          {help ? <p className="mt-1 text-xs text-parchment/60">{help}</p> : null}
          {error ? (
            <p className="mt-1 text-[13px] text-ember">{error}</p>
          ) : null}
        </div>
      </div>
    );
  }

  // Sprite-typed string fields get a picker instead of a plain text
  // input. The picker still lets the user type into the text input as
  // a fallback, but offers a thumbnail + browsable grid of sprites
  // from the module's sprite library.
  const spriteConfig =
    spec.kind === "string" ? getSpriteFieldConfig(spec.key, modelKey) : null;
  if (spriteConfig) {
    return (
      <div className="flex items-start gap-3">
        <label htmlFor={spec.key} className={labelClasses}>
          {spec.key}
          <span className="block text-xs text-parchment/60">sprite</span>
        </label>
        <div className="flex-1">
          <SpritePicker
            value={value}
            config={spriteConfig}
            onChange={onChange}
          />
          {error ? <p className="mt-1 text-[13px] text-ember">{error}</p> : null}
        </div>
      </div>
    );
  }

  // FX-typed string fields get the FxPicker. Same shape as sprite
  // fields, but it reads from the module's fx.json
  // catalog instead of the sprite index.
  const fxConfig =
    spec.kind === "string"
      ? getFxFieldConfig(spec.key, modelKey)
      : null;
  if (fxConfig) {
    return (
      <div className="flex items-start gap-3">
        <label htmlFor={spec.key} className={labelClasses}>
          {spec.key}
          <span className="block text-xs text-parchment/60">
            FX
          </span>
        </label>
        <div className="flex-1">
          <FxPicker value={value} onChange={onChange} moduleId={moduleId} />
          {error ? <p className="mt-1 text-[13px] text-ember">{error}</p> : null}
        </div>
      </div>
    );
  }

  // An item's `lore` — pick the Lore record that makes it readable.
  if (spec.key === "lore" && (modelKey === "items" || modelKey === "map_tiles")) {
    return (
      <div className="flex items-start gap-3">
        <label htmlFor={spec.key} className={labelClasses}>
          {spec.key}
          <span className="block text-xs text-parchment/60">readable</span>
        </label>
        <div className="flex-1">
          {modelKey === "items" ? (
            <LorePicker value={value} moduleId={moduleId} onChange={onChange} />
          ) : (
            <LorePicker
              value={value}
              moduleId={moduleId}
              onChange={onChange}
              noneLabel="(none)"
              help="Cells painted with this tile become readable: bumping one opens this Lore. Usually set per cell in the Map Editor instead."
            />
          )}
        </div>
      </div>
    );
  }

  // Counter-typed string fields get the CounterPicker. Same pattern,
  // reading counters.json instead.
  const counterConfig =
    spec.kind === "string"
      ? getCounterFieldConfig(spec.key, modelKey)
      : null;
  if (counterConfig) {
    return (
      <div className="flex items-start gap-3">
        <label htmlFor={spec.key} className={labelClasses}>
          {spec.key}
          <span className="block text-xs text-parchment/60">counter</span>
        </label>
        <div className="flex-1">
          <CounterPicker value={value} onChange={onChange} />
          {error ? <p className="mt-1 text-[13px] text-ember">{error}</p> : null}
        </div>
      </div>
    );
  }

  // Fixed-choice fields (npc.behavior) render a dropdown.
  const choices = getChoiceField(spec.key, modelKey);
  if (choices) {
    const known = choices.some((o) => o.value === value);
    return (
      <div className="flex items-start gap-3">
        <label htmlFor={spec.key} className={labelClasses}>
          {spec.key}
        </label>
        <div className="flex-1">
          <select
            id={spec.key}
            value={known ? value : choices[0].value}
            onChange={(e) => onChange(e.target.value)}
            className={`${inputBase} ${inputColor}`}
          >
            {choices.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {help ? <p className="mt-1 text-xs text-parchment/60">{help}</p> : null}
          {error ? <p className="mt-1 text-[13px] text-ember">{error}</p> : null}
        </div>
      </div>
    );
  }

  // Map-typed string fields (spawn.custom_map, encounter.custom_map)
  // get the MapPicker — reads maps.json and writes the picked Map id.
  const mapConfig =
    spec.kind === "string" ? getMapFieldConfig(spec.key, modelKey) : null;
  if (mapConfig) {
    return (
      <div className="flex items-start gap-3">
        <label htmlFor={spec.key} className={labelClasses}>
          {spec.key}
          <span className="block text-xs text-parchment/60">map</span>
        </label>
        <div className="flex-1">
          <MapPicker
            value={value}
            onChange={onChange}
            moduleId={moduleId}
            requiredTag={mapConfig.requiredTag}
          />
          {error ? <p className="mt-1 text-[13px] text-ember">{error}</p> : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3">
      <label htmlFor={spec.key} className={labelClasses}>
        {spec.key}
      </label>
      <div className="flex-1">
        <input
          id={spec.key}
          type={spec.kind === "number" ? "number" : "text"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          list={suggestions?.length ? `${spec.key}-suggestions` : undefined}
          className={`${inputBase} ${inputColor}`}
        />
        {suggestions?.length ? (
          <datalist id={`${spec.key}-suggestions`}>
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        ) : null}
        {help ? <p className="mt-1 text-xs text-parchment/60">{help}</p> : null}
        {error ? <p className="mt-1 text-[13px] text-ember">{error}</p> : null}
      </div>
    </div>
  );
}
