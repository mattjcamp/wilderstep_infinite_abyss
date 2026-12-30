"use client";

/**
 * Adventures — DM Mode page for the complete stories set in a module's
 * world (adventures.json, src/adventures/adventure.ts). The list shows
 * each adventure and what it still needs; opening one gives four
 * views: Overview (premise, villain, opening, ending), Storyboard (the
 * Story Board, showing this adventure's cards), Beats (the
 * goals in order, stored in the adventure; "All settings" opens
 * BeatSettings for one of them) and Cast and places (links to game records, each
 * with a role).
 *
 * The open adventure, view and beat live in the URL (`&id=`, `&tab=`,
 * `&beat=`), so
 * Back from a map or character returns to the same place.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  adventureChecks,
  adventureGraph,
  alsoIn,
  GOAL_KINDS,
  goalText,
  linkedRefs,
  meetBeat,
  linksFromBeats,
  newBeat,
  normalizeAdventure,
  openings,
  parseRef,
  recordOf,
  refName,
  stepsOf,
  withBeatMoved,
  withFinale,
  withGoalKind,
  withOpensAfter,
  withoutBeats,
  type Adventure,
  type AdventureCheck,
  type Beat,
  type CastLink,
  type LinkModel,
} from "@/adventures/adventure";
import { oldBeats, questsFromAdventures, slug } from "@/adventures/beats";
import { whereabouts, withBoard, withSpot } from "@/adventures/placing";
import { wordsWhenMet, type MeetBeat } from "@/play/meetWords";
import { discardDraft, hasDraft, loadDraft } from "@/data_model/draft";
import { MODELS } from "@/data_model/models";
import { inheritedRecords } from "@/data_model/ownRecords";
import { publishItems, type PublishItem } from "@/data_model/publishClient";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { spriteUrl } from "@/data_model/spriteUrl";
import { records, storyInputFromModule, type StoryGraph, type StoryInput, type StoryNodeKind } from "@/story/derive";
import { planMakeReal } from "@/story/makeReal";
import { editDraftRecords, loadModuleWithDrafts, withRequirement } from "@/story/questEdits";
import { STORY_DRAFT_KEY, STORY_FILE, storyHasDraft } from "@/story/storyFile";
import { BeatPreview } from "./BeatPreview";
import { BoardPicker } from "./BoardPicker";
import { BeatSettings } from "./BeatSettings";
import { PersonPlace } from "./PersonPlace";
import { GoalPlace } from "./SpotPicker";
import { StoryBoard, type StoryBoardScope } from "./StoryBoard";
import { deleteRecordConfirmMessage, discardDraftConfirmMessage, DraftBanner } from "./editorShell";
import { editorMapHref, editorModelHref, editorStorySimHref } from "./moduleRoutes";
import { effectiveTagOrder } from "./mapTags";
import { matchesQuery, PickerDialogFrame } from "./PickerDialog";
import { usePublishServer } from "./usePublishServer";

type Rec = Record<string, unknown>;
type Tab = AdventureCheck["tab"] | "storyboard";
/** Files this page may write: "Create" in a link picker makes the
 *  record in its own file's draft. */
const EDITED = ["adventures", "maps", "dungeons", "npcs", "encounters", "items", "lore"] as const;
type EditedModel = (typeof EDITED)[number];

const str = (v: unknown) => (typeof v === "string" ? v : "");
const input = "w-full rounded border border-parchment/20 bg-ink/60 px-2 py-1 text-sm text-parchment placeholder:text-parchment/40 focus:border-parchment/60 focus:outline-none";
const btn = "rounded border border-parchment/30 px-2 py-1 text-sm text-parchment hover:bg-ink/60 disabled:opacity-40";
const small = "rounded border border-parchment/25 px-1.5 py-0.5 text-[13px] text-parchment/85 hover:bg-ink/60 disabled:opacity-30";
const panel = "rounded border border-parchment/15 bg-ink/40 p-4";

/** Sections of the Cast and places view. */
const SECTIONS: Array<{ title: string; noun: string; models: LinkModel[]; roles: string[]; note: string }> = [
  { title: "Locations", noun: "a location", models: ["maps", "dungeons"], roles: ["start", "hub", "lair", "landmark", "optional"], note: "What happens here" },
  { title: "Characters", noun: "a character", models: ["npcs"], roles: ["asks for help", "ally", "witness", "prisoner", "serves the villain"], note: "What they want or know" },
  { title: "Fights", noun: "a fight", models: ["encounters", "spawns"], roles: ["boss", "guards", "roaming", "optional"], note: "What winning changes" },
  { title: "Lore", noun: "lore", models: ["lore"], roles: ["history", "clue", "warning"], note: "What it reveals, and when" },
  { title: "Items", noun: "an item", models: ["items"], roles: ["the prize", "key", "reward"], note: "Why it matters" },
];
/** Drawn-card kind that "Make it real" turns into each model. */
const CREATE_AS: Partial<Record<LinkModel, StoryNodeKind>> = {
  maps: "place", dungeons: "dungeon", npcs: "person", encounters: "creature", items: "item", lore: "lore",
};
const PREFIX: Record<LinkModel, string> = {
  maps: "map", dungeons: "dungeon", npcs: "npc", encounters: "enc", spawns: "spawn", items: "item", lore: "lore",
};

function editHref(moduleId: string, ref: string): string {
  const p = parseRef(ref);
  if (!p) return editorModelHref(moduleId, "adventures");
  return p.model === "maps" ? editorMapHref(moduleId, p.id) : editorModelHref(moduleId, p.model, { id: p.id });
}

// ── Small form pieces ────────────────────────────────────────────────

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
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
function Text({ value, onSave, rows, placeholder, list, label, live }: {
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

function Num({ value, onSave, label }: { value: number | undefined; onSave: (v: number) => void; label: string }) {
  return <Text label={label} value={value === undefined ? "" : String(value)} onSave={(v) => onSave(Math.max(0, Math.floor(Number(v) || 0)))} />;
}

function Thumb({ record }: { record: Rec | undefined }) {
  const raw = str(record?.sprite) || str(record?.monster_party_tile);
  // eslint-disable-next-line @next/next/no-img-element
  return raw ? <img src={spriteUrl(raw)} alt="" className="h-7 w-7 shrink-0 object-contain [image-rendering:pixelated]" /> : <span className="h-7 w-7 shrink-0" />;
}

/** A button that opens a search over the module's records. */
function LinkPicker({ label, title, models, data, exclude, onPick, onCreate }: {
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

// ── The page ─────────────────────────────────────────────────────────

interface Ctx {
  moduleId: string;
  data: StoryInput;
  /** For the fight's pop-up in the preview. */
  monsters: Rec[];
  all: Adventure[];
  graph: StoryGraph;
  mapTagOrder: string[];
  edit: (model: EditedModel, fn: (rs: Rec[]) => Rec[]) => void;
}

export function AdventuresBrowse({ moduleId }: { moduleId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get("id") ?? "";
  const tab = (["overview", "storyboard", "beats", "cast"].includes(params.get("tab") ?? "") ? params.get("tab") : "overview") as Tab;
  const { available: canPublish } = usePublishServer();
  const beatId = params.get("beat") ?? "";
  const [base, setData] = useState<StoryInput | null>(null);
  const [mapTagOrder, setMapTagOrder] = useState<string[]>([]);
  const [raw, setRaw] = useState<Rec[]>([]);
  const [monsters, setMonsters] = useState<Rec[]>([]);
  const [inheritedIds, setInheritedIds] = useState<ReadonlySet<string>>(new Set());
  const [firstTile, setFirstTile] = useState<Rec | undefined>(undefined);
  const [drafts, setDrafts] = useState<EditedModel[]>([]);
  const [drawn, setDrawn] = useState(false);
  // Bumped to make the storyboard re-read its files (after Publish).
  const [boardRev, setBoardRev] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Draft writes run one after another: each reads the draft the last
  // one wrote.
  const queue = useRef<Promise<void>>(Promise.resolve());

  const readDrafts = () => {
    setDrafts(EDITED.filter((k) => hasDraft(moduleId, k)));
    setDrawn(storyHasDraft(moduleId));
  };
  const load = async () => {
    const [m, layers] = await Promise.all([loadModuleWithDrafts(moduleId), getEditorModuleSource().loadModelLayers(moduleId, "adventures")]);
    setData(storyInputFromModule(m.data));
    setRaw(records(m.data, "adventures"));
    setMonsters(records(m.data, "monsters"));
    setInheritedIds(new Set(inheritedRecords(layers.inherited, "adventures").map((r) => str(r.id))));
    setFirstTile(records(m.data, "map_tiles")[0]);
    setMapTagOrder(effectiveTagOrder(m.data.maps));
    readDrafts();
  };
  useEffect(() => {
    let cancelled = false;
    load().catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId]);

  const data = useMemo(() => base && { ...base, quests: questsFromAdventures(raw) }, [base, raw]);
  const all = useMemo(() => raw.map(normalizeAdventure), [raw]);
  const graph = useMemo(() => (data ? adventureGraph(data, all) : null), [data, all]);
  const checks = useMemo(
    () => new Map(data && graph ? all.map((a) => [a.id, adventureChecks(a, all, graph, data)]) : []),
    [all, data, graph],
  );

  if (error) return <p className="p-4 text-ember">Failed to load the module: {error}</p>;
  if (!data || !graph) return <p className="p-4 text-parchment/80">Reading the module…</p>;

  const edit: Ctx["edit"] = (model, fn) => {
    if (model === "adventures") setRaw(fn);
    else setData((d) => d && { ...d, [model]: fn(d[model]) });
    queue.current = queue.current
      .then(() => editDraftRecords(moduleId, model, fn))
      .then(readDrafts)
      .catch((e) => window.alert(`Couldn't save the draft: ${e instanceof Error ? e.message : String(e)}`));
  };
  const ctx: Ctx = { moduleId, data, monsters, all, graph, mapTagOrder, edit };
  const go = (id: string, t?: Tab, beat?: string) => router.push(editorModelHref(moduleId, "adventures", { id, tab: t, beat }));

  const create = (name: string, kind: Adventure["kind"]) => {
    const id = slug(name, new Set(all.map((a) => a.id)));
    const next: Rec = { id, name, kind, beats: [], cast: [] };
    edit("adventures", (rs) => [...rs, next]);
    go(id, "overview");
  };

  const publish = async () => {
    await queue.current;
    if (oldBeats(raw).length) return window.alert("Not published: some beats can't be read. Restore adventures.json from git first.");
    const files = [
      ...EDITED.filter((k) => hasDraft(moduleId, k)).map((key) => ({ key: key as string, fileName: MODELS[key].fileName })),
      ...(storyHasDraft(moduleId) ? [{ key: STORY_DRAFT_KEY, fileName: STORY_FILE }] : []),
    ];
    if (!window.confirm(`Publish these files of ${moduleId}?\n\n${files.map((f) => f.fileName).join("\n")}\n\nThis includes any unpublished changes made to them on other pages.`)) return;
    setBusy(true);
    try {
      const items: PublishItem[] = [];
      for (const f of files) items.push({ kind: "model", moduleId, modelKey: f.key, fileName: f.fileName, content: await loadDraft(moduleId, f.key) });
      const { results } = await publishItems(items);
      results.forEach((r, i) => r.ok && discardDraft(moduleId, files[i].key));
      const failed = results.flatMap((r, i) => (r.ok ? [] : [`${files[i].fileName}: ${r.error}`]));
      await load();
      setBoardRev((n) => n + 1);
      if (failed.length) window.alert(`Couldn't publish:\n${failed.join("\n")}`);
    } catch (e) {
      window.alert(`Publish error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!window.confirm(discardDraftConfirmMessage("adventures.json"))) return;
    await queue.current;
    discardDraft(moduleId, "adventures");
    await load();
    setBoardRev((n) => n + 1);
  };

  const unread = oldBeats(raw);
  const a = all.find((x) => x.id === openId);
  const beat = a?.beats.find((b) => b.id === beatId);
  const remove = () => {
    if (!a || !window.confirm(deleteRecordConfirmMessage({ kind: "adventure", name: a.name, fileName: "adventures.json", detail: `Its ${a.beats.length} beat${a.beats.length === 1 ? "" : "s"} go with it. Characters, maps and other linked records stay in the game.` }))) return;
    const beats = new Set(a.beats.map((b) => b.id));
    edit("adventures", (rs) => withoutBeats(rs.filter((r) => r.id !== a.id), beats));
    go("");
  };

  return (
    <div className={beat || (a && tab === "storyboard") ? "p-4" : "max-w-5xl p-4"}>
      <header className="flex flex-wrap items-center gap-2">
        {a ? <button type="button" className={btn} onClick={() => go("")}>← All adventures</button> : null}
        <h1 className="mr-auto font-display text-3xl text-parchment">{a ? a.name : "Adventures"}</h1>
        {a ? (
          <button type="button" className={btn} disabled={inheritedIds.has(a.id)} onClick={remove}
            title={inheritedIds.has(a.id) ? "It comes from another module: delete it there" : undefined}>Delete</button>
        ) : null}
        {drafts.includes("adventures") ? <button type="button" className={btn} onClick={() => void discard()}>Discard draft</button> : null}
        {canPublish && (drafts.length || drawn) ? <button type="button" className={`${btn} bg-ember/40`} disabled={busy} onClick={() => void publish()}>{busy ? "Publishing…" : "Publish"}</button> : null}
      </header>
      {drafts.length || drawn ? <DraftBanner /> : null}
      {unread.length ? (
        <p role="alert" className="mt-2 rounded border border-ember/60 bg-ember/25 px-3 py-2 text-sm text-parchment">
          <strong>{unread.length} beat{unread.length === 1 ? "" : "s"} can’t be read.</strong> This module’s published adventures.json was written by an
          older version of this screen, and the game doesn’t have these goals either: {unread.join(", ")}. Restore the file from git before you edit or publish here.
        </p>
      ) : null}
      {a && beat ? (
        <section className="mt-4">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={btn} onClick={() => go(a.id, "beats")}>← All beats</button>
            <h2 className="font-display text-xl text-parchment">Beat {a.beats.indexOf(beat) + 1}: {str(beat.name) || beat.id}</h2>
          </div>
          <BeatSettings key={beat.id} moduleId={moduleId} beat={beat} data={data} monsters={monsters} mapTagOrder={mapTagOrder}
            editMaps={(fn) => edit("maps", fn)}
            edit={(fn) => edit("adventures", (rs) => editBeatIn(rs, beat.id, fn))}
            endsMain={(on) => edit("adventures", (rs) => withFinale(rs, beat.id, on))} />
        </section>
      ) : a ? (
        <Detail key={a.id} a={a} tab={tab} checks={checks.get(a.id) ?? []} go={(t, b) => go(a.id, t, b)} firstTile={firstTile} ctx={ctx}
          board={{
            rev: boardRev,
            settled: () => queue.current,
            onChanged: (what) => (what === "story" ? readDrafts() : void load().catch((e) => setError(String(e)))),
          }} />
      ) : (
        <List ctx={ctx} checks={checks} missing={openId} open={(id) => go(id)} create={create} inheritedIds={inheritedIds} />
      )}
    </div>
  );
}

function List({ ctx, checks, missing, open, create, inheritedIds }: {
  ctx: Ctx; checks: Map<string, AdventureCheck[]>; missing: string; open: (id: string) => void;
  create: (name: string, kind: Adventure["kind"]) => void; inheritedIds: ReadonlySet<string>;
}) {
  const [name, setName] = useState("");
  const add = () => {
    if (name.trim()) create(name.trim(), ctx.all.some((a) => a.kind === "main") ? "side" : "main");
  };
  return (
    <>
      <p className="mt-1 text-sm text-parchment/80">
        Complete stories set in this world. Each one links to the maps, people, fights and lore it uses.
      </p>
      {missing ? <p className="mt-3 text-sm text-ember">There is no adventure “{missing}” in this module.</p> : null}
      <ul className="mt-4 space-y-2">
        {[...ctx.all].sort((x, y) => Number(x.kind === "side") - Number(y.kind === "side")).map((a) => {
          const n = checks.get(a.id)?.length ?? 0;
          const villain = a.villain?.name || (a.villain?.npc && refName(a.villain.npc, ctx.data)) || (a.villain?.fight && refName(a.villain.fight, ctx.data));
          return (
            <li key={a.id}>
              <button type="button" className={`${panel} block w-full text-left hover:border-parchment/50`} onClick={() => open(a.id)}>
                <span className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-display text-xl text-parchment">{a.name}</span>
                  <span className="text-[13px] text-parchment/60">{a.kind === "main" ? "Main adventure" : "Side adventure"}{inheritedIds.has(a.id) ? " · from another module" : ""}</span>
                  <span className={`ml-auto text-[13px] ${n ? "text-amber-200" : "text-emerald-200"}`}>{n ? `${n} to fix` : "Nothing missing"}</span>
                </span>
                {a.premise ? <span className="mt-1 block text-sm text-parchment/80">{a.premise}</span> : null}
                <span className="mt-1 block text-[13px] text-parchment/60">
                  {[villain ? `Villain: ${villain}` : "", `${a.beats.length} beat${a.beats.length === 1 ? "" : "s"}`, `${linkedRefs(a).length} linked`, a.levels ? `Levels ${a.levels}` : ""].filter(Boolean).join(" · ")}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!ctx.all.length ? <p className="mt-4 text-sm text-parchment/70">No adventures yet.</p> : null}
      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className={`${input} max-w-sm`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name of a new adventure" aria-label="Name of a new adventure" />
        <button type="submit" className={btn} disabled={!name.trim()}>+ New Adventure</button>
      </form>
    </>
  );
}

const editBeatIn = (adventures: Rec[], id: string, fn: (b: Rec) => Rec): Rec[] =>
  adventures.map((a) => {
    const beats = (a.beats ?? []) as Rec[];
    return beats.some((b) => b.id === id) ? { ...a, beats: beats.map((b) => (b.id === id ? fn(b) : b)) } : a;
  });

function Detail({ a, tab, checks, go, firstTile, ctx, board }: {
  a: Adventure; tab: Tab; checks: AdventureCheck[]; go: (t: Tab, beat?: string) => void; firstTile?: Rec; ctx: Ctx;
  board: { rev: number } & Pick<StoryBoardScope, "settled" | "onChanged">;
}) {
  const { data, edit } = ctx;
  const change = (fn: (x: Adventure) => Adventure) => edit("adventures", (rs) => rs.map((r) => (r.id === a.id ? (fn(normalizeAdventure(r)) as unknown as Rec) : r)));

  /** Make a record, then hand its link to `use`. */
  const createRecord = (use: (ref: string) => void) => (model: LinkModel, name: string) => {
    const kind = CREATE_AS[model];
    if (!kind) return;
    const plan = planMakeReal({ id: "card:new", kind, label: name }, { cards: [], strings: [] }, data, firstTile);
    edit(plan.model, (rs) => [...rs, plan.record]);
    use(plan.cardId);
  };

  /** Fixes a "still missing" line about a place right there. */
  const placeButton = ({ beat, step: i }: { beat: string; step: number }) => {
    const step = stepsOf(a.beats.find((b) => b.id === beat) ?? {})[i];
    if (!step) return null;
    const save = (fn: (s: Rec) => Rec) => edit("adventures", (rs) => editBeatIn(rs, beat, (b) => ({ ...b, steps: stepsOf(b).map((s, n) => (n === i ? fn(s) : s)) })));
    return step.kind === "meet"
      ? <PersonPlace buttonOnly moduleId={ctx.moduleId} step={step} beatId={beat} data={data} onPlace={(at) => save((s) => withSpot(s, at))} />
      : <GoalPlace buttonOnly moduleId={ctx.moduleId} step={step} data={data} onChange={save} />;
  };

  const tabs: Array<[Tab, string]> = [["overview", "Overview"], ["storyboard", "Storyboard"], ["beats", `Beats (${a.beats.length})`], ["cast", `Cast and places (${a.cast.length})`]];
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-1 border-b border-parchment/15" role="tablist">
        {tabs.map(([t, label]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => go(t)}
            className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === t ? "border-ember text-parchment" : "border-transparent text-parchment/65 hover:text-parchment"}`}>{label}</button>
        ))}
        <Link href={editorStorySimHref(ctx.moduleId)} className="ml-auto px-2 text-[13px] text-parchment/65 underline hover:text-parchment">Story Board (whole module)</Link>
      </div>
      {checks.length ? (
        <details className="mt-3 rounded border border-amber-200/30 bg-amber-200/5 px-3 py-2 text-sm text-parchment/85" open>
          <summary className="cursor-pointer font-semibold text-amber-200">Still missing ({checks.length})</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {checks.map((c) => (
              <li key={c.message}>{c.message}{c.place ? <span className="ml-2">{placeButton(c.place)}</span> : null}{c.tab !== tab ? <button type="button" className="ml-2 text-[13px] text-parchment/60 underline" onClick={() => go(c.tab)}>Go to {c.tab === "cast" ? "cast and places" : c.tab}</button> : null}</li>
            ))}
          </ul>
        </details>
      ) : <p className="mt-3 text-sm text-emerald-200">Nothing missing: every beat and link checks out.</p>}
      <div className="mt-4">
        {tab === "overview" ? <Overview a={a} change={change} createRecord={createRecord} ctx={ctx} />
          : tab === "beats" ? <Beats a={a} change={change} createRecord={createRecord} ctx={ctx} settings={(id) => go("beats", id)} />
          : tab === "storyboard" ? (
            <StoryBoard key={board.rev} moduleId={ctx.moduleId} scope={{
              adventure: a,
              all: ctx.all,
              settled: board.settled,
              onChanged: board.onChanged,
              addFromGame: (
                <LinkPicker label="Choose…" title={`Add to ${a.name}`} models={["maps", "dungeons", "npcs", "encounters", "spawns", "items", "lore"]} data={data}
                  exclude={new Set(linkedRefs(a))} onPick={(ref) => change((x) => ({ ...x, cast: [...x.cast, { ref }] }))} />
              ),
            }} />
          ) : <Cast a={a} change={change} createRecord={createRecord} ctx={ctx} />}
      </div>
    </>
  );
}

interface ViewProps {
  a: Adventure;
  change: (fn: (x: Adventure) => Adventure) => void;
  createRecord: (use: (ref: string) => void) => (model: LinkModel, name: string) => void;
  ctx: Ctx;
}

function Overview({ a, change, createRecord, ctx }: ViewProps) {
  const set = (k: keyof Adventure) => (v: string) => change((x) => ({ ...x, [k]: v || undefined }));
  const setVillain = (k: "name" | "goal" | "npc" | "fight") => (v: string) => change((x) => ({ ...x, villain: { ...x.villain, [k]: v || undefined } }));
  const v = a.villain ?? {};
  const slot = (k: "npc" | "fight", label: string, models: LinkModel[]) => (
    <div className="text-[13px] text-parchment/70">
      <p className="font-semibold text-parchment/85">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        {v[k] ? (
          <>
            <Thumb record={recordOf(v[k] as string, ctx.data)} />
            <Link className="text-sm text-parchment underline" href={editHref(ctx.moduleId, v[k] as string)}>{refName(v[k] as string, ctx.data)}</Link>
            <button type="button" className={small} onClick={() => setVillain(k)("")}>Unlink</button>
          </>
        ) : null}
        <LinkPicker label={v[k] ? "Change…" : "Choose…"} title={label} models={models} data={ctx.data} onPick={setVillain(k)} onCreate={createRecord(setVillain(k))} />
      </div>
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem_8rem]">
        <Field label="Name"><Text value={a.name} onSave={(n) => n && change((x) => ({ ...x, name: n }))} /></Field>
        <Field label="Kind">
          <select className={input} value={a.kind} onChange={(e) => { const kind = e.target.value as Adventure["kind"]; change((x) => ({ ...x, kind })); }}>
            <option value="main">Main adventure</option>
            <option value="side">Side adventure</option>
          </select>
        </Field>
        <Field label="Party levels"><Text value={a.levels ?? ""} placeholder="1-3" onSave={set("levels")} /></Field>
      </div>
      <Field label="Premise" hint="What is wrong in the world"><Text rows={3} value={a.premise ?? ""} onSave={set("premise")} /></Field>
      <Field label="Stakes" hint="What happens if nobody acts"><Text rows={2} value={a.stakes ?? ""} onSave={set("stakes")} /></Field>
      <section className={panel}>
        <h2 className="font-display text-xl text-parchment">Villain</h2>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <Field label="Name"><Text value={v.name ?? ""} onSave={setVillain("name")} /></Field>
          <Field label="What they want"><Text value={v.goal ?? ""} onSave={setVillain("goal")} /></Field>
          {slot("npc", "Who the party talks to", ["npcs"])}
          {slot("fight", "The fight", ["encounters", "spawns"])}
        </div>
      </section>
      <Field label="Opening" hint="How the party is pulled in"><Text rows={3} value={a.opening ?? ""} onSave={set("opening")} /></Field>
      <Field label="Ending" hint="What has changed when it is over"><Text rows={3} value={a.ending ?? ""} onSave={set("ending")} /></Field>
      <p className="text-[13px] text-parchment/55">These are notes for the designer. Players see the adventure’s name in their quest log, and read the text on the beats, characters and lore.</p>
    </div>
  );
}

/** What each goal kind points at. */
const GOAL_TARGET: Record<string, { key: string; model: LinkModel; label: string } | undefined> = {
  meet: { key: "npc_id", model: "npcs", label: "Who" },
  kill: { key: "encounter_id", model: "encounters", label: "Which fight" },
  retrieve: { key: "item_id", model: "items", label: "Which item" },
  reach: { key: "dungeon_id", model: "dungeons", label: "Which dungeon" },
};

function Beats({ a, change, createRecord, ctx, settings }: ViewProps & { settings: (beatId: string) => void }) {
  const { data, graph, edit } = ctx;
  const [name, setName] = useState("");
  // Beats whose form is open; a new one opens by itself.
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const setOpen = (id: string, on: boolean) => setEditing((s) => (s.has(id) === on ? s : new Set(on ? [...s, id] : [...s].filter((x) => x !== id))));
  const editBeat = (id: string, fn: (b: Rec) => Rec) => change((x) => ({ ...x, beats: x.beats.map((b) => (b.id === id ? (fn(b) as Beat) : b)) }));
  const remove = (b: Beat) => {
    if (!window.confirm(deleteRecordConfirmMessage({ kind: "beat", name: str(b.name) || b.id, fileName: "adventures.json", detail: "Beats that open after it lose that link." }))) return;
    edit("adventures", (rs) => withoutBeats(rs, new Set([b.id])));
  };
  const move = (i: number, d: number) => change((x) => {
    const beats = [...x.beats];
    if (!beats[i] || !beats[i + d]) return x;
    [beats[i], beats[i + d]] = [beats[i + d], beats[i]];
    return { ...x, beats };
  });
  const addNew = () => {
    if (!name.trim()) return;
    const beat = newBeat(name.trim(), a, ctx.all);
    change((x) => ({ ...x, beats: [...x.beats, beat] }));
    setOpen(beat.id, true);
    setName("");
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-parchment/75">Each beat is one goal that moves the story along. The list is the story’s order; “Opens” is what starts a beat in the game.</p>
      {a.beats.map((b, i) => {
        const steps = stepsOf(b);
        const head = (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-lg text-parchment/60">{i + 1}</span>
            <h2 className="mr-auto font-display text-lg text-parchment">{str(b.name) || b.id}</h2>
            <button type="button" className={small} aria-label="Move earlier" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className={small} aria-label="Move later" disabled={i === a.beats.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button type="button" className={small} onClick={() => settings(b.id)}>All settings</button>
            {ctx.all.length > 1 ? (
              <select className="rounded border border-parchment/25 bg-ink/60 px-1 py-0.5 text-[13px] text-parchment/85" value="" aria-label={`Move ${str(b.name) || b.id} to another adventure`}
                onChange={(e) => { const to = e.target.value; if (to) edit("adventures", (rs) => withBeatMoved(rs, b.id, to)); }}>
                <option value="">Move to…</option>
                {ctx.all.filter((o) => o.id !== a.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            ) : null}
            <button type="button" className={small} onClick={() => remove(b)}>Delete</button>
          </div>
        );
        const opens = openings(b.id, b, graph, data);
        const after = (Array.isArray(b.start_triggers) ? (b.start_triggers as Rec[]) : []).filter((t) => t.kind === "quest_done").map((t) => str(t.quest_id));
        const requires = (Array.isArray(b.requires) ? b.requires : []) as string[];
        const rewards = (b.rewards ?? {}) as Rec;
        const setReward = (k: string) => (n: number) => editBeat(b.id, (x) => ({ ...x, rewards: { ...((x.rewards as Rec) ?? {}), [k]: n } }));
        return (
          <section key={b.id} className={panel}>
            {head}
            <p className="mt-1 text-sm text-parchment/85"><span className="text-parchment/55">Goal: </span>{steps.length ? steps.map((s) => goalText(s, data)).join(b.complete_on === "any" ? ", or " : ", then ") : "none yet"}</p>
            <p className="mt-0.5 text-sm text-parchment/85"><span className="text-parchment/55">Opens: </span>{opens.join(", or ") || "nothing starts it yet"}{requires.length ? ` (only once ${requires.map((r) => str(data.quests.find((x) => x.id === r)?.name) || r).join(" and ")} is done)` : ""}</p>
            {b.learned ? <p className="mt-0.5 text-sm text-parchment/85"><span className="text-parchment/55">They learn: </span>{b.learned}</p> : null}
            <details className="mt-2" open={editing.has(b.id)} onToggle={(e) => setOpen(b.id, e.currentTarget.open)}>
              <summary className="cursor-pointer text-[13px] text-parchment/65 hover:text-parchment">Edit this beat</summary>
              <div className="mt-3 space-y-3">
                <Field label="Name"><Text live value={str(b.name)} onSave={(n) => n && editBeat(b.id, (x) => ({ ...x, name: n }))} /></Field>
                {steps.length > 1 ? (
                  <p className="text-[13px] text-parchment/65">This beat has {steps.length} goals. One goal per beat is easier to rearrange; edit them under All settings.</p>
                ) : (
                  <Goal step={steps[0]} beat={str(b.name)} data={data} createRecord={createRecord} moduleId={ctx.moduleId} beatId={b.id}
                    save={(fn) => editBeat(b.id, (x) => ({ ...x, steps: [fn(stepsOf(x)[0] ?? { id: `${b.id}_goal`, name: str(x.name), kind: "meet" })] }))} />
                )}
                <Field label="In the quest log" hint="What the party has to do, and why"><Text live rows={2} value={str(b.description)} onSave={(t) => editBeat(b.id, (x) => ({ ...x, description: t }))} /></Field>
                <Lines beat={b} said={meetBeat(b, graph)} data={data} save={(fn) => editBeat(b.id, fn)} />
                <Field label="What the party learns" hint="In the quest log once the beat is done"><Text value={b.learned ?? ""} onSave={(t) => editBeat(b.id, (x) => ({ ...x, learned: t || undefined }))} /></Field>
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Opens after another beat">
                    <select className={input} value="" onChange={(e) => { const before = e.target.value; if (before) editBeat(b.id, (x) => withOpensAfter(x, before, true)); }}>
                      <option value="">Add…</option>
                      {a.beats.filter((o) => o.id !== b.id && !after.includes(o.id)).map((o) => <option key={o.id} value={o.id}>{str(data.quests.find((x) => x.id === o.id)?.name) || o.id}</option>)}
                    </select>
                  </Field>
                  {after.map((id) => <button key={id} type="button" className={small} title="Remove" onClick={() => editBeat(b.id, (x) => withOpensAfter(x, id, false))}>After {str(data.quests.find((x) => x.id === id)?.name) || id} ✕</button>)}
                  {requires.map((id) => <button key={`r${id}`} type="button" className={small} title="Remove" onClick={() => editBeat(b.id, (x) => withRequirement([x], b.id, id, false)[0])}>Only once {str(data.quests.find((x) => x.id === id)?.name) || id} is done ✕</button>)}
                  <div className="w-24"><Field label="XP"><Num label="XP" value={rewards.xp as number | undefined} onSave={setReward("xp")} /></Field></div>
                  <div className="w-24"><Field label="Gold"><Num label="Gold" value={rewards.gold as number | undefined} onSave={setReward("gold")} /></Field></div>
                </div>
                <div className="text-[13px] text-parchment/70">
                  <p className="font-semibold text-parchment/85">Posted on a notice board</p>
                  <div className="mt-1">
                    <BoardPicker moduleId={ctx.moduleId} boards={Array.isArray(b.boards) ? (b.boards as string[]) : []} data={data} editMaps={(fn) => edit("maps", fn)} onPost={(id, add) => editBeat(b.id, (x) => withBoard(x, id, add, meetBeat(b, graph).given))} />
                  </div>
                </div>
                <p className="text-[13px] text-parchment/55">To have a person give it, set the Quest on their cell in the Map Editor. Item rewards and other triggers are under All settings.</p>
                {editing.has(b.id) ? <BeatPreview beatId={b.id} data={data} monsters={ctx.monsters} /> : null}
              </div>
            </details>
          </section>
        );
      })}
      <form className="flex flex-wrap gap-2 pt-2" onSubmit={(e) => { e.preventDefault(); addNew(); }}>
        <input className={`${input} max-w-xs`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name of a new beat" aria-label="Name of a new beat" />
        <button type="submit" className={btn} disabled={!name.trim()}>+ Add beat</button>
      </form>
    </div>
  );
}

/** What is said about a beat, asked for by who says it (play/meetWords.ts). */
function Lines({ beat, said, data, save }: { beat: Rec; said: MeetBeat; data: StoryInput; save: (fn: (b: Rec) => Rec) => void }) {
  const steps = stepsOf(beat);
  const step = steps.length === 1 && steps[0].kind === "meet" ? steps[0] : undefined;
  const who = step?.npc_id ? refName(`npc:${str(step.npc_id)}`, data) : "the person they meet";
  const nobody = "Nobody gives this beat, so this isn't said in the game";
  const words = step ? wordsWhenMet(str(step.meet_dialog), said) : "";
  const saveMet = (t: string) => save((b) => {
    const next: Rec = { ...b, steps: stepsOf(b).map((s) => ({ ...s, meet_dialog: t || undefined })) };
    // The start dialog was speaking for them; the line has its own place now.
    if (!said.given && !said.posted) delete next.start_dialog;
    return next;
  });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {step ? <Field label={`What ${who} says when met`} hint="The party hears this when they talk"><Text live rows={3} value={words} onSave={saveMet} /></Field> : null}
      {!step || said.given || said.posted ? (
        <Field label="Before" hint={said.given ? "Said by whoever gives it" : said.posted ? "Written on the notice board" : nobody}><Text live rows={3} value={str(beat.start_dialog)} onSave={(t) => save((b) => ({ ...b, start_dialog: t }))} /></Field>
      ) : null}
      <Field label={step && !said.given ? `What ${who} says after that` : "After"} hint={said.given ? "Said when it is handed in" : step ? "Each time the party talks to them again, until the adventure is over" : nobody}><Text live rows={3} value={str(beat.end_dialog)} onSave={(t) => save((b) => ({ ...b, end_dialog: t }))} /></Field>
    </div>
  );
}

function Goal({ step, beat, beatId, data, moduleId, save, createRecord }: {
  step: Rec | undefined; beat: string; beatId: string; data: StoryInput; moduleId: string; save: (fn: (s: Rec) => Rec) => void;
  createRecord: ViewProps["createRecord"];
}) {
  const s = step ?? { kind: "meet", name: beat };
  const kind = str(s.kind);
  const target = GOAL_TARGET[kind];
  const setTarget = (ref: string) => target && save((x) => ({ ...x, [target.key]: parseRef(ref)?.id }));
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-44">
        <Field label="Goal">
          <select className={input} value={kind} onChange={(e) => { const k = e.target.value; save((x) => withGoalKind(x, k)); }}>
            {GOAL_KINDS.map((g) => <option key={g.kind} value={g.kind}>{g.label}</option>)}
            {!GOAL_KINDS.some((g) => g.kind === kind) ? <option value={kind}>{kind}</option> : null}
          </select>
        </Field>
      </div>
      {target ? (
        <LinkPicker label={s[target.key] ? refName(`${PREFIX[target.model]}:${str(s[target.key])}`, data) : `${target.label}…`} title={target.label} models={[target.model]} data={data} onPick={setTarget} onCreate={createRecord(setTarget)} />
      ) : null}
      {kind === "kill" || kind === "clear_dungeon" ? <div className="w-20"><Field label="How many"><Num label="How many" value={Number(s.count ?? 1)} onSave={(n) => save((x) => ({ ...x, count: Math.max(1, n) }))} /></Field></div> : null}
      {kind === "meet" && s.npc_id ? (
        <PersonPlace moduleId={moduleId} step={s} beatId={beatId} data={data} onPlace={(at) => save((x) => withSpot(x, at))} />
      ) : <GoalPlace moduleId={moduleId} step={s} data={data} onChange={save} />}
    </div>
  );
}

function Cast({ a, change, createRecord, ctx }: ViewProps) {
  const { data, graph, all, moduleId } = ctx;
  const linked = new Set(linkedRefs(a));
  const add = (ref: string) => change((x) => (x.cast.some((c) => c.ref === ref) ? x : { ...x, cast: [...x.cast, { ref }] }));
  const setLink = (ref: string, patch: Partial<CastLink>) => change((x) => ({ ...x, cast: x.cast.map((c) => (c.ref === ref ? { ...c, ...patch } : c)) }));
  const suggested = linksFromBeats(a, graph, data);
  const places = (ref: string): string => {
    const n = graph.nodes.find((x) => x.id === ref);
    const held = graph.edges.filter((e) => e.from === ref && /^(held prisoner in|found in|keeps sanctuary in)$/.test(e.rel)).map((e) => `${e.rel} ${graph.nodes.find((x) => x.id === e.to)?.label ?? e.to}`);
    const on = Array.from(new Set((n?.at ?? []).map((c) => refName(`map:${c.map}`, data))));
    return [...held, on.length ? `in ${on.slice(0, 3).join(", ")}${on.length > 3 ? ` and ${on.length - 3} more` : ""}` : ""].filter(Boolean).join("; ");
  };
  return (
    <div className="space-y-4">
      {suggested.length ? (
        <section className="rounded border border-emerald-200/30 bg-emerald-200/5 px-3 py-2">
          <p className="text-sm font-semibold text-emerald-200">Your beats already use these</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {suggested.map((ref) => <button key={ref} type="button" className={small} onClick={() => add(ref)}>+ {refName(ref, data)}</button>)}
            {suggested.length > 1 ? <button type="button" className={`${small} text-emerald-200`} onClick={() => change((x) => ({ ...x, cast: [...x.cast, ...suggested.filter((r) => !x.cast.some((c) => c.ref === r)).map((ref) => ({ ref }))] }))}>Link all</button> : null}
          </div>
        </section>
      ) : null}
      {SECTIONS.map((s) => {
        const rows = a.cast.filter((c) => s.models.includes(parseRef(c.ref)?.model as LinkModel));
        const list = `roles-${s.title}`;
        return (
          <section key={s.title} className={panel}>
            <div className="flex items-center gap-2">
              <h2 className="mr-auto font-display text-xl text-parchment">{s.title}</h2>
              <LinkPicker label={`+ Link ${s.noun}`} title={s.title} models={s.models} data={data} exclude={linked} onPick={add} onCreate={createRecord(add)} />
            </div>
            <datalist id={list}>{s.roles.map((r) => <option key={r} value={r} />)}</datalist>
            <ul className="mt-2 space-y-2">
              {rows.map((c) => {
                const record = recordOf(c.ref, data);
                const others = alsoIn(c.ref, a, all);
                const where = s.models[0] === "maps" && c.ref.startsWith("map:") ? "" : places(c.ref);
                return (
                  <li key={c.ref} className="grid items-center gap-2 border-t border-parchment/10 pt-2 sm:grid-cols-[minmax(0,1.2fr)_10rem_minmax(0,1.5fr)_auto]">
                    <div className="flex min-w-0 items-center gap-2">
                      <Thumb record={record} />
                      <div className="min-w-0">
                        {record ? <Link className="block truncate text-sm text-parchment underline" href={editHref(moduleId, c.ref)}>{refName(c.ref, data)}</Link> : <span className="text-sm text-ember">{c.ref} (missing)</span>}
                        <span className="block truncate text-[12px] text-parchment/55" title={where}>{[where, others.length ? `also in ${others.map((o) => o.name).join(", ")}` : ""].filter(Boolean).join(" · ")}</span>
                      </div>
                    </div>
                    <Text label={`Role of ${refName(c.ref, data)}`} list={list} placeholder="Role" value={c.role ?? ""} onSave={(role) => setLink(c.ref, { role: role || undefined })} />
                    <Text label={`Note on ${refName(c.ref, data)}`} placeholder={s.note} value={c.note ?? ""} onSave={(note) => setLink(c.ref, { note: note || undefined })} />
                    <button type="button" className={small} title="Takes it out of this adventure. The record stays in the game." onClick={() => change((x) => ({ ...x, cast: x.cast.filter((y) => y.ref !== c.ref) }))}>Unlink</button>
                  </li>
                );
              })}
            </ul>
            {!rows.length ? <p className="mt-1 text-[13px] text-parchment/55">None linked.</p> : null}
          </section>
        );
      })}
    </div>
  );
}
