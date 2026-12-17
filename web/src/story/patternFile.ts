/**
 * patterns.json persistence for the Story Situations screen, which is
 * the situations' source of truth (the Fragment Library sheet no longer
 * is). It follows the editor's usual flow:
 *
 *   - the board's working copies (rows being edited, ruleWork.ts) are
 *     mirrored into the module's `patterns` draft as you edit, so the
 *     Story Board and rolls see unpublished situations;
 *   - Publish writes patterns.json through the publish server
 *     (npm run dev:all) and clears the working copies;
 *   - Download saves the file for committing by hand.
 *
 * Records are written in the shape the old sheet import wrote, and only
 * the module's own records (plus inherited ones changed here) go in its
 * file, like every other model.
 */

import { discardDraft, saveDraft } from "@/data_model/draft";
import { mergeModel } from "@/data_model/merge";
import { inheritedRecords, ownRecordsAfterEdit } from "@/data_model/ownRecords";
import { publishItems } from "@/data_model/publishClient";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { rowToRecord, type SheetRow } from "./rules";

type Rec = Record<string, unknown>;

export const PATTERNS_KEY = "patterns";
export const PATTERNS_FILE = "patterns.json";
const COMMENT =
  "Story Situations. Edited in DM Mode → Story → Story Situations, which publishes this file; it is the source of truth.";

const recordsOf = (payload: unknown): Rec[] =>
  payload && typeof payload === "object" && Array.isArray((payload as Rec)[PATTERNS_KEY]) ? ((payload as Rec)[PATTERNS_KEY] as Rec[]) : [];

/** The published situations (inherited + this module's own), as records. */
export async function loadPublishedPatterns(moduleId: string): Promise<{ records: Rec[]; inherited: unknown }> {
  const layers = await getEditorModuleSource().loadModelLayers(moduleId, PATTERNS_KEY);
  return { records: recordsOf(mergeModel(PATTERNS_KEY, layers.inherited, layers.ownFile)), inherited: layers.inherited };
}

/** Pure: the module's own patterns.json after applying working rows to
 *  the published records. A working row that doesn't read as a
 *  situation yet is left out (the published record, if any, stays). */
export function patternsFileWith(published: Rec[], inherited: unknown, work: Record<string, SheetRow>): Rec {
  const out = published.map((r) => r);
  for (const [id, row] of Object.entries(work)) {
    const rec = rowToRecord(row);
    if (!rec) continue;
    const at = out.findIndex((r) => String(r.id ?? "") === id);
    if (at >= 0) out[at] = rec;
    else out.push(rec);
  }
  return { _comment: COMMENT, [PATTERNS_KEY]: ownRecordsAfterEdit(out, inheritedRecords<Rec>(inherited, PATTERNS_KEY)) };
}

/** Mirror the working rows into the module's patterns draft (or drop
 *  the draft when nothing is being edited). */
export async function syncPatternsDraft(moduleId: string, work: Record<string, SheetRow>): Promise<void> {
  if (!Object.keys(work).length) {
    discardDraft(moduleId, PATTERNS_KEY);
    return;
  }
  const { records, inherited } = await loadPublishedPatterns(moduleId);
  await saveDraft(moduleId, PATTERNS_KEY, patternsFileWith(records, inherited, work));
}

/** Write patterns.json with the working rows applied, then drop the draft. */
export async function publishPatterns(moduleId: string, work: Record<string, SheetRow>): Promise<void> {
  const { records, inherited } = await loadPublishedPatterns(moduleId);
  const res = await publishItems([
    { kind: "model", moduleId, modelKey: PATTERNS_KEY, fileName: PATTERNS_FILE, content: patternsFileWith(records, inherited, work) },
  ]);
  const result = res.results[0];
  if (!result?.ok) throw new Error(result?.error ?? "no response");
  discardDraft(moduleId, PATTERNS_KEY);
}

export async function downloadPatterns(moduleId: string, work: Record<string, SheetRow>): Promise<void> {
  const { records, inherited } = await loadPublishedPatterns(moduleId);
  const blob = new Blob([JSON.stringify(patternsFileWith(records, inherited, work), null, 2) + "\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = PATTERNS_FILE;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
