import { describe, expect, it } from "vitest";
import { meetsGiverFirst } from "./meetFirst";

const defs = [
  { id: "hear", steps: [{ id: "h1", kind: "meet", npcId: "corrin" }] },
  { id: "rescue", steps: [{ id: "r1", kind: "meet", npcId: "tobin" }] },
];

describe("meetsGiverFirst", () => {
  it("talks to a giver first while another quest waits to meet them", () => {
    expect(meetsGiverFirst({ acceptedQuests: ["hear"] }, defs, "corrin", "rescue")).toBe(true);
  });
  it("opens their quest when nothing waits: not taken, done, or turned in", () => {
    expect(meetsGiverFirst({}, defs, "corrin", "rescue")).toBe(false);
    expect(meetsGiverFirst({ acceptedQuests: ["hear"], questStepsDone: { hear: ["h1"] } }, defs, "corrin", "rescue")).toBe(false);
    expect(meetsGiverFirst({ acceptedQuests: ["hear"], turnedInQuests: ["hear"] }, defs, "corrin", "rescue")).toBe(false);
  });
  it("leaves a giver's own quest alone", () => {
    expect(meetsGiverFirst({ acceptedQuests: ["hear"] }, defs, "corrin", "hear")).toBe(false);
  });
});
