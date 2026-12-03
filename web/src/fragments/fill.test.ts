import { describe, expect, it } from "vitest";
import { bindingsFor, fillFragment, tokenProblems, tokensIn } from "./fill";

const tokens = {
  town: "Hallowmere",
  place: "the Drowned Chapel",
  god: "the Deep Ones",
  disaster: "the Black Tide",
  faction: "the Tidebound",
  monster: "owlbear",
  monsters: "owlbears",
  years: "forty years",
};

describe("fillFragment", () => {
  it("fills tokens and pronouns for a known gender", () => {
    const b = bindingsFor({ tokens, npc: { name: "Tobin", gender: "male" } });
    const r = fillFragment("{npc} hasn't paid {npc.his} tab since {npc.he} went up to {place}.", b);
    expect(r).toEqual({
      ok: true,
      text: "Tobin hasn't paid his tab since he went up to the Drowned Chapel.",
    });
  });

  it("uses she/her for female subjects", () => {
    const b = bindingsFor({ npc: { name: "Wenna", gender: "female" } });
    expect(fillFragment("You brought {npc.him} home; {npc.he} kept {npc.his} word.", b)).toEqual({
      ok: true,
      text: "You brought her home; she kept her word.",
    });
  });

  it("capitalizes a value at the start of a sentence, including after a quote", () => {
    const b = bindingsFor({ tokens });
    expect(fillFragment("{god} sent {disaster}. {faction} fled.", b)).toEqual({
      ok: true,
      text: "The Deep Ones sent the Black Tide. The Tidebound fled.",
    });
    expect(fillFragment('"{faction} will pay double."', b)).toEqual({
      ok: true,
      text: '"The Tidebound will pay double."',
    });
  });

  it("does not capitalize mid-sentence", () => {
    const b = bindingsFor({ tokens });
    expect(fillFragment("Pray to {god}, or else.", b)).toEqual({
      ok: true,
      text: "Pray to the Deep Ones, or else.",
    });
  });

  it("picks a or an for {a_monster}", () => {
    expect(fillFragment("{a_monster} took the goat.", bindingsFor({ tokens }))).toEqual({
      ok: true,
      text: "An owlbear took the goat.",
    });
    const ghoul = bindingsFor({ tokens: { monster: "ghoul" } });
    expect(fillFragment("Beware {a_monster}.", ghoul)).toEqual({ ok: true, text: "Beware a ghoul." });
  });

  it("rejects a line with an unbound token instead of half-filling it", () => {
    const b = bindingsFor({ tokens, npc: { name: "Ash" } });
    expect(fillFragment("{npc} lost {npc.his} way to {villain}.", b)).toEqual({
      ok: false,
      missing: ["npc.his", "villain"],
    });
  });
});

describe("token helpers", () => {
  it("lists tokens in order", () => {
    expect(tokensIn("{a} and {npc.he} and {a}")).toEqual(["a", "npc.he", "a"]);
  });

  it("flags unknown, mis-cased and bracketed tokens", () => {
    expect(tokenProblems("{Town} and [place] and {ship} and {town}")).toEqual([
      "{Town}",
      "{ship}",
      "[place]",
    ]);
  });
});
