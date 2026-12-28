"use client";

/**
 * Where the person of a "meet" goal stands, and a dialog to put them
 * somewhere: pick a map, click a cell. Used by both beat forms
 * (AdventuresBrowse, BeatSettings). The rules are in adventures/placing.ts.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { blockedBecause, dungeonOf, placesOf, type Place } from "@/adventures/placing";
import { spriteUrl } from "@/data_model/spriteUrl";
import type { StoryInput } from "@/story/derive";
import { MapPickerField, type PickableMap } from "./MapPickerDialog";
import { editorMapHref } from "./moduleRoutes";
import { PickerDialogFrame } from "./PickerDialog";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const CELL = 24;
const btn = "rounded border border-parchment/30 px-2 py-1 text-sm text-parchment hover:bg-ink/60 disabled:opacity-40";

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
const personSprite = (npc: Rec | undefined) => {
  const s = str(npc?.sprite);
  return s && !s.includes("/") ? `person/${s}` : s;
};

/** The map as a picture. Clicking it picks a cell. */
function MapCells({ map, npcs, picked, sprite, onPick }: { map: Rec; npcs: Rec[]; picked: Place | null; sprite: string; onPick: (col: number, row: number) => void }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const grid = (Array.isArray(map.grid) ? map.grid : []) as Rec[][];
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  useEffect(() => {
    let cancelled = false;
    const people = new Map(npcs.map((n) => [str(n.id), personSprite(n)]));
    const layers = grid.flatMap((cells, row) => cells.flatMap((cell, col) =>
      [str(cell?.background_sprite), str(cell?.sprite), people.get(str(cell?.npc)) ?? ""].filter(Boolean).map((raw) => ({ raw, col, row }))));
    if (picked && sprite) layers.push({ raw: sprite, col: picked.col, row: picked.row });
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
      if (picked) {
        g.strokeStyle = "#e8c25a";
        g.lineWidth = 3;
        g.strokeRect(picked.col * CELL + 1.5, picked.row * CELL + 1.5, CELL - 3, CELL - 3);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [grid, height, npcs, picked, sprite, width]);
  return (
    <canvas ref={ref} width={width * CELL} height={height * CELL} aria-label={`Map of ${str(map.name) || str(map.id)}`} className="shrink-0 cursor-crosshair"
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        onPick(Math.floor((e.clientX - box.left) / CELL), Math.floor((e.clientY - box.top) / CELL));
      }} />
  );
}

export function PersonPlace({ moduleId, npcId, mapId, data, onPlace }: {
  moduleId: string;
  npcId: string;
  /** The map the beat names; the dialog opens on it. */
  mapId?: string;
  data: StoryInput;
  onPlace: (at: Place) => void;
}) {
  const [open, setOpen] = useState(false);
  const [onMap, setOnMap] = useState("");
  const [picked, setPicked] = useState<Place | null>(null);
  const npc = data.npcs.find((n) => n.id === npcId);
  if (!npc) return null;
  const name = str(npc.name) || npcId;
  const places = placesOf(npcId, data.maps);
  const dungeon = dungeonOf(npcId, data.dungeons);
  const mapName = (id: string) => str(data.maps.find((m) => m.id === id)?.name) || id;
  const map = data.maps.find((m) => m.id === onMap);
  const cell = picked && ((map?.grid as Rec[][] | undefined)?.[picked.row]?.[picked.col]);
  const blocked = picked ? blockedBecause(cell ?? undefined) : null;
  const verb = places.length === 1 ? "Move" : places.length ? "Add another place" : "Place on a map";
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-parchment/80">
      <span className={places.length || dungeon ? "" : "text-amber-200"}>
        {places.length ? <>{name} stands in {places.slice(0, 3).map((p, i) => (
          <span key={`${p.map}:${p.col}:${p.row}`}>{i ? ", " : ""}<Link className="underline" href={editorMapHref(moduleId, p.map)}>{mapName(p.map)}</Link> ({p.col}, {p.row})</span>
        ))}{places.length > 3 ? ` and ${places.length - 3} more places` : ""}.</>
          : dungeon ? `${name} is in the dungeon ${str(dungeon.name) || String(dungeon.id)}.`
          : `${name} isn't on any map yet.`}
      </span>
      <button type="button" className={btn} onClick={() => { setOnMap(mapId || places[0]?.map || ""); setPicked(null); setOpen(true); }}>{verb}…</button>
      {open ? (
        <PickerDialogFrame title={`Where does ${name} stand?`} onClose={() => setOpen(false)} toolbar={
          <>
            <MapPickerField className="w-full max-w-md" title="Map" value={onMap} maps={data.maps as unknown as PickableMap[]} onChange={(id) => { setOnMap(id); setPicked(null); }} />
            <span className={`mr-auto text-sm ${blocked ? "text-amber-200" : "text-parchment/80"}`} role="status">
              {!map ? "Choose a map." : !picked ? "Click the cell to stand on." : blocked ? `Column ${picked.col}, row ${picked.row}: ${blocked}. Pick another.` : `Column ${picked.col}, row ${picked.row}`}
            </span>
            <button type="button" className={`${btn} bg-ember/40`} disabled={!picked || !!blocked} onClick={() => { if (picked) onPlace(picked); setOpen(false); }}>
              {places.length === 1 ? "Move here" : "Place here"}
            </button>
          </>
        }>
          <p className="mb-2 text-[13px] text-parchment/65">
            {places.length === 1 ? `Moving ${name} takes them out of ${mapName(places[0].map)}, with any beat they give there. ` : ""}
            This changes the maps of this module only.
          </p>
          {map ? <MapCells map={map} npcs={data.npcs} picked={picked} sprite={personSprite(npc)} onPick={(col, row) => setPicked({ map: onMap, col, row })} /> : null}
        </PickerDialogFrame>
      ) : null}
    </div>
  );
}
