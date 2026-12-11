/**
 * story.json persistence for the Story Board, following the editor's
 * usual flow: edits land in a localStorage draft; Publish writes the
 * file through the local publish server (npm run dev:all); Download
 * saves it for committing by hand.
 */

import { discardDraft, hasDraft, loadDraft, saveDraft } from "@/data_model/draft";
import { publishItems } from "@/data_model/publishClient";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { annotationsToFile, normalizeAnnotations, type StoryAnnotations } from "./derive";

export const STORY_FILE = "story.json";
/** Draft key of a module's story.json (Publish all drafts reads it). */
export const STORY_DRAFT_KEY = "story";
const DRAFT_KEY = STORY_DRAFT_KEY;

export async function loadStory(moduleId: string): Promise<{ story: StoryAnnotations; isDraft: boolean }> {
  const draft = await loadDraft(moduleId, DRAFT_KEY);
  if (draft) return { story: normalizeAnnotations(draft), isDraft: true };
  const file = await getEditorModuleSource().loadOwnFile(moduleId, STORY_FILE).catch(() => null);
  return { story: normalizeAnnotations(file), isDraft: false };
}

export async function saveStoryDraft(moduleId: string, story: StoryAnnotations): Promise<void> {
  await saveDraft(moduleId, DRAFT_KEY, annotationsToFile(story));
}

export function storyHasDraft(moduleId: string): boolean {
  return hasDraft(moduleId, DRAFT_KEY);
}

export function discardStoryDraft(moduleId: string): void {
  discardDraft(moduleId, DRAFT_KEY);
}

/** Write story.json to disk via the publish server, then drop the draft. */
export async function publishStory(moduleId: string, story: StoryAnnotations): Promise<void> {
  const res = await publishItems([
    { kind: "model", moduleId, modelKey: DRAFT_KEY, fileName: STORY_FILE, content: annotationsToFile(story) },
  ]);
  const result = res.results[0];
  if (!result?.ok) throw new Error(result?.error ?? "no response");
  discardDraft(moduleId, DRAFT_KEY);
}

export function downloadStory(story: StoryAnnotations): void {
  const blob = new Blob([JSON.stringify(annotationsToFile(story), null, 2) + "\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = STORY_FILE;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
