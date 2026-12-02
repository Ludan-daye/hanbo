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

  test("gives its single transaction a minute, since it may run over the internet", async (): Promise<void> => {
    let options: { readonly timeout?: number } | undefined;
    const database = {
      $transaction: async (_work: unknown, given?: { readonly timeout?: number }): Promise<number> => {
        options = given;
        return 0;
      },
    } as unknown as PrismaClient;
    await provisionSandboxAccounts(database, "0".repeat(64));
    // About a hundred statements one after another; Prisma's default of 5 s is not enough from far away.
    expect(options?.timeout).toBeGreaterThanOrEqual(60_000);
  });
});
