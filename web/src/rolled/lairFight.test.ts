/**
 * The rolled main quest's fight, end to end on the real stage: roll,
 * then build each dungeon the way the game does on the party's first
 * step inside (no quest accepted yet beyond the opening plea).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { encounterTemplateFromRaw, type EncounterTemplate } from "../battle/world/Encounters";
import { StaticModuleSource } from "../data_model/StaticModuleSource";
import { normalizeFragments } from "../fragments/types";
import { questEncountersByFloor } from "../play/questFloorEncounters";
import { generateDungeonFromRecord } from "../sim/dungeon/generateFromRecord";
import type { DungeonRecord } from "../sim/dungeon/types";
import { storyInputFromModule } from "../story/derive";
import { normalizePatterns } from "../story/ideas";
import { rollModule, unrollStage } from "./rollModule";

type Rec = Record<string, unknown>;

describe("the rolled villain's fight", () => {
  const PUB = path.resolve(__dirname, "../../public");
  const fetchStub = (async (url: string) => {
    const p = path.join(PUB, String(url).replace(/^.*?\/modules\//, "modules/"));
    if (!existsSync(p)) return { ok: false, status: 404, json: async () => null };
    return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(p, "utf8")) };
  }) as unknown as typeof fetch;

  it("waits on the lair's bottom floor, among fights a starting party can take", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = fetchStub;
    try {
      const m = await new StaticModuleSource(undefined, { preferDrafts: false }).load("new-adventure");
      const d = m.data as unknown as Record<string, Record<string, Rec[]>>;
      const data = unrollStage(storyInputFromModule(m.data as never));
      const pats = normalizePatterns((m.data as unknown as Rec).patterns);
      const fr = normalizeFragments(d.fragments?.fragments ?? []);
      const monsters = d.monsters?.monsters ?? [];
      const tier = new Map(monsters.map((x) => [String(x.id), String(x.difficulty ?? "")]));
      const ids = new Set(tier.keys());
      let rescues = 0;
      for (let i = 0; i < 40; i++) {
        const seed = `lair${i}`;
        const r = rollModule(data, pats, fr as never, { seed, tiles: d.map_tiles?.map_tiles, monsters: ids });
        const encRecs = [...data.encounters, ...r.cast.encounters];
        const byArea: Record<string, EncounterTemplate[]> = {};
        for (const e of encRecs) {
          const t = encounterTemplateFromRaw(e as never);
          if (t) (byArea[String(e.area ?? "dungeon")] ??= []).push(t);
        }
        const main = r.cast.quests.find((q) => q.main_quest)!;
        const step = (main.steps as Rec[])[0];
        for (const dun of r.cast.dungeons) {
          const levels = generateDungeonFromRecord(dun as unknown as DungeonRecord, {
            seed: 1234 + i,
            encounters: byArea,
            monsterDifficulty: (id) => tier.get(id),
            requiredEncountersByFloor: questEncountersByFloor(String(dun.id), r.cast.quests as never, encRecs as never, {}, dun as never),
          });
          if (dun.id === step.dungeon_id) {
            const bottom = levels[levels.length - 1];
            expect(bottom.monsters.some((x) => x.encounterId === step.encounter_id), `${seed}: villain on the bottom floor`).toBe(true);
          }
          // Whoever holds the prisoner is there to be fought.
          const captor = r.cast.story.strings.find((s) => s.from === `npc:${String(dun.prisoner_npc)}` && s.rel.toLowerCase() === "captive of" && s.to.startsWith("enc:"))?.to;
          if (captor) {
            rescues++;
            expect(levels[levels.length - 1].monsters.some((x) => `enc:${x.encounterId}` === captor), `${seed}: ${captor} in ${String(dun.id)}`).toBe(true);
          }
          // Random fights stay at easy / normal monsters; only a quest's
          // named foe may be stronger.
          const named = new Set(r.cast.encounters.map((e) => String(e.id)));
          for (const lvl of levels) {
            for (const x of lvl.monsters) {
              if (x.encounterId && named.has(x.encounterId)) continue;
              for (const n of x.encounterNames) expect(["easy", "normal"], `${seed}: ${n} in ${String(dun.id)}`).toContain(tier.get(n));
            }
          }
        }
      }
      expect(rescues).toBeGreaterThan(10);
    } finally {
      globalThis.fetch = real;
    }
  }, 60_000);
});
