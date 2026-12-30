import { describe, expect, it } from "vitest";
import { beatFields } from "./beatForm";

const meet = [{ kind: "meet", npc_id: "bob" }];
const at = (beat: object, said: { given?: boolean; posted?: boolean } = {}, kind: "main" | "side" = "side", after = true) =>
  beatFields({ id: "x", ...beat }, { given: false, posted: false, ...said }, { kind, beats: [{ id: "x" }, ...(after ? [{ id: "y" }] : [])] as never });

describe("the beat form's fields", () => {
  it("has no dialog when a beat only starts from another beat or a map", () => {
    expect(at({ steps: [{ kind: "read_lore" }] })).toEqual({ start: null, end: null, returnToGiver: false, choice: false, finale: false });
  });
  it("asks for the notice, not a person's words, when it is on a board", () => {
    expect(at({ steps: [{ kind: "kill" }] }, { posted: true })).toMatchObject({ start: "notice", end: null, returnToGiver: false });
  });
  it("asks for the giver's words when someone gives it", () => {
    expect(at({ steps: [] }, { given: true, posted: true })).toMatchObject({ start: "giver", end: null, returnToGiver: true });
    expect(at({ steps: [], return_to_giver: true }, { given: true })).toMatchObject({ end: "giver" });
  });
  it("asks what someone met says later, while the adventure still runs", () => {
    expect(at({ steps: meet }).end).toBe("met");
    expect(at({ steps: meet }, {}, "side", false).end).toBeNull();
    expect(at({ steps: meet, end_dialog: "Bye." }, {}, "side", false).end).toBe("met");
  });
  it("asks what someone set free says later only when they have a home", () => {
    const steps = [{ kind: "free", npc_id: "bob" }];
    expect(at({ steps }).end).toBeNull();
    expect(beatFields({ id: "x", steps }, { given: false, posted: false }, { kind: "side", beats: [{ id: "x" }, { id: "y" }] as never }, () => true).end).toBe("met");
  });
  it("offers a choice for several goals, and the finale in a main adventure", () => {
    expect(at({ steps: [...meet, ...meet] }, {}, "main")).toMatchObject({ choice: true, finale: true });
  });
});
