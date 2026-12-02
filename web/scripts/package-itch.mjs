#!/usr/bin/env node
/**
 * Package the static export (web/out) as an itch.io HTML5 demo.
 *
 * Run via `npm run build:itch`, which first builds the static export
 * with a PLACEHOLDER basePath (/__WSBASE__) and the single demo module
 * (NEXT_PUBLIC_DEMO_MODULE). This script then:
 *
 *   1. Copies out/ → itch-build/ and drops what the demo doesn't need:
 *      the editor and authoring pages, every module except the demo
 *      and the core it extends, and unused or excluded music.
 *   2. Replaces the placeholder so the game works from ANY folder.
 *      itch serves games from a subfolder on its CDN
 *      (https://html-classic.itch.zone/html/<id>/) that isn't known
 *      at build time, and only relative paths work there:
 *        - HTML tags   → relative paths ("./", "../", "../../")
 *        - code / data → a base worked out at runtime from the page's
 *          own URL (self.__WSBASE__, set by a tiny script injected as
 *          the first thing in every page's <head>). The same script
 *          fixes the placeholder in the page data Next fetches while
 *          moving between screens (the .txt files).
 *   3. Replaces the home page with index.html → play/index.html (itch
 *      refuses requests for folder URLs ending in "/").
 *   4. Checks itch's limits (≤1000 files, ≤500 MB, ≤200 MB per file,
 *      ≤240-char paths) and zips it: wilderstep-itch.zip, index.html
 *      at the top.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cacheWorkerSource, encodePath } from "./cache-worker.mjs";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(WEB, "out");
const DEST = path.join(WEB, "itch-build");
const ZIP = path.join(WEB, "wilderstep-itch.zip");

const PLACEHOLDER = "/__WSBASE__";
const DEMO = process.env.NEXT_PUBLIC_DEMO_MODULE || "the-crystal-skull";

/** Pages / files the demo doesn't ship. */
const DROP = [
  "editor",
  "faq",
  "play/author",
  "play/mine",
  "play/new/index.html", // adventure picker (hidden in demo builds)
  "play/new/index.txt",
  "index.txt", // the site home page's data (replaced below)
  "play/manifest.webmanifest", // Android install: not inside itch's frame
  "play/sw.js",
  "play/icons",
  "dm_manual.pdf",
  "dm_manual-cover.png",
];

/**
 * Soundtrack files never shipped in the public demo: tracks named after
 * commercial songs, which can't be redistributed without a licence.
 * Any map that used one falls back to its other tracks / the
 * adventure's music. Edit this list if you have rights to a track.
 */
const EXCLUDED_TRACKS = new Set([
  "All Of My Love.mp3",
  "Dancing Queen.mp3",
  "Gimme Gimme Gimme.mp3",
  "HALLELUJAH.mp3",
  "Lay All Your Love On Me.mp3",
  "Rammstein.mp3",
  "Sound of Silence.mp3",
  "Stayin' Alive.mp3",
  "Sweet Child O' Mine.mp3",
  "Taketh A Chance On Me.mp3",
  "africa.mp3",
]);

const LIMITS = { files: 1000, totalBytes: 500e6, fileBytes: 200e6, pathChars: 240 };

// ── helpers ────────────────────────────────────────────────────────

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const rel = (p) => path.relative(DEST, p).split(path.sep).join("/");
const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const writeJson = (p, v) => fs.writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`);
function fail(msg) {
  console.error(`\npackage-itch: ${msg}`);
  process.exit(1);
}

// ── 1. copy + prune ────────────────────────────────────────────────

if (!fs.existsSync(path.join(OUT, "play", "index.html"))) {
  fail("web/out/play/index.html not found — run `npm run build:itch`, not this script directly.");
}
if (!fs.readFileSync(path.join(OUT, "play", "index.html"), "utf8").includes(PLACEHOLDER)) {
  fail(`web/out wasn't built with NEXT_PUBLIC_BASE_PATH=${PLACEHOLDER} — run \`npm run build:itch\`.`);
}

fs.rmSync(DEST, { recursive: true, force: true });
fs.cpSync(OUT, DEST, { recursive: true });
for (const f of walk(DEST)) if (path.basename(f) === ".DS_Store") fs.rmSync(f);
for (const d of DROP) fs.rmSync(path.join(DEST, d), { recursive: true, force: true });

// Modules: the demo + everything it extends (normally just "default").
const modulesDir = path.join(DEST, "modules");
const keepModules = new Set();
for (let id = DEMO; id && !keepModules.has(id); ) {
  const mj = path.join(modulesDir, id, "module.json");
  if (!fs.existsSync(mj)) fail(`module "${id}" not found in public/modules.`);
  keepModules.add(id);
  id = readJson(mj).extends;
}
for (const e of fs.readdirSync(modulesDir, { withFileTypes: true })) {
  if (e.isDirectory() && !keepModules.has(e.name)) {
    fs.rmSync(path.join(modulesDir, e.name), { recursive: true });
  }
}
const indexPath = path.join(modulesDir, "index.json");
const modIndex = readJson(indexPath);
modIndex.modules = modIndex.modules.filter((m) => keepModules.has(m.id));
writeJson(indexPath, modIndex);

// Music: ship only tracks the kept modules use, minus the excluded ones.
const audioDir = path.join(DEST, "audio");
const moduleJsons = walk(modulesDir).filter((f) => f.endsWith(".json"));
const used = new Set();
for (const f of moduleJsons) {
  for (const m of fs.readFileSync(f, "utf8").matchAll(/"\/audio\/([^"]+)"/g)) used.add(m[1]);
}
const shipped = new Set(
  [...used].filter((t) => !EXCLUDED_TRACKS.has(t) && fs.existsSync(path.join(audioDir, t))),
);
for (const f of fs.existsSync(audioDir) ? fs.readdirSync(audioDir) : []) {
  if (f !== "index.json" && !shipped.has(f)) fs.rmSync(path.join(audioDir, f), { recursive: true });
}
const missing = [...used].filter((t) => !EXCLUDED_TRACKS.has(t) && !shipped.has(t));
if (missing.length) console.warn(`  ! music used but not found in public/audio: ${missing.join(", ")}`);
// Drop references to unshipped tracks so the game never asks for them.
const isDropped = (v) => typeof v === "string" && v.startsWith("/audio/") && !shipped.has(v.slice(7));
const scrub = (v) =>
  Array.isArray(v)
    ? v.filter((x) => !isDropped(x)).map(scrub)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, isDropped(x) ? "" : scrub(x)]))
      : v;
for (const f of moduleJsons) {
  const text = fs.readFileSync(f, "utf8");
  if (/"\/audio\//.test(text)) writeJson(f, scrub(JSON.parse(text)));
}
const audioIndex = path.join(audioDir, "index.json");
if (fs.existsSync(audioIndex)) {
  const ai = readJson(audioIndex);
  ai.tracks = (ai.tracks ?? []).filter((t) => shipped.has(String(t.path).replace(/^\/audio\//, "")));
  writeJson(audioIndex, ai);
}

// ── 2. placeholder → relative / runtime base ───────────────────────

/** First thing in every page: work out where the game lives, and patch
 *  the page data (.txt) Next fetches while moving between screens. */
const HEAD_SCRIPT = `<script>(function(){var b="";try{var p=location.pathname,m=p.match(/^(.*?)\\/(play|_next|modules|audio)(\\/|$)/);b=m?m[1]:p.replace(/\\/[^\\/]*$/,"");}catch(e){}self.__WSBASE__=b;try{if("serviceWorker"in navigator){navigator.serviceWorker.register(b+"/sw-cache.js",{scope:b+"/"}).then(function(){var c=navigator.connection;if(c&&(c.saveData||/2g/.test(c.effectiveType||"")))return;setTimeout(function(){var s=navigator.serviceWorker.controller;if(s)s.postMessage("warm");},10000);}).catch(function(){});}}catch(e){}var f=self.fetch;if(!f||f.__ws)return;var w=function(i,o){return f.call(this,i,o).then(function(r){try{if(r.ok&&/\\.txt(\\?|$)/.test(r.url||"")){return r.text().then(function(t){var n=new Response(t.split("/__WS"+"BASE__").join(b),{status:r.status,statusText:r.statusText,headers:r.headers});try{Object.defineProperty(n,"url",{value:r.url});Object.defineProperty(n,"redirected",{value:r.redirected});}catch(e){}return n;});}}catch(e){}return r;});};w.__ws=1;self.fetch=w;})();</script>`;

let patched = 0;
for (const file of walk(DEST)) {
  const ext = path.extname(file);
  if (ext !== ".html" && ext !== ".js" && ext !== ".css") continue;
  let s = fs.readFileSync(file, "utf8");
  if (!s.includes(PLACEHOLDER) && ext !== ".html") continue;

  if (ext === ".js") {
    // Every placeholder in the bundles sits in a "…" string literal.
    s = s.replace(/"\/__WSBASE__([^"\\]*)"/g, '(self.__WSBASE__+"$1")');
  } else if (ext === ".css") {
    const up = path.relative(path.dirname(file), DEST).split(path.sep).join("/") || ".";
    s = s.split(PLACEHOLDER).join(up);
  } else {
    const depth = rel(file).split("/").length - 1;
    const up = depth === 0 ? "." : Array(depth).fill("..").join("/");
    // Inline scripts (Next's page data): splice the runtime base into
    // the string — "…\"/__WSBASE__/x…" → "…\""+self.__WSBASE__+"/x…".
    // Everything else (tag attributes): relative path.
    s = s
      .split(/(<script\b[^>]*>[\s\S]*?<\/script>)/)
      .map((part, i) =>
        i % 2 === 1 && !/^<script\b[^>]*\bsrc=/.test(part)
          ? part.split(PLACEHOLDER).join('"+self.__WSBASE__+"')
          : part.split(PLACEHOLDER).join(up),
      )
      .join("");
    s = s.replace(/<head>/, `<head>${HEAD_SCRIPT}`);
  }
  if (s.includes(PLACEHOLDER)) fail(`placeholder left in ${rel(file)}`);
  fs.writeFileSync(file, s);
  patched++;
}

// ── 3. entry point ─────────────────────────────────────────────────

fs.writeFileSync(
  path.join(DEST, "index.html"),
  `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Wilderstep: The Crystal Skull</title>
<style>html,body{margin:0;height:100%;background:#0c0c14;color:#f6efd6;font-family:Georgia,serif}
body{display:flex;align-items:center;justify-content:center}</style>
</head>
<body>
<p>Loading…</p>
<script>location.replace("play/index.html");</script>
</body>
</html>
`,
);

// ── 3b. download cache (service worker) ────────────────────────────
//
// itch's CDN answers each of the many small sprite / data requests
// more slowly than a site like Cloudflare Pages, and that adds up on
// every map change and fight. sw-cache.js keeps what the game has
// downloaded in the browser (cache-first; pages and Next's page data
// stay network-first), and ~10 s after the game starts quietly warms
// the cache with the rest of the sprites, data and code — not music,
// not on Save-Data / 2G — so later areas load from the browser too.
// VERSION changes every build, so a new upload replaces the old cache.

const VERSION = Date.now().toString(36);
const warm = walk(DEST)
  .map(rel)
  .filter((r) => !/\.(html|txt|mp3|pdf)$/.test(r) && r !== "sw-cache.js")
  .map(encodePath);
fs.writeFileSync(path.join(DEST, "sw-cache.js"), cacheWorkerSource(VERSION, warm));

// ── 4. limits + zip ────────────────────────────────────────────────

const files = walk(DEST);
const total = files.reduce((n, f) => n + fs.statSync(f).size, 0);
const tooBig = files.filter((f) => fs.statSync(f).size > LIMITS.fileBytes).map(rel);
const tooLong = files.map(rel).filter((r) => r.length > LIMITS.pathChars);
console.log(
  `\nitch-build: ${files.length} files, ${(total / 1e6).toFixed(1)} MB ` +
    `(${patched} patched; modules: ${[...keepModules].join(", ")}; ${shipped.size} music tracks)`,
);
if (files.length > LIMITS.files) fail(`too many files for itch (${files.length} > ${LIMITS.files}).`);
if (total > LIMITS.totalBytes) fail(`too large for itch (${(total / 1e6).toFixed(1)} MB > 500 MB).`);
if (tooBig.length) fail(`files over 200 MB: ${tooBig.join(", ")}`);
if (tooLong.length) fail(`paths over 240 characters: ${tooLong.join(", ")}`);

fs.rmSync(ZIP, { force: true });
execFileSync("zip", ["-q", "-r", "-X", "-D", ZIP, "."], { cwd: DEST, stdio: "inherit" });
console.log(`zipped → ${path.relative(WEB, ZIP)} (${(fs.statSync(ZIP).size / 1e6).toFixed(1)} MB)\n`);
