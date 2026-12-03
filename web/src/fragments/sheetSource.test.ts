import { describe, expect, it } from "vitest";
// @ts-expect-error — plain .mjs script module, no type declarations
import { downloadWorkbook, looksLikeXlsx, snapshotName, snapshotsToPrune, xlsxDownloadUrl } from "../../scripts/lib/sheetSource.mjs";

describe("xlsxDownloadUrl", () => {
  it("turns a published link into the .xlsx download", () => {
    expect(xlsxDownloadUrl("https://docs.google.com/spreadsheets/d/e/2PACX-abc_123/pubhtml")).toBe(
      "https://docs.google.com/spreadsheets/d/e/2PACX-abc_123/pub?output=xlsx",
    );
    expect(xlsxDownloadUrl("https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=0&single=true&output=csv")).toBe(
      "https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?output=xlsx",
    );
  });

  it("turns a shared edit link into the export", () => {
    expect(xlsxDownloadUrl(" https://docs.google.com/spreadsheets/d/1AbC-xyz/edit?gid=12#gid=12 ")).toBe(
      "https://docs.google.com/spreadsheets/d/1AbC-xyz/export?format=xlsx",
    );
  });

  it("leaves other links alone", () => {
    expect(xlsxDownloadUrl("https://example.com/lib.xlsx")).toBe("https://example.com/lib.xlsx");
  });
});

describe("downloadWorkbook", () => {
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
  const respond = (status: number, body: Uint8Array) =>
    (async () => ({ ok: status < 400, status, arrayBuffer: async () => body.buffer })) as unknown as typeof fetch;

  it("returns the bytes of an .xlsx", async () => {
    const buf = await downloadWorkbook("https://example.com/x.xlsx", respond(200, zip));
    expect(looksLikeXlsx(buf)).toBe(true);
  });

  it("explains a sign-in page", async () => {
    const html = new TextEncoder().encode("<!doctype html><html>Sign in</html>");
    await expect(downloadWorkbook("https://example.com/x", respond(200, html))).rejects.toThrow(/web page, not a spreadsheet/);
  });

  it("explains an error status and a network failure", async () => {
    await expect(downloadWorkbook("https://example.com/x", respond(404, zip))).rejects.toThrow(/answered 404/);
    const down = (async () => {
      throw new Error("ENOTFOUND");
    }) as unknown as typeof fetch;
    await expect(downloadWorkbook("https://example.com/x", down)).rejects.toThrow(/--offline/);
  });
});

describe("snapshots", () => {
  it("names pulls by local date and time", () => {
    expect(snapshotName(new Date(2026, 11, 3, 7, 5))).toBe("fragment-library-2026-12-03-0705.xlsx");
  });

  it("prunes all but the newest", () => {
    const names = ["fragment-library-2026-12-01-0900.xlsx", "notes.txt", "fragment-library-2026-12-03-0700.xlsx",
      "fragment-library-2026-12-02-0900.xlsx"];
    expect(snapshotsToPrune(names, 2)).toEqual(["fragment-library-2026-12-01-0900.xlsx"]);
    expect(snapshotsToPrune(names, 10)).toEqual([]);
  });
});
