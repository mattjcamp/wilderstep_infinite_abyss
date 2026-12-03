/**
 * Turns the Fragment Library spreadsheet's tabs into fragment records
 * (see src/fragments/types.ts for the record shape). Columns are
 * matched by header text, not position, so writers can reorder or add
 * columns without breaking the import. Pure — no file access — so it's
 * unit-tested directly.
 */

/** Mirrors KNOWN_TOKENS in src/fragments/fill.ts (pinned by a test). */
export const KNOWN_TOKENS = [
  "town", "place", "faction", "god", "disaster", "villain", "item",
  "monster", "monsters", "a_monster", "npc", "npc.he", "npc.him",
  "npc.his", "hero", "years",
];

const COMMON = {
  theme: "theme",
  tone: "tone",
  writer: "writer",
  status: "status",
  notes: "notes",
};

/** Tab name → kind + header → field. Header keys are lower-cased. */
export const TABS = {
  "History Events": {
    kind: "history",
    cols: { id: "id", text: "text", "leaves behind": "leaves_behind", "event type": "event_type" },
  },
  "Plot Shapes": {
    kind: "plot",
    cols: { id: "id", name: "title", "hook line": "text", "beats (in order)": "beats", beats: "beats" },
  },
  Twists: {
    kind: "twist",
    cols: { id: "id", twist: "title", "reveal line": "text", "what it changes": "changes", "can fire when": "fires_when" },
  },
  NPCs: {
    kind: "npc",
    cols: { id: "id", role: "role", "intro line": "text", motive: "motive", secret: "secret" },
  },
  Dialog: {
    kind: "dialog",
    cols: { id: "id", line: "text", "line type": "line_type", "speaker role": "speaker_role", mood: "mood" },
  },
  Lore: {
    kind: "lore",
    cols: { id: "id", title: "title", text: "text", "lore type": "lore_type", "ties to event": "ties_to" },
  },
  Places: {
    kind: "place",
    cols: { id: "id", description: "text", "place type": "place_type", "map style": "map_style" },
  },
  Names: {
    kind: "name",
    cols: { name: "text", kind: "name_kind", culture: "culture", gender: "gender" },
  },
};

const KIND_ORDER = Object.values(TABS).map((t) => t.kind);

function slug(s) {
  return String(s)
    .toLowerCase()
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function cellText(v) {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

export function tokenProblems(text) {
  const out = [];
  for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
    if (!KNOWN_TOKENS.includes(m[1])) out.push(`{${m[1]}}`);
  }
  for (const m of text.matchAll(/\[([a-z_.]+)\]/gi)) {
    if (KNOWN_TOKENS.includes(m[1].toLowerCase())) out.push(`[${m[1]}]`);
  }
  return out;
}

/**
 * @param {Map<string, Array<Array<unknown>>>} sheets  tab name → rows (row 0 = header)
 * @returns {{ fragments: object[], warnings: string[], counts: Record<string, {rows:number, ready:number}> }}
 */
export function fragmentsFromSheets(sheets) {
  const fragments = [];
  const warnings = [];
  const counts = {};
  const seenIds = new Set();

  for (const [tabName, spec] of Object.entries(TABS)) {
    const rows = sheets.get(tabName);
    counts[spec.kind] = { rows: 0, ready: 0 };
    if (!rows) {
      warnings.push(`Tab "${tabName}" not found — skipped.`);
      continue;
    }
    const header = (rows[0] ?? []).map((h) => cellText(h).toLowerCase());
    const map = { ...spec.cols, ...COMMON };
    const fieldAt = header.map((h) => map[h]);
    header.forEach((h, i) => {
      if (h && !fieldAt[i]) warnings.push(`${tabName}: column "${rows[0][i]}" isn't imported.`);
    });
    if (!fieldAt.includes("text")) {
      warnings.push(`${tabName}: no text column found — skipped.`);
      continue;
    }

    for (let r = 1; r < rows.length; r++) {
      const rec = { kind: spec.kind };
      (rows[r] ?? []).forEach((v, i) => {
        const field = fieldAt[i];
        const t = cellText(v);
        if (field && t) rec[field] = t;
      });
      if (!rec.text) continue;
      if ((rec.status ?? "").toLowerCase() === "cut") continue;
      const where = `${tabName} row ${r + 1}`;

      let id = rec.id;
      if (!id) {
        id = spec.kind === "name"
          ? `name_${slug(rec.culture ?? "any")}_${slug(rec.text)}`
          : `${spec.kind}_row${r + 1}`;
        if (spec.kind !== "name") warnings.push(`${where}: no ID — using "${id}".`);
      }
      if (seenIds.has(id)) {
        let n = 2;
        while (seenIds.has(`${id}_${n}`)) n++;
        warnings.push(`${where}: duplicate ID "${id}" — renamed "${id}_${n}".`);
        id = `${id}_${n}`;
      }
      seenIds.add(id);

      const problems = [rec.text, rec.leaves_behind, rec.title]
        .filter(Boolean)
        .flatMap((t) => tokenProblems(t));
      if (problems.length) warnings.push(`${where} (${id}): unknown token ${problems.join(", ")}.`);

      const { kind, text, ...rest } = rec;
      delete rest.id;
      fragments.push({ id, kind, text, ...rest });
      counts[spec.kind].rows++;
      if ((rec.status ?? "") === "Ready") counts[spec.kind].ready++;
    }
  }
  fragments.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  return { fragments, warnings, counts };
}
