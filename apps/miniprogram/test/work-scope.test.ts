import { describe, expect, test } from "vitest";

import { scopeKey } from "../src/components/role-panels/scope";
import { homeWorkScope } from "../src/pages/home/home-model";
import type { RoleCode } from "../src/services/auth.types";
import type { WorkRoleScope } from "../src/services/management.types";
import {
  loadWorkScope,
  pickWorkScope,
  saveWorkScope,
} from "../src/services/work-scope";

const scope = (
  roleCode: WorkRoleScope["roleCode"],
  scopeType: WorkRoleScope["scopeType"],
  scopeId: string,
): WorkRoleScope => ({
  roleCode,
  scopeType,
  scopeId,
  scopeName: scopeId,
  projectId: scopeType === "PROJECT" ? scopeId : null,
});

// 返回顺序同服务端：职级从高到低。
const SCOPES: readonly WorkRoleScope[] = [
  scope("SYSTEM_ADMIN", "GLOBAL", "global"),
  scope("PROJECT_ADMIN", "PROJECT", "project-1"),
  scope("PROJECT_ADMIN", "PROJECT", "project-2"),
  scope("TEAM_LEADER", "TEAM", "team-1"),
];

const assignment = (
  roleCode: RoleCode,
  scopeType: string,
  scopeId: string,
): {
  readonly roleCode: RoleCode;
  readonly scope: { readonly scopeType: string; readonly scopeId: string };
} => ({ roleCode, scope: { scopeType, scopeId } });

const ASSIGNMENTS = SCOPES.map((row) =>
  assignment(row.roleCode, row.scopeType, row.scopeId),
);

describe("saveWorkScope / loadWorkScope", () => {
  test("the same account reads back what it saved", () => {
    saveWorkScope("user-a", "PROJECT_ADMIN:project-2");
    expect(loadWorkScope("user-a")).toBe("PROJECT_ADMIN:project-2");
    saveWorkScope("user-a", "TEAM_LEADER:team-1");
    expect(loadWorkScope("user-a")).toBe("TEAM_LEADER:team-1");
  });

  test("different accounts do not see each other's choice", () => {
    saveWorkScope("user-b", "PROJECT_ADMIN:project-1");
    saveWorkScope("user-c", "TEAM_LEADER:team-1");
    expect(loadWorkScope("user-b")).toBe("PROJECT_ADMIN:project-1");
    expect(loadWorkScope("user-c")).toBe("TEAM_LEADER:team-1");
    expect(loadWorkScope("user-never-chose")).toBeNull();
  });
});

describe("pickWorkScope", () => {
  test("uses the saved scope when it is still in the list", () => {
    expect(pickWorkScope(SCOPES, "PROJECT_ADMIN:project-2", scopeKey)).toBe(
      SCOPES[2],
    );
  });

  test("falls back to the first (highest) when nothing was saved", () => {
    expect(pickWorkScope(SCOPES, null, scopeKey)).toBe(SCOPES[0]);
  });

  test("falls back to the first (highest) when the saved scope is gone", () => {
    expect(pickWorkScope(SCOPES, "PROJECT_ADMIN:revoked", scopeKey)).toBe(
      SCOPES[0],
    );
  });

  test("is undefined for an empty list", () => {
    expect(pickWorkScope([], "PROJECT_ADMIN:project-1", scopeKey)).toBe(
      undefined,
    );
    expect(pickWorkScope([], null, scopeKey)).toBe(undefined);
  });
});

describe("homeWorkScope", () => {
  test("without a saved choice the home is the highest role with its own default scope", () => {
    expect(
      homeWorkScope({
        highestRoleCode: "SYSTEM_ADMIN",
        savedKey: null,
        scopes: SCOPES,
        assignments: ASSIGNMENTS,
      }),
    ).toEqual({ roleCode: "SYSTEM_ADMIN", scopeId: null });
    expect(
      homeWorkScope({
        highestRoleCode: null,
        savedKey: null,
        scopes: [],
        assignments: [],
      }),
    ).toEqual({ roleCode: null, scopeId: null });
  });

  test("follows the saved role and scope", () => {
    expect(
      homeWorkScope({
        highestRoleCode: "SYSTEM_ADMIN",
        savedKey: "PROJECT_ADMIN:project-2",
        scopes: SCOPES,
        assignments: ASSIGNMENTS,
      }),
    ).toEqual({ roleCode: "PROJECT_ADMIN", scopeId: "project-2" });
    expect(
      homeWorkScope({
        highestRoleCode: "SYSTEM_ADMIN",
        savedKey: "TEAM_LEADER:team-1",
        scopes: SCOPES,
        assignments: ASSIGNMENTS,
      }),
    ).toEqual({ roleCode: "TEAM_LEADER", scopeId: "team-1" });
  });

  test("a saved scope that no longer exists goes back to the highest role", () => {
    expect(
      homeWorkScope({
        highestRoleCode: "SYSTEM_ADMIN",
        savedKey: "COMPANY_ADMIN:company-revoked",
        scopes: SCOPES,
        assignments: [
          ...ASSIGNMENTS,
          assignment("COMPANY_ADMIN", "COMPANY", "company-revoked"),
        ],
      }),
    ).toEqual({ roleCode: "SYSTEM_ADMIN", scopeId: null });
  });

  test("before the scope list arrives the saved choice is checked against the session", () => {
    expect(
      homeWorkScope({
        highestRoleCode: "SYSTEM_ADMIN",
        savedKey: "PROJECT_ADMIN:project-1",
        scopes: null,
        assignments: ASSIGNMENTS,
      }),
    ).toEqual({ roleCode: "PROJECT_ADMIN", scopeId: "project-1" });
    expect(
      homeWorkScope({
        highestRoleCode: "SYSTEM_ADMIN",
        savedKey: "PROJECT_ADMIN:project-9",
        scopes: null,
        assignments: ASSIGNMENTS,
      }),
    ).toEqual({ roleCode: "SYSTEM_ADMIN", scopeId: null });
  });
});
