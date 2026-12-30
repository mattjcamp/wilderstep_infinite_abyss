"use client";

/**
 * Shared editor-shell conventions — P4 of the usability audit
 * (docs/dev_guides/editor_usability_audit.md).
 *
 * Every browse surface used to phrase its own delete confirms; this
 * module is the single source for that copy:
 *
 *   - deleteRecordConfirmMessage names the thing being deleted and
 *     says the game keeps it until Save, every time.
 *
 * Save and Discard are not here: they live only in the left toolbar
 * (SaveToolbar.tsx), so a browse surface never adds its own.
 *
 * Conventions (also applied at the call sites):
 *   - Record-creation buttons read "+ New <Thing>" (singular label
 *     from singularModelLabel); additions INSIDE a record (steps,
 *     levels, dialog lines, list entries) read "+ Add <thing>".
 *   - The user-facing noun for a catalog row is the model's singular
 *     label, not "record".
 */

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { decodeModuleIdParam } from "./moduleRoutes";
import { Sidebar } from "./Sidebar";
import { seedSpriteLayers } from "@/data_model/spriteUrl";
import { getEditorModuleSource } from "@/data_model/sourceConfig";

/** Read the editor's module id from the `?m=` query, decoded. Redirects
 *  to the picker (`/editor`) when absent. Returns null until an id is
 *  present (caller renders nothing). Must be called inside a Suspense
 *  boundary — it reads useSearchParams (required for static export). */
export function useEditorModuleId(): string | null {
  const router = useRouter();
  const raw = useSearchParams().get("m");
  const moduleId = raw ? decodeModuleIdParam(raw) : "";
  useEffect(() => {
    if (!moduleId) router.replace("/editor");
  }, [moduleId, router]);
  return moduleId || null;
}

/**
 * EditorShell — the editor chrome (Sidebar + scrollable content area).
 *
 * Was `app/editor/[moduleId]/layout.tsx`, but the editor routes moved
 * to flat query-param routes (`/editor/module?m=…` etc.) so hosted
 * `@handle/slug` modules can be edited on the static export (a
 * `[moduleId]` segment only generates pages for build-time-known ids).
 * A Next route layout can't read the `?m=` query, so each query-param
 * page composes this shell explicitly.
 */
export function EditorShell({
  moduleId,
  children,
}: {
  moduleId: string;
  children: React.ReactNode;
}) {
  // Resolve this module's sprite layers (its own art, its art theme,
  // each parent's, then Default's) before any page renders a sprite —
  // spriteUrl() is synchronous and reads the seeded layers.
  const [spritesReady, setSpritesReady] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    // Draft-aware module list, so an unpublished theme pick in Module
    // Properties shows up in the editor straight away.
    void getEditorModuleSource()
      .list()
      .catch(() => undefined)
      .then((summaries) => seedSpriteLayers(moduleId, summaries))
      .finally(() => {
        if (!cancelled) setSpritesReady(moduleId);
      });
    return () => {
      cancelled = true;
    };
  }, [moduleId]);
  return (
    // h-screen (not min-h-screen) bounds the editor shell to the
    // viewport so the content area scrolls INSIDE itself rather than
    // growing the page — that's what lets a tall map canvas produce its
    // own scrollbar instead of the whole body scrolling.
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <Sidebar moduleId={moduleId} />
      <div className="min-w-0 flex-1 overflow-auto">
        {spritesReady === moduleId ? children : null}
      </div>
    </div>
  );
}

export function deleteRecordConfirmMessage(args: {
  /** Lower-case kind ("character", "map", "effect"). */
  kind: string;
  /** Display name / id of the thing being deleted. */
  name: string;
  /** Module file it lives in ("characters.json"). */
  fileName: string;
  /** Optional extra consequence sentence (e.g. "Removes the whole
   *  record including its levels."). Rendered before the standard
   *  consequence line. */
  detail?: string;
}): string {
  const { kind, name, fileName, detail } = args;
  return (
    `Delete ${kind} "${name}"?\n\n` +
    (detail ? `${detail} ` : "") +
    `Removes it from this module's ${fileName}. Nothing changes in ` +
    `the game until you press Save.`
  );
}
