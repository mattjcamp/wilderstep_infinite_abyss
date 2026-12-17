import { describe, expect, it } from "vitest";
import { patternsFileWith } from "./patternFile";
import { allRules, ruleToRow, rowToRecord, rowToRule } from "./rules";

const rec = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: id, shape: "[a] knows [b]", roles: [{ name: "a", kinds: ["person"] }, { name: "b", kinds: ["secret"] }],
  starts_from: "a", fits_when: [], adds: [{ from: "a", rel: "knows", to: "b" }], prompts: {}, fragments: [], ...extra,
});

describe("patternsFileWith", () => {
  it("applies working rows over the published records and keeps only the module's own", () => {
    const inherited = { patterns: [rec("P1"), rec("P2")] };
    const published = [rec("P1"), rec("P2"), rec("P3")];
    const [p2] = allRules([rec("P2")]);
    const work = { P2: ruleToRow({ ...p2, name: "Renamed" }), P9: ruleToRow({ ...p2, id: "P9", name: "New one" }) };
    const file = patternsFileWith(published, inherited, work) as { patterns: Array<{ id: string; name: string }> };
    expect(file.patterns.map((p) => [p.id, p.name])).toEqual([["P2", "Renamed"], ["P3", "P3"], ["P9", "New one"]]);
  });
  it("leaves out a working row that doesn't read as a situation", () => {
    const [p1] = allRules([rec("P1")]);
    const file = patternsFileWith([rec("P1")], null, { P1: { ...ruleToRow(p1), Name: "", Shape: "" } }) as { patterns: Array<{ name: string }> };
    expect(file.patterns.map((p) => p.name)).toEqual(["P1"]);
  });
});

describe("Cut situations", () => {
  it("stay on the board and in the file, marked Cut", () => {
    const [cut] = allRules([rec("P5", { status: "Cut", writer: "Matt" })]);
    expect(cut.status).toBe("Cut");
    const row = ruleToRow(cut);
    expect(rowToRule(row).rule?.status).toBe("Cut");
    expect(rowToRecord(row)).toMatchObject({ id: "P5", status: "Cut", writer: "Matt" });
  });
});
