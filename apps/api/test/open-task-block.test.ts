import type { Prisma } from "@prisma/client";
import { describe, expect, test } from "vitest";

import { assertNoOpenTask } from "../src/attendance/task-attendance.js";

type Row = { readonly startedAt: Date | null; readonly finishedAt: Date | null; readonly workerId: string };

// Answers findFirst the way PostgreSQL would for the filters assertNoOpenTask uses.
const database = (rows: readonly Row[]): Prisma.TransactionClient =>
  ({
    teamTaskAssignment: {
      findFirst: async ({ where }: { where: { startedAt?: { gte?: Date; not?: null }; finishedAt: null; member: { workerId: string } } }) =>
        rows.find((row) =>
          row.workerId === where.member.workerId &&
          row.finishedAt === null &&
          row.startedAt !== null &&
          (where.startedAt?.gte === undefined || row.startedAt >= where.startedAt.gte)) ?? null,
    },
  }) as unknown as Prisma.TransactionClient;

describe("assertNoOpenTask", (): void => {
  const now = new Date("2026-12-03T09:00:00+08:00");

  test("a task started today and not finished still blocks other work", async (): Promise<void> => {
    const rows = [{ startedAt: new Date("2026-12-03T00:30:00+08:00"), finishedAt: null, workerId: "w1" }];
    await expect(assertNoOpenTask(database(rows), "w1", now)).rejects.toThrow("还有未完工的临时任务");
  });

  test("a finish missed on an earlier day does not lock the worker out (B10)", async (): Promise<void> => {
    const rows = [{ startedAt: new Date("2026-12-02T23:50:00+08:00"), finishedAt: null, workerId: "w1" }];
    await expect(assertNoOpenTask(database(rows), "w1", now)).resolves.toBeUndefined();
  });
});
