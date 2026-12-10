/**
 * The Rule Board's working copies: rules edited (or made from a Story
 * Board selection) that aren't in the spreadsheet yet. Kept in this
 * browser, per module, as sheet rows keyed by rule id.
 */

import type { SheetRow } from "./rules";

const key = (moduleId: string) => `wilderstep.ruleBoard.${moduleId}`;

export function loadRuleWork(moduleId: string): Record<string, SheetRow> {
  try {
    return JSON.parse(window.localStorage.getItem(key(moduleId)) ?? "{}") as Record<string, SheetRow>;
  } catch {
    return {};
  }
}

export function saveRuleWork(moduleId: string, work: Record<string, SheetRow>): void {
  try {
    window.localStorage.setItem(key(moduleId), JSON.stringify(work));
  } catch {
    /* storage full or blocked: edits stay for this visit only */
  }
}
