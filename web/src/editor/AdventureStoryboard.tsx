"use client";

/**
 * An adventure's storyboard: its beats and everything they touch as a
 * corkboard (src/adventures/storyboard.ts). The board has the page to
 * itself; selecting a card opens a panel under it with that card's
 * strings, what could happen next around it (Story Situations, each
 * ready to add as a beat) and what else in the module it is tied to
 * (src/adventures/nextBeats.ts).
 *
 * Beats and links are the page's records; drawn cards and strings are
 * kept in the module's story.json, shared with the Story Board.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { alsoIn, linkedRefs, parseRef, type Adventure } from "@/adventures/adventure";
import { related, suggestBeats, withSuggestedBeat, type BeatSuggestion } from "@/adventures/nextBeats";
import { brokenStrings, storyboardGraph } from "@/adventures/storyboard";
import { deriveStoryGraph, DRAWN_KINDS, EMPTY_ANNOTATIONS, newCardId, SUGGESTED_RELATIONS, type StoryAnnotations, type StoryInput, type StoryNodeKind } from "@/story/derive";
import type { StoryPattern } from "@/story/ideas";
import { layoutBoard } from "@/story/layout";
import { planMakeReal, REAL_KINDS, type RealPlan } from "@/story/makeReal";
import { loadStory, saveStoryDraft } from "@/story/storyFile";
import { MENTIONS, suggestStrings } from "@/story/suggest";
import { btn, input, small, Text, type Rec } from "./adventureForms";
import { BoardCanvas, DRAWN_STROKE, KIND_STYLE } from "./BoardCanvas";

const SHOWN = 3;
const heading = "text-[13px] font-semibold text-parchment";

export function AdventureStoryboard({ moduleId, a, all, data, patterns, firstTile, change, addRecord, openBeat, recordHref, addFromGame }: {
  moduleId: string;
  a: Adventure;
  all: Adventure[];
  data: StoryInput;
  patterns: StoryPattern[];
  /** To fill a map made from a drawn place. */
  firstTile?: Rec;
  change: (fn: (x: Adventure) => Adventure) => void;
  /** Writes a new game record. */
  addRecord: (model: RealPlan["model"], record: Rec) => void;
  openBeat: (id: string) => void;
  recordHref: (ref: string) => string;
  /** Button that links an existing record to the adventure. */
  addFromGame: ReactNode;
}) {
  const [story, setStory] = useState<StoryAnnotations | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [space, setSpace] = useState(false);
  const [adding, setAdding] = useState(false);
  const board = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    loadStory(moduleId).then((s) => !cancelled && setStory(s)).catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [moduleId]);

  // The panel covers the bottom of the window: bring its card above it.
  useEffect(() => {
    if (!selected) return;
    const card = board.current?.querySelector(`[data-card="${CSS.escape(selected)}"]`);
    const panel = board.current?.parentElement?.querySelector("[data-panel]");
    if (card && panel && card.getBoundingClientRect().bottom > panel.getBoundingClientRect().top) card.scrollIntoView({ block: "center" });
  }, [selected]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof HTMLElement && e.target.closest("input, textarea, select"))) setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const drawn = story ?? EMPTY_ANNOTATIONS;
  const whole = useMemo(() => deriveStoryGraph(data, { ...drawn, pins: [...(drawn.pins ?? []), ...linkedRefs(a)] }), [data, drawn, a]);
  const graph = useMemo(() => storyboardGraph(a, all, whole, drawn), [a, all, whole, drawn]);
  const layout = useMemo(() => layoutBoard(graph, graph.nodes, { story: a.name, loose: "Linked, but not tied to a beat yet" }), [graph, a.name]);

  if (error) return <p className="text-ember">Failed to read the drawn cards: {error}</p>;
  if (!story) return <p className="text-parchment/80">Reading the storyboard…</p>;

  const update = (next: StoryAnnotations) => {
    setStory(next);
    void saveStoryDraft(moduleId, next).catch((e) => window.alert(`Couldn't keep that change: ${String(e)}`));
  };
  const link = (x: Adventure, ref: string): Adventure => (linkedRefs(x).includes(ref) ? x : { ...x, cast: [...x.cast, { ref }] });
  /** Puts a card from elsewhere on this storyboard: a record is linked,
   *  a drawn card moves here. */
  const bringIn = (id: string): StoryAnnotations => {
    if (graph.nodes.some((n) => n.id === id)) return story;
    if (story.cards.some((c) => c.id === id)) return { ...story, cards: story.cards.map((c) => (c.id === id ? { ...c, adventure: a.id } : c)) };
    change((x) => link(x, id));
    return story;
  };
  const addCard = (kind: StoryNodeKind, label: string) => {
    const id = newCardId(label, new Set(whole.nodes.map((n) => n.id)));
    update({ ...story, cards: [...story.cards, { id, kind, label, adventure: a.id }] });
    setAdding(false);
    setSelected(id);
  };
  const makeReal = (id: string) => {
    const card = story.cards.find((c) => c.id === id);
    if (!card) return;
    const plan = planMakeReal(card, story, data, firstTile);
    addRecord(plan.model, plan.record);
    change((x) => link(x, plan.cardId));
    update(plan.story);
    setSelected(plan.cardId);
  };
  const addBeat = (s: BeatSuggestion, from: string) => {
    const { beat } = withSuggestedBeat(a, all, s, from, graph, data);
    change((x) => withSuggestedBeat(x, all, s, from, graph, data).adventure);
    setSelected(`quest:${beat.id}`);
  };

  const sel = graph.nodes.find((n) => n.id === selected);
  const edges = graph.edges.filter((e) => (e.kind === "story" || space) && !(e.drawn && e.rel === MENTIONS));
  const neighbours = new Set(sel ? [sel.id, ...graph.edges.flatMap((e) => (e.from === sel.id ? [e.to] : e.to === sel.id ? [e.from] : []))] : []);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {addFromGame}
        {adding ? <NewCard onAdd={addCard} onCancel={() => setAdding(false)} /> : <button type="button" className={btn} onClick={() => setAdding(true)}>+ Draw a card</button>}
        <label className="ml-auto flex items-center gap-1.5 text-[13px] text-parchment/70">
          <input type="checkbox" checked={space} onChange={(e) => setSpace(e.target.checked)} /> Show where things are
        </label>
      </div>
      <div ref={board} className="mt-2 overflow-x-auto rounded border border-parchment/10 bg-ink/30">
        <BoardCanvas wide layout={layout} edges={edges} selected={sel?.id ?? null} neighbours={neighbours}
          onCard={(id) => setSelected(id === selected ? null : id)} onClear={() => setSelected(null)} />
      </div>
      {!graph.nodes.length ? <p className="mt-2 text-sm text-parchment/70">Nothing here yet. Add a beat, or something from the game.</p> : null}
      {sel ? (
        <Panel key={sel.id} id={sel.id} a={a} all={all} data={data} patterns={patterns} story={story} graph={graph} whole={whole} update={update} bringIn={bringIn}
          addBeat={addBeat} makeReal={makeReal} openBeat={openBeat} recordHref={recordHref} select={setSelected} />
      ) : null}
    </div>
  );
}

/** For something the game has no record of: a faction, a past event. */
function NewCard({ onAdd, onCancel }: { onAdd: (kind: StoryNodeKind, label: string) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<StoryNodeKind>("event");
  const [label, setLabel] = useState("");
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (label.trim()) onAdd(kind, label.trim()); }}>
      <select aria-label="Kind of card" className={`${input} !w-auto`} value={kind} onChange={(e) => setKind(e.target.value as StoryNodeKind)}>
        {DRAWN_KINDS.map((k) => <option key={k} value={k}>{KIND_STYLE[k].label}</option>)}
      </select>
      <input autoFocus aria-label="Name of the card" className={`${input} !w-64`} placeholder="e.g. The theft of the Skull" value={label} onChange={(e) => setLabel(e.target.value)} />
      <button type="submit" className={btn} disabled={!label.trim()}>Add</button>
      <button type="button" className={btn} onClick={onCancel}>Cancel</button>
    </form>
  );
}

function Panel({ id, a, all, data, patterns, story, graph, whole, update, bringIn, addBeat, makeReal, openBeat, recordHref, select }: {
  id: string; a: Adventure; all: Adventure[]; data: StoryInput; patterns: StoryPattern[]; story: StoryAnnotations;
  graph: ReturnType<typeof storyboardGraph>; whole: ReturnType<typeof storyboardGraph>;
  update: (next: StoryAnnotations) => void; bringIn: (id: string) => StoryAnnotations; addBeat: (s: BeatSuggestion, from: string) => void;
  makeReal: (id: string) => void; openBeat: (id: string) => void; recordHref: (ref: string) => string; select: (id: string | null) => void;
}) {
  const [from, setFrom] = useState(0);
  const [rel, setRel] = useState("");
  const [target, setTarget] = useState("");
  const node = graph.nodes.find((n) => n.id === id)!;
  const ideas = useMemo(() => suggestBeats(id, patterns, a, graph, whole), [id, patterns, a, graph, whole]);
  const near = useMemo(() => related(id, a, graph, whole, suggestStrings(data, whole, story)), [id, a, graph, whole, data, story]);
  const card = story.cards.find((c) => c.id === id);
  const beat = id.startsWith("quest:") ? id.slice("quest:".length) : null;
  const strings = graph.edges.filter((e) => e.from === id || e.to === id);
  const broken = brokenStrings(graph, whole, story).filter((s) => s.from === id || s.to === id);
  const label = (x: string) => whole.nodes.find((n) => n.id === x)?.label ?? x;
  const usedIn = alsoIn(id, a, all);
  const others = graph.nodes.filter((n) => n.id !== id).sort((x, y) => x.kind.localeCompare(y.kind) || x.label.localeCompare(y.label));
  const removeString = (s: string) => update({ ...story, strings: story.strings.filter((x) => x.id !== s) });
  const addString = () => {
    if (!rel.trim() || !target) return;
    const taken = new Set(story.strings.map((s) => s.id));
    let n = story.strings.length + 1;
    while (taken.has(`s${n}`)) n++;
    update({ ...story, strings: [...story.strings, { id: `s${n}`, from: id, to: target, rel: rel.trim() }] });
    setRel("");
    setTarget("");
  };
  const editCard = (patch: Partial<{ label: string; note: string }>) => update({ ...story, cards: story.cards.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const deleteCard = () => {
    const gone = story.strings.filter((s) => s.from === id || s.to === id).length;
    if (gone && !window.confirm(`Delete “${card?.label}” and its ${gone} string${gone === 1 ? "" : "s"}?`)) return;
    update({ ...story, cards: story.cards.filter((c) => c.id !== id), strings: story.strings.filter((s) => s.from !== id && s.to !== id) });
    select(null);
  };
  const page = ideas.slice(from, from + SHOWN);

  return (
    <section data-panel aria-label={`About ${node.label}`} className="sticky bottom-0 z-10 mt-2 max-h-[46vh] overflow-y-auto rounded-t border border-parchment/25 bg-ink p-3 text-sm shadow-[0_-8px_24px_rgba(0,0,0,0.5)]">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="font-display text-lg text-parchment">{node.label}</h2>
        <span className="mr-auto text-[13px] text-parchment/60">
          {[KIND_STYLE[node.kind].label, node.sub, node.thread === -1 ? "not tied to a beat yet" : "", usedIn.length ? `also in ${usedIn.map((x) => x.name).join(", ")}` : ""].filter(Boolean).join(" · ")}
        </span>
        {beat ? <button type="button" className={btn} onClick={() => openBeat(beat)}>Edit beat</button> : parseRef(id) ? <Link className={btn} href={recordHref(id)}>Open</Link> : null}
        <button type="button" className={btn} aria-label="Close" onClick={() => select(null)}>✕</button>
      </header>
      <div className="mt-2 grid items-start gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          <h3 className={heading}>What could happen next</h3>
          {page.length ? (
            <ul className="mt-1 space-y-1.5">
              {page.map((s) => (
                <li key={s.pattern.id} className="flex items-start gap-3 rounded border border-parchment/15 px-2 py-1.5">
                  <p className="min-w-0 flex-1 text-parchment/85"><b className="text-parchment">{s.pattern.name}.</b> {s.text}</p>
                  <button type="button" className={`${small} shrink-0`} aria-label={`Add ${s.pattern.name} as a beat`} onClick={() => addBeat(s, id)}>+ Add as a beat</button>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-parchment/60">No ideas for this card on its own. Tie it to a beat, a person or a place.</p>}
          {ideas.length > SHOWN ? <button type="button" className={`${small} mt-1.5`} onClick={() => setFrom(from + SHOWN < ideas.length ? from + SHOWN : 0)}>Other ideas</button> : null}
        </div>
        <div className="space-y-3">
          {near.length ? (
            <div>
              <h3 className={heading}>Also tied to it in the game</h3>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {near.slice(0, 6).map((r) => (
                  <button key={r.id} type="button" className={small} title={`${KIND_STYLE[r.kind].label}: ${r.because}`} onClick={() => {
                    const next = bringIn(r.id);
                    if (next !== story) update(next);
                  }}>+ {r.label} <span className="text-parchment/55">{r.because}</span></button>
                ))}
              </div>
            </div>
          ) : null}
          <div>
            <h3 className={heading}>Strings</h3>
            {strings.length ? (
              <ul className="mt-1 space-y-0.5 text-parchment/80">
                {strings.map((e, i) => (
                  <li key={i} style={e.drawn ? { color: DRAWN_STROKE } : undefined}>
                    {label(e.from)} <i className="opacity-75">{e.rel}</i> {label(e.to)}
                    {e.drawn ? <button type="button" className="ml-2 text-parchment/50 hover:text-ember" aria-label="Remove this string" onClick={() => removeString(e.drawn!)}>✕</button> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {broken.map((s) => (
              <p key={s.id} className="text-amber-200">{label(s.from)} {s.rel} {label(s.to)}: that card is gone. <button type="button" className="underline" onClick={() => removeString(s.id)}>Remove</button></p>
            ))}
            <form className="mt-1.5 flex flex-wrap gap-1.5" onSubmit={(e) => { e.preventDefault(); addString(); }}>
              <datalist id="storyboard-relations">{SUGGESTED_RELATIONS.map((r) => <option key={r} value={r} />)}</datalist>
              <input aria-label="How they are tied" className={`${input} !w-32`} list="storyboard-relations" placeholder="fears, serves…" value={rel} onChange={(e) => setRel(e.target.value)} />
              <select aria-label="Which card" className={`${input} !w-auto max-w-56`} value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Which card…</option>
                {others.map((n) => <option key={n.id} value={n.id}>{KIND_STYLE[n.kind].label}: {n.label}</option>)}
              </select>
              <button type="submit" className={small} disabled={!rel.trim() || !target}>+ String</button>
            </form>
          </div>
          {card ? (
            <div className="space-y-1.5">
              <h3 className={heading}>Drawn card</h3>
              {!node.flags.includes("told") ? <p className="text-[13px] text-amber-200">Only on the board: nothing in the game tells the party about it yet.</p> : null}
              <Text label="Name of the card" value={card.label} onSave={(v) => v && editCard({ label: v })} />
              <Text label="Note" placeholder="Note" value={card.note ?? ""} onSave={(note) => editCard({ note })} />
              <div className="flex gap-1.5">
                {REAL_KINDS[card.kind] ? <button type="button" className={small} onClick={() => makeReal(id)}>Make it {REAL_KINDS[card.kind]!.what} in the game</button> : null}
                <button type="button" className={small} onClick={deleteCard}>Delete card</button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
