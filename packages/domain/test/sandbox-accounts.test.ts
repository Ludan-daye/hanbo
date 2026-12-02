import { describe, expect, test } from "vitest";

import { SANDBOX_ACCOUNTS, sandboxAccount, syntheticIdNumber } from "../src/sandbox-accounts.js";
import { validIdNumber } from "../src/worker-registration.js";

describe("sandbox accounts", (): void => {
  test("fifteen staff already on a project, then five newcomers", (): void => {
    expect(SANDBOX_ACCOUNTS).toHaveLength(20);
    expect(SANDBOX_ACCOUNTS.filter((account) => account.joined)).toHaveLength(15);
    expect(SANDBOX_ACCOUNTS.slice(0, 15).every((account) => account.joined)).toBe(true);
    expect(sandboxAccount("staff-01")).toEqual({ code: "staff-01", name: "员工一", phone: "13900000001", joined: true });
    expect(sandboxAccount("staff-10")).toMatchObject({ name: "员工十", phone: "13900000010" });
    expect(sandboxAccount("staff-15")).toEqual({ code: "staff-15", name: "员工十五", phone: "13900000015", joined: true });
    expect(sandboxAccount("newcomer-01")).toEqual({ code: "newcomer-01", name: "新人一", phone: "13900000101", joined: false });
    expect(sandboxAccount("newcomer-05")).toEqual({ code: "newcomer-05", name: "新人五", phone: "13900000105", joined: false });
  });

  test("codes and phones are unique and the phones are mobile numbers", (): void => {
    expect(new Set(SANDBOX_ACCOUNTS.map((account) => account.code)).size).toBe(20);
    expect(new Set(SANDBOX_ACCOUNTS.map((account) => account.phone)).size).toBe(20);
    for (const account of SANDBOX_ACCOUNTS) expect(account.phone).toMatch(/^1[3-9]\d{9}$/);
  });

  test("unknown codes are not sandbox accounts", (): void => {
    expect(sandboxAccount("staff-16")).toBeUndefined();
    expect(sandboxAccount("dev-worker")).toBeUndefined();
  });

  test("synthetic ID numbers pass the ID check and never repeat", (): void => {
    const numbers: string[] = Array.from({ length: 20 }, (_, index) => syntheticIdNumber(index + 1));
    for (const value of numbers) expect(validIdNumber(value)).toBe(true);
    expect(new Set(numbers).size).toBe(20);
  });
});
