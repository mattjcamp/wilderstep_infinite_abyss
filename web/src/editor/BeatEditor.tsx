"use client";

/**
 * The one form for a beat: how it starts, its goal, what is said, what
 * it pays, and the pop-ups players get from it. Only what this beat uses
 * is shown (adventures/beatForm.ts); other ways to start are added from
 * a menu. Everything saves to the draft as it is edited.
 */

import { useMemo, useState, type ReactNode } from "react";
import { GOAL_KINDS, meetBeat, parseRef, refName, stepsOf, withBeatName, withGoalKind, withOpensAfter, type Adventure, type Beat, type LinkModel } from "@/adventures/adventure";
import { beatFields } from "@/adventures/beatForm";
import { loreReadAt, placesOf, withBoard, withLoreAt, withSpot } from "@/adventures/placing";
import { aboutPerson } from "@/play/adventurePlaces";
import { wordsWhenMet } from "@/play/meetWords";
import type { StoryGraph, StoryInput } from "@/story/derive";
import { withRequirement } from "@/story/questEdits";
import { Field, input, LinkPicker, Num, panel, PREFIX, small, str, Text, type CreateRecord, type Rec } from "./adventureForms";
import { BeatPreview } from "./BeatPreview";
import { RewardsEditor, type Rewards } from "./BeatRewards";
import { BoardPicker } from "./BoardPicker";
import { UNWRITTEN } from "@/story/ideas";
import { deleteRecordConfirmMessage } from "./editorShell";
import { MapPickerField, MapTagOrderContext, type PickableMap } from "./MapPickerDialog";
import { PersonPlace } from "./PersonPlace";
import { GoalPlace, SpotButton, SpotText } from "./SpotPicker";
import { SuggestLine } from "./StoryDetailsHelp";
import { TagsPicker } from "./TagsPicker";

type EditBeat = (fn: (b: Rec) => Rec) => void;
type EditMaps = (fn: (maps: Rec[]) => Rec[]) => void;
const list = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : []);
const ids = (v: unknown): string[] => (Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === "string") : []);

export function BeatEditor({ moduleId, adventure, beat, data, graph, monsters, mapTagOrder, checks, createRecord, edit, editMaps, editLore, endsMain }: {
  moduleId: string;
  adventure: Adventure;
  beat: Beat;
  data: StoryInput;
  graph: StoryGraph;
  /** For the fight's pop-up in the preview. */
  monsters: Rec[];
  mapTagOrder: string[];
  /** What this beat still needs. */
  checks: readonly string[];
  createRecord: CreateRecord;
  edit: EditBeat;
  editMaps: EditMaps;
  editLore: EditMaps;
  /** Makes it the one beat that ends the main adventure. */
  endsMain: (on: boolean) => void;
}) {
  const said = meetBeat(beat, graph);
  const show = beatFields(beat, said, adventure, (id) => placesOf(id, data.maps).length > 0);
  const steps = stepsOf(beat);
  const givers = useMemo(() => giversOf(beat.id, data), [beat.id, data]);
  const giver = [...new Set(givers.map((g) => g.name))].join(" or ") || "the person who asks";
  const met = [...new Set(steps.filter((s) => aboutPerson(s.kind) && s.npc_id).map((s) => refName(`npc:${str(s.npc_id)}`, data)))].join(" or ");
  const set = (key: string) => (v: string) => edit((b) => {
    const next: Rec = { ...b, [key]: v };
    if (!v) delete next[key];
    return next;
  });
  const flag = (key: string, on: boolean, value: unknown = true) => edit((b) => {
    const next: Rec = { ...b, [key]: value };
    if (!on) delete next[key];
    return next;
  });
  const setStep = (i: number, fn: (s: Rec) => Rec) => edit((b) => ({
    ...b,
    steps: stepsOf(b).map((s, n) => (n === i ? Object.fromEntries(Object.entries(fn(s)).filter(([, v]) => v !== undefined)) : s)),
  }));
  const setMeetLine = (i: number, t: string) => edit((b) => {
    const next: Rec = { ...b, steps: stepsOf(b).map((x, n) => (n === i ? { ...x, meet_dialog: t || undefined } : x)) };
    // The start dialog was speaking for them; the line has its own place now.
    if (!show.start && steps.length === 1) delete next.start_dialog;
    return next;
  });
  const addGoal = () => edit((b) => {
    const taken = new Set(stepsOf(b).map((s) => str(s.id)));
    let id = `${beat.id}_goal`;
    for (let n = 2; taken.has(id); n++) id = `${beat.id}_goal_${n}`;
    return { ...b, steps: [...stepsOf(b), { id, name: taken.size ? `Goal ${taken.size + 1}` : str(b.name), kind: "meet" }] };
  });
  const removeGoal = (i: number) => {
    if (!window.confirm(deleteRecordConfirmMessage({ kind: "goal", name: str(steps[i].name) || "this goal", fileName: "adventures.json", detail: `This removes it from the beat “${str(beat.name)}”.` }))) return;
    edit((b) => ({ ...b, steps: stepsOf(b).filter((_, n) => n !== i) }));
  };
  const existingTags = useMemo(() => [...new Set(data.quests.flatMap((q) => ids(q.tags)))].sort(), [data.quests]);

  return (
    <MapTagOrderContext.Provider value={mapTagOrder}>
      <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
        <div className="space-y-4">
          {checks.length ? (
            <ul className="list-disc rounded border border-amber-200/30 bg-amber-200/5 py-2 pl-7 pr-3 text-sm text-amber-100">
              {checks.map((c) => <li key={c}>{c}</li>)}
            </ul>
          ) : null}
          <section className={`${panel} space-y-3`}>
            <Field label="Name"><Text live value={str(beat.name)} onSave={(n) => n && edit((b) => withBeatName(b, n))} /></Field>
            <Field label="In the quest log" hint="What the party has to do, and why"><Text live rows={2} value={str(beat.description)} onSave={(t) => edit((b) => ({ ...b, description: t }))} /></Field>
            <Field label="What the party learns" hint="In the quest log once the beat is done"><Text value={beat.learned ?? ""} onSave={set("learned")} /></Field>
          </section>

          <Section title="How it starts">
            <Starts moduleId={moduleId} adventure={adventure} beat={beat} data={data} givers={givers} createRecord={createRecord} edit={edit} editMaps={editMaps} />
            {show.start ? (
              <Field label={show.start === "giver" ? `What ${giver} says to ask for it` : "Written on the notice"} hint="Blank: the quest log text">
                <Text live rows={3} value={str(beat.start_dialog)} onSave={set("start_dialog")} />
              </Field>
            ) : null}
            {show.start && !str(beat.start_dialog) ? <SuggestLine use="ask" adventure={adventure} beat={beat} data={data} onPick={set("start_dialog")} /> : null}
          </Section>

          <Section title={steps.length > 1 ? "Goals" : "Goal"}>
            {steps.map((s, i) => (
              <div key={str(s.id) || i} className={steps.length > 1 ? "space-y-3 border-t border-parchment/10 pt-3 first-of-type:border-t-0 first-of-type:pt-0" : "space-y-3"}>
                {steps.length > 1 ? (
                  <div className="flex items-center gap-2">
                    <span className="mr-auto text-sm text-parchment/85">Goal {i + 1}</span>
                    <button type="button" className={small} onClick={() => removeGoal(i)}>Remove</button>
                  </div>
                ) : null}
                <Goal step={s} beat={beat} data={data} moduleId={moduleId} createRecord={createRecord} editMaps={editMaps} save={(fn) => setStep(i, fn)} />
                {aboutPerson(s.kind) && s.npc_id ? (
                  <Field label={`What ${refName(`npc:${str(s.npc_id)}`, data)} says when ${s.kind === "free" ? "freed" : "met"}`}>
                    <Text live rows={3} value={wordsWhenMet(str(s.meet_dialog), said)} onSave={(t) => setMeetLine(i, t)} />
                  </Field>
                ) : null}
                {aboutPerson(s.kind) && s.npc_id && !wordsWhenMet(str(s.meet_dialog), said) ? <SuggestLine use="met" adventure={adventure} beat={beat} data={data} onPick={(t) => setMeetLine(i, t)} /> : null}
                {s.kind === "read_lore" && s.lore_id ? <LoreText loreId={str(s.lore_id)} adventure={adventure} beat={beat} data={data} editLore={editLore} /> : null}
                <GoalMore step={s} several={steps.length > 1} beatName={str(beat.name)} data={data} moduleId={moduleId} save={(fn) => setStep(i, fn)} />
              </div>
            ))}
            {show.choice ? (
              <Field label="The beat is done when">
                <select className={`${input} max-w-xs`} value={beat.complete_on === "any" ? "any" : "all"} onChange={(e) => flag("complete_on", e.target.value === "any", "any")}>
                  <option value="all">every goal is done</option>
                  <option value="any">any one goal is done (a choice)</option>
                </select>
              </Field>
            ) : null}
            {steps.length > 1 && beat.complete_on !== "any" ? <p className="text-[13px] text-amber-200/90">One goal per beat is easier to rearrange: give each of these a beat of its own.</p> : null}
            <button type="button" className={small} onClick={addGoal}>{steps.length ? "+ Another goal" : "+ Add a goal"}</button>
          </Section>

          <Section title="When it is done">
            {show.returnToGiver ? (
              <Check on={beat.return_to_giver === true} onChange={(on) => flag("return_to_giver", on)} label={`The party must go back to ${giver} to finish it`}
                hint={givers.length ? undefined : "Nobody gives this beat, so there is no one to go back to."} />
            ) : null}
            {show.end ? (
              <Field label={show.end === "giver" ? `What ${giver} says when it is handed in` : `What ${met} says after that`}
                hint={show.end === "met" ? "Each time they talk again, until the adventure is over" : beat.return_to_giver === true ? undefined : "Only heard if it was done before they asked"}>
                <Text live rows={3} value={str(beat.end_dialog)} onSave={set("end_dialog")} />
              </Field>
            ) : null}
            {show.end && !str(beat.end_dialog) ? <SuggestLine use="end" adventure={adventure} beat={beat} data={data} onPick={set("end_dialog")} /> : null}
            <RewardsEditor rewards={beat.rewards as Rewards | undefined} moduleId={moduleId} data={data} onUpdate={(r) => flag("rewards", r !== undefined, r)} />
            {show.finale ? <Check on={beat.main_quest === true} onChange={endsMain} label="Ends the main adventure" hint="Plays the finale. Only one beat can: ticking it unticks any other." /> : null}
          </Section>

          <details className={panel}>
            <summary className="cursor-pointer text-sm text-parchment/70">Tags and id</summary>
            <div className="mt-2 space-y-2">
              <TagsPicker tags={ids(beat.tags)} existing={existingTags} onChange={(tags) => edit((b) => ({ ...b, tags }))} />
              <p className="font-mono text-[13px] text-parchment/60">{beat.id}</p>
            </div>
          </details>
        </div>
        <div className="xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto">
          <BeatPreview beatId={beat.id} data={data} monsters={monsters} />
        </div>
      </div>
    </MapTagOrderContext.Provider>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={panel} aria-label={title}>
      <h3 className="font-display text-lg text-parchment">{title}</h3>
      <div className="mt-2 space-y-3">{children}</div>
    </section>
  );
}

function Check({ on, onChange, label, hint }: { on: boolean; onChange: (on: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-2 text-sm text-parchment/85">
      <input type="checkbox" className="mt-1" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}{hint ? <span className="block text-[13px] text-parchment/55">{hint}</span> : null}</span>
    </label>
  );
}

// ── How it starts ────────────────────────────────────────────────────

/** Everyone standing on a cell tagged with the beat. */
function giversOf(beatId: string, data: StoryInput) {
  return data.maps.flatMap((m) => ((m.grid as Array<Array<Rec | null>> | undefined) ?? []).flatMap((cells, row) => cells.flatMap((c, col) =>
    c?.quest === beatId && c.npc ? [{ name: refName(`npc:${str(c.npc)}`, data), at: { map: String(m.id), col, row } }] : [])));
}

/** Ways to start that are kept in the beat's `start_triggers`. */
const TRIGGERS: Array<[kind: string, menu: string, row: string]> = [
  ["quest_done", "After another beat", "After"],
  ["enter_map", "On entering a map", "On entering"],
  ["leave_map", "On leaving a map", "On leaving"],
  ["read_lore", "On reading lore", "On reading"],
  ["game_start", "When a new game starts", "When a new game starts"],
];

function Starts({ moduleId, adventure, beat, data, givers, createRecord, edit, editMaps }: {
  moduleId: string; adventure: Adventure; beat: Beat; data: StoryInput; givers: ReturnType<typeof giversOf>;
  createRecord: CreateRecord; edit: EditBeat; editMaps: EditMaps;
}) {
  const triggers = list(beat.start_triggers);
  const boards = ids(beat.boards);
  const requires = ids(beat.requires);
  // Chosen from the menu, nothing picked yet.
  const [board, setBoard] = useState(false);
  const [only, setOnly] = useState(false);
  const save = (fn: (ts: Rec[]) => Rec[]) => edit((b) => {
    const next: Rec = { ...b, start_triggers: fn(list(b.start_triggers)) };
    if (!(next.start_triggers as Rec[]).length) delete next.start_triggers;
    return next;
  });
  const setAt = (i: number, patch: Rec) => save((ts) => ts.map((t, n) => (n === i ? Object.fromEntries(Object.entries({ ...t, ...patch }).filter(([, v]) => v !== "")) : t)));
  const others = data.quests.filter((q) => q.id !== beat.id);
  const mine = new Set(adventure.beats.map((b) => b.id));
  const beatPicker = (value: string, label: string, onPick: (id: string) => void) => (
    <select className={`${input} max-w-md`} aria-label={label} value={value} onChange={(e) => onPick(e.target.value)}>
      <option value="">Choose a beat…</option>
      {value && !others.some((q) => q.id === value) ? <option value={value}>{value} (missing)</option> : null}
      {[others.filter((q) => mine.has(str(q.id))), others.filter((q) => !mine.has(str(q.id)))].map((group, i) => group.length ? (
        <optgroup key={i} label={i ? "Other adventures" : "This adventure"}>
          {group.map((q) => <option key={str(q.id)} value={str(q.id)}>{str(q.name) || str(q.id)}</option>)}
        </optgroup>
      ) : null)}
    </select>
  );
  const nothing = !triggers.length && !boards.length && !givers.length && !board;
  return (
    <>
      {nothing ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-amber-200">Nothing starts it yet.
          {requires.length === 1 ? <button type="button" className={small} onClick={() => edit((b) => withOpensAfter(withRequirement([b], beat.id, requires[0], false)[0], requires[0], true))}>Start it as soon as “{str(data.quests.find((q) => q.id === requires[0])?.name) || requires[0]}” is done</button> : null}
        </p>
      ) : null}
      {givers.map((g) => (
        <p key={`${g.at.map}:${g.at.col}:${g.at.row}`} className="text-sm text-parchment/85">{g.name} asks for it in <SpotText moduleId={moduleId} maps={data.maps} at={g.at} />.</p>
      ))}
      {triggers.map((t, i) => {
        const kind = str(t.kind);
        const setLore = (ref: string) => setAt(i, { lore_id: parseRef(ref)?.id });
        return (
          <div key={i} className="space-y-1.5 rounded border border-parchment/15 px-2 py-2">
            <div className="flex flex-wrap items-center gap-2 text-sm text-parchment/85">
              <span>{TRIGGERS.find(([k]) => k === kind)?.[2] ?? kind}</span>
              <div className="min-w-0 flex-1">
                {kind === "quest_done" ? beatPicker(str(t.quest_id), "Which beat comes before", (id) => setAt(i, { quest_id: id }))
                  : kind === "enter_map" || kind === "leave_map" ? <MapPickerField className="w-full max-w-md" title={kind === "enter_map" ? "Entering which map?" : "Leaving which map?"} value={str(t.map_id)} maps={data.maps as unknown as PickableMap[]} onChange={(id) => setAt(i, { map_id: id })} />
                  : kind === "read_lore" ? <LinkPicker label={t.lore_id ? refName(`lore:${str(t.lore_id)}`, data) : "Which lore…"} title="Which lore" models={["lore"]} data={data} onPick={setLore} onCreate={createRecord(setLore)} />
                  : null}
              </div>
              <button type="button" className={small} aria-label="Remove this start" onClick={() => save((ts) => ts.filter((_, n) => n !== i))}>✕</button>
            </div>
            <Text live label="Line on its pop-up" value={str(t.message)} placeholder="Line on its pop-up (blank: the goal)" onSave={(v) => setAt(i, { message: v })} />
          </div>
        );
      })}
      {boards.length || board ? (
        <div className="flex flex-wrap items-center gap-2 rounded border border-parchment/15 px-2 py-2 text-sm text-parchment/85">
          <span>On a notice board</span>
          <BoardPicker moduleId={moduleId} boards={boards} data={data} startOpen={board && !boards.length} editMaps={editMaps}
            onPost={(id, add) => {
              if (add) setBoard(false);
              edit((b) => withBoard(b, id, add, givers.length > 0));
            }} />
          {board && !boards.length ? <button type="button" className={`${small} ml-auto`} aria-label="Remove this start" onClick={() => setBoard(false)}>✕</button> : null}
        </div>
      ) : null}
      {requires.map((id) => (
        <div key={id} className="flex flex-wrap items-center gap-2 text-sm text-parchment/85">
          <span className="mr-auto">Only once “{str(data.quests.find((q) => q.id === id)?.name) || id}” is done</span>
          <button type="button" className={small} aria-label="Remove this condition" onClick={() => edit((b) => withRequirement([b], beat.id, id, false)[0])}>✕</button>
        </div>
      ))}
      {only ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-parchment/85">
          <span>Only once</span>
          {beatPicker("", "Which beat must be done first", (id) => {
            if (id) edit((b) => withRequirement([b], beat.id, id, true)[0]);
            setOnly(false);
          })}
          <button type="button" className={small} aria-label="Remove this condition" onClick={() => setOnly(false)}>✕</button>
        </div>
      ) : null}
      <select className={`${input} max-w-xs`} aria-label="Add a way to start" value="" onChange={(e) => {
        const kind = e.target.value;
        if (kind === "board") setBoard(true);
        else if (kind === "only") setOnly(true);
        else if (kind) save((ts) => [...ts, { kind }]);
      }}>
        <option value="">+ Add…</option>
        <optgroup label="Starts">
          {TRIGGERS.filter(([kind]) => kind !== "game_start" || !triggers.some((t) => t.kind === kind)).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          {boards.length ? null : <option value="board">On a notice board</option>}
        </optgroup>
        <optgroup label="Condition">
          <option value="only">Only once another beat is done</option>
        </optgroup>
      </select>
      {givers.length ? null : <p className="text-[13px] text-parchment/55">To have a person ask for it, set the Quest on their cell in the Map Editor.</p>}
    </>
  );
}

// ── The goal ─────────────────────────────────────────────────────────

/** What each goal kind points at. */
const GOAL_TARGET: Record<string, { key: string; model: LinkModel; label: string } | undefined> = {
  meet: { key: "npc_id", model: "npcs", label: "Who" },
  free: { key: "npc_id", model: "npcs", label: "Who" },
  kill: { key: "encounter_id", model: "encounters", label: "Which fight" },
  retrieve: { key: "item_id", model: "items", label: "Which item" },
  reach: { key: "dungeon_id", model: "dungeons", label: "Which dungeon" },
  read_lore: { key: "lore_id", model: "lore", label: "Which lore" },
};

function Goal({ step: s, beat, data, moduleId, save, createRecord, editMaps }: {
  step: Rec; beat: Beat; data: StoryInput; moduleId: string; save: (fn: (s: Rec) => Rec) => void; createRecord: CreateRecord; editMaps: EditMaps;
}) {
  const kind = str(s.kind);
  const target = GOAL_TARGET[kind];
  const setTarget = (ref: string) => target && save((x) => ({ ...x, [target.key]: parseRef(ref)?.id }));
  return (
    <div className="flex flex-wrap items-end gap-3">
      <select aria-label="Kind of goal" className={`${input} max-w-44`} value={kind} onChange={(e) => { const k = e.target.value; save((x) => withGoalKind(x, k)); }}>
        {GOAL_KINDS.map((g) => <option key={g.kind} value={g.kind}>{g.label}</option>)}
        {!GOAL_KINDS.some((g) => g.kind === kind) ? <option value={kind}>{kind} (not supported)</option> : null}
      </select>
      {target ? (
        <LinkPicker label={s[target.key] ? refName(`${PREFIX[target.model]}:${str(s[target.key])}`, data) : `${target.label}…`} title={target.label} models={[target.model]} data={data} onPick={setTarget} onCreate={createRecord(setTarget)} />
      ) : null}
      {kind === "kill" || kind === "clear_dungeon" ? <div className="w-20"><Field label="How many"><Num label="How many" value={Number(s.count ?? 1)} onSave={(n) => save((x) => ({ ...x, count: Math.max(1, n) }))} /></Field></div> : null}
      {aboutPerson(kind) && s.npc_id ? <PersonPlace moduleId={moduleId} step={s} beatId={beat.id} data={data} onPlace={(at) => save((x) => withSpot(x, at))} />
        : kind === "read_lore" && s.lore_id ? <LorePlace moduleId={moduleId} loreId={str(s.lore_id)} data={data} editMaps={editMaps} />
        : <GoalPlace moduleId={moduleId} step={s} data={data} onChange={save} />}
    </div>
  );
}

/** The lore itself, as the party reads it. */
function LoreText({ loreId, adventure, beat, data, editLore }: { loreId: string; adventure: Adventure; beat: Beat; data: StoryInput; editLore: EditMaps }) {
  const lore = data.lore.find((l) => l.id === loreId);
  if (!lore) return null;
  const text = (Array.isArray(lore.paragraphs) ? lore.paragraphs : []).map(str).filter((p) => p && p !== UNWRITTEN).join("\n\n");
  const save = (t: string) => editLore((ls) => ls.map((l) => (l.id === loreId ? { ...l, paragraphs: t.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean) } : l)));
  return (
    <>
      <Field label="What it says" hint="The lore itself: it changes wherever the party reads it"><Text rows={Math.min(12, Math.max(4, Math.ceil(text.length / 90) + 1))} value={text} onSave={save} /></Field>
      {!text ? <SuggestLine use="lore" adventure={adventure} beat={beat} data={data} onPick={save} /> : null}
    </>
  );
}

/** Where a goal's lore can be read, and a way to put it on a map. */
function LorePlace({ moduleId, loreId, data, editMaps }: { moduleId: string; loreId: string; data: StoryInput; editMaps: EditMaps }) {
  const { cells, dungeons, items } = loreReadAt(loreId, data);
  const name = refName(`lore:${loreId}`, data);
  const nowhere = !cells.length && !dungeons.length && !items.length;
  const at: ReactNode[] = [
    ...cells.slice(0, 3).map((p) => <SpotText key={`${p.map}:${p.col}:${p.row}`} moduleId={moduleId} maps={data.maps} at={p} />),
    ...dungeons.map((d) => <span key={`d${String(d.id)}`}>the dungeon {str(d.name) || String(d.id)}</span>),
    ...items.map((i) => <span key={`i${String(i.id)}`}>the item {str(i.name) || String(i.id)}</span>),
  ];
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-parchment/80">
      <span className={nowhere ? "text-amber-200" : ""}>
        {nowhere ? "Nothing on the maps can be read for it yet." : <>Read in {at.map((x, i) => <span key={i}>{i ? ", " : ""}{x}</span>)}{cells.length > 3 ? ` and ${cells.length - 3} more places` : ""}.</>}
      </span>
      <SpotButton label={nowhere ? "Place on a map…" : "Add a place…"} title={`Where is ${name} read?`} use="lore" data={data} map={cells[0]?.map}
        note="Pick the book, sign, statue or other object the party reads. It stays on the map after the adventure."
        onPick={(_map, [p]) => editMaps((maps) => withLoreAt(maps, p, loreId))} />
    </div>
  );
}

/** What few goals need: a name and detail of their own, and things that
 *  happen as soon as this goal is done. */
function GoalMore({ step, several, beatName, data, moduleId, save }: {
  step: Rec; several: boolean; beatName: string; data: StoryInput; moduleId: string; save: (fn: (s: Rec) => Rec) => void;
}) {
  const own = str(step.name) && str(step.name) !== beatName;
  const used = [own || step.description ? "its own words" : "", step.rewards ? "effects" : ""].filter(Boolean).join(", ");
  return (
    <details className="text-[13px] text-parchment/70" open={several || undefined}>
      <summary className="cursor-pointer hover:text-parchment">More about this goal{used ? ` (${used})` : ""}</summary>
      <div className="mt-2 space-y-3 border-l border-parchment/15 pl-3">
        <Field label="Goal in the quest log"><Text live value={str(step.name)} onSave={(name) => save((s) => ({ ...s, name: name || beatName }))} /></Field>
        <Field label="Detail in the quest log"><Text live value={str(step.description)} onSave={(t) => save((s) => ({ ...s, description: t || undefined }))} /></Field>
        <p className="font-semibold text-parchment/85">As soon as this goal is done</p>
        <RewardsEditor goal rewards={step.rewards as Rewards | undefined} moduleId={moduleId} data={data} onUpdate={(rewards) => save((s) => ({ ...s, rewards }))} />
      </div>
    </details>
  );
}
