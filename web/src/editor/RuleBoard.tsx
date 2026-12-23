"use client";

/**
 * Rule Board — DM Mode page for story rules (the Story Board's Ideas
 * patterns), drawn as two small boards: what the rule LOOKS FOR (the
 * card it starts from and its checks) and what it ADDS (the other
 * roles and the strings between them). Edit on the boards or in the
 * text view; both stay in step.
 *
 * This screen is the situations' source of truth: edits are a working
 * copy kept in this browser (and mirrored into the module's patterns
 * draft, so the Story Board sees them); Publish writes patterns.json.
 * See src/story/rules.ts and src/story/patternFile.ts.
 */

import { useEffect, useMemo, useState } from "react";
import { deriveStoryGraph, storyInputFromModule, SUGGESTED_RELATIONS, type StoryNodeKind } from "@/story/derive";
import { MAIN_QUEST, payoffAdds, type PatternPayoff, type StoryPattern } from "@/story/ideas";
import { loadModuleWithDrafts } from "@/story/questEdits";
import { loadStory } from "@/story/storyFile";
import { loadRuleWork as loadWork, saveRuleWork } from "@/story/ruleWork";
import { downloadPatterns, loadPublishedPatterns, publishPatterns, syncPatternsDraft } from "@/story/patternFile";
import { usePublishServer } from "./usePublishServer";
import type { SheetRow as WorkRow } from "@/story/rules";

/** Keep the working copies in this browser and mirror them into the
 *  module's patterns draft, which the Story Board and rolls read. */
function saveWork(moduleId: string, w: Record<string, WorkRow>): void {
  saveRuleWork(moduleId, w);
  void syncPatternsDraft(moduleId, w).catch(() => undefined);
}
import {
  allRules,
  newRule,
  removeRole,
  renameRole,
  rowToRule,
  RULE_CATEGORIES,
  RULE_OPENINGS,
  RULE_CHECKS,
  RULE_OBJECTIVES,
  RULE_ROLE_KINDS,
  RULE_SETS,
  isPremise,
  ruleFits,
  exampleFor,
  ruleProblems,
  ruleToRow,
  sameAsImported,
  SHEET_COLUMNS,
  type SheetColumn,
  type SheetRow,
} from "@/story/rules";
import { KIND_STYLE } from "./StoryBoard";

const input = "rounded border border-parchment/20 bg-ink/60 px-2 py-1 text-parchment placeholder:text-parchment/40";
const btn = "rounded border border-parchment/30 px-2 py-1 text-parchment hover:bg-ink/60 disabled:opacity-40";
const small = "rounded border border-parchment/25 px-1.5 py-0.5 text-[12px] text-parchment hover:bg-ink/60 disabled:opacity-40";
const LONG: SheetColumn[] = ["Description", "Shape", "Roles", "Fits when", "Adds", "Payoff", "Reveal", "Prompts", "Fragments", "Notes"];

type Rule = StoryPattern;
const styleOf = (kinds: string[]) => KIND_STYLE[(kinds[0] ?? "event") as StoryNodeKind] ?? KIND_STYLE.event;

/** The ADDS board: every role as a card around a circle, strings as arrows. */
function AddsBoard({ rule, selected, onSelect }: { rule: Rule; selected: string | null; onSelect: (role: string) => void }) {
  const key = (a: { from: string; rel: string; to: string }) => `${a.from}|${a.rel}|${a.to}`;
  const payoffKeys = new Set(payoffAdds(rule.payoff).map(key));
  const hiddenKeys = new Set((rule.reveal?.hidden ?? []).map(key));
  const W = 560;
  const H = 320;
  const CW = 130;
  const CH = 40;
  const n = rule.roles.length;
  const pos = new Map(
    rule.roles.map((r, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(n, 1);
      const rx = n > 1 ? (W - CW) / 2 - 10 : 0;
      const ry = n > 1 ? (H - CH) / 2 - 12 : 0;
      return [r.name, { x: W / 2 + rx * Math.cos(a), y: H / 2 + ry * Math.sin(a) }] as const;
    }),
  );
  const strings = [
    ...rule.adds.filter((a): a is { from: string; rel: string; to: string } => "rel" in a),
    ...payoffAdds(rule.payoff).filter((x) => !rule.adds.some((a) => "rel" in a && key(a) === key(x))),
  ];
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ maxWidth: W }} role="img" aria-label="The situation's cast and connections">
      <defs>
        <marker id="rb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#e8c25a" />
        </marker>
        <marker id="rb-arrow-payoff" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#6fd39a" />
        </marker>
      </defs>
      {strings.map((s, i) => {
        const a = pos.get(s.from);
        const b = pos.get(s.to);
        if (!a || !b) return null;
        // Stop the arrow at the card's edge.
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const cut = Math.min(Math.abs((CW / 2 + 4) / (dx / len || 1e-6)), Math.abs((CH / 2 + 4) / (dy / len || 1e-6)));
        const ex = b.x - (dx / len) * cut;
        const ey = b.y - (dy / len) * cut;
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        return (
          <g key={i}>
            <line x1={a.x} y1={a.y} x2={ex} y2={ey} stroke={payoffKeys.has(key(s)) ? "#6fd39a" : "#e8c25a"} strokeWidth={1.6}
              strokeDasharray={hiddenKeys.has(key(s)) ? "2 4" : undefined}
              markerEnd={payoffKeys.has(key(s)) ? "url(#rb-arrow-payoff)" : "url(#rb-arrow)"} />
            <rect x={mx - s.rel.length * 3.3 - 4} y={my - 9} width={s.rel.length * 6.6 + 8} height={16} rx={3} fill="#15110d" opacity={0.9} />
            <text x={mx} y={my + 3} fill={payoffKeys.has(key(s)) ? "#a7ecc3" : "#f3d88a"} fontSize={11} textAnchor="middle">
              {hiddenKeys.has(key(s)) ? `${s.rel} (hidden)` : s.rel}
            </text>
          </g>
        );
      })}
      {rule.roles.map((r) => {
        const p = pos.get(r.name)!;
        const st = styleOf(r.kinds);
        const start = r.name === rule.starts_from;
        return (
          <g key={r.name} style={{ cursor: "pointer" }} onClick={() => onSelect(r.name)}>
            <rect x={p.x - CW / 2} y={p.y - CH / 2} width={CW} height={CH} rx={5} fill={st.fill}
              stroke={start ? "#c8553d" : st.stroke} strokeWidth={r.name === selected ? 2.6 : start ? 2 : 1}
              strokeDasharray={start ? undefined : "4 3"} />
            <text x={p.x} y={p.y - 3} fill="#f6efd6" fontSize={12.5} fontWeight={600} textAnchor="middle">
              [{r.name.length > 16 ? `${r.name.slice(0, 15)}…` : r.name}]
            </text>
            <text x={p.x} y={p.y + 12} fill="#f6efd6" fillOpacity={0.6} fontSize={10.5} textAnchor="middle">
              {start ? "existing · " : "new or existing · "}
              {(r.kinds.join("/") || "no kind").slice(0, 22)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Payoff (what the player does) and Reveal (what stays hidden until
 *  then), edited with pickers. Payoff strings show green on the board,
 *  hidden ones dotted. */
const OPENING_HELP: Record<string, string> = {
  plea: "a townsperson asks for help",
  bounty: "a notice on the town board offers a reward",
  arrival: "word reaches the party as they set out",
  writing: "something readable in town tells of it",
};

/** How a premise's adventure can open; the roll picks one of those
 *  ticked (none ticked = a plea). */
function OpeningsPanel({ rule, edit }: { rule: Rule; edit: (fn: (r: Rule) => Rule) => void }) {
  const on = new Set(rule.openings ?? []);
  const toggle = (o: string) =>
    edit((r) => {
      const next = RULE_OPENINGS.filter((x) => (x === o ? !on.has(x) : on.has(x)));
      const { openings: _old, ...rest } = r;
      return next.length ? { ...rest, openings: next } : rest;
    });
  return (
    <section className="rounded border border-sky-400/25 bg-ink/30 p-3 text-sm">
      <p className="text-[12px] uppercase tracking-wide text-parchment/55">
        Openings <span className="normal-case tracking-normal text-parchment/35">(how the adventure can begin; a roll picks one of those ticked, a plea when none are)</span>
      </p>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-parchment/85">
        {RULE_OPENINGS.map((o) => (
          <label key={o} className="flex items-center gap-1" title={OPENING_HELP[o]}>
            <input type="checkbox" checked={on.has(o)} onChange={() => toggle(o)} />
            {o} <span className="text-[12px] text-parchment/45">— {OPENING_HELP[o]}</span>
          </label>
        ))}
      </div>
      <label className="mt-2 block">
        <span className="text-[12px] uppercase tracking-wide text-parchment/55">
          Stakes <span className="normal-case tracking-normal text-parchment/35">(what the villain is up to, as a townsperson would say it; roles in [brackets]. Name only the villain and what they want, not places)</span>
        </span>
        <input
          value={rule.stakes ?? ""}
          onChange={(e) => {
            const stakes = e.target.value;
            edit((r) => {
              const { stakes: _old, ...rest } = r;
              return stakes ? { ...rest, stakes } : rest;
            });
          }}
          placeholder={`[${rule.roles[0]?.name ?? "villain"}] means to…`}
          className="mt-0.5 block w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-parchment/90"
        />
      </label>
    </section>
  );
}

function PayoffPanel({ rule, edit }: { rule: Rule; edit: (fn: (r: Rule) => Rule) => void }) {
  const quests = rule.roles.filter((r) => r.kinds.length === 1 && r.kinds[0] === "quest");
  const others = rule.roles.filter((r) => !(r.kinds.length === 1 && r.kinds[0] === "quest"));
  const people = rule.roles.filter((r) => r.kinds.includes("person"));
  const po = rule.payoff;
  const setPayoff = (next: Partial<PatternPayoff> | null) =>
    edit((r) => {
      if (!next) return { ...r, payoff: undefined, reveal: undefined };
      const merged = { ...(r.payoff ?? { quest: quests[0]?.name ?? "" }), ...next } as PatternPayoff;
      const clean = Object.fromEntries(Object.entries(merged).filter(([, v]) => v)) as unknown as PatternPayoff;
      return { ...r, payoff: clean };
    });
  const addQuestRole = () =>
    edit((r) => {
      let name = "quest";
      for (let i = 2; r.roles.some((x) => x.name === name); i++) name = `quest ${i}`;
      return { ...r, roles: [...r.roles, { name, kinds: ["quest"] }], payoff: { ...(r.payoff ?? {}), quest: name } as PatternPayoff };
    });
  const strings = [...rule.adds.filter((a): a is { from: string; rel: string; to: string } => "rel" in a)];
  const isHidden = (a: { from: string; rel: string; to: string }) => !!rule.reveal?.hidden.some((h) => h.from === a.from && h.rel === a.rel && h.to === a.to);
  const toggleHidden = (a: { from: string; rel: string; to: string }) =>
    edit((r) => {
      const hidden = isHidden(a) ? (r.reveal?.hidden ?? []).filter((h) => !(h.from === a.from && h.rel === a.rel && h.to === a.to)) : [...(r.reveal?.hidden ?? []), a];
      return { ...r, reveal: hidden.length ? { hidden, ...(r.reveal?.by ? { by: r.reveal.by } : {}) } : undefined };
    });
  const sel = (value: string, onChange: (v: string) => void, options: string[], blank: string) => (
    <select className={`${input} py-0.5 text-[12px]`} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{blank}</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
  return (
    <section className="rounded border border-emerald-400/25 bg-ink/30 p-3 text-sm">
      <p className="text-[12px] uppercase tracking-wide text-parchment/55">Payoff <span className="normal-case tracking-normal text-parchment/35">(what the player does — green on the board)</span></p>
      {!quests.length ? (
        <p className="mt-1 text-parchment/70">
          A payoff is a quest. <button className={small} onClick={addQuestRole}>Add a quest role</button>
        </p>
      ) : (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-parchment/85">
          <span>Quest</span>
          {sel(po?.quest ?? "", (v) => setPayoff(v ? { quest: v } : null), quests.map((q) => q.name), "no payoff")}
          {po && (
            <>
              <span>:</span>
              {sel(po.objective ?? "", (v) => setPayoff({ objective: (v || undefined) as PatternPayoff["objective"], target: v ? po.target ?? others[0]?.name : undefined, ...(v === "defeat" || !v ? { or: undefined } : {}) }), RULE_OBJECTIVES, "objective…")}
              {po.objective && sel(po.target ?? "", (v) => setPayoff({ target: v, ...(v === po.or ? { or: undefined } : {}) }), others.map((r) => r.name), "whom…")}
              {po.objective && po.objective !== "defeat" && (
                <span title="A choice: whichever the party reaches first is the one saved; the other is lost.">
                  or {sel(po.or ?? "", (v) => setPayoff({ or: v || undefined }), people.filter((r) => r.name !== po.target).map((r) => r.name), "no one else")}
                </span>
              )}
              <span>· given by</span>
              {sel(po.giver ?? "", (v) => setPayoff({ giver: v || undefined }), people.map((r) => r.name), "the notice board")}
              <span>· unlocks</span>
              {sel(po.unlocks ?? "", (v) => setPayoff({ unlocks: v || undefined }), [...quests.filter((q) => q.name !== po.quest && q.name !== MAIN_QUEST).map((q) => q.name), MAIN_QUEST], "nothing")}
            </>
          )}
        </div>
      )}
      {po && (
        <div className="mt-3">
          <p className="text-[12px] uppercase tracking-wide text-parchment/55">Reveal <span className="normal-case tracking-normal text-parchment/35">(hidden until the payoff is done — dotted on the board)</span></p>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-parchment/85">
            {strings.map((a) => (
              <label key={`${a.from}|${a.rel}|${a.to}`} className="flex items-center gap-1">
                <input type="checkbox" checked={isHidden(a)} onChange={() => toggleHidden(a)} />[{a.from}] {a.rel} [{a.to}]
              </label>
            ))}
          </div>
          {!!rule.reveal?.hidden.length && (
            <p className="mt-1 flex items-center gap-1.5 text-[12px] text-parchment/85">
              Told by
              {sel(rule.reveal.by ?? "", (v) => edit((r) => ({ ...r, reveal: { hidden: r.reveal?.hidden ?? [], ...(v ? { by: v } : {}) } })), people.map((r) => r.name), "the quest giver")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** What the boards call a sheet column, where it differs. */
const FRIENDLY: Partial<Record<SheetColumn, string>> = {
  Shape: "Reusable structure",
  "Starts from": "Starting point",
  "Fits when": "When to use",
  Adds: "Cast and connections",
};

export function RuleBoard({ moduleId, initialRule }: { moduleId: string; initialRule?: string | null }) {
  const [imported, setImported] = useState<StoryPattern[]>([]);
  const [work, setWork] = useState<Record<string, SheetRow>>({});
  const [current, setCurrent] = useState<string | null>(null);
  const [graphData, setGraphData] = useState<{ graph: ReturnType<typeof deriveStoryGraph>; input: ReturnType<typeof storyInputFromModule> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { available: canPublish } = usePublishServer();
  /** Rules whose browser edits matched the sheet on this load. */
  const [synced, setSynced] = useState<string[]>([]);
  // Add forms
  const [newRole, setNewRole] = useState({ name: "", kind: "person" });
  const [newCheck, setNewCheck] = useState({ check: "in no quest", arg: "" });
  const [newAdd, setNewAdd] = useState({ from: "", rel: "", to: "" });

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadModuleWithDrafts(moduleId), loadStory(moduleId), loadPublishedPatterns(moduleId)])
      .then(([m, s, published]) => {
        if (cancelled) return;
        const ps = allRules(published.records);
        setImported(ps);
        // A working copy that now matches the published rule has been
        // published (e.g. by Publish all drafts): drop it.
        const w = loadWork(moduleId);
        const synced = ps.filter((p) => w[p.id] && sameAsImported(w[p.id], p)).map((p) => p.id);
        for (const id of synced) delete w[id];
        saveWork(moduleId, w);
        setSynced(synced);
        setWork(w);
        setCurrent((c) => c ?? (initialRule && (w[initialRule] || ps.some((p) => p.id === initialRule)) ? initialRule : null) ?? ps[0]?.id ?? Object.keys(w)[0] ?? null);
        const inp = storyInputFromModule(m.data);
        setGraphData({ input: inp, graph: deriveStoryGraph(inp, s.story) });
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [moduleId]);

  const importedById = useMemo(() => new Map(imported.map((p) => [p.id, p])), [imported]);
  const ids = useMemo(() => Array.from(new Set([...imported.map((p) => p.id), ...Object.keys(work)])), [imported, work]);
  const row: SheetRow | null = current ? (work[current] ?? (importedById.get(current) ? ruleToRow(importedById.get(current)!) : null)) : null;
  const parsed = useMemo(() => (row ? rowToRule(row) : null), [row]);
  const rule = parsed?.rule ?? null;
  const [exampleSeed, setExampleSeed] = useState(0);
  const example = useMemo(
    () => (rule ? exampleFor(rule, graphData?.graph.nodes ?? [], exampleSeed) : null),
    [rule, graphData, exampleSeed],
  );
  const fits = useMemo(() => (rule && graphData ? ruleFits(rule, graphData.graph, graphData.input) : []), [rule, graphData]);

  useEffect(() => {
    setRole(null);
  }, [current]);

  if (error) return <p className="p-4 text-ember">Failed to load the module: {error}</p>;

  const setRow = (next: SheetRow) => {
    if (!current) return;
    const base = importedById.get(current);
    const w = { ...work, [current]: next };
    if (base && sameAsImported(next, base)) delete w[current];
    setWork(w);
    saveWork(moduleId, w);
  };
  /** A visual edit: change the rule, rewrite the row from it. */
  const edit = (fn: (r: Rule) => Rule) => rule && setRow(ruleToRow(fn(rule)));
  const discard = () => {
    if (!current) return;
    if (!window.confirm(importedById.has(current) ? "Go back to the situation as published?" : "Delete this new situation from this browser?")) return;
    const w = { ...work };
    delete w[current];
    setWork(w);
    saveWork(moduleId, w);
    if (!importedById.has(current)) setCurrent(ids.find((x) => x !== current) ?? null);
  };
  const addRule = (from?: Rule) => {
    const taken = new Set(ids);
    const fresh = newRule(taken);
    const r = from ? { ...from, id: fresh.id, name: `${from.name} (copy)`, status: "Draft" } : fresh;
    const w = { ...work, [r.id]: ruleToRow(r) };
    setWork(w);
    saveWork(moduleId, w);
    setCurrent(r.id);
  };
  const unparsed = Object.entries(work).filter(([, r]) => !rowToRule(r).rule).map(([id]) => id);
  const onPublish = async () => {
    if (unparsed.length && !window.confirm(`${unparsed.join(", ")} can't be read as a situation yet and won't be published. Publish the rest?`)) return;
    setBusy(true);
    try {
      await publishPatterns(moduleId, work);
      const published = await loadPublishedPatterns(moduleId);
      const ps = allRules(published.records);
      setImported(ps);
      const left = Object.fromEntries(Object.entries(work).filter(([id]) => unparsed.includes(id)));
      setWork(left);
      saveWork(moduleId, left);
      setSynced(ps.filter((p) => work[p.id] && !left[p.id]).map((p) => p.id));
    } catch (e) {
      window.alert(`Publish failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const sel = rule && role ? rule.roles.find((r) => r.name === role) : undefined;
  const roleNames = rule?.roles.map((r) => r.name) ?? [];
  const startRole = rule?.roles.find((r) => r.name === rule.starts_from);
  const edited = current ? !!work[current] : false;
  const problems = rule ? ruleProblems(rule) : [];

  return (
    <div className="p-4">
      <datalist id="rule-relations">{SUGGESTED_RELATIONS.map((r) => <option key={r} value={r} />)}</datalist>
      <header className="max-w-4xl">
        <h1 className="font-display text-3xl text-parchment">Story Situations</h1>
        <p className="mt-1 text-sm text-parchment/80">
          Define small, reusable situations that can become part of many different adventures. Combine them into Story
          Recipes or use them to develop an existing story.
        </p>
        <p className="mt-1 text-sm text-parchment/80">
          For example, a stolen relic, a frightened witness or a dangerous bargain.
        </p>
        <p className="mt-2 text-xs text-parchment/55">
          Edit on the boards or in the text view below; both stay in step. Edits are kept in this browser (the Story Board sees them
          right away) until you <strong>Publish</strong>, which writes patterns.json. Set a situation&apos;s Status to Cut to keep it out of play.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          {canPublish ? (
            <button className={btn} disabled={busy || !Object.keys(work).length} onClick={() => void onPublish()}>
              {busy ? "Publishing…" : Object.keys(work).length ? `Publish ${Object.keys(work).length} change(s)` : "Nothing to publish"}
            </button>
          ) : (
            <span className="text-parchment/55">Run npm run dev:all to publish, or</span>
          )}
          <button className={btn} onClick={() => void downloadPatterns(moduleId, work)}>Download patterns.json</button>
        </div>
      </header>

      <div className="mt-4 flex items-start gap-4">
        <nav className="w-56 shrink-0 space-y-1 text-sm">
          <div className="mb-2 flex gap-1.5">
            <button className={small} onClick={() => addRule()}>New situation</button>
            <button className={small} disabled={!rule} onClick={() => rule && addRule(rule)}>Duplicate</button>
          </div>
          {ids.map((id) => {
            const r = work[id] ? rowToRule(work[id]).rule : importedById.get(id);
            return (
              <button key={id} onClick={() => setCurrent(id)}
                className={`block w-full rounded px-2 py-1 text-left ${id === current ? "bg-parchment/15 text-parchment" : "text-parchment/75 hover:bg-ink/60"}`}>
                <span className="font-mono text-[11px] text-parchment/50">{id}</span> {r?.name ?? work[id]?.Name ?? id}
                {work[id] && <span className="ml-1 text-[11px] text-amber-200">{importedById.has(id) ? "edited" : "new"}</span>}
              </button>
            );
          })}
          {!ids.length && <p className="text-parchment/60">No situations yet. Make one.</p>}
        </nav>

        {!row ? (
          <p className="text-parchment/70">Pick a situation.</p>
        ) : (
          <div className="min-w-0 flex-1 space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <h2 className="font-display text-2xl text-parchment">{row.Name || current}</h2>
              <span className="font-mono text-parchment/50">{row.ID}</span>
              <datalist id="rule-categories">{RULE_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
              <input className={`${input} w-32 py-0.5 text-[12px]`} list="rule-categories" placeholder="Category" title="Category: a label to group situations"
                value={row.Category ?? ""} onChange={(e) => setRow({ ...row, Category: e.target.value })} />
              {row.Status && <span className="rounded bg-parchment/10 px-1.5 text-[12px] text-parchment/70">{row.Status}</span>}
              <span className="flex-1" />
              {edited ? (
                <span className="text-amber-200" title="Every change is kept in this browser as you make it. Publish to write patterns.json.">
                  Saved in this browser · not published yet
                </span>
              ) : synced.includes(current!) ? (
                <span className="text-emerald-300">Published</span>
              ) : (
                <span className="text-parchment/50">Same as published</span>
              )}
              {edited && <button className={btn} onClick={discard}>{importedById.has(current!) ? "Undo my edits" : "Delete"}</button>}
            </div>
            {rule && (
              <div className="divide-y divide-parchment/15 rounded border border-parchment/15 bg-ink/30">
                <p className="px-4 py-3 text-base text-parchment/90">
                  {rule.description || <i className="text-parchment/50">No description yet — add one in the text view.</i>}
                </p>
                {example?.text && (
                  <div className="px-4 py-3">
                    <p className="flex items-center gap-2 text-[12px] text-parchment/55">
                      Example
                      <span className="text-parchment/35">
                        {example.fromBoard === example.roles
                          ? `from ${moduleId}'s board`
                          : example.fromBoard
                            ? `from ${moduleId}'s board, with stand-ins where it has nothing to fit`
                            : "stand-ins — the board has nothing to fit"}
                      </span>
                      <span className="flex-1" />
                      <button className={small} onClick={() => setExampleSeed((n) => n + 1)}>Show another</button>
                    </p>
                    <p className="mt-1 text-parchment/85">{example.text}</p>
                  </div>
                )}
                <div className="px-4 py-3">
                  <p className="text-[12px] text-parchment/55">Reusable structure</p>
                  <p className="mt-1 text-amber-100/70">{rule.shape || <i>No shape yet.</i>}</p>
                </div>
              </div>
            )}

            {!rule ? (
              <p className="rounded border border-ember/40 p-3 text-ember">This doesn&apos;t read as a situation yet — fix it in the text view below.</p>
            ) : (
              <div className="flex flex-wrap items-start gap-4">
                <section className="w-64 rounded border border-parchment/15 bg-ink/30 p-3 text-sm">
                  <p className="text-[12px] uppercase tracking-wide text-parchment/55">Starting point <span className="normal-case tracking-normal text-parchment/35">(Starts from)</span></p>
                  {isPremise(rule) ? (
                    <div className="mt-2 rounded border-2 border-dashed border-sky-400/50 px-2 py-1.5">
                      <p className="font-semibold text-sky-100">Story opening</p>
                      <p className="text-[12px] text-parchment/65">
                        A story opening isn&apos;t offered on a card. It&apos;s where &ldquo;Roll a world&rdquo; starts, on an
                        empty board. Its first role{rule.roles[0] ? <> (<b>[{rule.roles[0].name}]</b>)</> : null} becomes the main villain,
                        and the main quest is to defeat it.
                      </p>
                      {rule.roles.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span className="text-[12px] text-parchment/65">Make it an Idea again, starting from:</span>
                          {rule.roles.map((r) => (
                            <button key={r.name} className={small} title={`Offer this rule on a card that can play [${r.name}]`}
                              onClick={() => edit((x) => ({ ...x, starts_from: r.name }))}>[{r.name}]</button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : startRole ? (
                    <div className="mt-2 rounded border-2 px-2 py-1.5" style={{ borderColor: "#c8553d", background: styleOf(startRole.kinds).fill }}>
                      <p className="font-semibold text-parchment">[{startRole.name}]</p>
                      <p className="text-[12px] text-parchment/65">a card that is a {startRole.kinds.join(" or ") || "—"}</p>
                    </div>
                  ) : (
                    <p className="mt-2 text-ember">Pick a starting point (click a card, then “Make this the starting point”).</p>
                  )}
                  {!isPremise(rule) && (
                    <button className={`${small} mt-2`}
                      title="A story opening isn't offered on a card: it's where a rolled world starts. Its first role becomes the main villain."
                      onClick={() => edit((r) => ({ ...r, starts_from: "" }))}>Use as a story opening</button>
                  )}
                  <p className="mt-3 text-[12px] text-parchment/60">When to use <span className="text-parchment/35">(Fits when)</span></p>
                  <ul className="mt-1 space-y-1">
                    {rule.fits_when.map((c, i) => (
                      <li key={i} className="flex items-center gap-1 rounded bg-parchment/10 px-2 py-0.5 text-parchment/90">
                        <span className="flex-1">{c.arg ? `${c.check} “${c.arg}”` : c.check}</span>
                        <button className="text-parchment/50 hover:text-ember" title="Remove this condition"
                          onClick={() => edit((r) => ({ ...r, fits_when: r.fits_when.filter((_, j) => j !== i) }))}>×</button>
                      </li>
                    ))}
                    {!rule.fits_when.length && <li className="text-parchment/50">(no conditions — any card of that kind)</li>}
                  </ul>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <select className={`${input} py-0.5 text-[12px]`} value={newCheck.check} onChange={(e) => setNewCheck({ check: e.target.value, arg: "" })}>
                      {Object.keys(RULE_CHECKS).map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    {RULE_CHECKS[newCheck.check] && (
                      <input className={`${input} w-24 py-0.5 text-[12px]`} list="rule-relations" placeholder="relation" value={newCheck.arg}
                        onChange={(e) => setNewCheck({ ...newCheck, arg: e.target.value })} />
                    )}
                    <button className={small} disabled={RULE_CHECKS[newCheck.check] && !newCheck.arg.trim()}
                      onClick={() => edit((r) => ({ ...r, fits_when: [...r.fits_when, RULE_CHECKS[newCheck.check] ? { check: newCheck.check, arg: newCheck.arg.trim().toLowerCase() } : { check: newCheck.check }] }))}>
                      Add condition
                    </button>
                  </div>
                </section>

                <section className="min-w-[340px] flex-1 basis-[440px] rounded border border-parchment/15 bg-ink/30 p-3 text-sm">
                  <p className="text-[12px] uppercase tracking-wide text-parchment/55">Cast and connections <span className="normal-case tracking-normal text-parchment/35">(Adds)</span></p>
                  <p className="text-[12px] text-parchment/50">Red: the starting point, an existing card. Dashed: new cards, or existing ones the writer picks. Click a card to edit it.</p>
                  <AddsBoard rule={rule} selected={role} onSelect={setRole} />
                  {rule.adds.some((a) => "set" in a) && (
                    <p className="text-[12px] text-parchment/70">Also sets: {rule.adds.flatMap((a) => ("set" in a ? [a.set] : [])).join(", ")}</p>
                  )}
                </section>

                <aside className="w-72 space-y-3 rounded border border-parchment/15 bg-ink/40 p-3 text-sm">
                  {sel ? (
                    <div className="space-y-2">
                      <p className="font-semibold text-parchment">Role [{sel.name}]</p>
                      <input key={sel.name} className={`${input} w-full`} defaultValue={sel.name}
                        onBlur={(e) => { const to = e.target.value; edit((r) => renameRole(r, sel.name, to)); setRole(to.trim().toLowerCase() || sel.name); }}
                        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
                      <div className="flex flex-wrap gap-1">
                        {RULE_ROLE_KINDS.map((k) => {
                          const on = sel.kinds.includes(k);
                          return (
                            <button key={k} className={`${small} ${on ? "bg-parchment/20" : "opacity-60"}`}
                              onClick={() => edit((r) => ({ ...r, roles: r.roles.map((x) => (x.name === sel.name ? { ...x, kinds: on ? x.kinds.filter((y) => y !== k) : [...x.kinds, k] } : x)) }))}>
                              {k}
                            </button>
                          );
                        })}
                      </div>
                      <input className={`${input} w-full`} placeholder="Question for the form, e.g. What did they take?" value={rule.prompts[sel.name] ?? ""}
                        onChange={(e) => edit((r) => {
                          const prompts = { ...r.prompts };
                          if (e.target.value.trim()) prompts[sel.name] = e.target.value; else delete prompts[sel.name];
                          return { ...r, prompts };
                        })} />
                      <div className="flex gap-1.5">
                        <button className={small} disabled={rule.starts_from === sel.name} onClick={() => edit((r) => ({ ...r, starts_from: sel.name }))}>Make this the starting point</button>
                        <button className={`${small} hover:text-ember`} onClick={() => { edit((r) => removeRole(r, sel.name)); setRole(null); }}>Remove role</button>
                      </div>
                      <p className="pt-1 text-[12px] text-parchment/60">Strings on it:</p>
                      <ul className="space-y-0.5">
                        {rule.adds.map((a, i) => ("rel" in a && (a.from === sel.name || a.to === sel.name) ? (
                          <li key={i} className="flex gap-1 text-parchment/85">
                            <span className="flex-1">[{a.from}] {a.rel} [{a.to}]</span>
                            <button className="text-parchment/50 hover:text-ember" onClick={() => edit((r) => ({ ...r, adds: r.adds.filter((_, j) => j !== i) }))}>×</button>
                          </li>
                        ) : null))}
                      </ul>
                    </div>
                  ) : (
                    <p className="text-parchment/60">Click a card under Cast and connections to edit its role.</p>
                  )}

                  <div className="space-y-1.5 border-t border-parchment/10 pt-3">
                    <p className="font-semibold text-parchment">Add a string</p>
                    <div className="flex gap-1">
                      <select className={`${input} min-w-0 flex-1 py-0.5 text-[12px]`} value={newAdd.from} onChange={(e) => setNewAdd({ ...newAdd, from: e.target.value })}>
                        <option value="">from…</option>
                        {roleNames.map((n) => <option key={n} value={n}>[{n}]</option>)}
                      </select>
                      <select className={`${input} min-w-0 flex-1 py-0.5 text-[12px]`} value={newAdd.to} onChange={(e) => setNewAdd({ ...newAdd, to: e.target.value })}>
                        <option value="">to…</option>
                        {roleNames.map((n) => <option key={n} value={n}>[{n}]</option>)}
                      </select>
                    </div>
                    <div className="flex gap-1">
                      <input className={`${input} min-w-0 flex-1 py-0.5 text-[12px]`} list="rule-relations" placeholder="relation, e.g. stole" value={newAdd.rel}
                        onChange={(e) => setNewAdd({ ...newAdd, rel: e.target.value })} />
                      <button className={small} disabled={!newAdd.from || !newAdd.to || newAdd.from === newAdd.to || !newAdd.rel.trim()}
                        onClick={() => { edit((r) => ({ ...r, adds: [...r.adds, { from: newAdd.from, rel: newAdd.rel.trim().toLowerCase(), to: newAdd.to }] })); setNewAdd({ from: "", rel: "", to: "" }); }}>
                        Add
                      </button>
                    </div>
                    {RULE_SETS.map((s) => {
                      const on = rule.adds.some((a) => "set" in a && a.set === s);
                      return (
                        <label key={s} className="flex items-center gap-1.5 text-[12px] text-parchment/75">
                          <input type="checkbox" checked={on}
                            onChange={() => edit((r) => ({ ...r, adds: on ? r.adds.filter((a) => !("set" in a && a.set === s)) : [...r.adds, { set: s }] }))} />
                          Also set the quest giver&apos;s {s}
                        </label>
                      );
                    })}
                  </div>

                  <div className="space-y-1.5 border-t border-parchment/10 pt-3">
                    <p className="font-semibold text-parchment">Add a role</p>
                    <div className="flex gap-1">
                      <input className={`${input} min-w-0 flex-1 py-0.5 text-[12px]`} placeholder="name, e.g. witness" value={newRole.name}
                        onChange={(e) => setNewRole({ ...newRole, name: e.target.value })} />
                      <select className={`${input} py-0.5 text-[12px]`} value={newRole.kind} onChange={(e) => setNewRole({ ...newRole, kind: e.target.value })}>
                        {RULE_ROLE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                      </select>
                      <button className={small}
                        disabled={!newRole.name.trim() || roleNames.includes(newRole.name.trim().toLowerCase()) || newRole.name.includes(":") || newRole.name.includes(";")}
                        onClick={() => {
                          const name = newRole.name.trim().toLowerCase().replace(/\s+/g, " ");
                          edit((r) => ({ ...r, roles: [...r.roles, { name, kinds: [newRole.kind] }], starts_from: r.starts_from || name }));
                          setRole(name);
                          setNewRole({ name: "", kind: newRole.kind });
                        }}>Add</button>
                    </div>
                  </div>
                </aside>
              </div>
            )}

            {rule && !isPremise(rule) && <PayoffPanel rule={rule} edit={edit} />}
            {rule && isPremise(rule) && <OpeningsPanel rule={rule} edit={edit} />}

            {(parsed?.warnings.length || problems.length) ? (
              <div className="rounded border border-amber-500/40 bg-amber-900/20 p-3 text-sm">
                <ul className="list-disc pl-5 text-parchment/85">
                  {parsed?.warnings.map((w, i) => <li key={`w${i}`}>{w}</li>)}
                  {problems.map((w, i) => <li key={`p${i}`}>{w}</li>)}
                </ul>
              </div>
            ) : rule ? (
              <p className="rounded border border-emerald-500/30 bg-emerald-900/15 px-3 py-1.5 text-sm text-emerald-200">
                No problems found.
              </p>
            ) : null}

            {rule && isPremise(rule) && (
              <div className="rounded border border-sky-400/25 bg-sky-950/20 p-3 text-sm text-parchment/80">
                A story opening isn&apos;t offered as an Idea; it&apos;s used when rolling a world. To change which role is the villain,
                move it to the front of Roles.
              </div>
            )}
            {rule && graphData && !isPremise(rule) && (
              <div className="rounded border border-emerald-400/25 bg-emerald-950/20 p-3 text-sm">
                <p className="font-semibold text-emerald-200">Fits on {moduleId}&apos;s board: {fits.length} card(s)</p>
                {fits.length ? (
                  <p className="mt-1 text-parchment/80">
                    {fits.map((f, i) => (
                      <span key={f.id}>{i ? ", " : ""}{f.label}{f.closesHole ? " ★" : ""}</span>
                    ))}
                  </p>
                ) : (
                  <p className="mt-1 text-parchment/60">Nothing here fits it yet. The Story Board offers it as an Idea on any card that does.</p>
                )}
                {fits.some((f) => f.closesHole) && <p className="mt-1 text-[12px] text-parchment/55">★ would close a story hole.</p>}
              </div>
            )}

            <details open className="rounded border border-parchment/15 bg-ink/30 p-3 text-sm">
              <summary className="cursor-pointer font-semibold text-parchment">Text view</summary>
              <p className="mt-1 text-[12px] text-parchment/55">
                The situation as text. Lists are separated by semicolons. Edit here or on the boards.
              </p>
              <div className="mt-2 grid grid-cols-[8rem_1fr] items-start gap-x-3 gap-y-1.5">
                {SHEET_COLUMNS.map((c) => (
                  <label key={c} className="contents">
                    <span className="pt-1 text-parchment/65">{c}{FRIENDLY[c] && <span className="block text-[11px] text-parchment/40">{FRIENDLY[c]}</span>}</span>
                    {LONG.includes(c) ? (
                      <textarea rows={c === "Adds" || c === "Roles" ? 3 : 2} className={`${input} w-full font-mono text-[12px]`} value={row[c] ?? ""}
                        onChange={(e) => setRow({ ...row, [c]: e.target.value })} />
                    ) : (
                      <input className={`${input} w-full font-mono text-[12px]`} value={row[c] ?? ""} onChange={(e) => setRow({ ...row, [c]: e.target.value })} />
                    )}
                  </label>
                ))}
              </div>
            </details>
          </div>
        )}
      </div>
    </div>
  );
}
