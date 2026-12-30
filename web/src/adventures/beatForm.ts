/**
 * Which fields the beat form shows (editor/BeatEditor.tsx): only the
 * ones the game reads for this beat, given how it starts and what its
 * goals are. Mirrors play/meetWords.ts and the host's hand-in. Pure.
 */

import { aboutPerson } from "../play/adventurePlaces";
import type { MeetBeat } from "../play/meetWords";
import { stepsOf, type Adventure } from "./adventure";

type Rec = Record<string, unknown>;

export interface BeatFields {
  /** Who says the start dialog, when anyone does. */
  start: "giver" | "notice" | null;
  /** Who says the end dialog, when anyone does. */
  end: "giver" | "met" | null;
  /** Handing in to a giver instead of finishing on the spot. */
  returnToGiver: boolean;
  /** Several goals: all of them, or any one. */
  choice: boolean;
  /** Only a main adventure has a finale. */
  finale: boolean;
}

export function beatFields(beat: Rec, said: Pick<MeetBeat, "given" | "posted">, adventure: Pick<Adventure, "kind" | "beats">,
  /** Has a home on a map: someone set free goes there, or is gone for good. */
  hasHome: (npcId: string) => boolean = () => false): BeatFields {
  const steps = stepsOf(beat);
  const returns = beat.return_to_giver === true;
  const wrote = (k: string) => typeof beat[k] === "string" && !!(beat[k] as string).trim();
  // Once the adventure is over the people met are themselves again.
  const last = beat.main_quest === true || adventure.beats.at(-1)?.id === beat.id;
  return {
    start: said.given ? "giver" : said.posted ? "notice" : null,
    end: said.given ? (returns || wrote("end_dialog") ? "giver" : null) : steps.some((s) => aboutPerson(s.kind) && s.npc_id && (s.kind === "meet" || hasHome(String(s.npc_id)))) && (!last || wrote("end_dialog")) ? "met" : null,
    returnToGiver: said.given || returns,
    choice: steps.length > 1,
    finale: adventure.kind === "main" || beat.main_quest === true,
  };
}
