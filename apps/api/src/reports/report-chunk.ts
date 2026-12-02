import { BadRequestException } from "@nestjs/common";

// One callContainer response is capped at 1 MB; 384 KB of file is 512 KB of base64.
export const REPORT_CHUNK_BYTES = 384 * 1024;

export type ReportChunk = {
  readonly base64: string;
  readonly fileName: string;
  readonly nextOffset: number | null;
  readonly offset: number;
  readonly totalBytes: number;
};

const invalidOffset = (offset: unknown): BadRequestException =>
  new BadRequestException({ message: "REPORT_CHUNK_OFFSET_INVALID", offset });

export const parseChunkOffset = (query: unknown): number => {
  const raw: unknown = typeof query === "object" && query !== null && "offset" in query ? query.offset : "0";
  if (typeof raw !== "string" || !/^\d{1,12}$/.test(raw)) throw invalidOffset(raw);
  return Number(raw);
};

/** The piece of a finished workbook starting at offset, and where the next piece starts. */
export const reportChunk = (bytes: Buffer, offset: number, fileName: string): ReportChunk => {
  if (!Number.isInteger(offset) || offset < 0 || (offset >= bytes.length && offset !== 0)) throw invalidOffset(offset);
  const end = Math.min(offset + REPORT_CHUNK_BYTES, bytes.length);
  return {
    base64: bytes.subarray(offset, end).toString("base64"),
    fileName,
    nextOffset: end < bytes.length ? end : null,
    offset,
    totalBytes: bytes.length,
  };
};
