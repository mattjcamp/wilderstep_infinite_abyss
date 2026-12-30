"use client";

/**
 * Module fragment settings — the editable `settings.fragments` block of
 * module.json (themes, chatter lines per NPC, token values), shown at
 * the top of Fragment Preview so the previews below update as values
 * are set. Saves to the module's manifest draft, the same draft Module
 * Properties writes; Save writes module.json like any other draft.
 *
 * Blank fields inherit from the parent module (shown as placeholders).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { withBasePath } from "@/util/basePath";
import { loadDraft, MANIFEST_KEY, saveDraft } from "@/data_model/draft";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { MODULE_TOKENS } from "@/fragments/fill";
import {
  DEFAULT_FRAGMENT_SETTINGS,
  ownFragmentSettings,
  withFragmentSettings,
  type FragmentSettings,
} from "@/fragments/settings";

const TOKEN_HELP: Record<string, { help: string; example: string }> = {
  town: { help: "The settlement at the heart of the adventure", example: "Hallowmere" },
  place: { help: "A location the party can visit — include \"the\" if the name needs it", example: "the Drowned Chapel" },
  faction: { help: "A group with a shared aim", example: "the Tidebound" },
  god: { help: "The power the region fears or worships", example: "the Deep Ones" },
  disaster: { help: "The event that changed the region", example: "the Black Tide" },
  villain: { help: "The main enemy, by name", example: "Abbot Morrow" },
  item: { help: "The artifact the plot turns on", example: "the Pearl Reliquary" },
  monster: { help: "The region's main monster, one of them ({a_monster} is made from this)", example: "ghoul" },
  monsters: { help: "The same monster, more than one", example: "ghouls" },
  years: { help: "How long ago, in words, including \"years\"", example: "forty years" },
};

type Manifest = Record<string, unknown>;

interface Form {
  themes: string[];
  chatterLines: string;
  tokens: Record<string, string>;
}

function formFrom(manifest: Manifest | null): Form {
  const own = ownFragmentSettings(manifest);
  return {
    themes: own.themes ?? [],
    chatterLines: own.chatterLines === undefined ? "" : String(own.chatterLines),
    tokens: { ...(own.tokens ?? {}) },
  };
}

async function loadOwnManifest(moduleId: string): Promise<Manifest | null> {
  const draft = await loadDraft<Manifest>(moduleId, MANIFEST_KEY);
  if (draft) return draft;
  try {
    const r = await fetch(withBasePath(`/modules/${moduleId}/module.json`), { cache: "no-store" });
    return r.ok ? ((await r.json()) as Manifest) : null;
  } catch {
    return null;
  }
}

export function FragmentSettingsPanel({
  moduleId,
  libraryThemes,
  onSettingsChanged,
}: {
  moduleId: string;
  /** Themes that appear in the fragment library, offered as toggles. */
  libraryThemes: string[];
  /** Called with the module's effective (inherited + own) settings after a change. */
  onSettingsChanged: (s: FragmentSettings) => void;
}) {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [inherited, setInherited] = useState<FragmentSettings>(DEFAULT_FRAGMENT_SETTINGS);
  const [form, setForm] = useState<Form>(formFrom(null));
  const latest = useRef(onSettingsChanged);
  latest.current = onSettingsChanged;
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const m = await loadOwnManifest(moduleId);
      const parent = typeof m?.extends === "string" ? m.extends : null;
      const inh = parent
        ? await getEditorModuleSource().resolveModuleFragmentSettings(parent).catch(() => DEFAULT_FRAGMENT_SETTINGS)
        : DEFAULT_FRAGMENT_SETTINGS;
      if (cancelled) return;
      setManifest(m);
      setForm(formFrom(m));
      setInherited(inh);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [moduleId]);

  const saved = useMemo(() => formFrom(manifest), [manifest]);
  const dirty = JSON.stringify(saved) !== JSON.stringify(form);
  const themeChoices = useMemo(
    () =>
      Array.from(new Set([...libraryThemes, ...form.themes, ...inherited.themes]))
        .filter((t) => t.toLowerCase() !== "any")
        .sort(),
    [libraryThemes, form.themes, inherited.themes],
  );
  const linesNumber = form.chatterLines.trim() === "" ? undefined : Number(form.chatterLines);
  const linesInvalid =
    linesNumber !== undefined && (!Number.isInteger(linesNumber) || linesNumber < 0 || linesNumber > 10);

  const toggleTheme = (t: string) =>
    setForm((f) => ({
      ...f,
      themes: f.themes.includes(t) ? f.themes.filter((x) => x !== t) : [...f.themes, t],
    }));

  // Each change goes straight into the module settings draft; Save in
  // the left toolbar writes it.
  useEffect(() => {
    if (!loaded || !dirty || linesInvalid) return;
    const next = withFragmentSettings(manifest ?? { id: moduleId }, {
      themes: form.themes,
      chatterLines: linesNumber,
      tokens: form.tokens,
    });
    if (JSON.stringify(next) === JSON.stringify(manifest)) return;
    setManifest(next);
    void saveDraft(moduleId, MANIFEST_KEY, next)
      .then(() => getEditorModuleSource().resolveModuleFragmentSettings(moduleId))
      .then((s) => latest.current(s));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs per edit of the form
  }, [form]);

  if (!loaded) return null;

  const input =
    "w-full rounded border border-parchment/20 bg-ink/40 px-2 py-1 text-sm text-parchment placeholder:text-parchment/40 focus:border-parchment/60 focus:outline-none";

  return (
    <section className="mt-3 rounded border border-parchment/15 bg-ink/30 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="font-display text-lg text-parchment hover:text-parchment/80"
        >
          {open ? "▾" : "▸"} Module settings
        </button>
        <span className="text-[13px] text-parchment/60">
          How this module uses fragments. Blank fields inherit
          {typeof manifest?.extends === "string" ? ` from ${manifest.extends}` : ""}.
        </span>
      </div>

      {open ? (
        <div className="mt-3 space-y-3 text-sm text-parchment/85">
          <div>
            <div className="text-parchment">Themes</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {themeChoices.map((t) => {
                const on = form.themes.includes(t);
                const inheritedOn = form.themes.length === 0 && inherited.themes.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleTheme(t)}
                    className={`rounded px-2 py-0.5 text-[13px] ${
                      on
                        ? "bg-ember/70 text-parchment"
                        : inheritedOn
                          ? "border border-dashed border-ember/60 text-parchment/80"
                          : "bg-ink/60 text-parchment/70 hover:bg-ink/80"
                    }`}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[12px] text-parchment/55">
              Lines tagged with a selected theme, or with Any, can be used in this module.
              {form.themes.length === 0 && inherited.themes.length > 0 ? " Dashed = inherited." : ""}
              {form.themes.length === 0 && inherited.themes.length === 0 ? " None selected: only Any lines are used." : ""}
            </p>
          </div>

          <label className="block max-w-xs">
            <span className="text-parchment">Chatter lines per NPC</span>
            <input
              type="number"
              min={0}
              max={10}
              value={form.chatterLines}
              placeholder={inherited.chatterLines ? `${inherited.chatterLines} (inherited)` : "0 (off)"}
              onChange={(e) => setForm((f) => ({ ...f, chatterLines: e.target.value }))}
              className={`mt-1 ${input} ${linesInvalid ? "border-ember" : ""}`}
            />
            <span className="mt-1 block text-[12px] text-parchment/55">
              Rolled lines (plus a greeting) for NPCs with no dialog of their own. 0 turns it off.
              An NPC&apos;s own &quot;chatter lines&quot; field overrides this.
            </span>
          </label>

          <div>
            <div className="text-parchment">Token values</div>
            <p className="text-[12px] text-parchment/55">
              Lines that use a token with no value here are skipped in play. {"{npc}"} and {"{hero}"} are filled
              in from the map and the party, so they aren&apos;t set here.
            </p>
            <div className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {MODULE_TOKENS.map((t) => (
                <label key={t} className="block">
                  <span className="font-mono text-[13px] text-parchment">{`{${t}}`}</span>
                  <span className="ml-2 text-[12px] text-parchment/55">{TOKEN_HELP[t]?.help}</span>
                  <input
                    value={form.tokens[t] ?? ""}
                    placeholder={
                      inherited.tokens[t]
                        ? `${inherited.tokens[t]} (inherited)`
                        : `e.g. ${TOKEN_HELP[t]?.example ?? ""}`
                    }
                    onChange={(e) => setForm((f) => ({ ...f, tokens: { ...f.tokens, [t]: e.target.value } }))}
                    className={`mt-0.5 ${input}`}
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
