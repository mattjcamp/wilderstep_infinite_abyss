import { describe, expect, it } from "vitest";
import type { StoryInput } from "../story/derive";
import { boardsOn, newBoardId, withBoard, withBoardId } from "./placing";
import { beatPopups, type Popup } from "./popups";

type Rec = Record<string, unknown>;

function world(beats: Rec[], cells: Rec[] = [], over: Partial<StoryInput> = {}): StoryInput {
  return {
    maps: [{ id: "town", name: "Hallowmere", grid: [[{ id: "grass" }, ...cells]] }],
    dungeons: [], items: [{ id: "rope", name: "Rope" }], lore: [], encounters: [{ id: "ogre", name: "Ogre", monsters: ["Ogre"] }],
    npcs: [{ id: "bob", name: "Bob", dialogs: [{ text: "Hi." }] }, { id: "ann", name: "Ann" }],
    quests: beats.map((b) => ({ adventure_id: "a", adventure: "The Seal", ...b })), ...over,
  } as unknown as StoryInput;
}
const kinds = (ps: Popup[]) => ps.map((p) => (p.kind === "card" ? p.as : p.kind));
const MEET: Rec = { id: "find", name: "Find Bob", description: "Bob is gone.", start_dialog: "Help me!", end_dialog: "Thanks again.", start_triggers: [{ kind: "enter_map", map_id: "town", message: "A cry for help." }], steps: [{ id: "s", name: "Find Bob", kind: "meet", npc_id: "bob" }], rewards: { gold: 5, xp: 10, items: ["rope"] } };

describe("a beat's pop-ups", () => {
  it("shows the start, the talk, the end, and what is said later", () => {
    const ps = beatPopups("find", world([MEET, { id: "next", name: "Next", steps: [] }]));
    expect(kinds(ps)).toEqual(["quest-new", "talk", "quest", "talk"]);
    expect(ps[0].when).toBe("On entering Hallowmere");
    expect(ps[1]).toMatchObject({ name: "Bob", text: "Help me!" });
    expect(ps[2]).toMatchObject({ card: { subtitle: expect.stringContaining("+5 gold, +10 XP, +Rope") } });
    expect(ps[3]).toMatchObject({ text: "Thanks again." });
  });

  it("lets the person be themselves again when the adventure ends", () => {
    expect(kinds(beatPopups("find", world([MEET]))).at(-1)).toBe("note");
  });

  it("shows the notice with the words written for it", () => {
    const ps = beatPopups("find", world([{ ...MEET, start_triggers: [], boards: ["b"] }], [{ id: "x", board: "b" }]));
    expect(kinds(ps).slice(0, 2)).toEqual(["board", "quest-accept"]);
    expect(ps[0]).toMatchObject({ when: "At the notice board in Hallowmere", entry: { description: "Help me!" } });
  });

  it("shows the giver's offer and handing in, with the notice left to the description", () => {
    const ps = beatPopups("kill", world([{ id: "kill", name: "Slay", description: "End it.", start_dialog: "Please.", boards: ["b"], return_to_giver: true, steps: [{ id: "s", name: "Slay", kind: "kill", encounter_id: "ogre", map_id: "town" }] }], [{ id: "x", board: "b" }, { id: "x", quest: "kill", npc: "ann" }]));
    expect(kinds(ps)).toEqual(["giver", "board", "quest-accept", "fight", "step-final", "giver", "quest"]);
    expect(ps[1]).toMatchObject({ entry: { description: "End it.", postedBy: "Ann" } });
  });

  it("shows the page of the lore to read", () => {
    const ps = beatPopups("study", world([{ id: "study", name: "Study", steps: [{ id: "s", kind: "read_lore", lore_id: "tale" }], start_triggers: [{ kind: "game_start" }] }], [], { lore: [{ id: "tale", name: "A Tale" }] }));
    expect(kinds(ps)).toEqual(["quest-new", "lore", "quest"]);
  });

  it("shows a prisoner set free, with the words written for it", () => {
    const beat = { id: "free", name: "Free Ann", steps: [{ id: "s", kind: "free", npc_id: "ann", meet_dialog: "They went north.", dungeon_id: "lair", dungeon_level: 1 }], start_triggers: [{ kind: "game_start" }] };
    const ps = beatPopups("free", world([beat], [], { dungeons: [{ id: "lair", levels: [{}] }] }));
    expect(kinds(ps).slice(0, 3)).toEqual(["quest-new", "freed", "quest"]);
    expect(ps[1]).toMatchObject({ name: "Ann", text: "They went north." });
  });

  it("is empty for a beat that isn't there", () => expect(beatPopups("nope", world([MEET]))).toEqual([]));
});

describe("notice boards", () => {
  const maps = world([], [{ id: "shop_notice_board" }, { id: "object_notice_board", board: "b" }]).maps;
  it("lists the ones in use first, and names a new one", () => {
    expect(boardsOn(maps).map((b) => [b.id, b.at.col])).toEqual([["b", 2], ["", 1]]);
    const at = { map: "town", col: 1, row: 0 };
    const id = newBoardId(maps, at);
    expect(id).toBe("hallowmere_notice_board");
    expect(boardsOn(withBoardId(maps, at, id)).map((b) => b.id)).toEqual([id, "b"]);
  });
  it("posts a beat that followed another once that one is done, and back", () => {
    const beat: Rec = { id: "x", start_triggers: [{ kind: "quest_done", quest_id: "find" }] };
    const posted = withBoard(beat, "b", true);
    expect(posted).toEqual({ id: "x", boards: ["b"], requires: ["find"] });
    expect(withBoard(posted, "b", false)).toEqual(beat);
    expect(withBoard(posted, "b", false, true)).toEqual({ id: "x", requires: ["find"] });
  });
});
