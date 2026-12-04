import type { RegistrationState } from "./registration-state.js";
import type {
  MemberStatusValue,
  ParticipantTypeValue,
  ProjectStatusValue,
} from "./management.types.js";

/** One project of the company and who administers it now (active PROJECT_ADMIN members). */
export type ProjectAdminsResponse = {
  readonly projects: readonly {
    readonly admins: readonly {
      readonly displayName: string | null;
      readonly isBound: boolean;
      readonly memberId: string;
      readonly participantType: ParticipantTypeValue;
      readonly phone: string;
      readonly profileId: string;
    }[];
    readonly name: string;
    readonly projectId: string;
    readonly status: ProjectStatusValue;
  }[];
};

/**
 * One person's posts in this company's projects (never other companies'). An active
 * company administrator in no project comes back with no memberships (2026-12-04).
 */
export type CompanyPersonResponse = {
  /** Holds an active company administrator appointment (CompanyManagerMember) here. */
  readonly companyAdmin: boolean;
  readonly displayName: string | null;
  readonly isBound: boolean;
  readonly memberships: readonly {
    readonly enteredAt: string;
    readonly exitedAt: string | null;
    /** Current project evaluation, if any. */
    readonly evaluationScore: number | null;
    /** Entries, exits and team moves in this project, newest first. */
    readonly history: readonly {
      /** The membership's entry and exit as they stood in this version. */
      readonly enteredAt: string;
      readonly exitedAt: string | null;
      readonly recordedAt: string;
      readonly status: MemberStatusValue;
      readonly teamName: string | null;
      readonly projectRoleLabel: string;
    }[];
    readonly memberId: string;
    readonly projectId: string;
    readonly projectName: string;
    readonly projectRoleLabel: string;
    readonly projectStatus: ProjectStatusValue;
    /** Every role this membership grants: primary plus additional. */
    readonly roles: readonly {
      readonly roleCode: "PROJECT_ADMIN" | "TEAM_LEADER" | "WORKER";
      readonly teamId: string | null;
      readonly teamName: string | null;
    }[];
    readonly status: MemberStatusValue;
    readonly teamId: string | null;
    readonly teamName: string | null;
    readonly updatedAt: string;
  }[];
  readonly participantType: ParticipantTypeValue;
  readonly phone: string;
  readonly profileId: string;
};

export type OffboardRequest = {
  /** First day without the posts (Asia/Shanghai). */
  readonly effectiveDate: string;
  /** REVOKE_ADMIN keeps the person in every project as a plain member; EXIT_ALL exits them. */
  readonly mode: "EXIT_ALL" | "REVOKE_ADMIN";
};

export type CompanyPeoplePageQuery = {
  readonly faceStatus: "APPROVED" | "NONE" | "PENDING" | "REJECTED" | null;
  readonly page: number;
  readonly pageSize: number;
  readonly participantType: ParticipantTypeValue | null;
  readonly permissionRole: "PROJECT_ADMIN" | "TEAM_LEADER" | "WORKER" | null;
  readonly projectId: string | null;
  readonly registrationStatus: RegistrationState | null;
  readonly search: string;
  readonly status: MemberStatusValue | null;
};

/**
 * One person per row (Q8): their posts in this company and the profile checks. Active
 * company administrators are rows too, also when they are in no project (2026-12-04).
 */
export type CompanyPeoplePageResponse = {
  readonly items: readonly {
    /** Holds an active company administrator appointment here; workers never do. */
    readonly companyAdmin: boolean;
    readonly displayName: string | null;
    /** Latest baseline photo: NONE when never submitted. */
    readonly faceStatus: "APPROVED" | "NONE" | "PENDING" | "REJECTED";
    readonly participantType: ParticipantTypeValue;
    readonly phone: string;
    readonly profileId: string;
    /** Memberships that are not exited. */
    readonly projectCount: number;
    readonly projects: readonly {
      readonly memberId: string;
      readonly projectId: string;
      readonly projectName: string;
      readonly roleLabel: string;
      readonly status: MemberStatusValue;
      readonly teamName: string | null;
    }[];
    /** Workers only: 用工登记 state; NOT_SUBMITTED when never filled in. */
    readonly registrationStatus: RegistrationState | null;
  }[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
};
