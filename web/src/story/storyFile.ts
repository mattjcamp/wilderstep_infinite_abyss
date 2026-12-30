/**
 * story.json persistence for the Story Board, following the editor's
 * usual flow: edits land in a draft, and Save in the left toolbar
 * writes the file.
 */

import { loadDraft, saveDraft } from "@/data_model/draft";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import { annotationsToFile, normalizeAnnotations, type StoryAnnotations } from "./derive";

export const STORY_FILE = "story.json";
/** Draft key of a module's story.json. */
export const STORY_DRAFT_KEY = "story";

export async function loadStory(moduleId: string): Promise<StoryAnnotations> {
  const draft = await loadDraft(moduleId, STORY_DRAFT_KEY);
  if (draft) return normalizeAnnotations(draft);
  const file = await getEditorModuleSource().loadOwnFile(moduleId, STORY_FILE).catch(() => null);
  return normalizeAnnotations(file);
}

export async function saveStoryDraft(moduleId: string, story: StoryAnnotations): Promise<void> {
  await saveDraft(moduleId, STORY_DRAFT_KEY, annotationsToFile(story));
}
