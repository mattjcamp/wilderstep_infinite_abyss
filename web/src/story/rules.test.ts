import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { normalizePatterns, payoffAdds } from "./ideas";
import { deriveStoryGraph, normalizeAnnotations } from "./derive";
import { exampleFor, importedRules, newRule, removeRole, renameRole, rowToRule, rowToTsv, ruleFits, ruleFromSelection, ruleProblems, ruleToRow, sameAsImported, SHEET_COLUMNS } from "./rules";

const raw = JSON.parse(readFileSync(path.resolve(__dirname, "./__fixtures__/patterns.json"), "utf8"));
const patterns = normalizePatterns(raw);
const rowsTsv = readFileSync(path.resolve(__dirname, "../../../resources/fragments/patterns-starter.tsv"), "utf8").trim().split("\n");

describe("rule ↔ sheet row", () => {
  it("round-trips every pattern through its sheet row unchanged", () => {
    for (const p of patterns) {
      const { rule, warnings } = rowToRule(ruleToRow(p));
      expect(warnings).toEqual([]);
      expect(rule).toEqual(p);
    }
  });

  it("writes the same cells as the sheet for a starter row", () => {
    const header = rowsTsv[0].split("\t");
    const cells = rowsTsv[1].split("\t");
    const row = ruleToRow(patterns.find((p) => p.id === "P001")!);
    for (const col of ["Roles", "Starts from", "Fits when", "Adds", "Prompts", "Fragments"] as const) {
      expect(row[col]).toBe(cells[header.indexOf(col)]);
    }
  });

  it("reports the parser's warnings without the row prefix", () => {
    const row = { ...ruleToRow(patterns[0]), Adds: "villain zaps nobody" };
    expect(rowToRule(row).warnings).toEqual(['can\'t read "villain zaps nobody" — write it as "[role] relation [role]".']);
  });

  it("makes a pasteable line in column order", () => {
    const row = ruleToRow({ ...newRule(new Set(["P001"])), name: "Two\tlines\nhere" });
    const cells = rowToTsv(row).split("\t");
    expect(cells).toHaveLength(SHEET_COLUMNS.length);
    expect(cells[0]).toBe("P002");
    expect(cells[1]).toBe("Two lines here");
  });
});

describe("ruleProblems", () => {
  it("flags roles nothing ties in, and roles the shape skips", () => {
    const r = newRule(new Set());
    expect(ruleProblems(r)).toEqual([expect.stringMatching(/^No payoff yet/)]);
    const loose = { ...r, roles: [...r.roles, { name: "witness", kinds: ["person"] }] };
    expect(ruleProblems(loose)).toEqual([
      "Nothing the rule adds ties [witness] to [hero].",
      "The shape doesn't mention [witness].",
      expect.stringMatching(/^No payoff yet/),
    ]);
  });
});

describe("payoff and reveal", () => {
  const row = (payoff: string, reveal = "") => ({
    ID: "PX", Name: "False accusation", Category: "Twist", Description: "", Shape: "[accuser] blames [innocent] for [crime]",
    Roles: "crime: event; accuser: person; innocent: person; culprit: person, creature; clear name: quest", "Starts from": "crime",
    "Fits when": "has caused", Adds: "culprit caused crime; accuser accuses innocent", Payoff: payoff, Reveal: reveal,
    Prompts: "", Fragments: "", Theme: "", Tone: "", Writer: "", Status: "Draft", Notes: "", Openings: "",
  });
  it("reads a payoff and a reveal, and writes them back the same", () => {
    const { rule, warnings } = rowToRule(row("meet innocent; given by innocent", "culprit caused crime; told by innocent"));
    expect(warnings).toEqual([]);
    expect(rule!.category).toBe("Twist");
    expect(rule!.payoff).toEqual({ quest: "clear name", objective: "meet", target: "innocent", giver: "innocent" });
    expect(rule!.reveal).toEqual({ hidden: [{ from: "culprit", rel: "caused", to: "crime" }], by: "innocent" });
    // The editor keeps the payoff apart from Adds; the game reads both.
    expect(rule!.adds).toHaveLength(2);
    expect(rowToRule(ruleToRow(rule!)).rule).toEqual(rule);
    expect(ruleProblems(rule!).some((m) => /payoff/i.test(m))).toBe(false);
  });
  it("warns about a payoff or reveal it can't read", () => {
    expect(rowToRule(row("slay innocent")).warnings.join(" ")).toMatch(/isn't one of/);
    expect(rowToRule(row("meet innocent", "accuser loves culprit")).warnings.join(" ")).toMatch(/isn't one of the Adds/);
    expect(rowToRule(row("", "culprit caused crime")).warnings.join(" ")).toMatch(/needs a Payoff/);
  });
  it("renames and removes roles in the payoff and reveal too", () => {
    const { rule } = rowToRule(row("meet innocent; given by innocent", "culprit caused crime; told by innocent"));
    const renamed = renameRole(rule!, "innocent", "scapegoat");
    expect(renamed.payoff).toMatchObject({ target: "scapegoat", giver: "scapegoat" });
    expect(renamed.reveal?.by).toBe("scapegoat");
    const removed = removeRole(rule!, "culprit");
    expect(removed.reveal).toBeUndefined();
  });
  it("reads a premise's Openings and warns about unknown ones", () => {
    const premise = { ...row(""), "Starts from": "", "Fits when": "", Openings: "bounty; writing" };
    const { rule, warnings } = rowToRule(premise);
    expect(warnings).toEqual([]);
    expect(rule!.openings).toEqual(["bounty", "writing"]);
    expect(ruleToRow(rule!).Openings).toBe("bounty; writing");
    expect(rowToRule({ ...premise, Openings: "ambush" }).warnings.join(" ")).toMatch(/isn't one of/);
    expect(rowToRule({ ...row(""), Openings: "plea" }).warnings.join(" ")).toMatch(/only matter for a premise/);
  });
  it("reads a choice: rescue one role or another", () => {
    const { rule, warnings } = rowToRule(row("rescue innocent or accuser; given by culprit"));
    expect(warnings).toEqual([]);
    expect(rule!.payoff).toEqual({ quest: "clear name", objective: "rescue", target: "innocent", or: "accuser", giver: "culprit" });
    expect(ruleToRow(rule!).Payoff).toBe("rescue innocent or accuser; given by culprit; quest clear name");
    expect(rowToRule(ruleToRow(rule!)).rule).toEqual(rule);
    // The game reads both sides as the quest's meetings.
    expect(payoffAdds(rule!.payoff)).toEqual(expect.arrayContaining([
      { from: "clear name", rel: "meet", to: "innocent" },
      { from: "clear name", rel: "meet", to: "accuser" },
    ]));
    // Losing one side leaves an ordinary rescue of the other.
    expect(removeRole(rule!, "innocent").payoff).toEqual({ quest: "clear name", objective: "rescue", target: "accuser", giver: "culprit" });
    expect(removeRole(rule!, "accuser").payoff).toEqual({ quest: "clear name", objective: "rescue", target: "innocent", giver: "culprit" });
    expect(renameRole(rule!, "accuser", "witness").payoff?.or).toBe("witness");
  });
});

describe("role edits", () => {
  const theft = patterns.find((p) => p.id === "P001")!;
  it("renames a role everywhere", () => {
    const r = renameRole(theft, "villain", "thief");
    expect(r.shape).toBe("[thief] took [sacred thing] from [holy place], which caused [curse]");
    expect(r.starts_from).toBe("thief");
    expect(r.adds[0]).toEqual({ from: "thief", rel: "caused", to: "theft" });
    expect(rowToRule(ruleToRow(r)).warnings).toEqual([]);
    expect(renameRole(theft, "villain", "curse")).toBe(theft);
  });
  it("removes a role and what uses it", () => {
    const r = removeRole(theft, "curse");
    expect(r.roles.map((x) => x.name)).not.toContain("curse");
    expect(r.adds).toHaveLength(3);
    expect(r.prompts.curse).toBeUndefined();
  });
});

describe("ruleFromSelection", () => {
  const input = {
    start: { map_id: "town", col: 0, row: 0 },
    maps: [{ id: "town", name: "Willowbrook", grid: [[{ id: "g" }, { id: "g", npc: "gareth" }]] }],
    npcs: [{ id: "gareth", name: "Gareth", sprite: "person/x.png" }],
    quests: [{ id: "revenge", name: "Revenge", main_quest: true, start_triggers: [{ kind: "game_start" }], steps: [{ kind: "kill", encounter_id: "king" }, { kind: "retrieve", item_id: "skull" }] }],
    items: [{ id: "skull", name: "Crystal Skull", item_type: "quest_item" }],
    encounters: [{ id: "king", name: "The Orc King" }, { id: "dead", name: "Restless Dead" }],
    spawns: [], dungeons: [], lore: [],
  };
  const drawn = normalizeAnnotations({
    cards: [{ id: "card:theft", kind: "event", label: "The Theft" }],
    strings: [
      { id: "s1", from: "enc:king", to: "card:theft", rel: "caused" },
      { id: "s2", from: "card:theft", to: "item:skull", rel: "took" },
      { id: "s3", from: "card:theft", to: "enc:dead", rel: "caused" },
      { id: "s4", from: "npc:gareth", to: "enc:king", rel: "mentions" },
    ],
  });
  const g = deriveStoryGraph(input, drawn);

  it("turns picked cards into roles, their strings into adds, and starts from the first", () => {
    const { rule, skipped } = ruleFromSelection(["enc:king", "card:theft", "item:skull", "enc:dead", "npc:gareth"], g, new Set(["P001"]), "Test");
    expect(rule.id).toBe("P002");
    expect(rule.roles).toEqual([
      { name: "foe", kinds: ["creature"] },
      { name: "event", kinds: ["event"] },
      { name: "thing", kinds: ["item"] },
      { name: "other foe", kinds: ["creature"] },
    ]);
    expect(rule.starts_from).toBe("foe");
    expect(rule.adds).toEqual([
      { from: "foe", rel: "caused", to: "event" },
      { from: "event", rel: "took", to: "thing" },
      { from: "event", rel: "caused", to: "other foe" },
    ]);
    expect(rule.fits_when).toEqual([{ check: "main villain" }, { check: "lacks", arg: "caused" }]);
    expect(rule.prompts.thing).toBe("Who or what plays the part of Crystal Skull?");
    expect(skipped).toEqual([{ label: "Gareth", why: "no string joins it to the other cards" }]);
    // It reads back cleanly as a sheet row.
    expect(rowToRule(ruleToRow(rule)).warnings).toEqual([]);
    expect(ruleProblems(rule).filter((m) => !/^No payoff yet/.test(m))).toEqual([]);
  });

  it("fits the board it came from only where the story isn't yet", () => {
    const { rule } = ruleFromSelection(["enc:king", "card:theft", "item:skull"], g, new Set());
    expect(ruleFits(rule, g, input).map((f) => f.id)).toEqual([]);
  });
});

describe("working copy vs the sheet", () => {
  const raw = [{
    id: "P900", name: "Test", shape: "[a] knows [b]",
    roles: [{ name: "a", kinds: ["person"] }, { name: "b", kinds: ["secret"] }],
    starts_from: "a", fits_when: [], adds: [{ from: "a", rel: "knows", to: "b" }],
    prompts: {}, fragments: [], writer: "Matt", tone: "grim", notes: "keep me", status: "Ready",
  }];

  it("keeps writer, tone and notes from the import so a copied row doesn't blank them", () => {
    const [r] = importedRules(raw);
    const row = ruleToRow(r);
    expect([row.Writer, row.Tone, row.Notes]).toEqual(["Matt", "grim", "keep me"]);
  });

  it("matches a row that says the same thing, however it's spaced", () => {
    const [r] = importedRules(raw);
    const row = { ...ruleToRow(r), Roles: "a:person ;  b: secret", Adds: " a knows b " };
    expect(sameAsImported(row, r)).toBe(true);
  });

  it("doesn't match a row with a real change", () => {
    const [r] = importedRules(raw);
    expect(sameAsImported({ ...ruleToRow(r), Adds: "a fears b" }, r)).toBe(false);
    expect(sameAsImported({ ...ruleToRow(r), Notes: "changed" }, r)).toBe(false);
  });
});

describe("exampleFor", () => {
  const rule = {
    id: "P1", name: "Forbidden knowledge", shape: "[seeker] discovered [secret] at [site], attracting [guardian]",
    roles: [
      { name: "seeker", kinds: ["person"] }, { name: "secret", kinds: ["secret"] },
      { name: "site", kinds: ["place"] }, { name: "guardian", kinds: ["person", "creature"] },
    ],
    starts_from: "seeker", fits_when: [], adds: [], prompts: {}, fragments: [],
  };
  it("fills roles from board cards, each card once, with stand-ins for the rest", () => {
    const nodes = [
      { id: "a", kind: "person", label: "Gareth" },
      { id: "b", kind: "place", label: "the Orc Caves" },
    ];
    const ex = exampleFor(rule as never, nodes, 0);
    expect(ex.text).toMatch(/^Gareth discovered .+ at the Orc Caves, attracting .+\.$/);
    expect(ex.fromBoard).toBe(2);
    expect(ex.roles).toBe(4);
    expect(ex.text).not.toMatch(/\[/);
  });
  it("works with an empty board", () => {
    const ex = exampleFor(rule as never, [], 3);
    expect(ex.fromBoard).toBe(0);
    expect(ex.text).not.toMatch(/\[/);
  });
});
