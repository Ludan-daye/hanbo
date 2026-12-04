import { describe, expect, it } from "vitest";

import { canJoinTemporaryTask, TEMPORARY_JOIN_URL } from "../src/pages/home/views/no-role-view";
import { opensJoin } from "../src/pages/my-tasks/task-view";

describe("没有职级的工人也能输入临时工邀请码（B09）", () => {
  it("退场后又被邀请回来的临时工（工人档案）首页给入口，管理人员不给", () => {
    expect(canJoinTemporaryTask("WORKER")).toBe(true);
    expect(canJoinTemporaryTask("MANAGER")).toBe(false);
    expect(canJoinTemporaryTask(null)).toBe(false);
  });

  it("入口直接打开“我的任务”里输入邀请码的那一屏", () => {
    expect(TEMPORARY_JOIN_URL).toBe("/pages/my-tasks/index?join=1");
    expect(opensJoin("1")).toBe(true);
    expect(opensJoin(undefined)).toBe(false);
  });
});
