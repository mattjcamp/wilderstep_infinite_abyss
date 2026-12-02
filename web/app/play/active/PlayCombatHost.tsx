"use client";

/**
 * PlayCombatHost — Phaser host for the play-side CombatScene.
 *
 * The world side (PlayHost) renders this when `spawn_encountered`
 * fires. We mount a fresh Phaser game with CombatScene, hand it the
 * encounter's monster ids, pin the active module so the scene's
 * loaders resolve against the right catalogs, and provide an
 * `onResolved` callback so the scene reports its outcome back to React
 * instead of bouncing to a v1 scene.
 *
 * The host doesn't decide anything about the outcome — it just
 * forwards the resolution upward. PlayHost applies the result (mark
 * encounter defeated, route to end screen, etc.).
 *
 * Lifecycle: parent re-creates this component each time a fight
 * starts (different React key), so the Phaser game is fresh per fight
 * and tears down cleanly on unmount.
 */

import { useEffect, useRef, useState } from "react";
import type { CombatResolved, CombatSheetRequest } from "@/battle/scenes/CombatScene";
import { PlayCombatSheetOverlay, useCombatSheetCatalogs } from "./PlayCombatSheetOverlay";
import type { ArenaCellInfo } from "@/battle/world/Maps";
import { seedBattleCaches } from "@/play/seedBattleCaches";
import type { WorldSave } from "@/play/saveTypes";
import { LOGICAL_HEIGHT, LOGICAL_WIDTH, RENDER_SCALE, installHiDpiText } from "@/util/renderScale";
import { refreshOnViewportChange } from "./PlayViewport";
import { setBusy } from "@/play/busy";

interface Props {
  moduleId: string;
  monsterIds: ReadonlyArray<string>;
  /** The active save. Seeds v1battle's caches with the saved party
   *  (HP/MP, custom characters, inventory) so CombatScene loads the
   *  *real* roster instead of falling back to the demo party. */
  save: WorldSave;
  /** 18×16 arena cell matrix — cropped from the world map around the
   *  encounter location. Paints the fight on the actual terrain
   *  (grass / road / forest), and the per-cell walkable + obstructs
   *  flags feed the scene's movement + line-of-sight predicates.
   *  Pass `undefined` to let the scene fall back to its generic
   *  green-field arena. */
  arenaCells?: ReadonlyArray<ReadonlyArray<ArenaCellInfo | null>>;
  /** When true, the combat scene paints a darkness overlay and uses
   *  the arena matrix's `light_source` cells (plus a small pool
   *  around the active member) to "punch" holes of light. Driven by
   *  the world's time-of-day at encounter time so a fight that
   *  triggers at night reads as a night fight, not a sunlit one. */
  darkness?: boolean;
  /** When true, the combat scene's infravision pass is "armed" —
   *  during a turn the scene will tint LOS cells red for the active
   *  actor IF that actor's race carries the infravision ability.
   *  Only meaningful while `darkness` is on; daylight fights ignore
   *  this. Routing the flag here means an active dwarf in a night
   *  fight automatically sees the dark cells he could otherwise not
   *  target — without a separate toggle UI on the play side. */
  partyInfravisionActive?: boolean;
  /** Called once when the fight resolves — winner side + XP/gold the
   *  scene awarded to the party. PlayHost applies the consequences. */
  onResolved: (result: CombatResolved) => void;
  /** Phone-sized touch screen: use CombatScene's compact "phone"
   *  layout (bigger on screen, no header / portrait / inventory
   *  panels). Captured at mount, like the other props. */
  phoneLayout?: boolean;
}

export function PlayCombatHost({
  moduleId,
  monsterIds,
  save,
  arenaCells,
  darkness,
  partyInfravisionActive,
  onResolved,
  phoneLayout = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Latest onResolved — the Phaser scene captures the callback once at
  // boot; if React rerenders us with a new closure, the ref keeps the
  // scene calling into the current handler.
  const resolvedRef = useRef(onResolved);
  useEffect(() => {
    resolvedRef.current = onResolved;
  }, [onResolved]);

  // A party member's character sheet, requested by the scene (roster
  // card / C key) — the Party screen's sheet, drawn over the battle.
  const [sheet, setSheet] = useState<CombatSheetRequest | null>(null);
  const sheetCatalogs = useCombatSheetCatalogs(moduleId, save);

  // Lock the document's scroll while combat is mounted. The earlier
  // approach — a window-level `keydown` listener that called
  // `preventDefault()` for arrows / space / page-up/down — was
  // suppressing the browser's scroll BUT also breaking Phaser's
  // own keyboard manager: Phaser 4's manager checks
  // `event.defaultPrevented` and skips the per-key emit when it's
  // true, so any `preventDefault()` on the same event silently
  // killed combat's arrow / space bindings. Pinning `overflow:
  // hidden` on `<html>` and `<body>` removes the scroll entirely —
  // the browser still tries to scroll the page on those keys, but
  // there's nothing to scroll, so nothing happens. Phaser sees the
  // raw events unmolested and combat keys keep working.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let game: import("phaser").Game | null = null;
    // Touch: browser toolbars showing / hiding → re-fit the canvas.
    const stopViewportRefresh = refreshOnViewportChange(() => game);
    // "Loading…" until the battle scene has drawn.
    setBusy("combat", true);

    (async () => {
      const Phaser = await import("phaser");
      if (cancelled || !containerRef.current) return;
      installHiDpiText(Phaser);
      const { CombatScene, configureCombatLayout } = await import(
        "@/battle/scenes/CombatScene"
      );
      // Choose the layout BEFORE the game exists — the scene reads it
      // while drawing. Always set it (not just for phones) so a phone
      // fight can't leak its layout into a later desktop-sized one.
      const box = containerRef.current;
      const frame = configureCombatLayout(
        phoneLayout ? "phone" : "standard",
        box.clientWidth / Math.max(1, box.clientHeight),
      );
      const { setActiveModule } = await import("@/battle/world/Module");
      setActiveModule(moduleId);
      // Inheritance-aware cache seed. Without this, CombatScene's
      // loaders hit /modules/<id>/X.json — flat lookups that don't
      // walk the v2 `extends` chain — and a module like `test` that
      // ships only module.json + maps.json sees 404s on every catalog
      // (party, items, spells, monsters, races, effects). The result
      // is a fall-through to v1's hand-built demo party and empty
      // catalogs that grey out Cast / Throw / Use Item. Seeding the
      // caches up-front with merged data makes CombatScene's loaders
      // cache-hits and they never touch /modules/.
      await seedBattleCaches(moduleId, save);
      if (cancelled || !containerRef.current) return;

      // The battle frame is LOGICAL_WIDTH×LOGICAL_HEIGHT (1280×720) — CombatScene depends on
      // that geometry for its hand-laid HUD layout. Scale.FIT lets
      // the canvas DOM element shrink to fit the parent box on
      // smaller viewports without breaking the internal HUD math,
      // matching what PlayHost does for the overworld.
      game = new Phaser.Game({
        type: Phaser.AUTO,
        width: frame.width * RENDER_SCALE,
        height: frame.height * RENDER_SCALE,
        parent: containerRef.current,
        backgroundColor: "#0c0c14",
        pixelArt: true,
        scale: {
          mode: Phaser.Scale.FIT,
          autoCenter: Phaser.Scale.CENTER_BOTH,
        },
        scene: [],
        callbacks: {
          postBoot: (g) => {
            // `fromWorld: true` makes CombatScene fetch the live party
            // (modules/<id>/party.json + characters.json) via loadParty
            // rather than the hand-built demo party. `monsterNames`
            // names the encounter's monster catalog ids.
            // Added WITHOUT autostart so the "Loading…" hook below is in
            // place first: CombatScene has nothing to preload, so it
            // would otherwise run create() inside add() itself.
            const battle = g.scene.add(
              "CombatScene",
              CombatScene as unknown as typeof Phaser.Scene,
              false,
            );
            // create() is async (it fetches the roster and loads the
            // party / monster art) — hide "Loading…" once it finishes.
            if (battle) {
              const sceneWithCreate = battle as unknown as {
                create: (...args: unknown[]) => unknown;
              };
              const create = sceneWithCreate.create.bind(battle);
              sceneWithCreate.create = (...args: unknown[]) => {
                const result = create(...args);
                void Promise.resolve(result).finally(() => setBusy("combat", false));
                return result;
              };
            } else {
              setBusy("combat", false);
            }
            g.scene.start(
              "CombatScene",
              {
                fromWorld: true,
                silent: true,
                monsterNames:
                  monsterIds.length > 0 ? [...monsterIds] : undefined,
                // Snapshot the matrix so a later mutation to the
                // host's React state can't desync mid-render — same
                // pattern the editor's BattleSim uses.
                arenaCells: arenaCells
                  ? arenaCells.map((row) => [...row])
                  : undefined,
                // Inherits the world's time-of-day at the moment the
                // encounter fired. A fight that triggers at dusk /
                // night reads as a dim / dark fight (the combat
                // scene paints its darkness overlay + uses any
                // light_source cells in the arena matrix); a fight
                // mid-day stays bright.
                darkness: !!darkness,
                // Race-based infravision passes through. The scene
                // checks `partyInfravisionActive && darkness &&
                // current.race ∈ infravisionRaces` per actor — so
                // setting this true is benign for the non-dwarf
                // party members; only the dwarf's turn paints red.
                partyInfravisionActive: !!partyInfravisionActive,
                // Routes the scene's exit through React instead of
                // letting it scene.start a v1 world scene that
                // doesn't exist anymore.
                onResolved: (result: CombatResolved) => {
                  resolvedRef.current(result);
                },
                // Party members' sheets are the Party screen's own
                // (PlayCombatSheetOverlay); enemies stay in the scene.
                onCharacterSheet: (req: CombatSheetRequest | null) => {
                  if (!cancelled) setSheet(req);
                },
              },
            );
          },
        },
      });
    })();

    return () => {
      cancelled = true;
      stopViewportRefresh();
      setBusy("combat", false);
      if (game) {
        game.destroy(true);
        game = null;
      }
    };
    // moduleId + monsterIds are captured at mount — changing them
    // requires remounting (parent uses a `key`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    // Fills the play page's stage cell — PlayHost now wraps the
    // canvas + combat in a single dvh-bound grid cell with no
    // browser-level scroll, so the combat canvas slots into the same
    // rectangle the overworld canvas would have filled. Phaser's
    // Scale.FIT mode letterboxes the 960×720 battle scene inside
    // whichever pixel size the cell ends up at, so the wrapper
    // itself can be aspect-agnostic.
    <>
      <div
        ref={containerRef}
        className="absolute inset-0 overflow-hidden"
      />
      {sheet ? <PlayCombatSheetOverlay request={sheet} catalogs={sheetCatalogs} /> : null}
    </>
  );
}
