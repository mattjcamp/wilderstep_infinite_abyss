/**
 * /editor/sim/adventure?m=<id> — Adventure Roll: a whole adventure
 * outline rolled from the fragment library, for judging fragments in
 * context. See src/editor/AdventureRollPreview.tsx.
 */
"use client";

import { Suspense } from "react";
import Link from "next/link";
import { AdventureRollPreview } from "@/editor/AdventureRollPreview";
import { EditorShell, useEditorModuleId } from "@/editor/editorShell";
import { editorModuleHref } from "@/editor/moduleRoutes";

function AdventurePage() {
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
          <span className="text-parchment/80">Adventure Roll</span>
        </nav>
        <AdventureRollPreview moduleId={moduleId} />
      </div>
    </EditorShell>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AdventurePage />
    </Suspense>
  );
}
