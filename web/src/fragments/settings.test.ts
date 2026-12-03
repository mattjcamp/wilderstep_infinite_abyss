import { describe, expect, it } from "vitest";
import { resolveFragmentSettings, sanitizeFragmentSettings } from "./settings";

describe("fragment settings", () => {
  it("sanitizes and resolves leaf-first", () => {
    const leaf = sanitizeFragmentSettings({ tokens: { town: "Hallowmere", bad: 3 }, chatter_lines: 2.7 });
    const parent = sanitizeFragmentSettings({
      themes: ["Deep Ones", ""],
      chatter_lines: 5,
      tokens: { town: "Elsewhere", god: "the Deep Ones" },
    });
    expect(resolveFragmentSettings([leaf, null, parent])).toEqual({
      themes: ["Deep Ones"],
      chatterLines: 2,
      tokens: { town: "Hallowmere", god: "the Deep Ones" },
    });
  });

  it("defaults to off", () => {
    expect(resolveFragmentSettings([sanitizeFragmentSettings(undefined)])).toEqual({
      themes: [],
      chatterLines: 0,
      tokens: {},
    });
  });
});
