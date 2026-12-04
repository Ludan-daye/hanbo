import { afterEach, describe, expect, test } from "vitest";

import Taro, { __setRequestHandler } from "@tarojs/taro";

import {
  INVITATION_HINT,
  invalidWorkerFields,
  teamWorkerBody,
} from "../src/services/team-worker-form";
import { addTeamWorker } from "../src/services/team-work";

describe("班组长添加工人：提交前的检查", () => {
  test("三项都填好时，去掉首尾空格后只发姓名、手机号、工种", () => {
    expect(
      teamWorkerBody({
        displayName: " 张三 ",
        phone: " 13800000001 ",
        workType: " 钢筋工 ",
      }),
    ).toEqual({ displayName: "张三", phone: "13800000001", workType: "钢筋工" });
    expect(
      invalidWorkerFields({
        displayName: "张三",
        phone: "13800000001",
        workType: "钢筋工",
      }),
    ).toEqual([]);
  });

  test("空着的、手机号不是 11 位的、工种写成职级的，都标出来并拒绝提交", () => {
    const fields = { displayName: "  ", phone: "1380000000", workType: "" };
    expect(invalidWorkerFields(fields)).toEqual([
      "displayName",
      "phone",
      "workType",
    ]);
    expect(() => teamWorkerBody(fields)).toThrow("请填写姓名、11 位手机号和工种。");
    for (const workType of ["TEAM_LEADER", "PROJECT_ADMIN", "COMPANY_ADMIN", "SYSTEM_ADMIN"])
      expect(
        invalidWorkerFields({ displayName: "张三", phone: "13800000001", workType }),
      ).toEqual(["workType"]);
    expect(
      invalidWorkerFields({
        displayName: "张".repeat(31),
        phone: "13800000001",
        workType: "工".repeat(41),
      }),
    ).toEqual(["displayName", "workType"]);
  });

  test("邀请码只显示一次，提示丢了找项目管理员重发", () => {
    expect(INVITATION_HINT).toBe(
      "7 天内有效，丢了请找项目管理员在‘邀请绑定’里重发",
    );
  });
});

describe("addTeamWorker", () => {
  afterEach(() => {
    Taro.removeStorageSync("accessToken");
  });

  test("POST /team-work/teams/:teamId/workers with exactly the three fields", async () => {
    Taro.setStorageSync("accessToken", "tok");
    let seenUrl = "";
    let seenMethod = "";
    let seenBody: unknown = null;
    __setRequestHandler(async (options) => {
      seenUrl = options.url;
      seenMethod = String(options.method);
      seenBody = options.data;
      return {
        statusCode: 201,
        data: {
          memberId: "m-1",
          profileId: "w-1",
          invitation: { code: "abc", expiresAt: "2030-01-01T00:00:00.000Z" },
        },
      };
    });
    const created = await addTeamWorker("team 1", {
      displayName: "张三",
      phone: "13800000001",
      workType: "钢筋工",
    });
    expect(seenUrl.endsWith("/team-work/teams/team%201/workers")).toBe(true);
    expect(seenMethod).toBe("POST");
    expect(seenBody).toEqual({
      displayName: "张三",
      phone: "13800000001",
      workType: "钢筋工",
    });
    expect(created.invitation.code).toBe("abc");
  });
});
