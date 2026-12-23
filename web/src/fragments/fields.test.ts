import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanFragment, fragmentErrors, fragmentFieldsFor, fragmentSuggestions, newFragmentId } from "./fields";
import { FRAGMENT_KINDS, normalizeFragments } from "./types";

const library = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../public/modules/default/fragments.json"), "utf8"),
).fragments as Record<string, unknown>[];

describe("Story Detail editing", () => {
  it("saves every library record unchanged when nothing is edited", () => {
    for (const r of library) {
      expect(fragmentErrors(r)).toEqual({});
      expect(cleanFragment(r, r, String(r.id))).toEqual(r);
    }
  });

  it("shows each kind its own fields", () => {
    expect(fragmentFieldsFor("dialog")).toContain("line_type");
    expect(fragmentFieldsFor("dialog")).not.toContain("beats");
    for (const k of FRAGMENT_KINDS) expect(fragmentFieldsFor(k)).toContain("text");
  });

  it("drops the old kind's fields when the kind changes", () => {
    const before = { id: "D001", kind: "dialog", text: "Hi", mood: "Friendly", custom: 1 };
    expect(cleanFragment({ ...before, kind: "lore", lore_type: " Letter ", title: "" }, before, "D001"))
      .toEqual({ id: "D001", kind: "lore", text: "Hi", lore_type: "Letter", custom: 1 });
  });

  it("refuses blank text and unknown tokens", () => {
    expect(fragmentErrors({ kind: "dialog", text: " " }).text).toBeTruthy();
    expect(fragmentErrors({ kind: "dialog", text: "Hi {Town}" }).text).toContain("{Town}");
    expect(fragmentErrors({ kind: "dialog", text: "Hi {town}" })).toEqual({});
  });

  it("makes ids nothing else uses, and the game reads the new record", () => {
    for (const k of FRAGMENT_KINDS) {
      const id = newFragmentId(k, library);
      expect(library.some((r) => r.id === id)).toBe(false);
      expect(normalizeFragments([cleanFragment({ kind: k, text: "x", status: "Ready" }, {}, id)])).toHaveLength(1);
    }
    expect(newFragmentId("dialog", [{ id: "D009" }, { id: "D080" }])).toBe("D081");
  });

  it("suggests the values already in use", () => {
    const s = fragmentSuggestions(library);
    expect(s.line_type).toContain("Rescue plea");
    expect(s.text).toBeUndefined();
  });
});
