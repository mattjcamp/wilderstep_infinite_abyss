/**
 * Turns the Fragment Library's "Patterns" tab into story-pattern records
 * for the Story Board's Ideas (and, later, the rolled-world generator).
 * See the design doc "Story Board Ideas: Pattern Library".
 *
 * One row per pattern; every cell is plain text and lists inside a cell
 * are separated by semicolons:
 *
 *   Roles       villain: person, creature; sacred thing: item
 *   Starts from villain      (blank = a premise: starts a rolled world;
 *                            its first role is the main antagonist)
 *   Fits when   main villain; lacks caused
 *   Adds        villain caused theft; theft took sacred thing; set: locked line
 *   Prompts     sacred thing: What did they take?
 *   Fragments   theft: history Theft
 *
 * Columns are matched by header text, not position. Pure — no file
 * access — so it's unit-tested directly.
 */

export const PATTERNS_TAB = "Patterns";

/** Card kinds a role can be (Story Board kinds). */
export const ROLE_KINDS = [
  "person", "creature", "item", "place", "dungeon", "lore", "quest",
  "event", "secret", "faction", "power",
];

/** "Fits when" checks the board knows how to test. A check may carry
 *  an argument after a space ("has fears"). */
export const CHECKS = {
  "in no quest": false,
  has: true,
  lacks: true,
  prisoner: false,
  "main villain": false,
  "one quest": false,
  untold: false,
  "gated, no locked line": false,
};

/** Changes an "Adds" item can make besides a string ("set: …"). */
export const SETS = ["locked line"];

/** Fragment kinds a "Fragments" item can name. */
export const FRAGMENT_KINDS = ["history", "plot", "twist", "npc", "dialog", "lore", "place", "name"];

const COLS = {
  id: "id",
  name: "name",
  description: "description",
  shape: "shape",
  roles: "roles",
  "starts from": "starts_from",
  "fits when": "fits_when",
  adds: "adds",
  prompts: "prompts",
  fragments: "fragments",
  theme: "theme",
  tone: "tone",
  writer: "writer",
  status: "status",
  notes: "notes",
};

const cellText = (v) => (v === null || v === undefined ? "" : String(v).trim());
const items = (s) => String(s ?? "").split(";").map((x) => x.trim()).filter(Boolean);
const lc = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** "role: a, b" → [role, rest]; null without a colon. */
function keyed(item) {
  const i = item.indexOf(":");
  if (i <= 0) return null;
  return [lc(item.slice(0, i)), item.slice(i + 1).trim()];
}

/** Split "[from role] relation [to role]" using the known role names
 *  (longest first, so "next quest" beats "quest"). */
export function parseAdd(text, roleNames) {
  const t = lc(text);
  const set = /^set\s*:\s*(.+)$/.exec(t);
  if (set) return { set: set[1] };
  const names = [...roleNames].sort((a, b) => b.length - a.length);
  const from = names.find((n) => t.startsWith(n + " "));
  if (!from) return null;
  const rest = t.slice(from.length + 1);
  const to = names.find((n) => rest.endsWith(" " + n) && rest.length > n.length + 1);
  if (!to) return null;
  const rel = rest.slice(0, rest.length - to.length - 1).trim();
  return rel ? { from, rel, to } : null;
}

/**
 * @param {Map<string, Array<Array<unknown>>>} sheets  tab name → rows (row 0 = header)
 * @returns {{ found: boolean, patterns: object[], warnings: string[], ready: number }}
 */
export function patternsFromSheets(sheets) {
  const rows = sheets.get(PATTERNS_TAB);
  const out = { found: !!rows, patterns: [], warnings: [], ready: 0 };
  if (!rows) return out;
  const warn = (m) => out.warnings.push(m);
  const header = (rows[0] ?? []).map((h) => lc(cellText(h)));
  const fieldAt = header.map((h) => COLS[h]);
  header.forEach((h, i) => {
    if (h && !fieldAt[i]) warn(`${PATTERNS_TAB}: column "${rows[0][i]}" isn't imported.`);
  });
  const seen = new Set();

  for (let r = 1; r < rows.length; r++) {
    const raw = {};
    (rows[r] ?? []).forEach((v, i) => {
      const f = fieldAt[i];
      const t = cellText(v);
      if (f && t) raw[f] = t;
    });
    if (!raw.shape && !raw.name) continue; // blank row
    if (lc(raw.status ?? "") === "cut") continue;
    const where = `${PATTERNS_TAB} row ${r + 1}`;
    let id = raw.id || `pattern_row${r + 1}`;
    if (!raw.id) warn(`${where}: no ID — using "${id}".`);
    if (seen.has(id)) {
      let n = 2;
      while (seen.has(`${id}_${n}`)) n++;
      warn(`${where}: duplicate ID "${id}" — renamed "${id}_${n}".`);
      id = `${id}_${n}`;
    }
    seen.add(id);
    const at = `${where} (${id})`;

    // Roles
    const roles = [];
    for (const it of items(raw.roles)) {
      const kv = keyed(it);
      if (!kv) {
        warn(`${at}: role "${it}" needs "name: kinds".`);
        continue;
      }
      const kinds = kv[1].split(",").map((k) => lc(k)).filter(Boolean);
      const bad = kinds.filter((k) => !ROLE_KINDS.includes(k));
      if (bad.length) warn(`${at}: role "${kv[0]}" has unknown kind(s) ${bad.join(", ")}.`);
      roles.push({ name: kv[0], kinds: kinds.filter((k) => ROLE_KINDS.includes(k)) });
    }
    const roleNames = roles.map((x) => x.name);
    const known = (n) => roleNames.includes(n);
    if (!roles.length) warn(`${at}: no roles.`);

    // Shape: every [role] should be a role
    for (const m of String(raw.shape ?? "").matchAll(/\[([^\]]+)\]/g)) {
      if (!known(lc(m[1]))) warn(`${at}: shape names [${m[1]}], which isn't in Roles.`);
    }

    const startsFrom = lc(raw.starts_from ?? "");
    // A blank "Starts from" makes the row a premise: it starts a rolled
    // world from nothing, and its first role is the main antagonist.
    if (startsFrom && !known(startsFrom)) warn(`${at}: "Starts from" names "${startsFrom}", which isn't in Roles.`);

    // Fits when
    const fits = [];
    for (const it of items(raw.fits_when)) {
      const t = lc(it);
      const name = Object.keys(CHECKS).find((c) => t === c || (CHECKS[c] && t.startsWith(c + " ")));
      if (!name) {
        warn(`${at}: unknown check "${it}".`);
        continue;
      }
      fits.push(CHECKS[name] ? { check: name, arg: t.slice(name.length + 1).trim() } : { check: name });
    }

    // Adds
    const adds = [];
    for (const it of items(raw.adds)) {
      const a = parseAdd(it, roleNames);
      if (!a) warn(`${at}: can't read "${it}" — write it as "[role] relation [role]".`);
      else if (a.set && !SETS.includes(a.set)) warn(`${at}: unknown change "set: ${a.set}".`);
      else adds.push(a);
    }

    // Prompts
    const prompts = {};
    for (const it of items(raw.prompts)) {
      const kv = keyed(it);
      if (!kv) warn(`${at}: prompt "${it}" needs "role: question".`);
      else {
        if (!known(kv[0]) && !SETS.includes(kv[0])) warn(`${at}: prompt for "${kv[0]}", which isn't in Roles.`);
        prompts[kv[0]] = kv[1];
      }
    }

    // Fragments: "role: kind [type]"; "none" for none
    const fragments = [];
    for (const it of items(raw.fragments)) {
      if (lc(it) === "none") continue;
      const kv = keyed(it);
      const parts = kv ? kv[1].split(/\s+/) : [];
      const kind = lc(parts[0] ?? "");
      if (!kv || !FRAGMENT_KINDS.includes(kind)) {
        warn(`${at}: fragment "${it}" needs "role: kind type" (kinds: ${FRAGMENT_KINDS.join(", ")}).`);
        continue;
      }
      if (!known(kv[0])) warn(`${at}: fragment for "${kv[0]}", which isn't in Roles.`);
      const type = parts.slice(1).join(" ").trim();
      fragments.push({ role: kv[0], kind, ...(type && lc(type) !== "any" ? { type } : {}) });
    }

    const rec = {
      id,
      name: raw.name || id,
      shape: raw.shape ?? "",
      roles,
      starts_from: startsFrom,
      fits_when: fits,
      adds,
      prompts,
      fragments,
    };
    for (const k of ["description", "theme", "tone", "writer", "status", "notes"]) if (raw[k]) rec[k] = raw[k];
    out.patterns.push(rec);
    if (raw.status === "Ready") out.ready++;
  }
  return out;
}
