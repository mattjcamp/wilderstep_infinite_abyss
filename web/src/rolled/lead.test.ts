import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { StaticModuleSource } from "../data_model/StaticModuleSource";
import { normalizeFragments } from "../fragments/types";
import { storyInputFromModule, type StoryInput } from "../story/derive";
import { MAIN_QUEST, normalizePatterns, payoffAdds, type StoryPattern } from "../story/ideas";
import { removeRole, renameRole, rowToRule, ruleToRow, type Rule } from "../story/rules";
import { bearing } from "./castRoll";
import { rollModule, unrollStage, type RollModuleResult } from "./rollModule";
import { checkPlayable } from "./verify";

type Rec = Record<string, unknown>;
const PUB = path.resolve(__dirname, "../../public");
const stepOf = (q: Rec) => (q.steps as Rec[])[0];

describe("the lead: a side quest that shows the way to the lair", () => {
  const rolls: Array<{ seed: string; r: RollModuleResult; data: StoryInput }> = [];
  beforeAll(async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      const p = path.join(PUB, String(url).replace(/^.*?\/modules\//, "modules/"));
      if (!existsSync(p)) return { ok: false, status: 404, json: async () => null };
      return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(p, "utf8")) };
    }) as unknown as typeof fetch;
    try {
      const m = await new StaticModuleSource(undefined, { preferDrafts: false }).load("new-adventure");
      const d = m.data as unknown as Record<string, Record<string, Rec[]>>;
      const data = unrollStage(storyInputFromModule(m.data as never));
      const pats = normalizePatterns((m.data as unknown as Rec).patterns);
      const fr = normalizeFragments(d.fragments?.fragments ?? []);
      const ids = new Set((d.monsters?.monsters ?? []).map((x) => String(x.id)));
      for (let i = 0; i < 200; i++) {
        const seed = `real${i}`;
        rolls.push({ seed, data, r: rollModule(data, pats, fr as never, { seed, tiles: d.map_tiles?.map_tiles, monsters: ids }) });
      }
    } finally {
      globalThis.fetch = real;
    }
  }, 60_000);

  const parts = (r: RollModuleResult) => {
    const qs = r.cast.quests;
    const main = qs.find((q) => q.main_quest)!;
    const find = qs.find((q) => q.id === `${String(main.id)}_find`)!;
    const lead = qs.find((q) => q.id === r.roll.lead?.quest);
    const lair = r.cast.dungeons.find((d) => d.id === stepOf(find).dungeon_id)!;
    return { qs, main, find, lead, lair };
  };

  it("is in every roll, can be finished, and comes before the lair", () => {
    for (const { seed, r } of rolls) {
      const { find, lead, lair } = parts(r);
      expect(r.playable.problems, seed).toEqual([]);
      expect(lead, seed).toBeTruthy();
      expect(find.start_triggers, seed).toEqual([expect.objectContaining({ kind: "quest_done", quest_id: lead!.id })]);
      expect(r.playable.order.indexOf(String(lead!.id)), seed).toBeLessThan(r.playable.order.indexOf(String(find.id)));
      expect(stepOf(lead!).dungeon_id, seed).not.toBe(lair.id);
      expect(lair.prisoner_npc ?? null, seed).not.toBe(stepOf(lead!).npc_id ?? "");
      expect(String(lead!.learned), seed).toContain(String(lair.name));
    }
  });

  it("is sometimes a rescue and sometimes a confrontation", () => {
    const kinds = new Set(rolls.map(({ r }) => String(parts(r).lead!.name).split(" ")[0]));
    expect(kinds).toContain("Rescue");
    expect(kinds).toContain("Confront");
  });

  it("sends the opening to whoever gives the lead", () => {
    for (const { seed, r } of rolls) {
      const { main, qs, lead } = parts(r);
      const hear = qs.find((q) => q.id === `${String(main.id)}_plea`)!;
      expect(r.cast.story.strings, seed).toContainEqual(expect.objectContaining({ from: `npc:${String(stepOf(hear).npc_id)}`, rel: "gives", to: `quest:${String(lead!.id)}` }));
      expect(r.mapEdits.some((e) => e.patch.quest === lead!.id), seed).toBe(true);
    }
  });

  it("names the lair for a place, and says where it is", () => {
    for (const { seed, r } of rolls) {
      const { main, find, lead, lair } = parts(r);
      const villain = String(main.name).replace(/^Defeat /, "");
      expect(String(lair.name), seed).not.toContain(villain);
      const where = /to the (north|south|east|west)/;
      expect(String(find.description), seed).toMatch(where);
      expect(String(stepOf(find).description), seed).toMatch(where);
      expect(String(stepOf(lead!).meet_dialog), seed).toMatch(where);
      // Its name belongs to it alone.
      expect(r.cast.dungeons.filter((d) => d.name === lair.name), seed).toHaveLength(1);
    }
  });

  it("has a freed prisoner name their captor, and who the captor serves", () => {
    for (const { seed, r } of rolls) {
      const { main, lead } = parts(r);
      const step = stepOf(lead!);
      const captor = r.cast.story.strings.find((s) => s.from === `npc:${String(step.npc_id)}` && s.rel === "captive of")?.to;
      if (!captor) continue;
      const name = String(r.cast.encounters.find((e) => `enc:${String(e.id)}` === captor)!.name);
      expect(String(step.meet_dialog), seed).toContain(name);
      expect(String(step.meet_dialog), seed).toContain(String(main.name).replace(/^Defeat /, ""));
    }
  });

  it("always leaves a quest under way, and says the goal and the next step", () => {
    for (const { seed, r } of rolls) {
      const { main, qs, lead } = parts(r);
      const villain = String(main.name).replace(/^Defeat /, "");
      const hear = qs.find((q) => q.id === `${String(main.id)}_plea`)!;
      // Hearing them out starts the lead, asked for in the same breath.
      expect(lead!.start_triggers, seed).toEqual([expect.objectContaining({ kind: "quest_done", quest_id: hear.id })]);
      const said = String(stepOf(hear).meet_dialog);
      const asked = /“(.+)” This may lead you to /.exec(String(lead!.description))![1];
      expect(said, seed).toContain(asked);
      expect(said, seed).toContain(r.roll.stakes!);
      expect(String(lead!.description), seed).toContain(villain);
      expect(String(hear.learned), seed).toContain(`${villain} must be stopped`);
      expect(String(hear.learned), seed).toContain(String(lead!.name));
    }
  });

  it("never sends the party to a place in the opening that isn't the next step", () => {
    for (const { seed, r } of rolls) {
      const { main, qs, lead } = parts(r);
      const hear = qs.find((q) => q.id === `${String(main.id)}_plea`)!;
      const asked = String(lead!.description);
      const log = JSON.stringify([hear.name, hear.description, hear.start_dialog, hear.start_triggers, hear.learned, main.description, String(stepOf(hear).meet_dialog)]);
      for (const d of r.cast.dungeons) if (!asked.includes(String(d.name))) expect(log, `${seed} ${String(d.name)}`).not.toContain(String(d.name));
    }
  });

  it("puts a direction in words", () => {
    expect(bearing(12, -1)).toBe("far to the east");
    expect(bearing(-4, -4)).toBe("to the north-west");
    expect(bearing(0, 3)).toBe("to the south");
    expect(bearing(0, 0)).toBe("");
  });

  it("never names the lair before the lead is done", () => {
    for (const { seed, r } of rolls) {
      const { qs, main, find, lead, lair } = parts(r);
      const name = String(lair.name);
      for (const q of qs) {
        if (q === main || q === find) continue;
        const waits = ((q.requires as string[]) ?? []).includes(String(lead!.id));
        const early = waits ? String(q.locked_dialog) : JSON.stringify([q.name, q.description, q.start_dialog, q.start_triggers, q === lead ? "" : q.steps]);
        expect(early, `${seed} ${String(q.id)}`).not.toContain(name);
      }
      // A townsperson may want the place; none says who lairs there.
      const villain = String(main.name).replace(/^Defeat /, "");
      const said = [...Object.values(r.cast.npcEdits), ...r.cast.npcs].flatMap((n) => ((n.dialogs as Array<{ text: string }>) ?? []).map((l) => l.text));
      for (const t of said) expect(t.includes(name) && t.replace(name, "").includes(villain), `${seed}: ${t}`).toBe(false);
      expect(JSON.stringify(r.cast.lore), seed).not.toContain(name);
    }
  });

  it("fills its books and carvings from the library, and every one can be found", () => {
    for (const { seed, r } of rolls) {
      const { lair } = parts(r);
      const lore = r.cast.lore as Array<{ id: string; name: string; paragraphs: string[] }>;
      const text = lore.flatMap((l) => l.paragraphs).join("\n");
      expect(text, seed).not.toMatch(/[{}]|To be written/);
      expect(lore.some((l) => l.name.startsWith("A History of ")), seed).toBe(true);
      const inDungeons = r.cast.dungeons.flatMap((d) => ((d.writings as Array<{ lore: string }>) ?? []).map((w) => w.lore));
      const inTown = r.mapEdits.flatMap((e) => (e.patch.lore ? [String(e.patch.lore)] : []));
      expect([...inTown, ...inDungeons].sort(), seed).toEqual(lore.map((l) => l.id).sort());
      for (const d of r.cast.dungeons) expect(d.writings, `${seed} ${String(d.name)}`).toBeTruthy();
      // The villain's lair is named by no title or text.
      expect(JSON.stringify(lore), seed).not.toContain(String(lair.name).replace(/^The /, ""));
      // Nor does a name keep its capital "The" inside a sentence.
      expect(text, seed).not.toMatch(/[a-z,] The [A-Z]/);
    }
  });
});

describe("checkPlayable", () => {
  const base = {
    start: { map_id: "town" }, npcs: [{ id: "ash" }], encounters: [],
    maps: [{ id: "town", grid: [[{ dungeon: "lair" }, { dungeon: "den" }]] }],
    dungeons: [{ id: "lair", levels: [{}, {}], prisoner_npc: "ash" }, { id: "den", levels: [{}] }],
  };
  const find = { id: "find", name: "Find the lair", main_quest: true, start_triggers: [{ kind: "quest_done", quest_id: "lead" }], steps: [{ kind: "reach", dungeon_id: "lair", dungeon_level: 1 }] };
  const lead = (step: Rec) => ({ id: "lead", name: "Lead", start_triggers: [{ kind: "game_start" }], steps: [step] });

  it("catches a lead that needs the lair it leads to", () => {
    const bad = checkPlayable({ ...base, quests: [lead({ kind: "meet", npc_id: "ash" }), find] });
    expect(bad.ok).toBe(false);
    expect(bad.problems[0]).toContain("already goes there");
    expect(checkPlayable({ ...base, quests: [lead({ kind: "reach", dungeon_id: "den" }), find] }).ok).toBe(true);
  });

  it("waits for the quests a quest requires", () => {
    const loop = checkPlayable({ ...base, quests: [{ ...lead({ kind: "reach", dungeon_id: "den" }), requires: ["find"] }, find] });
    expect(loop.ok).toBe(false);
  });
});

describe("unlocks main quest", () => {
  const rule: Rule = {
    ...(normalizePatterns([{ id: "X", name: "X", shape: "", starts_from: "foe", roles: [{ name: "foe", kinds: ["creature"] }, { name: "kin", kinds: ["person"] }, { name: "job", kinds: ["quest"] }], fits_when: [], adds: [], payoff: { quest: "job", objective: "defeat", target: "foe", giver: "kin", unlocks: MAIN_QUEST } }], { payoff: false })[0] as StoryPattern),
  } as Rule;

  it("survives the sheet row, renames and removals", () => {
    const back = rowToRule(ruleToRow(rule));
    expect(back.warnings).toEqual([]);
    expect(back.rule?.payoff?.unlocks).toBe(MAIN_QUEST);
    expect(renameRole(rule, "foe", "beast").payoff?.unlocks).toBe(MAIN_QUEST);
    expect(removeRole(rule, "foe").payoff?.unlocks).toBe(MAIN_QUEST);
  });

  it("draws no string to a role that isn't there", () => {
    expect(payoffAdds(rule.payoff).map((a) => a.rel)).toEqual(["gives", "defeat"]);
  });
});
