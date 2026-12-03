import { describe, expect, it } from "vitest";
import { mulberry32 } from "@/battle/rng";
import { previewFills, unsetModuleTokens } from "./preview";
import type { Fragment } from "./types";

const line: Fragment = {
  id: "D4",
  kind: "dialog",
  text: "{npc} hasn't paid {npc.his} tab since {npc.he} went up to {place}.",
  status: "Ready",
};
const names: Fragment[] = [
  { id: "n1", kind: "name", text: "Wenna", name_kind: "Person", gender: "Female" },
  { id: "n2", kind: "name", text: "the Drowned Chapel", name_kind: "Place" },
];

describe("previewFills", () => {
  it("keeps module values and samples the rest from the library's names", () => {
    const fills = previewFills(line, names, {}, mulberry32(1), 5);
    expect(fills).toEqual([
      { text: "Wenna hasn't paid her tab since she went up to the Drowned Chapel.", sampled: ["place"] },
    ]);
    const set = previewFills(line, names, { place: "the Salt Caves" }, mulberry32(1), 5);
    expect(set[0]).toEqual({ text: "Wenna hasn't paid her tab since she went up to the Salt Caves.", sampled: [] });
  });

  it("gives varied fills when there's variety to give", () => {
    const fills = previewFills({ ...line, text: "Beware {a_monster} near {town}." }, [], {}, mulberry32(7), 5);
    expect(fills.length).toBeGreaterThan(2);
    expect(new Set(fills.map((f) => f.text)).size).toBe(fills.length);
    for (const f of fills) expect(f.text).toMatch(/^Beware an? \w/);
  });
});

describe("unsetModuleTokens", () => {
  it("lists the module tokens a line needs that aren't set", () => {
    expect(unsetModuleTokens({ ...line, text: "{a_monster} at {town}, said {npc}." }, { town: "X" })).toEqual([
      "monster",
    ]);
  });
});
