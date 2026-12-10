"use client";

/**
 * Writing prompts for the selected Story Board card (src/story/prompts.ts):
 * each string or hole on it as a small writing task with its context,
 * to copy to a writer, to write right here (saved into the record's
 * draft), or to mark written once the text is in the game.
 */

import { useState } from "react";
import { isDone, promptToText, type GiverWhich, type WritingPrompt } from "@/story/prompts";

const btn = "rounded border border-parchment/30 px-1.5 py-0.5 text-[12px] text-parchment hover:bg-ink/60";

export function StoryPrompts({
  prompts,
  busy,
  onToggleWritten,
  onSave,
}: {
  prompts: WritingPrompt[];
  busy: boolean;
  onToggleWritten: (id: string) => void;
  /** Save entered text into the prompt's target; resolves true when saved. */
  onSave: (p: WritingPrompt, text: string, giver: GiverWhich) => Promise<boolean>;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [writing, setWriting] = useState<{ id: string; text: string; giver: GiverWhich } | null>(null);
  const save = async (p: WritingPrompt) => {
    if (!writing?.text.trim()) return;
    if (await onSave(p, writing.text, writing.giver)) setWriting(null);
  };
  const open = prompts.filter((p) => !isDone(p));
  const done = prompts.filter(isDone);

  const copy = async (p: WritingPrompt) => {
    try {
      await navigator.clipboard.writeText(promptToText(p));
      setCopied(p.id);
      window.setTimeout(() => setCopied((c) => (c === p.id ? null : c)), 1500);
    } catch {
      window.prompt("Copy the prompt:", promptToText(p));
    }
  };

  if (!prompts.length) return <p className="text-[12px] text-parchment/60">Nothing to write for this card. Draw a string to make one.</p>;

  return (
    <div className="space-y-2">
      {open.length === 0 && <p className="text-[12px] text-parchment/60">All written.</p>}
      {open.map((p) => (
        <div key={p.id} className="rounded border border-amber-300/25 bg-ink/30 p-2">
          <p className="text-parchment/90">{p.task}</p>
          <p className="mt-0.5 text-[12px] text-parchment/55">
            Goes in: {p.lands} · {p.length}
          </p>
          <details className="mt-1 text-[12px] text-parchment/65">
            <summary className="cursor-pointer">Context</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {p.cards.map((c) => (
                <li key={c.id}>
                  <b>{c.label}</b> ({c.kind}){c.facts.length ? `: ${c.facts.join(" ")}` : ""}
                </li>
              ))}
            </ul>
          </details>
          {writing?.id === p.id && (
            <div className="mt-1.5 space-y-1.5">
              {p.target?.kind === "giver_dialog" && (
                <select className="rounded border border-parchment/20 bg-ink/60 px-1 py-0.5 text-[12px] text-parchment" value={writing.giver}
                  onChange={(e) => setWriting({ ...writing, giver: e.target.value as GiverWhich })}>
                  <option value="start">Add to the start dialog (offering the quest)</option>
                  <option value="end">Add to the end dialog (turning it in)</option>
                </select>
              )}
              <textarea autoFocus rows={5} value={writing.text} placeholder={`${p.length}. Blank lines split paragraphs.`}
                className="w-full rounded border border-parchment/20 bg-ink/60 px-2 py-1 text-parchment placeholder:text-parchment/40"
                onChange={(e) => setWriting({ ...writing, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Escape") { e.stopPropagation(); setWriting(null); }
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void save(p);
                }} />
              <div className="flex gap-1.5">
                <button className={btn} disabled={busy || !writing.text.trim()} onClick={() => void save(p)}
                  title="Saves into the record's draft (⌘Enter); publish it from that editor page">{busy ? "Saving…" : "Save"}</button>
                <button className={btn} onClick={() => setWriting(null)}>Cancel</button>
              </div>
            </div>
          )}
          <div className="mt-1.5 flex gap-1.5">
            {p.target && writing?.id !== p.id && (
              <button className={btn} onClick={() => setWriting({ id: p.id, text: "", giver: "start" })}>Write</button>
            )}
            <button className={btn} onClick={() => void copy(p)}>{copied === p.id ? "Copied" : "Copy"}</button>
            <button className={btn} title="The text is in the game, but the board can't find the names in it" onClick={() => onToggleWritten(p.id)}>
              Mark written
            </button>
          </div>
          {!p.target && (
            <p className="mt-1 text-[11px] text-parchment/45">No game record to write into yet — copy it, or build the card first.</p>
          )}
        </div>
      ))}
      {done.length > 0 && (
        <div className="text-[12px] text-parchment/55">
          <button className="underline" onClick={() => setShowDone(!showDone)}>
            {showDone ? "Hide" : "Show"} {done.length} written
          </button>
          {showDone && (
            <ul className="mt-1 space-y-1">
              {done.map((p) => (
                <li key={p.id}>
                  ✓ {p.fact}
                  {p.written ? (
                    <span className="block pl-3 text-parchment/45">in {p.written.where}: &ldquo;{p.written.quote}&rdquo;</span>
                  ) : (
                    <span className="pl-1">
                      (marked){" "}
                      <button className="underline" onClick={() => onToggleWritten(p.id)}>undo</button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
