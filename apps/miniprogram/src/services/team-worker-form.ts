import type { TeamWorkerInput } from "@construction/domain";

// 班组长“添加工人”的填写检查：页面和演示后端共用，不碰界面，方便单测。

export type AddWorkerFields = TeamWorkerInput;
export type AddWorkerField = keyof AddWorkerFields;

const PHONE = /^1\d{10}$/;
// 工种会成为本项目岗位，写成职级就成了班组长或管理员，服务端也不收。
const ROLE_LABELS: readonly string[] = [
  "TEAM_LEADER",
  "PROJECT_ADMIN",
  "COMPANY_ADMIN",
  "SYSTEM_ADMIN",
];

export const EMPTY_WORKER: AddWorkerFields = {
  displayName: "",
  phone: "",
  workType: "",
};

/** 邀请码只显示这一次，下面跟着这句。 */
export const INVITATION_HINT =
  "7 天内有效，丢了请找项目管理员在‘邀请绑定’里重发";

/** 哪几项没填对（和项目管理员“添加成员”同样的长度和手机号规则）。 */
export const invalidWorkerFields = (
  fields: AddWorkerFields,
): readonly AddWorkerField[] => {
  const name = fields.displayName.trim();
  const workType = fields.workType.trim();
  return [
    ...(name.length === 0 || name.length > 30 ? (["displayName"] as const) : []),
    ...(PHONE.test(fields.phone.trim()) ? [] : (["phone"] as const)),
    ...(workType.length === 0 ||
    workType.length > 40 ||
    ROLE_LABELS.includes(workType)
      ? (["workType"] as const)
      : []),
  ];
};

/** 要发给服务端的三项；没填对就抛出一句给人看的话。 */
export const teamWorkerBody = (fields: AddWorkerFields): TeamWorkerInput => {
  if (invalidWorkerFields(fields).length > 0)
    throw new Error("请填写姓名、11 位手机号和工种。");
  return {
    displayName: fields.displayName.trim(),
    phone: fields.phone.trim(),
    workType: fields.workType.trim(),
  };
};
