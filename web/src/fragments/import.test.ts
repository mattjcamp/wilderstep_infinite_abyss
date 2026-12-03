/**
 * The spreadsheet importer lives in scripts/ (plain .mjs so it runs
 * with bare `node`); these tests run it against a snapshot of the real
 * Fragment Library sheet.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error — plain .mjs script module, no type declarations
import { readXlsx, decodeXml } from "../../scripts/lib/readXlsx.mjs";
// @ts-expect-error — plain .mjs script module, no type declarations
import { fragmentsFromSheets, KNOWN_TOKENS as SCRIPT_TOKENS } from "../../scripts/lib/fragmentSheet.mjs";
import { KNOWN_TOKENS } from "./fill";
import { normalizeFragments, type Fragment } from "./types";

const fixture = path.resolve(__dirname, "../../scripts/lib/__fixtures__/fragment-library.xlsx");

describe("readXlsx", () => {
  it("reads every tab with its header row", () => {
    const sheets = readXlsx(readFileSync(fixture)) as Map<string, unknown[][]>;
    expect([...sheets.keys()]).toEqual([
      "Start Here", "Tokens", "History Events", "Plot Shapes", "Twists",
      "NPCs", "Dialog", "Lore", "Places", "Names",
    ]);
    const dialog = sheets.get("Dialog")!;
    expect(dialog[0]).toEqual(["ID", "Line", "Line type", "Speaker role", "Mood", "Theme", "Writer", "Status", "Notes"]);
    expect(dialog[3][1]).toBe("They say {villain} keeps {item} somewhere under {place}.");
    expect(dialog[35][8]).toBe(42);
  });

  it("decodes XML entities", () => {
    expect(decodeXml("&quot;A&amp;B&quot; &#39;x&#x27;")).toBe("\"A&B\" 'x'");
  });
});

describe("fragmentsFromSheets", () => {
  const sheets = readXlsx(readFileSync(fixture));
  const { fragments, warnings, counts } = fragmentsFromSheets(sheets) as {
    fragments: Fragment[];
    warnings: string[];
    counts: Record<string, { rows: number; ready: number }>;
  };

  it("maps each tab's columns onto fragment fields", () => {
    const byId = new Map(fragments.map((f) => [f.id, f]));
    expect(byId.get("P001")).toMatchObject({
      kind: "plot",
      title: "Rescue",
      text: "{npc} begs you to bring back {npc.his} daughter from {place}.",
      beats: expect.stringContaining("Free the captive"),
      theme: "Any",
      status: "Draft",
    });
    expect(byId.get("T002")).toMatchObject({ kind: "twist", title: "The monster is a cursed villager" });
    expect(byId.get("N003")).toMatchObject({ kind: "npc", role: "Fisher", secret: expect.any(String) });
    expect(byId.get("D016")).toMatchObject({ kind: "dialog", line_type: "Chat", mood: "Grieving", status: "Ready" });
    expect(byId.get("L002")).toMatchObject({ kind: "lore", title: "A letter never sent", lore_type: "Letter" });
    expect(byId.get("PL005")).toMatchObject({ kind: "place", map_style: "Volcanic" });
    expect(byId.get("name_varnfell_coast_drowned_chapel")).toMatchObject({
      kind: "name",
      text: "the Drowned Chapel",
      name_kind: "Place",
    });
  });

  it("drops Cut rows and counts Ready ones", () => {
    expect(fragments.some((f) => f.id === "D035")).toBe(false);
    expect(counts.dialog).toEqual({ rows: 34, ready: 22 });
    expect(counts.history).toEqual({ rows: 8, ready: 0 });
    expect(counts.name.rows).toBe(14);
  });

  it("produces records the game reads back unchanged", () => {
    expect(normalizeFragments(fragments)).toHaveLength(fragments.length);
  });

  it("only warns about the tabs and columns it doesn't import", () => {
    expect(warnings).toEqual([]);
  });

  it("flags unknown tokens, missing ids and duplicates", () => {
    const rows = new Map<string, unknown[][]>([
      ["Dialog", [["ID", "Line", "Status"], ["D1", "Hi {Town}", "Ready"], [null, "No id", "Draft"], ["D1", "Again", "Draft"]]],
    ]);
    const r = fragmentsFromSheets(rows) as { fragments: Fragment[]; warnings: string[] };
    expect(r.fragments.map((f) => f.id)).toEqual(["D1", "dialog_row3", "D1_2"]);
    expect(r.warnings.filter((w) => !w.includes("not found"))).toEqual([
      "Dialog row 2 (D1): unknown token {Town}.",
      "Dialog row 3: no ID — using \"dialog_row3\".",
      "Dialog row 4: duplicate ID \"D1\" — renamed \"D1_2\".",
    ]);
  });
});

describe("token lists", () => {
  it("the import script and the game agree on the known tokens", () => {
    expect([...SCRIPT_TOKENS]).toEqual([...KNOWN_TOKENS]);
  });
});
