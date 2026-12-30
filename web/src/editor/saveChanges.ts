/**
 * Save and Discard for the whole editor: one place that knows every
 * kind of unsaved change (data drafts, module settings, drawn story
 * cards, sprites, soundtrack, the module list), writes them to their
 * files and clears them. The buttons are in SaveToolbar.tsx.
 *
 * `scope` is a module id, or null for every module (the module list).
 */

import { oldBeats } from "@/adventures/beats";
import {
  discardAllDraftsFor,
  discardAudioDraft,
  discardIndexDraft,
  draftWorkSettled,
  hasAudioDraft,
  hasIndexDraft,
  listDraftKeys,
  loadAudioDraft,
  loadIndexDraft,
  MANIFEST_KEY,
  saveIndexDraft,
  takeDraft,
} from "@/data_model/draft";
import { ownerHandleOf } from "@/data_model/moduleIds";
import { MODELS, type ModelKey } from "@/data_model/models";
import { publishItems, type PublishItem } from "@/data_model/publishClient";
import { getEditorModuleSource, getModuleSource } from "@/data_model/sourceConfig";
import { discardSpriteDraft, listSpriteDraftModules, listSpriteDrafts, loadSpriteDraft } from "@/data_model/spriteDraft";
import { seedSpriteLayers } from "@/data_model/spriteUrl";
import { clearSavedRuleWork, PATTERNS_KEY } from "@/story/patternFile";
import { loadAdventuresDraft } from "@/story/questEdits";
import { saveRuleWork } from "@/story/ruleWork";
import { STORY_DRAFT_KEY, STORY_FILE } from "@/story/storyFile";
import { withBasePath } from "@/util/basePath";
import { invalidateSoundtrackCatalog } from "./SoundtrackPicker";

/** Hosted modules live on a server that owns the module list and only
 *  accepts changes to your own modules. */
export const IS_REMOTE = process.env.NEXT_PUBLIC_MODULE_SOURCE === "remote";

/** Window event sent after a successful save. */
export const CHANGES_SAVED = "wilderstep:changes-saved";

/** One unsaved file. `moduleId` is null for files every module shares. */
export interface Change {
  moduleId: string | null;
  label: string;
}

/** File name and label of a data draft, or null for a leftover of a
 *  screen that no longer exists. */
function draftFile(modelKey: string): { label: string; fileName: string } | null {
  if (modelKey === MANIFEST_KEY) return { label: "Module settings", fileName: MANIFEST_KEY };
  if (modelKey === STORY_DRAFT_KEY) return { label: "Storyboard", fileName: STORY_FILE };
  if (modelKey === PATTERNS_KEY) return { label: "Story Situations", fileName: MODELS.patterns.fileName };
  return Object.prototype.hasOwnProperty.call(MODELS, modelKey) ? MODELS[modelKey as ModelKey] : null;
}

const inScope = (scope: string | null) => (moduleId: string) => scope === null || moduleId === scope;

/** What Save would write, named as the sidebar names it. */
export function listChanges(scope: string | null): Change[] {
  const mine = inScope(scope);
  const out: Change[] = [];
  for (const { moduleId, modelKey } of listDraftKeys()) {
    const file = draftFile(modelKey);
    if (file && mine(moduleId)) out.push({ moduleId, label: file.label });
  }
  for (const moduleId of listSpriteDraftModules().filter(mine)) {
    const n = listSpriteDrafts(moduleId).length;
    out.push({ moduleId, label: `${n} sprite${n === 1 ? "" : "s"}` });
  }
  if (hasAudioDraft()) out.push({ moduleId: null, label: "Soundtrack" });
  if (scope === null && hasIndexDraft() && !IS_REMOTE) out.push({ moduleId: null, label: "Module list" });
  return out.sort((a, b) => (a.moduleId ?? "~").localeCompare(b.moduleId ?? "~") || a.label.localeCompare(b.label));
}

interface IndexFile {
  _comment?: string;
  modules?: Array<{ id: string }>;
}

const idsOf = (f: IndexFile | null) => (f?.modules ?? []).map((m) => m.id).sort();
const sameModules = (a: IndexFile | null, b: IndexFile | null) => JSON.stringify(idsOf(a)) === JSON.stringify(idsOf(b));

/** modules/index.json as last saved. Throws when it can't be read. */
async function savedIndex(): Promise<IndexFile> {
  const r = await fetch(withBasePath("/modules/index.json"), { cache: "no-store" });
  if (!r.ok) throw new Error(`the module list couldn't be read (HTTP ${r.status})`);
  return (await r.json()) as IndexFile;
}

/** Forget the module-list draft once it says what the file says. */
export async function dropIndexDraftIfSaved(): Promise<void> {
  if (IS_REMOTE) return;
  const draft = await loadIndexDraft<IndexFile>();
  if (draft && sameModules(draft, await savedIndex())) discardIndexDraft();
}

/** Module folders a save from the module list would delete from disk. */
export async function modulesToDelete(): Promise<string[]> {
  const draft = IS_REMOTE ? null : await loadIndexDraft<IndexFile>();
  if (!draft) return [];
  const keep = new Set(idsOf(draft));
  return idsOf(await savedIndex()).filter((id) => id !== "default" && !keep.has(id));
}

/** True for a module that exists only as unsaved changes. */
export async function isUnsavedModule(moduleId: string): Promise<boolean> {
  if (!hasIndexDraft()) return false;
  const modules = await getModuleSource().list();
  return !modules.some((m) => m.id === moduleId);
}

interface Write {
  item: PublishItem;
  /** Named in an error message. */
  name: string;
  /** Runs once the file is written. */
  done: () => unknown;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Write every unsaved change in scope. Returns what couldn't be
 *  saved, one line each; those changes stay unsaved. Throws when the
 *  save server can't be reached. */
export async function saveChanges(scope: string | null, handle: string | null): Promise<string[]> {
  await draftWorkSettled();
  const mine = inScope(scope);
  const problems: string[] = [];
  const writes: Write[] = [];
  const refused = new Set<string>();
  const writable = (moduleId: string) => {
    if (!IS_REMOTE || (handle !== null && ownerHandleOf(moduleId) === handle)) return true;
    refused.add(moduleId);
    return false;
  };

  for (const { moduleId, modelKey } of listDraftKeys()) {
    const file = draftFile(modelKey);
    if (!file || !mine(moduleId) || !writable(moduleId)) continue;
    const name = `${moduleId}: ${file.label}`;
    try {
      // Reading it this way brings a draft in the old format up to date.
      if (modelKey === "adventures") await loadAdventuresDraft(moduleId);
      const draft = await takeDraft(moduleId, modelKey);
      if (!draft) continue;
      let content = draft.content;
      if (content === null) {
        // "Go back to the parent's version" of a one-record file.
        if (modelKey in MODELS && MODELS[modelKey as ModelKey].collectionKey === null) content = {};
        else {
          draft.clear();
          continue;
        }
      }
      if (modelKey === "adventures" && oldBeats((content as { adventures?: Record<string, unknown>[] }).adventures ?? []).length) {
        problems.push(`${name}: some beats can't be read. Restore adventures.json from git first.`);
        continue;
      }
      writes.push({
        name,
        item:
          modelKey === MANIFEST_KEY
            ? { kind: "manifest", moduleId, content }
            : { kind: "model", moduleId, modelKey, fileName: file.fileName, content },
        done: () => {
          if (draft.clear() && modelKey === PATTERNS_KEY) clearSavedRuleWork(moduleId);
        },
      });
    } catch (e) {
      problems.push(`${name}: ${messageOf(e)}`);
    }
  }

  const spriteModules = listSpriteDraftModules().filter(mine).filter(writable);
  for (const moduleId of spriteModules) {
    for (const path of listSpriteDrafts(moduleId)) {
      const dataUrl = loadSpriteDraft(moduleId, path);
      const slash = path.indexOf("/");
      if (!dataUrl) continue;
      if (slash <= 0) {
        problems.push(`${moduleId}: ${path} isn't in a sprite folder. Copy it to one, such as map/${path}.`);
        continue;
      }
      writes.push({
        name: `${moduleId}: ${path}`,
        item: { kind: "sprite", moduleId, category: path.slice(0, slash), fileName: path.slice(slash + 1), dataUrl },
        done: () => loadSpriteDraft(moduleId, path) === dataUrl && discardSpriteDraft(moduleId, path),
      });
    }
  }

  const audio = await loadAudioDraft<{ tracks: Extract<PublishItem, { kind: "audio-index" }>["tracks"] }>();
  if (audio) {
    writes.push({
      name: "Soundtrack",
      item: { kind: "audio-index", tracks: audio.tracks },
      done: async () => {
        if (JSON.stringify(await loadAudioDraft()) === JSON.stringify(audio)) discardAudioDraft();
        invalidateSoundtrackCatalog();
      },
    });
  }

  const index = IS_REMOTE ? null : await loadIndexDraft<IndexFile>();
  if (index) {
    try {
      const saved = await savedIndex();
      if (scope === null) {
        writes.push({ name: "Module list", item: { kind: "index", content: index }, done: discardIndexDraft });
        for (const id of await modulesToDelete()) {
          writes.push({ name: id, item: { kind: "delete-module", moduleId: id }, done: () => discardAllDraftsFor(id) });
        }
      } else {
        // Saving inside a new module lists it, and leaves changes to
        // other modules' entries for the module list page.
        const entry = index.modules?.find((m) => m.id === scope);
        if (entry && !idsOf(saved).includes(scope)) {
          const next = { ...saved, modules: [...(saved.modules ?? []), entry] };
          writes.push({
            name: "Module list",
            item: { kind: "index", content: next },
            done: () => sameModules(index, next) && discardIndexDraft(),
          });
        }
      }
    } catch (e) {
      problems.push(`Module list: ${messageOf(e)}`);
    }
  }

  for (const id of refused) {
    problems.push(`${id}: only its owner can change it here. The game's own modules change through GitHub.`);
  }
  if (!writes.length) return problems;

  const { results } = await publishItems(writes.map((w) => w.item));
  for (const [i, w] of writes.entries()) {
    if (results[i]?.ok) await w.done();
    else problems.push(`${w.name}: ${results[i]?.error ?? "no answer"}`);
  }
  // The hosted module list follows the modules themselves, so its
  // draft only matters while a new module is still unsaved.
  if (IS_REMOTE && !listDraftKeys().some((d) => d.modelKey === MANIFEST_KEY)) discardIndexDraft();

  // The new files must be known before screens draw them again.
  if (scope !== null) await seedSpriteLayers(scope, await getEditorModuleSource().list()).catch(() => undefined);
  window.dispatchEvent(new Event(CHANGES_SAVED));
  return problems;
}

/** Throw away every unsaved change in scope. */
export async function discardChanges(scope: string | null): Promise<void> {
  await draftWorkSettled();
  const modules = new Set([...listDraftKeys().map((d) => d.moduleId), ...listSpriteDraftModules()]);
  if (scope === null) discardIndexDraft();
  else if (await isUnsavedModule(scope)) {
    const index = await loadIndexDraft<IndexFile>();
    await saveIndexDraft({ ...index, modules: (index?.modules ?? []).filter((m) => m.id !== scope) });
    await dropIndexDraftIfSaved();
  }
  for (const moduleId of [...modules].filter(inScope(scope))) {
    discardAllDraftsFor(moduleId);
    for (const path of listSpriteDrafts(moduleId)) discardSpriteDraft(moduleId, path);
    saveRuleWork(moduleId, {});
  }
  discardAudioDraft();
}
