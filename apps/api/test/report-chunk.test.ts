import { describe, expect, test } from "vitest";

import { parseChunkOffset, REPORT_CHUNK_BYTES, reportChunk } from "../src/reports/report-chunk.js";

const workbook = (size: number): Buffer => Buffer.from(Array.from({ length: size }, (_unused, index) => index % 251));

describe("reportChunk", (): void => {
  test("hands a workbook over in pieces that add up to the same file", (): void => {
    const bytes = workbook(900 * 1024);
    const pieces: Buffer[] = [];
    const offsets: number[] = [];
    let offset: number | null = 0;

    while (offset !== null) {
      const chunk = reportChunk(bytes, offset, "2026-11 月度报表.xlsx");
      expect(chunk).toMatchObject({ fileName: "2026-11 月度报表.xlsx", offset, totalBytes: 900 * 1024 });
      offsets.push(offset);
      pieces.push(Buffer.from(chunk.base64, "base64"));
      offset = chunk.nextOffset;
    }

    expect(offsets).toEqual([0, 384 * 1024, 768 * 1024]);
    expect(Buffer.concat(pieces).equals(bytes)).toBe(true);
  });

  test("keeps every piece small enough for one cloud response", (): void => {
    expect(REPORT_CHUNK_BYTES).toBe(384 * 1024);
    expect(reportChunk(workbook(2 * 1024 * 1024), 0, "a.xlsx").base64.length).toBeLessThanOrEqual(512 * 1024);
  });

  test("returns a small workbook whole", (): void => {
    expect(reportChunk(Buffer.from("small"), 0, "a.xlsx")).toEqual({
      base64: Buffer.from("small").toString("base64"),
      fileName: "a.xlsx",
      nextOffset: null,
      offset: 0,
      totalBytes: 5,
    });
  });

  test.each([5, 6, -1, 1.5])("refuses offset %s of a 5-byte file rather than returning an empty piece", (offset: number): void => {
    expect(() => reportChunk(Buffer.from("small"), offset, "a.xlsx")).toThrow(
      expect.objectContaining({ response: expect.objectContaining({ message: "REPORT_CHUNK_OFFSET_INVALID" }), status: 400 }),
    );
  });
});

describe("parseChunkOffset", (): void => {
  test("reads the offset from the query, starting at the beginning when none is given", (): void => {
    expect(parseChunkOffset({ offset: "393216" })).toBe(393216);
    expect(parseChunkOffset({})).toBe(0);
  });

  test.each(["abc", "-1", "1.5", "", "1e3x"])("refuses %j", (offset: string): void => {
    expect(() => parseChunkOffset({ offset })).toThrow(
      expect.objectContaining({ response: expect.objectContaining({ message: "REPORT_CHUNK_OFFSET_INVALID" }) }),
    );
  });
});
