/**
 * What the person of a "meet" goal says. Their own line is the step's
 * `meet_dialog`. A beat's start and end dialog belong to whoever gives
 * it; when nobody does, the only one there to say them is the person
 * the party meets: the start dialog when met (unless `meet_dialog` is
 * written), the end dialog when spoken to again,
 * while the adventure runs.
 *
 * Pure. The game and the beat's form both read this.
 */

export interface MeetBeat {
  /** An NPC on a map gives the beat. */
  given: boolean;
  /** It is posted on a notice board, which shows the start dialog. */
  posted: boolean;
  start?: string;
  end?: string;
}

/** Said the first time, when the goal is done. "" = nothing of the beat's. */
export function wordsWhenMet(meetDialog: string | undefined, beat: MeetBeat): string {
  return meetDialog?.trim() || (beat.given || beat.posted ? "" : beat.start?.trim() ?? "");
}

/** What a notice says: the start dialog, unless a person gives the beat
 *  too and says it themselves. */
export function wordsOnBoard(description: string | undefined, beat: Pick<MeetBeat, "given" | "start">): string {
  return (beat.given ? "" : beat.start?.trim()) || (description?.trim() ?? "");
}

/** Said from then on, until the adventure is over. */
export function wordsWhenMetAgain(beat: MeetBeat): string {
  return beat.given ? "" : beat.end?.trim() ?? "";
}
