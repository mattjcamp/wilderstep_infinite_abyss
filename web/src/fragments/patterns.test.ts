/** The Patterns tab importer (scripts/lib/patternSheet.mjs), run on the
 *  six starter rows (resources/fragments/patterns-starter.tsv). */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error — plain .mjs script module, no type declarations
import { parseAdd, patternsFromSheets } from "../../scripts/lib/patternSheet.mjs";

const rows = JSON.parse(readFileSync(path.resolve(__dirname, "../../scripts/lib/__fixtures__/patterns-rows.json"), "utf8"));

describe("patternsFromSheets", () => {
  it("reads the starter patterns with no warnings", () => {
    const r = patternsFromSheets(new Map([["Patterns", rows]]));
    expect(r.warnings).toEqual([]);
    expect(r.patterns.map((p: { id: string }) => p.id)).toEqual(["P001", "P002", "P003", "P004", "P005", "P006", "P007"]);
    expect(r.ready).toBe(7);
    const theft = r.patterns[0];
    expect(theft.roles[1]).toEqual({ name: "sacred thing", kinds: ["item"] });
    expect(theft.fits_when).toEqual([{ check: "main villain" }, { check: "lacks", arg: "caused" }]);
    expect(theft.adds[2]).toEqual({ from: "theft", rel: "took from", to: "holy place" });
    expect(theft.prompts["curse"]).toBe("What went wrong once it was gone?");
    expect(theft.fragments).toEqual([{ role: "theft", kind: "history", type: "Theft" }]);
    expect(r.patterns[1].adds).toContainEqual({ from: "captive", rel: "captive of", to: "villain" });
    expect(r.patterns[1].adds).toContainEqual({ from: "rescue", rel: "unlocks", to: "next quest" });
    expect(r.patterns[2].fragments).toEqual([{ role: "lore", kind: "lore" }]);
    expect(r.patterns[3].fragments).toEqual([]);
    expect(r.patterns[4].adds).toContainEqual({ set: "locked line" });
  });

  it("is quiet without the tab, and empty for a tab with only headers", () => {
    expect(patternsFromSheets(new Map()).found).toBe(false);
    const r = patternsFromSheets(new Map([["Patterns", [rows[0]]]]));
    expect(r.found).toBe(true);
    expect(r.patterns).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("warns about what it can't read", () => {
    const bad = [
      rows[0],
      ["P9", "Bad", "[hero] meets [ghost]", "hero: person, wizard; ghost", "nobody", "sometimes; has fears", "hero waves; set: color", "x: ?", "hero: song"],
    ];
    const w = patternsFromSheets(new Map([["Patterns", bad]])).warnings.join("\n");
    expect(w).toMatch(/unknown kind\(s\) wizard/);
    expect(w).toMatch(/role "ghost" needs "name: kinds"/);
    expect(w).toMatch(/\[ghost\], which isn't in Roles/);
    expect(w).toMatch(/"Starts from" names "nobody"/);
    expect(w).toMatch(/unknown check "sometimes"/);
    expect(w).toMatch(/can't read "hero waves"/);
    expect(w).toMatch(/unknown change "set: color"/);
    expect(w).toMatch(/fragment "hero: song" needs/);
  });
});

describe("parseAdd", () => {
  it("prefers the longest role name and keeps multi-word relations", () => {
    expect(parseAdd("rescue unlocks next quest", ["quest", "next quest", "rescue"])).toEqual({ from: "rescue", rel: "unlocks", to: "next quest" });
    expect(parseAdd("Theft  took from  holy place", ["theft", "holy place"])).toEqual({ from: "theft", rel: "took from", to: "holy place" });
    expect(parseAdd("set: locked line", [])).toEqual({ set: "locked line" });
  });
});

describe("premises", () => {
  it("reads a row with a blank Starts from as a premise, with no warning", () => {
    const header = ["ID", "Name", "Shape", "Roles", "Starts from", "Adds"];
    const r = patternsFromSheets(new Map([["Patterns", [header, ["P101", "Stolen relic", "[villain] stole [relic]", "villain: creature; relic: item", "", "villain took relic"]]]]));
    expect(r.warnings).toEqual([]);
    expect(r.patterns[0].starts_from).toBe("");
  });
});
