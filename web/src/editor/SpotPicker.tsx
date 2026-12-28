"use client";

/**
 * The one way to choose an exact spot in DM Mode's beats: pick a map,
 * click the cell. Used for people (PersonPlace), the goals that happen
 * somewhere (GoalPlace, below), and the trips and tile changes a beat
 * rewards (BeatSettings). What a cell can be used for is decided in
 * adventures/placing.ts.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { cellAt, goalPlaceProblem, goalSpots, goalSpotUse, spotBlocked, withGoalSpots, type Place, type SpotUse } from "@/adventures/placing";
import { spriteUrl } from "@/data_model/spriteUrl";
import type { StoryInput } from "@/story/derive";
import { MapPickerField, type PickableMap } from "./MapPickerDialog";
import { editorMapHref } from "./moduleRoutes";
import { PickerDialogFrame } from "./PickerDialog";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const CELL = 24;
export const spotButton = "rounded border border-parchment/30 px-2 py-1 text-sm text-parchment hover:bg-ink/60 disabled:opacity-40";
const same = (a: Place, b: Place) => a.map === b.map && a.col === b.col && a.row === b.row;

const images = new Map<string, Promise<HTMLImageElement | null>>();
const loadImage = (raw: string) => {
  const url = spriteUrl(raw);
  const known = images.get(url);
  if (known) return known;
  const loading = new Promise<HTMLImageElement | null>((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
  images.set(url, loading);
  return loading;
};
export const personSprite = (npc: Rec | undefined) => {
  const s = str(npc?.sprite);
  return s && !s.includes("/") ? `person/${s}` : s;
};

/** The map as a picture. Clicking it picks a cell. */
function MapCells({ map, npcs, picked, sprite, onPick }: { map: Rec; npcs: Rec[]; picked: readonly Place[]; sprite: string; onPick: (col: number, row: number) => void }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const grid = (Array.isArray(map.grid) ? map.grid : []) as Rec[][];
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  useEffect(() => {
    let cancelled = false;
    const people = new Map(npcs.map((n) => [str(n.id), personSprite(n)]));
    const layers = grid.flatMap((cells, row) => cells.flatMap((cell, col) =>
      [str(cell?.background_sprite), str(cell?.sprite), people.get(str(cell?.npc)) ?? ""].filter(Boolean).map((raw) => ({ raw, col, row }))));
    if (sprite) for (const p of picked) layers.push({ raw: sprite, col: p.col, row: p.row });
    const wanted = [...new Set(layers.map((l) => l.raw))];
    void Promise.all(wanted.map(loadImage)).then((loaded) => {
      const g = ref.current?.getContext("2d");
      if (cancelled || !g) return;
      const byRaw = new Map(wanted.map((raw, i) => [raw, loaded[i]]));
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, width * CELL, height * CELL);
      for (const l of layers) {
        const img = byRaw.get(l.raw);
        if (img) g.drawImage(img, l.col * CELL, l.row * CELL, CELL, CELL);
      }
      g.strokeStyle = "#e8c25a";
      g.lineWidth = 3;
      for (const p of picked) g.strokeRect(p.col * CELL + 1.5, p.row * CELL + 1.5, CELL - 3, CELL - 3);
    });
    return () => {
      cancelled = true;
    };
  }, [grid, height, npcs, picked, sprite, width]);
  return (
    <canvas ref={ref} width={width * CELL} height={height * CELL} aria-label={`Map of ${str(map.name) || str(map.id)}`} className="shrink-0 cursor-crosshair [image-rendering:pixelated]"
      onClick={(e) => {
        const { col, row } = cellAt({ x: e.clientX, y: e.clientY }, e.currentTarget.getBoundingClientRect(), width, height);
        onPick(col, row);
      }} />
  );
}

/** A map and a cell of it, as text that links to the map. */
export function SpotText({ moduleId, maps, at }: { moduleId: string; maps: readonly Rec[]; at: Place }) {
  return <><Link className="underline" href={editorMapHref(moduleId, at.map)}>{str(maps.find((m) => m.id === at.map)?.name) || at.map}</Link> ({at.col}, {at.row})</>;
}

export function SpotButton({ label, title, note, use, data, map, spots, count = 1, sprite = "", mine, wholeMap, onPick }: {
  /** The button that opens the dialog. */
  label: string;
  title: string;
  note?: ReactNode;
  use: SpotUse;
  data: Pick<StoryInput, "maps" | "npcs">;
  /** The map to open on. */
  map?: string;
  /** Where it is now. */
  spots?: readonly Place[];
  /** How many cells may be chosen. */
  count?: number;
  /** Drawn on the chosen cells. */
  sprite?: string;
  /** A cell that may be used although something is on it. */
  mine?: (cell: Rec) => boolean;
  /** Offered when no exact cell is needed, e.g. "Anywhere on this map". */
  wholeMap?: string;
  onPick: (map: string, cells: Place[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [onMap, setOnMap] = useState("");
  const [chosen, setChosen] = useState<Place[] | null>(null);
  const picked = chosen ?? (spots ?? []).filter((p) => p.map === onMap).slice(0, count);
  const target = data.maps.find((m) => m.id === onMap);
  const whyNot = (p: Place) => {
    const cell = (target?.grid as Rec[][] | undefined)?.[p.row]?.[p.col];
    return cell && mine?.(cell) ? null : spotBlocked(data.maps, p, use);
  };
  const bad = picked.find(whyNot);
  const done = (cells: Place[]) => {
    onPick(onMap, cells);
    setOpen(false);
  };
  const pick = (col: number, row: number) => {
    const p = { map: onMap, col, row };
    if (count === 1) return setChosen([p]);
    // Click a chosen cell to take it back; a bad one gives way to the next click.
    const rest = picked.filter((x) => !whyNot(x) && !same(x, p));
    setChosen(picked.some((x) => same(x, p)) ? rest : [...rest, p].slice(-count));
  };
  const at = (p: Place) => `Column ${p.col}, row ${p.row}`;
  return (
    <>
      <button type="button" className={spotButton} onClick={() => { setOnMap(map || spots?.[0]?.map || ""); setChosen(null); setOpen(true); }}>{label}</button>
      {open ? (
        <PickerDialogFrame title={title} onClose={() => setOpen(false)} toolbar={
          <>
            <MapPickerField className="w-full max-w-md" title="Map" value={onMap} maps={data.maps as unknown as PickableMap[]} onChange={(id) => { setOnMap(id); setChosen(null); }} />
            <span className={`mr-auto text-sm ${bad ? "text-amber-200" : "text-parchment/80"}`} role="status">
              {!target ? "Choose a map."
                : bad ? `${at(bad)}: ${whyNot(bad)}. Pick another.`
                : count > 1 ? `${picked.length} of ${count} spots chosen.${picked.length ? " Click one again to take it back." : " Click the map."}`
                : picked.length ? at(picked[0]) : "Click a cell."}
            </span>
            {wholeMap ? <button type="button" className={spotButton} disabled={!target} onClick={() => done([])}>{wholeMap}</button> : null}
            <button type="button" className={`${spotButton} bg-ember/40`} disabled={!picked.length || !!bad} onClick={() => done(picked)}>Place here</button>
          </>
        }>
          {note ? <p className="mb-2 text-[13px] text-parchment/65">{note}</p> : null}
          {target ? <MapCells map={target} npcs={data.npcs} picked={picked} sprite={sprite} onPick={pick} /> : null}
        </PickerDialogFrame>
      ) : null}
    </>
  );
}

/** Where a fight, an item or a place to reach is: what is set now, and the button to change it. */
export function GoalPlace({ moduleId, step, data, onChange, buttonOnly }: {
  moduleId: string; step: Rec; data: StoryInput; onChange: (fn: (step: Rec) => Rec) => void; buttonOnly?: boolean;
}) {
  const use = goalSpotUse(step.kind);
  if (!use) return null;
  const count = use === "fight" ? Math.max(1, Number(step.count ?? 1)) : 1;
  const mapId = str(step.map_id);
  const mapName = str(data.maps.find((m) => m.id === mapId)?.name) || mapId;
  const spots = goalSpots(step);
  const problem = goalPlaceProblem(step, data.maps);
  const fight = data.encounters.find((e) => e.id === step.encounter_id);
  const item = data.items.find((i) => i.id === step.item_id);
  const icon = str(item?.icon);
  const what = use === "fight" ? str(fight?.name) || "The fight" : use === "item" ? str(item?.name) || "The item" : "The party";
  const button = (
    <SpotButton
      label={spots.length ? "Change…" : mapId && use !== "fight" ? "Choose the spot…" : mapId ? "Choose the spots…" : "Place on a map…"}
      title={use === "fight" ? `Where is ${what}?` : use === "item" ? `Where does ${what} lie?` : "Where must the party go?"}
      note={use === "fight" ? count > 1 ? `Choose up to ${count} spots, one for each fight; the rest appear at random. They appear when the beat starts. The map itself doesn't change.` : "It appears when the beat starts. The map itself doesn't change."
        : use === "item" ? "It appears when the beat starts. The map itself doesn't change." : "The beat is done when the party walks onto this cell."}
      use={use} data={data} map={mapId} spots={spots} count={count}
      sprite={use === "fight" ? str(fight?.monster_party_tile) : icon ? `item/${icon}.png` : ""}
      wholeMap={use === "fight" ? "Anywhere on this map" : undefined}
      onPick={(map, cells) => onChange((s) => withGoalSpots(s, map, cells))} />
  );
  if (buttonOnly) return button;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-parchment/80">
      <span className={problem ? "text-amber-200" : ""}>
        {!mapId ? (use === "fight" ? "No place set: it counts wherever the party wins it." : "Not placed yet.")
          : spots.length ? <>{what} {use === "fight" ? "is in" : use === "item" ? "lies in" : "must reach"} {spots.map((p, i) => <span key={i}>{i ? ", " : ""}<SpotText moduleId={moduleId} maps={data.maps} at={p} /></span>)}.</>
          : <>In <Link className="underline" href={editorMapHref(moduleId, mapId)}>{mapName}</Link>{use === "fight" ? ", at a random spot." : ": no exact spot yet."}</>}
        {problem && spots.length ? ` ${problem[0].toUpperCase()}${problem.slice(1)}.` : null}
      </span>
      {button}
      {mapId ? <button type="button" className={spotButton} onClick={() => onChange((s) => withGoalSpots(s, "", []))}>Clear</button> : null}
    </div>
  );
}
