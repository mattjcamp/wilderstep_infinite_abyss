"use client";

/**
 * The notice boards a beat is posted on, picked from the boards that
 * stand on the module's maps. A board drawn on
 * a map without an id gets one when it is picked (adventures/placing.ts).
 */

import { useMemo, useState } from "react";
import { boardsOn, newBoardId, withBoardId, type Board } from "@/adventures/placing";
import { spriteUrl } from "@/data_model/spriteUrl";
import type { StoryInput } from "@/story/derive";
import { matchesQuery, PickerDialogFrame } from "./PickerDialog";
import { spotButton, SpotText } from "./SpotPicker";

type Rec = Record<string, unknown>;

export function BoardPicker({ moduleId, boards, data, onPost, editMaps, startOpen = false }: {
  moduleId: string;
  /** Board ids the beat is posted on. */
  boards: readonly string[];
  data: Pick<StoryInput, "maps">;
  onPost: (id: string, add: boolean) => void;
  editMaps: (fn: (maps: Rec[]) => Rec[]) => void;
  /** Show the list at once. */
  startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const [q, setQ] = useState("");
  const all = useMemo(() => boardsOn(data.maps), [data.maps]);
  const mapName = (id: string) => String(data.maps.find((m) => m.id === id)?.name || id);
  const options = all.filter((b) => !(b.id && boards.includes(b.id)) && matchesQuery(`${mapName(b.at.map)} ${b.id}`, q));
  const close = () => {
    setOpen(false);
    setQ("");
  };
  const pick = (b: Board) => {
    const id = b.id || newBoardId(data.maps, b.at);
    if (!b.id) editMaps((maps) => withBoardId(maps, b.at, id));
    onPost(id, true);
    close();
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-parchment/80">
      {boards.map((id) => {
        const at = all.filter((b) => b.id === id);
        return (
          <span key={id} className="inline-flex items-center gap-1.5 rounded border border-parchment/25 px-1.5 py-1">
            {at.length ? <span>{at.map((b, i) => <span key={i}>{i ? ", " : ""}<SpotText moduleId={moduleId} maps={data.maps} at={b.at} /></span>)}</span>
              : <span className="text-amber-200">“{id}” isn’t on any map</span>}
            <button type="button" title="Take it off this board" aria-label={`Take it off ${id}`} className="text-parchment/60 hover:text-parchment" onClick={() => onPost(id, false)}>✕</button>
          </span>
        );
      })}
      <button type="button" className={spotButton} onClick={() => setOpen(true)}>{boards.length ? "Add another…" : "Choose a notice board…"}</button>
      {open ? (
        <PickerDialogFrame title="Notice boards" count={`${options.length}`} search={q} onSearch={setQ} onClose={close}>
          <ul className="grid gap-1 sm:grid-cols-2">
            {options.map((b) => (
              <li key={`${b.at.map}:${b.at.col}:${b.at.row}`}>
                <button type="button" className="flex w-full items-center gap-2 rounded border border-parchment/10 px-2 py-1 text-left text-sm text-parchment hover:border-parchment/50 hover:bg-ink/60" onClick={() => pick(b)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {b.sprite ? <img src={spriteUrl(b.sprite)} alt="" className="h-7 w-7 shrink-0 object-contain [image-rendering:pixelated]" /> : <span className="h-7 w-7 shrink-0" />}
                  <span className="min-w-0 flex-1 truncate">{mapName(b.at.map)} <span className="text-parchment/60">({b.at.col}, {b.at.row})</span></span>
                  <span className="truncate text-[12px] text-parchment/50">{b.id || "not used yet"}</span>
                </button>
              </li>
            ))}
          </ul>
          {!options.length ? <p className="text-sm text-parchment/60">{all.length ? "Nothing matches." : "No map has a notice board. Paint the notice board tile on one in the Map Editor."}</p> : null}
        </PickerDialogFrame>
      ) : null}
    </div>
  );
}
