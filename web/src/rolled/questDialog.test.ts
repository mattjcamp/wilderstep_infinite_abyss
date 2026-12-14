import { describe, expect, it } from "vitest";
import { questDialog, type DialogFragment } from "./questDialog";

const rand = () => 0.5;

describe("questDialog done line", () => {
  const talk = { situation: "rescue" as const, giver: "Ash", npc: "Brokk", villain: "the Crawler", place: "the Pit" };

  it("opens with an Already done line from the sheet, then the thanks", () => {
    const frags: DialogFragment[] = [
      { kind: "dialog", text: "Already? Gods be good.", line_type: "Already done", speaker_role: "Any", status: "Ready" },
    ];
    const r = questDialog(talk, frags, rand);
    expect(r.done).toBe(`Already? Gods be good. ${r.end}`);
  });

  it("falls back to a built-in opener with no Ready line", () => {
    const r = questDialog(talk, [], rand);
    expect(r.done.endsWith(r.end)).toBe(true);
    expect(r.done).toMatch(/already/i);
  });

  it("doesn't change the offer or thanks (no extra random draws)", () => {
    let n = 0;
    const seq = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
    const a = questDialog(talk, [], seq);
    n = 0;
    const frags: DialogFragment[] = [
      { kind: "dialog", text: "Already?", line_type: "Already done", speaker_role: "Any", status: "Ready" },
    ];
    const b = questDialog(talk, frags, seq);
    expect(b.start).toBe(a.start);
    expect(b.end).toBe(a.end);
  });
});
