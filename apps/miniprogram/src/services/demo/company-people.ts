import { ApiError } from "../apiClient";
import type {
  CompanyPeopleItem,
  CompanyPeoplePage,
  CompanyPerson,
  ManagedParticipant,
  ProjectAdmins,
} from "../management.types";
import { memberRoleAssignments } from "../member-roles";

import { demoId, demoMe, type DemoState } from "./state";
import { demoCompanyAdmins } from "./system-companies";

// 公司管理员的“项目负责人”和“人员任职”（2026-11-21 第二、三期），与服务端同口径。

const BOUND = new Set(["profile-worker", "profile-team", "profile-project"]);
export const demoProfileBound = (state: DemoState, profileId: string): boolean =>
  BOUND.has(profileId) ||
  state.boundProfileId === profileId ||
  state.accounts.some((account) => `profile-${account.id}` === profileId);

const holdsAdmin = (person: ManagedParticipant): boolean =>
  person.status === "ACTIVE" && person.projectRoleLabel === "PROJECT_ADMIN";

export const demoProjectAdmins = (state: DemoState, companyId: string): ProjectAdmins => ({
  projects: state.projects
    .filter((project) => project.companyId === companyId)
    .map((project) => ({
      admins: state.people
        .filter((person) => person.projectId === project.id && holdsAdmin(person))
        .map((person) => ({
          displayName: person.displayName,
          isBound: demoProfileBound(state, person.profileId),
          memberId: person.memberId,
          participantType: person.participantType,
          phone: person.phone,
          profileId: person.profileId,
        })),
      name: project.name,
      projectId: project.id,
      status: project.status,
    })),
});

/** 在任的本公司管理员（和服务端的 CompanyManagerMember 同口径），按管理档案找。 */
const companyAdminOf = (state: DemoState, companyId: string, participantType: string, profileId: string) =>
  participantType === "MANAGER"
    ? demoCompanyAdmins(state).find((admin) => admin.companyId === companyId && admin.profileId === profileId)
    : undefined;

export const demoCompanyPerson = (
  state: DemoState,
  companyId: string,
  participantType: string,
  profileId: string,
): CompanyPerson => {
  const projects = new Map(
    state.projects.filter((row) => row.companyId === companyId).map((row) => [row.id, row]),
  );
  const rows = state.people.filter(
    (person) =>
      person.profileId === profileId &&
      person.participantType === participantType &&
      projects.has(person.projectId),
  );
  const first = rows[0];
  const admin = companyAdminOf(state, companyId, participantType, profileId);
  if (first === undefined && admin !== undefined)
    return {
      companyAdmin: true,
      displayName: admin.name,
      isBound: admin.userId !== null || demoProfileBound(state, profileId),
      memberships: [],
      participantType: "MANAGER",
      phone: admin.phone,
      profileId,
    };
  if (first === undefined)
    throw new ApiError(404, "这个人不在本公司的项目里。", { message: "COMPANY_PERSON_NOT_FOUND" });
  return {
    companyAdmin: admin !== undefined,
    displayName: first.displayName,
    isBound: demoProfileBound(state, profileId),
    memberships: rows.map((person) => ({
      enteredAt: person.enteredAt,
      evaluationScore:
        state.evaluations?.find((row) => row.projectId === person.projectId && row.memberId === person.memberId)
          ?.evaluation.score ?? null,
      exitedAt: person.exitedAt,
      history: (state.memberHistories ?? [])
        .filter((row) => row.person.memberId === person.memberId && row.person.projectId === person.projectId)
        .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
        .map((row) => ({
          enteredAt: row.person.enteredAt,
          exitedAt: row.person.exitedAt,
          projectRoleLabel: row.person.projectRoleLabel,
          recordedAt: row.recordedAt,
          status: row.person.status,
          teamName: row.person.teamName,
        })),
      memberId: person.memberId,
      projectId: person.projectId,
      projectName: projects.get(person.projectId)?.name ?? "",
      projectRoleLabel: person.projectRoleLabel,
      projectStatus: projects.get(person.projectId)?.status ?? "ACTIVE",
      roles: memberRoleAssignments(person).map((role) => ({
        roleCode: role.roleCode,
        teamId: role.teamId,
        teamName: state.teams.find((team) => team.id === role.teamId)?.name ?? null,
      })),
      status: person.status,
      teamId: person.teamId,
      teamName: person.teamName,
      updatedAt: person.updatedAt,
    })),
    participantType: first.participantType,
    phone: first.phone,
    profileId,
  };
};

/** 离岗：REVOKE_ADMIN 把管理身份改成普通成员、清掉他负责的班组；EXIT_ALL 全部退场。 */
export const demoOffboard = (
  state: DemoState,
  userId: string,
  companyId: string,
  participantType: string,
  profileId: string,
  body: { readonly mode?: unknown; readonly effectiveDate?: unknown },
): { readonly state: DemoState; readonly data: CompanyPerson } => {
  const mode = body.mode ?? "REVOKE_ADMIN";
  if ((mode !== "REVOKE_ADMIN" && mode !== "EXIT_ALL") || typeof body.effectiveDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.effectiveDate))
    throw new ApiError(400, "离岗日期不对，请重新选择。", { message: "INVALID_OFFBOARD_REQUEST" });
  const person = demoCompanyPerson(state, companyId, participantType, profileId);
  if (demoMe(state, userId).profile.id === profileId)
    throw new ApiError(409, "不能调整自己的管理身份。", { message: "CANNOT_CHANGE_OWN_MANAGEMENT_ASSIGNMENT" });
  const now = new Date().toISOString();
  const exitedAt = `${body.effectiveDate}T00:00:00+08:00`;
  const touched = new Set<string>();
  const people = state.people.map((row) => {
    if (row.profileId !== profileId || !person.memberships.some((m) => m.memberId === row.memberId) || row.status === "EXITED")
      return row;
    if (mode === "EXIT_ALL") {
      touched.add(row.memberId);
      return { ...row, status: "EXITED" as const, exitedAt, updatedAt: now };
    }
    const leads = state.teams.some((team) => team.leader?.memberId === row.memberId);
    const manages = row.projectRoleLabel === "PROJECT_ADMIN" || row.projectRoleLabel === "TEAM_LEADER" ||
      (row.additionalRoles ?? []).some((role) => role.roleCode === "TEAM_LEADER");
    if (!manages && !leads) return row;
    touched.add(row.memberId);
    return {
      ...row,
      additionalRoles: (row.additionalRoles ?? []).filter((role) => role.roleCode !== "TEAM_LEADER"),
      projectRoleLabel:
        row.projectRoleLabel === "PROJECT_ADMIN" || row.projectRoleLabel === "TEAM_LEADER"
          ? row.participantType === "WORKER" && row.workType ? row.workType : "WORKER"
          : row.projectRoleLabel,
      teamId: row.projectRoleLabel === "PROJECT_ADMIN" ? null : row.teamId,
      teamName: row.projectRoleLabel === "PROJECT_ADMIN" ? null : row.teamName,
      updatedAt: now,
    };
  });
  if (touched.size === 0)
    throw new ApiError(409, "他在本公司已经没有要收回的职务了。", { message: "OFFBOARD_NOTHING_TO_CHANGE" });
  const cleared = state.teams.filter((team) => team.leader && touched.has(team.leader.memberId));
  const next: DemoState = {
    ...state,
    people,
    teams: state.teams.map((team) => (team.leader && touched.has(team.leader.memberId) ? { ...team, leader: null } : team)),
    teamLeaderChanges: [
      ...(state.teamLeaderChanges ?? []),
      ...cleared.map((team) => ({
        id: demoId("leader-change"),
        teamId: team.id,
        changedAt: now,
        reason: mode === "EXIT_ALL" ? ("MEMBER_INACTIVE" as const) : ("MEMBER_OFFBOARDED" as const),
        previousLeaderName: person.displayName ?? "姓名待补录",
        leaderName: null,
        changedByName: state.accountProfiles?.[userId]?.realName ?? "公司管理员",
      })),
    ],
  };
  return { state: next, data: demoCompanyPerson(next, companyId, participantType, profileId) };
};

/** 公司人员分页：一人一行，筛选和服务端一样。 */
export const demoCompanyPeoplePage = (
  state: DemoState,
  companyId: string,
  query: Readonly<Record<string, string>>,
): CompanyPeoplePage => {
  const page = Number(query.page ?? "1");
  const pageSize = Number(query.pageSize ?? "30");
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100)
    throw new ApiError(400, "人员列表的筛选条件不对，请返回重新打开。", { message: "INVALID_COMPANY_PEOPLE_PAGE" });
  const projects = new Map(
    state.projects.filter((row) => row.companyId === companyId).map((row) => [row.id, row]),
  );
  const search = (query.search ?? "").trim();
  const roleOf = (person: ManagedParticipant): string =>
    person.projectRoleLabel === "PROJECT_ADMIN" || person.projectRoleLabel === "TEAM_LEADER"
      ? person.projectRoleLabel
      : "WORKER";
  const matching = state.people.filter(
    (person) =>
      projects.has(person.projectId) &&
      (query.projectId === undefined || person.projectId === query.projectId) &&
      (query.participantType === undefined || person.participantType === query.participantType) &&
      (query.status === undefined || person.status === query.status) &&
      (query.permissionRole === undefined ||
        roleOf(person) === query.permissionRole ||
        (query.permissionRole === "TEAM_LEADER" && (person.additionalRoles ?? []).some((role) => role.roleCode === "TEAM_LEADER"))) &&
      (search === "" || `${person.displayName ?? ""} ${person.phone}`.includes(search)),
  );
  const face = (profileId: string): CompanyPeopleItem["faceStatus"] => {
    const latest = [...state.faces]
      .filter((row) => row.ownerId === profileId)
      .sort((a, b) => b.version - a.version)[0];
    return latest === undefined ? "NONE" : (latest.status as CompanyPeopleItem["faceStatus"]);
  };
  // 和服务端一样：没填是 NOT_SUBMITTED，填了没核实是 PENDING。
  const registration = (person: ManagedParticipant): CompanyPeopleItem["registrationStatus"] => {
    if (person.participantType !== "WORKER") return null;
    const reviewed = state.registrationReviews?.[person.profileId]?.status as CompanyPeopleItem["registrationStatus"] | undefined;
    if (reviewed === "VERIFIED") return reviewed;
    if (state.workerRegistrations?.[person.profileId] === undefined) return "NOT_SUBMITTED";
    return reviewed ?? "PENDING";
  };
  // 不筛项目时“已退场”是在本公司所有项目都退场了，和服务端一样。
  const stillHere = (person: ManagedParticipant): boolean =>
    state.people.some(
      (row) =>
        projects.has(row.projectId) &&
        row.profileId === person.profileId &&
        row.participantType === person.participantType &&
        row.status !== "EXITED",
    );
  type Key = {
    readonly displayName: string | null;
    readonly participantType: ManagedParticipant["participantType"];
    readonly phone: string;
    readonly profileId: string;
    readonly registration: CompanyPeopleItem["registrationStatus"];
  };
  const byKey = new Map<string, Key>(
    [...new Map(matching.map((person) => [`${person.participantType}:${person.profileId}`, person])).values()]
      .filter((person) => query.status !== "EXITED" || query.projectId !== undefined || !stillHere(person))
      .map((person) => [
        `${person.participantType}:${person.profileId}`,
        { displayName: person.displayName, participantType: person.participantType, phone: person.phone, profileId: person.profileId, registration: registration(person) },
      ]),
  );
  // 和服务端一样：在任的公司管理员没进项目也列出，只在不按项目、状态、身份、资料筛选时。
  if (
    query.projectId === undefined && query.status === undefined && query.permissionRole === undefined &&
    query.registrationStatus === undefined && query.participantType !== "WORKER"
  )
    for (const admin of demoCompanyAdmins(state))
      if (admin.companyId === companyId && (search === "" || `${admin.name} ${admin.phone}`.includes(search)) && !byKey.has(`MANAGER:${admin.profileId}`))
        byKey.set(`MANAGER:${admin.profileId}`, { displayName: admin.name, participantType: "MANAGER", phone: admin.phone, profileId: admin.profileId, registration: null });
  const keys = [...byKey.values()]
    .filter((person) => query.registrationStatus === undefined || person.registration === query.registrationStatus)
    .filter((person) => query.faceStatus === undefined || face(person.profileId) === query.faceStatus)
    .sort((a, b) => a.phone.localeCompare(b.phone));
  return {
    items: keys.slice((page - 1) * pageSize, page * pageSize).map((person): CompanyPeopleItem => {
      const memberships = state.people.filter(
        (row) => row.profileId === person.profileId && row.participantType === person.participantType && projects.has(row.projectId),
      );
      return {
        companyAdmin: companyAdminOf(state, companyId, person.participantType, person.profileId) !== undefined,
        displayName: person.displayName,
        faceStatus: face(person.profileId),
        participantType: person.participantType,
        phone: person.phone,
        profileId: person.profileId,
        projectCount: memberships.filter((row) => row.status !== "EXITED").length,
        projects: memberships.map((row) => ({
          memberId: row.memberId,
          projectId: row.projectId,
          projectName: projects.get(row.projectId)?.name ?? "",
          roleLabel: row.projectRoleLabel,
          status: row.status,
          teamName: row.teamName,
        })),
        registrationStatus: person.registration,
      };
    }),
    page,
    pageSize,
    total: keys.length,
  };
};
