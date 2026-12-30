"use client";

/**
 * "What players see": the pop-ups a beat brings up in the game, in
 * order, under its form. They are the game's own components, switched
 * to `preview` (in place, no keys); which ones, and their words, come
 * from adventures/popups.ts.
 */

import { useMemo, type ReactNode } from "react";
import { beatPopups, type Popup } from "@/adventures/popups";
import { summarizeRoster } from "@/play/encounterChoices";
import { PlayLoreOverlay } from "@/play/LoreOverlay";
import { PlayNoticeBoardOverlay } from "@/play/NoticeBoardOverlay";
import { PlayPrisonerFreedOverlay } from "@/play/PrisonerFreedOverlay";
import { TravelPlacard } from "@/play/TravelPlacard";
import type { SimMonsterRef, SimQuestRef } from "@/sim/types";
import type { StoryInput } from "@/story/derive";
import { PlayEncounterOverlay } from "../../app/play/active/PlayEncounterOverlay";
import { PlayNpcDialogOverlay } from "../../app/play/active/PlayNpcDialogOverlay";
import { PlayQuestCelebration } from "../../app/play/active/PlayQuestCelebration";
import { QuestDialogOverlay } from "./QuestDialogOverlay";

type Rec = Record<string, unknown>;
const nothing = () => {};
// React 18 passes `inert` through only as a string.
const INERT = { inert: "" } as Record<string, string>;

function show(p: Popup, data: StoryInput, monsters: readonly Rec[]): ReactNode {
  switch (p.kind) {
    case "card":
      return <PlayQuestCelebration preview kind={p.as} label={p.card.label} title={p.card.title} subtitle={p.card.subtitle} onDismiss={nothing} />;
    case "board":
      return <PlayNoticeBoardOverlay preview title="Notice Board" entries={[p.entry]} onTake={nothing} onClose={nothing} />;
    case "giver":
      return <QuestDialogOverlay preview quest={p.quest as unknown as SimQuestRef} giverName={p.name} giverSprite={p.sprite || undefined} alreadyAccepted={p.done} stepIdx={p.steps} stepCount={p.steps}
        itemName={(id) => String(data.items.find((i) => i.id === id)?.name || id)} onAccept={nothing} onDecline={nothing} />;
    case "talk":
      return <PlayNpcDialogOverlay preview npcName={p.name} npcSprite={p.sprite || undefined} dialogs={[{ id: "beat", title: p.title, text: p.text }]} hasCounter={false} onVisitCounter={nothing} onClose={nothing} />;
    case "freed":
      return <PlayPrisonerFreedOverlay preview info={{ name: p.name, sprite: p.sprite || undefined, thanks: p.text, xp: p.xp }} onClose={nothing} />;
    case "fight":
      return <PlayEncounterOverlay preview options={{ kind: "placed", name: p.name, description: p.description }} roster={summarizeRoster(p.monsters, monsters as unknown as SimMonsterRef[])} members={[]} onFight={nothing} onEscape={nothing} />;
    case "lore":
      return <PlayLoreOverlay preview lore={p.lore} firstRead xp={p.lore.xp} onClose={nothing} />;
    case "travel":
      return <TravelPlacard preview questName={p.quest} giverName={p.giver} destinationName={p.to} destinationDescription={p.description} message={p.message} onTravel={nothing} onLater={nothing} />;
    case "note":
      return null;
  }
}

export function BeatPreview({ beatId, data, monsters }: { beatId: string; data: StoryInput; monsters: readonly Rec[] }) {
  const popups = useMemo(() => beatPopups(beatId, data), [beatId, data]);
  return (
    <section aria-label="What players see" className="rounded border border-sky-300/25 bg-black/30 p-3">
      <h3 className="font-display text-lg text-parchment">What players see</h3>
      <p className="text-[13px] text-parchment/60">The pop-ups this beat brings up in the game, in order. They follow your edits.</p>
      <ol className="mt-3 space-y-4">
        {popups.map((p, i) => (
          <li key={i}>
            <p className="mb-1.5 text-[13px] text-parchment/75">{p.when}</p>
            {p.kind === "note" ? null : <div {...INERT} className="pointer-events-none" style={{ zoom: 0.8 }}>{show(p, data, monsters)}</div>}
          </li>
        ))}
      </ol>
    </section>
  );
}
