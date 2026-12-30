/**
 * The pop-ups a beat brings up in the game, in order, for the preview
 * in the beat forms (editor/BeatPreview.tsx). Everything is read with
 * the game's own parsing and wording, so the preview can't drift from
 * what players see. The adventure is taken to be played in list order.
 *
 * Pure.
 */

import { parseQuestsFile, expandSpelunkingQuests, withQuestGivers, type DungeonFloorInfo, type QuestDef } from "../battle/world/Quests";
import { aboutPerson } from "../play/adventurePlaces";
import type { NoticeBoardEntry } from "../play/NoticeBoardOverlay";
import { DEFAULT_EXPLORATION_XP } from "../play/explorationXp";
import { normalizeLore, type LoreRecord } from "../play/lore";
import { wordsOnBoard, wordsWhenMet, wordsWhenMetAgain } from "../play/meetWords";
import { beatPlace, questCard, withoutTitle, type QuestCard, type QuestCardData, type QuestCardKind } from "../play/questCard";
import { paidList } from "../play/questRewardText";
import type { StoryInput } from "../story/derive";
import { refName } from "./adventure";
import { boardsOn, placesOf } from "./placing";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

export type Popup = { when: string } & (
  | { kind: "card"; as: QuestCardKind; card: QuestCard }
  | { kind: "board"; entry: NoticeBoardEntry }
  /** The giver's dialog: the offer, or the handing in. */
  | { kind: "giver"; quest: Rec; name: string; sprite: string; done: boolean; steps: number }
  | { kind: "talk"; name: string; sprite: string; title?: string; text: string }
  | { kind: "freed"; name: string; sprite: string; text: string; xp: number }
  | { kind: "fight"; name: string; description: string; monsters: string[] }
  | { kind: "lore"; lore: LoreRecord }
  | { kind: "travel"; quest: string; giver: string; to: string; description: string; message: string }
  /** Something that happens with no pop-up of this beat's. */
  | { kind: "note" }
);

/** One notice as the board lists it. */
export function noticeOf(def: QuestDef): NoticeBoardEntry {
  return {
    questId: def.id,
    name: def.name,
    description: wordsOnBoard(def.description, { given: !!def.giverNpcId, start: def.startDialog }),
    postedBy: def.giverName,
    firstStep: withoutTitle(def.steps[0]?.name || def.steps[0]?.description, def.name) ?? "",
    xp: def.rewards.xp,
    gold: def.rewards.gold,
  };
}

const startWhen = (kind: string, name: string) =>
  kind === "enter_map" ? `On entering ${name}` : kind === "leave_map" ? `On leaving ${name}` : kind === "read_lore" ? `On reading ${name}` : kind === "quest_done" ? `When “${name}” is done` : "When the game starts";

export function beatPopups(beatId: string, data: StoryInput): Popup[] {
  const quests = expandSpelunkingQuests(data.quests, data.dungeons as unknown as DungeonFloorInfo[]);
  const raw = quests.find((q) => q.id === beatId);
  const def = raw && withQuestGivers(parseQuestsFile({ quests: [raw] } as Parameters<typeof parseQuestsFile>[0]), data.maps as never, data.npcs as never)[0];
  if (!raw || !def) return [];
  const before = data.quests.filter((q) => q.adventure_id === raw.adventure_id).map((q) => str(q.id));
  before.length = Math.max(0, before.indexOf(beatId));
  const told: QuestCardData = { quests: quests as unknown as QuestCardData["quests"], acceptedQuests: [...before, beatId], turnedInQuests: before };
  const card = (as: QuestCardKind, when: string, line?: string): Popup => ({ kind: "card", when, as, card: questCard(as, beatId, line, told) });
  const npc = (id: string | undefined) => data.npcs.find((n) => n.id === id);
  const said = { given: !!def.giverNpcId, posted: def.boards.length > 0, start: def.startDialog, end: def.endDialog };
  const giver = def.giverName;
  const giverDialog = (when: string, done: boolean): Popup => ({ kind: "giver", when, quest: raw, name: giver, sprite: str(npc(def.giverNpcId)?.sprite), done, steps: def.steps.length });
  const out: Popup[] = [];

  // How it starts.
  for (const t of def.startTriggers) {
    const ref = t.kind === "read_lore" ? `lore:${t.loreId}` : `map:${t.mapId}`;
    const name = t.kind === "quest_done" ? str(data.quests.find((q) => q.id === t.questId)?.name) || str(t.questId) : refName(ref, data);
    out.push(card("quest-new", startWhen(t.kind, name), t.message));
  }
  if (said.given) out.push(giverDialog(`When the party talks to ${giver}`, false));
  if (said.posted) {
    const on = boardsOn(data.maps).filter((b) => def.boards.includes(b.id));
    const maps = [...new Set(on.map((b) => refName(`map:${b.at.map}`, data)))];
    out.push({ kind: "board", when: maps.length ? `At the notice board in ${maps.join(" or ")}` : "At its notice board, which isn't on any map", entry: noticeOf(def) });
  }
  if (said.given || said.posted) out.push(card("quest-accept", said.given && said.posted ? "When they accept or take it" : said.given ? "When they accept" : "When they take it"));

  // On the way.
  const any = def.completeOn === "any";
  def.steps.forEach((step, i) => {
    if (step.kind === "kill" && step.encounterId) {
      const enc = data.encounters.find((e) => e.id === step.encounterId);
      if (enc) out.push({ kind: "fight", when: "When the party runs into the fight", name: str(enc.name) || str(enc.id), description: str(enc.description), monsters: (Array.isArray(enc.monsters) ? enc.monsters : []) as string[] });
    }
    if (step.kind === "read_lore") {
      const lore = normalizeLore({ lore: data.lore.filter((l) => l.id === step.loreId) })[0];
      if (lore) out.push({ kind: "lore", when: `When the party reads ${lore.name}`, lore });
    }
    const person = aboutPerson(step.kind) ? npc(step.npcId) : undefined;
    if (person) {
      const name = str(person.name) || str(person.id);
      const text = wordsWhenMet(step.meetDialog, said);
      const held = step.kind === "free" || data.dungeons.some((d) => d.prisoner_npc === person.id);
      if (held) out.push({ kind: "freed", when: `When ${name} is freed`, name, sprite: str(person.sprite), text: text || str((person.dialogs as Rec[] | undefined)?.[0]?.text), xp: typeof person.exploration_xp === "number" ? person.exploration_xp : DEFAULT_EXPLORATION_XP.npc });
      else if (text) out.push({ kind: "talk", when: `When the party meets ${name}`, name, sprite: str(person.sprite), title: def.name, text });
      else out.push({ kind: "note", when: `${name} says only their usual lines when met.` });
    }
    if (!any && i < def.steps.length - 1) out.push(card("step", `When “${withoutTitle(step.name, def.name) ?? `step ${i + 1}`}” is done`, step.name));
  });

  // How it ends.
  if (def.returnToGiver) {
    out.push(card("step-final", "When everything asked is done", `Return to ${giver || "whoever asked"}`));
    if (said.given) out.push(giverDialog(`Back with ${giver}`, true));
  }
  const paid = paidList(def.rewards.gold, def.rewards.xp, def.rewards.items, (id) => refName(`item:${id}`, data));
  out.push(card("quest", "When the beat is done", paid ? `Rewards: ${paid}` : undefined));
  const trip = def.rewards.travel;
  if (trip) {
    const to = data.maps.find((m) => m.id === trip.map);
    out.push({ kind: "travel", when: "Then the trip", quest: def.name, giver, to: str(to?.name) || trip.map, description: str(to?.description), message: trip.message });
  }
  if (raw.main_quest === true) out.push({ kind: "note", when: "Then the finale: this beat ends the main adventure." });
  for (const q of data.quests) {
    if ((Array.isArray(q.start_triggers) ? (q.start_triggers as Rec[]) : []).some((t) => t.kind === "quest_done" && t.quest_id === beatId)) out.push({ kind: "note", when: `Then “${str(q.name) || str(q.id)}” opens, with its own pop-up.` });
  }
  const met = def.steps.find((s) => s.kind === "meet" || (s.kind === "free" && placesOf(s.npcId, data.maps).length > 0));
  const again = met ? wordsWhenMetAgain(said) : "";
  const person = again ? npc(met?.npcId) : undefined;
  // Once the adventure is over its people are themselves again.
  if (person && beatPlace(beatId, told).last) out.push({ kind: "note", when: `The adventure is over, so ${str(person.name) || str(person.id)} goes back to their usual lines and “${again}” isn’t heard.` });
  else if (person) out.push({ kind: "talk", when: `Each time they talk to ${str(person.name) || str(person.id)} after that, until the adventure is over`, name: str(person.name) || str(person.id), sprite: str(person.sprite), title: def.name, text: again });
  return out;
}
