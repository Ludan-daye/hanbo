import { describe, expect, test } from "vitest";

import {
  reuseBody,
  reuseResultSummary,
  reuseSummaryHeadline,
  sharedArrangement,
  sourceStatus,
  submitEach,
  toggleSelection,
} from "../src/pages/person-reuse/reuse-view";
import type { ManagedParticipant } from "../src/services/management.types";

describe("sourceStatus", () => {
  test("a member of a completed or paused project is not 在场", () => {
    expect(sourceStatus("ACTIVE", "COMPLETED")).toBe("原项目已完工");
    expect(sourceStatus("ACTIVE", "SUSPENDED")).toBe("原项目停工");
    expect(sourceStatus("EXITED", "COMPLETED")).toBe("原项目已退场");
  });
  test("an ongoing project reads the member's own status", () => {
    expect(sourceStatus("ACTIVE", "ACTIVE")).toBe("原项目在场");
    expect(sourceStatus("ACTIVE")).toBe("原项目在场");
    expect(sourceStatus("SUSPENDED", "ACTIVE")).toBe("原项目暂停");
    expect(sourceStatus("EXITED", "ACTIVE")).toBe("原项目已退场");
  });
});

const person = (
  overrides: Partial<ManagedParticipant> = {},
): ManagedParticipant => ({
  displayName: "张三",
  enteredAt: "2026-11-01T00:00:00.000Z",
  exitedAt: null,
  memberId: "m-1",
  nameStatus: "AVAILABLE",
  participantType: "WORKER",
  phone: "13800000001",
  profileId: "p-1",
  profileUpdatedAt: "2026-11-02T00:00:00.000Z",
  projectId: "source-1",
  projectRoleLabel: "WORKER",
  requiresAttendance: true,
  status: "ACTIVE",
  teamId: null,
  teamName: null,
  updatedAt: "2026-11-03T00:00:00.000Z",
  workType: "电工",
  ...overrides,
});

describe("reuseResultSummary", () => {
  test("all succeeded", () => {
    expect(
      reuseResultSummary([
        { name: "张三", ok: true },
        { name: "李四", ok: true },
      ]),
    ).toEqual({ okCount: 2, failed: [] });
  });
  test("some failed keep their names and reasons in order", () => {
    expect(
      reuseResultSummary([
        { name: "张三", ok: true },
        { name: "李四", ok: false, reason: "他已经在本项目了。" },
        { name: "王五", ok: true },
        { name: "赵六", ok: false, reason: "网络不太稳定，请稍后重试。" },
      ]),
    ).toEqual({
      okCount: 2,
      failed: [
        { name: "李四", reason: "他已经在本项目了。" },
        { name: "赵六", reason: "网络不太稳定，请稍后重试。" },
      ],
    });
  });
  test("all failed", () => {
    expect(
      reuseResultSummary([
        { name: "张三", ok: false, reason: "原因一" },
        { name: "李四", ok: false, reason: "原因二" },
      ]),
    ).toEqual({
      okCount: 0,
      failed: [
        { name: "张三", reason: "原因一" },
        { name: "李四", reason: "原因二" },
      ],
    });
  });
  test("a failure without a reason still says something", () => {
    expect(reuseResultSummary([{ name: "张三", ok: false }]).failed).toEqual([
      { name: "张三", reason: "加入项目失败" },
    ]);
  });
});

describe("toggleSelection", () => {
  test("ticks and unticks by member, keeping order", () => {
    const a = person({ memberId: "a" });
    const b = person({ memberId: "b" });
    const one = toggleSelection([], a);
    const two = toggleSelection(one, b);
    expect(two.map((row) => row.memberId)).toEqual(["a", "b"]);
    expect(
      toggleSelection(two, person({ memberId: "a" })).map((row) => row.memberId),
    ).toEqual(["b"]);
  });
});

describe("sharedArrangement", () => {
  test("one person keeps the old prefill", () => {
    expect(
      sharedArrangement([person({ projectRoleLabel: "钢筋工" })], "team-1"),
    ).toEqual({ post: "钢筋工", roles: [{ roleCode: "WORKER", teamId: null }] });
    expect(
      sharedArrangement([person({ projectRoleLabel: "TEAM_LEADER" })], "team-1"),
    ).toEqual({ post: "电工", roles: [{ roleCode: "TEAM_LEADER", teamId: "team-1" }] });
  });
  test("the same post and role for everyone is prefilled", () => {
    expect(
      sharedArrangement(
        [person({ memberId: "a" }), person({ memberId: "b" })],
        undefined,
      ),
    ).toEqual({ post: "电工", roles: [{ roleCode: "WORKER", teamId: null }] });
  });
  test("different posts leave the post blank, different roles fall back to worker", () => {
    expect(
      sharedArrangement(
        [
          person({ memberId: "a", projectRoleLabel: "TEAM_LEADER" }),
          person({ memberId: "b", workType: "木工" }),
        ],
        "team-1",
      ),
    ).toEqual({ post: "", roles: [{ roleCode: "WORKER", teamId: null }] });
  });
  test("managers do not count towards the shared post", () => {
    expect(
      sharedArrangement(
        [
          person({ memberId: "a" }),
          person({
            memberId: "b",
            participantType: "MANAGER",
            projectRoleLabel: "WORKER",
            workType: null,
          }),
        ],
        undefined,
      ).post,
    ).toBe("电工");
  });
});

describe("reuseBody", () => {
  const arrangement = {
    enteredAt: "2026-12-04T00:00:00.000Z",
    post: " 电工 ",
    requiresAttendance: true,
    roles: [{ roleCode: "WORKER" as const, teamId: null }],
    teamId: "team-9",
  };
  test("builds each person's request from the shared form", () => {
    expect(reuseBody(person(), arrangement)).toEqual({
      additionalRoles: [],
      enteredAt: "2026-12-04T00:00:00.000Z",
      expectedProfileUpdatedAt: "2026-11-02T00:00:00.000Z",
      expectedSourceUpdatedAt: "2026-11-03T00:00:00.000Z",
      participantType: "WORKER",
      projectRoleLabel: "电工",
      requiresAttendance: true,
      sourceMemberId: "m-1",
      sourceProjectId: "source-1",
      teamId: "team-9",
    });
  });
  test("a manager is added as a plain worker label, without the post", () => {
    const body = reuseBody(
      person({ memberId: "m-2", participantType: "MANAGER" }),
      { ...arrangement, post: "" },
    );
    expect(body.projectRoleLabel).toBe("WORKER");
    expect(body.sourceMemberId).toBe("m-2");
  });
  test("a worker without a post is refused before anything is sent", () => {
    expect(() => reuseBody(person(), { ...arrangement, post: "  " })).toThrow(
      "请填写本项目岗位。",
    );
  });
  test("a team leader without a team is refused", () => {
    expect(() =>
      reuseBody(person(), {
        ...arrangement,
        roles: [{ roleCode: "TEAM_LEADER", teamId: "" }],
      }),
    ).toThrow("请为班组长选择管理班组。");
  });
});

describe("submitEach", () => {
  test("one failure does not stop the others, and calls go one at a time", async () => {
    const order: string[] = [];
    let running = 0;
    const results = await submitEach(
      [
        person({ memberId: "a", displayName: "张三" }),
        person({ memberId: "b", displayName: "李四" }),
        person({ memberId: "c", displayName: null }),
      ],
      async (row) => {
        running += 1;
        expect(running).toBe(1);
        order.push(row.memberId);
        await Promise.resolve();
        running -= 1;
        if (row.memberId === "b") throw new Error("他已经在本项目了。");
      },
    );
    expect(order).toEqual(["a", "b", "c"]);
    expect(results).toEqual([
      { memberId: "a", name: "张三", ok: true },
      { memberId: "b", name: "李四", ok: false, reason: "他已经在本项目了。" },
      { memberId: "c", name: "姓名待补录", ok: true },
    ]);
  });
  test("reports progress after each person", async () => {
    const progress: number[] = [];
    await submitEach(
      [person({ memberId: "a" }), person({ memberId: "b" })],
      async () => undefined,
      (count) => progress.push(count),
    );
    expect(progress).toEqual([1, 2]);
  });
});

describe("reuseSummaryHeadline", () => {
  test("says how many made it and that the rest stay ticked", () => {
    expect(
      reuseSummaryHeadline({ okCount: 2, failed: [{ name: "李四", reason: "x" }] }, false),
    ).toBe("已加入 2 人；1 人没成功，仍然勾着，改好后可以再提交：");
    expect(
      reuseSummaryHeadline({ okCount: 1, failed: [{ name: "李四", reason: "x" }] }, true),
    ).toBe("已为 1 人提交申请；1 人没成功，仍然勾着，改好后可以再提交：");
    expect(
      reuseSummaryHeadline(
        { okCount: 0, failed: [{ name: "张三", reason: "x" }, { name: "李四", reason: "y" }] },
        false,
      ),
    ).toBe("2 人都没成功，仍然勾着，改好后可以再提交：");
  });
});
