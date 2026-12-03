/**
 * Per-module fragment settings, from module.json:
 *
 *   "settings": {
 *     "fragments": {
 *       "themes": ["Deep Ones"],
 *       "chatter_lines": 2,
 *       "tokens": { "town": "Hallowmere", "god": "the Deep Ones", … }
 *     }
 *   }
 *
 * - themes: which fragment themes fit this module ("Any" always fits).
 * - chatter_lines: rolled lines for NPCs that have no authored dialog
 *   (an NPC's own `chatter_lines` overrides it; 0 turns it off).
 * - tokens: fixed values for the module-level tokens.
 *
 * Resolved leaf-first up the extends chain: a child's tokens override
 * its parent's one by one; themes and chatter_lines come from the
 * nearest module that sets them.
 */

export interface FragmentSettings {
  themes: string[];
  chatterLines: number;
  tokens: Record<string, string>;
}

export const DEFAULT_FRAGMENT_SETTINGS: FragmentSettings = {
  themes: [],
  chatterLines: 0,
  tokens: {},
};

export interface PartialFragmentSettings {
  themes?: string[];
  chatterLines?: number;
  tokens?: Record<string, string>;
}

export function sanitizeFragmentSettings(raw: unknown): PartialFragmentSettings | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out: PartialFragmentSettings = {};
  if (Array.isArray(r.themes)) {
    out.themes = r.themes.filter((t): t is string => typeof t === "string" && !!t.trim());
  }
  if (typeof r.chatter_lines === "number" && Number.isFinite(r.chatter_lines)) {
    out.chatterLines = Math.max(0, Math.min(10, Math.floor(r.chatter_lines)));
  }
  if (r.tokens && typeof r.tokens === "object") {
    const tokens: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.tokens as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) tokens[k] = v.trim();
    }
    out.tokens = tokens;
  }
  return out;
}

/** Merge settings ordered leaf-first (the module itself, then its parent…). */
export function resolveFragmentSettings(
  leafFirst: ReadonlyArray<PartialFragmentSettings | null>,
): FragmentSettings {
  const out: FragmentSettings = { themes: [], chatterLines: 0, tokens: {} };
  let themesSet = false;
  let linesSet = false;
  for (const s of leafFirst) {
    if (!s) continue;
    if (!themesSet && s.themes) {
      out.themes = s.themes;
      themesSet = true;
    }
    if (!linesSet && s.chatterLines !== undefined) {
      out.chatterLines = s.chatterLines;
      linesSet = true;
    }
    for (const [k, v] of Object.entries(s.tokens ?? {})) {
      if (!(k in out.tokens)) out.tokens[k] = v;
    }
  }
  return out;
}
