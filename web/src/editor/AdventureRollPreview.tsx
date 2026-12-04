"use client";

/**
 * Adventure Roll — DM Mode page that rolls a whole adventure outline
 * from the fragment library (see src/fragments/roll.ts), so fragments
 * can be judged in context while they're written. Shows the gaps for
 * each roll and, on demand, gap rates and unused fragments across many
 * rolls: the writing to-do list.
 */

import { useEffect, useMemo, useState } from "react";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { DEFAULT_FRAGMENT_SETTINGS, type FragmentSettings } from "@/fragments/settings";
import {
  libraryThemes,
  rollAdventure,
  rollCoverage,
  rollToText,
  type Coverage,
  type RolledPiece,
} from "@/fragments/roll";
import { FRAGMENT_KIND_LABELS, normalizeFragments, type Fragment } from "@/fragments/types";

const SLOT_LABELS: Record<string, string> = {
  history: "History event",
  plot: "Plot shape",
  townsfolk: "NPCs (different roles)",
  twist: "Twist that fits",
  lore: "Lore tied to the history",
  "place.town": "Town description",
  "place.road": "Road description",
  "place.room": "Dungeon rooms",
  rumors: "Rumors",
  tokens: "Lines that couldn't fill",
};

const LINK_STYLE: Record<string, string> = {
  linked: "bg-emerald-700/50 text-parchment",
  loose: "bg-amber-700/50 text-parchment",
  unchecked: "bg-amber-700/50 text-parchment",
};
const LINK_HELP: Record<string, string> = {
  linked: "Connected to the rest of this roll",
  loose: "Fits the theme, but isn't tied to this roll's history",
  unchecked: "Its \"Can fire when\" names no plot or event the roll can check",
};

const randomSeed = () => Math.random().toString(36).slice(2, 7);

function Pill({ children, className = "", title }: { children: React.ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={`rounded px-1.5 py-0.5 text-[12px] ${className || "bg-ink/60 text-parchment/75"}`}>
      {children}
    </span>
  );
}

function Piece({ p, label }: { p: RolledPiece; label?: string }) {
  return (
    <div className="rounded border border-parchment/10 bg-ink/40 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {label && <span className="text-[13px] font-semibold text-parchment/85">{label}</span>}
        <span className="font-mono text-[12px] text-parchment/55">{p.fragment.id}</span>
        <Pill>{p.fragment.status ?? "Draft"}</Pill>
        {p.link && (
          <Pill className={LINK_STYLE[p.link]} title={LINK_HELP[p.link]}>
            {p.link}
          </Pill>
        )}
        {p.fragment.writer && <span className="ml-auto text-[12px] text-parchment/50">{p.fragment.writer}</span>}
      </div>
      {p.text !== null ? (
        <p className="mt-1.5 text-parchment">{p.text}</p>
      ) : (
        <p className="mt-1.5 text-ember">
          Couldn&apos;t fill: <span className="text-parchment/70">{p.fragment.text}</span>
        </p>
      )}
      {p.details.length > 0 && (
        <dl className="mt-1.5 grid grid-cols-[auto,1fr] gap-x-3 text-[13px] text-parchment/65">
          {p.details.map((d) => (
            <div key={d.label} className="contents">
              <dt>{d.label}</dt>
              <dd>{d.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-5">
      <h2 className="font-display text-xl text-parchment">{title}</h2>
      <div className="mt-2 space-y-2">{children}</div>
    </section>
  );
}

export function AdventureRollPreview({ moduleId }: { moduleId: string }) {
  const [fragments, setFragments] = useState<Fragment[] | null>(null);
  const [settings, setSettings] = useState<FragmentSettings>(DEFAULT_FRAGMENT_SETTINGS);
  const [error, setError] = useState<string | null>(null);
  const [seed, setSeed] = useState(randomSeed);
  const [themeChoice, setThemeChoice] = useState("module");
  const [readyOnly, setReadyOnly] = useState(false);
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [copied, setCopied] = useState(false);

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

  const themes = useMemo(() => libraryThemes(fragments ?? []), [fragments]);
  const opts = useMemo(() => {
    const chosen =
      themeChoice === "module" ? settings.themes : themeChoice === "auto" ? [] : [themeChoice];
    return {
      fragments: fragments ?? [],
      themes: chosen,
      moduleTokens: settings.tokens,
      statuses: readyOnly ? ["Ready"] : undefined,
    };
  }, [fragments, settings, themeChoice, readyOnly]);

  const roll = useMemo(() => (fragments ? rollAdventure({ ...opts, seed }) : null), [opts, seed, fragments]);

  // Coverage is stale once the options change.
  useEffect(() => setCoverage(null), [opts]);

  if (error) return <p className="p-4 text-ember">Failed to load fragments: {error}</p>;
  if (!fragments || !roll) return <p className="p-4 text-parchment/80">Loading fragments…</p>;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(rollToText(roll));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked; nothing to do */
    }
  };

  const select = "rounded border border-parchment/20 bg-ink/40 px-2 py-1 text-parchment";
  const button = "rounded border border-parchment/30 px-2 py-1 text-parchment hover:bg-ink/60";

  return (
    <div className="max-w-4xl p-4">
      <header>
        <h1 className="font-display text-3xl text-parchment">Adventure Roll</h1>
        <p className="mt-1 text-sm text-parchment/80">
          Rolls one adventure outline from the fragment library: a history, a hook, townsfolk, a twist,
          lore, places and rumors, with every token bound once for the whole roll. It&apos;s a text
          dry run of the module generator — no maps or fights. <b>Gaps</b> are what to write next.
        </p>
      </header>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <button onClick={() => setSeed(randomSeed())} className="rounded bg-ember/70 px-3 py-1 text-parchment hover:bg-ember/90">
          Roll
        </button>
        <label className="flex items-center gap-1 text-parchment/75">
          Seed
          <input value={seed} onChange={(e) => setSeed(e.target.value)} className={`${select} w-24 font-mono`} />
        </label>
        <select value={themeChoice} onChange={(e) => setThemeChoice(e.target.value)} className={select}>
          <option value="module">
            {settings.themes.length ? `Module themes (${settings.themes.join(", ")})` : "Module themes (none set — one per roll)"}
          </option>
          <option value="auto">One random theme per roll</option>
          {themes.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-parchment/75">
          <input type="checkbox" checked={readyOnly} onChange={(e) => setReadyOnly(e.target.checked)} />
          Ready only
        </label>
        <button onClick={copy} className={button}>{copied ? "Copied" : "Copy as text"}</button>
      </div>

      <p className="mt-3 text-sm text-parchment/70">
        Theme <b className="text-parchment">{roll.theme}</b>
        {roll.culture && <> · names from <b className="text-parchment">{roll.culture}</b></>}
      </p>
      <div className="mt-1 flex flex-wrap gap-1">
        {roll.cast.map((c) => (
          <Pill
            key={c.token}
            className={c.source === "sampled" ? "bg-ink/60 text-amber-200/90" : ""}
            title={c.source === "sampled" ? "Sampled for this preview — not set in this module" : "Set in module.json"}
          >
            {`{${c.token}}`} {c.value}
          </Pill>
        ))}
      </div>

      {roll.gaps.length > 0 && (
        <div className="mt-4 rounded border border-amber-500/40 bg-amber-900/20 p-3 text-sm">
          <p className="font-semibold text-amber-200">Gaps in this roll</p>
          <ul className="mt-1 list-disc pl-5 text-parchment/85">
            {roll.gaps.map((g, i) => <li key={i}>{g.message}</li>)}
          </ul>
        </div>
      )}

      <Section title="Backstory">
        {roll.history ? <Piece p={roll.history} /> : <p className="text-sm text-parchment/60">None.</p>}
        {roll.leavesBehind.length > 0 && (
          <p className="text-sm text-parchment/75">
            <span className="text-parchment/55">Left behind:</span> {roll.leavesBehind.join(" · ")}
          </p>
        )}
      </Section>

      <Section title="The hook">
        {roll.plot ? <Piece p={roll.plot} label={roll.plot.who ? `${roll.plot.who}:` : undefined} /> : <p className="text-sm text-parchment/60">None.</p>}
        {roll.beats.length > 0 && (
          <ol className="flex flex-wrap gap-1 text-sm">
            {roll.beats.map((b, i) => (
              <li key={i} className="rounded bg-ink/50 px-2 py-0.5 text-parchment/85">
                {i + 1}. {b}
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="Townsfolk">
        {roll.townsfolk.map((t) => <Piece key={t.fragment.id} p={t} label={t.who} />)}
      </Section>

      <Section title="Twist">
        {roll.twist ? <Piece p={roll.twist} /> : <p className="text-sm text-parchment/60">None.</p>}
      </Section>

      <Section title="Lore to find">
        {roll.lore.map((l) => <Piece key={l.fragment.id} p={l} />)}
      </Section>

      <Section title="Places">
        {roll.places.map((p) => (
          <Piece
            key={p.fragment.id}
            p={p}
            label={p.slot === "Dungeon room" ? `Inside ${roll.cast.find((c) => c.token === "place")?.value ?? "the dungeon"}` : p.slot}
          />
        ))}
      </Section>

      <Section title="Rumors">
        {roll.rumors.map((r) => <Piece key={r.fragment.id} p={r} label={`${r.who}:`} />)}
      </Section>

      <section className="mt-8 border-t border-parchment/10 pt-4">
        <div className="flex items-center gap-3">
          <h2 className="font-display text-xl text-parchment">Library coverage</h2>
          <button onClick={() => setCoverage(rollCoverage(opts, 200))} className={button}>
            {coverage ? "Run again" : "Run 200 rolls"}
          </button>
        </div>
        <p className="mt-1 text-sm text-parchment/70">
          How often each part of an adventure comes up short with the current settings, and which
          fragments never get picked.
        </p>
        {coverage && (
          <div className="mt-3 space-y-4 text-sm">
            {Object.keys(coverage.themes).length > 1 && (
              <p className="text-parchment/70">
                Themes rolled:{" "}
                {Object.entries(coverage.themes).map(([t, n]) => `${t} ${n}`).join(" · ")}
              </p>
            )}
            <table className="w-full max-w-lg text-left">
              <thead className="text-parchment/60">
                <tr><th className="py-1 font-normal">Part</th><th className="py-1 font-normal">Short in</th></tr>
              </thead>
              <tbody>
                {Object.keys(SLOT_LABELS).map((slot) => {
                  const n = coverage.gapRolls[slot] ?? 0;
                  const pct = Math.round((100 * n) / coverage.rolls);
                  return (
                    <tr key={slot} className="border-t border-parchment/10">
                      <td className="py-1 text-parchment/85">{SLOT_LABELS[slot]}</td>
                      <td className={`py-1 ${pct >= 50 ? "text-ember" : pct > 0 ? "text-amber-300" : "text-emerald-300"}`}>
                        {pct}% of rolls
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {coverage.topGaps.length > 0 && (
              <div>
                <p className="text-parchment/60">Most common gaps</p>
                <ul className="mt-1 list-disc pl-5 text-parchment/85">
                  {coverage.topGaps.map((g) => <li key={g.message}>{g.message} <span className="text-parchment/50">×{g.count}</span></li>)}
                </ul>
              </div>
            )}
            {coverage.neverUsed.length > 0 && (
              <div>
                <p className="text-parchment/60">Never picked in {coverage.rolls} rolls</p>
                <ul className="mt-1 space-y-0.5 text-parchment/80">
                  {coverage.neverUsed.map((f) => (
                    <li key={f.id}>
                      <span className="font-mono text-[12px] text-parchment/55">{f.id}</span>{" "}
                      <span className="text-parchment/55">{FRAGMENT_KIND_LABELS[f.kind]}, {f.theme || "Any"}</span> — {f.title ?? f.text}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
