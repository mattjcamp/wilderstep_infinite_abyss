"use client";

/** The small form pieces the Adventures pages share: labelled fields,
 *  text that saves as a draft, and the picker over game records. */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LinkModel } from "@/adventures/adventure";
import { whereabouts } from "@/adventures/placing";
import { MODELS } from "@/data_model/models";
import { spriteUrl } from "@/data_model/spriteUrl";
import type { StoryInput, StoryNodeKind } from "@/story/derive";
import { SuggestNames } from "./StoryDetailsHelp";
import { matchesQuery, PickerDialogFrame } from "./PickerDialog";

export type Rec = Record<string, unknown>;
/** Makes a record of this name, then hands its link to `use`. */
export type CreateRecord = (use: (ref: string) => void) => (model: LinkModel, name: string) => void;

export const str = (v: unknown) => (typeof v === "string" ? v : "");
export const input = "w-full rounded border border-parchment/20 bg-ink/60 px-2 py-1 text-sm text-parchment placeholder:text-parchment/40 focus:border-parchment/60 focus:outline-none";
export const btn = "rounded border border-parchment/30 px-2 py-1 text-sm text-parchment hover:bg-ink/60 disabled:opacity-40";
export const small = "rounded border border-parchment/25 px-1.5 py-0.5 text-[13px] text-parchment/85 hover:bg-ink/60 disabled:opacity-30";
export const panel = "rounded border border-parchment/15 bg-ink/40 p-4";

/** Drawn-card kind that "Make it real" turns into each model. */
export const CREATE_AS: Partial<Record<LinkModel, StoryNodeKind>> = {
  maps: "place", dungeons: "dungeon", npcs: "person", encounters: "creature", items: "item", lore: "lore",
};
export const PREFIX: Record<LinkModel, string> = {
  maps: "map", dungeons: "dungeon", npcs: "npc", encounters: "enc", spawns: "spawn", items: "item", lore: "lore",
};

// ── Small form pieces ────────────────────────────────────────────────

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-[13px] text-parchment/70">
      <span className="font-semibold text-parchment/85">{label}</span>
      {hint ? <span className="ml-2 text-parchment/50">{hint}</span> : null}
      <div className="mt-1">{children}</div>
    </label>
  );
}

/** Text that saves when the writer leaves the field, not per key; with
 *  `live` also when they pause, for text shown in a preview. */
export function Text({ value, onSave, rows, placeholder, list, label, live }: {
  value: string; onSave: (v: string) => void; rows?: number; placeholder?: string; list?: string; label?: string; live?: boolean;
}) {
  const [text, setText] = useState(value);
  // What a pause saved comes back trimmed: leave the space being typed.
  useEffect(() => setText((t) => (t.trim() === value ? t : value)), [value]);
  const save = () => {
    if (text.trim() !== value) onSave(text.trim());
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!live) return;
    const t = window.setTimeout(() => saveRef.current(), 500);
    return () => window.clearTimeout(t);
  }, [live, text]);
  return rows ? (
    <textarea aria-label={label} className={input} rows={rows} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={save} />
  ) : (
    <input aria-label={label} className={input} list={list} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
  );
}

export function Num({ value, onSave, label, live }: { value: number | undefined; onSave: (v: number) => void; label: string; live?: boolean }) {
  return <Text live={live} label={label} value={value === undefined ? "" : String(value)} onSave={(v) => onSave(Math.max(0, Math.floor(Number(v) || 0)))} />;
}

export function Thumb({ record }: { record: Rec | undefined }) {
  const raw = str(record?.sprite) || str(record?.monster_party_tile);
  // eslint-disable-next-line @next/next/no-img-element
  return raw ? <img src={spriteUrl(raw)} alt="" className="h-7 w-7 shrink-0 object-contain [image-rendering:pixelated]" /> : <span className="h-7 w-7 shrink-0" />;
}

/** A button that opens a search over the module's records. */
export function LinkPicker({ label, title, models, data, exclude, onPick, onCreate }: {
  label: ReactNode;
  title: string;
  models: LinkModel[];
  data: StoryInput;
  exclude?: ReadonlySet<string>;
  onPick: (ref: string) => void;
  /** Make a new record of this name; it is then picked. */
  onCreate?: (model: LinkModel, name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const where = useMemo(() => (open && models.includes("npcs") ? whereabouts(data.maps, data.dungeons) : new Map<string, string>()), [data.dungeons, data.maps, models, open]);
  // People on no map yet come first: they are free to use.
  const placed = (o: { record: Rec; model: LinkModel }) => o.model === "npcs" && where.has(str(o.record.id));
  const options = open
    ? models.flatMap((model) =>
        data[model]
          .filter((r) => !(model === "maps" && Array.isArray(r.tags) && r.tags.includes("battle_screen_arena")))
          .map((r) => ({ ref: `${PREFIX[model]}:${str(r.id)}`, record: r, model })),
      ).filter((o) => !exclude?.has(o.ref) && matchesQuery(`${str(o.record.name)} ${str(o.record.id)} ${(Array.isArray(o.record.tags) ? o.record.tags : []).join(" ")}`, q)).sort((x, y) => (x.model === "npcs" && y.model === "npcs" ? Number(placed(x)) - Number(placed(y)) : 0))
    : [];
  const close = () => {
    setOpen(false);
    setQ("");
  };
  return (
    <>
      <button type="button" className={btn} onClick={() => setOpen(true)}>{label}</button>
      {open ? (
        <PickerDialogFrame title={title} count={`${options.length}`} search={q} onSearch={setQ} onClose={close}
          toolbar={onCreate && q.trim() ? models.filter((m) => CREATE_AS[m]).map((m) => (
            <button key={m} type="button" className={btn} onClick={() => { onCreate(m, q.trim()); close(); }}>
              Create {MODELS[m].label.toLowerCase().replace(/s$/, "")} “{q.trim()}”
            </button>
          )) : undefined}>
          {onCreate && !q.trim() ? models.filter((m) => CREATE_AS[m]).map((m) => <SuggestNames key={m} model={m} data={data} onPick={(name) => { onCreate(m, name); close(); }} />) : null}
          <ul className="grid gap-1 sm:grid-cols-2">
            {options.map((o) => (
              <li key={o.ref}>
                <button type="button" className="flex w-full items-center gap-2 rounded border border-parchment/10 px-2 py-1 text-left text-sm text-parchment hover:border-parchment/50 hover:bg-ink/60"
                  onClick={() => { onPick(o.ref); close(); }}>
                  <Thumb record={o.record} />
                  <span className="min-w-0 flex-1 truncate">{str(o.record.name) || str(o.record.id)}</span>
                  {o.model === "npcs" ? <span className="shrink-0 text-[12px] text-parchment/60">{where.get(str(o.record.id)) ?? "not placed yet"}</span> : null}
                  <span className="truncate font-mono text-[12px] text-parchment/50">{str(o.record.id)}</span>
                </button>
              </li>
            ))}
          </ul>
          {!options.length ? <p className="text-sm text-parchment/60">Nothing matches.{onCreate ? " Type a name to create it." : ""}</p> : null}
        </PickerDialogFrame>
      ) : null}
    </>
  );
}
