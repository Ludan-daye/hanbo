import { reuseTaskTemplate } from "../src/services/team-task-draft";
import type { TeamTaskTemplatePage, TeamTaskDefaults } from "@construction/domain";
import { taskPointCode, type AttendanceSafetyNotice, type AttendanceSafetyReceipt } from "@construction/domain";
import { memberRoleFields, memberRoleAssignments } from "../src/services/member-roles";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { NewTaskInvitation, NewTeamWorker, TaskJoinResult, SafetyBriefing, TeamDailySummary, TeamTask, TeamTaskWorker } from "@construction/domain";
import type { MyProjectDetail } from "@construction/domain";
import Taro from "@tarojs/taro";

import {
  createDemoClient,
  demoEnrollFace,
  readDemoState,
  resetDemoState,
} from "../src/services/demo/client";
import type { LoginResponse, MeResponse } from "../src/services/auth.types";
import type { AccountProfile } from "../src/services/account";
import type {
  ProjectEvaluation,
  ReportPersonDetail,
  CompanyProject,
  ManagedParticipant,
  ManagedProject,
  ParticipantPage,
  DailyReport,
  ProjectOverview,
  CompanyOverview,
  DefaultAttendanceConfiguration,
  ProjectParticipant,
  ProjectTeam,
  ManagedTeam,
  ReuseProject,
  ReusePersonForm,
} from "../src/services/management.types";
import type {
  AttendanceToday,
  Makeup,
  SubmitAttendanceRecordResult,
} from "../src/services/me.types";
import { fetchMyProjectAttendance, hasAttendanceToday, projectAttendanceProgress, projectPunchUrl } from "../src/services/project-attendance";
import { locationFromMapSelection, locationFromMapBoundary, projectMapBounds } from "../src/services/project-location";
import { checkAttendanceGeofence } from "../src/services/geofence";
import type { FaceProfile, MyFace } from "../src/services/face";
import type { MemberRegistration } from "../src/services/registration-review";
import type { TransferRequest } from "../src/services/transfers";
import type {
  CompanyAdminAppointed,
  CompanyAdminCandidate,
  PlatformAccountDetail,
  PlatformAccountPage,
  PlatformCompanyDetail,
  PlatformCompanyPage,
  SystemSettings,
} from "../src/services/workflows";
import { chinaDaysAgo, chinaToday } from "../src/services/time";
import { sessionEntryUrl } from "../src/routing/session";
import {
  initialSessionState,
  sessionPhase,
  sessionReducer,
  type SessionState,
} from "../src/store/sessionReducer";
import type { LegacyDemoState } from "../src/services/demo/state";
import { clearWorkEntry, readWorkEntry, saveWorkEntry, type WorkEntry } from "../src/services/work-entry";

const client = createDemoClient();
const login = async (code: string): Promise<MeResponse> => {
  const tokens = await client.request<LoginResponse>("/auth/wechat/login", {
    method: "POST",
    data: { code },
    auth: false,
  });
  Taro.setStorageSync("demoAccessToken", tokens.accessToken);
  return client.request("/auth/me", { method: "GET" });
};
const restoreSession = async (): Promise<SessionState> => {
  const me: MeResponse = await client.request("/auth/me", { method: "GET" });
  const accountProfile: AccountProfile = await client.request(
    "/account/profile",
    { method: "GET" },
  );
  const tokens: SessionState = sessionReducer(initialSessionState, {
    type: "SET_TOKENS",
    accessToken: String(Taro.getStorageSync("demoAccessToken")),
    refreshToken: "demo-refresh",
  });
  const loaded: SessionState = sessionReducer(tokens, { type: "SET_ME", me, accountProfile, faceEnrollmentRequired: false });
  const phase = sessionPhase(loaded);
  const faceEnrollmentRequired: boolean = me.profile.type === "WORKER" && (phase === "ready" || phase === "norole")
    ? (await client.request<MyFace>("/face-profiles/me", { method: "GET" })).profile === null
    : false;
  return sessionReducer(loaded, { type: "SET_ME", me, accountProfile, faceEnrollmentRequired });
};
beforeEach(() => {
  resetDemoState();
  clearWorkEntry();
  Taro.removeStorageSync("demoAccessToken");
});
afterEach(() => vi.useRealTimers());

describe("standalone frontend workflows using persistent demo storage", () => {
  test("a team leader adds a regular worker to their own team and sees the invitation code once", async () => {
    await login("dev-team");
    const body = { displayName: "新来钢筋", phone: "13800000991", workType: "钢筋工" };
    await expect(
      client.request("/team-work/teams/demo-team-2/workers", { method: "POST", data: body }),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      client.request("/team-work/teams/demo-team/workers", { method: "POST", data: { ...body, teamId: "demo-team-2" } }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      client.request("/team-work/teams/demo-team/workers", { method: "POST", data: { ...body, workType: "TEAM_LEADER" } }),
    ).rejects.toMatchObject({ statusCode: 400 });
    const created = await client.request<NewTeamWorker>("/team-work/teams/demo-team/workers", { method: "POST", data: body });
    expect(created.invitation.code.length).toBeGreaterThan(0);
    expect(Date.parse(created.invitation.expiresAt) - Date.now()).toBeGreaterThan(6.9 * 86400000);
    const person = readDemoState().people.find((row) => row.memberId === created.memberId);
    expect(person).toMatchObject({
      profileId: created.profileId,
      projectId: "demo-project",
      teamId: "demo-team",
      participantType: "WORKER",
      projectRoleLabel: "钢筋工",
      workType: "钢筋工",
      requiresAttendance: true,
      status: "ACTIVE",
      additionalRoles: [],
    });
    expect(readDemoState().invitations.filter((row) => row.profileId === created.profileId)).toHaveLength(1);
    await expect(
      client.request("/team-work/teams/demo-team/workers", { method: "POST", data: { ...body, displayName: "另一个人" } }),
    ).rejects.toThrow("此项目已有相同手机号的成员，请编辑已有档案。");
    await login("dev-worker");
    await expect(
      client.request("/team-work/teams/demo-team/workers", { method: "POST", data: { ...body, phone: "13800000992" } }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  test("six-digit invitation matches the worker account, project, team and task", async () => {
    await login("dev-team");
    const path: string = "/team-work/teams/demo-team";
    const task = await client.request<TeamTask>(`${path}/tasks`, {
      method: "POST",
      data: {
        title: "邀请对应关系测试", description: "维修照明", workType: "电工",
        startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3 * 3600000).toISOString(), memberIds: [],
      },
    });
    const invitation = await client.request<NewTaskInvitation>(`${path}/tasks/${task.id}/invitations`, {
      method: "POST", data: { realName: "张建国", phone: "13800000001" },
    });
    expect(invitation.code).toMatch(/^\d{6}$/);
    await login("dev-project");
    await expect(client.request("/team-work/me/join", { method: "POST", data: { code: invitation.code } })).rejects.toThrow("本人姓名");
    await login("dev-worker");
    await client.request("/account/profile", { method: "PUT", data: { nickname: "测试工人", realName: "张建国", phone: "13800000001" } });
    const joined = await client.request<TaskJoinResult>("/team-work/me/join", { method: "POST", data: { code: invitation.code } });
    expect(joined).toEqual({ taskId: task.id, projectId: "demo-project", memberId: "member-worker" });
    const own = await client.request<readonly TeamTask[]>(`/team-work/me/tasks?date=${chinaToday()}`, { method: "GET" });
    expect(own[0]).toMatchObject({ id: task.id, projectId: "demo-project", teamId: "demo-team", workType: "电工", assignments: [{ memberId: "member-worker", source: "TEMPORARY_INVITE" }] });
    expect(readDemoState().teamWork?.invitations[0]).toMatchObject({ id: invitation.id, status: "ACCEPTED" });
  });

  test("task clock connects safety, real minutes, missed finish review and scoped exit in the demo", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2030-01-07T08:00:00+08:00"));
      await login("dev-team");
      const fixture = readDemoState();
      Taro.setStorageSync("hanbo.frontend-demo.v1", { ...fixture, people: fixture.people.map((person) => person.memberId === "member-worker" ? { ...person, taskAttendanceOnly: true } : person), memberHistories: fixture.memberHistories?.map((history) => history.person.memberId === "member-worker" ? { ...history, person: { ...history.person, taskAttendanceOnly: true } } : history) });
      const path: string = "/team-work/teams/demo-team";
      const task = await client.request<TeamTask>(`${path}/tasks`, { method: "POST", data: { title: "三小时临时维修", description: "更换照明", workType: "电工", startsAt: "2030-01-07T08:00:00+08:00", endsAt: "2030-01-07T12:00:00+08:00", memberIds: ["member-worker"] } });
      expect(task.assignments[0].taskAttendanceOnly).toBe(true);
      await login("dev-worker");
      expect((await client.request<AttendanceToday>("/me/projects/demo-project/attendance-today", { method: "GET" })).points).toHaveLength(0);
      const taskToday = await client.request<AttendanceToday>(`/attendance/projects/demo-project/tasks/${task.id}/today`, { method: "GET" });
      expect(taskToday.points.map((row) => row.label)).toEqual(["开工", "完工"]);
      const start: string = taskPointCode(task.id, "START");
      const notice = await client.request<AttendanceSafetyNotice>(`/attendance/projects/demo-project/safety?pointCode=${start}`, { method: "GET" });
      const receipt = await client.request<AttendanceSafetyReceipt>("/attendance/projects/demo-project/safety-confirmations", { method: "POST", data: { pointCode: start, baselineVersion: notice.baselineVersion, briefingIds: [] } });
      const body = { safetyConfirmationId: receipt.id, attendanceDate: chinaToday(), pointCode: start, occurredAt: new Date().toISOString(), latitude: "31.2304", longitude: "121.4737", locationAccuracyM: "5", selfieObjectKey: "demo/selfie", selfieHash: "demo", sitePhotoObjectKey: "demo/site", sitePhotoHash: "demo" };
      const punched = await client.request<SubmitAttendanceRecordResult>("/attendance/projects/demo-project/records", { method: "POST", data: body });
      expect(punched.result.workedMinutes).toBe(0);
      expect(punched.record.facePassed).toBe(false);
      await expect(client.request("/attendance/projects/demo-project/records", { method: "POST", data: body })).rejects.toThrow("已经开工");
      await login("dev-team");
      await expect(client.request(`${path}/tasks/${task.id}/members/member-worker/exit`, { method: "POST" })).rejects.toThrow("未结束");
      vi.setSystemTime(new Date("2030-01-09T08:00:00+08:00"));
      await login("dev-worker");
      const pending = await client.request<Makeup>("/makeups/projects/demo-project/requests", { method: "POST", data: { attendanceDate: "2030-01-07", requestedOccurredAt: "2030-01-07T11:00:00+08:00", pointCode: taskPointCode(task.id, "END"), reason: "忘记完工" } });
      await login("dev-team");
      await client.request(`/makeups/requests/${pending.id}/approve`, { method: "POST", data: { approvalReason: "核实工作三小时" } });
      const reviewed = await client.request<{ items: readonly { id: string; status: string; approvalReason: string }[] }>("/makeups/reviewed", { method: "GET" });
      expect(reviewed.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: pending.id, status: "APPROVED", approvalReason: "核实工作三小时" })]));
      const report = await client.request<TeamDailySummary>(`${path}/daily/2030-01-07`, { method: "POST" });
      expect(report.workedMinutes).toBe(180);
      await client.request(`${path}/tasks/${task.id}/members/member-worker/exit`, { method: "POST" });
      expect(readDemoState().people.find((person) => person.memberId === "member-worker")?.status).toBe("EXITED");
      await login("dev-worker");
      const history = await client.request<readonly TeamTask[]>("/team-work/me/tasks?date=2030-01-07", { method: "GET" });
      expect(history[0].assignments[0]).toMatchObject({ workedMinutes: 180, exitConfirmedAt: new Date().toISOString() });
    } finally { vi.useRealTimers(); }
  });

  test("a temporary worker who forgot to start is reminded, applies for a start makeup and then a finish makeup", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2030-01-07T07:00:00+08:00"));
      await login("dev-team");
      const fixture = readDemoState();
      Taro.setStorageSync("hanbo.frontend-demo.v1", { ...fixture, people: fixture.people.map((person) => person.memberId === "member-worker" ? { ...person, taskAttendanceOnly: true } : person), memberHistories: fixture.memberHistories?.map((history) => history.person.memberId === "member-worker" ? { ...history, person: { ...history.person, taskAttendanceOnly: true } } : history) });
      const path: string = "/team-work/teams/demo-team";
      const task = await client.request<TeamTask>(`${path}/tasks`, { method: "POST", data: { title: "清理楼面", description: "", workType: "普工", startsAt: "2030-01-07T08:00:00+08:00", endsAt: "2030-01-07T12:00:00+08:00", memberIds: ["member-worker"] } });
      const remind = `${path}/tasks/${task.id}/members/member-worker/start-reminder`;
      await expect(client.request(remind, { method: "POST" })).rejects.toThrow("TASK_START_REMINDER_TOO_EARLY");
      vi.setSystemTime(new Date("2030-01-07T10:00:00+08:00"));
      const reminded = await client.request<TeamTask>(remind, { method: "POST" });
      expect(reminded.assignments[0]).toMatchObject({ startReminderAt: new Date().toISOString() });
      expect(reminded.assignments[0]?.startedAt).toBeFalsy();
      await login("dev-worker");
      const ask = (code: string, at: string) => client.request<Makeup>("/makeups/projects/demo-project/requests", { method: "POST", data: { attendanceDate: "2030-01-07", requestedOccurredAt: at, pointCode: code, reason: "忘了开工打卡" } });
      await expect(ask(taskPointCode(task.id, "START"), "2030-01-07T07:30:00+08:00")).rejects.toThrow("TASK_START_MAKEUP_OUTSIDE_TASK_TIME");
      const startRequest = await ask(taskPointCode(task.id, "START"), "2030-01-07T08:10:00+08:00");
      expect(startRequest.pointLabel).toContain("任务开工");
      await login("dev-team");
      await client.request(`/makeups/requests/${startRequest.id}/approve`, { method: "POST", data: { approvalReason: "核实属实" } });
      await login("dev-worker");
      const mine = await client.request<readonly TeamTask[]>("/team-work/me/tasks?date=2030-01-07", { method: "GET" });
      expect(mine.find((row) => row.id === task.id)?.assignments[0]).toMatchObject({ startedAt: "2030-01-07T08:10:00+08:00" });
      const finish = await ask(taskPointCode(task.id, "END"), "2030-01-07T09:40:00+08:00");
      await login("dev-team");
      await client.request(`/makeups/requests/${finish.id}/approve`, { method: "POST", data: { approvalReason: "核实属实" } });
      const done = (await client.request<readonly TeamTask[]>(`${path}/tasks?date=2030-01-07`, { method: "GET" })).find((row) => row.id === task.id);
      expect(done?.assignments[0]).toMatchObject({ workedMinutes: 90 });
    } finally { vi.useRealTimers(); }
  });

  test("team work connects assignments, worker safety acknowledgement and automatic daily summary", async () => {
    await login("dev-team");
    const path: string = "/team-work/teams/demo-team";
    const date: string = chinaToday();
    const task = await client.request<TeamTask>(`${path}/tasks`, { method: "POST", data: {
      title: "维修任务", workType: "电工", description: "更换灯具", startsAt: `${date}T00:00:00+08:00`, endsAt: `${date}T23:59:00+08:00`, memberIds: [],
    } });
    const workers = await client.request<readonly TeamTaskWorker[]>(`${path}/workers`, { method: "GET" });
    expect(workers.map((row) => row.memberId)).toEqual(["member-worker", "member-unbound"]);
    expect(workers[0]).toMatchObject({ projectId: "demo-project", teamId: "demo-team", workType: "钢筋工" });
    await expect(client.request(`${path}/tasks/${task.id}/members`, { method: "POST", data: { memberIds: ["member-worker-other-team"] } })).rejects.toThrow("本班组");
    const assigned = await client.request<TeamTask>(`${path}/tasks/${task.id}/members`, { method: "POST", data: { memberIds: [workers[0].memberId] } });
    expect(assigned.assignments).toHaveLength(1);
    await client.request(`${path}/briefings`, { method: "POST", data: { workDate: date, title: "施工安全", content: "维修前断电" } });
    await login("dev-worker");
    const own = await client.request<readonly TeamTask[]>(`/team-work/me/tasks?date=${date}`, { method: "GET" });
    expect(own[0].id).toBe(task.id);
    const briefs = await client.request<readonly SafetyBriefing[]>(`/team-work/me/briefings?date=${date}`, { method: "GET" });
    await client.request(`/team-work/me/briefings/${briefs[0].id}/acknowledge`, { method: "POST" });
    await expect(client.request(`${path}/tasks`, { method: "POST", data: {} })).rejects.toThrow("权限");
    await login("dev-team");
    const log = await client.request<TeamDailySummary>(`${path}/daily/${date}`, { method: "POST" });
    expect(log).toMatchObject({ taskCount: 1, acknowledgementCount: 1, workedMinutes: 0 });
    expect(readDemoState().teamWork?.logs).toHaveLength(1);
    expect(await client.request(`${path}/daily/2001-01-01`, { method: "GET" })).toEqual({ snapshot: null });
    expect(await client.request(`${path}/daily/${date}`, { method: "GET" })).toEqual({ snapshot: log });
    await client.request(`${path}/issues`, { method: "POST", data: { workDate: "2001-01-01", memberId: null, severity: "GENERAL", description: "旧隐患" } });
    const open = await client.request<{ items: readonly { id: string; workDate: string }[] }>(`${path}/issues/open`, { method: "GET" });
    expect(open.items[0].workDate).toBe("2001-01-01");
    await client.request(`${path}/issues/${open.items[0].id}/resolution`, { method: "PUT", data: { resolution: "已整改" } });
    expect(await client.request(`${path}/issues/open`, { method: "GET" })).toEqual({ items: [], nextCursor: null });
    const details = { title: "夜班维修", workType: "电工", description: "跨天维修", startsAt: "2035-01-01T19:00:00+08:00", endsAt: "2035-01-02T02:00:00+08:00" };
    const edited = await client.request<TeamTask>(`${path}/tasks/${task.id}`, { method: "PUT", data: details });
    expect(edited.title).toBe("夜班维修");
    expect((await client.request<readonly TeamTask[]>(`${path}/tasks?date=2035-01-02`, { method: "GET" }))[0].id).toBe(task.id);
    await client.request(`${path}/tasks/${task.id}/members/${workers[0].memberId}`, { method: "DELETE" });
    expect(readDemoState().teamWork?.tasks[0].assignments).toHaveLength(0);
  });

  test("reuses historical work as a new overnight task and excludes unavailable workers", async () => {
    await login("dev-team");
    const path: string = "/team-work/teams/demo-team";
    const workers = await client.request<readonly TeamTaskWorker[]>(`${path}/workers`, { method: "GET" });
    const original = await client.request<TeamTask>(`${path}/tasks`, { method: "POST", data: { title: "模板测试夜班", workType: "", description: "", startsAt: "2038-01-01T22:00:00+08:00", endsAt: "2038-01-02T02:00:00+08:00", memberIds: workers.map((worker) => worker.memberId) } });
    const page = await client.request<TeamTaskTemplatePage>(`${path}/task-templates?search=模板测试`, { method: "GET" });
    expect(page.items).toHaveLength(1);
    const draft = reuseTaskTemplate(page.items[0], "2038-01-03", workers.slice(0, 1));
    expect(draft.memberIds).toEqual([workers[0].memberId]);
    expect(draft.omittedCount).toBe(workers.length - 1);
    expect(draft.details.startsAt).toBe("2038-01-03T22:00:00+08:00");
    expect(Date.parse(draft.details.endsAt)).toBe(Date.parse("2038-01-04T02:00:00+08:00"));
    const copy = await client.request<TeamTask>(`${path}/tasks`, { method: "POST", data: { ...draft.details, title: "套用后修改", memberIds: draft.memberIds } });
    expect(copy.id).not.toBe(original.id);
    expect(copy.assignments).toHaveLength(1);
    expect(copy.assignments[0].startedAt).toBeUndefined();
    expect(readDemoState().teamWork?.invitations).toHaveLength(0);
    expect(readDemoState().teamWork?.tasks.find((task) => task.id === original.id)?.title).toBe("模板测试夜班");
    const defaults = await client.request<TeamTaskDefaults>(`${path}/task-defaults?date=2038-01-03`, { method: "GET" });
    expect(defaults.points.length).toBeGreaterThanOrEqual(2);
    await login("dev-worker");
    await expect(client.request(`${path}/task-templates`, { method: "GET" })).rejects.toThrow("权限");
  });

  test("project reports filter by team or by the team's current leader", async () => {
    await login("dev-project");
    const team = await client.request<ManagedTeam>("/management/projects/demo-project/teams/demo-team", { method: "GET" });
    await client.request("/management/projects/demo-project/teams/demo-team", { method: "PUT", data: {
      name: team.name, workType: team.workType, remark: team.remark, status: "ACTIVE",
      leader: { memberId: "member-team", participantType: "MANAGER" }, expectedUpdatedAt: team.updatedAt,
    } });
    const history = await client.request<readonly { reason: string; leaderName: string | null }[]>("/management/projects/demo-project/teams/demo-team/leader-history", { method: "GET" });
    expect(history[0]).toMatchObject({ reason: "TEAM_UPDATED", leaderName: "王师傅（演示）" });
    const options = await client.request<readonly { teamId: string; leaderMemberId: string | null }[]>("/reports/projects/demo-project/team-options", { method: "GET" });
    expect(options.find((row) => row.teamId === "demo-team")).toMatchObject({ leaderMemberId: "member-team" });
    const date = chinaToday();
    const byTeam = await client.request<DailyReport>(`/reports/projects/demo-project/daily?date=${date}&teamId=demo-team`, { method: "GET" });
    expect(byTeam.participants.every((row) => row.teamId === "demo-team")).toBe(true);
    const byLeader = await client.request<DailyReport>(`/reports/projects/demo-project/daily?date=${date}&leaderMemberId=member-team`, { method: "GET" });
    expect(byLeader.participants.map((row) => row.memberId)).toEqual(byTeam.participants.map((row) => row.memberId));
    expect(byTeam.participants.every((row) => row.teamLeaderName === "王师傅（演示）")).toBe(true);
    await expect(client.request(`/reports/projects/demo-project/daily?date=${date}&teamId=nope`, { method: "GET" })).rejects.toThrow("REPORT_TEAM_OUT_OF_SCOPE");
  });

  test("the operation log turns demo writes into sentences, scoped to the project and filterable by type", async () => {
    await login("dev-project");
    const team = await client.request<ManagedTeam>("/management/projects/demo-project/teams/demo-team", { method: "GET" });
    await client.request("/management/projects/demo-project/teams/demo-team", { method: "PUT", data: {
      name: team.name, workType: team.workType, remark: team.remark, status: "ACTIVE",
      leader: team.leader === null ? null : { memberId: team.leader.memberId, participantType: team.leader.participantType }, expectedUpdatedAt: team.updatedAt,
    } });
    const page = await client.request<{ items: readonly { sentence: string; category: string | null; projectId: string | null }[]; nextCursor: string | null }>("/management/projects/demo-project/audit-logs", { method: "GET" });
    expect(page.items[0]?.sentence).toContain(`修改了班组“${team.name}”的资料`);
    expect(page.items.every((row) => row.projectId === "demo-project")).toBe(true);
    const attendance = await client.request<{ items: readonly { category: string | null }[] }>("/management/projects/demo-project/audit-logs?type=ATTENDANCE", { method: "GET" });
    expect(attendance.items.every((row) => row.category === "ATTENDANCE")).toBe(true);
  });

  test("shows a member's project, duties and designated contacts without granting management access", async () => {
    await login("dev-project");
    const team = await client.request<ManagedTeam>("/management/projects/demo-project/teams/demo-team", { method: "GET" });
    await client.request("/management/projects/demo-project/teams/demo-team", { method: "PUT", data: {
      name: team.name, workType: team.workType, remark: team.remark, status: "ACTIVE",
      leader: { memberId: "member-team", participantType: "MANAGER" }, expectedUpdatedAt: team.updatedAt,
    } });
    await login("dev-worker");
    const detail = await client.request<MyProjectDetail>("/me/projects/demo-project", { method: "GET" });
    expect(detail.address).toContain("滨江路");
    expect(detail.geofenceRadiusM).toBe(300);
    expect(detail.workType).toBe("钢筋工");
    expect(detail.roles.map((role) => role.roleCode)).toEqual(["WORKER"]);
    expect(detail.team?.leader?.name).toBe("王师傅（演示）");
    expect(detail.managers[0]?.name).toBe("陈工（演示）");
    await expect(client.request("/me/projects/demo-project-2", { method: "GET" })).rejects.toThrow("不在该项目");
    await expect(client.request("/management/projects/demo-project", { method: "PUT", data: {} })).rejects.toThrow("权限");
  });

  test("project overview numbers equal the lists they open", async () => {
    await login("dev-project");
    const date = chinaToday();
    const overview = await client.request<ProjectOverview>(
      `/management/projects/demo-project/overview?date=${date}`,
      { method: "GET" },
    );
    const daily = await client.request<DailyReport>(
      `/reports/projects/demo-project/daily?date=${date}`,
      { method: "GET" },
    );
    // 应到 = 到岗 + 未到 + 还没到点；未到不含已经到岗的人。
    expect(overview.attendance).toEqual({
      expected: daily.totals.scheduledDays,
      missing: daily.participants.filter((row) => row.isScheduled && !row.isPresent && row.isMissingPunch).length,
      present: daily.totals.actualAttendedDays,
      waiting: daily.participants.filter((row) => row.isScheduled && !row.isPresent && !row.isMissingPunch).length,
      workedMinutes: daily.totals.workedMinutes,
    });
    const inbox = await client.request<{ items: { projectId: string }[] }>(
      "/makeups/pending?projectId=demo-project",
      { method: "GET" },
    );
    expect(inbox.items.every((item) => item.projectId === "demo-project")).toBe(true);
    expect(overview.todos.makeupPending).toBe(inbox.items.length);
    const faces = await client.request<FaceProfile[]>(
      "/face-profiles/projects/demo-project",
      { method: "GET" },
    );
    expect(overview.todos.facePending).toBe(
      faces.filter((face) => face.status === "PENDING").length,
    );
    await login("dev-team");
    await expect(
      client.request("/management/projects/demo-project/overview", { method: "GET" }),
    ).rejects.toThrow();
  });

  test("company overview numbers equal the lists they open", async () => {
    await login("dev-company");
    const date = chinaToday();
    const overview = await client.request<CompanyOverview>(
      `/management/companies/demo-company/overview?date=${date}`,
      { method: "GET" },
    );
    const daily = await client.request<DailyReport>(
      `/reports/companies/demo-company/daily?date=${date}`,
      { method: "GET" },
    );
    expect(overview.attendance.expected).toBe(daily.totals.scheduledDays);
    expect(overview.attendance.present).toBe(daily.totals.actualAttendedDays);
    expect(overview.projects.length).toBeGreaterThan(0);
    const all = await client.request<{ items: { onlyYou?: boolean }[] }>("/makeups/pending", { method: "GET" });
    const mine = await client.request<{ items: unknown[] }>("/makeups/pending?onlyMine=true", { method: "GET" });
    expect(overview.todos.makeupPending).toBe(all.items.length);
    expect(overview.todos.makeupOnlyYou).toBe(mine.items.length);
    expect(mine.items.length).toBe(all.items.filter((item) => item.onlyYou === true).length);
    await login("dev-project");
    await expect(
      client.request("/management/companies/demo-company/overview", { method: "GET" }),
    ).rejects.toThrow();
  });

  test("groups reports by project and persists a scoped person evaluation with daily detail", async () => {
    await login("dev-project");
    const path = "/reports/projects/demo-project/members/member-worker";
    const date = chinaToday();
    const detail = await client.request<ReportPersonDetail>(
      `${path}?from=${date}&to=${date}`,
      { method: "GET" },
    );
    expect(detail.person.projectId).toBe("demo-project");
    expect(detail.person.projectName.length).toBeGreaterThan(0);
    expect(detail.person.evaluation).toBeNull();
    expect(detail.days[0].points.length).toBe(2);
    expect(detail.canEvaluate).toBe(true);
    const body = {
      score: 90,
      comment: "测试项目表现",
      expectedUpdatedAt: null,
    };
    const evaluation = await client.request<ProjectEvaluation>(
      `${path}/evaluation`,
      { method: "POST", data: body },
    );
    expect(evaluation.score).toBe(90);
    await expect(
      client.request(`${path}/evaluation`, { method: "POST", data: body }),
    ).rejects.toThrow("已被更新");
    const report = await client.request<DailyReport>(
      `/reports/projects/demo-project/daily?date=${date}`,
      { method: "GET" },
    );
    expect(
      report.participants.find((p) => p.memberId === "member-worker")
        ?.evaluation?.score,
    ).toBe(90);
    await login("dev-team");
    await expect(
      client.request(`${path}/evaluation`, { method: "POST", data: body }),
    ).rejects.toThrow("权限");
    const teamDetail = await client.request<ReportPersonDetail>(
      `/reports/teams/demo-team/members/member-worker?from=${date}&to=${date}`,
      { method: "GET" },
    );
    expect(teamDetail.canEvaluate).toBe(false);
    expect(teamDetail.person.evaluation?.score).toBe(90);
  });

  test("saves team details and responsible person, then clears the designation on member exit", async () => {
    await login("dev-project");
    const team = await client.request<ManagedTeam>(
      "/management/projects/demo-project/teams/demo-team",
      { method: "GET" },
    );
    const body = {
      name: "测试钢筋班",
      workType: "钢筋工",
      remark: "测试备注",
      status: "ACTIVE",
      leader: { memberId: "member-worker", participantType: "WORKER" },
      expectedUpdatedAt: team.updatedAt,
    };
    const saved = await client.request<ManagedTeam>(
      "/management/projects/demo-project/teams/demo-team",
      { method: "PUT", data: body },
    );
    expect(saved.leader?.displayName).toBe("张建国（演示）");
    expect(saved.memberCount).toBeGreaterThan(0);
    await expect(
      client.request("/management/projects/demo-project/teams/demo-team", {
        method: "PUT",
        data: body,
      }),
    ).rejects.toThrow("已更新");
    const person = await client.request<ManagedParticipant>(
      "/management/projects/demo-project/participants/member-worker",
      { method: "GET" },
    );
    await client.request(
      "/management/projects/demo-project/participants/member-worker",
      {
        method: "PUT",
        data: {
          displayName: person.displayName,
          workType: person.workType,
          phone: person.phone,
          participantType: person.participantType,
          projectRoleLabel: person.projectRoleLabel,
          teamId: person.teamId,
          requiresAttendance: person.requiresAttendance,
          status: "EXITED",
          enteredAt: person.enteredAt,
          exitedAt: new Date().toISOString(),
          expectedUpdatedAt: person.updatedAt,
          expectedProfileUpdatedAt: person.profileUpdatedAt,
        },
      },
    );
    const cleared = await client.request<ManagedTeam>(
      "/management/projects/demo-project/teams/demo-team",
      { method: "GET" },
    );
    const candidates = await client.request<ParticipantPage>(
      "/management/projects/demo-project/participant-page?page=1&pageSize=1&search=&teamId=demo-team&status=ACTIVE",
      { method: "GET" },
    );
    expect(candidates.items).toHaveLength(1);
    expect(
      candidates.items.every((candidate) => candidate.status === "ACTIVE"),
    ).toBe(true);
    expect(candidates.items[0]?.memberId).not.toBe(person.memberId);
    expect(candidates.total).toBe(cleared.memberCount);
    expect(cleared.leader).toBeNull();
    expect(cleared.name).toBe("测试钢筋班");
    const leaders = await client.request<ParticipantPage>(
      "/management/projects/demo-project/participant-page?page=1&pageSize=1&search=&permissionRole=TEAM_LEADER",
      { method: "GET" },
    );
    expect(leaders.total).toBe(1);
    expect(leaders.items).toHaveLength(1);
    expect(leaders.items[0]?.projectRoleLabel).toBe("TEAM_LEADER");
    const managers = await client.request<ParticipantPage>(
      "/management/projects/demo-project/participant-page?page=1&pageSize=1&search=&permissionRole=PROJECT_ADMIN",
      { method: "GET" },
    );
    expect(managers.total).toBe(1);
    expect(managers.items[0]?.projectRoleLabel).toBe("PROJECT_ADMIN");
    await expect(
      client.request(
        "/management/projects/demo-project/participant-page?page=1&pageSize=1&search=&permissionRole=SYSTEM_ADMIN",
        { method: "GET" },
      ),
    ).rejects.toThrow("项目人员权限筛选无效");
  });
  test("reuses an existing profile into a second project and rejects duplicates and unauthorized sources", async () => {
    await login("dev-project");
    expect(
      await client.request<readonly ReuseProject[]>(
        "/management/projects/demo-project/reuse-projects",
        { method: "GET" },
      ),
    ).toEqual([]);
    await login("dev-company");
    const sources = await client.request<readonly ReuseProject[]>(
      "/management/projects/demo-project-2/reuse-projects",
      { method: "GET" },
    );
    expect(sources.map((source) => source.id)).toContain("demo-project");
    expect(sources.find((source) => source.id === "demo-project")?.status).toBe("ACTIVE");
    const source = await client.request<ManagedParticipant>(
      "/management/projects/demo-project/participants/member-worker",
      { method: "GET" },
    );
    const body: ReusePersonForm = {
      sourceProjectId: source.projectId,
      sourceMemberId: source.memberId,
      participantType: source.participantType,
      expectedSourceUpdatedAt: source.updatedAt,
      expectedProfileUpdatedAt: source.profileUpdatedAt,
      projectRoleLabel: "钢筋安装",
      teamId: null,
      requiresAttendance: true,
      enteredAt: new Date().toISOString(),
    };
    const reused = await client.request<ManagedParticipant>(
      "/management/projects/demo-project-2/reused-participants",
      { method: "POST", data: body },
    );
    expect(reused.profileId).toBe(source.profileId);
    expect(reused.memberId).not.toBe(source.memberId);
    expect(
      await client.request(
        "/management/projects/demo-project/participants/member-worker",
        { method: "GET" },
      ),
    ).toEqual(source);
    await expect(
      client.request(
        "/management/projects/demo-project-2/reused-participants",
        { method: "POST", data: body },
      ),
    ).rejects.toThrow("已在本项目");
    await login("dev-worker");
    expect(
      (
        await client.request<readonly { projectId: string }[]>("/me/projects", {
          method: "GET",
        })
      ).map((project) => project.projectId),
    ).toContain("demo-project-2");
    const initialProjects = await fetchMyProjectAttendance(client);
    expect(initialProjects).toHaveLength(2);
    expect(initialProjects.filter(hasAttendanceToday)).toHaveLength(1);
    await login("dev-company");
    const secondProject = await client.request<ManagedProject>("/management/projects/demo-project-2", { method: "GET" });
    await client.request("/management/projects/demo-project-2", { method: "PUT", data: { ...secondProject, status: "ACTIVE", expectedUpdatedAt: secondProject.updatedAt } });
    await login("dev-worker");
    const entries = await fetchMyProjectAttendance(client);
    const todays = entries.filter(hasAttendanceToday);
    expect(todays.map(entry => entry.project.projectId)).toEqual(["demo-project", "demo-project-2"]);
    const first = todays[0]!;
    const second = todays[1]!;
    expect(projectAttendanceProgress(first).total).toBe(2);
    expect(projectAttendanceProgress(second).completed).toBe(0);
    expect(projectPunchUrl(second.project.projectId)).toBe("/pages/punch/index?projectId=demo-project-2");
    const point = second.today.points[0]!;
    const notice = await client.request<AttendanceSafetyNotice>(`/attendance/projects/demo-project-2/safety?pointCode=${point.pointCode}`, { method: "GET" });
    const receipt = await client.request<AttendanceSafetyReceipt>("/attendance/projects/demo-project-2/safety-confirmations", {
      method: "POST", data: { pointCode: point.pointCode, baselineVersion: notice.baselineVersion, briefingIds: notice.briefings.map((briefing) => briefing.id) },
    });
    await client.request("/attendance/projects/demo-project-2/records", {
      method: "POST",
      data: {
        safetyConfirmationId: receipt.id,
        attendanceDate: chinaToday(), pointCode: point.pointCode,
        occurredAt: `${chinaToday()}T${point.scheduledTime}:00+08:00`,
        latitude: second.today.geofence.centerLatitude,
        longitude: second.today.geofence.centerLongitude, locationAccuracyM: "5",
        selfieObjectKey: "demo/selfie", selfieHash: "demo",
        sitePhotoObjectKey: "demo/site", sitePhotoHash: "demo",
      },
    });
    const refreshed = (await fetchMyProjectAttendance(client)).filter(hasAttendanceToday);
    expect(projectAttendanceProgress(refreshed[0]!)).toEqual(projectAttendanceProgress(first));
    expect(projectAttendanceProgress(refreshed[1]!).completed).toBe(1);
    expect(projectAttendanceProgress(refreshed[1]!).label).toBe("打卡进行中");
    await login("dev-company");
    const activeProject = await client.request<ManagedProject>("/management/projects/demo-project-2", { method: "GET" });
    await client.request("/management/projects/demo-project-2", { method: "PUT", data: { ...activeProject, status: "PREPARING", expectedUpdatedAt: activeProject.updatedAt } });
    await login("dev-worker");
    const resting = await fetchMyProjectAttendance(client);
    expect(resting).toHaveLength(2);
    expect(resting.filter(hasAttendanceToday).map(entry => entry.project.projectId)).toEqual(["demo-project"]);

  });
  test("upgrades legacy saved data without losing account profiles or attendance records", async () => {
    await login("dev-worker");
    await client.request("/account/profile", {
      method: "PUT",
      data: { nickname: "保留昵称", realName: "张建国", phone: "13800000001" },
    });
    await client.request("/account/avatar", {
      method: "POST",
      data: { avatarDataUrl: "data:image/png;base64,iVBORw0KGgo=" },
    });
    const saved = readDemoState();
    const legacy: LegacyDemoState = {
      ...saved,
      version: 1,
      people: saved.people.map(
        ({
          workType,
          enteredAt,
          exitedAt,
          updatedAt,
          profileUpdatedAt,
          nameStatus,
          ...person
        }) => person,
      ),
      projects: saved.projects.map(
        ({ code, contactName, contactPhone, remark, updatedAt, ...project }) =>
          project,
      ),
    };
    Taro.setStorageSync("hanbo.frontend-demo.v1", legacy);
    const upgraded = readDemoState();
    expect(upgraded.version).toBe(2);
    expect(upgraded.accountProfiles).toEqual(saved.accountProfiles);
    expect(upgraded.records).toEqual(saved.records);
    expect(upgraded.makeups).toEqual(saved.makeups);
    expect(upgraded.people.map((person) => person.memberId)).toEqual(
      saved.people.map((person) => person.memberId),
    );
    expect(
      upgraded.people.every(
        (person) =>
          typeof person.workType === "string" &&
          Number.isFinite(Date.parse(person.enteredAt)),
      ),
    ).toBe(true);
    expect(readDemoState()).toEqual(upgraded);
    expect(sessionPhase(await restoreSession())).toBe("worker-registration-required");
  });
  test.each<WorkEntry>(["LONG_TERM", "TEMPORARY"])("%s entry retains full profile, binding and face enrollment requirements", async (entry) => {
    saveWorkEntry(entry);
    await login("dev-unbound");
    expect(readWorkEntry()).toBe(entry);
    expect(sessionEntryUrl(sessionPhase(await restoreSession()))).toBe(
      "/pages/complete-profile/index",
    );
    await expect(
      client.request("/auth/bind", {
        method: "POST",
        data: { invitationCode: "HANBO-DEMO" },
      }),
    ).rejects.toThrow("完善");
    await expect(
      client.request("/account/profile", {
        method: "PUT",
        data: { nickname: "测试" },
      }),
    ).rejects.toThrow("真实姓名");
    await expect(
      client.request("/account/profile", {
        method: "PUT",
        data: { nickname: "测试", realName: "待入场成员", phone: "123" },
      }),
    ).rejects.toThrow("手机号");
    await client.request("/account/profile", {
      method: "PUT",
      data: {
        realName: "待入场成员",
        phone: "13800000006",
      },
    });
    expect(sessionEntryUrl(sessionPhase(await restoreSession()))).toBe(
      "/pages/bind/index",
    );
    await client.request("/account/profile", {
      method: "PUT",
      data: { nickname: "测试", realName: "其他人", phone: "13800000006" },
    });
    await expect(
      client.request("/auth/bind", {
        method: "POST",
        data: { invitationCode: "HANBO-DEMO" },
      }),
    ).rejects.toThrow("不一致");
    expect(
      readDemoState().invitations.find((row) => row.code === "HANBO-DEMO")
        ?.status,
    ).toBe("PENDING");
    await client.request("/account/profile", {
      method: "PUT",
      data: { nickname: "测试", realName: "待入场成员", phone: "13800000006" },
    });
    await client.request("/auth/bind", {
      method: "POST",
      data: { invitationCode: "HANBO-DEMO" },
    });
    expect(sessionEntryUrl(sessionPhase(await restoreSession()))).toBe("/pages/worker-registration/index");
    const registration = {
      idNumber: "11010519491231002X", residentialAddress: "测试市测试街道 1 号",
      emergencyContactName: "测试联系人", emergencyContactPhone: "13800000883",
      hasLongTermMedication: false, medicationDetails: "",
      hasPersonalInsurance: false, insuranceDetails: "", payrollBankCard: "6222020000000000000",
    };
    await expect(client.request("/account/worker-registration", { method: "PUT", data: { ...registration, hasLongTermMedication: null } })).rejects.toThrow("请选择");
    await expect(client.request("/account/worker-registration", { method: "PUT", data: { ...registration, hasPersonalInsurance: true } })).rejects.toThrow("保险名称");
    await client.request("/account/worker-registration", { method: "PUT", data: registration });
    expect(await client.request("/account/worker-registration", { method: "GET" })).toEqual(registration);
    expect(sessionEntryUrl(sessionPhase(await restoreSession()))).toBe(
      "/pages/face-profile/index?onboarding=1",
    );
    await login("dev-unbound");
    expect(sessionPhase(await restoreSession())).toBe("face-enrollment-required");
    expect(readWorkEntry()).toBe(entry);
    const beforeEnrollment: MyFace = await client.request("/face-profiles/me", { method: "GET" });
    const enrolled: FaceProfile = demoEnrollFace("data:image/png;base64,iVBORw0KGgo=", beforeEnrollment.consentVersion);
    expect(enrolled.status).toBe("PENDING");
    expect(sessionEntryUrl(sessionPhase(await restoreSession()))).toBe("/pages/home/index");
    await login("dev-unbound");
    expect(sessionPhase(await restoreSession())).toBe("ready");
    clearWorkEntry();
    expect(readWorkEntry()).toBeNull();
    await login("dev-worker");
    expect(sessionEntryUrl(sessionPhase(await restoreSession()))).toBe(
      "/pages/complete-profile/index",
    );
    await client.request("/account/avatar", {
      method: "POST",
      data: { avatarDataUrl: "data:image/png;base64,iVBORw0KGgo=" },
    });
    expect(sessionPhase(await restoreSession())).toBe("profile-required");
    await client.request("/account/profile", {
      method: "PUT",
      data: { nickname: "李师傅", realName: "张建国", phone: "13800000001" },
    });
    expect(sessionPhase(await restoreSession())).toBe("worker-registration-required");
  });
  test("avatar and nickname persist for one account across logins and stay separate from other identities", async () => {
    await login("dev-worker");
    const avatarDataUrl = "data:image/png;base64,iVBORw0KGgo=";
    await client.request<AccountProfile>("/account/profile", {
      method: "PUT",
      data: { nickname: "张师傅", realName: "张建国", phone: "13800000001" },
    });
    await client.request<AccountProfile>("/account/avatar", {
      method: "POST",
      data: { avatarDataUrl },
    });
    await expect(
      client.request("/account/profile", {
        method: "PUT",
        data: { nickname: " " },
      }),
    ).rejects.toThrow("昵称");
    await login("dev-team");
    expect(
      (
        await client.request<AccountProfile>("/account/profile", {
          method: "GET",
        })
      ).nickname,
    ).toBeNull();
    await login("dev-worker");
    const profile = await createDemoClient().request<AccountProfile>(
      "/account/profile",
      { method: "GET" },
    );
    expect(profile.nickname).toBe("张师傅");
    expect(profile.avatarDataUrl).toBe(avatarDataUrl);
    expect(profile.phoneMasked).toMatch(/^\d{3}\*{4}\d{4}$/);
  });
  test("all five roles and unbound invitation entry are available without HTTP", async () => {
    for (const [code, role] of [
      ["dev-system", "SYSTEM_ADMIN"],
      ["dev-company", "COMPANY_ADMIN"],
      ["dev-project", "PROJECT_ADMIN"],
      ["dev-team", "TEAM_LEADER"],
      ["dev-worker", "WORKER"],
    ]) {
      expect((await login(code)).roles.highestRoleCode).toBe(role);
    }
    expect((await login("dev-unbound")).user.isBound).toBe(false);
    await expect(
      client.request("/auth/bind", {
        method: "POST",
        data: { invitationCode: "INVALID-CODE" },
      }),
    ).rejects.toThrow("邀请码无效");
    expect(
      (await client.request<MeResponse>("/auth/me", { method: "GET" })).user
        .isBound,
    ).toBe(false);
    await client.request("/account/profile", {
      method: "PUT",
      data: { nickname: "测试", realName: "待入场成员", phone: "13800000006" },
    });
    await client.request("/account/avatar", {
      method: "POST",
      data: { avatarDataUrl: "data:image/png;base64,iVBORw0KGgo=" },
    });
    await client.request("/auth/bind", {
      method: "POST",
      data: { invitationCode: "HANBO-DEMO" },
    });
    expect(
      (await client.request<MeResponse>("/auth/me", { method: "GET" })).user
        .isBound,
    ).toBe(true);
    await client.request("/auth/logout", { method: "POST" });
    Taro.removeStorageSync("demoAccessToken");
    const returningUser = await login("dev-unbound");
    expect(returningUser.user.isBound).toBe(true);
    expect(returningUser.roles.highestRoleCode).toBe("WORKER");
    await expect(
      client.request("/auth/bind", {
        method: "POST",
        data: { invitationCode: "HANBO-DEMO" },
      }),
    ).rejects.toThrow("邀请码无效");
  });
  test("person creation, team assignment and exit persist across clients and role switches", async () => {
    await login("dev-project");
    const team = await client.request<ProjectTeam>(
      "/management/projects/demo-project/teams",
      { method: "POST", data: { name: "测试二班", status: "ACTIVE" } },
    );
    const body = {
      displayName: "测试成员",
      workType: "木工",
      enteredAt: new Date().toISOString(),
      exitedAt: null,
      expectedUpdatedAt: null,
      expectedProfileUpdatedAt: null,
      phone: "13800000009",
      participantType: "WORKER",
      projectRoleLabel: "木工",
      teamId: team.id,
      requiresAttendance: true,
      status: "ACTIVE",
    };
    const person = await client.request<ManagedParticipant>(
      "/management/projects/demo-project/participants",
      { method: "POST", data: body },
    );
    expect(person.teamName).toBe("测试二班");
    await client.request(
      `/management/projects/demo-project/participants/${person.memberId}`,
      {
        method: "PUT",
        data: {
          ...body,
          status: "EXITED",
          exitedAt: new Date().toISOString(),
          expectedUpdatedAt: person.updatedAt,
          expectedProfileUpdatedAt: person.profileUpdatedAt,
        },
      },
    );
    await login("dev-company");
    const people = await createDemoClient().request<
      readonly ProjectParticipant[]
    >("/management/companies/demo-company/participants", { method: "GET" });
    expect(people.find((row) => row.memberId === person.memberId)?.status).toBe(
      "EXITED",
    );
  });
  test("worker makeup -> team approval -> worker result -> report", async () => {
    // The legacy schedule rests on Sunday. Keep yesterday a scheduled Saturday,
    // so this approval-flow test does not fail depending on the runner's weekday.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-01T12:00:00Z"));
    await login("dev-worker");
    const stored = readDemoState();
    Taro.setStorageSync("hanbo.frontend-demo.v1", { ...stored, makeups: [], records: stored.records.filter((row) => !(row.participantId === "profile-worker" && row.attendanceDate === chinaDaysAgo(1) && row.pointCode === "SEGMENT_1_START")) });
    const request = await client.request<Makeup>(
      "/makeups/projects/demo-project/requests",
      {
        method: "POST",
        data: {
          attendanceDate: chinaDaysAgo(1),
          pointCode: "SEGMENT_1_START",
          reason: "测试补卡",
          requestedOccurredAt: `${chinaDaysAgo(1)}T08:00:00+08:00`,
        },
      },
    );
    await expect(
      client.request(`/makeups/requests/${request.id}/approve`, {
        method: "POST",
        data: { approvalReason: "本人" },
      }),
    ).rejects.toThrow();
    await login("dev-team");
    await client.request(`/makeups/requests/${request.id}/approve`, {
      method: "POST",
      data: { approvalReason: "已核实现场签到" },
    });
    await expect(
      client.request(`/makeups/requests/${request.id}/reject`, {
        method: "POST",
        data: { approvalReason: "重复处理" },
      }),
    ).rejects.toThrow("已被处理");
    await login("dev-worker");
    const rows = await client.request<readonly Makeup[]>("/me/makeups", {
      method: "GET",
    });
    expect(rows.find((row) => row.id === request.id)?.status).toBe("APPROVED");
    await login("dev-project");
    const report = await client.request<DailyReport>(
      `/reports/projects/demo-project/daily?date=${chinaDaysAgo(1)}`,
      { method: "GET" },
    );
    expect(report.totals.approvedMakeupCount).toBe(1);
    expect(
      report.participants.find(
        (row) => row.participantId === request.participantId,
      )?.isMissingPunch,
    ).toBe(false);
  });
  test("project creation and atomic attendance plan saving keep scope isolated", async () => {
    await login("dev-company");
    const selection = { latitude: 31.2304, longitude: 121.4737, address: "上海市测试路", name: "测试工地入口" };
    const center = locationFromMapSelection(selection, 300);
    const boundary = { latitude: 31.2324, longitude: 121.4737 };
    const location = locationFromMapBoundary(center, boundary);
    expect(center.geofenceRadiusM).toBe(300);
    expect(location.geofenceRadiusM).toBe(223);
    expect(location.centerLatitude).toBe("31.2304000");
    expect(location.centerLongitude).toBe("121.4737000");
    expect(location.address).toContain("测试工地入口");
    expect(() => locationFromMapBoundary(center, {})).toThrow("有效位置");
    expect(() => locationFromMapBoundary(center, selection)).toThrow("太近");
    expect(() => locationFromMapSelection({ ...selection, latitude: NaN }, 300)).toThrow("有效位置");
    const bounds = projectMapBounds(location);
    expect(bounds).toHaveLength(4);
    expect(bounds.every(point => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))).toBe(true);
    const candidates = await client.request<{ profileId: string; name: string }[]>("/management/companies/demo-company/project-manager-candidates?search=", { method: "GET" });
    expect(candidates.some(person => person.profileId === "profile-dev-company")).toBe(true);
    expect(candidates.some(person => person.profileId === "profile-project")).toBe(true);
    const before = readDemoState().projects.length;
    for (const ids of [undefined, [], ["profile-worker"], ["profile-project", "profile-project"]]) {
      await expect(client.request("/management/companies/demo-company/projects", { method: "POST", data: { name: "拒绝创建", ...location, managerProfileIds: ids } })).rejects.toThrow();
    }
    expect(readDemoState().projects).toHaveLength(before);
    const project = await client.request<CompanyProject>(
      "/management/companies/demo-company/projects",
      {
        method: "POST",
        data: {
          name: "新项目",
          managerProfileIds: ["profile-dev-company"],
          ...location,
          status: "PREPARING",
          plannedStartDate: chinaToday(),
          plannedEndDate: null,
        },
      },
    );
    const saved = await createDemoClient().request<ManagedProject>(`/management/projects/${project.id}`, { method: "GET" });
    expect(saved).toMatchObject(location);
    expect(readDemoState().people.filter(person => person.projectId === project.id)).toMatchObject([{ profileId: "profile-dev-company", projectRoleLabel: "PROJECT_ADMIN", status: "ACTIVE" }]);
    const geofence = { ...saved, radiusM: saved.geofenceRadiusM };
    expect(checkAttendanceGeofence(geofence, { latitude: String(boundary.latitude), longitude: String(boundary.longitude), accuracyM: "5" }).isInside).toBe(true);
    expect(checkAttendanceGeofence(geofence, { latitude: "31.24", longitude: saved.centerLongitude, accuracyM: "5" }).isInside).toBe(false);
    const path = `/attendance/planning/${project.id}/PROJECT/${project.id}`;
    await client.request(path, {
      method: "POST",
      data: { expectedId: null, name: "新班次", startsOn: new Date(Date.parse(`${chinaToday()}T00:00:00Z`) + 86400000).toISOString().slice(0, 10), endsOn: null, workdays: [1,2,3,4,5], points: [
        { code: "START", label: "上班", kind: "START", time: "08:30", graceMins: 5 },
        { code: "END", label: "下班", kind: "END", time: "17:00", graceMins: 5 },
      ] },
    });
    const configuration = await client.request<{ name: string; workdays: number[] }>(path, { method: "GET" });
    expect(configuration.name).toBe("新班次");
    expect(configuration.workdays).toHaveLength(5);
    await login("dev-project");
    await expect(
      client.request(`/management/projects/${project.id}/participants`, {
        method: "GET",
      }),
    ).rejects.toThrow("没有访问");
  });
  test("a project admin cannot appoint another project admin; a company admin can", async () => {
    const person = {
      displayName: "新管理员", phone: "13800009911", participantType: "MANAGER", projectRoleLabel: "PROJECT_ADMIN",
      workType: "施工管理", teamId: null, requiresAttendance: true, status: "ACTIVE", enteredAt: new Date().toISOString(),
      exitedAt: null, expectedUpdatedAt: null, expectedProfileUpdatedAt: null,
    };
    await login("dev-project");
    await expect(
      client.request("/management/projects/demo-project/participants", { method: "POST", data: person }),
    ).rejects.toThrow("公司管理员");
    await login("dev-company");
    const created = await client.request<{ memberId: string }>("/management/projects/demo-project/participants", { method: "POST", data: person });
    expect(created.memberId).toBeTruthy();
  });

  test("a project admin reads a worker's registration unmasked and marks it", async () => {
    await login("dev-worker");
    await client.request("/account/worker-registration", { method: "PUT", data: {
      idNumber: "320106199003071234", residentialAddress: "测试市测试路 8 号", emergencyContactName: "王测试",
      emergencyContactPhone: "13900002001", hasLongTermMedication: false, medicationDetails: "",
      hasPersonalInsurance: false, insuranceDetails: "", payrollBankCard: "6222020200112233445",
    } });
    await login("dev-project");
    const path = "/management/projects/demo-project/participants/member-worker/registration";
    const before = await client.request<MemberRegistration>(path, { method: "GET" });
    expect(before.registration?.idNumber).toMatch(/^\d{17}[\dX]$/);
    expect(before.verification.status).toBe("PENDING");
    const marked = await client.request<MemberRegistration>(`${path}/verification`, {
      method: "POST",
      data: { status: "VERIFIED", expectedVersion: before.verification.version },
    });
    expect(marked.verification).toMatchObject({ status: "VERIFIED", version: before.verification.version + 1 });
    await expect(
      client.request(`${path}/verification`, { method: "POST", data: { status: "NEEDS_UPDATE", expectedVersion: before.verification.version } }),
    ).rejects.toThrow("重新打开");
    await login("dev-team");
    await expect(client.request(path, { method: "GET" })).rejects.toThrow();
  });

  test("a project admin works on a team's pages like its leader", async () => {
    await login("dev-project");
    const teams = await client.request<ProjectTeam[]>("/management/projects/demo-project/teams", { method: "GET" });
    expect(teams.some((team) => team.id === "demo-team")).toBe(true);
    const task = await client.request<TeamTask>("/team-work/teams/demo-team/tasks", {
      method: "POST",
      data: { title: "项目管理员代排", description: "清理现场", workType: "普工", startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString(), memberIds: [] },
    });
    expect(task.teamId).toBe("demo-team");
    await client.request(`/team-work/teams/demo-team/daily?date=${chinaToday()}`, { method: "GET" });
  });

  test("a project admin asks for a person of another project and the company admin approves", async () => {
    await login("dev-company");
    const helper = await client.request<{ memberId: string }>("/management/projects/demo-project-2/participants", {
      method: "POST",
      data: {
        displayName: "李调动", phone: "13800007711", participantType: "WORKER", projectRoleLabel: "木工", workType: "木工",
        teamId: null, requiresAttendance: true, status: "ACTIVE", enteredAt: new Date().toISOString(), exitedAt: null,
        expectedUpdatedAt: null, expectedProfileUpdatedAt: null,
      },
    });
    await login("dev-project");
    const sources = await client.request<{ id: string }[]>("/management/projects/demo-project/transfer-sources", { method: "GET" });
    expect(sources.map((row) => row.id)).toContain("demo-project-2");
    const page = await client.request<{ items: { memberId: string; phone: string }[] }>(
      "/management/projects/demo-project/transfer-candidates?sourceProjectId=demo-project-2&page=1&pageSize=50&search=李",
      { method: "GET" },
    );
    expect(page.items.find((row) => row.memberId === helper.memberId)?.phone).toBe("138****7711");
    const asked = await client.request<TransferRequest>("/management/projects/demo-project/transfer-requests", {
      method: "POST",
      data: { sourceProjectId: "demo-project-2", sourceMemberId: helper.memberId, participantType: "WORKER", projectRoleLabel: "木工",
        teamId: null, requiresAttendance: true, enteredAt: new Date().toISOString() },
    });
    expect(asked.status).toBe("PENDING");
    await expect(client.request("/management/companies/demo-company/transfer-requests?status=PENDING", { method: "GET" })).rejects.toThrow();
    await login("dev-company");
    const pending = await client.request<{ items: TransferRequest[]; nextCursor: string | null }>("/management/companies/demo-company/transfer-requests?status=PENDING", { method: "GET" });
    expect(pending.items.map((row) => row.id)).toContain(asked.id);
    const filtered = await client.request<{ items: TransferRequest[] }>("/management/companies/demo-company/transfer-requests?status=PENDING&projectId=demo-project-2", { method: "GET" });
    expect(filtered.items.map((row) => row.id)).toContain(asked.id);
    const overview = await client.request<CompanyOverview>(`/management/companies/demo-company/overview?date=${chinaToday()}`, { method: "GET" });
    expect(overview.todos.transferPending).toBe(pending.items.length);
    const approved = await client.request<TransferRequest>(`/management/companies/demo-company/transfer-requests/${asked.id}/approve`, { method: "POST", data: {} });
    expect(approved.status).toBe("APPROVED");
    expect(readDemoState().people.some((row) => row.projectId === "demo-project" && row.memberId === approved.createdMemberId)).toBe(true);
    // 默认调走：原项目办了退场。
    expect(readDemoState().people.find((row) => row.projectId === "demo-project-2" && row.memberId === helper.memberId)?.status).toBe("EXITED");
  });

  test("a company admin sees who runs each project, offboards a manager and adds a new one", async () => {
    await login("dev-company");
    const admins = await client.request<{ projects: { projectId: string; admins: { profileId: string; participantType: string }[] }[] }>(
      "/management/companies/demo-company/project-admins", { method: "GET" });
    const own = admins.projects.find((row) => row.projectId === "demo-project")!.admins[0]!;
    expect(own.profileId).toBe("profile-project");
    const person = await client.request<{ memberships: { projectId: string }[] }>(
      `/management/companies/demo-company/people/${own.participantType}/profile-project`, { method: "GET" });
    expect(person.memberships.map((row) => row.projectId)).toContain("demo-project");
    const revoked = await client.request<{ memberships: { projectRoleLabel: string }[] }>(
      `/management/companies/demo-company/people/${own.participantType}/profile-project/offboard`,
      { method: "POST", data: { mode: "REVOKE_ADMIN", effectiveDate: chinaToday() } });
    expect(revoked.memberships.every((row) => row.projectRoleLabel !== "PROJECT_ADMIN")).toBe(true);
    await expect(client.request(`/management/companies/demo-company/people/${own.participantType}/profile-project/offboard`,
      { method: "POST", data: { mode: "REVOKE_ADMIN", effectiveDate: chinaToday() } })).rejects.toThrow("没有要收回");
    const project = await client.request<CompanyProject>("/management/companies/demo-company/projects", {
      method: "POST", data: { name: "新管理员工地", address: "测试地址", centerLatitude: "31", centerLongitude: "121", geofenceRadiusM: 300,
        status: "PREPARING", plannedStartDate: chinaToday(), plannedEndDate: null, managerProfileIds: [], newManagers: [{ name: "新经理", phone: "13800009991" }] }
    });
    const listed = await client.request<(CompanyProject & { adminNames: string[] })[]>("/management/companies/demo-company/projects", { method: "GET" });
    expect(listed.find((row) => row.id === project.id)?.adminNames).toEqual(["新经理"]);
  });

  test("company people come one person per row with server-side filters", async () => {
    await login("dev-company");
    const page = await client.request<{ items: { profileId: string; participantType: string }[]; total: number }>(
      "/management/companies/demo-company/people-page?page=1&pageSize=100", { method: "GET" });
    const keys = page.items.map((row) => `${row.participantType}:${row.profileId}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(page.total).toBe(page.items.length);
    const managers = await client.request<{ items: { participantType: string }[] }>(
      "/management/companies/demo-company/people-page?page=1&pageSize=100&participantType=MANAGER", { method: "GET" });
    expect(managers.items.every((row) => row.participantType === "MANAGER")).toBe(true);
    await expect(client.request("/management/companies/demo-company/people-page?page=1&pageSize=101", { method: "GET" })).rejects.toThrow();
    // 没进项目的公司管理员也列出，只在不筛项目时；人员页任职是空的。
    const admins = (page.items as { companyAdmin: boolean; profileId: string; projectCount: number }[]).filter((row) => row.companyAdmin);
    expect(admins.map((row) => [row.profileId, row.projectCount])).toEqual([["profile-dev-company", 0]]);
    const inProject = await client.request<{ items: { profileId: string }[] }>(
      "/management/companies/demo-company/people-page?page=1&pageSize=100&projectId=demo-project", { method: "GET" });
    expect(inProject.items.map((row) => row.profileId)).not.toContain("profile-dev-company");
    const person = await client.request<{ companyAdmin: boolean; memberships: unknown[] }>(
      "/management/companies/demo-company/people/MANAGER/profile-dev-company", { method: "GET" });
    expect(person).toMatchObject({ companyAdmin: true, memberships: [] });
  });

  test("company defaults are copied into a new project once, and the company profile keeps its name", async () => {
    await login("dev-company");
    const empty = await client.request<{ latestVersion: number; fallback: { points: unknown[] } }>("/management/companies/demo-company/attendance-defaults", { method: "GET" });
    const body = {
      expectedVersion: empty.latestVersion, name: "早七晚五", workdays: [1, 2, 3, 4, 5, 6],
      points: [
        { code: "START", label: "上班", kind: "START", time: "07:00", graceMins: 0 },
        { code: "END", label: "下班", kind: "END", time: "17:00", graceMins: 0 },
      ],
      worktime: { projectKind: "REGULAR", lunchStart: null, lunchEnd: null, overtimeStart: "18:00" },
    };
    await client.request("/management/companies/demo-company/attendance-defaults", { method: "PUT", data: body });
    await expect(client.request("/management/companies/demo-company/attendance-defaults", { method: "PUT", data: body })).rejects.toThrow("别人刚改过");
    const project = await client.request<CompanyProject & { appliedDefaultsVersion: number | null }>("/management/companies/demo-company/projects", {
      method: "POST", data: { name: "套默认工地", address: "测试地址", centerLatitude: "31", centerLongitude: "121", geofenceRadiusM: 300,
        status: "ACTIVE", plannedStartDate: chinaToday(), plannedEndDate: null, managerProfileIds: ["profile-project"] } });
    expect(project.appliedDefaultsVersion).toBe(empty.latestVersion + 1);
    expect(readDemoState().plans?.some((plan) => plan.projectId === project.id && plan.name === "早七晚五")).toBe(true);
    const profile = await client.request<{ name: string; updatedAt: string }>("/management/companies/demo-company/profile", { method: "GET" });
    const saved = await client.request<{ name: string; contactName: string }>("/management/companies/demo-company/profile", {
      method: "PUT", data: { address: "测试路 1 号", contactName: "王经理", contactPhone: "13800000000", expectedUpdatedAt: profile.updatedAt } });
    expect(saved).toMatchObject({ name: profile.name, contactName: "王经理" });
  });

  test("the company log shows company-level actions and project health counts backlogs", async () => {
    await login("dev-company");
    const profile = await client.request<{ updatedAt: string }>("/management/companies/demo-company/profile", { method: "GET" });
    await client.request("/management/companies/demo-company/profile", {
      method: "PUT", data: { address: null, contactName: "王经理", contactPhone: null, expectedUpdatedAt: profile.updatedAt } });
    const log = await client.request<{ items: { action: string; projectId: string | null }[] }>(
      "/management/companies/demo-company/audit-logs?type=COMPANY", { method: "GET" });
    expect(log.items.some((row) => row.action === "COMPANY_PROFILE_UPDATED" && row.projectId === null)).toBe(true);
    const health = await client.request<{ projects: { projectId: string; registrationPending: number }[] }>(
      "/management/companies/demo-company/project-health", { method: "GET" });
    expect(health.projects.map((row) => row.projectId)).toContain("demo-project");
    await login("dev-project");
    await expect(client.request("/management/companies/demo-company/project-health", { method: "GET" })).rejects.toThrow();
  });

  test("the platform log shows every company and the platform's own actions, filtered by company, type and actor", async () => {
    type Page = { items: { action: string; actorUserId: string | null; category: string | null; companyId: string | null; companyName: string | null; sentence: string }[] };
    await login("dev-worker");
    await client.request("/account/worker-registration", { method: "PUT", data: {
      idNumber: "320106199003071234", residentialAddress: "测试市测试路 8 号", emergencyContactName: "王测试",
      emergencyContactPhone: "13900002001", hasLongTermMedication: false, medicationDetails: "",
      hasPersonalInsurance: false, insuranceDetails: "", payrollBankCard: "6222020200112233445",
    } });
    await login("dev-company");
    const profile = await client.request<{ updatedAt: string }>("/management/companies/demo-company/profile", { method: "GET" });
    await client.request("/management/companies/demo-company/profile", {
      method: "PUT", data: { address: null, contactName: "王经理", contactPhone: null, expectedUpdatedAt: profile.updatedAt } });
    await login("dev-system");
    const company = await client.request<PlatformCompanyDetail>("/system/companies", { method: "POST", data: { name: "平台日志公司" } });
    await client.request(`/system/companies/${company.id}/status`, { method: "POST", data: { expectedUpdatedAt: company.updatedAt, status: "SUSPENDED" } });
    await client.request(`/system/companies/${company.id}/admins`, { method: "POST", data: { name: "新经理", phone: "13900000078" } });
    await client.request("/system/accounts/dev-team/disable", { method: "POST" });
    const registration = "/management/projects/demo-project/participants/member-worker/registration";
    await client.request(registration, { method: "GET" });
    await client.request(registration, { method: "GET" });

    const all = await client.request<Page>("/system/audit-logs", { method: "GET" });
    expect(all.items.map((row) => row.sentence).slice(0, 5)).toEqual([
      "平台管理员 查看了 张建国（演示） 的用工资料",
      "平台管理员 停用了 王师傅 的账号",
      "平台管理员 任命 新经理 为公司管理员，并生成了邀请码",
      "平台管理员 暂停了公司“平台日志公司”",
      "平台管理员 创建了公司“平台日志公司”",
    ]);
    expect(all.items.find((row) => row.action === "COMPANY_PROFILE_UPDATED")).toMatchObject({ category: "COMPANY", companyId: "demo-company" });
    expect(all.items.find((row) => row.action === "COMPANY_CREATED")).toMatchObject({ category: "PLATFORM", companyName: "平台日志公司" });

    const query = async (search: string): Promise<string[]> =>
      (await client.request<Page>(`/system/audit-logs?${search}`, { method: "GET" })).items.map((row) => row.action);
    expect(await query("type=PLATFORM")).toEqual(["ACCOUNT_DISABLED", "COMPANY_ADMIN_APPOINTED", "COMPANY_SUSPENDED", "COMPANY_CREATED"]);
    expect(await query(`companyId=${company.id}`)).toEqual(["COMPANY_ADMIN_APPOINTED", "COMPANY_SUSPENDED", "COMPANY_CREATED"]);
    expect(await query("companyId=demo-company")).toEqual(["WORKER_REGISTRATION_VIEWED", "COMPANY_PROFILE_UPDATED"]);
    expect(await query("actorUserId=dev-system&type=PEOPLE")).toEqual(["WORKER_REGISTRATION_VIEWED"]);
    expect(await query("actorUserId=dev-company")).toEqual(["COMPANY_PROFILE_UPDATED"]);

    // The company's own log still files what the platform did to it under 公司.
    const own = await client.request<Page>(`/management/companies/${company.id}/audit-logs?type=COMPANY`, { method: "GET" });
    expect(own.items.map((row) => row.category)).toEqual(["COMPANY", "COMPANY", "COMPANY"]);
    await login("dev-company");
    await expect(client.request("/system/audit-logs", { method: "GET" })).rejects.toThrow();
  });

  test("selected project managers receive access without losing their original project", async () => {
    await login("dev-company");
    const project = await client.request<CompanyProject>("/management/companies/demo-company/projects", {
      method: "POST", data: { name: "管理员分配", address: "测试地址", centerLatitude: "31", centerLongitude: "121", geofenceRadiusM: 300,
        status: "PREPARING", plannedStartDate: chinaToday(), plannedEndDate: null, managerProfileIds: ["profile-project", "profile-team"] }
    });
    for (const user of ["dev-project", "dev-team"]) {
      await login(user);
      const people = await client.request<ProjectParticipant[]>(`/management/projects/${project.id}/participants`, { method: "GET" });
      expect(people).toHaveLength(2);
    }
    expect(readDemoState().people.filter(person => person.profileId === "profile-project")).toHaveLength(2);
  });
  test("one member can hold several roles and removing a duty revokes only its scope", async () => {
    await login("dev-company");
    const path = "/management/projects/demo-project/participants/member-worker";
    let person = await client.request<ManagedParticipant>(path, { method: "GET" });
    const write = (row: ManagedParticipant) => ({ displayName: row.displayName!, phone: row.phone, participantType: row.participantType, workType: row.workType!, projectRoleLabel: row.projectRoleLabel, teamId: row.teamId, requiresAttendance: row.requiresAttendance, status: row.status, enteredAt: row.enteredAt, exitedAt: row.exitedAt, expectedUpdatedAt: row.updatedAt, expectedProfileUpdatedAt: row.profileUpdatedAt });
    const roles = [{ roleCode: "PROJECT_ADMIN" as const, teamId: null }, { roleCode: "WORKER" as const, teamId: null }, { roleCode: "TEAM_LEADER" as const, teamId: "demo-team" }, { roleCode: "TEAM_LEADER" as const, teamId: "demo-team-2" }];
    const count = readDemoState().people.length;
    person = await client.request<ManagedParticipant>(path, { method: "PUT", data: { ...write(person), ...memberRoleFields(roles, person.workType!, null) } });
    expect(memberRoleAssignments(person)).toHaveLength(4);
    expect(readDemoState().people).toHaveLength(count);
    await login("dev-worker");
    const scopes = await client.request<{ roleCode: string; scopeId: string; scopeName: string }[]>("/management/my-role-scopes", { method: "GET" });
    expect(scopes).toHaveLength(4);
    expect(scopes.some(scope => scope.roleCode === "TEAM_LEADER" && scope.scopeName.includes("木工一班"))).toBe(true);
    await client.request("/management/projects/demo-project/participants", { method: "GET" });
    await expect(client.request(path, { method: "PUT", data: { ...write(person), additionalRoles: [] } })).rejects.toThrow("不能修改自己");
    await login("dev-company");
    person = await client.request<ManagedParticipant>(path, { method: "PUT", data: { ...write(person), ...memberRoleFields(roles.filter(role => role.roleCode !== "PROJECT_ADMIN" && role.teamId !== "demo-team-2"), person.workType!, null) } });
    await login("dev-worker");
    await client.request("/management/teams/demo-team/participants", { method: "GET" });
    await expect(client.request("/management/teams/demo-team-2/participants", { method: "GET" })).rejects.toThrow("没有访问");
    expect(readDemoState().people).toHaveLength(count);
  });
  test("photo submission, admin review, and photo persistence remain local", async () => {
    await login("dev-worker");
    const face = demoEnrollFace(
      "data:image/png;base64,dGVzdA==",
      "demo-face-v1",
    );
    await login("dev-project");
    const reviewed = await client.request<FaceProfile>(
      `/face-profiles/projects/demo-project/${face.id}/review`,
      { method: "POST", data: { decision: "APPROVED", reason: "测试审核" } },
    );
    expect(reviewed.status).toBe("APPROVED");
    expect(readDemoState().faces[0].photo).toContain("data:image/png");
  });
  test("punch records are local demonstration evidence and never claim verified biometrics", async () => {
    await login("dev-worker");
    const countBefore = readDemoState().records.length;
    await expect(
      client.request("/attendance/projects/demo-project/records", {
        method: "POST",
        data: {
          attendanceDate: chinaToday(),
          pointCode: "END",
          occurredAt: new Date().toISOString(),
          latitude: "32.2304",
          longitude: "121.4737",
          locationAccuracyM: "10",
          selfieObjectKey: "demo/selfie",
          selfieHash: "demo",
          sitePhotoObjectKey: "demo/site",
          sitePhotoHash: "demo",
        },
      }),
    ).rejects.toThrow("不在考勤范围内");
    expect(readDemoState().records).toHaveLength(countBefore);
    const safety = await client.request<AttendanceSafetyNotice>("/attendance/projects/demo-project/safety?pointCode=END", { method: "GET" });
    const receipt = await client.request<AttendanceSafetyReceipt>("/attendance/projects/demo-project/safety-confirmations", { method: "POST", data: { pointCode: "END", baselineVersion: safety.baselineVersion, briefingIds: safety.briefings.map((row) => row.id) } });
    const result = await client.request<SubmitAttendanceRecordResult>(
      "/attendance/projects/demo-project/records",
      {
        method: "POST",
        data: {
          safetyConfirmationId: receipt.id,
          attendanceDate: chinaToday(),
          pointCode: "END",
          occurredAt: new Date().toISOString(),
          latitude: "31.2304",
          longitude: "121.4737",
          locationAccuracyM: null,
          selfieObjectKey: "demo/selfie",
          selfieHash: "demo",
          sitePhotoObjectKey: "demo/site",
          sitePhotoHash: "demo",
        },
      },
    );
    expect(result.record.facePassed).toBe(false);
    expect(result.record.faceScore).toBeNull();
    expect(
      readDemoState().records.some((row) => row.id === result.record.id),
    ).toBe(true);
  });
  test("future member and team plans take precedence without changing today's requirements", async () => {
    await login("dev-project");
    const startsOn = new Date(Date.parse(`${chinaToday()}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    const nextDay = new Date(Date.parse(`${startsOn}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    const points = [
      { code: "START", label: "上班", kind: "START", time: "08:00", graceMins: 0 },
      { code: "CHECK", label: "午间签到", kind: "CHECKPOINT", time: "12:00", graceMins: 5 },
      { code: "END", label: "下班", kind: "END", time: "17:30", graceMins: 0 },
    ];
    const input = { expectedId: null, startsOn, endsOn: null, workdays: [1,2,3,4,5,6,7], points };
    await client.request("/attendance/planning/demo-project/TEAM/demo-team", { method: "POST", data: { ...input, name: "班组班次" } });
    const member = await client.request<{ id: string }>("/attendance/planning/demo-project/MEMBER/member-worker", { method: "POST", data: { ...input, name: "个人班次" } });
    await login("dev-worker");
    const today = await client.request<AttendanceToday>("/me/projects/demo-project/attendance-today", { method: "GET" });
    expect(today.points).toHaveLength(2);
    expect(today.shiftName).toBe("每日两次");
    expect((await client.request<{ name: string }>(`/me/projects/demo-project/attendance-plan?date=${startsOn}`, { method: "GET" })).name).toBe("个人班次");
    await login("dev-project");
    await client.request("/attendance/planning/demo-project/MEMBER/member-worker/inherit", { method: "POST", data: { ...input, expectedId: member.id, startsOn: nextDay, name: "继承" } });
    await login("dev-worker");
    expect((await client.request<{ name: string }>(`/me/projects/demo-project/attendance-plan?date=${nextDay}`, { method: "GET" })).name).toBe("班组班次");
    await expect(client.request("/attendance/planning/demo-project/TEAM/demo-team", { method: "POST", data: { ...input, name: "越权" } })).rejects.toThrow();
  });
  test("system accounts: roles with their source, disable signs the person out, never oneself", async () => {
    await login("dev-system");
    const page = await client.request<PlatformAccountPage>("/system/accounts?search=陈工", { method: "GET" });
    expect(page.items).toEqual([expect.objectContaining({ displayName: "陈工", highestRoleCode: "PROJECT_ADMIN", status: "ACTIVE", userId: "dev-project" })]);
    const project = await client.request<PlatformAccountDetail>("/system/accounts/dev-project", { method: "GET" });
    expect(project.roles).toContainEqual(
      expect.objectContaining({ memberId: expect.any(String), projectId: "demo-project", roleCode: "PROJECT_ADMIN", source: "PROJECT_MEMBERSHIP" }),
    );
    const company = await client.request<PlatformAccountDetail>("/system/accounts/dev-company", { method: "GET" });
    expect(company.roles).toEqual([expect.objectContaining({ companyId: "demo-company", roleCode: "COMPANY_ADMIN", source: "COMPANY_APPOINTMENT" })]);
    const system = await client.request<PlatformAccountDetail>("/system/accounts/dev-system", { method: "GET" });
    expect(system).toMatchObject({ isSystemAdmin: true, roles: [{ scopeName: "全平台", source: "PLATFORM" }] });
    await expect(client.request("/system/accounts/dev-system/disable", { method: "POST" })).rejects.toMatchObject({
      responseBody: { message: "CANNOT_DISABLE_SELF" },
    });

    const disabled = await client.request<PlatformAccountDetail>("/system/accounts/dev-team/disable", { method: "POST" });
    expect(disabled.status).toBe("DISABLED");
    const filtered = await client.request<PlatformAccountPage>("/system/accounts?status=DISABLED", { method: "GET" });
    expect(filtered.items.map((row) => row.userId)).toEqual(["dev-team"]);
    await expect(login("dev-team")).rejects.toThrow();
    await login("dev-system");
    await expect(client.request("/system/accounts/dev-team/disable", { method: "POST" })).rejects.toMatchObject({
      responseBody: { message: "ACCOUNT_STATUS_CHANGED_RELOAD" },
    });
    await client.request("/system/accounts/dev-team/enable", { method: "POST" });
    expect((await login("dev-team")).roles.highestRoleCode).toBe("TEAM_LEADER");
  });
  test("a suspended company is read-only for its people, never for the platform (phase 3)", async () => {
    await login("dev-system");
    const read = await client.request<PlatformCompanyDetail>("/system/companies/demo-company", { method: "GET" });
    const suspended = await client.request<PlatformCompanyDetail>("/system/companies/demo-company/status", {
      method: "POST",
      data: { expectedUpdatedAt: read.updatedAt, status: "SUSPENDED" },
    });
    expect(suspended.status).toBe("SUSPENDED");
    await expect(
      client.request("/system/companies/demo-company/status", { method: "POST", data: { expectedUpdatedAt: read.updatedAt, status: "SUSPENDED" } }),
    ).rejects.toMatchObject({ responseBody: { message: "COMPANY_CHANGED_RELOAD_BEFORE_SAVING" } });

    await login("dev-company");
    const profile = await client.request<{ updatedAt: string }>("/management/companies/demo-company/profile", { method: "GET" });
    await client.request("/management/companies/demo-company/overview", { method: "GET" });
    const edit = { address: "上海", contactName: "王经理", contactPhone: null, expectedUpdatedAt: profile.updatedAt };
    await expect(client.request("/management/companies/demo-company/profile", { method: "PUT", data: edit })).rejects.toMatchObject({
      message: "公司已暂停，只能查看和导出记录，不能打卡、补卡或修改。请联系平台恢复。",
      responseBody: { message: "COMPANY_SUSPENDED" },
      statusCode: 403,
    });
    expect((await client.request<MeResponse>("/auth/me", { method: "GET" })).companies).toEqual([
      expect.objectContaining({ id: "demo-company", status: "SUSPENDED" }),
    ]);

    await login("dev-worker");
    await expect(
      client.request("/makeups/projects/demo-project/requests", {
        method: "POST",
        data: { attendanceDate: chinaToday(), pointCode: "SEGMENT_1_START", reason: "忘记打卡", requestedOccurredAt: new Date().toISOString() },
      }),
    ).rejects.toMatchObject({ responseBody: { message: "COMPANY_SUSPENDED" } });

    await login("dev-system");
    await client.request("/management/companies/demo-company/profile", { method: "PUT", data: edit });
    const current = await client.request<PlatformCompanyDetail>("/system/companies/demo-company", { method: "GET" });
    await client.request("/system/companies/demo-company/status", { method: "POST", data: { expectedUpdatedAt: current.updatedAt, status: "ACTIVE" } });
    await login("dev-company");
    const after = await client.request<{ updatedAt: string }>("/management/companies/demo-company/profile", { method: "GET" });
    await client.request("/management/companies/demo-company/profile", { method: "PUT", data: { ...edit, expectedUpdatedAt: after.updatedAt } });
  });
  test("system company, company admin, announcement and audit changes persist", async () => {
    await login("dev-system");
    const company = await client.request<PlatformCompanyDetail>("/system/companies", {
      method: "POST",
      data: { name: "第二公司", creditCode: "91310115ma1k3yj12x" },
    });
    expect(company).toMatchObject({ admins: [], creditCode: "91310115MA1K3YJ12X", status: "ACTIVE" });
    await expect(
      client.request("/system/companies", { method: "POST", data: { name: "第二公司" } }),
    ).rejects.toMatchObject({ responseBody: { message: "COMPANY_NAME_EXISTS" } });
    const candidates = await client.request<readonly CompanyAdminCandidate[]>(
      `/system/companies/${company.id}/admin-candidates?search=陈工`,
      { method: "GET" },
    );
    expect(candidates.map((row) => row.managerProfileId)).toEqual(["profile-project"]);
    const appointed = await client.request<CompanyAdminAppointed>(`/system/companies/${company.id}/admins`, {
      method: "POST",
      data: { managerProfileId: "profile-project" },
    });
    expect(appointed).toMatchObject({ invitation: null, member: { isBound: true, name: "陈工" } });
    const invited = await client.request<CompanyAdminAppointed>(`/system/companies/${company.id}/admins`, {
      method: "POST",
      data: { name: "新经理", phone: "13900000077" },
    });
    expect(invited.invitation?.code).toMatch(/^HANBO-/);
    const page = await client.request<PlatformCompanyPage>("/system/companies", { method: "GET" });
    expect(page.items.find((row) => row.id === company.id)?.admins.map((row) => row.name)).toEqual(["陈工", "新经理"]);
    // 演示里本来那家公司的管理员照旧（按账号生成的任命）。
    expect(page.items.find((row) => row.id === "demo-company")?.admins.map((row) => row.name)).toEqual(["公司管理员"]);
    const revoked = await client.request<{ remainingAdmins: number }>(
      `/system/companies/${company.id}/admins/${invited.member.memberId}/revoke`,
      { method: "POST" },
    );
    expect(revoked.remainingAdmins).toBe(1);
    const settings = await client.request<SystemSettings>("/system/settings", { method: "GET" });
    await client.request("/system/settings", {
      method: "PUT",
      data: { supportPhone: "13800000000", announcement: "测试公告", expectedUpdatedAt: settings.updatedAt },
    });
    await login("dev-project");
    expect(
      (await client.request<MeResponse>("/auth/me", { method: "GET" })).roles.assignments,
    ).toContainEqual({ roleCode: "COMPANY_ADMIN", scope: { scopeType: "COMPANY", scopeId: company.id } });
    await login("dev-company");
    expect(
      (await client.request<MeResponse>("/auth/me", { method: "GET" })).roles
        .assignments[0].scope.scopeId,
    ).toBe("demo-company");
    expect(
      (await client.request<SystemSettings>("/app/settings", { method: "GET" }))
        .announcement,
    ).toBe("测试公告");
    await expect(
      client.request("/system/accounts", { method: "GET" }),
    ).rejects.toThrow();
    expect(readDemoState().audit.length).toBeGreaterThanOrEqual(3);
  });
  test("platform home numbers equal the lists behind them; settings are versioned and logged (phase 5)", async () => {
    await login("dev-system");
    type Overview = {
      accounts: { active: number; disabled: number };
      companies: { active: number; suspended: number };
      projects: { active: number };
      todos: { companiesWithoutAdmin: number; makeupOnlyYou: number; pendingAdminInvitations: number };
    };
    const overview = () => client.request<Overview>("/system/overview", { method: "GET" });
    const companies = (query: string) =>
      client.request<PlatformCompanyPage>(`/system/companies${query}`, { method: "GET" }).then((page) => page.items);
    const before = await overview();
    const created = await client.request<PlatformCompanyDetail>("/system/companies", { method: "POST", data: { name: "首页演示公司" } });
    await client.request(`/system/companies/${created.id}/admins`, { method: "POST", data: { name: "待绑定经理", phone: "13900000088" } });
    const second = await client.request<PlatformCompanyDetail>("/system/companies", { method: "POST", data: { name: "没人管公司" } });
    const home = await overview();
    expect(home.todos.companiesWithoutAdmin).toBe(before.todos.companiesWithoutAdmin + 1);
    expect(home.todos.pendingAdminInvitations).toBe(before.todos.pendingAdminInvitations + 1);
    const none = await companies("?status=ACTIVE&admin=NONE");
    expect(none.map((row) => row.id)).toContain(second.id);
    expect(home.todos.companiesWithoutAdmin).toBe(none.length);
    const notBound = await companies("?status=ACTIVE&admin=NOT_BOUND");
    expect(home.todos.pendingAdminInvitations).toBe(
      notBound.reduce((total, row) => total + row.admins.filter((admin) => !admin.isBound).length, 0),
    );
    const mine = await client.request<{ items: { onlyYou: boolean }[] }>("/makeups/pending?onlyMine=true", { method: "GET" });
    expect(home.todos.makeupOnlyYou).toBe(mine.items.length);
    // 演示的补卡是工人的，项目里有项目管理员、公司里有公司管理员：不是平台“只有你能批”。
    const all = await client.request<{ items: { onlyYou: boolean }[] }>("/makeups/pending", { method: "GET" });
    expect(all.items.length).toBeGreaterThan(0);
    expect(all.items.every((item) => !item.onlyYou)).toBe(true);
    expect(home.companies.active).toBe((await companies("?status=ACTIVE")).length);
    expect(home.projects.active).toBe((await companies("")).reduce((total, row) => total + row.activeProjectCount, 0));
    await expect(client.request("/system/companies?admin=SOME", { method: "GET" })).rejects.toMatchObject({
      responseBody: { message: "INVALID_SYSTEM_COMPANY_QUERY" },
    });

    const settings = await client.request<SystemSettings>("/system/settings", { method: "GET" });
    await expect(
      client.request("/system/settings", { method: "PUT", data: { announcement: "字".repeat(161), expectedUpdatedAt: settings.updatedAt, supportPhone: "" } }),
    ).rejects.toMatchObject({ responseBody: { message: "INVALID_PLATFORM_SETTINGS_REQUEST" } });
    const saved = await client.request<SystemSettings>("/system/settings", {
      method: "PUT",
      data: { announcement: " 进场请佩戴安全帽 ", expectedUpdatedAt: settings.updatedAt, supportPhone: "400-800-1234" },
    });
    expect(saved).toMatchObject({ announcement: "进场请佩戴安全帽", supportPhone: "400-800-1234" });
    await expect(
      client.request("/system/settings", { method: "PUT", data: { announcement: "旧的", expectedUpdatedAt: settings.updatedAt, supportPhone: "" } }),
    ).rejects.toMatchObject({ responseBody: { message: "PLATFORM_SETTINGS_CHANGED_RELOAD" } });
    const log = await client.request<{ items: { action: string; sentence: string }[] }>("/system/audit-logs?type=PLATFORM", { method: "GET" });
    expect(log.items[0]).toMatchObject({ action: "PLATFORM_SETTINGS_UPDATED" });
    expect(log.items[0]!.sentence).toContain("修改了首页公告、平台联系电话");

    // 被停用的人登录时，提示里有平台联系电话（Q12）。
    await client.request("/system/accounts/dev-team/disable", { method: "POST" });
    await expect(login("dev-team")).rejects.toThrow("当前账号已停用，请联系管理员。平台联系电话 400-800-1234。");
    await login("dev-worker");
    expect(await client.request("/app/settings", { method: "GET" })).toEqual({ announcement: "进场请佩戴安全帽", supportPhone: "400-800-1234" });
    await expect(client.request("/system/overview", { method: "GET" })).rejects.toThrow();
  });
});
