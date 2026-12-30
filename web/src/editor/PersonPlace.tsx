"use client";

/**
 * Where the person of a "meet" goal stands, or of a "free" goal is held,
 * while the adventure runs,
 * chosen with SpotPicker. Used by the beat form (BeatEditor) and
 * the "still missing" list. The rules are in adventures/placing.ts.
 */

import Link from "next/link";
import { dungeonFor, floorName, placesOf, type Floor, type Place } from "@/adventures/placing";
import { spotOf } from "@/play/adventurePlaces";
import type { StoryInput } from "@/story/derive";
import { editorModelHref } from "./moduleRoutes";
import { personSprite, SpotButton, spotButton, SpotText } from "./SpotPicker";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function PersonPlace({ moduleId, step, beatId, data, onPlace, buttonOnly }: {
  moduleId: string;
  /** The "meet" or "free" step. */
  step: Rec;
  beatId: string;
  data: StoryInput;
  /** A spot or a dungeon floor for while the adventure runs; null = where they live. */
  onPlace: (at: Place | Floor | null) => void;
  buttonOnly?: boolean;
}) {
  const npcId = str(step.npc_id);
  const npc = data.npcs.find((n) => n.id === npcId);
  if (!npc) return null;
  const name = str(npc.name) || npcId;
  const prisoner = step.kind === "free";
  const spot = spotOf(step);
  const floor = spot?.floor;
  const homes = placesOf(npcId, data.maps);
  const dungeon = dungeonFor(step, data.dungeons);
  const inDungeon = floor && data.dungeons.find((d) => d.id === floor.dungeon);
  const mapName = (id: string) => str(data.maps.find((m) => m.id === id)?.name) || id;
  const place = (p: Place) => <SpotText moduleId={moduleId} maps={data.maps} at={p} />;
  const toDungeon = (id: string, label: string) => <Link className="underline" href={editorModelHref(moduleId, "dungeons", { id })}>{label || id}</Link>;
  if (dungeon && !spot) return <p className="text-[13px] text-parchment/80">{name} is {prisoner ? "held prisoner" : ""} in {toDungeon(String(dungeon.id), str(dungeon.name))}.</p>;
  const mine = data.quests.find((q) => q.id === beatId)?.adventure_id;
  const rivals = spot ? [...new Set(data.quests.filter((q) => q.adventure_id !== mine && (Array.isArray(q.steps) ? (q.steps as Rec[]) : []).some((s) => s.npc_id === npcId && spotOf(s))).map((q) => str(q.adventure)))] : [];
  const button = (
    <SpotButton label={spot ? "Change…" : prisoner ? "Choose where…" : "Place for this adventure…"} title={prisoner ? `Where is ${name} held?` : `Where does ${name} stand?`} use="person" data={data}
      note={<>{name} {prisoner ? "is held" : "stands"} here from the adventure&apos;s first beat until {prisoner ? "the party frees them" : "it ends"}. The map itself doesn&apos;t change.</>}
      map={floor ? "" : spot?.map || str(step.map_id) || (prisoner ? "" : homes[0]?.map)} spots={spot && !floor ? [spot] : []} sprite={personSprite(npc)} mine={(cell) => cell.npc === npcId}
      floors={{ dungeons: data.dungeons, now: floor ?? null, onPick: onPlace }}
      onPick={(_map, [at]) => onPlace(at)} />
  );
  if (buttonOnly) return button;
  const where = floor ? <>{toDungeon(floor.dungeon, str(inDungeon?.name))} ({floorName(inDungeon, floor.level)})</> : spot ? place(spot) : null;
  const home = homes.length === 1 ? mapName(homes[0].map) : "";
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-parchment/80">
      <span className={spot || (homes.length && !prisoner) ? "" : "text-amber-200"}>
        {spot && prisoner ? <>{name} is held in {where} until the party frees them, then {home ? `goes home to ${home}` : homes.length ? "leaves" : "is gone unless another beat places them"}.</>
          : spot ? <>{name} stands in {where} while this adventure runs{home ? `, then goes home to ${home}` : ""}.</>
          : prisoner ? "Not held anywhere yet."
          : homes.length ? <>{name} lives in {homes.slice(0, 3).map((p, i) => <span key={`${p.map}:${p.col}:${p.row}`}>{i ? ", " : ""}{place(p)}</span>)}{homes.length > 3 ? ` and ${homes.length - 3} more places` : ""}.</>
          : `${name} isn't on any map yet.`}
        {rivals.length ? <span className="text-amber-200"> {rivals.join(" and ")} also places {name}: if both run at once, the one that started first has them.</span> : null}
      </span>
      {button}
      {spot ? <button type="button" className={spotButton} onClick={() => onPlace(null)}>{homes.length && !prisoner ? "Leave at home" : "Clear"}</button> : null}
    </div>
  );
}
