"use client";

/**
 * Save and Discard: the editor's only controls for unsaved changes.
 * They sit at the top of the left toolbar and appear when something in
 * the module (or, on the module list, in any module) has changed.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { DRAFTS_CHANGED, hasUnstoredDrafts } from "@/data_model/draft";
import { probePublishServer, publishSignInUrl } from "@/data_model/publishClient";
import { CHANGES_SAVED, discardChanges, isUnsavedModule, IS_REMOTE, listChanges, modulesToDelete, saveChanges, type Change } from "./saveChanges";

/** The unsaved changes in scope, kept up to date (other tabs too). */
function useChanges(scope: string | null): Change[] {
  const [changes, setChanges] = useState<Change[]>([]);
  useEffect(() => {
    const read = () =>
      setChanges((old) => {
        const next = listChanges(scope);
        return JSON.stringify(next) === JSON.stringify(old) ? old : next;
      });
    read();
    window.addEventListener(DRAFTS_CHANGED, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(DRAFTS_CHANGED, read);
      window.removeEventListener("storage", read);
    };
  }, [scope]);
  return changes;
}

/** Runs `fn` after each save, for screens that show what is on disk. */
export function useAfterSave(fn: () => void): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const run = () => latest.current();
    window.addEventListener(CHANGES_SAVED, run);
    return () => window.removeEventListener(CHANGES_SAVED, run);
  }, []);
}

/** "Adventures, Maps", or per module when several are listed. */
export function changeLines(changes: Change[], scope: string | null): string[] {
  if (scope !== null) return changes.map((c) => c.label);
  const byModule = new Map<string, string[]>();
  for (const c of changes) byModule.set(c.moduleId ?? "", [...(byModule.get(c.moduleId ?? "") ?? []), c.label]);
  return [...byModule].map(([id, labels]) => (id ? `${id}: ${labels.join(", ")}` : labels.join(", ")));
}

export function SaveToolbar({ scope, className = "" }: { scope: string | null; className?: string }) {
  const changes = useChanges(scope);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<{ text: string; signIn?: boolean } | null>(null);
  const unstored = changes.length > 0 && hasUnstoredDrafts();

  // A new edit replaces "Saved".
  useEffect(() => {
    if (changes.length) setSaved(false);
  }, [changes]);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 3000);
    return () => clearTimeout(t);
  }, [saved]);
  useEffect(() => {
    if (!unstored) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unstored]);

  const save = useCallback(async () => {
    setBusy(true);
    setProblem(null);
    try {
      const server = await probePublishServer();
      if (!server.available) {
        setProblem({
          text: IS_REMOTE
            ? "Can't reach the server. Your changes are kept in this browser; try again in a moment."
            : "The save server isn't running. Start the game with npm run dev:all, then press Save again.",
        });
        return;
      }
      if (!server.authenticated) {
        setProblem({ text: "Sign in to save. Your changes are kept in this browser.", signIn: true });
        return;
      }
      if (scope === null) {
        const gone = await modulesToDelete();
        if (gone.length && !window.confirm(`Saving deletes these module folders from disk: ${gone.join(", ")}.\n\nContinue?`)) return;
      }
      const failed = await saveChanges(scope, server.handle);
      if (failed.length) setProblem({ text: `Not saved:\n${failed.join("\n")}` });
      else setSaved(true);
    } catch (e) {
      setProblem({ text: `Couldn't save: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  }, [scope]);

  const discard = async () => {
    setBusy(true);
    try {
      const isNew = scope !== null && (await isUnsavedModule(scope));
      const ok = window.confirm(
        (isNew ? `"${scope}" has never been saved, so discarding removes the whole module.\n\n` : "Discard these unsaved changes?\n\n") +
          changeLines(changes, scope).join("\n") +
          "\n\nThis can't be undone.",
      );
      if (!ok) return;
      await discardChanges(scope);
      // Start the page over, so no screen still holds the old edits.
      if (isNew) window.location.assign(window.location.pathname.replace(/\/editor\/.*$/, "/editor"));
      else window.location.reload();
    } catch (e) {
      setProblem({ text: `Couldn't discard: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  if (!changes.length && !saved && !problem) return null;
  return (
    <section aria-label="Unsaved changes" className={`rounded border border-ember/40 bg-ember/10 p-2 text-[13px] ${className}`}>
      {changes.length ? (
        <>
          <p className="font-semibold text-parchment">Unsaved changes</p>
          <ul className="mt-0.5 max-h-28 overflow-y-auto break-words text-parchment/75">
            {changeLines(changes, scope).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => void save()} disabled={busy}
              className="flex-1 rounded border border-ember/60 bg-ember/40 px-2 py-1 text-sm text-parchment hover:bg-ember/60 disabled:opacity-40">
              {busy ? "Working…" : "Save"}
            </button>
            <button type="button" onClick={() => void discard()} disabled={busy}
              className="flex-1 rounded border border-parchment/30 px-2 py-1 text-sm text-parchment/90 hover:bg-ink/40 disabled:opacity-40">
              Discard
            </button>
          </div>
        </>
      ) : saved ? (
        <p role="status" className="text-parchment">Saved</p>
      ) : null}
      {unstored ? (
        <p className="mt-2 text-parchment/85">These changes are too big for the browser to keep. Save before you close this page.</p>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-2 whitespace-pre-line break-words text-parchment">
          {problem.text}{" "}
          {problem.signIn ? <a href={publishSignInUrl()} className="font-semibold underline">Sign in</a> : null}
        </p>
      ) : null}
    </section>
  );
}
