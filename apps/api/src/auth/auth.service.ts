import { companyAdminGrant, membershipGrants, readAdditionalRoles, synchronizeMembershipGrants } from "../management/membership-roles.js";
import { createHash, randomBytes } from "node:crypto";

import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import type { BindingInvitation, ManagerProfile, User, WorkerProfile } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { getHighestRoleCode, type ScopeType, type ScopedRoleAssignment } from "@construction/domain/roles.js";

import { assertAccountProfileComplete, assertIdentityMatches } from "./account-onboarding.js";
import { decryptPersonnelName } from "../management/personnel-name.js";
import { AuthorizationContextService } from "../authorization/authorization-context.service.js";
import { API_ENV } from "../config/env.module.js";
import type { ApiEnv } from "../config/env.js";
import { PrismaService } from "../infrastructure/database/prisma.service.js";
import { platformSupportPhone } from "../system/platform-settings.js";
import { WechatCodeSessionConnector } from "../infrastructure/wechat/wechat-code-session.connector.js";
import { fitsTestAccount, sandboxAccountOpenid, testAccountOpenid, type TestAccountCode } from "./test-accounts.js";
import type { WechatIdentity } from "./wechat-cloud-identity.js";

import type {
  AccessTokenPayload,
  AuthenticatedUser,
  AuthenticatedUserResponse,
  BindByInvitationRequest,
  BindByInvitationResponse,
  LoginResponse,
  MeCompany,
  MeProfileSummary,
  MeResponse,
  RefreshResponse,
  RefreshTokenRequest,
  RequestMetadata,
  WechatLoginRequest
} from "./auth.types.js";

export const hashSensitiveToken = (token: string): string => createHash("sha256").update(token).digest("hex");

const createRefreshToken = (): string => randomBytes(32).toString("base64url");

const getDateAfterSeconds = (now: Date, seconds: number): Date => new Date(now.getTime() + seconds * 1000);

const createUserResponse = (user: User): AuthenticatedUserResponse => ({
  id: user.id,
  isBound: user.isBound,
  openid: user.openid,
  status: user.status
});

const getRequiredWorkerProfileId = (invitation: BindingInvitation): string => {
  if (invitation.workerProfileId === null) {
    throw new BadRequestException({
      invitationId: invitation.id,
      message: "WORKER_INVITATION_WITHOUT_WORKER_PROFILE"
    });
  }

  return invitation.workerProfileId;
};

const getRequiredManagerProfileId = (invitation: BindingInvitation): string => {
  if (invitation.managerProfileId === null) {
    throw new BadRequestException({
      invitationId: invitation.id,
      message: "MANAGER_INVITATION_WITHOUT_MANAGER_PROFILE"
    });
  }

  return invitation.managerProfileId;
};

const getBindableProfile = <T extends WorkerProfile | ManagerProfile>(
  profile: T | null,
  profileId: string
): T => {
  if (profile === null) {
    throw new BadRequestException({
      message: "BINDING_TARGET_PROFILE_NOT_FOUND",
      profileId
    });
  }

  if (profile.userId !== null) {
    throw new ConflictException({
      message: "BINDING_TARGET_PROFILE_ALREADY_BOUND",
      profileId
    });
  }

  return profile;
};

const assertSingleGuardedWrite = (count: number, message: string, context: Record<string, unknown>): void => {
  if (count !== 1) {
    throw new ConflictException({
      ...context,
      message
    });
  }
};

const createProfileSummary = (user: {
  readonly managerProfile: { readonly id: string } | null;
  readonly workerProfile: { readonly id: string } | null;
}): MeProfileSummary => {
  if (user.workerProfile !== null) {
    return { id: user.workerProfile.id, type: "WORKER" };
  }

  if (user.managerProfile !== null) {
    return { id: user.managerProfile.id, type: "MANAGER" };
  }

  return { id: null, type: null };
};

@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WechatCodeSessionConnector) private readonly wechatConnector: WechatCodeSessionConnector,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(AuthorizationContextService) private readonly authorizationContext: AuthorizationContextService
  ) {}

  async loginWithWechatCode(request: WechatLoginRequest, metadata: RequestMetadata): Promise<LoginResponse> {
    return this.loginWithWechatIdentity(await this.wechatConnector.exchangeCode(request.code), metadata);
  }

  /** The login code must have been issued to this openid; otherwise the identity header is not believed. */
  async assertWechatCodeBelongsTo(request: WechatLoginRequest, openid: string): Promise<void> {
    if ((await this.wechatConnector.exchangeCode(request.code)).openid !== openid) {
      throw new UnauthorizedException({ message: "WECHAT_CLOUD_IDENTITY_MISMATCH" });
    }
  }

  /** Sign in an identity WeChat has already vouched for: an exchanged code, or the cloud hosting headers. */
  async loginWithWechatIdentity(wechatSession: WechatIdentity, metadata: RequestMetadata): Promise<LoginResponse> {
    const now = new Date();
    const unionidData = wechatSession.unionid === undefined ? {} : { unionid: wechatSession.unionid };
    const existingUser = await this.prisma.user.findUnique({
      where: {
        openid: wechatSession.openid
      }
    });

    if (existingUser?.status === "DISABLED") {
      throw new ForbiddenException({
        message: "USER_DISABLED",
        supportPhone: await platformSupportPhone(this.prisma),
        userId: existingUser.id
      });
    }

    const user =
      existingUser === null
        ? await this.prisma.user.create({
            data: {
              openid: wechatSession.openid,
              ...unionidData,
              lastLoginAt: now
            }
          })
        : await this.updateActiveLoginUser(existingUser.id, wechatSession.openid, unionidData, now);

    return this.issueSession(user, metadata, now);
  }

  async loginTestAccount(account: TestAccountCode, metadata: RequestMetadata): Promise<LoginResponse> {
    this.assertTestLoginEnabled();
    const user = await this.prisma.user.findUnique({ where: { openid: testAccountOpenid(account) }, include: { managerProfile: true, roles: { include: { role: true } } } });
    if (user === null ||
        !fitsTestAccount(account, user, getHighestRoleCode(user.roles.map((assignment) => ({ roleCode: assignment.role.code })))))
      throw new ConflictException({ message: "TEST_ACCOUNT_NOT_READY" });
    return this.signInTestUser(user, account, metadata);
  }

  /** A free test account (SANDBOX_ACCOUNTS): any level, bound or not; only a disabled account is turned away. */
  async loginSandboxAccount(account: string, metadata: RequestMetadata): Promise<LoginResponse> {
    this.assertTestLoginEnabled();
    const user = await this.prisma.user.findUnique({ where: { openid: sandboxAccountOpenid(account) } });
    if (user === null) throw new ConflictException({ message: "TEST_ACCOUNT_NOT_READY" });
    if (user.status !== "ACTIVE")
      throw new ForbiddenException({ message: "USER_DISABLED", supportPhone: await platformSupportPhone(this.prisma), userId: user.id });
    return this.signInTestUser(user, account, metadata);
  }

  private assertTestLoginEnabled(): void {
    if (this.env.DEPLOYMENT_ENV !== "test" || !this.env.TEST_LOGIN_ENABLED)
      throw new NotFoundException({ message: "TEST_LOGIN_DISABLED" });
  }

  private async signInTestUser(user: User, account: string, metadata: RequestMetadata): Promise<LoginResponse> {
    assertAccountProfileComplete(user);
    await this.prisma.auditLog.create({ data: {
      actorUserId: user.id, action: "TEST_ACCOUNT_LOGIN", entityType: "User", entityId: user.id,
      metadata: { account, ipAddress: metadata.ipAddress },
    } });
    return this.issueSession(user, metadata, new Date());
  }

  private async issueSession(user: User, metadata: RequestMetadata, now: Date): Promise<LoginResponse> {
    const refreshToken = createRefreshToken();
    const refreshTokenExpiresAt = getDateAfterSeconds(now, this.env.AUTH_REFRESH_TOKEN_TTL_SECONDS);
    const session = await this.prisma.userSession.create({
      data: {
        expiresAt: refreshTokenExpiresAt,
        ipAddress: metadata.ipAddress,
        tokenHash: hashSensitiveToken(refreshToken),
        userAgent: metadata.userAgent,
        userId: user.id
      }
    });
    const accessToken = await this.createAccessToken(user, session.id);

    return {
      accessToken,
      accessTokenExpiresAt: getDateAfterSeconds(now, this.env.JWT_ACCESS_TOKEN_TTL_SECONDS).toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
      user: createUserResponse(user)
    };
  }

  private async updateActiveLoginUser(
    userId: string,
    openid: string,
    unionidData: { readonly unionid?: string },
    now: Date
  ): Promise<User> {
    const updateResult = await this.prisma.user.updateMany({
      data: {
        ...unionidData,
        lastLoginAt: now
      },
      where: {
        openid,
        status: "ACTIVE"
      }
    });

    if (updateResult.count !== 1) {
      throw new ForbiddenException({
        message: "USER_DISABLED",
        supportPhone: await platformSupportPhone(this.prisma),
        userId
      });
    }

    const user = await this.prisma.user.findUnique({
      where: {
        id: userId
      }
    });

    if (user === null) {
      throw new UnauthorizedException({
        message: "LOGIN_USER_NOT_FOUND_AFTER_UPDATE",
        userId
      });
    }

    return user;
  }

  async refreshAccessToken(request: RefreshTokenRequest, metadata: RequestMetadata): Promise<RefreshResponse> {
    const now = new Date();
    const session = await this.prisma.userSession.findUnique({
      include: {
        user: true
      },
      where: {
        tokenHash: hashSensitiveToken(request.refreshToken)
      }
    });

    if (session === null || session.revokedAt !== null || session.expiresAt.getTime() <= now.getTime()) {
      throw new UnauthorizedException({
        message: "REFRESH_SESSION_INACTIVE"
      });
    }

    if (session.user.status !== "ACTIVE") {
      throw new UnauthorizedException({
        message: "USER_DISABLED",
        userId: session.userId
      });
    }

    await this.prisma.userSession.update({
      data: {
        lastUsedAt: now
      },
      where: {
        id: session.id
      }
    });

    return {
      accessToken: await this.createAccessToken(session.user, session.id),
      accessTokenExpiresAt: getDateAfterSeconds(now, this.env.JWT_ACCESS_TOKEN_TTL_SECONDS).toISOString(),
      user: createUserResponse(session.user)
    };
  }

  async logout(currentUser: AuthenticatedUser): Promise<{ readonly status: "ok" }> {
    await this.prisma.userSession.update({
      data: {
        revokedAt: new Date()
      },
      where: {
        id: currentUser.sessionId
      }
    });

    return { status: "ok" };
  }

  async bindByInvitation(
    currentUser: AuthenticatedUser,
    request: BindByInvitationRequest
  ): Promise<BindByInvitationResponse> {
    const now = new Date();
    const currentUserRecord = await this.prisma.user.findUnique({
      include: {
        managerProfile: true,
        workerProfile: true
      },
      where: {
        id: currentUser.userId
      }
    });

    if (currentUserRecord === null) {
      throw new UnauthorizedException({
        message: "CURRENT_USER_NOT_FOUND",
        userId: currentUser.userId
      });
    }

    if (currentUserRecord.isBound || currentUserRecord.workerProfile !== null || currentUserRecord.managerProfile !== null) {
      throw new ConflictException({
        message: "CURRENT_USER_ALREADY_BOUND",
        userId: currentUser.userId
      });
    }

    const invitation = await this.prisma.bindingInvitation.findUnique({
      where: {
        codeHash: hashSensitiveToken(request.invitationCode)
      }
    });

    if (invitation === null || invitation.status !== "PENDING" || invitation.expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException({
        message: "BINDING_INVITATION_NOT_AVAILABLE"
      });
    }

    if (invitation.targetType === "WORKER") {
      return this.bindWorkerProfile(currentUserRecord, invitation, now);
    }

    return this.bindManagerProfile(currentUserRecord, invitation, now);
  }

  async getMe(userId: string): Promise<MeResponse> {
    const user = await this.prisma.user.findUnique({
      include: {
        managerProfile: true,
        workerProfile: true
      },
      where: {
        id: userId
      }
    });

    if (user === null) {
      throw new UnauthorizedException({
        message: "CURRENT_USER_NOT_FOUND",
        userId
      });
    }

    const { assignments } = await this.authorizationContext.loadAuthorizationData(userId);

    return {
      companies: await this.companiesOf(assignments),
      profile: createProfileSummary(user),
      roles: {
        assignments: assignments.map((assignment) => ({
          roleCode: assignment.roleCode,
          scope: {
            scopeId: assignment.scope.scopeId,
            scopeType: assignment.scope.scopeType
          }
        })),
        highestRoleCode: getHighestRoleCode(assignments)
      },
      user: {
        id: user.id,
        isBound: user.isBound,
        status: user.status
      }
    };
  }

  /** The companies behind company, project and team roles, so the client can say a company is suspended. */
  private async companiesOf(assignments: readonly ScopedRoleAssignment[]): Promise<readonly MeCompany[]> {
    const ids = (scopeType: ScopeType): string[] =>
      assignments.filter((assignment) => assignment.scope.scopeType === scopeType).map((assignment) => assignment.scope.scopeId);
    const [companyIds, projectIds, teamIds] = [ids("COMPANY"), ids("PROJECT"), ids("TEAM")];
    if (companyIds.length + projectIds.length + teamIds.length === 0) return [];
    return this.prisma.company.findMany({
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, status: true },
      where: {
        OR: [
          { id: { in: companyIds } },
          { projects: { some: { id: { in: projectIds } } } },
          { projects: { some: { teams: { some: { id: { in: teamIds } } } } } }
        ]
      }
    });
  }

  private async bindWorkerProfile(
    user: User,
    invitation: BindingInvitation,
    now: Date
  ): Promise<BindByInvitationResponse> {
    const userId: string = user.id;
    assertAccountProfileComplete(user);
    const workerProfileId = getRequiredWorkerProfileId(invitation);
    const profile = getBindableProfile(
      await this.prisma.workerProfile.findUnique({
        where: {
          id: workerProfileId
        }
      }),
      workerProfileId
    );
    assertIdentityMatches(
      { realName: decryptPersonnelName(user.encryptedRealName!, this.env.PERSONNEL_ENCRYPTION_KEY), phone: user.phone! },
      { realName: decryptPersonnelName(profile.encryptedName, this.env.PERSONNEL_ENCRYPTION_KEY), phone: profile.phone },
    );

    return this.prisma.$transaction(async (transaction): Promise<BindByInvitationResponse> => {
      const invitationUpdate = await transaction.bindingInvitation.updateMany({
        data: {
          acceptedByUserId: userId,
          status: "ACCEPTED",
          usedAt: now
        },
        where: {
          acceptedByUserId: null,
          expiresAt: {
            gt: now
          },
          id: invitation.id,
          status: "PENDING",
          usedAt: null
        }
      });
      assertSingleGuardedWrite(invitationUpdate.count, "BINDING_INVITATION_NOT_AVAILABLE", {
        invitationId: invitation.id
      });

      const profileUpdate = await transaction.workerProfile.updateMany({
        data: {
          userId
        },
        where: {
          id: workerProfileId,
          encryptedName: profile.encryptedName,
          phone: profile.phone,
          userId: null
        }
      });
      assertSingleGuardedWrite(profileUpdate.count, "BINDING_TARGET_PROFILE_ALREADY_BOUND", {
        profileId: workerProfileId
      });

      const userUpdate = await transaction.user.updateMany({
        data: {
          isBound: true
        },
        where: {
          id: userId,
          encryptedRealName: user.encryptedRealName,
          phone: user.phone,
          isBound: false
        }
      });
      assertSingleGuardedWrite(userUpdate.count, "CURRENT_USER_ALREADY_BOUND", {
        userId
      });

      await this.grantWorkerMembershipRoles(transaction, userId, workerProfileId);

      await transaction.auditLog.create({
        data: {
          action: "auth.bind.worker",
          actorUserId: userId,
          entityId: workerProfileId,
          entityType: "worker_profile",
          metadata: {
            invitationId: invitation.id
          }
        }
      });

      return {
        profileId: workerProfileId,
        targetType: "WORKER"
      };
    });
  }

  private async bindManagerProfile(
    user: User,
    invitation: BindingInvitation,
    now: Date
  ): Promise<BindByInvitationResponse> {
    const userId: string = user.id;
    assertAccountProfileComplete(user);
    const managerProfileId = getRequiredManagerProfileId(invitation);
    const profile = getBindableProfile(
      await this.prisma.managerProfile.findUnique({
        where: {
          id: managerProfileId
        }
      }),
      managerProfileId
    );
    assertIdentityMatches(
      { realName: decryptPersonnelName(user.encryptedRealName!, this.env.PERSONNEL_ENCRYPTION_KEY), phone: user.phone! },
      { realName: profile.name, phone: profile.phone },
    );

    return this.prisma.$transaction(async (transaction): Promise<BindByInvitationResponse> => {
      const invitationUpdate = await transaction.bindingInvitation.updateMany({
        data: {
          acceptedByUserId: userId,
          status: "ACCEPTED",
          usedAt: now
        },
        where: {
          acceptedByUserId: null,
          expiresAt: {
            gt: now
          },
          id: invitation.id,
          status: "PENDING",
          usedAt: null
        }
      });
      assertSingleGuardedWrite(invitationUpdate.count, "BINDING_INVITATION_NOT_AVAILABLE", {
        invitationId: invitation.id
      });

      const profileUpdate = await transaction.managerProfile.updateMany({
        data: {
          userId
        },
        where: {
          id: managerProfileId,
          name: profile.name,
          phone: profile.phone,
          userId: null
        }
      });
      assertSingleGuardedWrite(profileUpdate.count, "BINDING_TARGET_PROFILE_ALREADY_BOUND", {
        profileId: managerProfileId
      });

      const userUpdate = await transaction.user.updateMany({
        data: {
          isBound: true
        },
        where: {
          id: userId,
          encryptedRealName: user.encryptedRealName,
          phone: user.phone,
          isBound: false
        }
      });
      assertSingleGuardedWrite(userUpdate.count, "CURRENT_USER_ALREADY_BOUND", {
        userId
      });

      await this.grantManagerMembershipRoles(transaction, userId, managerProfileId);

      await transaction.auditLog.create({
        data: {
          action: "auth.bind.manager",
          actorUserId: userId,
          entityId: managerProfileId,
          entityType: "manager_profile",
          metadata: {
            invitationId: invitation.id
          }
        }
      });

      return {
        profileId: managerProfileId,
        targetType: "MANAGER"
      };
    });
  }

  private async grantWorkerMembershipRoles(transaction: Prisma.TransactionClient, userId: string, workerProfileId: string): Promise<void> {
    const memberships = await transaction.projectWorkerMember.findMany({ where: { status: "ACTIVE", workerId: workerProfileId }, include: { additionalRoles: true } });
    for (const member of memberships) await synchronizeMembershipGrants(transaction, userId, [], membershipGrants(member.projectId, member.projectRoleLabel, member.teamId, readAdditionalRoles(member.additionalRoles)));
  }

  private async grantManagerMembershipRoles(transaction: Prisma.TransactionClient, userId: string, managerProfileId: string): Promise<void> {
    const memberships = await transaction.projectManagerMember.findMany({ where: { status: "ACTIVE", managerId: managerProfileId }, include: { additionalRoles: true } });
    for (const member of memberships) await synchronizeMembershipGrants(transaction, userId, [], membershipGrants(member.projectId, member.roleCode, member.teamScopeId, readAdditionalRoles(member.additionalRoles)));
    // Company administrator appointments made before binding (system admin phase 1).
    const appointments = await transaction.companyManagerMember.findMany({ where: { managerProfileId, status: "ACTIVE" } });
    if (appointments.length > 0) await synchronizeMembershipGrants(transaction, userId, [], appointments.map((row) => companyAdminGrant(row.companyId)));
  }

  private async createAccessToken(user: User, sessionId: string): Promise<string> {
    const payload: AccessTokenPayload = {
      sid: sessionId,
      sub: user.id,
      sv: user.sessionVersion
    };

    return this.jwtService.signAsync(payload, {
      expiresIn: this.env.JWT_ACCESS_TOKEN_TTL_SECONDS,
      secret: this.env.JWT_ACCESS_TOKEN_SECRET
    });
  }
}
