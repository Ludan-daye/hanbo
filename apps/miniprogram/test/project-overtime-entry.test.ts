import { describe, expect, it } from "vitest";
import type { AttendanceToday } from "../src/services/me.types";
import {
  canStartOvertime,
  projectBarAction,
  recordsButtonWide,
  projectOvertimeUrl,
} from "../src/services/project-attendance";

const overtime = (overrides: Partial<AttendanceToday> = {}): AttendanceToday => ({
  attendanceDate: "2026-11-29",
  configured: true,
  isWorkday: true,
  shiftName: "加班打卡 · 2026-11-29",
  result: null,
  geofence: {
    centerLatitude: "30",
    centerLongitude: "120",
    radiusM: 100,
    locationAccuracyLimitM: null,
  },
  points: [
    {
      pointCode: "OT:2026-11-29:START",
      kind: "START",
      label: "加班进场",
      graceMins: 0,
      scheduledTime: "18:00",
      record: null,
    },
  ],
  ...overrides,
});

describe("项目详情的加班打卡入口", () => {
  it("项目设了加班时段、今天还有加班卡没打，就给入口", () => {
    expect(canStartOvertime(overtime(), "2026-11-29")).toBe(true);
    expect(projectOvertimeUrl("dev project")).toBe(
      "/pages/punch/index?projectId=dev%20project&mode=overtime",
    );
  });

  it("没设加班时段、今天不在考勤名单、加班卡都打完或日期变了，都不给", () => {
    expect(canStartOvertime(null, "2026-11-29")).toBe(false);
    expect(
      canStartOvertime(overtime({ configured: false }), "2026-11-29"),
    ).toBe(false);
    expect(
      canStartOvertime(overtime({ isWorkday: false }), "2026-11-29"),
    ).toBe(false);
    expect(canStartOvertime(overtime(), "2026-11-30")).toBe(false);
    expect(
      canStartOvertime(
        overtime({
          points: [
            {
              pointCode: "OT:2026-11-29:START",
              kind: "START",
              label: "加班进场",
              graceMins: 0,
              scheduledTime: "18:00",
              record: {
                occurredAt: "2026-11-29T10:00:00.000Z",
                status: "VALID",
                abnormalReason: null,
              },
            },
          ],
        }),
        "2026-11-29",
      ),
    ).toBe(false);
  });
});

describe("项目详情底部的主按钮（B07 复测）", () => {
  it("能加班打卡时主按钮是加班打卡，本项目考勤不再占满整行把它挤出屏幕", () => {
    expect(projectBarAction(false, true, false)).toBe("overtime");
    expect(recordsButtonWide(projectBarAction(false, true, false))).toBe(false);
  });

  it("还有卡没打时是去打卡，只记任务时是我的任务，都没有时本项目考勤占满整行", () => {
    expect(projectBarAction(true, false, false)).toBe("punch");
    expect(projectBarAction(true, true, false)).toBe("punch");
    expect(projectBarAction(false, false, true)).toBe("tasks");
    expect(projectBarAction(false, false, false)).toBeNull();
    expect(recordsButtonWide(null)).toBe(true);
    expect(recordsButtonWide("punch")).toBe(false);
    expect(recordsButtonWide("tasks")).toBe(false);
  });
});
