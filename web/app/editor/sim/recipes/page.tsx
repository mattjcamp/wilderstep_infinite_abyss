/**
 * /editor/sim/recipes?m=<id> — Story Recipes: placeholder.
 * Recipes will combine Story Situations into reusable storyline
 * frameworks; a module's Story Board holds many storylines, each
 * written by hand or rolled from a recipe. Not designed yet.
 */
"use client";

import { Suspense } from "react";
import Link from "next/link";
import { EditorShell, useEditorModuleId } from "@/editor/editorShell";
import { editorModuleHref } from "@/editor/moduleRoutes";

function RecipesPage() {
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
          <span className="text-parchment/80">Story Recipes</span>
        </nav>
        <div className="p-4 max-w-3xl">
          <h1 className="font-display text-3xl text-parchment">Story Recipes</h1>
          <p className="mt-1 text-sm text-parchment/80">
            Combine story situations to create reusable frameworks for adventures.
          </p>
          <div className="mt-6 rounded border border-parchment/15 bg-ink/40 p-4 text-sm text-parchment/70">
            <p className="font-semibold text-parchment/85">Not built yet.</p>
            <p className="mt-2">Open questions for this step:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              <li>A recipe is one storyline&apos;s shape; a Story Board holds many storylines. What does a recipe record beyond its situations?</li>
              <li>Author recipes from scratch, or save one from a finished storyline on the Story Board?</li>
              <li>How does a roll choose a module&apos;s mix (one main storyline, a few side ones) and link them?</li>
            </ul>
          </div>
        </div>
      </div>
    </EditorShell>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <RecipesPage />
    </Suspense>
  );
}
