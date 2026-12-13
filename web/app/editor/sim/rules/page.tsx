/**
 * /editor/sim/rules?m=<id> — Rule Board: the story rules (the Story
 * Board's Ideas patterns) as Looks for / Adds boards.
 * See src/editor/RuleBoard.tsx.
 */
"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { RuleBoard } from "@/editor/RuleBoard";
import { EditorShell, useEditorModuleId } from "@/editor/editorShell";
import { editorModuleHref } from "@/editor/moduleRoutes";

function RulePage() {
  const moduleId = useEditorModuleId();
  const initialRule = useSearchParams().get("r");
  if (!moduleId) return null;
  return (
    <EditorShell moduleId={moduleId}>
      <div>
        <nav className="border-b border-parchment/10 bg-ink/40 px-4 py-2 text-xs text-parchment/50">
          <Link href={editorModuleHref(moduleId)} className="hover:text-parchment/80">
            {moduleId}
          </Link>
          <span className="mx-1">/</span>
          <span className="text-parchment/80">Story Situations</span>
        </nav>
        <RuleBoard moduleId={moduleId} initialRule={initialRule} />
      </div>
    </EditorShell>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RulePage />
    </Suspense>
  );
}
