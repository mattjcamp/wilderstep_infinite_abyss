/**
 * /editor/sim/fragments?m=<id> — Fragment Preview: the fragment
 * library with random token fills, for checking lines as they're
 * written. See src/editor/FragmentPreview.tsx.
 */
"use client";

import { Suspense } from "react";
import Link from "next/link";
import { FragmentPreview } from "@/editor/FragmentPreview";
import { EditorShell, useEditorModuleId } from "@/editor/editorShell";
import { editorModuleHref } from "@/editor/moduleRoutes";

function FragmentsPage() {
  const moduleId = useEditorModuleId();
  if (!moduleId) return null;
  return (
    <EditorShell moduleId={moduleId}>
      <div>
        <nav className="border-b border-parchment/10 bg-ink/40 px-4 py-2 text-xs text-parchment/50">
          <Link href={editorModuleHref(moduleId)} className="hover:text-parchment/80">
            {moduleId}
          </Link>
          <span className="mx-1">/</span>
          <span className="text-parchment/80">Fragment Preview</span>
        </nav>
        <FragmentPreview moduleId={moduleId} />
      </div>
    </EditorShell>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <FragmentsPage />
    </Suspense>
  );
}
