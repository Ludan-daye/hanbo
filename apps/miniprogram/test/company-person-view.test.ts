import { describe, expect, it } from "vitest";

import { companyPersonView } from "../src/pages/company-person/person-view";
import type { CompanyPerson, CompanyPersonMembership } from "../src/services/management.types";

const membership = (status: CompanyPersonMembership["status"]): CompanyPersonMembership => ({
  enteredAt: "2026-10-01T00:00:00+08:00",
  evaluationScore: null,
  exitedAt: status === "EXITED" ? "2026-11-01T00:00:00+08:00" : null,
  history: [],
  memberId: `m-${status}`,
  projectId: "p-1",
  projectName: "滨江花园",
  projectRoleLabel: "WORKER",
  projectStatus: "ACTIVE",
  roles: [{ roleCode: "WORKER", teamId: null, teamName: null }],
  status,
  teamId: null,
  teamName: null,
  updatedAt: "2026-11-01T00:00:00+08:00",
});
const person: CompanyPerson = {
  companyAdmin: false,
  displayName: "李明",
  isBound: true,
  memberships: [membership("ACTIVE")],
  participantType: "MANAGER",
  phone: "13800000001",
  profileId: "mp-1",
};

describe("人员任职页", () => {
  it("在项目里的人写在几个项目，可以办离岗", () => {
    expect(companyPersonView(person, false)).toEqual({
      companyAdmin: false,
      emptyPosts: null,
      offboard: "AVAILABLE",
      sub: "13800000001；在 1 个项目",
    });
  });
  it("没进项目的公司管理员：列出公司管理员、写暂无项目任职、不办离岗", () => {
    expect(companyPersonView({ ...person, companyAdmin: true, isBound: false, memberships: [] }, false)).toEqual({
      companyAdmin: true,
      emptyPosts: "暂无项目任职",
      offboard: "COMPANY_ADMIN",
      sub: "13800000001，还没绑定微信；公司管理员，未进项目",
    });
  });
  it("在项目里的公司管理员也不办离岗", () => {
    expect(companyPersonView({ ...person, companyAdmin: true }, false).offboard).toBe("COMPANY_ADMIN");
    expect(companyPersonView({ ...person, companyAdmin: true }, false).emptyPosts).toBeNull();
  });
  it("自己优先；项目都退场了写已退场", () => {
    expect(companyPersonView({ ...person, companyAdmin: true }, true).offboard).toBe("OWN");
    const gone = { ...person, memberships: [membership("EXITED")] };
    expect(companyPersonView(gone, false)).toMatchObject({ offboard: "ALL_EXITED", sub: "13800000001；本公司的项目都已退场" });
  });
});
