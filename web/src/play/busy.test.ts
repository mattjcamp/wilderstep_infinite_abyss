import { afterEach, describe, expect, it, vi } from "vitest";
import { isBusy, setBusy } from "./busy";

afterEach(() => {
  setBusy("a", false);
  setBusy("b", false);
  vi.useRealTimers();
});

describe("busy store", () => {
  it("is busy while any key is on", () => {
    expect(isBusy()).toBe(false);
    setBusy("a", true);
    setBusy("b", true);
    setBusy("a", false);
    expect(isBusy()).toBe(true);
    setBusy("b", false);
    expect(isBusy()).toBe(false);
  });
  it("clears a forgotten key after the safety timeout", () => {
    vi.useFakeTimers();
    setBusy("a", true);
    vi.advanceTimersByTime(20_001);
    expect(isBusy()).toBe(false);
  });
});
