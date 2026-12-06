#!/usr/bin/env node
/**
 * Import the Fragment Library spreadsheet into a module's fragments.json.
 *
 * The spreadsheet is a living document — the master copy is a shared
 * Google Sheet — and this pulls a fresh copy from it each run:
 *
 *   npm run import-fragments                       # pull from the link in resources/fragments/source.json
 *   npm run import-fragments -- --offline          # re-import the newest saved pull, no download
 *   npm run import-fragments -- path/to/file.xlsx  # import a specific local file
 *   npm run import-fragments -- --url <link>       # pull from a different link this once
 *   npm run import-fragments -- --module varnfell  # write into another module
 *
 * Each pull is saved as resources/fragments/pulls/fragment-library-<date>.xlsx
 * (newest 10 kept, not committed). The generated fragments.json is
 * replaced wholesale and is what git tracks — edit the spreadsheet, not
 * the JSON. Rows marked Cut are left out; play only uses Ready rows.
 *
 * The "Patterns" tab (story patterns for the Story Board's Ideas) goes
 * to patterns.json in the same module, the same way.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readXlsx } from "./lib/readXlsx.mjs";
import { fragmentsFromSheets } from "./lib/fragmentSheet.mjs";
import { patternsFromSheets, PATTERNS_TAB } from "./lib/patternSheet.mjs";
import { downloadWorkbook, snapshotName, snapshotsToPrune } from "./lib/sheetSource.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..");
const inbox = path.resolve(webRoot, "../resources/fragments");
const pullsDir = path.join(inbox, "pulls");
const configPath = path.join(inbox, "source.json");
const rel = (p) => path.relative(process.cwd(), p);

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

const args = process.argv.slice(2);
let moduleArg;
let urlArg;
let file;
let offline = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--module") moduleArg = args[++i];
  else if (args[i] === "--url") urlArg = args[++i];
  else if (args[i] === "--offline") offline = true;
  else file = args[i];
}

let config = {};
if (existsSync(configPath)) {
  try {
    config = JSON.parse(readFileSync(configPath, "utf8"));
  } catch (e) {
    fail(`Couldn't read ${rel(configPath)}: ${e.message}`);
  }
}
const moduleId = moduleArg ?? config.module ?? "default";

function newestLocalXlsx() {
  const found = [];
  for (const dir of [pullsDir, inbox]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (f.toLowerCase().endsWith(".xlsx") && !f.startsWith("~$")) found.push(path.join(dir, f));
    }
  }
  found.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return found[0];
}

// ── Get the workbook ───────────────────────────────────────────────
let buf;
let sourceLabel;
const url = urlArg ?? (offline || file ? undefined : config.url);
if (file) {
  buf = readFileSync(file);
  sourceLabel = rel(path.resolve(file));
} else if (url) {
  try {
    buf = await downloadWorkbook(url);
  } catch (e) {
    fail(e.message);
  }
  mkdirSync(pullsDir, { recursive: true });
  const snap = path.join(pullsDir, snapshotName());
  writeFileSync(snap, buf);
  for (const old of snapshotsToPrune(readdirSync(pullsDir))) unlinkSync(path.join(pullsDir, old));
  sourceLabel = `the spreadsheet link (saved as ${rel(snap)})`;
} else {
  const local = newestLocalXlsx();
  if (!local) {
    fail(
      `No spreadsheet link set and no saved .xlsx found.\n` +
        `Put the Google Sheet's link in ${rel(configPath)} ("url"), or pass a file: npm run import-fragments -- path/to/file.xlsx`,
    );
  }
  if (!offline) {
    console.log(`No link in ${rel(configPath)} — using the newest saved file instead.`);
  }
  buf = readFileSync(local);
  sourceLabel = rel(local);
}

// ── Convert and write ──────────────────────────────────────────────
const moduleDir = path.join(webRoot, "public/modules", moduleId);
if (!existsSync(path.join(moduleDir, "module.json"))) fail(`Module "${moduleId}" not found at ${moduleDir}.`);

let sheets;
try {
  sheets = readXlsx(buf);
} catch (e) {
  fail(`Couldn't read the workbook: ${e.message}`);
}
const { fragments, warnings, counts } = fragmentsFromSheets(sheets);
if (fragments.length === 0) {
  fail("The workbook has no fragment rows (are the tab names right?). Nothing was written.");
}

const outPath = path.join(moduleDir, "fragments.json");
let before = new Map();
if (existsSync(outPath)) {
  try {
    const old = JSON.parse(readFileSync(outPath, "utf8")).fragments ?? [];
    before = new Map(old.map((f) => [f.id, JSON.stringify(f)]));
  } catch {
    // Unreadable old file — treat everything as new.
  }
}
const after = new Map(fragments.map((f) => [f.id, JSON.stringify(f)]));
const added = [...after.keys()].filter((id) => !before.has(id));
const removed = [...before.keys()].filter((id) => !after.has(id));
const changed = [...after.keys()].filter((id) => before.has(id) && before.get(id) !== after.get(id));

const doc = {
  _comment:
    "Generated by `npm run import-fragments` from the Fragment Library spreadsheet. Edit the spreadsheet and re-import; changes made here are overwritten.",
  fragments,
};
writeFileSync(outPath, JSON.stringify(doc, null, 2) + "\n");

console.log(`Read ${sourceLabel}`);
for (const [kind, c] of Object.entries(counts)) {
  console.log(`  ${kind.padEnd(8)} ${String(c.rows).padStart(4)} rows, ${c.ready} Ready`);
}
console.log(`Wrote ${fragments.length} fragments to ${rel(outPath)}`);
const list = (ids) => (ids.length > 8 ? `${ids.slice(0, 8).join(", ")} …` : ids.join(", "));
if (added.length + removed.length + changed.length === 0) {
  console.log("No changes since the last import.");
} else {
  if (added.length) console.log(`  added   ${added.length}: ${list(added)}`);
  if (changed.length) console.log(`  changed ${changed.length}: ${list(changed)}`);
  if (removed.length) console.log(`  removed ${removed.length}: ${list(removed)}`);
}

// ── Story patterns (the Patterns tab) ──────────────────────────────
const pat = patternsFromSheets(sheets);
if (pat.found) {
  const patPath = path.join(moduleDir, "patterns.json");
  writeFileSync(
    patPath,
    JSON.stringify(
      {
        _comment:
          "Generated by `npm run import-fragments` from the Fragment Library spreadsheet's Patterns tab. Edit the spreadsheet and re-import; changes made here are overwritten.",
        patterns: pat.patterns,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`Wrote ${pat.patterns.length} patterns (${pat.ready} Ready) to ${rel(patPath)}`);
} else {
  console.log(`No "${PATTERNS_TAB}" tab — patterns.json left as it was.`);
}
warnings.push(...pat.warnings);

if (warnings.length) {
  console.log(`\n${warnings.length} warning(s):`);
  for (const w of warnings) console.log(`  - ${w}`);
}
