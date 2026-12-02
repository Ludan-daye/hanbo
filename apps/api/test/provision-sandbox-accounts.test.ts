import type { PrismaClient } from "@prisma/client";
import { describe, expect, test, vi } from "vitest";

import { provisionSandboxAccounts } from "../src/auth/provision-sandbox-accounts.js";

describe("provisionSandboxAccounts", (): void => {
  test("refuses to prepare anything without the demo project", async (): Promise<void> => {
    const create = vi.fn();
    const transaction = {
      project: { findUnique: async (): Promise<null> => null },
      team: { findUnique: async (): Promise<null> => null },
      user: { create, findUnique: async (): Promise<null> => null },
    };
    const database = {
      $transaction: async (work: (client: unknown) => Promise<unknown>): Promise<unknown> => work(transaction),
    } as unknown as PrismaClient;
    await expect(provisionSandboxAccounts(database, "0".repeat(64))).rejects.toThrow(/dev-project/);
    expect(create).not.toHaveBeenCalled();
  });
});
