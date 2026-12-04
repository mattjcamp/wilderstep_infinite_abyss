/**
 * /editor/sim/story?m=<id> — Story Board: the module's
 * story structure as a corkboard, read from its data.
 * See src/editor/StoryBoard.tsx.
 */
"use client";

import { Suspense } from "react";
import Link from "next/link";
import { StoryBoard } from "@/editor/StoryBoard";
import { EditorShell, useEditorModuleId } from "@/editor/editorShell";
import { editorModuleHref } from "@/editor/moduleRoutes";

function StoryPage() {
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
          <span className="text-parchment/80">Story Board</span>
        </nav>
        <StoryBoard moduleId={moduleId} />
      </div>
    </EditorShell>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <StoryPage />
    </Suspense>
  );
}
