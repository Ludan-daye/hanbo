import { participantPermissionRole } from "../../routing/permissionLevels";
import { errorMessage } from "../../services/error-messages";
import type {
  ManagedParticipant,
  MemberRoleAssignment,
  ProjectStatus,
  ReusePersonForm,
} from "../../services/management.types";
import { memberRoleFields } from "../../services/member-roles";

// 复用人员页要写的字和要拼的请求，不碰界面，方便单测。

/**
 * 候选人在原项目的情况。原项目完工或停工了，人还挂着也不算“在场”：
 * 已退场的照写已退场，其余写原项目已完工／原项目停工；原项目进行中时按他本人的状态写。
 */
export const sourceStatus = (
  status: ManagedParticipant["status"],
  projectStatus?: ProjectStatus,
): string =>
  status === "EXITED"
    ? "原项目已退场"
    : projectStatus === "COMPLETED"
      ? "原项目已完工"
      : projectStatus === "SUSPENDED"
        ? "原项目停工"
        : status === "SUSPENDED"
          ? "原项目暂停"
          : "原项目在场";

export const personName = (person: Pick<ManagedParticipant, "displayName">): string =>
  person.displayName ?? "姓名待补录";

/** 名单上点一个人：没勾就勾上（排在最后），勾了就取消。 */
export const toggleSelection = (
  selected: readonly ManagedParticipant[],
  person: ManagedParticipant,
): readonly ManagedParticipant[] =>
  selected.some((row) => row.memberId === person.memberId)
    ? selected.filter((row) => row.memberId !== person.memberId)
    : [...selected, person];

/** 他在原项目的岗位：职级标签不算岗位，那时用工种。 */
const defaultPost = (person: ManagedParticipant): string =>
  ["WORKER", "TEAM_LEADER", "PROJECT_ADMIN"].includes(person.projectRoleLabel)
    ? (person.workType ?? "")
    : person.projectRoleLabel;

const common = <T>(values: readonly T[]): T | undefined =>
  values.length > 0 && values.every((value) => value === values[0])
    ? values[0]
    : undefined;

/**
 * 选好人后表单的初值。岗位和职级只填一次、对所有人生效：
 * 大家原来一样就照原来的预填，不一样时岗位留空让负责人填、职级退回工人。
 * 管理人员不填岗位，不参与岗位的比较。原项目职级配置无效的人在这里抛错，不能选。
 */
export const sharedArrangement = (
  people: readonly ManagedParticipant[],
  leaderTeamId: string | undefined,
): { readonly post: string; readonly roles: readonly MemberRoleAssignment[] } => {
  const primary = common(people.map((person) => participantPermissionRole(person))) ?? "WORKER";
  return {
    post:
      common(
        people
          .filter((person) => person.participantType === "WORKER")
          .map(defaultPost),
      ) ?? "",
    roles: [
      {
        roleCode: primary,
        teamId: primary === "TEAM_LEADER" ? (leaderTeamId ?? "") : null,
      },
    ],
  };
};

/** 岗位、职级、班组、进场日期和考勤只填一次，对选中的每个人都一样。 */
export type ReuseArrangement = {
  readonly enteredAt: string;
  readonly post: string;
  readonly requiresAttendance: boolean;
  readonly roles: readonly MemberRoleAssignment[];
  readonly teamId: string | null;
};

/** 一个人的加入资料（复用和向公司申请共用）。表单不完整时抛错，一个都不发。 */
export const arrangedFields = (
  person: ManagedParticipant,
  arrangement: ReuseArrangement,
): Omit<ReusePersonForm, "expectedProfileUpdatedAt" | "expectedSourceUpdatedAt"> => {
  const fields = memberRoleFields(
    arrangement.roles,
    person.participantType === "MANAGER" ? "WORKER" : arrangement.post.trim(),
    arrangement.teamId,
  );
  if (!fields.projectRoleLabel) throw new Error("请填写本项目岗位。");
  return {
    ...fields,
    enteredAt: arrangement.enteredAt,
    participantType: person.participantType,
    requiresAttendance: arrangement.requiresAttendance,
    sourceMemberId: person.memberId,
    sourceProjectId: person.projectId,
  };
};

/** 复用接口一次只收一个人。 */
export const reuseBody = (
  person: ManagedParticipant,
  arrangement: ReuseArrangement,
): ReusePersonForm => ({
  ...arrangedFields(person, arrangement),
  expectedProfileUpdatedAt: person.profileUpdatedAt,
  expectedSourceUpdatedAt: person.updatedAt,
});

export type ReuseResult = {
  readonly memberId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly reason?: string;
};

/** 一个接一个地办，谁失败都记下原因接着办下一个。 */
export const submitEach = async (
  people: readonly ManagedParticipant[],
  send: (person: ManagedParticipant) => Promise<unknown>,
  onProgress?: (count: number) => void,
): Promise<readonly ReuseResult[]> => {
  const results: ReuseResult[] = [];
  for (const person of people) {
    try {
      await send(person);
      results.push({ memberId: person.memberId, name: personName(person), ok: true });
    } catch (failure: unknown) {
      results.push({
        memberId: person.memberId,
        name: personName(person),
        ok: false,
        reason: errorMessage(failure, "加入项目失败"),
      });
    }
    onProgress?.(results.length);
  }
  return results;
};

export const reuseResultSummary = (
  results: readonly { readonly name: string; readonly ok: boolean; readonly reason?: string }[],
): {
  readonly okCount: number;
  readonly failed: readonly { readonly name: string; readonly reason: string }[];
} => ({
  okCount: results.filter((row) => row.ok).length,
  failed: results
    .filter((row) => !row.ok)
    .map((row) => ({ name: row.name, reason: row.reason ?? "加入项目失败" })),
});

/** 有人没成功时，按钮旁边那条提示的开头；后面逐个列出姓名和原因。 */
export const reuseSummaryHeadline = (
  summary: ReturnType<typeof reuseResultSummary>,
  requesting: boolean,
): string =>
  `${
    summary.okCount === 0
      ? `${summary.failed.length} 人都没成功`
      : `${requesting ? `已为 ${summary.okCount} 人提交申请` : `已加入 ${summary.okCount} 人`}；${summary.failed.length} 人没成功`
  }，仍然勾着，改好后可以再提交：`;
