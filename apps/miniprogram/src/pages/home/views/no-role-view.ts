// “还没有分配角色”这一屏的判断，不碰界面，方便单测。

/** “我的任务”里输入邀请码的那一屏。 */
export const TEMPORARY_JOIN_URL = "/pages/my-tasks/index?join=1";

/**
 * 已绑定、没有职级的人里，有工人档案的可能是退场后又被邀请回来的临时工：
 * 给他输入邀请码的入口，否则他在手机上找不到地方输（B09，2026-12-02）。
 */
export const canJoinTemporaryTask = (
  profileType: "WORKER" | "MANAGER" | null,
): boolean => profileType === "WORKER";
