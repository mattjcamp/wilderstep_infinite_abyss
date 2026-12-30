"use client";

/** What a beat pays when it is done, and what a single goal of it does
 *  at once: items, changed map tiles, a trip. Used by BeatEditor. */

import { useMemo } from "react";
import type { StoryInput } from "@/story/derive";
import { Field, Num } from "./adventureForms";
import { groupItemsByCategory } from "./itemTags";
import { SpotButton, SpotText } from "./SpotPicker";

interface TravelReward {
  map: string;
  col: number;
  row: number;
  message?: string;
}


interface TileOp {
  map: string;
  col: number;
  row: number;
}

interface TileAddOp extends TileOp {
  tile_id: string;
}

export interface Rewards {
  xp?: number;
  gold?: number;
  items?: string[];
  /** Goals only: items taken back from the party. */
  return_items?: string[];
  tile_add?: TileAddOp[];
  /** Send the party to a map cell at turn-in, after the other
   *  rewards land. */
  travel?: TravelReward;
}

interface ItemSummary {
  id: string;
  name?: string;
  /** Organizational tags from items.json — drive the picker's
   *  "Category › Type" optgroups. */
  category?: string;
  item_type?: string;
}

interface MapSummary {
  id: string;
  name?: string;
  /** Organizational tags from maps.json — drive the picker's
   *  tag-grouped optgroups (same ordering as the maps browse tree). */
  tags?: string[];
  description?: string;
  /** Grid size — lets the Travel reward flag an out-of-bounds cell. */
  width?: number;
  height?: number;
  /** How many OTHER maps have a link tile leading here. 0 = a hidden
   *  map only a quest Travel reward can reach. */
  linkedFrom?: number;
  /** True when this map has at least one link tile leading off it —
   *  i.e. a party sent here by a Travel reward has a way back out. */
  hasExit?: boolean;
}

/** The maps, with which can only be reached by a trip and which can't be left. */
function mapSummaries(maps: StoryInput["maps"]): MapSummary[] {
  const linkedFrom = new Map<string, Set<string>>();
  const hasExit = new Set<string>();
  for (const m of maps) {
    const id = String(m.id);
    for (const cell of ((m.grid as Array<Array<{ link?: { map_id?: string } | null } | null>> | undefined) ?? []).flat()) {
      const target = cell?.link?.map_id;
      if (!target) continue;
      hasExit.add(id);
      if (target !== id) linkedFrom.set(target, (linkedFrom.get(target) ?? new Set<string>()).add(id));
    }
  }
  return maps.map((m) => ({ ...(m as unknown as MapSummary), linkedFrom: linkedFrom.get(String(m.id))?.size ?? 0, hasExit: hasExit.has(String(m.id)) }));
}

/** `goal`: what one goal does at once, so no XP or gold, but it can
 *  take items back. */
export function RewardsEditor({ rewards, goal, moduleId, data, onUpdate }: {
  rewards: Rewards | undefined;
  goal?: boolean;
  moduleId: string;
  data: StoryInput;
  onUpdate: (rewards: Rewards | undefined) => void;
}) {
  const r = rewards ?? {};
  const maps = useMemo(() => mapSummaries(data.maps), [data.maps]);
  const items = data.items as unknown as ItemSummary[];
  const patch = (p: Partial<Rewards>) => {
    // Empty keys leave the file.
    const next = Object.fromEntries(Object.entries({ ...r, ...p }).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))) as Rewards;
    onUpdate(Object.keys(next).length ? next : undefined);
  };
  return (
    <div className="space-y-3">
      {goal ? null : (
        <div className="flex gap-3">
          <div className="w-24"><Field label="XP"><Num live label="XP" value={r.xp} onSave={(xp) => patch({ xp })} /></Field></div>
          <div className="w-24"><Field label="Gold"><Num live label="Gold" value={r.gold} onSave={(gold) => patch({ gold })} /></Field></div>
        </div>
      )}
      <ItemsList label="Items" items={r.items ?? []} catalog={items} onChange={(v) => patch({ items: v })} />
      {goal ? <ItemsList label="Items taken back" items={r.return_items ?? []} catalog={items} onChange={(v) => patch({ return_items: v })} /> : null}
      <TileOpsList label="Map tiles that change" ops={r.tile_add ?? []} moduleId={moduleId} data={data} withTileId onChange={(v) => patch({ tile_add: v as TileAddOp[] })} />
      <TravelEditor travel={r.travel} moduleId={moduleId} data={data} maps={maps} when={goal ? "as soon as this goal is done" : "when the beat is done"} onChange={(travel) => patch({ travel })} />
    </div>
  );
}

// ── Items reward list ───────────────────────────────────────────────

function ItemsList({
  items,
  catalog,
  onChange,
  label = "Items",
}: {
  items: string[];
  catalog: ItemSummary[];
  onChange: (next: string[]) => void;
  /** Section heading — defaults to "Items" (the grant list); the
   *  Return Items list passes "Return items". */
  label?: string;
}) {
  const updateAt = (idx: number, id: string) => {
    const next = items.slice();
    next[idx] = id;
    onChange(next);
  };
  const removeAt = (idx: number) => {
    const next = items.slice();
    next.splice(idx, 1);
    onChange(next);
  };
  const add = () => {
    onChange([...items, catalog[0]?.id ?? ""]);
  };
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-parchment/75">
          {label}
        </span>
        <button
          type="button"
          onClick={add}
          className="rounded border border-ember/50 bg-ember/20 px-2 py-0.5 text-xs text-parchment hover:bg-ember/40"
        >
          + Add
        </button>
      </div>
      {items.length === 0 ? null : (
        <ul className="mt-1 space-y-1">
          {items.map((id, i) => {
            const known = catalog.some((c) => c.id === id);
            return (
              <li key={i} className="flex items-center gap-2">
                <select
                  value={id}
                  onChange={(e) => updateAt(i, e.target.value)}
                  className="min-w-0 flex-1 rounded border border-parchment/20 bg-ink/50 px-2 py-1 font-mono text-[13px] text-parchment/90"
                >
                  {!known && id ? (
                    <option value={id}>(missing) {id}</option>
                  ) : null}
                  {!id ? (
                    <option value="">— choose an item —</option>
                  ) : null}
                  {groupItemsByCategory(catalog).map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.items.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name ?? c.id} ({c.id})
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => removeAt(i)}
                  className="rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ── Travel reward editor (quest- and step-level) ────────────────────
//
// One optional destination: map + cell + an optional line the giver
// says on the announcement placard. Shows link-graph hints so the
// author can see at a glance that (a) the destination really is
// hidden — nothing links in, so this reward is the only way there —
// and (b) it has a way back out, so the party isn't stranded.

function TravelEditor({
  travel,
  moduleId,
  data,
  maps,
  when,
  onChange,
}: {
  travel: TravelReward | undefined;
  moduleId: string;
  data: StoryInput;
  maps: MapSummary[];
  /** Copy for when the trip fires ("at turn-in", "when this step
   *  completes"). */
  when: string;
  onChange: (next: TravelReward | undefined) => void;
}) {
  if (!travel) {
    return (
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-parchment/75">
          A trip
        </span>
        <SpotButton
          label="+ Add"
          title={`Where is the party sent ${when}?`}
          use="arrive"
          data={data}
          onPick={(map, [at]) => onChange({ map, col: at.col, row: at.row })}
        />
      </div>
    );
  }

  const dest = maps.find((m) => m.id === travel.map);
  const patch = (p: Partial<TravelReward>) => {
    const next: TravelReward = { ...travel, ...p };
    if (!next.message) delete next.message;
    onChange(next);
  };
  const outOfBounds =
    !!dest &&
    typeof dest.width === "number" &&
    typeof dest.height === "number" &&
    (travel.col < 0 ||
      travel.row < 0 ||
      travel.col >= dest.width ||
      travel.row >= dest.height);

  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-parchment/75">
          A trip
        </span>
        <button
          type="button"
          onClick={() => onChange(undefined)}
          className="rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
        >
          Remove
        </button>
      </div>
      <p className="mt-1 text-xs text-parchment/65">
        Sends the party to this cell {when}. The player sees an
        announcement with the giver&apos;s message and a Travel button.
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-parchment/85">
        <span>{travel.map ? <SpotText moduleId={moduleId} maps={data.maps} at={travel} /> : "Nowhere yet"}</span>
        <SpotButton
          label="Change…"
          title={`Where is the party sent ${when}?`}
          use="arrive"
          data={data}
          spots={[travel]}
          onPick={(map, [at]) => patch({ map, col: at.col, row: at.row })}
        />
      </div>
      <textarea
        value={travel.message ?? ""}
        onChange={(e) => patch({ message: e.target.value })}
        placeholder="Optional line from the giver, e.g. “Take this chart — it leads to the Sunken Vault.”"
        rows={2}
        className="mt-1 w-full rounded border border-parchment/20 bg-ink/50 px-2 py-1 text-[13px] text-parchment/90"
      />
      <div className="mt-1 space-y-0.5 text-xs">
        {!travel.map ? (
          <p className="text-amber-200/90">Choose a destination map.</p>
        ) : !dest ? (
          <p className="text-amber-200/90">
            Unknown map id — not present in maps.json.
          </p>
        ) : (
          <>
            {outOfBounds ? (
              <p className="text-amber-200/90">
                ({travel.col}, {travel.row}) is outside {dest.name ?? dest.id}{" "}
                ({dest.width}×{dest.height}).
              </p>
            ) : null}
            {dest.linkedFrom === 0 ? (
              <p className="text-parchment/65">
                Nothing links to this map — this reward is the only way
                in.
              </p>
            ) : null}
            {dest.hasExit === false ? (
              <p className="text-amber-200/90">
                This map has no link tiles leading out — the party will
                be stranded unless something else gets them back.
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

// ── Tile-ops list (used by the tile_add rewards section) ────────────
// The component carries a `withTileId` flag for future tile-op kinds
// that might omit the replacement id, but today the only caller passes
// `withTileId={true}` — tile_add is the sole tile-mutation reward.

function TileOpsList({
  label,
  ops,
  moduleId,
  data,
  withTileId,
  onChange,
}: {
  label: string;
  ops: Array<TileOp | TileAddOp>;
  moduleId: string;
  data: StoryInput;
  withTileId: boolean;
  onChange: (next: Array<TileOp | TileAddOp>) => void;
}) {
  const updateAt = (
    idx: number,
    patch: Partial<TileAddOp>,
  ) => {
    const next = ops.slice();
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };
  const removeAt = (idx: number) => {
    const next = ops.slice();
    next.splice(idx, 1);
    onChange(next);
  };
  const add = (map: string, at: { col: number; row: number }) => {
    const base: TileOp = { map, col: at.col, row: at.row };
    if (withTileId) onChange([...ops, { ...base, tile_id: "" }]);
    else onChange([...ops, base]);
  };
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-parchment/75">
          {label}
        </span>
        <SpotButton label="+ Add" title="Which cell changes?" use="tile" data={data} onPick={(map, [at]) => add(map, at)} />
      </div>
      {ops.length === 0 ? null : (
        <ul className="mt-1 space-y-1">
          {ops.map((op, i) => {
            const asAdd = op as TileAddOp;
            return (
              <li
                key={i}
                className={`grid items-center gap-1 ${
                  withTileId
                    ? "sm:grid-cols-[1fr_auto_1fr_auto]"
                    : "sm:grid-cols-[1fr_auto_auto]"
                }`}
              >
                <span className="text-[13px] text-parchment/85">{op.map ? <SpotText moduleId={moduleId} maps={data.maps} at={op} /> : "Nowhere yet"}</span>
                <SpotButton
                  label="Change…"
                  title="Which cell changes?"
                  use="tile"
                  data={data}
                  spots={[op]}
                  onPick={(map, [at]) => updateAt(i, { map, col: at.col, row: at.row })}
                />
                {withTileId ? (
                  <input
                    type="text"
                    value={asAdd.tile_id ?? ""}
                    onChange={(e) =>
                      updateAt(i, { tile_id: e.target.value })
                    }
                    placeholder="tile_id"
                    className="min-w-0 rounded border border-parchment/20 bg-ink/50 px-2 py-1 font-mono text-[13px] text-parchment/90"
                    title="The Map Tile id placed at this cell."
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => removeAt(i)}
                  className="rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:border-ember/60 hover:bg-ember/30 hover:text-parchment"
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
