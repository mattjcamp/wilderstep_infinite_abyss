"use client";

/**
 * Where the person of a "meet" goal stands while the adventure runs,
 * chosen with SpotPicker. Used by the beat form (BeatEditor) and
 * the "still missing" list. The rules are in adventures/placing.ts.
 */

import { dungeonOf, placesOf, type Place } from "@/adventures/placing";
import { spotOf } from "@/play/adventurePlaces";
import type { StoryInput } from "@/story/derive";
import { personSprite, SpotButton, spotButton, SpotText } from "./SpotPicker";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function PersonPlace({ moduleId, step, beatId, data, onPlace, buttonOnly }: {
  moduleId: string;
  /** The "meet" step. */
  step: Rec;
  beatId: string;
  data: StoryInput;
  /** A spot for while the adventure runs; null = where they live. */
  onPlace: (at: Place | null) => void;
  buttonOnly?: boolean;
}) {
  const npcId = str(step.npc_id);
  const npc = data.npcs.find((n) => n.id === npcId);
  if (!npc) return null;
  const name = str(npc.name) || npcId;
  const spot = spotOf(step);
  const homes = placesOf(npcId, data.maps);
  const dungeon = dungeonOf(npcId, data.dungeons);
  const mapName = (id: string) => str(data.maps.find((m) => m.id === id)?.name) || id;
  const place = (p: Place) => <SpotText moduleId={moduleId} maps={data.maps} at={p} />;
  if (dungeon && !spot) return <p className="text-[13px] text-parchment/80">{name} is in the dungeon {str(dungeon.name) || String(dungeon.id)}.</p>;
  const mine = data.quests.find((q) => q.id === beatId)?.adventure_id;
  const rivals = spot ? [...new Set(data.quests.filter((q) => q.adventure_id !== mine && (Array.isArray(q.steps) ? (q.steps as Rec[]) : []).some((s) => s.npc_id === npcId && spotOf(s))).map((q) => str(q.adventure)))] : [];
  const button = (
    <SpotButton label={spot ? "Change…" : "Place for this adventure…"} title={`Where does ${name} stand?`} use="person" data={data}
      note={<>{name} stands here from the adventure&apos;s first beat until it ends. The map itself doesn&apos;t change.</>}
      map={spot?.map || str(step.map_id) || homes[0]?.map} spots={spot ? [spot] : []} sprite={personSprite(npc)} mine={(cell) => cell.npc === npcId}
      onPick={(_map, [at]) => onPlace(at)} />
  );
  if (buttonOnly) return button;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-parchment/80">
      <span className={spot || homes.length ? "" : "text-amber-200"}>
        {spot ? <>{name} stands in {place(spot)} while this adventure runs{homes.length === 1 ? <>, then goes home to {mapName(homes[0].map)}</> : ""}.</>
          : homes.length ? <>{name} lives in {homes.slice(0, 3).map((p, i) => <span key={`${p.map}:${p.col}:${p.row}`}>{i ? ", " : ""}{place(p)}</span>)}{homes.length > 3 ? ` and ${homes.length - 3} more places` : ""}.</>
          : `${name} isn't on any map yet.`}
        {rivals.length ? <span className="text-amber-200"> {rivals.join(" and ")} also places {name}: if both run at once, the one that started first has them.</span> : null}
      </span>
      {button}
      {spot ? <button type="button" className={spotButton} onClick={() => onPlace(null)}>{homes.length ? "Leave at home" : "Clear"}</button> : null}
    </div>
  );
}
