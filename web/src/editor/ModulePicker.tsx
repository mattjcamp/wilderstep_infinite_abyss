"use client";

/**
 * Module picker — fetches the list of known modules at runtime via
 * StaticModuleSource and renders a card per module. Clicking a card
 * routes to /editor/[moduleId].
 *
 * Also hosts the "+ New module" form. Unsaved changes in any module
 * show in the Save toolbar on the left (app/editor/page.tsx).
 */

import { editorModuleHref } from "./moduleRoutes";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getEditorModuleSource } from "@/data_model/sourceConfig";
import {
  discardAllDraftsFor,
  loadDraft,
  loadIndexDraft,
  MANIFEST_KEY,
  saveIndexDraft,
} from "@/data_model/draft";
import type { ModuleSummary } from "@/data_model/ModuleSource";
import { deleteModule } from "@/data_model/publishClient";
import { withBasePath } from "@/util/basePath";
import {
  ModulePropertiesDialog,
  type ModulePropertiesPatch,
} from "./ModulePropertiesDialog";
import { NewModuleForm } from "./NewModuleForm";
import { saveModuleProperties } from "./moduleProperties";
import { dropIndexDraftIfSaved, listChanges } from "./saveChanges";
import { useAfterSave } from "./SaveToolbar";
import { usePublishServer } from "./usePublishServer";
import { ownerHandleOf } from "@/data_model/moduleIds";

/** Hosted (remote) mode gates module management by ownership; local dev
 *  (the on-disk publish-server) has no ownership, so anything goes. */
const IS_REMOTE = process.env.NEXT_PUBLIC_MODULE_SOURCE === "remote";

/** Role-based folders for the picker, in display order. */
type GroupKey = "mine" | "playable" | "library" | "theme" | "core";
const GROUP_ORDER: { key: GroupKey; label: string }[] = [
  { key: "mine", label: "My Modules" },
  { key: "playable", label: "Playable Adventures" },
  { key: "library", label: "Libraries" },
  { key: "theme", label: "Art Themes" },
  { key: "core", label: "Core" },
];

/** Which folder a module belongs in. Ownership wins over role: a module
 *  you own is always under "My Modules" regardless of its role. */
function moduleGroup(m: ModuleSummary, handle: string | null): GroupKey {
  if (IS_REMOTE && handle && ownerHandleOf(m.id) === handle) return "mine";
  if (m.role === "core") return "core";
  if (m.role === "library") return "library";
  if (m.role === "theme") return "theme";
  return "playable";
}

/** One module card. Properties/Delete appear only for modules the user
 *  can edit/delete (own @handle in hosted mode; any non-core locally). */
function ModuleCard({
  m,
  handle,
  onEdit,
  onDelete,
}: {
  m: ModuleSummary;
  handle: string | null;
  onEdit: (m: ModuleSummary) => void;
  onDelete: (m: ModuleSummary) => void;
}) {
  const changed = listChanges(m.id).some((c) => c.moduleId === m.id);
  // Default / any core module is protected — never deletable from the UI
  // (keeps the inheritance root intact for modules that extend it).
  const isProtected = m.id === "default" || m.role === "core";
  const canDelete = IS_REMOTE
    ? !!handle && ownerHandleOf(m.id) === handle
    : !isProtected;
  const canEditProps = IS_REMOTE
    ? !!handle && ownerHandleOf(m.id) === handle
    : true;
  return (
    <li className="relative">
      <Link
        href={editorModuleHref(m.id)}
        className="block rounded-md border border-parchment/20 bg-ink/40 p-4 pr-20 transition hover:border-parchment/40 hover:bg-ink/60"
      >
        <h2 className="font-display text-xl text-parchment">{m.title}</h2>
        <p className="mt-1 text-sm text-parchment/85">{m.description}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-parchment/70">
          <span>id: {m.id}</span>
          {m.author ? <span>by {m.author}</span> : null}
          {m.role ? (
            <span className="rounded bg-ember/30 px-2 py-0.5 text-parchment/90">
              {m.role}
            </span>
          ) : null}
          {changed ? (
            <span className="rounded bg-parchment/20 px-2 py-0.5 text-parchment/90">
              unsaved changes
            </span>
          ) : null}
          <span className="ml-auto uppercase tracking-wide text-parchment/60">
            v{m.version}
          </span>
        </div>
      </Link>
      <div className="absolute right-2 top-2 flex gap-1">
        {canEditProps ? (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onEdit(m);
            }}
            className="rounded border border-parchment/20 bg-ink/60 px-2 py-0.5 text-[13px] text-parchment/80 hover:border-parchment/50 hover:bg-ink/80 hover:text-parchment"
            title="Edit this module's metadata (title, description, author, version, role)."
          >
            Properties
          </button>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDelete(m);
            }}
            className="rounded border border-parchment/20 bg-ink/60 px-2 py-0.5 text-[13px] text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
            title="Remove this module and everything in it."
          >
            Delete
          </button>
        ) : null}
      </div>
    </li>
  );
}

interface IndexEntry {
  id: string;
  title?: string;
  role?: string;
}

interface IndexFile {
  _comment?: string;
  modules?: IndexEntry[];
}

type State =
  | { kind: "loading" }
  | {
      kind: "ok";
      modules: ModuleSummary[];
    }
  | { kind: "error"; message: string };

export function ModulePicker() {
  const { handle } = usePublishServer();
  // Folders start collapsed to draw attention to the player's own work;
  // "My Modules" starts expanded.
  const [collapsed, setCollapsed] = useState<Set<GroupKey>>(
    () => new Set(GROUP_ORDER.filter((g) => g.key !== "mine").map((g) => g.key)),
  );
  const [state, setState] = useState<State>({ kind: "loading" });
  const [creating, setCreating] = useState(false);
  /** The module whose Properties dialog is open, or null when no
   *  dialog is mounted. Holds the full summary so the dialog can
   *  seed itself without a second fetch. */
  const [editingModule, setEditingModule] = useState<ModuleSummary | null>(
    null,
  );

  const refresh = useCallback(() => {
    const src = getEditorModuleSource();
    src
      .list()
      .then((modules) => {
        setState({
          kind: "ok",
          modules,
        });
      })
      .catch((e: unknown) =>
        setState({
          kind: "error",
          message: e instanceof Error ? e.message : String(e),
        }),
      );
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);
  useAfterSave(refresh);

  const onDeleteModule = async (m: ModuleSummary) => {
    if (typeof window === "undefined") return;

    if (IS_REMOTE) {
      // Hosted: a real, ownership-enforced server delete — removes the
      // module's files AND its catalog entry. (The local index-draft
      // flow below only edits an in-browser index; it can't remove a
      // hosted module.)
      const ok = window.confirm(
        `Delete module "${m.title ?? m.id}"?\n\n` +
          `This permanently removes the module (${m.id}) and ` +
          `everything in it from the hosted catalog. It can't be undone.`,
      );
      if (!ok) return;
      try {
        await deleteModule(m.id);
      } catch (e) {
        window.alert(
          `Couldn't delete ${m.id}: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
        return;
      }
      // Keep the editor view consistent: drop it from any pending index
      // draft (the editor prefers drafts) and discard its model drafts.
      const indexDraft = await loadIndexDraft<IndexFile>();
      if (indexDraft) {
        await saveIndexDraft({
          ...indexDraft,
          modules: (indexDraft.modules ?? []).filter((e) => e.id !== m.id),
        });
      }
      discardAllDraftsFor(m.id);
      refresh();
      return;
    }

    const ok = window.confirm(
      `Delete module "${m.id}"?

` +
        `Unsaved changes in it are dropped now. Its folder is deleted from disk when you press Save; Discard brings the module back.`,
    );
    if (!ok) return;

    // Build the next index from whatever's current (draft if present,
    // else the on-disk index reconstructed from the current summary list).
    const currentIndex =
      (await loadIndexDraft<IndexFile>()) ?? {
        modules: state.kind === "ok"
          ? state.modules.map((s) => ({
              id: s.id,
              title: s.title,
              role: s.role,
            }))
          : [],
      };
    const nextEntries = (currentIndex.modules ?? []).filter(
      (e) => e.id !== m.id,
    );
    await saveIndexDraft({
      _comment:
        currentIndex._comment ??
        "Modules index — written by the editor.",
      modules: nextEntries,
    });
    discardAllDraftsFor(m.id);
    // A module that was never saved leaves nothing behind to save.
    await dropIndexDraftIfSaved().catch(() => undefined);
    refresh();
  };

  /** Save the Module Properties dialog's edits into a manifest draft.
   *  Starts from the existing on-disk manifest (or its current draft if
   *  one is already pending) so untouched fields — `extends`, `uses`,
   *  any future additions — survive the round-trip. */
  const onSaveModuleAttrs = async (
    m: ModuleSummary,
    patch: ModulePropertiesPatch,
  ) => {
    // Existing draft takes priority over the on-disk manifest; the
    // draft IS the source of truth once one exists. Falls back to the
    // deployed file so untouched fields aren't lost on first edit.
    let current: Record<string, unknown> | null = await loadDraft<
      Record<string, unknown>
    >(m.id, MANIFEST_KEY);
    if (!current) {
      try {
        const r = await fetch(
          withBasePath(`/modules/${m.id}/module.json`),
          { cache: "no-store" },
        );
        if (r.ok) current = (await r.json()) as Record<string, unknown>;
      } catch {
        // If the on-disk fetch fails we still have the summary in hand;
        // build a manifest from that so the save isn't blocked.
        current = null;
      }
    }
    await saveModuleProperties(m.id, current, patch);
    setEditingModule(null);
    refresh();
  };

  if (state.kind === "loading") {
    return <p className="text-parchment/80">Loading modules…</p>;
  }
  if (state.kind === "error") {
    return (
      <div>
        <p className="text-ember">Failed to list modules.</p>
        <p className="mt-2 font-mono text-sm text-parchment/80">
          {state.message}
        </p>
      </div>
    );
  }

  const modules = state.modules;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-parchment/80">
          {modules.length} module{modules.length === 1 ? "" : "s"} known.
        </p>
        <div className="flex items-center gap-2">
          {!creating ? (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="rounded border border-ember/50 bg-ember/25 px-3 py-1 text-sm text-parchment hover:bg-ember/40"
            >
              + New module
            </button>
          ) : null}
        </div>
      </div>

      {creating ? (
        <NewModuleForm
          existingModules={modules}
          onCreated={() => {
            setCreating(false);
            refresh();
          }}
          onCancel={() => setCreating(false)}
        />
      ) : null}

      {modules.length === 0 ? (
        <p className="text-parchment/80">No modules found.</p>
      ) : (
        <div className="flex flex-col gap-6">
          {GROUP_ORDER.map(({ key, label }) => {
            const group = modules.filter((m) => moduleGroup(m, handle) === key);
            // "My Modules" stays visible even when empty (for signed-in
            // users) with a create prompt; other folders hide when empty.
            const mineEmptyState = key === "mine" && IS_REMOTE && !!handle;
            if (group.length === 0 && !mineEmptyState) return null;
            const isCollapsed = collapsed.has(key);
            return (
              <section key={key}>
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    })
                  }
                  className="flex w-full items-center gap-2 border-b border-parchment/10 pb-1 text-left text-parchment/85 hover:text-parchment"
                >
                  <span className="w-3 text-parchment/50">
                    {isCollapsed ? "▸" : "▾"}
                  </span>
                  <span className="font-display text-lg">{label}</span>
                  <span className="text-sm text-parchment/45">
                    {group.length}
                  </span>
                </button>
                {!isCollapsed ? (
                  group.length > 0 ? (
                    <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                      {group.map((m) => (
                        <ModuleCard
                          key={m.id}
                          m={m}
                          handle={handle}
                          onEdit={setEditingModule}
                          onDelete={onDeleteModule}
                        />
                      ))}
                    </ul>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCreating(true)}
                      className="mt-3 flex w-full flex-col items-center gap-1 rounded-md border border-dashed border-ember/40 bg-ink/30 p-6 text-center transition hover:border-ember hover:bg-ember/10"
                    >
                      <span className="font-display text-lg text-parchment">
                        + Create your first module
                      </span>
                      <span className="text-sm text-parchment/60">
                        You haven&apos;t made any modules yet — start your own
                        adventure.
                      </span>
                    </button>
                  )
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      {editingModule ? (
        <ModulePropertiesDialog
          initial={editingModule}
          themes={
            state.kind === "ok"
              ? state.modules.filter((x) => x.role === "theme")
              : []
          }
          onSave={(patch) => onSaveModuleAttrs(editingModule, patch)}
          onClose={() => setEditingModule(null)}
        />
      ) : null}
    </div>
  );
}
