import { Inject, Injectable } from "@nestjs/common";
import type { NewTeamWorker, TeamWorkerInput } from "@construction/domain";

import { BindingsService } from "../bindings/bindings.service.js";
import { PrismaService } from "../infrastructure/database/prisma.service.js";
import { ParticipantsService } from "../management/participants.service.js";
import { requireActiveTeam } from "./team-work.service.js";

/**
 * A team leader adds a regular worker to the team they lead (trial feedback 2026-12-04):
 * the same profile, phone check, audit and invitation code as a project admin's 添加成员,
 * but always a plain worker in this team, on site from now, with attendance. Verifying
 * the paperwork and the face baseline stays with the project admin.
 */
@Injectable()
export class TeamWorkersService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(ParticipantsService)
    private readonly participants: ParticipantsService,
    @Inject(BindingsService) private readonly bindings: BindingsService,
  ) {}

  /** PermissionsGuard has already checked team.work.manage over this team. */
  async add(
    teamId: string,
    actorUserId: string,
    input: TeamWorkerInput,
  ): Promise<NewTeamWorker> {
    return this.db.$transaction(async (tx): Promise<NewTeamWorker> => {
      const team = await requireActiveTeam(tx, teamId);
      const { memberId, profileId } =
        await this.participants.insertParticipant(
          tx,
          team.projectId,
          actorUserId,
          {
            additionalRoles: [],
            displayName: input.displayName,
            enteredAt: new Date().toISOString(),
            exitedAt: null,
            expectedProfileUpdatedAt: null,
            expectedUpdatedAt: null,
            participantType: "WORKER",
            phone: input.phone,
            // A plain worker's project post is the work type, as 添加成员 does.
            projectRoleLabel: input.workType,
            requiresAttendance: true,
            status: "ACTIVE",
            teamId,
            workType: input.workType,
          },
        );
      const invitation = await this.bindings.createWorkerInvitationInTransaction(
        tx,
        team.projectId,
        actorUserId,
        profileId,
      );
      return {
        invitation: {
          code: invitation.code,
          expiresAt: invitation.expiresAt,
        },
        memberId,
        profileId,
      };
    });
  }
}
