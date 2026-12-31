/**
 * Story Details (fragments.json) offered while a beat is written: names
 * for something new, lines for whoever speaks, and words for lore. A
 * line only shows when this beat can fill everything it mentions, so
 * nothing half-filled is offered. Pure.
 */

import { parseRef, refName, stepsOf, type Adventure, type LinkModel } from "./adventure";
import { bindingsFor, fillFragment } from "../fragments/fill";
import { npcPerson } from "../fragments/npcChatter";
import { DEFAULT_FRAGMENT_SETTINGS, type FragmentSettings } from "../fragments/settings";
import { tagMatches, type Fragment } from "../fragments/types";
import type { StoryInput } from "../story/derive";

type Rec = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export interface StoryDetails {
  fragments: readonly Fragment[];
  settings: FragmentSettings;
}
export const NO_DETAILS: StoryDetails = { fragments: [], settings: DEFAULT_FRAGMENT_SETTINGS };

const usable = (d: StoryDetails) => d.fragments.filter((f) => (f.status ?? "Ready") === "Ready" && tagMatches(f.theme, d.settings.themes));

const NAME_KIND: Partial<Record<LinkModel, string>> = { npcs: "Person", items: "Item", maps: "Place", dungeons: "Place", encounters: "Monster" };

/** Names nobody in the module has yet, for a new record of `model`. */
export function suggestNames(d: StoryDetails, model: LinkModel, data: StoryInput): string[] {
  const taken = new Set(data[model].map((r) => str(r.name).toLowerCase()));
  const names = usable(d).flatMap((f) => (model === "lore" ? (f.kind === "lore" ? [str(f.title)] : []) : f.kind === "name" && f.name_kind === NAME_KIND[model] ? [f.text.trim()] : []));
  return [...new Set(names)].filter((n) => n && !taken.has(n.toLowerCase()));
}

/** What a line in this beat can mention. The module's own place, villain
 *  and item are left out: they are rarely this adventure's. */
function mentions(a: Adventure, beat: Rec, data: StoryInput, d: StoryDetails): Record<string, string> {
  const { place: _p, villain: _v, item: _i, ...tokens } = d.settings.tokens;
  const name = (prefix: string, id: unknown) => (str(id) ? refName(`${prefix}:${str(id)}`, data) : "");
  const steps = stepsOf(beat);
  const first = (key: string) => str(steps.find((s) => str(s[key]))?.[key]);
  const boss = a.cast.find((c) => c.role === "boss" && parseRef(c.ref)?.model === "encounters")?.ref;
  const who = data.npcs.find((n) => n.id === first("npc_id"));
  const person = who ? npcPerson(who as never) ?? { name: str(who.name) || str(who.id) } : undefined;
  return bindingsFor({
    tokens: {
      ...tokens,
      place: name("dungeon", first("dungeon_id")) || name("map", first("map_id")),
      villain: name("enc", first("encounter_id")) || (boss ? refName(boss, data) : ""),
      item: name("item", first("item_id")),
    },
    npc: person,
  });
}

export type LineFor = "ask" | "met" | "end" | "lore";

const PLEAS: Record<string, string[]> = {
  free: ["Rescue plea"], kill: ["Hunt plea"], reach: ["Delve plea"], discover: ["Delve plea"], clear_dungeon: ["Delve plea"], meet: ["Talk plea", "Find plea", "Confront plea"],
};

/** Lines for one text of a beat, ready to use. */
export function suggestLines(use: LineFor, d: StoryDetails, a: Adventure, beat: Rec, data: StoryInput): string[] {
  const kind = str(stepsOf(beat)[0]?.kind);
  const types = use === "ask" ? PLEAS[kind] ?? ["Rumor"] : use === "end" ? ["Thanks"] : kind === "free" ? ["Thanks"] : ["Rumor", "Greeting", "Refusal"];
  const bound = mentions(a, beat, data, d);
  // Someone speaking doesn't talk about themselves by name.
  if (use === "met" || (use === "end" && kind === "meet")) for (const k of Object.keys(bound)) if (k === "npc" || k.startsWith("npc.")) delete bound[k];
  const lines = usable(d).flatMap((f) => {
    if (use === "lore" ? f.kind !== "lore" && f.kind !== "history" : f.kind !== "dialog" || !types.includes(f.line_type ?? "")) return [];
    const filled = fillFragment(f.text, bound);
    return filled.ok ? [filled.text] : [];
  });
  return [...new Set(lines)];
}
