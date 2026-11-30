"use client";

/**
 * The Party screen's character sheet, shown over a battle.
 *
 * CombatScene asks for it (via its `onCharacterSheet` callback) when the
 * player opens a party member's sheet — a roster card click, the C key,
 * or paging with ◀ ▶. This renders the same `CharacterSheetSim` the
 * Party screen drills into, fed the LIVE mid-fight member (HP, MP,
 * gear, inventory as they stand this turn), read-only: no Cast / Use /
 * Equip — those stay with combat's own actions and their rules.
 *
 * Enemies' sheets stay in the scene (they show only what the battle
 * has revealed); paging onto one closes this overlay and the scene
 * draws it.
 *
 * Catalogs load once when combat mounts (`useCombatSheetCatalogs`), so
 * the first sheet opens without a wait.
 */

import { useEffect, useState } from "react";
import { getModuleSource } from "@/data_model/sourceConfig";
import { mergeModel } from "@/data_model/merge";
import { CharacterSheetSim, type SheetItemRef } from "@/editor/CharacterSheetSim";
import type {
  PartyAbilityRef,
  PartyCharacterRef,
  PartyClassRef,
  PartyRaceRef,
  PartySpellRef,
} from "@/editor/PartyScreen";
import type { CombatSheetRequest } from "@/battle/scenes/CombatScene";
import type { PartyMember } from "@/battle/world/Party";
import type { WorldSave } from "@/play/saveTypes";

export interface CombatSheetCatalogs {
  characters: PartyCharacterRef[];
  races: PartyRaceRef[];
  classes: PartyClassRef[];
  abilities: PartyAbilityRef[];
  items: SheetItemRef[];
  spells: PartySpellRef[];
}

/** Load the catalogs the sheet needs (inheritance-aware, like the
 *  Party screen). Null until loaded; stays null on a load failure (the
 *  scene's drawn sheet isn't used then, so the overlay says so). */
export function useCombatSheetCatalogs(
  moduleId: string,
  save: WorldSave,
): CombatSheetCatalogs | null {
  const [cats, setCats] = useState<CombatSheetCatalogs | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const src = getModuleSource();
        const [chars, races, classes, abilities, items, spells] = await Promise.all([
          src.loadModelLayers(moduleId, "characters"),
          src.loadModelLayers(moduleId, "races"),
          src.loadModelLayers(moduleId, "character_classes"),
          src.loadModelLayers(moduleId, "abilities"),
          src.loadModelLayers(moduleId, "items"),
          src.loadModelLayers(moduleId, "spells"),
        ]);
        if (cancelled) return;
        const merged = <T,>(kind: string, layers: { inherited: unknown; ownFile: unknown }, key: string): T[] =>
          ((mergeModel(kind as never, layers.inherited as never, layers.ownFile as never) as Record<string, unknown> | null)?.[
            key
          ] as T[] | undefined) ?? [];
        const staticChars = merged<PartyCharacterRef>("characters", chars, "characters");
        // Player-rolled characters live in the save, not characters.json.
        const custom = save.party.members
          .filter((m) => m.custom && !staticChars.some((c) => c.id === (m.custom as PartyCharacterRef).id))
          .map((m) => m.custom as PartyCharacterRef);
        setCats({
          characters: [...staticChars, ...custom],
          races: merged<PartyRaceRef>("races", races, "races"),
          classes: merged<PartyClassRef>("character_classes", classes, "character_classes"),
          abilities: merged<PartyAbilityRef>("abilities", abilities, "abilities"),
          items: merged<SheetItemRef>("items", items, "items"),
          spells: merged<PartySpellRef>("spells", spells, "spells"),
        });
      } catch {
        // Leave null — the overlay shows a short message instead.
      }
    })();
    return () => {
      cancelled = true;
    };
    // Captured at combat mount, like the rest of the battle's inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return cats;
}

/** The catalog character for a live member, with the fight's current
 *  values laid over it (vitals, level, stats, gear, inventory, status). */
export function sheetCharacterFor(
  member: PartyMember,
  cats: Pick<CombatSheetCatalogs, "characters" | "classes" | "races">,
): PartyCharacterRef {
  const base = cats.characters.find((c) => c.id === member.id);
  // Catalog ids are what the sheet looks classes / races up by; the
  // live member may carry display names ("Fighter"), so resolve them.
  const idOf = (list: ReadonlyArray<{ id: string; name?: string }>, v: string) =>
    list.find((x) => x.id === v)?.id ??
    list.find((x) => x.id.toLowerCase() === v.toLowerCase() || (x.name ?? "").toLowerCase() === v.toLowerCase())?.id ??
    v;
  const equipped: Record<string, string> = {};
  for (const [slot, id] of Object.entries(member.equipped ?? {})) if (id) equipped[slot] = id;
  return {
    ...(base ?? {}),
    id: member.id,
    name: member.name,
    class: base?.class ?? idOf(cats.classes, member.class),
    race: base?.race ?? idOf(cats.races, member.race),
    gender: member.gender ?? base?.gender,
    level: member.level,
    exp: member.exp,
    hp: member.hp,
    maxHp: member.max_hp,
    mp: member.mp,
    maxMp: member.max_mp,
    strength: member.strength,
    dexterity: member.dexterity,
    constitution: member.constitution,
    intelligence: member.intelligence,
    wisdom: member.wisdom,
    equipped,
    equipped_durability: { ...member.equipped_durability },
    inventory: member.inventory.map((e) => ({ ...e })),
    effects: (member.status_effects ?? []).map((e) => ({ id: e.id, duration: e.duration })),
    sprite: base?.sprite ?? member.sprite,
  } as PartyCharacterRef;
}

export function PlayCombatSheetOverlay({
  request,
  catalogs,
}: {
  request: CombatSheetRequest;
  catalogs: CombatSheetCatalogs | null;
}) {
  // Esc / C (close) and A / D (page) reach the battle scene's own key
  // handlers, which call back into `request`; the sheet's arrow-key
  // navigation keeps the arrows. Nothing extra to wire here.
  const character = catalogs ? sheetCharacterFor(request.member, catalogs) : null;
  const btn =
    "rounded border border-parchment/20 px-2 py-0.5 text-xs text-parchment/80 hover:bg-ink/40";
  return (
    <div
      onClick={request.close}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-3xl overflow-auto rounded-lg border border-parchment/20 bg-ink/95 shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-parchment/15 bg-ink/95 px-3 py-1.5">
          <div className="flex items-center gap-2">
            <button type="button" onClick={request.prev} className={btn} title="Previous combatant (A)">
              ◀
            </button>
            <button type="button" onClick={request.next} className={btn} title="Next combatant (D)">
              ▶
            </button>
            <h2 className="font-display text-base text-parchment">
              Character Sheet <span className="text-xs text-parchment/55">· in battle</span>
            </h2>
          </div>
          <button type="button" onClick={request.close} className={btn} title="Close (C or ESC)">
            Close
          </button>
        </div>
        <div className="p-3">
          {character && catalogs ? (
            <CharacterSheetSim
              key={character.id}
              readOnly
              character={character}
              classes={catalogs.classes}
              races={catalogs.races}
              items={catalogs.items}
              abilities={catalogs.abilities}
              spells={catalogs.spells}
            />
          ) : (
            <p className="text-sm text-parchment/55">Loading character sheet…</p>
          )}
        </div>
      </div>
    </div>
  );
}
