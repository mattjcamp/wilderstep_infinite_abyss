"use client";

/**
 * Story Board — DM Mode page that draws a module's story structure as
 * a corkboard. Cards and story strings are derived from the module's
 * game data (src/story/derive.ts); cards and strings that live only in
 * prose (who worships whom, who hired the thieves) are drawn by hand
 * and kept in the module's story.json (draft → Publish, like every
 * other editor file). Places where the module's writing names two cards
 * together show as faint "mention" strings, to be named (fears, serves…)
 * or dismissed (src/story/suggest.ts). Cards are grouped into bands by story thread, so
 * stories that never touch show up as separate bands, and the checks
 * list the holes — all recomputed as you draw.
 */

import { useEffect, useMemo, useState } from "react";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import {
  deriveStoryGraph,
  DRAWN_KINDS,
  EMPTY_ANNOTATIONS,
  newCardId,
  records,
  storyInputFromModule,
  SUGGESTED_RELATIONS,
  TELLS_OF,
  type StoryAnnotations,
  type StoryInput,
  type StoryNode,
  type StoryNodeKind,
} from "@/story/derive";
import { CARD_H, CARD_W, COL_GAP, COLUMNS, layoutBoard, MARGIN, stringPath, visibleNodes } from "@/story/layout";
import { MENTIONS, suggestStrings, type StorySuggestion } from "@/story/suggest";
import { editDraftRecords, loreHasDraft, questIdOf, questsHaveDraft, setQuestRequirement, UNLOCKS } from "@/story/questEdits";
import { ideasFor, normalizePatterns, type IdeaPlan, type StoryIdea, type StoryPattern } from "@/story/ideas";
import { normalizeFragments, type Fragment } from "@/fragments/types";
import { StoryIdeas } from "./StoryIdeas";
import { discardStoryDraft, downloadStory, loadStory, publishStory, saveStoryDraft } from "@/story/storyFile";
import { usePublishServer } from "./usePublishServer";

const KIND_STYLE: Record<StoryNodeKind, { fill: string; stroke: string; label: string }> = {
  quest: { fill: "#3a2a1e", stroke: "#c8553d", label: "Quest" },
  person: { fill: "#1f2d3a", stroke: "#6fa8d6", label: "Person" },
  faction: { fill: "#1f2a38", stroke: "#4f86c6", label: "Faction" },
  place: { fill: "#24301f", stroke: "#8fb36a", label: "Place" },
  dungeon: { fill: "#2e2638", stroke: "#a58bd1", label: "Dungeon" },
  creature: { fill: "#3a1f24", stroke: "#d6737f", label: "Creature" },
  item: { fill: "#3a331c", stroke: "#d9b44a", label: "Item" },
  lore: { fill: "#2f2a22", stroke: "#cbb994", label: "Lore" },
  board: { fill: "#2a2a2a", stroke: "#a9a9a9", label: "Board" },
  power: { fill: "#1d3333", stroke: "#5fb8a8", label: "Power" },
  event: { fill: "#33261d", stroke: "#d49a6a", label: "Event" },
  secret: { fill: "#2b2233", stroke: "#c08fd6", label: "Secret" },
};
const DRAWN_STROKE = "#e8c25a";
const MENTION_STROKE = "#8cc4e8";
/** One-click relations for naming a mention (any text via "other…"). */
const QUICK_RELATIONS = ["knows", "fears", "serves", "wants", "hates", TELLS_OF];

const input = "rounded border border-parchment/20 bg-ink/60 px-2 py-1 text-parchment placeholder:text-parchment/40";
const btn = "rounded border border-parchment/30 px-2 py-1 text-parchment hover:bg-ink/60 disabled:opacity-40";

function Toggle({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-1.5 text-parchment/80">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      {children}
    </label>
  );
}

export function StoryBoard({ moduleId }: { moduleId: string }) {
  const [data, setData] = useState<StoryInput | null>(null);
  const [story, setStory] = useState<StoryAnnotations>(EMPTY_ANNOTATIONS);
  const [isDraft, setIsDraft] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [everything, setEverything] = useState(false);
  const [background, setBackground] = useState(false);
  const [space, setSpace] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { available: canPublish } = usePublishServer();

  // New-card form
  const [cardKind, setCardKind] = useState<StoryNodeKind>("person");
  const [cardLabel, setCardLabel] = useState("");
  const [cardNote, setCardNote] = useState("");
  // New-string form (from the selected card)
  const [rel, setRel] = useState("");
  const [target, setTarget] = useState("");
  const [reverse, setReverse] = useState(false);
  // In-place edit of a drawn string's relation
  const [editing, setEditing] = useState<{ id: string; rel: string } | null>(null);
  // Quest order edited from the board lands in the quests draft.
  const [questsDraft, setQuestsDraft] = useState(false);
  // Ideas: story patterns, fragments to seed text, module tokens.
  const [patterns, setPatterns] = useState<StoryPattern[]>([]);
  const [fragments, setFragments] = useState<Fragment[]>([]);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  // Mentions in the writing, drawn as faint strings; and the one being
  // named with a free-text relation.
  const [showMentions, setShowMentions] = useState(true);
  const [naming, setNaming] = useState<{ id: string; rel: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const src = getEditorModuleSource();
    Promise.all([src.load(moduleId), loadStory(moduleId), src.resolveModuleFragmentSettings(moduleId).catch(() => null)])
      .then(([m, s, fs]) => {
        if (cancelled) return;
        setData(storyInputFromModule(m.data));
        setPatterns(normalizePatterns(m.data.patterns));
        setFragments(normalizeFragments(records(m.data, "fragments")));
        setTokens(fs?.tokens ?? {});
        setStory(s.story);
        setIsDraft(s.isDraft);
        setQuestsDraft(questsHaveDraft(moduleId) || loreHasDraft(moduleId));
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [moduleId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPicking(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    setRel("");
    setTarget("");
    setReverse(false);
    setPicking(false);
    setEditing(null);
  }, [selected]);

  const graph = useMemo(() => (data ? deriveStoryGraph(data, story) : null), [data, story]);
  const shown = useMemo(() => (graph ? visibleNodes(graph, { everything, background }) : []), [graph, everything, background]);
  const layout = useMemo(() => (graph ? layoutBoard(graph, shown) : null), [graph, shown]);
  const suggestions = useMemo(() => (data && graph ? suggestStrings(data, graph, story) : []), [data, graph, story]);

  if (error) return <p className="p-4 text-ember">Failed to load the module: {error}</p>;
  if (!graph || !layout) return <p className="p-4 text-parchment/80">Reading the module…</p>;

  const update = (next: StoryAnnotations) => {
    setStory(next);
    setIsDraft(true);
    void saveStoryDraft(moduleId, next).catch((e) => window.alert(`Couldn't save the draft: ${String(e)}`));
  };

  const addCard = () => {
    const label = cardLabel.trim();
    if (!label) return;
    const id = newCardId(label, new Set(graph.nodes.map((n) => n.id)));
    update({ ...story, cards: [...story.cards, { id, kind: cardKind, label, ...(cardNote.trim() ? { note: cardNote.trim() } : {}) }] });
    setCardLabel("");
    setCardNote("");
    setSelected(id);
  };

  const nextStringId = () => {
    const taken = new Set(story.strings.map((s) => s.id));
    let n = story.strings.length + 1;
    while (taken.has(`s${n}`)) n++;
    return `s${n}`;
  };

  /** Re-read the module after writing one of its drafts. */
  const reloadData = async () => {
    const m = await getEditorModuleSource().load(moduleId);
    setData(storyInputFromModule(m.data));
    setQuestsDraft(questsHaveDraft(moduleId) || loreHasDraft(moduleId));
  };

  /** Use an idea: write its new / changed quests and lore to the drafts,
   *  add its gold cards and strings to story.json, then re-read. */
  const applyIdea = async (plan: IdeaPlan, idea: StoryIdea) => {
    setBusy(true);
    try {
      if (plan.quests.length || plan.questEdits.length) {
        await editDraftRecords(moduleId, "quests", (qs) => [
          ...qs.map((q) => plan.questEdits.filter((e) => e.questId === q.id).reduce((r, e) => e.edit(r), q)),
          ...plan.quests,
        ]);
      }
      if (plan.lore.length) await editDraftRecords(moduleId, "lore", (ls) => [...ls, ...plan.lore]);
      // Make the lore readable where the idea says it's found.
      const notes: string[] = [];
      for (const pl of plan.placements) {
        if ("dungeonId" in pl) {
          await editDraftRecords(moduleId, "dungeons", (ds) =>
            ds.map((d) => (d.id === pl.dungeonId ? { ...d, lore: [...((d.lore as string[]) ?? []).filter((x) => x !== pl.loreId), pl.loreId] } : d)),
          );
          notes.push(`Added to the dungeon's lore (Dungeons draft).`);
        } else if (pl.spot) {
          const { col, row } = pl.spot;
          await editDraftRecords(moduleId, "maps", (ms) =>
            ms.map((m) => {
              if (m.id !== pl.mapId) return m;
              const grid = (m.grid as Record<string, unknown>[][]).map((r, ri) =>
                ri === row ? r.map((c, ci) => (ci === col ? { ...c, lore: pl.loreId } : c)) : r,
              );
              return { ...m, grid };
            }),
          );
          notes.push(`Placed on the ${pl.spot.tile} at (${col}, ${row}) of ${pl.mapId} — bump it to read (Maps draft). Move it in the Map Editor if you'd like it elsewhere.`);
        } else {
          notes.push(`No free object to carry it on ${pl.mapId}: place it by hand in the Map Editor (a cell's Lore field).`);
        }
      }
      const taken = new Set(story.strings.map((x) => x.id));
      let n = story.strings.length + 1;
      const strings = plan.strings.map((x) => {
        while (taken.has(`s${n}`)) n++;
        taken.add(`s${n}`);
        return { id: `s${n}`, ...x };
      });
      if (plan.cards.length || strings.length) {
        update({ ...story, cards: [...story.cards, ...plan.cards], strings: [...story.strings, ...strings] });
      }
      await reloadData();
      setSelected(idea.anchor);
      if (notes.length) window.alert(notes.join("\n"));
    } catch (e) {
      window.alert(`Couldn't add the idea: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  /** "unlocks" between two quests is game data: write the quest's
   *  "Only available after" list, then re-read the module. */
  const editUnlock = async (from: string, to: string, add: boolean) => {
    const before = questIdOf(from);
    const quest = questIdOf(to);
    if (!before || !quest) return;
    setBusy(true);
    try {
      await setQuestRequirement(moduleId, quest, before, add);
      await reloadData();
    } catch (e) {
      window.alert(`Couldn't change the quest: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const addString = () => {
    if (!selected || !target || !rel.trim() || target === selected) return;
    const [from, to] = reverse ? [target, selected] : [selected, target];
    if (rel.trim().toLowerCase() === UNLOCKS && questIdOf(from) && questIdOf(to)) {
      void editUnlock(from, to, true);
      setRel("");
      setTarget("");
      return;
    }
    update({ ...story, strings: [...story.strings, { id: nextStringId(), from, to, rel: rel.trim() }] });
    setRel("");
    setTarget("");
  };

  /** Name a mention: it becomes a drawn string with that relation. */
  const nameMention = (sg: StorySuggestion, relation: string) => {
    setNaming(null);
    // An older bare "mentions" string for the same pair is renamed in place.
    const old = story.strings.find((x) => x.from === sg.from && x.to === sg.to && x.rel === MENTIONS);
    update({
      ...story,
      strings: old
        ? story.strings.map((x) => (x.id === old.id ? { ...x, rel: relation } : x))
        : [...story.strings, { id: nextStringId(), from: sg.from, to: sg.to, rel: relation }],
    });
  };
  const dismissSuggestion = (sg: StorySuggestion) =>
    update({
      ...story,
      strings: story.strings.filter((x) => !(x.from === sg.from && x.to === sg.to && x.rel === MENTIONS)),
      dismissed: [...(story.dismissed ?? []), sg.id],
    });
  const restoreDismissed = () => update({ ...story, dismissed: [] });

  const removeString = (id: string) => update({ ...story, strings: story.strings.filter((s) => s.id !== id) });
  const saveRel = () => {
    if (!editing) return;
    const rel = editing.rel.trim();
    if (rel) update({ ...story, strings: story.strings.map((s) => (s.id === editing.id ? { ...s, rel } : s)) });
    setEditing(null);
  };
  const flipString = (id: string) =>
    update({ ...story, strings: story.strings.map((s) => (s.id === id ? { ...s, from: s.to, to: s.from } : s)) });

  const drawnCard = selected ? story.cards.find((c) => c.id === selected) : undefined;
  const editCard = (patch: Partial<{ label: string; kind: StoryNodeKind; note: string }>) =>
    drawnCard && update({ ...story, cards: story.cards.map((c) => (c.id === drawnCard.id ? { ...c, ...patch } : c)) });
  const deleteCard = () => {
    if (!drawnCard) return;
    const n = story.strings.filter((s) => s.from === drawnCard.id || s.to === drawnCard.id).length;
    if (n && !window.confirm(`Delete "${drawnCard.label}" and its ${n} string(s)?`)) return;
    update({
      ...story,
      cards: story.cards.filter((c) => c.id !== drawnCard.id),
      strings: story.strings.filter((s) => s.from !== drawnCard.id && s.to !== drawnCard.id),
    });
    setSelected(null);
  };

  const onPublish = async () => {
    setBusy(true);
    try {
      await publishStory(moduleId, story);
      setIsDraft(false);
    } catch (e) {
      window.alert(`Publish failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const onDiscard = async () => {
    if (!window.confirm("Discard the drawn changes in this browser and go back to the published story.json?")) return;
    discardStoryDraft(moduleId);
    const s = await loadStory(moduleId);
    setStory(s.story);
    setIsDraft(s.isDraft);
    setSelected(null);
  };

  const onCardClick = (id: string) => {
    if (picking && selected && id !== selected) {
      setTarget(id);
      setPicking(false);
      return;
    }
    setSelected(id === selected ? null : id);
  };

  // Bare "mentions" strings draw as mentions (blue dots), not as gold.
  const strings = graph.edges.filter(
    (e) => (e.kind === "story" || space) && !(e.drawn && e.rel === MENTIONS) && layout.cards.has(e.from) && layout.cards.has(e.to),
  );
  const neighbours = new Set<string>();
  if (selected) {
    neighbours.add(selected);
    for (const e of [...graph.edges, ...(showMentions ? suggestions : [])]) {
      if (e.from === selected) neighbours.add(e.to);
      if (e.to === selected) neighbours.add(e.from);
    }
  }
  const sel = selected ? graph.nodes.find((n) => n.id === selected) : null;
  const selEdges = sel ? graph.edges.filter((e) => e.from === sel.id || e.to === sel.id) : [];
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const label = (id: string) => nodeById.get(id)?.label ?? id;
  const holes = graph.checks.filter((c) => c.level === "hole");
  const warnings = graph.checks.filter((c) => c.level === "warning");
  const shownSuggestions = selected ? suggestions.filter((s) => s.from === selected || s.to === selected) : suggestions;
  const targets = [...graph.nodes]
    .filter((n) => n.id !== selected)
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));

  return (
    <div className="p-4">
      <datalist id="story-relations">{SUGGESTED_RELATIONS.map((r) => <option key={r} value={r} />)}</datalist>
      <header className="max-w-4xl">
        <h1 className="font-display text-3xl text-parchment">Story Board</h1>
        <p className="mt-1 text-sm text-parchment/80">
          This module&apos;s story as a corkboard. Cards and red strings come from the game data: quests and the people,
          places and things they involve. Gold cards and strings are drawn by hand, for what lives only in prose or in
          your head. Each band is a story thread; stories that never touch show up as separate bands.
        </p>
      </header>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        {isDraft ? (
          <>
            <span className="text-amber-200">Draft — drawn changes are saved in this browser.</span>
            {canPublish ? (
              <button className={btn} disabled={busy} onClick={onPublish}>{busy ? "Publishing…" : "Publish story.json"}</button>
            ) : (
              <span className="text-parchment/55">Run npm run dev:all to publish, or</span>
            )}
            <button className={btn} onClick={() => downloadStory(story)}>Download story.json</button>
            <button className={btn} onClick={onDiscard}>Discard draft</button>
          </>
        ) : (
          <span className="text-parchment/55">
            {story.cards.length + story.strings.length ? "story.json is up to date." : "Nothing drawn yet."}{" "}
            {story.cards.length} drawn card(s), {story.strings.length} drawn string(s).
          </span>
        )}
        {questsDraft && (
          <span className="text-amber-200">
            Quests, lore, maps or dungeons changed here are in their drafts — publish them from those pages.
          </span>
        )}
      </div>

      {(holes.length > 0 || warnings.length > 0) && (
        <div className="mt-3 max-w-4xl space-y-2 text-sm">
          {holes.length > 0 && (
            <div className="rounded border border-amber-500/40 bg-amber-900/20 p-3">
              <p className="font-semibold text-amber-200">Story holes</p>
              <ul className="mt-1 list-disc pl-5 text-parchment/85">
                {holes.map((c, i) => (
                  <li key={i}>
                    <button className="text-left hover:underline" onClick={() => setSelected(c.nodes[0] ?? null)}>{c.message}</button>
                    {c.nodes[0] && data && ideasFor(c.nodes[0], patterns, graph, data).length > 0 && (
                      <button className="ml-2 text-[12px] text-emerald-200 underline" onClick={() => setSelected(c.nodes[0])}>Ideas</button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {warnings.length > 0 && (
            <details className="rounded border border-parchment/15 bg-ink/40 p-3">
              <summary className="cursor-pointer text-parchment/75">{warnings.length} data warning(s)</summary>
              <ul className="mt-1 list-disc pl-5 text-parchment/70">
                {warnings.map((c, i) => <li key={i}>{c.message}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}

      {(suggestions.length > 0 || (story.dismissed?.length ?? 0) > 0) && (
        <details open className="mt-3 max-w-4xl rounded border border-sky-400/30 bg-sky-950/20 p-3 text-sm">
          <summary className="cursor-pointer font-semibold text-sky-200">
            Mentions in your writing ({suggestions.length})
          </summary>
          <p className="mt-1 text-[12px] text-parchment/60">
            Places where your writing names two cards together that no string joins yet. They show on the board as
            faint blue dotted strings. Say what the mention means to turn it into a real string, or dismiss a false
            match.
            {selected && (
              <>
                {" "}Showing those for <b>{label(selected)}</b>.{" "}
                <button className="underline" onClick={() => setSelected(null)}>Show all</button>
              </>
            )}
          </p>
          {shownSuggestions.length > 0 ? (
            <ul className="mt-2 max-h-80 space-y-2 overflow-y-auto pr-1">
              {shownSuggestions.map((sg) => {
                const picks = nodeById.get(sg.to)?.flags.includes("drawn") ? [TELLS_OF, ...QUICK_RELATIONS.filter((r) => r !== TELLS_OF)] : QUICK_RELATIONS;
                return (
                  <li key={sg.id} className="rounded border border-parchment/10 bg-ink/30 px-2 py-1.5">
                    <div className="text-parchment/85">
                      <button className="font-semibold hover:underline" onClick={() => setSelected(sg.from)}>{label(sg.from)}</button>{" "}
                      <i className="text-sky-200">mentions</i>{" "}
                      <button className="font-semibold hover:underline" onClick={() => setSelected(sg.to)}>{label(sg.to)}</button>
                      <span className="block text-[12px] text-parchment/55">&ldquo;{sg.quote}&rdquo; · {sg.where}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-[12px]">
                      <span className="text-parchment/55">{label(sg.from)} …</span>
                      {picks.map((r) => (
                        <button key={r} className="rounded border border-sky-300/30 px-1.5 py-0.5 text-sky-100 hover:bg-sky-900/40"
                          onClick={() => nameMention(sg, r)}>{r}</button>
                      ))}
                      {naming?.id === sg.id ? (
                        <input autoFocus className={`${input} w-36 py-0.5`} list="story-relations" placeholder="relation" value={naming.rel}
                          onChange={(e) => setNaming({ id: sg.id, rel: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && naming.rel.trim()) nameMention(sg, naming.rel.trim());
                            if (e.key === "Escape") setNaming(null);
                          }} />
                      ) : (
                        <button className="rounded border border-parchment/20 px-1.5 py-0.5 text-parchment/70 hover:bg-ink/60"
                          onClick={() => setNaming({ id: sg.id, rel: "" })}>other…</button>
                      )}
                      <span className="text-parchment/55">… {label(sg.to)}</span>
                      <button className="ml-auto text-parchment/50 hover:text-ember" title="Not a real mention (a false match)"
                        onClick={() => dismissSuggestion(sg)}>Dismiss</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 text-parchment/60">Nothing unnamed{selected ? " for this card" : ""}.</p>
          )}
          {(story.dismissed?.length ?? 0) > 0 && (
            <p className="mt-2 text-[12px] text-parchment/55">
              {story.dismissed!.length} dismissed.{" "}
              <button className="underline" onClick={restoreDismissed}>Bring them back</button>
            </p>
          )}
        </details>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
        <Toggle on={showMentions} set={setShowMentions}>Show mentions in your writing</Toggle>
        <Toggle on={space} set={setSpace}>Show where things are</Toggle>
        <Toggle on={background} set={setBackground}>Show shopkeepers, animals, musicians</Toggle>
        <Toggle on={everything} set={setEverything}>Show everything (lairs, extra fights, all places)</Toggle>
        <span className="text-parchment/55">{shown.length} cards · {graph.threads.length} threads</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[12px] text-parchment/70">
        {Object.entries(KIND_STYLE).map(([k, s]) => (
          <span key={k} className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.stroke }} />
            {s.label}
          </span>
        ))}
        <span>· red: from the data · gold: drawn (dashed until something "tells of" it) · blue dots: mentioned in your writing · grey dotted: where it is</span>
      </div>

      {picking && (
        <p className="mt-2 rounded border border-amber-400/50 bg-amber-900/30 px-3 py-1.5 text-sm text-amber-100">
          Click the card to connect {sel?.label} to. Esc to cancel.
        </p>
      )}

      <div className="mt-3 flex items-start gap-4">
        <div className="min-w-0 flex-1 overflow-x-auto rounded border border-parchment/10 bg-ink/30">
          <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`}
            onClick={() => !picking && setSelected(null)} role="img" aria-label="Story board">
            {layout.bands.map((b) => (
              <g key={b.key}>
                <rect x={6} y={b.y} width={layout.width - 12} height={b.height} rx={8}
                  fill={b.main ? "rgba(200,85,61,0.10)" : b.key === "-1" ? "rgba(255,255,255,0.02)" : "rgba(246,239,214,0.05)"}
                  stroke={b.main ? "rgba(200,85,61,0.45)" : "rgba(246,239,214,0.12)"} strokeDasharray={b.key === "-1" ? "4 4" : undefined} />
                <text x={18} y={b.y + 20} fill="#f6efd6" fillOpacity={0.85} fontSize={13} fontWeight={600}>{b.title}</text>
              </g>
            ))}
            {COLUMNS.map((c, i) => (
              <text key={c.title} x={MARGIN + i * (CARD_W + COL_GAP)} y={MARGIN + 8} fill="#f6efd6" fillOpacity={0.45}
                fontSize={11} letterSpacing={1}>{c.title.toUpperCase()}</text>
            ))}
            {strings.map((e, i) => {
              const a = layout.cards.get(e.from)!;
              const b = layout.cards.get(e.to)!;
              const lit = !selected || e.from === selected || e.to === selected;
              const story = e.kind === "story";
              return (
                <path key={i} d={stringPath(a, b)} fill="none"
                  stroke={e.drawn ? DRAWN_STROKE : story ? "#e07a5f" : "#9aa3ad"} strokeWidth={e.drawn ? 2 : story ? 1.6 : 1}
                  strokeDasharray={story ? undefined : "3 4"} opacity={lit ? (selected ? 1 : story ? 0.8 : 0.4) : 0.08}>
                  <title>{`${label(e.from)} ${e.rel} ${label(e.to)}`}</title>
                </path>
              );
            })}
            {showMentions && suggestions
              .filter((m) => layout.cards.has(m.from) && layout.cards.has(m.to))
              .map((m) => {
                const lit = !selected || m.from === selected || m.to === selected;
                return (
                  <path key={`m:${m.id}`} d={stringPath(layout.cards.get(m.from)!, layout.cards.get(m.to)!)} fill="none"
                    stroke={MENTION_STROKE} strokeWidth={1.2} strokeDasharray="1 4" strokeLinecap="round"
                    opacity={lit ? (selected ? 0.9 : 0.55) : 0.06}>
                    <title>{`${label(m.from)} mentions ${label(m.to)} — ${m.where}: “${m.quote}”`}</title>
                  </path>
                );
              })}
            {Array.from(layout.cards.values()).map(({ node: n, x, y }) => {
              const s = KIND_STYLE[n.kind];
              const dim = selected && !picking && !neighbours.has(n.id);
              const drawn = n.flags.includes("drawn");
              return (
                <g key={n.id} opacity={dim ? 0.25 : 1} style={{ cursor: picking ? "crosshair" : "pointer" }}
                  onClick={(ev) => { ev.stopPropagation(); onCardClick(n.id); }}>
                  <rect x={x} y={y} width={CARD_W} height={CARD_H} rx={5} fill={s.fill}
                    stroke={drawn ? DRAWN_STROKE : s.stroke} strokeWidth={n.id === selected ? 2.5 : 1}
                    strokeDasharray={(drawn && !n.flags.includes("told")) || n.thread === -1 ? "4 3" : undefined} />
                  <text x={x + 10} y={y + 17} fill="#f6efd6" fontSize={13} fontWeight={600}>
                    {n.label.length > 24 ? `${n.label.slice(0, 23)}…` : n.label}
                    {n.flags.includes("main") ? " ★" : ""}
                  </text>
                  <text x={x + 10} y={y + 33} fill="#f6efd6" fillOpacity={0.6} fontSize={11}>
                    {[s.label, n.sub, ...n.flags.filter((f) => f !== "main")].filter(Boolean).join(" · ").slice(0, 32)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <aside className="w-80 shrink-0 space-y-4 rounded border border-parchment/10 bg-ink/40 p-3 text-sm">
          {!sel ? (
            <div>
              <p className="text-parchment/65">Click a card to see its strings and draw new ones.</p>
              <div className="mt-4 border-t border-parchment/10 pt-3">
                <p className="font-semibold text-parchment">Add a card</p>
                <p className="text-[12px] text-parchment/55">For someone or something the game data doesn&apos;t have yet: a faction, a god, a past event, a secret.</p>
                <div className="mt-2 space-y-2">
                  <select className={`${input} w-full`} value={cardKind} onChange={(e) => setCardKind(e.target.value as StoryNodeKind)}>
                    {DRAWN_KINDS.map((k) => <option key={k} value={k}>{KIND_STYLE[k].label}</option>)}
                  </select>
                  <input className={`${input} w-full`} placeholder="Name, e.g. the Guild of Sorcerers" value={cardLabel}
                    onChange={(e) => setCardLabel(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCard()} />
                  <input className={`${input} w-full`} placeholder="Short note (optional)" value={cardNote} onChange={(e) => setCardNote(e.target.value)} />
                  <button className={btn} disabled={!cardLabel.trim()} onClick={addCard}>Add card</button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div>
                <p className="font-semibold text-parchment">{sel.label}</p>
                <p className="text-[12px] text-parchment/60">
                  {[KIND_STYLE[sel.kind].label, sel.sub, ...sel.flags].filter(Boolean).join(" · ")}
                  {sel.ref && <span className="ml-1 font-mono">({sel.ref.model}/{sel.ref.id})</span>}
                </p>
                <p className="mt-2 text-[12px] uppercase tracking-wide text-parchment/50">
                  {sel.thread >= 0 ? `Thread: ${graph.threads[sel.thread].quests.join(" + ")}` : "Not in any story"}
                </p>
                {selEdges.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-parchment/85">
                    {selEdges.map((e, i) => (
                      <li key={i} className={`flex items-start gap-1 ${e.kind === "space" ? "text-parchment/60" : ""}`}>
                        {editing && e.drawn === editing.id ? (
                          <input autoFocus className={`${input} min-w-0 flex-1 py-0.5`} list="story-relations" value={editing.rel}
                            onChange={(ev) => setEditing({ ...editing, rel: ev.target.value })}
                            onKeyDown={(ev) => { if (ev.key === "Enter") saveRel(); if (ev.key === "Escape") { ev.stopPropagation(); setEditing(null); } }}
                            onBlur={saveRel} />
                        ) : (
                          <span className="flex-1" style={e.drawn ? { color: DRAWN_STROKE } : undefined}>
                            {e.from === sel.id ? <>→ {e.rel} <b>{label(e.to)}</b></> : <><b>{label(e.from)}</b> {e.rel} ←</>}
                          </span>
                        )}
                        {!e.drawn && e.rel === UNLOCKS && questIdOf(e.from) && questIdOf(e.to) && (
                          <span className="flex shrink-0 gap-1.5 text-parchment/50">
                            <button className="hover:text-ember" disabled={busy}
                              title="Remove: the later quest no longer waits for the earlier one (edits the quests draft)"
                              onClick={() => void editUnlock(e.from, e.to, false)}>×</button>
                          </span>
                        )}
                        {e.drawn && !(editing && e.drawn === editing.id) && (
                          <span className="flex shrink-0 gap-1.5 text-parchment/50">
                            <button className="hover:text-parchment" title="Edit the relation" onClick={() => setEditing({ id: e.drawn!, rel: e.rel })}>✎</button>
                            <button className="hover:text-parchment" title="Reverse the direction" onClick={() => flipString(e.drawn!)}>⇄</button>
                            <button className="hover:text-ember" title="Remove this string" onClick={() => removeString(e.drawn!)}>×</button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-parchment/60">No strings.</p>
                )}
                {sel.at.length > 0 && (
                  <p className="mt-2 text-[12px] text-parchment/55">
                    At {sel.at.slice(0, 4).map((c) => `${c.map} (${c.col}, ${c.row})`).join(", ")}
                    {sel.at.length > 4 ? ` and ${sel.at.length - 4} more` : ""}
                  </p>
                )}
              </div>

              <div className="border-t border-parchment/10 pt-3">
                <p className="font-semibold text-parchment">Ideas</p>
                <div className="mt-2">
                  <StoryIdeas key={sel.id} sel={sel} graph={graph} data={data!} patterns={patterns} fragments={fragments}
                    tokens={tokens} busy={busy} onUse={(plan, idea) => void applyIdea(plan, idea)} />
                </div>
              </div>

              <div className="border-t border-parchment/10 pt-3">
                <p className="font-semibold text-parchment">Draw a string</p>
                <div className="mt-2 space-y-2">
                  <p className="text-[12px] text-parchment/60">
                    {reverse ? <>[other card] <i>relation</i> <b>{sel.label}</b></> : <><b>{sel.label}</b> <i>relation</i> [other card]</>}{" "}
                    <button className="ml-1 text-parchment/80 underline" onClick={() => setReverse(!reverse)}>swap</button>
                  </p>
                  <input className={`${input} w-full`} list="story-relations" placeholder="Relation, e.g. worships" value={rel}
                    onChange={(e) => setRel(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addString()} />
                  <div className="flex gap-2">
                    <select className={`${input} min-w-0 flex-1`} value={target} onChange={(e) => setTarget(e.target.value)}>
                      <option value="">Other card…</option>
                      {targets.map((n) => <option key={n.id} value={n.id}>{KIND_STYLE[n.kind].label}: {n.label}</option>)}
                    </select>
                    <button className={btn} onClick={() => setPicking(true)} title="Pick the other card on the board">Pick</button>
                  </div>
                  <button className={btn} disabled={!rel.trim() || !target || busy} onClick={addString}>Add string</button>
                  {sel.kind === "quest" && (
                    <p className="text-[12px] text-parchment/55">
                      &ldquo;{UNLOCKS}&rdquo; to or from another quest changes the game: the later quest is only
                      available after the earlier one is turned in.
                    </p>
                  )}
                </div>
              </div>

              {drawnCard && (
                <div className="border-t border-parchment/10 pt-3">
                  <p className="font-semibold text-parchment">Drawn card</p>
                  <div className="mt-2 space-y-2">
                    <select className={`${input} w-full`} value={drawnCard.kind} onChange={(e) => editCard({ kind: e.target.value as StoryNodeKind })}>
                      {DRAWN_KINDS.map((k) => <option key={k} value={k}>{KIND_STYLE[k].label}</option>)}
                    </select>
                    <input className={`${input} w-full`} value={drawnCard.label} onChange={(e) => e.target.value.trim() && editCard({ label: e.target.value })} />
                    <input className={`${input} w-full`} placeholder="Short note" value={drawnCard.note ?? ""} onChange={(e) => editCard({ note: e.target.value })} />
                    <button className={`${btn} hover:text-ember`} onClick={deleteCard}>Delete card</button>
                  </div>
                </div>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
