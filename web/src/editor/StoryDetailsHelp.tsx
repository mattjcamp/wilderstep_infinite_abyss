"use client";

/** Story Details at hand while a beat is written: a "Suggest" button
 *  that offers lines for a text, and names for something new. */

import { createContext, useContext, useState } from "react";
import type { Adventure, LinkModel } from "@/adventures/adventure";
import { NO_DETAILS, suggestLines, suggestNames, type LineFor } from "@/adventures/beatDetails";
import type { StoryInput } from "@/story/derive";
import { small, type Rec } from "./adventureForms";

export const StoryDetailsContext = createContext(NO_DETAILS);

const SHOWN = 3;

export function SuggestLine({ use, adventure, beat, data, onPick }: {
  use: LineFor; adventure: Adventure; beat: Rec; data: StoryInput; onPick: (line: string) => void;
}) {
  const details = useContext(StoryDetailsContext);
  const [from, setFrom] = useState<number | null>(null);
  const lines = from === null ? [] : suggestLines(use, details, adventure, beat, data);
  if (!details.fragments.length) return null;
  if (from === null) return <button type="button" className={small} onClick={() => setFrom(0)}>Suggest a line</button>;
  return (
    <div className="space-y-1 rounded border border-parchment/15 p-2 text-sm">
      {lines.length ? lines.slice(from, from + SHOWN).map((line) => (
        <button key={line} type="button" className="block w-full rounded px-1 py-0.5 text-left text-parchment/85 hover:bg-parchment/10" onClick={() => { onPick(line); setFrom(null); }}>{line}</button>
      )) : <p className="text-parchment/60">No line fits yet. Choose who, what and where the goal is about first.</p>}
      <div className="flex gap-1.5">
        {lines.length > SHOWN ? <button type="button" className={small} onClick={() => setFrom(from + SHOWN < lines.length ? from + SHOWN : 0)}>Others</button> : null}
        <button type="button" className={small} onClick={() => setFrom(null)}>Close</button>
      </div>
    </div>
  );
}

/** Names for a new record; picking one makes it. */
export function SuggestNames({ model, data, onPick }: { model: LinkModel; data: StoryInput; onPick: (name: string) => void }) {
  const details = useContext(StoryDetailsContext);
  const names = suggestNames(details, model, data);
  const [from, setFrom] = useState(0);
  if (!names.length) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[13px] text-parchment/70">
      <span>Someone or something new:</span>
      {names.slice(from, from + 6).map((n) => <button key={n} type="button" className={small} onClick={() => onPick(n)}>+ {n}</button>)}
      {names.length > 6 ? <button type="button" className={small} onClick={() => setFrom(from + 6 < names.length ? from + 6 : 0)}>Others</button> : null}
    </div>
  );
}
