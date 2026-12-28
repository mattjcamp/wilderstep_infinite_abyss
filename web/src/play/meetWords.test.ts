import { describe, expect, it } from "vitest";
import { wordsWhenMet, wordsWhenMetAgain } from "./meetWords";

const beat = { given: false, posted: false, start: "The seal is gone!", end: "So that is what happened." };

describe("what someone says when met for a beat", () => {
  it("is their own line, else the start dialog nobody else would say", () => {
    expect(wordsWhenMet(" Help me! ", beat)).toBe("Help me!");
    expect(wordsWhenMet(undefined, beat)).toBe("The seal is gone!");
    expect(wordsWhenMet("", { ...beat, given: true })).toBe("");
    expect(wordsWhenMet("", { ...beat, posted: true })).toBe("");
    expect(wordsWhenMet("", { given: false, posted: false })).toBe("");
  });

  it("is the end dialog from then on, unless a giver says it", () => {
    expect(wordsWhenMetAgain(beat)).toBe("So that is what happened.");
    expect(wordsWhenMetAgain({ ...beat, given: true })).toBe("");
  });
});
