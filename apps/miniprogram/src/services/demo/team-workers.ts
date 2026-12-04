import type { NewTeamWorker } from "@construction/domain";

import { ApiError } from "../apiClient";
import { API_ERROR_MESSAGES } from "../error-messages";
import type { ManagedParticipant } from "../management.types";
import {
  invalidWorkerFields,
  type AddWorkerFields,
} from "../team-worker-form";
import { demoId, type DemoInvitation, type DemoState } from "./state";

const FIELDS: readonly string[] = ["displayName", "phone", "workType"];

/**
 * 演示版的班组长“添加工人”：和服务端一样只收姓名、手机号、工种，
 * 建一个本班组的普通工人（在场、参与考勤、从现在进场），再生成 7 天有效的档案邀请码。
 * 能不能操作这个班组由 assertDemoScope 先管。
 */
export const demoAddTeamWorker = (
  state: DemoState,
  teamId: string,
  body: unknown,
): { readonly state: DemoState; readonly data: NewTeamWorker } => {
  const team = state.teams.find((row) => row.id === teamId);
  const project = state.projects.find((row) => row.id === team?.projectId);
  if (!team || !project) throw new ApiError(404, "班组不存在。", {});
  if (team.status !== "ACTIVE" || project.status !== "ACTIVE")
    throw new ApiError(400, "班组或项目已停用，暂不能安排工作。", {});
  const input = (body ?? {}) as Readonly<Record<string, unknown>>;
  const fields: AddWorkerFields = {
    displayName: typeof input.displayName === "string" ? input.displayName : "",
    phone: typeof input.phone === "string" ? input.phone : "",
    workType: typeof input.workType === "string" ? input.workType : "",
  };
  if (
    Object.keys(input).some((key) => !FIELDS.includes(key)) ||
    invalidWorkerFields(fields).length > 0
  )
    throw new ApiError(400, "请填写姓名、11 位手机号和工种。", {});
  const phone = fields.phone.trim();
  if (state.people.some((row) => row.projectId === project.id && row.phone === phone))
    throw new ApiError(409, API_ERROR_MESSAGES.PROJECT_MEMBER_PHONE_ALREADY_EXISTS, {
      message: "PROJECT_MEMBER_PHONE_ALREADY_EXISTS",
      projectId: project.id,
    });
  const now = new Date().toISOString();
  const workType = fields.workType.trim();
  const person: ManagedParticipant = {
    additionalRoles: [],
    displayName: fields.displayName.trim(),
    enteredAt: now,
    exitedAt: null,
    memberId: demoId("member"),
    nameStatus: "AVAILABLE",
    participantType: "WORKER",
    phone,
    profileId: demoId("profile"),
    profileUpdatedAt: now,
    projectId: project.id,
    projectRoleLabel: workType,
    requiresAttendance: true,
    status: "ACTIVE",
    teamId,
    teamName: team.name,
    updatedAt: now,
    workType,
  };
  const invitation: DemoInvitation = {
    acceptedByUserId: null,
    code: demoId("HB").toUpperCase(),
    createdAt: now,
    expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
    id: demoId("invite"),
    profileId: person.profileId,
    projectId: project.id,
    status: "PENDING",
    targetType: "WORKER",
  };
  return {
    state: {
      ...state,
      invitations: [...state.invitations, invitation],
      memberHistories: [
        ...(state.memberHistories ?? []),
        { recordedAt: now, person },
      ],
      people: [...state.people, person],
    },
    data: {
      invitation: { code: invitation.code, expiresAt: invitation.expiresAt },
      memberId: person.memberId,
      profileId: person.profileId,
    },
  };
};
