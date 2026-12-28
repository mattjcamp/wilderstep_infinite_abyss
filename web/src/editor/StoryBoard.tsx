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
 *
 * With `scope` it is one adventure's storyboard (a view of the
 * Adventures page): only that adventure's cards, ideas, mentions and
 * prompts (src/adventures/storyboard.ts), and what's drawn or made on it
 * joins the adventure. The page around it publishes story.json.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { alsoIn, linkedRefs, parseRef, type Adventure } from "@/adventures/adventure";
import { beatFromQuest } from "@/adventures/beats";
import { brokenStrings, nearbyCards, storyboardGraph, unbuiltCards } from "@/adventures/storyboard";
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
import { editDraftRecords, loadModuleWithDrafts, loreHasDraft, questIdOf, questsHaveDraft, saveStartPosition, setQuestRequirement, UNLOCKS } from "@/story/questEdits";
import { findLoreSpot, ideasFor, normalizePatterns, type IdeaPlan, type StoryIdea, type StoryPattern } from "@/story/ideas";
import { normalizeFragments, type Fragment } from "@/fragments/types";
import { StoryIdeas } from "./StoryIdeas";
import { rankIdeas, type RankedIdea } from "@/story/rankIdeas";
import { planMakeReal, REAL_KINDS } from "@/story/makeReal";
import { readStage } from "@/rolled/stage";
import { ROLLED_TAG } from "@/rolled/rollWorld";
import { rollMap, unrollMap } from "@/rolled/castRoll";
import { rollModule, rollNpcs, unrollNpcs, unrollStage } from "@/rolled/rollModule";
import { unplacedTownsfolk } from "@/rolled/people";
import { newWorldSeed } from "@/worldgen/seed";
import { fillShape } from "@/story/ideas";
import { StoryPrompts } from "./StoryPrompts";
import { isDone, planTextWrite, promptsFor, promptsToMarkdown, writingPrompts, type GiverWhich, type WritingPrompt } from "@/story/prompts";
import { discardStoryDraft, downloadStory, loadStory, publishStory, saveStoryDraft } from "@/story/storyFile";
import { usePublishServer } from "./usePublishServer";
import { ruleFromSelection, ruleToRow } from "@/story/rules";
import { loadRuleWork, saveRuleWork } from "@/story/ruleWork";
import { editorRulesSimHref } from "./moduleRoutes";

export const KIND_STYLE: Record<StoryNodeKind, { fill: string; stroke: string; label: string }> = {
  quest: { fill: "#3a2a1e", stroke: "#c8553d", label: "Beat" },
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
const SUGGEST_STROKE = "#7ee0b8";
/** Dismissed keys: mentions are `from>to`, suggestions `idea:…`. */
const isIdeaKey = (k: string) => k.startsWith("idea:");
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

export interface StoryBoardScope {
  adventure: Adventure;
  all: Adventure[];
  /** Resolves once the page's own draft writes are done. */
  settled: () => Promise<void>;
  /** The board wrote story.json's draft, or the module's records too. */
  onChanged: (what: "story" | "records") => void;
  /** Button that links an existing record to the adventure. */
  addFromGame: ReactNode;
}

export function StoryBoard({ moduleId, scope }: { moduleId: string; scope?: StoryBoardScope }) {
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
  // The module's first map tile, to fill a map made from a drawn place.
  const [firstTile, setFirstTile] = useState<Record<string, unknown> | undefined>(undefined);
  // Tile and monster catalogs, for where rolled people stand and the
  // roll's playthrough check.
  const [tiles, setTiles] = useState<Record<string, unknown>[]>([]);
  const [monsterIds, setMonsterIds] = useState<Set<string> | undefined>(undefined);
  // Mentions in the writing, drawn as faint strings; and the one being
  // named with a free-text relation.
  const [showMentions, setShowMentions] = useState(true);
  const [naming, setNaming] = useState<{ id: string; rel: string } | null>(null);
  // Cards picked (shift-click) to make a rule from, in pick order.
  const [picked, setPicked] = useState<string[]>([]);
  // Suggest mode: how many ranked suggestions to show, whether to ghost
  // them on the board, and the one the writer chose to use.
  const [suggestShown, setSuggestShown] = useState(3);
  const [showGhosts, setShowGhosts] = useState(true);
  const [openIdea, setOpenIdea] = useState<RankedIdea | null>(null);
  // World roll (step 7): seed, how many ideas after the premise, last log.
  const [rollSeed, setRollSeed] = useState(() => newWorldSeed());
  const [rollIdeas, setRollIdeas] = useState(4);
  const [rollOverview, setRollOverview] = useState(false);
  const [rollLog, setRollLog] = useState<{ ok: boolean; lines: string[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const src = getEditorModuleSource();
    (scope?.settled() ?? Promise.resolve())
      .then(() => Promise.all([loadModuleWithDrafts(moduleId), loadStory(moduleId), src.resolveModuleFragmentSettings(moduleId).catch(() => null)]))
      .then(([m, s, fs]) => {
        if (cancelled) return;
        setData(storyInputFromModule(m.data));
        setPatterns(normalizePatterns(m.data.patterns));
        setFragments(normalizeFragments(records(m.data, "fragments")));
        setTokens(fs?.tokens ?? {});
        setFirstTile(records(m.data, "map_tiles")[0]);
        setTiles(records(m.data, "map_tiles"));
        setMonsterIds(new Set(records(m.data, "monsters").map((x) => String(x.id))));
        setStory(s.story);
        setIsDraft(s.isDraft);
        setQuestsDraft(questsHaveDraft(moduleId) || loreHasDraft(moduleId));
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `scope` is new on every render; the page remounts the board per adventure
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
    setOpenIdea((o) => (o && o.idea.anchor === selected ? o : null));
  }, [selected]);

  const adventure = scope?.adventure;
  const all = scope?.all;
  // Everything in the module; `graph` is the part this board shows.
  const whole = useMemo(
    () => (data ? deriveStoryGraph(data, adventure ? { ...story, pins: [...(story.pins ?? []), ...linkedRefs(adventure)] } : story) : null),
    [data, story, adventure],
  );
  const graph = useMemo(() => (whole && adventure && all ? storyboardGraph(adventure, all, whole, story) : whole), [whole, adventure, all, story]);
  const shown = useMemo(
    () => (graph ? (adventure ? graph.nodes : visibleNodes(graph, { everything, background })) : []),
    [graph, adventure, everything, background],
  );
  const layout = useMemo(
    () => (graph ? layoutBoard(graph, shown, adventure && { story: adventure.name, loose: "Linked, but not tied to a beat yet" }) : null),
    [graph, shown, adventure],
  );
  const nearby = useMemo(() => (adventure && graph && whole ? nearbyCards(graph, whole) : []), [adventure, graph, whole]);
  const broken = useMemo(() => (adventure && graph && whole ? brokenStrings(graph, whole, story) : []), [adventure, graph, whole, story]);
  const suggestions = useMemo(() => (data && graph ? suggestStrings(data, graph, story) : []), [data, graph, story]);
  const prompts = useMemo(() => (data && graph ? writingPrompts(data, graph, story) : []), [data, graph, story]);
  const stage = useMemo(
    () => (data ? readStage({ maps: data.maps as never, npcs: data.npcs as never, questIds: data.quests.map((q) => String(q.id)), start: data.start }) : null),
    [data],
  );
  // Townsfolk drawn as records but on no map: a roll seats them in
  // town, so they count toward the stage's people.
  const seatable = useMemo(() => (data ? unplacedTownsfolk(data.maps, data.npcs).length : 0), [data]);
  const rollProblems = useMemo(
    () =>
      stage
        ? stage.problems.filter(
            (p) =>
              !(/castable NPC/.test(p.message) && stage.npcSpots.length + seatable >= 3) &&
              // A generated overview brings its own dungeon sites.
              !(rollOverview && /dungeon entrance/.test(p.message)),
          )
        : [],
    [stage, seatable, rollOverview],
  );
  const ranked = useMemo(
    () => (data && graph ? rankIdeas(patterns, graph, data, new Set((story.dismissed ?? []).filter(isIdeaKey))) : []),
    [data, graph, patterns, story.dismissed],
  );

  if (error) return <p className="p-4 text-ember">Failed to load the module: {error}</p>;
  if (!graph || !whole || !layout) return <p className="p-4 text-parchment/80">Reading the module…</p>;

  const update = (next: StoryAnnotations) => {
    setStory(next);
    setIsDraft(true);
    void saveStoryDraft(moduleId, next).then(() => scope?.onChanged("story")).catch((e) => window.alert(`Couldn't save the draft: ${String(e)}`));
  };

  /** Marks a card as drawn on this adventure's storyboard. */
  const owner = adventure ? { adventure: adventure.id } : {};
  /** Link game records to the adventure, so they stay on its board. */
  const linkRecords = async (refs: string[]) => {
    if (!adventure) return;
    const have = new Set(linkedRefs(adventure));
    const add = Array.from(new Set(refs)).filter((r) => parseRef(r) && !have.has(r));
    if (!add.length) return;
    await editDraftRecords(moduleId, "adventures", (rs) =>
      rs.map((r) => (r.id === adventure.id ? { ...r, cast: [...((r.cast as unknown[]) ?? []), ...add.map((ref) => ({ ref }))] } : r)),
    );
    scope?.onChanged("records");
  };
  /** Put a card from elsewhere in the module on this storyboard: a
   *  record is linked, a drawn card moves here. Returns the cards. */
  const bringIn = (id: string): StoryAnnotations["cards"] => {
    if (!adventure || graph.nodes.some((n) => n.id === id)) return story.cards;
    if (story.cards.some((c) => c.id === id)) return story.cards.map((c) => (c.id === id ? { ...c, ...owner } : c));
    void linkRecords([id]).catch((e) => window.alert(`Couldn't link it to the adventure: ${String(e)}`));
    return story.cards;
  };

  const addCard = () => {
    const label = cardLabel.trim();
    if (!label) return;
    const id = newCardId(label, new Set(whole.nodes.map((n) => n.id)));
    update({ ...story, cards: [...story.cards, { id, kind: cardKind, label, ...(cardNote.trim() ? { note: cardNote.trim() } : {}), ...owner }] });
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
    const m = await loadModuleWithDrafts(moduleId);
    setData(storyInputFromModule(m.data));
    setQuestsDraft(questsHaveDraft(moduleId) || loreHasDraft(moduleId));
    scope?.onChanged("records");
  };

  /** Use an idea: write its new / changed quests and lore to the drafts,
   *  add its gold cards and strings to story.json, then re-read. */
  const applyIdea = async (plan: IdeaPlan, idea: StoryIdea) => {
    setBusy(true);
    try {
      if (plan.quests.length || plan.questEdits.length) {
        await editDraftRecords(moduleId, "quests", (qs) => [
          ...qs.map((q) => plan.questEdits.filter((e) => e.questId === q.id).reduce((r, e) => e.edit(r), q)),
          ...(adventure ? [] : plan.quests),
        ]);
      }
      // On an adventure's storyboard, new beats are that adventure's.
      if (adventure && plan.quests.length) {
        await editDraftRecords(moduleId, "adventures", (rs) =>
          rs.map((r) => (r.id === adventure.id ? { ...r, beats: [...((r.beats as unknown[]) ?? []), ...plan.quests.map(beatFromQuest)] } : r)),
        );
      }
      if (plan.lore.length) {
        await editDraftRecords(moduleId, "lore", (ls) => [...ls, ...plan.lore]);
        await linkRecords(plan.lore.map((l) => `lore:${String(l.id)}`));
      }
      // Make the lore readable where the idea says it's found.
      const notes: string[] = [];
      for (const pl of plan.placements) {
        if ("questId" in pl) {
          // A quest given by an NPC: tag the cell they stand on.
          if (pl.at) {
            const { mapId, col, row } = pl.at;
            await editDraftRecords(moduleId, "maps", (ms) =>
              ms.map((m) => {
                if (m.id !== mapId) return m;
                const grid = (m.grid as Record<string, unknown>[][]).map((r, ri) =>
                  ri === row ? r.map((c, ci) => (ci === col ? { ...c, quest: pl.questId } : c)) : r,
                );
                return { ...m, grid };
              }),
            );
            notes.push(`The quest now sits on its giver's cell at (${col}, ${row}) of ${mapId} (Maps draft).`);
          } else {
            notes.push(`The giver isn't on any map yet: place them in the Map Editor and set their cell's Quest field.`);
          }
        } else if ("dungeonId" in pl) {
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
        update({ ...story, cards: [...story.cards, ...plan.cards.map((c) => ({ ...c, ...owner }))], strings: [...story.strings, ...strings] });
      }
      await reloadData();
      setOpenIdea(null);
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
    update({ ...story, cards: bringIn(target), strings: [...story.strings, { id: nextStringId(), from, to, rel: rel.trim() }] });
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
  const restoreDismissed = () => update({ ...story, dismissed: (story.dismissed ?? []).filter(isIdeaKey) });
  const dismissIdea = (r: RankedIdea) => update({ ...story, dismissed: [...(story.dismissed ?? []), r.key] });
  const restoreIdeas = () => update({ ...story, dismissed: (story.dismissed ?? []).filter((k) => !isIdeaKey(k)) });
  const useSuggestion = (r: RankedIdea) => {
    setOpenIdea(r);
    setSelected(r.idea.anchor);
  };

  /** Mark a writing prompt written (or not) — kept in story.json. */
  const toggleWritten = (id: string) => {
    const had = story.written ?? [];
    update({ ...story, written: had.includes(id) ? had.filter((x) => x !== id) : [...had, id] });
  };
  const openPrompts = prompts.filter((p) => !isDone(p));

  /** Save text entered for a prompt into its record's draft; new lore
   *  gets its "tells of" strings and, where it can, a map object. */
  const savePromptText = async (p: WritingPrompt, text: string, giver: GiverWhich): Promise<boolean> => {
    if (!p.target || !data) return false;
    setBusy(true);
    try {
      const w = planTextWrite(p.target, text, { giver, loreIds: data.lore.map((l) => String(l.id ?? "")) });
      await editDraftRecords(moduleId, w.model, w.edit);
      if (w.newLore) await linkRecords([`lore:${w.newLore.id}`]);
      let note = "";
      if (w.newLore) {
        const map = w.newLore.placeOn ? data.maps.find((m) => m.id === w.newLore!.placeOn) : undefined;
        const spot = map ? findLoreSpot(map) : null;
        if (map && spot) {
          const loreId = w.newLore.id;
          await editDraftRecords(moduleId, "maps", (ms) =>
            ms.map((m) => {
              if (m.id !== map.id) return m;
              const grid = (m.grid as Record<string, unknown>[][]).map((r, ri) =>
                ri === spot.row ? r.map((c, ci) => (ci === spot.col ? { ...c, lore: loreId } : c)) : r,
              );
              return { ...m, grid };
            }),
          );
          note = `New lore "${loreId}" placed on the ${spot.tile} at (${spot.col}, ${spot.row}) of ${map.id} (Maps draft).`;
        } else {
          note = `New lore "${w.newLore.id}" is in the Lore draft. Place it in the Map Editor (a cell's Lore field) or on a book item so the party can read it.`;
        }
      }
      const taken = new Set(story.strings.map((x) => x.id));
      let n = story.strings.length + 1;
      const strings = w.strings.map((x) => {
        while (taken.has(`s${n}`)) n++;
        taken.add(`s${n}`);
        return { id: `s${n}`, ...x };
      });
      update({ ...story, strings: [...story.strings, ...strings], written: [...(story.written ?? []).filter((x) => x !== p.id), p.id] });
      await reloadData();
      if (note) window.alert(note);
      return true;
    } catch (e) {
      window.alert(`Couldn't save the text: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const exportPrompts = () => {
    const blob = new Blob([promptsToMarkdown(prompts, adventure?.name ?? moduleId)], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `writing-prompts-${adventure?.id ?? moduleId}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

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
  const isRolled = (r: Record<string, unknown>) => Array.isArray(r.tags) && (r.tags as unknown[]).includes(ROLLED_TAG);
  /** Roll a world onto the stage (or clear the last roll): rolled quests
   *  and lore replace the previous roll's, cast townsfolk get names, and
   *  story.json is replaced. Everything lands in the module's drafts. */
  const roll = async (clear = false) => {
    if (!data || !stage) return;
    if (!clear && story.cards.length + story.strings.length > 0 && !window.confirm("Replace this module's story.json (cards and strings) with a new roll?")) return;
    setBusy(true);
    try {
      // Roll from the stage alone (unrollStage): this module's own map
      // edits stay; only what the last roll added comes off.
      const rolledIds = new Set([...data.dungeons, ...data.quests, ...data.lore, ...data.npcs].filter(isRolled).map((r) => String(r.id)));
      // A last roll on a generated overview moved the start: the stage's
      // own start is the one it remembered (unrollStage puts it back).
      const lastOverview = data.maps.some((m) => m.rolled_overview);
      const base = unrollStage(data);
      const stageStart = base.start;
      const rolled = clear ? null : rollModule(base, patterns, fragments as never, { seed: rollSeed, ideas: rollIdeas, tiles, monsters: monsterIds, overview: rollOverview });
      const cast = rolled?.cast ?? null;
      await editDraftRecords(moduleId, "quests", (qs) => [...qs.filter((q) => !isRolled(q)), ...(cast?.quests ?? [])]);
      await editDraftRecords(moduleId, "lore", (ls) => [...ls.filter((l) => !isRolled(l)), ...(cast?.lore ?? [])]);
      await editDraftRecords(moduleId, "dungeons", (ds) => [...ds.filter((d) => !isRolled(d)), ...(cast?.dungeons ?? [])]);
      await editDraftRecords(moduleId, "encounters", (es) => [...es.filter((e) => !isRolled(e)), ...(cast?.encounters ?? [])]);
      // Maps: undo the last roll's cells, then this roll's (remembered).
      // A generated overview takes the drawn one's place first.
      const genMap = rolled?.overview?.map;
      await editDraftRecords(moduleId, "maps", (ms) =>
        ms.map((m) => {
          const stageMap = unrollMap(m, rolledIds);
          const map = genMap && String(genMap.id) === String(m.id) ? genMap : stageMap;
          return rollMap(map, rolled?.mapEdits.filter((e) => e.map === String(m.id)) ?? []);
        }),
      );
      const nextStart = rolled?.overview ? rolled.overview.start : stageStart;
      if (lastOverview || rolled?.overview) await saveStartPosition(moduleId, (nextStart as Record<string, unknown> | null) ?? null);
      await editDraftRecords(moduleId, "npcs", (ns) => {
        const clean = unrollNpcs(ns);
        return rolled ? rollNpcs(clean, rolled.roll.npcNames, rolled.cast) : clean;
      });
      update(cast ? cast.story : { cards: [], strings: [] });
      await reloadData();
      setSelected(null);
      setRollLog(rolled ? { ok: rolled.roll.ok && rolled.playable.ok, lines: rolled.log } : null);
    } catch (e) {
      window.alert(`Couldn't roll: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  /** Turn the selected drawn card into a game record (module draft). */
  const makeReal = async () => {
    if (!drawnCard || !data) return;
    setBusy(true);
    try {
      const plan = planMakeReal(drawnCard, story, data, firstTile);
      await editDraftRecords(moduleId, plan.model, (rs) => [...rs, plan.record]);
      await linkRecords([plan.cardId]);
      update(plan.story);
      await reloadData();
      setSelected(plan.cardId);
      window.alert(`${drawnCard.label} is now ${REAL_KINDS[drawnCard.kind]?.what} (${plan.model} draft${adventure ? "" : " — publish it from that page"}).\n\nNext: ${plan.next}`);
    } catch (e) {
      window.alert(`Couldn't make it real: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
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
    if (!window.confirm(`Discard the drawn changes in this browser and go back to the published story.json?${adventure ? "\n\nThis covers every storyboard in the module: they share that file." : ""}`)) return;
    discardStoryDraft(moduleId);
    scope?.onChanged("story");
    const s = await loadStory(moduleId);
    setStory(s.story);
    setIsDraft(s.isDraft);
    setSelected(null);
  };

  /** Make a draft rule from the picked cards and open it on the Rule Board. */
  const makeRule = () => {
    const work = loadRuleWork(moduleId);
    const taken = new Set([...patterns.map((p) => p.id), ...Object.keys(work)]);
    const { rule, skipped } = ruleFromSelection(picked, graph, taken, moduleId);
    if (!rule.adds.length) {
      window.alert("No strings join the cards you picked, so there's nothing for a situation to create. Pick cards that are strung together.");
      return;
    }
    if (skipped.length && !window.confirm(`Left out:\n${skipped.map((x) => `• ${x.label} — ${x.why}`).join("\n")}\n\nMake the situation from the rest?`)) return;
    saveRuleWork(moduleId, { ...work, [rule.id]: ruleToRow(rule) });
    window.location.href = `${editorRulesSimHref(moduleId)}&r=${encodeURIComponent(rule.id)}`;
  };

  const onCardClick = (id: string, shift = false) => {
    if (shift && !picking) {
      setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
      return;
    }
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
  const dismissedIdeas = (story.dismissed ?? []).filter(isIdeaKey).length;
  const dismissedMentions = (story.dismissed ?? []).length - dismissedIdeas;
  const ghosts = showGhosts
    ? ranked.slice(0, suggestShown).flatMap((r) => r.ghosts.map((g) => ({ ...g, key: r.key, anchor: r.idea.anchor, name: r.idea.pattern.name })))
    : [];
  const warnings = graph.checks.filter((c) => c.level === "warning");
  const shownSuggestions = selected ? suggestions.filter((s) => s.from === selected || s.to === selected) : suggestions;
  const byKind = (a: StoryNode, b: StoryNode) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label);
  const targets = graph.nodes.filter((n) => n.id !== selected).sort(byKind);
  // Cards a string can reach that aren't on this storyboard yet. Another
  // adventure's beats stay on its own.
  const elsewhere = adventure ? whole.nodes.filter((n) => !nodeById.has(n.id) && n.kind !== "quest" && (n.id.startsWith("card:") || parseRef(n.id))).sort(byKind) : [];
  const unbuilt = adventure ? unbuiltCards(graph) : [];
  const usedIn = adventure && all && sel ? alsoIn(sel.id, adventure, all) : [];

  return (
    <div className={adventure ? "flex flex-col" : "p-4"}>
      <datalist id="story-relations">{SUGGESTED_RELATIONS.map((r) => <option key={r} value={r} />)}</datalist>
      {adventure ? (
        <p className="max-w-4xl text-sm text-parchment/75">
          This adventure&apos;s beats and everything they touch. Red strings come from the game; gold cards and strings are
          drawn by hand. Click a card to string it to another.
        </p>
      ) : (
        <header className="max-w-4xl">
          <h1 className="font-display text-3xl text-parchment">Story Board</h1>
          <p className="mt-1 text-sm text-parchment/80">
            This module&apos;s story as a corkboard. Cards and red strings come from the game data: beats and the people,
            places and things they involve. Gold cards and strings are drawn by hand, for what lives only in prose or in
            your head. Each band is a story thread; stories that never touch show up as separate bands.
          </p>
        </header>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        {adventure ? (
          isDraft && <button className={btn} onClick={onDiscard}>Discard drawn changes</button>
        ) : isDraft ? (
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
        <button className={btn} disabled={!openPrompts.length} onClick={exportPrompts}
          title="Download every open writing prompt as a Markdown brief to hand to a writer">
          Export writing prompts ({openPrompts.length})
        </button>
        {questsDraft && !adventure && (
          <span className="text-amber-200">
            Quests (in Adventures), lore, NPCs, encounters, maps or dungeons changed here are in their drafts — publish them from those pages.
          </span>
        )}
      </div>

      {(unbuilt.length > 0 || broken.length > 0) && (
        <div className="mt-3 max-w-4xl rounded border border-amber-500/40 bg-amber-900/20 p-3 text-sm">
          <p className="font-semibold text-amber-200">To fix on the storyboard</p>
          <ul className="mt-1 list-disc pl-5 text-parchment/85">
            {unbuilt.map((n) => (
              <li key={n.id}>
                <button className="text-left hover:underline" onClick={() => setSelected(n.id)}>
                  {n.label} is only on the board: nothing in the game tells the party about it yet.
                </button>
              </li>
            ))}
            {broken.map((s) => (
              <li key={s.id}>
                A string points at a card that is gone: {label(s.from)} {s.rel} {label(s.to)}.{" "}
                <button className="text-parchment/60 underline" onClick={() => removeString(s.id)}>Remove the string</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* On an adventure the board comes first: these lists go under it. */}
      {nearby.length > 0 && (
        <details open className="order-1 mt-3 max-w-4xl rounded border border-parchment/15 bg-ink/40 p-3 text-sm">
          <summary className="cursor-pointer text-parchment/75">{nearby.length} card{nearby.length === 1 ? "" : "s"} strung to this adventure but not on it</summary>
          <ul className="mt-1 space-y-1 text-parchment/85">
            {nearby.map((n) => (
              <li key={n.id} className="flex flex-wrap items-baseline gap-2">
                <b>{n.label}</b> <span className="text-parchment/60">{n.because}</span>
                <button className="text-parchment/80 underline" onClick={() => {
                  const cards = bringIn(n.id);
                  if (cards !== story.cards) update({ ...story, cards });
                }}>Add to this adventure</button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {!adventure && (holes.length > 0 || warnings.length > 0) && (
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

      {!adventure && stage && stage.maps.some((m) => m.kind === "overview") && stage.maps.some((m) => m.kind === "town") && (
        <details open={!!rollLog} className="mt-3 max-w-4xl rounded border border-violet-400/30 bg-violet-950/20 p-3 text-sm">
          <summary className="cursor-pointer font-semibold text-violet-200">Roll a world</summary>
          <p className="mt-1 text-[12px] text-parchment/65">
            Stage: {stage.maps.map((m) => m.name).join(" + ")} · {stage.dungeonSites.length} dungeon sites ·{" "}
            {stage.npcSpots.length} townsfolk{seatable > 0 ? ` (+${seatable} to seat)` : ""} · {stage.loreSpots.length} lore spots · {stage.boards.length} notice board(s).
            A roll starts from a story opening (a situation with no starting point), adds a main quest to defeat its villain,
            then applies the best-ranked Ideas, casting townsfolk for people. It writes quests, lore, the townsfolk&apos;s
            names and story.json into this module&apos;s drafts, then casts it onto the stage: dungeons on the
            dungeon sites (the antagonist&apos;s lair farthest out, its fight on the bottom floor), objectives for every
            quest, givers at their townsperson, lore on books and signposts. The main quest plays as a chain (hear a
            townsperson&apos;s plea, find the lair, defeat the villain); people the stage has no townsperson for become new
            townsfolk (or the lair&apos;s prisoner), everyone in the story gets lines from it, and the roll is walked from
            the start to check it can be played through. Publish the drafts to play it. Your own quests are left alone;
            Clear roll puts the stage back. Tick Generate overview to roll onto a new overview map made from the seed.
          </p>
          {rollProblems.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-[12px] text-amber-200">
              {rollProblems.map((p, i) => <li key={i}>{p.message}</li>)}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-parchment/75">
              Seed <input className={`${input} w-24 py-0.5 font-mono`} value={rollSeed} onChange={(e) => setRollSeed(e.target.value.trim())} />
            </label>
            <button className={btn} onClick={() => setRollSeed(newWorldSeed())}>New seed</button>
            <label className="flex items-center gap-1 text-parchment/75">
              Ideas <input type="number" min={0} max={10} className={`${input} w-14 py-0.5`} value={rollIdeas}
                onChange={(e) => setRollIdeas(Math.max(0, Math.min(10, Number(e.target.value) || 0)))} />
            </label>
            <label className="flex items-center gap-1 text-parchment/75" title="Replace the overview map with one generated from the seed (Clear roll puts the drawn one back)">
              <input type="checkbox" checked={rollOverview} onChange={(e) => setRollOverview(e.target.checked)} /> Generate overview
            </label>
            <button className={btn} disabled={busy || !rollSeed || rollProblems.length > 0} onClick={() => void roll()}>
              {busy ? "Rolling…" : "Roll"}
            </button>
            {data?.quests.some((q) => isRolled(q)) && (
              <button className={btn} disabled={busy} onClick={() => void roll(true)} title="Remove the rolled quests, lore, dungeons, people, names and story.json">Clear roll</button>
            )}
          </div>
          {rollLog && (
            <div className="mt-2 rounded border border-parchment/10 bg-ink/30 p-2">
              <p className={rollLog.ok ? "text-emerald-200" : "text-amber-200"}>Seed {rollSeed}: {rollLog.ok ? "valid and playable" : "not valid or playable yet"}</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-[12px] text-parchment/80">
                {rollLog.lines.map((l, i) => <li key={i}>{l}</li>)}
              </ol>
            </div>
          )}
        </details>
      )}

      {(ranked.length > 0 || dismissedIdeas > 0) && (
        <details open={!adventure} className="order-1 mt-3 max-w-4xl rounded border border-emerald-400/30 bg-emerald-950/20 p-3 text-sm">
          <summary className="cursor-pointer font-semibold text-emerald-200">Suggestions ({ranked.length})</summary>
          <p className="mt-1 text-[12px] text-parchment/60">
            Story patterns that fit somewhere on this board, best first: {adventure ? "ones" : "ones that join a separate story to the main one, then ones"} that
            bring a loose card in or close a hole. Roles are filled in where the board has a
            likely card; you can change any of them. They show on the board as green dashed strings.
          </p>
          {ranked.length > 0 ? (
            <ul className="mt-2 space-y-2">
              {ranked.slice(0, suggestShown).map((r) => {
                const names: Record<string, string> = { [r.idea.pattern.starts_from]: label(r.idea.anchor) };
                for (const [role, id] of Object.entries(r.idea.prefill)) names[role] = label(id);
                return (
                  <li key={r.key} className="rounded border border-parchment/10 bg-ink/30 px-2 py-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-semibold text-emerald-100">{r.idea.pattern.name}</span>
                      <span className="text-[12px] text-parchment/55">on {label(r.idea.anchor)}</span>
                      <span className="flex-1" />
                      <button className="text-[12px] text-emerald-200 underline" onClick={() => useSuggestion(r)}>Use…</button>
                      <button className="text-[12px] text-parchment/50 hover:text-ember" onClick={() => dismissIdea(r)}>Dismiss</button>
                    </div>
                    <p className="text-parchment/85">{fillShape(r.idea.pattern.shape, names)}</p>
                    <p className="text-[12px] text-emerald-200/80">{r.reasons.join(" · ")}</p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-2 text-parchment/60">No pattern fits anywhere right now. More Story Situations give it more to offer.</p>
          )}
          <p className="mt-2 flex flex-wrap gap-3 text-[12px] text-parchment/55">
            {ranked.length > suggestShown && (
              <button className="underline" onClick={() => setSuggestShown(suggestShown + 3)}>Show {Math.min(3, ranked.length - suggestShown)} more</button>
            )}
            {dismissedIdeas > 0 && (
              <span>
                {dismissedIdeas} dismissed. <button className="underline" onClick={restoreIdeas}>Bring them back</button>
              </span>
            )}
          </p>
        </details>
      )}

      {(suggestions.length > 0 || dismissedMentions > 0) && (
        <details open={!adventure} className="order-1 mt-3 max-w-4xl rounded border border-sky-400/30 bg-sky-950/20 p-3 text-sm">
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
          {dismissedMentions > 0 && (
            <p className="mt-2 text-[12px] text-parchment/55">
              {dismissedMentions} dismissed.{" "}
              <button className="underline" onClick={restoreDismissed}>Bring them back</button>
            </p>
          )}
        </details>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
        <Toggle on={showGhosts} set={setShowGhosts}>Show suggestions</Toggle>
        <Toggle on={showMentions} set={setShowMentions}>Show mentions in your writing</Toggle>
        <Toggle on={space} set={setSpace}>Show where things are</Toggle>
        {!adventure && (
          <>
            <Toggle on={background} set={setBackground}>Show shopkeepers, animals, musicians</Toggle>
            <Toggle on={everything} set={setEverything}>Show everything (lairs, extra fights, all places)</Toggle>
          </>
        )}
        <span className="text-parchment/55">{shown.length} cards{adventure ? "" : ` · ${graph.threads.length} threads`}</span>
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

      <p className="mt-2 text-[12px] text-parchment/55">
        Shift-click cards to pick them for a situation; the first one picked is its starting point.
      </p>
      {picked.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded border border-emerald-400/40 bg-emerald-950/30 px-3 py-1.5 text-sm">
          <span className="text-emerald-100">
            {picked.length} picked: {picked.map((id) => label(id)).join(", ")}
          </span>
          <span className="flex-1" />
          <button className={btn} disabled={picked.length < 2} onClick={makeRule} title="Turn these cards and the strings between them into a draft situation in Story Situations">
            Make situation
          </button>
          <button className={btn} onClick={() => setPicked([])}>Clear</button>
        </div>
      )}
      {picking && (
        <p className="mt-2 rounded border border-amber-400/50 bg-amber-900/30 px-3 py-1.5 text-sm text-amber-100">
          Click the card to connect {sel?.label} to. Esc to cancel.
        </p>
      )}

      <div className="mt-3 flex flex-col items-start gap-4 lg:flex-row">
        <div className="w-full min-w-0 flex-1 overflow-x-auto rounded border border-parchment/10 bg-ink/30">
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
            {ghosts
              .filter((m) => layout.cards.has(m.from) && layout.cards.has(m.to))
              .map((m, i) => {
                const lit = !selected || m.anchor === selected;
                return (
                  <path key={`g:${m.key}:${i}`} d={stringPath(layout.cards.get(m.from)!, layout.cards.get(m.to)!)} fill="none"
                    stroke={SUGGEST_STROKE} strokeWidth={1.6} strokeDasharray="6 5" opacity={lit ? 0.85 : 0.08}>
                    <title>{`Suggestion (${m.name}): ${label(m.from)} ${m.rel} ${label(m.to)}`}</title>
                  </path>
                );
              })}
            {Array.from(layout.cards.values()).map(({ node: n, x, y }) => {
              const s = KIND_STYLE[n.kind];
              const dim = selected && !picking && !neighbours.has(n.id);
              const drawn = n.flags.includes("drawn");
              const beat = n.flags.find((f) => /^beat \d/.test(f));
              const shared = n.flags.find((f) => f === "shared");
              return (
                <g key={n.id} opacity={dim ? 0.25 : 1} style={{ cursor: picking ? "crosshair" : "pointer" }}
                  onClick={(ev) => { ev.stopPropagation(); onCardClick(n.id, ev.shiftKey); }}>
                  <rect x={x} y={y} width={CARD_W} height={CARD_H} rx={5} fill={s.fill}
                    stroke={drawn ? DRAWN_STROKE : s.stroke} strokeWidth={n.id === selected ? 2.5 : 1}
                    strokeDasharray={(drawn && !n.flags.includes("told")) || n.thread === -1 ? "4 3" : undefined} />
                  {picked.includes(n.id) && (
                    <>
                      <rect x={x - 3} y={y - 3} width={CARD_W + 6} height={CARD_H + 6} rx={7} fill="none" stroke="#7ee0b8" strokeWidth={2} />
                      <circle cx={x + CARD_W - 2} cy={y + 2} r={9} fill="#7ee0b8" />
                      <text x={x + CARD_W - 2} y={y + 6} fill="#10261d" fontSize={11} fontWeight={700} textAnchor="middle">{picked.indexOf(n.id) + 1}</text>
                    </>
                  )}
                  <text x={x + 10} y={y + 17} fill="#f6efd6" fontSize={13} fontWeight={600}>
                    {n.label.length > 24 ? `${n.label.slice(0, 23)}…` : n.label}
                    {n.flags.includes("main") ? " ★" : ""}
                  </text>
                  <text x={x + 10} y={y + 33} fill="#f6efd6" fillOpacity={0.6} fontSize={11}>
                    {[beat ? `Beat ${beat.slice(5)}` : s.label, shared, n.sub, ...n.flags.filter((f) => f !== "main" && f !== beat && f !== shared)].filter(Boolean).join(" · ").slice(0, 32)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <aside className="w-full shrink-0 lg:w-80 space-y-4 rounded border border-parchment/10 bg-ink/40 p-3 text-sm">
          {!sel ? (
            <div>
              <p className="text-parchment/65">Click a card to see its strings and draw new ones.</p>
              <div className="mt-4 border-t border-parchment/10 pt-3">
                {scope && (
                  <div className="mb-4">
                    <p className="font-semibold text-parchment">Add from the game</p>
                    <p className="mb-2 text-[12px] text-parchment/55">A place, person, fight, item or lore the module already has. It joins the adventure&apos;s cast and places.</p>
                    {scope.addFromGame}
                  </div>
                )}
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
                {usedIn.length > 0 && <p className="mt-1 text-[12px] text-parchment/75">Also in: {usedIn.map((a) => a.name).join(", ")}</p>}
                <p className="mt-2 text-[12px] uppercase tracking-wide text-parchment/50">
                  {adventure ? (sel.thread === -1 ? "Not tied to a beat yet" : "") : sel.thread >= 0 ? `Thread: ${graph.threads[sel.thread].quests.join(" + ")}` : "Not in any story"}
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
                  <StoryIdeas key={`${sel.id}:${openIdea?.idea.anchor === sel.id ? openIdea.key : ""}`} sel={sel}
                    openIdea={openIdea?.idea.anchor === sel.id ? openIdea.idea : undefined} graph={graph} taken={whole.nodes.map((n) => n.id)} data={data!} patterns={patterns} fragments={fragments}
                    tokens={tokens} busy={busy} onUse={(plan, idea) => void applyIdea(plan, idea)} />
                </div>
              </div>

              <div className="border-t border-parchment/10 pt-3">
                <p className="font-semibold text-parchment">Writing prompts</p>
                <div className="mt-2">
                  <StoryPrompts key={sel.id} prompts={promptsFor(sel.id, prompts)} busy={busy} onToggleWritten={toggleWritten}
                    onSave={savePromptText} />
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
                      {elsewhere.length > 0 && (
                        <optgroup label="Not on this storyboard (adds it)">
                          {elsewhere.map((n) => <option key={n.id} value={n.id}>{KIND_STYLE[n.kind].label}: {n.label}</option>)}
                        </optgroup>
                      )}
                    </select>
                    <button className={btn} onClick={() => setPicking(true)} title="Pick the other card on the board">Pick</button>
                  </div>
                  <button className={btn} disabled={!rel.trim() || !target || busy} onClick={addString}>Add string</button>
                  {sel.kind === "quest" && (
                    <p className="text-[12px] text-parchment/55">
                      &ldquo;{UNLOCKS}&rdquo; to or from another beat changes the game: the later beat is only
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
                    {REAL_KINDS[drawnCard.kind] ? (
                      <div>
                        <button className={btn} disabled={busy} onClick={() => void makeReal()}
                          title="Create the game record for this card; its strings move to the real card">
                          Make it real: {REAL_KINDS[drawnCard.kind]!.what}
                        </button>
                      </div>
                    ) : (
                      <p className="text-[12px] text-parchment/55">
                        A {drawnCard.kind} has no game record of its own. It&apos;s built when a lore piece, a person or a
                        place <i>tells of</i> it — see its writing prompt above.
                      </p>
                    )}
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
