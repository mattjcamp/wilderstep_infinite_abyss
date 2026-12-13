import { describe, expect, it } from "vitest";
import { ALL_MODEL_KEYS } from "@/data_model/models";
import { EDITOR_NAV_GROUPS, HIDDEN_FROM_NAV } from "./editorNav";

describe("EDITOR_NAV_GROUPS", () => {
  it("lists every model exactly once, unless it's hidden on purpose", () => {
    const listed = EDITOR_NAV_GROUPS.flatMap((g) =>
      g.entries.flatMap((e) => (e.kind === "model" ? [e.key] : [])),
    );
    for (const k of HIDDEN_FROM_NAV) expect(listed).not.toContain(k);
    const keys = [...listed, ...HIDDEN_FROM_NAV];
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual([...ALL_MODEL_KEYS].sort());
  });
});
