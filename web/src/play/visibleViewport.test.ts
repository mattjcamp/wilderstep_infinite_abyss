import { describe, expect, it } from "vitest";
import { isIphoneNonSafari, readVisibleViewport, sameViewport } from "./visibleViewport";

const UA = {
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  iphoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  iphoneFirefox:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15",
  iphoneEdge:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.0.2903.68 Mobile/15E148 Safari/605.1.15",
  ipadChrome:
    "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  macChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

describe("isIphoneNonSafari", () => {
  it("is true only for Chrome / Firefox / Edge on iPhone", () => {
    expect(isIphoneNonSafari(UA.iphoneChrome)).toBe(true);
    expect(isIphoneNonSafari(UA.iphoneFirefox)).toBe(true);
    expect(isIphoneNonSafari(UA.iphoneEdge)).toBe(true);
    expect(isIphoneNonSafari(UA.iphoneSafari)).toBe(false);
    expect(isIphoneNonSafari(UA.ipadChrome)).toBe(false);
    expect(isIphoneNonSafari(UA.androidChrome)).toBe(false);
    expect(isIphoneNonSafari(UA.macChrome)).toBe(false);
    expect(isIphoneNonSafari("")).toBe(false);
  });
});

describe("readVisibleViewport", () => {
  it("prefers visualViewport and rounds", () => {
    expect(
      readVisibleViewport({
        innerWidth: 844,
        innerHeight: 390,
        visualViewport: { width: 843.6, height: 340.2, offsetTop: 12.4, offsetLeft: 0 },
      }),
    ).toEqual({ width: 844, height: 340, top: 12, left: 0 });
  });
  it("falls back to the window's inner size", () => {
    expect(readVisibleViewport({ innerWidth: 800, innerHeight: 400 })).toEqual({
      width: 800,
      height: 400,
      top: 0,
      left: 0,
    });
    expect(
      readVisibleViewport({
        innerWidth: 800,
        innerHeight: 400,
        visualViewport: { width: 0, height: 0, offsetTop: 0, offsetLeft: 0 },
      }).height,
    ).toBe(400);
  });
  it("compares viewports", () => {
    const a = { width: 1, height: 2, top: 0, left: 0 };
    expect(sameViewport(a, { ...a })).toBe(true);
    expect(sameViewport(a, { ...a, height: 3 })).toBe(false);
    expect(sameViewport(null, null)).toBe(true);
    expect(sameViewport(a, null)).toBe(false);
  });
});
