"use client";

/**
 * Fragment Preview — DM Mode page for the fragment library
 * (fragments.json, imported from the Fragment Library spreadsheet).
 * Each line shows five random fills using this module's token values
 * (settings.fragments.tokens) and samples for the rest, so awkward
 * lines show up before they reach players. Lines are flagged when they
 * use an unknown token, or a module token this module doesn't set
 * (play skips those lines rather than showing a raw {token}).
 */

import { useEffect, useMemo, useState } from "react";
import { mulberry32 } from "@/battle/rng";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { hashSeed } from "@/fragments/chatter";
import { tokenProblems, MODULE_TOKENS } from "@/fragments/fill";
import { previewFills, unsetModuleTokens } from "@/fragments/preview";
import { DEFAULT_FRAGMENT_SETTINGS, type FragmentSettings } from "@/fragments/settings";
import {
  FRAGMENT_KINDS,
  FRAGMENT_KIND_LABELS,
  FRAGMENT_STATUSES,
  normalizeFragments,
  type Fragment,
  type FragmentKind,
} from "@/fragments/types";

const STATUS_STYLE: Record<string, string> = {
  Ready: "bg-emerald-700/50 text-parchment",
  Draft: "bg-parchment/15 text-parchment/80",
  "Needs edit": "bg-amber-700/50 text-parchment",
};

function Pill({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-[12px] ${className || "bg-ink/60 text-parchment/75"}`}>
      {children}
    </span>
  );
}

function extraDetails(f: Fragment): string[] {
  const parts = [
    f.title,
    f.line_type,
    f.speaker_role && f.speaker_role !== "Any" ? `Speaker: ${f.speaker_role}` : "",
    f.mood,
    f.event_type,
    f.role,
    f.lore_type,
    f.place_type,
    f.map_style,
    f.name_kind,
    f.culture,
    f.tone,
  ];
  return parts.filter((p): p is string => !!p);
}

export function FragmentPreview({ moduleId }: { moduleId: string }) {
  const [fragments, setFragments] = useState<Fragment[] | null>(null);
  const [settings, setSettings] = useState<FragmentSettings>(DEFAULT_FRAGMENT_SETTINGS);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<FragmentKind>("dialog");
  const [theme, setTheme] = useState("all");
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [roll, setRoll] = useState(1);

  useEffect(() => {
    let cancelled = false;
    const src = getEditorModuleSource();
    Promise.all([
      src.loadModel(moduleId, "fragments").catch(() => null),
      src.resolveModuleFragmentSettings(moduleId).catch(() => DEFAULT_FRAGMENT_SETTINGS),
    ])
      .then(([doc, s]) => {
        if (cancelled) return;
        setFragments(normalizeFragments((doc as { fragments?: unknown } | null)?.fragments));
        setSettings(s);
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [moduleId]);

  const themes = useMemo(
    () => Array.from(new Set((fragments ?? []).map((f) => f.theme || "Any"))).sort(),
    [fragments],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (fragments ?? []).filter(
      (f) =>
        f.kind === kind &&
        (theme === "all" || (f.theme || "Any") === theme) &&
        (status === "all" || (f.status || "Draft") === status) &&
        (!q || [f.id, f.text, f.title, f.writer].some((v) => v?.toLowerCase().includes(q))),
    );
  }, [fragments, kind, theme, status, query]);

  if (error) return <p className="p-4 text-ember">Failed to load fragments: {error}</p>;
  if (!fragments) return <p className="p-4 text-parchment/80">Loading fragments…</p>;

  const counts = Object.fromEntries(
    FRAGMENT_KINDS.map((k) => [k, fragments.filter((f) => f.kind === k).length]),
  ) as Record<FragmentKind, number>;
  const setTokens = MODULE_TOKENS.filter((t) => settings.tokens[t]);

  return (
    <div className="p-4">
      <header>
        <h1 className="font-display text-3xl text-parchment">Fragment Preview</h1>
        <p className="mt-1 max-w-3xl text-sm text-parchment/80">
          {fragments.length} fragments from the Fragment Library spreadsheet
          (<code className="text-parchment/80">fragments.json</code>, imported with{" "}
          <code className="text-parchment/80">npm run import-fragments</code>). Each line shows five
          random fills. Play only uses <b>Ready</b> lines.
        </p>
      </header>

      <section className="mt-3 rounded border border-parchment/10 bg-ink/30 px-3 py-2 text-sm text-parchment/80">
        <div>
          <span className="text-parchment">Module themes:</span>{" "}
          {settings.themes.length ? settings.themes.join(", ") : <i>none set</i>}
          <span className="ml-4 text-parchment">Chatter lines per NPC:</span>{" "}
          {settings.chatterLines || <i>off</i>}
        </div>
        <div className="mt-1">
          <span className="text-parchment">Token values:</span>{" "}
          {setTokens.length
            ? setTokens.map((t) => `{${t}} = ${settings.tokens[t]}`).join(" · ")
            : <i>none set</i>}
        </div>
        <div className="mt-1 text-[13px] text-parchment/60">
          Set these under <code>settings.fragments</code> in module.json. Tokens shown in{" "}
          <span className="text-amber-300">amber</span> below are samples because this module doesn&apos;t set them.
        </div>
      </section>

      <div className="mt-4 flex flex-wrap gap-1">
        {FRAGMENT_KINDS.map((k) => (
          <button
            key={k}
            onClick={() => setKind(k)}
            className={`rounded px-2 py-1 text-sm ${
              k === kind ? "bg-ember/70 text-parchment" : "bg-ink/40 text-parchment/75 hover:bg-ink/60"
            }`}
          >
            {FRAGMENT_KIND_LABELS[k]} <span className="text-parchment/60">{counts[k]}</span>
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <select value={theme} onChange={(e) => setTheme(e.target.value)}
          className="rounded border border-parchment/20 bg-ink/40 px-2 py-1 text-parchment">
          <option value="all">All themes</option>
          {themes.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}
          className="rounded border border-parchment/20 bg-ink/40 px-2 py-1 text-parchment">
          <option value="all">Any status</option>
          {FRAGMENT_STATUSES.filter((s) => s !== "Cut").map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search text, ID, writer"
          className="rounded border border-parchment/20 bg-ink/40 px-2 py-1 text-parchment placeholder:text-parchment/50" />
        <button onClick={() => setRoll((r) => r + 1)}
          className="rounded border border-parchment/30 px-2 py-1 text-parchment hover:bg-ink/60">
          Reroll fills
        </button>
        <span className="text-parchment/60">{shown.length} shown</span>
      </div>

      {shown.length === 0 ? (
        <p className="mt-6 text-sm text-parchment/70">No fragments match.</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {shown.map((f) => {
            const rng = mulberry32(hashSeed(`${f.id}:${roll}`));
            const fills = f.kind === "name" ? [] : previewFills(f, fragments, settings.tokens, rng);
            const problems = tokenProblems(f.text);
            const unset = unsetModuleTokens(f, settings.tokens);
            return (
              <li key={f.id} className="rounded border border-parchment/10 bg-ink/40 p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[12px] text-parchment/60">{f.id}</span>
                  <Pill className={STATUS_STYLE[f.status ?? "Draft"]}>{f.status ?? "Draft"}</Pill>
                  <Pill>{f.theme || "Any"}</Pill>
                  {extraDetails(f).map((d) => <Pill key={d}>{d}</Pill>)}
                  {f.writer && <span className="ml-auto text-[12px] text-parchment/55">{f.writer}</span>}
                </div>
                <p className="mt-1.5 text-parchment">{f.text}</p>
                {problems.length > 0 && (
                  <p className="mt-1 text-[13px] text-ember">
                    Unknown token {problems.join(", ")} — fix the spelling or add it to the Tokens tab.
                  </p>
                )}
                {unset.length > 0 && problems.length === 0 && (
                  <p className="mt-1 text-[13px] text-amber-300">
                    Play skips this line in this module until {unset.map((t) => `{${t}}`).join(", ")}{" "}
                    {unset.length === 1 ? "is" : "are"} set.
                  </p>
                )}
                {fills.length > 0 && (
                  <ol className="mt-2 space-y-0.5 border-l border-parchment/15 pl-3 text-sm text-parchment/80">
                    {fills.map((fill, i) => (
                      <li key={i}>
                        {fill.text}
                        {fill.sampled.length > 0 && (
                          <span className="ml-2 text-[12px] text-amber-300/80">
                            sample {fill.sampled.map((t) => `{${t}}`).join(" ")}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
                {(f.leaves_behind || f.beats || f.changes || f.motive || f.secret) && (
                  <dl className="mt-2 grid grid-cols-[auto,1fr] gap-x-3 text-[13px] text-parchment/65">
                    {f.leaves_behind && (<><dt>Leaves behind</dt><dd>{f.leaves_behind}</dd></>)}
                    {f.beats && (<><dt>Beats</dt><dd>{f.beats}</dd></>)}
                    {f.changes && (<><dt>Changes</dt><dd>{f.changes}</dd></>)}
                    {f.fires_when && (<><dt>Fires when</dt><dd>{f.fires_when}</dd></>)}
                    {f.motive && (<><dt>Motive</dt><dd>{f.motive}</dd></>)}
                    {f.secret && (<><dt>Secret</dt><dd>{f.secret}</dd></>)}
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
