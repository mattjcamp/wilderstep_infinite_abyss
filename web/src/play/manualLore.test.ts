import { describe, expect, it } from "vitest";
import { loreFromManual, markdownToParagraphs, syncManualLore } from "./manualLore";


describe("markdownToParagraphs", () => {
  it("flattens prose, tables and lists; drops headings, HTML and pictures", () => {
    expect(
      markdownToParagraphs([
        "### Heading",
        "Walk **into** things with `W A S D`,",
        "or see [Combat](#combat).",
        "",
        '<p align="center">',
        '  <img src="x.png">',
        "</p>",
        "",
        "| Key | Action | Touch |",
        "|---|---|---|",
        "| `P` | Party screen | **Party** |",
        "| `F` | Fullscreen | |",
        "",
        "- **Defeat** a foe.",
      ]),
    ).toEqual([
      "Walk into things with W A S D, or see Combat.",
      "P: Party screen. Touch: Party.",
      "F: Fullscreen.",
      "• Defeat a foe.",
    ]);
  });
});

describe("loreFromManual", () => {
  it("joins same-id blocks, honours lore:skip, and rejects bad markers", () => {
    const md = [
      "Not exported.",
      "<!-- lore: howto_a | How to Play: A -->",
      "One.",
      "<!-- lore:skip -->",
      "Skipped.",
      "<!-- /lore:skip -->",
      "<!-- /lore -->",
      "<!-- lore: howto_a | How to Play: A -->",
      "Two.",
      "<!-- /lore -->",
    ].join("\n");
    expect(loreFromManual(md)).toEqual([
      {
        id: "howto_a",
        name: "How to Play: A",
        tags: ["How to Play"],
        xp: 0,
        known_from_start: true,
        paragraphs: ["One.", "Two."],
      },
    ]);
    expect(() => loreFromManual("<!-- lore: howto_a | A -->\nx")).toThrow(/never closed/);
    expect(() => loreFromManual("<!-- lore: guide | A -->\n<!-- /lore -->")).toThrow(/howto_/);
  });

  it("keeps non-howto records and their order when syncing", () => {
    const gen = loreFromManual("<!-- lore: howto_b | B -->\nNew.\n<!-- /lore -->");
    const out = syncManualLore(
      [{ id: "x" }, { id: "howto_old" }, { id: "howto_b", paragraphs: ["Stale."] }, { id: "y" }],
      gen,
    );
    expect(out.map((r) => r.id)).toEqual(["x", "howto_b", "y"]);
    expect(out[1].paragraphs).toEqual(["New."]);
  });
});
