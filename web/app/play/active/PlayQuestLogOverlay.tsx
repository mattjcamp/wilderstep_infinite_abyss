"use client";

/**
 * Quest log modal for phones, where the canvas-painted log would be too
 * small to read. Same content as PaintedQuestLog: one entry per
 * adventure with the beats taken so far as its goals (`@/play/questLog`).
 *
 * Read-only. Players don't manipulate quests from here — they
 * accept/turn-in through the in-world quest dialog.
 */

import { useEffect } from "react";
import { questLogEntries, questLogSections, type LogEntry, type QuestLogData } from "@/play/questLog";

export function PlayQuestLogOverlay({ onClose, ...data }: QuestLogData & { onClose: () => void }) {
  // ESC and Q close. Capture so the underlying sim's movement keys
  // don't fire under the modal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "q" || e.key === "Q") {
        e.stopPropagation();
        e.preventDefault();
        onClose();
      } else if (
        e.key === "ArrowUp" ||
        e.key === "ArrowDown" ||
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        e.key === "w" ||
        e.key === "a" ||
        e.key === "s" ||
        e.key === "d" ||
        e.key === "W" ||
        e.key === "A" ||
        e.key === "S" ||
        e.key === "D"
      ) {
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, [onClose]);

  const sections = questLogSections(questLogEntries(data));

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="phone-readable max-h-[90dvh] w-full max-w-2xl overflow-auto rounded-lg border border-parchment/20 bg-ink/95 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-parchment/15 px-3 py-1.5">
          <h2 className="font-display text-3xl text-parchment">
            Quest Log
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-parchment/20 px-3 py-1 text-base text-parchment/70 hover:bg-ink/40"
            title="Close (Q or ESC)"
          >
            Close
          </button>
        </div>
        <div className="p-3">
          {data.acceptedQuests.length === 0 ? (
            <p className="text-lg text-parchment/60">
              You haven&apos;t accepted any quests yet. Look for quest
              givers in towns and dungeons.
            </p>
          ) : (
            <div className="space-y-4">
              {sections.map((s) => (
                <section key={s.title}>
                  <h3 className="text-base uppercase tracking-wide text-amber-300">{s.title}</h3>
                  <ul className="mt-1 space-y-2">
                    {s.entries.map((e) => <Entry key={e.id} entry={e} />)}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Entry({ entry: e }: { entry: LogEntry }) {
  const tag = e.state === "rewards-pending" ? "text-amber-300" : e.state === "turned-in" ? "text-emerald-300" : "text-parchment/50";
  return (
    <li className="rounded border border-parchment/15 bg-ink/40 p-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-display text-xl text-parchment">{e.main ? "★ " : ""}{e.name}</span>
        <span className={`font-mono text-sm ${tag}`}>{e.status}</span>
      </div>
      {e.description ? <p className="mt-1 text-base text-parchment/60">{e.description}</p> : null}
      {e.learned ? <p className="mt-1 text-base italic text-amber-200/90">Learned: {e.learned}</p> : null}
      <ul className="mt-1 space-y-0.5">
        {e.goals.map((g) => (
          <li key={g.key} className={`text-base ${g.inner ? "ml-3" : ""}`}>
            <span className={`font-mono ${g.status === "done" ? "text-emerald-300" : g.status === "current" ? "text-amber-300" : "text-parchment/45"}`}>
              {g.status === "done" ? "✓" : g.status === "current" ? "→" : "·"} {g.name}
            </span>
            {g.details.map((d) => (
              <div key={d} className={`ml-3 italic ${g.status === "current" ? "text-parchment/75" : "text-parchment/45"}`}>{d}</div>
            ))}
            {g.learned ? <div className="ml-3 italic text-parchment/60">Learned: {g.learned}</div> : null}
          </li>
        ))}
      </ul>
    </li>
  );
}
