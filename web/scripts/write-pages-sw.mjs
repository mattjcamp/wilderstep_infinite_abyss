#!/usr/bin/env node
/**
 * Main site (Cloudflare Pages): after `next build`, replace the
 * placeholder out/play/sw.js with the download-cache worker (see
 * scripts/cache-worker.mjs). Run by `npm run build:pages`.
 *
 * Scoped to /play/, so it only ever serves the game screens — the
 * editor is never controlled by it. The warm list is the build's code
 * chunks plus the stock sprites shipped with the site; adventure data
 * comes from the publish worker (another site) and is left alone.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cacheWorkerSource, encodePath } from "./cache-worker.mjs";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(WEB, "out");
const target = path.join(OUT, "play", "sw.js");

if (!fs.existsSync(path.join(OUT, "play"))) {
  console.error("write-pages-sw: web/out/play not found — run after `next build` (npm run build:pages).");
  process.exit(1);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const rel = (p) => path.relative(OUT, p).split(path.sep).join("/");

const warm = [
  ...walk(path.join(OUT, "_next", "static")).map(rel).filter((r) => /\.(js|css|woff2?)$/.test(r)),
  ...walk(path.join(OUT, "modules")).map(rel).filter((r) => /\.png$/i.test(r)),
].map(encodePath);

// Unique per build (Cloudflare's commit SHA when available).
const version = (process.env.CF_PAGES_COMMIT_SHA || "").slice(0, 12) || Date.now().toString(36);
fs.writeFileSync(target, cacheWorkerSource(version, warm, "../"));
console.log(`write-pages-sw: out/play/sw.js — cache "${version}", ${warm.length} files to warm.`);
