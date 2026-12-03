import { describe, expect, it } from "vitest";
import {
  ownFragmentSettings,
  resolveFragmentSettings,
  sanitizeFragmentSettings,
  withFragmentSettings,
} from "./settings";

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

describe("withFragmentSettings", () => {
  const manifest = {
    id: "test",
    extends: "default",
    settings: { exploration_xp: { map: 5 }, fragments: { themes: ["Undead"], tokens: { town: "Old" } } },
  };

  it("writes the block and keeps everything else", () => {
    const next = withFragmentSettings(manifest, {
      themes: ["Deep Ones", " "],
      chatterLines: 2,
      tokens: { town: " Hallowmere ", god: "", villain: "Abbot Morrow" },
    });
    expect(next).toEqual({
      id: "test",
      extends: "default",
      settings: {
        exploration_xp: { map: 5 },
        fragments: { themes: ["Deep Ones"], chatter_lines: 2, tokens: { town: "Hallowmere", villain: "Abbot Morrow" } },
      },
    });
    expect(manifest.settings.fragments.tokens.town).toBe("Old");
  });

  it("removes an emptied block, and settings when nothing is left", () => {
    expect(withFragmentSettings(manifest, {})).toEqual({
      id: "test",
      extends: "default",
      settings: { exploration_xp: { map: 5 } },
    });
    expect(withFragmentSettings({ id: "x", settings: { fragments: { chatter_lines: 1 } } }, {})).toEqual({ id: "x" });
  });

  it("keeps an explicit 0 for chatter lines (turns it off over an inherited value)", () => {
    expect(withFragmentSettings(null, { chatterLines: 0 })).toEqual({ settings: { fragments: { chatter_lines: 0 } } });
  });

  it("round-trips through ownFragmentSettings", () => {
    const own = { themes: ["Deep Ones"], chatterLines: 3, tokens: { god: "the Deep Ones" } };
    expect(ownFragmentSettings(withFragmentSettings(null, own))).toEqual(own);
    expect(ownFragmentSettings(null)).toEqual({});
  });
});
