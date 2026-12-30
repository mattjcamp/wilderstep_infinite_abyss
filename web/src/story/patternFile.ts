/**
 * patterns.json persistence for the Story Situations screen, which is
 * the situations' source of truth (the Fragment Library sheet no longer
 * is). It follows the editor's usual flow:
 *
 *   - the board's working copies (rows being edited, ruleWork.ts) are
 *     mirrored into the module's `patterns` draft as you edit, so the
 *     Story Board and rolls see unsaved situations;
 *   - Save in the left toolbar writes that draft to patterns.json and
 *     clears the working copies;
 *   - Download gives you a copy of the file.
 *
 * Records are written in the shape the old sheet import wrote, and only
 * the module's own records (plus inherited ones changed here) go in its
 * file, like every other model.
 */

import { discardDraft, saveDraft, trackDraftWork } from "@/data_model/draft";
import { mergeModel } from "@/data_model/merge";
import { inheritedRecords, ownRecordsAfterEdit } from "@/data_model/ownRecords";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { rowToRecord, type SheetRow } from "./rules";
import { loadRuleWork, saveRuleWork } from "./ruleWork";

type Rec = Record<string, unknown>;

export const PATTERNS_KEY = "patterns";
export const PATTERNS_FILE = "patterns.json";
const COMMENT =
  "Story Situations. Edited in DM Mode → Story → Story Situations, which writes this file; it is the source of truth.";

const recordsOf = (payload: unknown): Rec[] =>
  payload && typeof payload === "object" && Array.isArray((payload as Rec)[PATTERNS_KEY]) ? ((payload as Rec)[PATTERNS_KEY] as Rec[]) : [];

/** The saved situations (inherited + this module's own), as records. */
export async function loadSavedPatterns(moduleId: string): Promise<{ records: Rec[]; inherited: unknown }> {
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
 *  the draft when none of them reads as a situation, so there is
 *  nothing to save). */
export function syncPatternsDraft(moduleId: string, work: Record<string, SheetRow>): Promise<void> {
  return trackDraftWork(syncNow(moduleId, work));
}

async function syncNow(moduleId: string, work: Record<string, SheetRow>): Promise<void> {
  if (!Object.values(work).some((row) => rowToRecord(row))) {
    discardDraft(moduleId, PATTERNS_KEY);
    return;
  }
  const { records, inherited } = await loadSavedPatterns(moduleId);
  await saveDraft(moduleId, PATTERNS_KEY, patternsFileWith(records, inherited, work));
}

/** After Save wrote patterns.json: drop the working copies it covers.
 *  Rows that can't be read as a situation yet weren't in it, so stay. */
export function clearSavedRuleWork(moduleId: string): void {
  saveRuleWork(moduleId, Object.fromEntries(Object.entries(loadRuleWork(moduleId)).filter(([, row]) => !rowToRecord(row))));
}

export async function downloadPatterns(moduleId: string, work: Record<string, SheetRow>): Promise<void> {
  const { records, inherited } = await loadSavedPatterns(moduleId);
  const blob = new Blob([JSON.stringify(patternsFileWith(records, inherited, work), null, 2) + "\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = PATTERNS_FILE;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
