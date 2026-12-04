import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type {
  BindingInvitation,
  ManagerProfile,
  Prisma,
  Project,
  ProjectManagerMember,
  ProjectWorkerMember,
  WorkerProfile
} from "@prisma/client";

import { PrismaService } from "../infrastructure/database/prisma.service.js";

import { issueInvitationCode } from "./invitation-code.js";

import type {
  BindingInvitationResponse,
  CreateBindingInvitationRequest
} from "./bindings.types.js";

type WorkerMemberWithProfile = ProjectWorkerMember & {
  readonly worker: WorkerProfile;
};

type ManagerMemberWithProfile = ProjectManagerMember & {
  readonly manager: ManagerProfile;
};

type BindingTarget = {
  readonly managerProfileId: string | null;
  readonly profileId: string;
  readonly targetType: "MANAGER" | "WORKER";
  readonly workerProfileId: string | null;
};

const createBindingInvitationResponse = (
  projectId: string,
  code: string,
  invitation: BindingInvitation,
  profileId: string
): BindingInvitationResponse => ({
  code,
  expiresAt: invitation.expiresAt.toISOString(),
  id: invitation.id,
  profileId,
  projectId,
  targetType: invitation.targetType
});

const assertActiveMember = (status: string, profileId: string, projectId: string): void => {
  if (status !== "ACTIVE") {
    throw new BadRequestException({
      message: "BINDING_TARGET_MEMBER_NOT_ACTIVE",
      profileId,
      projectId,
      status
    });
  }
};

const assertUnboundProfile = (userId: string | null, profileId: string): void => {
  if (userId !== null) {
    throw new ConflictException({
      message: "BINDING_TARGET_PROFILE_ALREADY_BOUND",
      profileId
    });
  }
};

@Injectable()
export class BindingsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async createProjectInvitation(
    projectId: string,
    actorUserId: string,
    request: CreateBindingInvitationRequest
  ): Promise<BindingInvitationResponse> {
    await this.getProjectOrThrow(projectId);
    const target =
      request.targetType === "WORKER"
        ? await this.getWorkerBindingTarget(this.prisma, projectId, request.profileId)
        : await this.getManagerBindingTarget(projectId, request.profileId);

    return this.prisma.$transaction(
      (transaction): Promise<BindingInvitationResponse> =>
        this.insertInvitation(transaction, projectId, actorUserId, target)
    );
  }

  /**
   * The same worker invitation inside the caller's transaction, so a profile created in
   * that transaction (a team leader adding a worker) gets its code or is rolled back with it.
   */
  async createWorkerInvitationInTransaction(
    transaction: Prisma.TransactionClient,
    projectId: string,
    actorUserId: string,
    profileId: string
  ): Promise<BindingInvitationResponse> {
    const target = await this.getWorkerBindingTarget(transaction, projectId, profileId);

    return this.insertInvitation(transaction, projectId, actorUserId, target);
  }

  private async insertInvitation(
    transaction: Prisma.TransactionClient,
    projectId: string,
    actorUserId: string,
    target: BindingTarget
  ): Promise<BindingInvitationResponse> {
    const { code, codeHash, expiresAt } = issueInvitationCode(new Date());
    const invitation = await transaction.bindingInvitation.create({
      data: {
        acceptedByUserId: null,
        codeHash,
        createdByUserId: actorUserId,
        expiresAt,
        managerProfileId: target.managerProfileId,
        status: "PENDING",
        targetType: target.targetType,
        usedAt: null,
        workerProfileId: target.workerProfileId
      }
    });

    await transaction.auditLog.create({
      data: {
        action: "binding.invitation.create",
        actorUserId,
        entityId: invitation.id,
        entityType: "binding_invitation",
        metadata: {
          profileId: target.profileId,
          projectId,
          targetType: target.targetType
        }
      }
    });

    return createBindingInvitationResponse(projectId, code, invitation, target.profileId);
  }

  private async getProjectOrThrow(projectId: string): Promise<Project> {
    const project = await this.prisma.project.findUnique({
      where: {
        id: projectId
      }
    });

    if (project === null) {
      throw new NotFoundException({
        message: "PROJECT_NOT_FOUND",
        projectId
      });
    }

    return project;
  }

  private async getWorkerBindingTarget(
    client: Prisma.TransactionClient,
    projectId: string,
    profileId: string
  ): Promise<BindingTarget> {
    const member = await client.projectWorkerMember.findUnique({
      include: {
        worker: true
      },
      where: {
        projectId_workerId: {
          projectId,
          workerId: profileId
        }
      }
    });

    if (member === null) {
      throw new NotFoundException({
        message: "BINDING_TARGET_PROJECT_WORKER_NOT_FOUND",
        profileId,
        projectId
      });
    }

    return this.createWorkerBindingTarget(member);
  }

  private createWorkerBindingTarget(member: WorkerMemberWithProfile): BindingTarget {
    assertActiveMember(member.status, member.workerId, member.projectId);
    assertUnboundProfile(member.worker.userId, member.workerId);

    return {
      managerProfileId: null,
      profileId: member.workerId,
      targetType: "WORKER",
      workerProfileId: member.workerId
    };
  }

  private async getManagerBindingTarget(projectId: string, profileId: string): Promise<BindingTarget> {
    const member = await this.prisma.projectManagerMember.findUnique({
      include: {
        manager: true
      },
      where: {
        projectId_managerId: {
          managerId: profileId,
          projectId
        }
      }
    });

    if (member === null) {
      throw new NotFoundException({
        message: "BINDING_TARGET_PROJECT_MANAGER_NOT_FOUND",
        profileId,
        projectId
      });
    }

    return this.createManagerBindingTarget(member);
  }

  private createManagerBindingTarget(member: ManagerMemberWithProfile): BindingTarget {
    assertActiveMember(member.status, member.managerId, member.projectId);
    assertUnboundProfile(member.manager.userId, member.managerId);

    return {
      managerProfileId: member.managerId,
      profileId: member.managerId,
      targetType: "MANAGER",
      workerProfileId: null
    };
  }
}
