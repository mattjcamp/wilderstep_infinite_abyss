/**
 * Where the Fragment Library lives and how to download it.
 *
 * The master spreadsheet is a living Google Sheet that collaborators
 * edit; the importer pulls a fresh .xlsx from it on every run. The link
 * is saved once in resources/fragments/source.json:
 *
 *   { "url": "https://docs.google.com/spreadsheets/d/e/2PACX-…/pubhtml", "module": "default" }
 *
 * Accepted links (all normalized to an .xlsx download):
 *   - Published:  …/spreadsheets/d/e/<pub-id>/pubhtml  (File → Share → Publish to web)
 *   - Shared:     …/spreadsheets/d/<sheet-id>/edit…    ("Anyone with the link" can view)
 *   - Any other URL that already serves an .xlsx file.
 */

/** Turn a Google Sheets link into its whole-workbook .xlsx download URL. */
export function xlsxDownloadUrl(url) {
  const u = String(url ?? "").trim();
  const published = /^(https:\/\/docs\.google\.com\/spreadsheets\/d\/e\/[^/?#]+)/.exec(u);
  if (published) return `${published[1]}/pub?output=xlsx`;
  const shared = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([^/?#]+)/.exec(u);
  if (shared) return `https://docs.google.com/spreadsheets/d/${shared[1]}/export?format=xlsx`;
  return u;
}

/** True when the bytes look like an .xlsx (a zip: "PK\x03\x04"). */
export function looksLikeXlsx(buf) {
  return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

/** "fragment-library-2026-12-03-0741.xlsx" in local time. */
export function snapshotName(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `fragment-library-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.xlsx`;
}

/**
 * Download the workbook. Throws a readable error when the link serves a
 * web page instead (not published / not shared) or the request fails.
 * @param {string} url  any accepted link
 * @param {typeof fetch} fetchImpl  injectable for tests
 * @returns {Promise<Buffer>}
 */
export async function downloadWorkbook(url, fetchImpl = fetch) {
  const target = xlsxDownloadUrl(url);
  let res;
  try {
    res = await fetchImpl(target, { redirect: "follow" });
  } catch (e) {
    throw new Error(`Couldn't reach the spreadsheet (${e?.message ?? e}). Check your connection, or run with --offline to use the last pull.`);
  }
  if (!res.ok) {
    throw new Error(
      `The spreadsheet link answered ${res.status}. If it's a Google Sheet, either publish it (File → Share → Publish to web → Entire document) ` +
        `or set General access to "Anyone with the link" (Viewer).`,
    );
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (!looksLikeXlsx(buf)) {
    throw new Error(
      "The link returned a web page, not a spreadsheet — usually a sign-in page because the Sheet isn't published or shared. " +
        'Publish it (File → Share → Publish to web → Entire document), or set General access to "Anyone with the link" (Viewer).',
    );
  }
  return buf;
}

/** Of snapshot file names, the ones to delete so only the newest `keep` remain. */
export function snapshotsToPrune(names, keep = 10) {
  const snaps = names
    .filter((n) => /^fragment-library-\d{4}-\d{2}-\d{2}-\d{4}\.xlsx$/.test(n))
    .sort();
  return snaps.length > keep ? snaps.slice(0, snaps.length - keep) : [];
}
