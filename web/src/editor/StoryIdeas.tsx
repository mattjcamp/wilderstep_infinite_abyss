"use client";

/**
 * Story Board → Ideas: the story patterns that fit the selected card
 * (src/story/ideas.ts), and the short form that fills a pattern's
 * other roles before anything is added. Holds no data of its own —
 * the board writes the plan (drafts + story.json).
 */

import { useEffect, useMemo, useState } from "react";
import type { StoryGraph, StoryInput, StoryNode } from "@/story/derive";
import { fillShape, ideasFor, planIdea, roleTokens, type IdeaPlan, type RoleChoice, type StoryIdea, type StoryPattern } from "@/story/ideas";
import { fillFragment, bindingsFor } from "@/fragments/fill";
import type { Fragment } from "@/fragments/types";

const input = "rounded border border-parchment/20 bg-ink/60 px-2 py-1 text-parchment placeholder:text-parchment/40";
const btn = "rounded border border-parchment/30 px-2 py-1 text-parchment hover:bg-ink/60 disabled:opacity-40";

/** The fragment field a pattern's "type" matches, per fragment kind. */
const TYPE_FIELD: Record<string, Array<keyof Fragment>> = {
  history: ["event_type"],
  lore: ["lore_type", "ties_to"],
  dialog: ["line_type"],
  npc: ["role"],
  place: ["place_type"],
  plot: ["title"],
  twist: ["title"],
  name: ["name_kind"],
};

/** Up to `max` filled fragment lines for one pattern fragment entry. */
function seeds(entry: StoryPattern["fragments"][number], fragments: Fragment[], tokens: Record<string, string>, speaker: string | undefined, max = 3): string[] {
  const want = (entry.type ?? "").toLowerCase();
  const pool = fragments
    .filter((f) => f.kind === entry.kind && (f.status ?? "") !== "Cut")
    .filter((f) => !want || (TYPE_FIELD[entry.kind] ?? []).some((k) => String(f[k] ?? "").toLowerCase() === want))
    .sort((a, b) => Number(b.status === "Ready") - Number(a.status === "Ready"));
  const bindings = bindingsFor({ tokens, ...(speaker ? { npc: { name: speaker } } : {}) });
  const out: string[] = [];
  for (const f of pool) {
    const r = fillFragment(f.text, bindings);
    if (r.ok && !out.includes(r.text)) out.push(r.text);
    if (out.length >= max) break;
  }
  return out;
}

interface FormState {
  idea: StoryIdea;
  /** role → "" (leave empty) | "new" | a card id */
  pick: Record<string, string>;
  names: Record<string, string>;
  text: Record<string, string>;
}

export function StoryIdeas({
  sel,
  graph,
  taken,
  data,
  patterns,
  fragments,
  tokens,
  busy,
  onUse,
  openIdea,
}: {
  sel: StoryNode;
  graph: StoryGraph;
  /** Card ids in use beyond `graph`. */
  taken?: string[];
  data: StoryInput;
  patterns: StoryPattern[];
  fragments: Fragment[];
  tokens: Record<string, string>;
  busy: boolean;
  onUse: (plan: IdeaPlan, idea: StoryIdea) => void;
  /** A suggestion to open straight away, with its roles filled in. */
  openIdea?: StoryIdea;
}) {
  const ideas = useMemo(() => ideasFor(sel.id, patterns, graph, data), [sel.id, patterns, graph, data]);
  const [form, setForm] = useState<FormState | null>(null);
  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  // A suggestion picked on the board opens its form straight away,
  // with the roles the board filled in.
  useEffect(() => {
    if (!openIdea) return;
    const pick: Record<string, string> = {};
    for (const r of openIdea.pattern.roles) if (r.name !== openIdea.pattern.starts_from) pick[r.name] = openIdea.prefill[r.name] ?? "new";
    setForm({ idea: openIdea, pick, names: {}, text: {} });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!patterns.length) {
    return <p className="text-[12px] text-parchment/55">No Story Situations yet — make some in Story Situations.</p>;
  }

  const open = (idea: StoryIdea) => {
    const pick: Record<string, string> = {};
    for (const r of idea.pattern.roles) if (r.name !== idea.pattern.starts_from) pick[r.name] = idea.prefill[r.name] ?? "new";
    setForm({ idea, pick, names: {}, text: {} });
  };

  if (!form) {
    if (!ideas.length) return <p className="text-[12px] text-parchment/55">No pattern fits this card yet.</p>;
    return (
      <ul className="space-y-2">
        {ideas.map((idea) => {
          const names: Record<string, string> = { [idea.pattern.starts_from]: sel.label };
          for (const [role, id] of Object.entries(idea.prefill)) names[role] = nodeById.get(id)?.label ?? id;
          return (
            <li key={idea.pattern.id} className="rounded border border-emerald-300/25 bg-emerald-950/20 p-2">
              <p className="font-semibold text-emerald-100">{idea.pattern.name}</p>
              <p className="text-[12px] text-parchment/80">{fillShape(idea.pattern.shape, names)}</p>
              {idea.closes.length > 0 && (
                <p className="mt-1 text-[11px] text-amber-200/90">Closes a hole: {idea.closes[0]}</p>
              )}
              <button className={`${btn} mt-1.5 text-[12px]`} onClick={() => open(idea)}>Use this idea…</button>
            </li>
          );
        })}
      </ul>
    );
  }

  // ── The short form ────────────────────────────────────────────────
  const { idea } = form;
  const p = idea.pattern;
  const roleNames: Record<string, string> = { [p.starts_from]: sel.label };
  for (const r of p.roles) {
    if (r.name === p.starts_from) continue;
    const pick = form.pick[r.name];
    roleNames[r.name] = pick && pick !== "new" ? nodeById.get(pick)?.label ?? pick : form.names[r.name]?.trim() || `[${r.name}]`;
  }
  const toks = roleTokens(p, roleNames, tokens);
  const speakerRole = p.roles.find((r) => r.name === p.starts_from && r.kinds.includes("person"));
  const lockedLine = p.adds.some((a) => "set" in a && a.set === "locked line");
  const isNew = (role: string) => form.pick[role] === "new";
  /** Where a fragment entry's seeds go: the locked line when the pattern
   *  sets one, else its role's text if that role is new (else shown to
   *  copy). */
  const seedTarget = (role: string) => (lockedLine ? "locked line" : isNew(role) ? role : null);
  const set = (patch: Partial<FormState>) => setForm({ ...form, ...patch });

  const submit = () => {
    const roles: Record<string, RoleChoice> = {};
    for (const r of p.roles) {
      if (r.name === p.starts_from) continue;
      const pick = form.pick[r.name];
      roles[r.name] = pick && pick !== "new" ? { card: pick } : { name: form.names[r.name] ?? "" };
    }
    onUse(planIdea(idea, { roles, text: form.text }, graph, data, taken), idea);
    setForm(null);
  };

  return (
    <div className="space-y-3 rounded border border-emerald-300/30 bg-emerald-950/20 p-2">
      <div>
        <p className="font-semibold text-emerald-100">{p.name}</p>
        <p className="text-[12px] text-parchment/80">{fillShape(p.shape, roleNames)}</p>
      </div>
      {p.roles
        .filter((r) => r.name !== p.starts_from)
        .map((r) => {
          const options = graph.nodes
            .filter((n) => r.kinds.includes(n.kind) && n.id !== idea.anchor)
            .sort((a, b) => a.label.localeCompare(b.label));
          const fragEntries = p.fragments.filter((f) => f.role === r.name);
          const textable = isNew(r.name);
          return (
            <div key={r.name} className="space-y-1">
              <p className="text-[12px] text-parchment/75">
                <b className="text-parchment">{r.name}</b> <span className="text-parchment/50">({r.kinds.join(", ")})</span>
                {p.prompts[r.name] && <span className="block text-parchment/60">{p.prompts[r.name]}</span>}
              </p>
              <select className={`${input} w-full`} value={form.pick[r.name] ?? "new"}
                onChange={(e) => set({ pick: { ...form.pick, [r.name]: e.target.value } })}>
                <option value="new">New…</option>
                {options.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
              </select>
              {textable && (
                <>
                  <input className={`${input} w-full`} placeholder={`Name (empty = "[${r.name}]" to rename later)`}
                    value={form.names[r.name] ?? ""} onChange={(e) => set({ names: { ...form.names, [r.name]: e.target.value } })} />
                  <textarea className={`${input} w-full`} rows={2} placeholder="Starting text (optional)"
                    value={form.text[r.name] ?? ""} onChange={(e) => set({ text: { ...form.text, [r.name]: e.target.value } })} />
                </>
              )}
              {fragEntries.flatMap((f) => {
                const target = seedTarget(r.name);
                const lines = seeds(f, fragments, toks, speakerRole ? sel.label : undefined);
                if (!lines.length) return [];
                return [
                  <div key={`${f.kind}${f.type ?? ""}`} className="text-[12px]">
                    <p className="text-parchment/50">From your fragments ({f.kind}{f.type ? ` · ${f.type}` : ""}):</p>
                    <ul className="mt-0.5 space-y-1">
                      {lines.map((line) => (
                        <li key={line}>
                          {target ? (
                            <button className="text-left text-sky-100/90 hover:underline" title={`Use as the ${target}'s text`}
                              onClick={() => set({ text: { ...form.text, [target]: line } })}>&ldquo;{line}&rdquo;</button>
                          ) : (
                            <span className="text-parchment/70">&ldquo;{line}&rdquo;</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>,
                ];
              })}
            </div>
          );
        })}
      {lockedLine && (
        <div className="space-y-1">
          <p className="text-[12px] text-parchment/75">
            <b className="text-parchment">locked line</b>
            {p.prompts["locked line"] && <span className="block text-parchment/60">{p.prompts["locked line"]}</span>}
          </p>
          <textarea className={`${input} w-full`} rows={2} value={form.text["locked line"] ?? ""}
            onChange={(e) => set({ text: { ...form.text, "locked line": e.target.value } })} />
        </div>
      )}
      {p.fragments
        .filter((f) => f.role === p.starts_from)
        .flatMap((f) => {
          const lines = seeds(f, fragments, toks, speakerRole ? sel.label : undefined);
          const target = lockedLine ? "locked line" : null;
          if (!lines.length) return [];
          return [
            <div key="anchor-seeds" className="text-[12px]">
              <p className="text-parchment/50">Lines {sel.label} could say ({f.kind}{f.type ? ` · ${f.type}` : ""}){target ? "" : " — copy into their dialog"}:</p>
              <ul className="mt-0.5 space-y-1">
                {lines.map((line) => (
                  <li key={line}>
                    {target ? (
                      <button className="text-left text-sky-100/90 hover:underline" onClick={() => set({ text: { ...form.text, [target]: line } })}>&ldquo;{line}&rdquo;</button>
                    ) : (
                      <span className="select-all text-parchment/70">&ldquo;{line}&rdquo;</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>,
          ];
        })}
      <p className="text-[11px] text-parchment/55">
        New quests and lore become real records in this module&apos;s drafts (publish them from Quests and Lore);
        everything else new becomes a gold card.
      </p>
      <div className="flex gap-2">
        <button className={btn} disabled={busy} onClick={submit}>Add to the story</button>
        <button className={`${btn} text-parchment/60`} onClick={() => setForm(null)}>Cancel</button>
      </div>
    </div>
  );

}
