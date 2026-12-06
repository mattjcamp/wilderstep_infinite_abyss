import { describe, expect, it } from "vitest";
import {
  ensureQuestStates,
  parseQuestsFile,
  parseStartTriggers,
  questsOnBoard,
  questsStartedBy,
  questUnlocked,
  type QuestState,
} from "./Quests";

const file = {
  quests: [
    {
      id: "main",
      name: "Main",
      start_triggers: [{ kind: "game_start", message: "Your story begins." }],
      steps: [{ id: "s", kind: "discover", map_id: "town", col: 1, row: 1 }],
    },
    {
      id: "haunt",
      name: "Haunt",
      start_triggers: [
        { kind: "enter_map", map_id: "crypt" },
        { kind: "read_lore", lore_id: "ghost_note" },
      ],
      steps: [],
    },
    {
      id: "flee",
      name: "Flee",
      start_triggers: [{ kind: "leave_map", map_id: "town" }],
      steps: [],
    },
    { id: "rats", name: "Rats", boards: ["hallowmere_board"], steps: [] },
    { id: "wolves", name: "Wolves", boards: ["hallowmere_board", "inn"], steps: [] },
  ],
};

function setup() {
  const defs = parseQuestsFile(file);
  const states = new Map<string, QuestState>();
  ensureQuestStates(defs, states);
  return { defs, states };
}

describe("parseStartTriggers", () => {
  it("drops unknown kinds and triggers missing their id", () => {
    const t = parseStartTriggers([
      { kind: "enter_map" },
      { kind: "read_lore", lore_id: "  " },
      { kind: "teleport", map_id: "x" },
      { kind: "leave_map", map_id: " town " },
      null,
    ]);
    expect(t).toEqual([{ kind: "leave_map", mapId: "town", loreId: "", questId: "", message: "" }]);
  });
  it("returns [] for non-arrays", () => {
    expect(parseStartTriggers(undefined)).toEqual([]);
  });
});

describe("questsStartedBy", () => {
  it("matches each event kind", () => {
    const { defs, states } = setup();
    const ids = (ev: Parameters<typeof questsStartedBy>[2]) =>
      questsStartedBy(defs, states, ev).map((r) => r.def.id);
    expect(ids({ kind: "game_start" })).toEqual(["main"]);
    expect(ids({ kind: "enter_map", mapId: "crypt" })).toEqual(["haunt"]);
    expect(ids({ kind: "enter_map", mapId: "town" })).toEqual([]);
    expect(ids({ kind: "leave_map", mapId: "town" })).toEqual(["flee"]);
    expect(ids({ kind: "read_lore", loreId: "ghost_note" })).toEqual(["haunt"]);
  });
  it("carries the matching trigger's message", () => {
    const { defs, states } = setup();
    expect(questsStartedBy(defs, states, { kind: "game_start" })[0].trigger.message).toBe(
      "Your story begins.",
    );
  });
  it("skips quests that are no longer available", () => {
    const { defs, states } = setup();
    states.get("haunt")!.status = "active";
    expect(questsStartedBy(defs, states, { kind: "enter_map", mapId: "crypt" })).toEqual([]);
  });
});

describe("questsOnBoard", () => {
  it("lists available quests posted on the board", () => {
    const { defs, states } = setup();
    expect(questsOnBoard(defs, states, "hallowmere_board").map((d) => d.id)).toEqual([
      "rats",
      "wolves",
    ]);
    states.get("rats")!.status = "active";
    expect(questsOnBoard(defs, states, "hallowmere_board").map((d) => d.id)).toEqual(["wolves"]);
    expect(questsOnBoard(defs, states, "")).toEqual([]);
  });
});

describe("quest_done triggers", () => {
  it("parses quest_id and drops one without it", () => {
    expect(parseStartTriggers([{ kind: "quest_done" }, { kind: "quest_done", quest_id: " act1 ", message: "Next!" }])).toEqual([
      { kind: "quest_done", mapId: "", loreId: "", questId: "act1", message: "Next!" },
    ]);
  });
  it("starts the next stage when its quest is turned in, once", () => {
    const defs = parseQuestsFile({
      quests: [
        { id: "act1", name: "Act 1", steps: [] },
        { id: "act2", name: "Act 2", start_triggers: [{ kind: "quest_done", quest_id: "act1" }], steps: [] },
      ],
    });
    const states = new Map<string, QuestState>();
    ensureQuestStates(defs, states);
    expect(questsStartedBy(defs, states, { kind: "quest_done", questId: "other" })).toEqual([]);
    expect(questsStartedBy(defs, states, { kind: "quest_done", questId: "act1" }).map((h) => h.def.id)).toEqual(["act2"]);
    states.get("act2")!.status = "active";
    expect(questsStartedBy(defs, states, { kind: "quest_done", questId: "act1" })).toEqual([]);
  });
});

describe("requires (only available after)", () => {
  const defs = parseQuestsFile({
    quests: [
      { id: "act1", name: "Act 1", steps: [] },
      { id: "act2", name: "Act 2", requires: ["act1", "ghost"], boards: ["b"], start_triggers: [{ kind: "enter_map", map_id: "town" }], steps: [] },
    ],
  });
  it("holds back triggers and boards until every required quest is turned in", () => {
    const states = new Map<string, QuestState>();
    ensureQuestStates(defs, states);
    const act2 = defs[1];
    expect(act2.requires).toEqual(["act1", "ghost"]);
    expect(questUnlocked(act2, states)).toBe(false);
    expect(questsStartedBy(defs, states, { kind: "enter_map", mapId: "town" })).toEqual([]);
    expect(questsOnBoard(defs, states, "b")).toEqual([]);
    states.get("act1")!.status = "completed";
    expect(questUnlocked(act2, states)).toBe(false);
    states.get("act1")!.status = "turned_in";
    expect(questUnlocked(act2, states)).toBe(true); // "ghost" doesn't exist: ignored
    expect(questsStartedBy(defs, states, { kind: "enter_map", mapId: "town" }).map((h) => h.def.id)).toEqual(["act2"]);
    expect(questsOnBoard(defs, states, "b").map((d) => d.id)).toEqual(["act2"]);
  });
});
