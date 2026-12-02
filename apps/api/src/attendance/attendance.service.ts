import { WorktimeService } from "../worktime/worktime.service.js";
import { assertNoOpenOvertime, loadOvertimeEvidence, resolveOvertimePunch, resolveOvertimeThreshold } from "./overtime-attendance.js";
import { classifyWorktime, resolveWorktimeRule, scheduledWorkIntervals, overtimePointCode, overtimeWorkIntervals, parseOvertimePoint, parseTaskPoint, taskPointCode } from "@construction/domain";
import { assertNoOpenTask, applyTaskPunch, ownTaskAssignment, recalculateTaskResult, resolveTaskPunch, workerClockLock } from "./task-attendance.js";
import type {
  AttendanceSafetyNotice,
  AttendanceSafetyReceipt,
  ConfirmAttendanceSafety,
} from "@construction/domain";
import {
  AttendanceSafetyService,
  type AttendanceSafetyContext,
} from "./attendance-safety.service.js";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  AttendanceRecord,
  AttendanceResult,
  MakeupRequest,
  ManagerProfile,
  Project,
  ProjectManagerMember,
  ProjectWorkerMember,
  Schedule,
  Shift,
  ShiftSegment,
  WorkerProfile,
} from "@prisma/client";
import type { Prisma } from "@prisma/client";
import {
  summarizeScheduledAttendance,
  type ScheduledAttendancePoint,
  type AttendancePointCode,
  type AttendanceRecordInput,
} from "@construction/domain/attendance.js";

import {
  loadPlanningData,
  resolveAttendancePlan,
  roleLevelForMember,
  type PlanPerson,
  type EffectivePlan,
} from "./attendance-plans.js";
import {
  attendanceLockKey,
  memberStateOn,
  isAttendanceMemberOn,
  workerRole,
  type MemberState,
} from "./member-history.js";
import { UploadsService } from "../uploads/uploads.service.js";
import { API_ENV } from "../config/env.module.js";
import type { ApiEnv } from "../config/env.js";
import { FaceService } from "../face/face.service.js";
import type { UploadedMultipartFile } from "../uploads/uploads.types.js";
import type {
  FaceSessionContext,
  IssuedFaceSession,
  IssuedVideoFaceSession,
  CompletedFaceSession,
} from "../face/face.types.js";
import {
  deriveFacePassed,
  FACE_VERIFICATION_CONNECTOR,
  type FaceVerificationConnector,
} from "../infrastructure/face/face-verification.types.js";
import { PrismaService } from "../infrastructure/database/prisma.service.js";

import type {
  AttendanceRecordResponse,
  AttendancePosition,
  FaceVerificationStartRequest,
  AttendanceRecordStatusValue,
  AttendanceResultResponse,
  AttendanceTodayGeofence,
  AttendanceTodayResponse,
  ConfigureDefaultScheduleRequest,
  ConfigureDefaultShiftRequest,
  DefaultShiftResponse,
  DefaultScheduleResponse,
  DefaultAttendanceConfiguration,
  IsoWeekdayValue,
  ProfileOwnerTypeValue,
  ScheduleOwnerTypeValue,
  ShiftSegmentResponse,
  SubmitAttendanceRecordRequest,
  SubmitAttendanceRecordResponse,
} from "./attendance.types.js";

type ShiftWithSegments = Shift & {
  readonly segments: readonly ShiftSegment[];
};

type ProjectScheduleWithShift = Schedule & {
  readonly shift: ShiftWithSegments;
};

type WorkerProfileWithMemberships = WorkerProfile & {
  readonly projectMemberships: readonly ProjectWorkerMember[];
};

type ManagerProfileWithMemberships = ManagerProfile & {
  readonly projectMemberships: readonly ProjectManagerMember[];
};

type AttendanceParticipant = PlanPerson &
  MemberState & {
    readonly memberId: string;
    readonly participantId: string;
    readonly participantType: ProfileOwnerTypeValue;
  };

type GeofenceDecision = {
  readonly distanceM: number;
  readonly isInside: boolean;
};

const earthRadiusM = 6_371_000;
const maxStoredGeofenceDistanceM = 999_999.99;
const projectScheduleOwnerType: ScheduleOwnerTypeValue = "PROJECT";
const isoWeekdays: readonly IsoWeekdayValue[] = [1, 2, 3, 4, 5, 6, 7];
const chinaDateFormatter = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "Asia/Shanghai",
  year: "numeric",
});

const dateOnlyToDate = (value: string): Date =>
  new Date(`${value}T00:00:00.000Z`);

const toDateOnly = (value: Date): string => value.toISOString().slice(0, 10);

const createWorkdayMask = (workdays: readonly IsoWeekdayValue[]): number =>
  workdays.reduce(
    (mask: number, weekday: IsoWeekdayValue): number =>
      mask | (1 << (weekday - 1)),
    0,
  );

const expandWorkdayMask = (workdayMask: number): readonly IsoWeekdayValue[] =>
  isoWeekdays.filter(
    (weekday: IsoWeekdayValue): boolean =>
      (workdayMask & (1 << (weekday - 1))) !== 0,
  );

const getChinaDateOnly = (value: Date): string => {
  const parts = chinaDateFormatter.formatToParts(value);
  const partValues = new Map<string, string>(
    parts.map((part: Intl.DateTimeFormatPart): readonly [string, string] => [
      part.type,
      part.value,
    ]),
  );
  const year = partValues.get("year");
  const month = partValues.get("month");
  const day = partValues.get("day");

  if (year === undefined || month === undefined || day === undefined) {
    throw new Error(
      JSON.stringify({
        message: "Failed to format China date from occurredAt",
        occurredAt: value.toISOString(),
      }),
    );
  }

  return `${year}-${month}-${day}`;
};

const toRadians = (value: number): number => (value * Math.PI) / 180;

const calculateDistanceMeters = (
  fromLatitude: number,
  fromLongitude: number,
  toLatitude: number,
  toLongitude: number,
): number => {
  const latitudeDelta = toRadians(toLatitude - fromLatitude);
  const longitudeDelta = toRadians(toLongitude - fromLongitude);
  const fromLatitudeRadians = toRadians(fromLatitude);
  const toLatitudeRadians = toRadians(toLatitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(fromLatitudeRadians) *
      Math.cos(toLatitudeRadians) *
      Math.sin(longitudeDelta / 2) ** 2;

  return (
    2 *
    earthRadiusM *
    Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
  );
};

const formatMeters = (value: number): string => value.toFixed(2);

const toSortedSegments = (
  segments: readonly ShiftSegment[],
): readonly ShiftSegment[] =>
  [...segments].sort(
    (left: ShiftSegment, right: ShiftSegment): number =>
      left.sequence - right.sequence,
  );

const createShiftSegmentResponse = (
  segment: ShiftSegment,
): ShiftSegmentResponse => ({
  earlyGraceMins: segment.earlyGraceMins,
  endTime: segment.endTime,
  id: segment.id,
  lateGraceMins: segment.lateGraceMins,
  sequence: segment.sequence as 1 | 2,
  shiftId: segment.shiftId,
  startTime: segment.startTime,
});

const createDefaultShiftResponse = (
  shift: Shift,
  segments: readonly ShiftSegment[],
): DefaultShiftResponse => {
  const sortedSegments = toSortedSegments(segments);

  if (
    sortedSegments.length !== 2 ||
    sortedSegments[0]?.sequence !== 1 ||
    sortedSegments[1]?.sequence !== 2
  ) {
    throw new BadRequestException({
      message: "DEFAULT_SHIFT_REQUIRES_TWO_ORDERED_SEGMENTS",
      shiftId: shift.id,
    });
  }

  return {
    id: shift.id,
    isDefault: shift.isDefault,
    name: shift.name,
    projectId: shift.projectId,
    segments: [
      createShiftSegmentResponse(sortedSegments[0]),
      createShiftSegmentResponse(sortedSegments[1]),
    ],
  };
};

const createDefaultScheduleResponse = (
  schedule: Schedule,
): DefaultScheduleResponse => ({
  endsOn: schedule.endsOn === null ? null : toDateOnly(schedule.endsOn),
  id: schedule.id,
  ownerId: schedule.ownerId,
  ownerType: schedule.ownerType as ScheduleOwnerTypeValue,
  shiftId: schedule.shiftId,
  startsOn: toDateOnly(schedule.startsOn),
  workdays: expandWorkdayMask(schedule.workdayMask),
});

export const createAttendanceRecordResponse = (
  record: AttendanceRecord,
): AttendanceRecordResponse => ({
  abnormalReason: record.abnormalReason,
  attendanceDate: toDateOnly(record.attendanceDate),
  facePassed: record.facePassed,
  faceScore: record.faceScore === null ? null : String(record.faceScore),
  geofenceDistanceM:
    record.geofenceDistanceM === null ? null : String(record.geofenceDistanceM),
  id: record.id,
  latitude: String(record.latitude),
  locationAccuracyM:
    record.locationAccuracyM === null ? null : String(record.locationAccuracyM),
  longitude: String(record.longitude),
  occurredAt: record.occurredAt.toISOString(),
  participantId: record.participantId,
  participantType: record.participantType,
  pointCode: record.pointCode,
  pointLabel: record.pointLabel,
  projectId: record.projectId,
  selfieHash: record.selfieHash,
  selfieObjectKey: record.selfieObjectKey,
  sitePhotoHash: record.sitePhotoHash,
  sitePhotoObjectKey: record.sitePhotoObjectKey,
  status: record.status as AttendanceRecordStatusValue,
});

const createAttendanceResultResponse = (
  result: AttendanceResult,
): AttendanceResultResponse => ({
  attendanceDate: toDateOnly(result.attendanceDate),
  isAbsent: result.isAbsent,
  isEarlyLeave: result.isEarlyLeave,
  isLate: result.isLate,
  isMissingPunch: result.isMissingPunch,
  participantId: result.participantId,
  participantType: result.participantType,
  projectId: result.projectId,
  workedMinutes: result.workedMinutes,
});

const toAttendanceRecordInput = (
  record: AttendanceRecord,
): AttendanceRecordInput => ({
  id: record.id,
  isValid: record.status === "VALID",
  occurredAt: new Date(record.occurredAt.getTime()),
  pointCode: record.pointCode,
  source: record.source,
});

const toMakeupRecordInput = (
  request: MakeupRequest,
): AttendanceRecordInput => ({
  id: request.id,
  isValid: true,
  occurredAt: new Date(request.requestedOccurredAt.getTime()),
  pointCode: request.pointCode,
  source: "MAKEUP",
});

const getValidWorkerMember = (
  profile: WorkerProfileWithMemberships,
  projectId: string,
): AttendanceParticipant | null => {
  const member = profile.projectMemberships[0];

  if (member === undefined) {
    return null;
  }

  return {
    memberId: member.id,
    taskAttendanceOnly: member.taskAttendanceOnly,
    participantId: profile.id,
    participantType: "WORKER",
    teamId: member.teamId,
    roleLevel: roleLevelForMember(workerRole(member.projectRoleLabel)),
    userId: profile.userId,
    status: member.status,
    requiresAttendance: member.requiresAttendance,
    enteredAt: member.enteredAt,
    exitedAt: member.exitedAt,
    roleCode: workerRole(member.projectRoleLabel),
    projectRoleLabel: member.projectRoleLabel,
  };
};

const getValidManagerMember = (
  profile: ManagerProfileWithMemberships,
  projectId: string,
): AttendanceParticipant | null => {
  const member = profile.projectMemberships[0];

  if (member === undefined) {
    return null;
  }

  return {
    memberId: member.id,
    participantId: profile.id,
    participantType: "MANAGER",
    teamId: member.teamScopeId,
    roleLevel: roleLevelForMember(member.roleCode),
    userId: profile.userId,
    status: member.status,
    requiresAttendance: member.requiresAttendance,
    enteredAt: member.enteredAt,
    exitedAt: member.exitedAt,
    roleCode: member.roleCode,
    projectRoleLabel: member.roleCode,
  };
};

@Injectable()
export class AttendanceService {
  constructor(
    @Inject(WorktimeService) private readonly worktime: WorktimeService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FACE_VERIFICATION_CONNECTOR)
    private readonly faceConnector: FaceVerificationConnector,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(FaceService) private readonly faces: FaceService,
    @Inject(UploadsService) private readonly uploads: UploadsService,
    @Inject(AttendanceSafetyService)
    private readonly safety: AttendanceSafetyService,
  ) {}

  private safetyContext(
    projectId: string,
    userId: string,
    participant: AttendanceParticipant,
    attendanceDate: string,
    pointCode: string,
  ): AttendanceSafetyContext {
    return {
      projectId,
      userId,
      memberId: participant.memberId,
      teamId: participant.teamId,
      participantType: participant.participantType,
      participantId: participant.participantId,
      attendanceDate,
      pointCode,
    };
  }

  async getSafetyNotice(
    projectId: string,
    userId: string,
    pointCode: string,
  ): Promise<AttendanceSafetyNotice> {
    const context = await this.nativeFaceContext(projectId, userId, pointCode);
    const participant = await this.resolveAttendanceParticipant(
      userId,
      projectId,
    );
    return this.safety.notice(
      this.prisma,
      this.safetyContext(
        projectId,
        userId,
        participant,
        context.attendanceDate,
        pointCode,
      ),
    );
  }

  async confirmSafety(
    projectId: string,
    userId: string,
    input: ConfirmAttendanceSafety,
  ): Promise<AttendanceSafetyReceipt> {
    const context = await this.nativeFaceContext(
      projectId,
      userId,
      input.pointCode,
    );
    const participant = await this.resolveAttendanceParticipant(
      userId,
      projectId,
    );
    return this.safety.confirm(
      this.safetyContext(
        projectId,
        userId,
        participant,
        context.attendanceDate,
        input.pointCode,
      ),
      input,
    );
  }

  async createNativeFaceSession(
    projectId: string,
    userId: string,
    request: FaceVerificationStartRequest,
  ): Promise<IssuedFaceSession> {
    return this.faces.startSession(
      await this.faceStartContext(projectId, userId, request),
    );
  }

  async completeNativeFaceSession(
    projectId: string,
    userId: string,
    pointCode: AttendancePointCode,
    sessionId: string,
  ): Promise<CompletedFaceSession> {
    return this.faces.completeSession(
      await this.nativeFaceContext(projectId, userId, pointCode),
      sessionId,
    );
  }

  async createVideoFaceSession(
    projectId: string,
    userId: string,
    request: FaceVerificationStartRequest,
  ): Promise<IssuedVideoFaceSession> {
    return this.faces.startVideoSession(
      await this.faceStartContext(projectId, userId, request),
    );
  }

  async verifyVideoFaceSession(
    projectId: string,
    userId: string,
    pointCode: AttendancePointCode,
    sessionId: string,
    file: UploadedMultipartFile | undefined,
  ): Promise<CompletedFaceSession> {
    return this.faces.verifyVideoSession(
      await this.nativeFaceContext(projectId, userId, pointCode),
      sessionId,
      file,
    );
  }

  async videoFaceResult(
    projectId: string,
    userId: string,
    pointCode: AttendancePointCode,
    sessionId: string,
  ): Promise<CompletedFaceSession> {
    return this.faces.videoResult(
      await this.nativeFaceContext(projectId, userId, pointCode),
      sessionId,
    );
  }

  private async faceStartContext(
    projectId: string,
    userId: string,
    request: FaceVerificationStartRequest,
  ): Promise<FaceSessionContext> {
    const context = await this.nativeFaceContext(
      projectId,
      userId,
      request.pointCode,
    );
    const project = await this.getProjectOrThrow(projectId);
    this.requireAttendanceLocation(project, request);
    const participant = await this.resolveAttendanceParticipant(
      userId,
      projectId,
    );
    const safety = await this.prisma.$transaction((tx) =>
      this.safety.requireConfirmation(
        tx,
        this.safetyContext(
          projectId,
          userId,
          participant,
          context.attendanceDate,
          request.pointCode,
        ),
        request.safetyConfirmationId,
      ),
    );
    return { ...context, safetyConfirmationId: safety.id };
  }

  private async nativeFaceContext(
    projectId: string,
    userId: string,
    pointCode: AttendancePointCode,
  ): Promise<FaceSessionContext> {
    const project = await this.getProjectOrThrow(projectId);
    this.assertProjectAcceptsPunch(project);
    if (parseTaskPoint(pointCode) !== null) {
      const target = await resolveTaskPunch(this.prisma, projectId, userId, pointCode, new Date());
      return { projectId, userId, attendanceDate: getChinaDateOnly(new Date()), pointCode, owner: { ownerType: "WORKER", ownerId: target.assignment.member.workerId } };
    }
    if (parseOvertimePoint(pointCode) !== null) {
      const participant = await this.resolveAttendanceParticipant(userId, projectId);
      if (participant.status !== "ACTIVE" || !participant.requiresAttendance) throw new BadRequestException({ message: "当前成员不在场或无需考勤。" });
      if (participant.taskAttendanceOnly) throw new BadRequestException({ message: "临时任务按开工、完工时间自动统计加班。" });
      await this.getParticipantPlan(projectId, participant, getChinaDateOnly(new Date()));
      await resolveOvertimePunch(this.prisma, projectId, participant, pointCode, new Date());
      return { projectId, userId, attendanceDate: getChinaDateOnly(new Date()), pointCode, owner: { ownerType: participant.participantType, ownerId: participant.participantId } };
    }
    const today = await this.getAttendanceToday(projectId, userId);
    if (
      !today.configured ||
      !today.isWorkday ||
      !today.points.some(
        (point) => point.pointCode === pointCode && point.record === null,
      )
    ) {
      throw new BadRequestException({
        message: "ATTENDANCE_DATE_NOT_SCHEDULED",
      });
    }
    const participant = await this.resolveAttendanceParticipant(
      userId,
      projectId,
    );
    return {
      projectId,
      userId,
      attendanceDate: today.attendanceDate,
      pointCode,
      owner: {
        ownerType: participant.participantType,
        ownerId: participant.participantId,
      },
    };
  }

  async getDefaultConfiguration(
    projectId: string,
  ): Promise<DefaultAttendanceConfiguration> {
    await this.getProjectOrThrow(projectId);
    const [shift, schedules] = await Promise.all([
      this.prisma.shift.findFirst({
        include: { segments: true },
        where: { isDefault: true, projectId },
      }),
      this.loadProjectSchedulesWithShift(projectId),
    ]);
    return {
      shift:
        shift === null
          ? null
          : createDefaultShiftResponse(shift, shift.segments),
      schedule:
        schedules[0] === undefined
          ? null
          : createDefaultScheduleResponse(schedules[0]),
    };
  }

  async configureDefaultShift(
    projectId: string,
    request: ConfigureDefaultShiftRequest,
  ): Promise<DefaultShiftResponse> {
    await this.getProjectOrThrow(projectId);

    return this.prisma.$transaction(
      async (transaction): Promise<DefaultShiftResponse> => {
        await transaction.shift.updateMany({
          data: {
            isDefault: false,
          },
          where: {
            projectId,
          },
        });
        const shift = await transaction.shift.create({
          data: {
            isDefault: true,
            name: request.name,
            projectId,
          },
        });
        const segments: ShiftSegment[] = [];

        for (const segmentRequest of request.segments) {
          const segment = await transaction.shiftSegment.create({
            data: {
              earlyGraceMins: segmentRequest.earlyGraceMins,
              endTime: segmentRequest.endTime,
              lateGraceMins: segmentRequest.lateGraceMins,
              sequence: segmentRequest.sequence,
              shiftId: shift.id,
              startTime: segmentRequest.startTime,
            },
          });
          segments.push(segment);
        }

        return createDefaultShiftResponse(shift, segments);
      },
    );
  }

  async configureDefaultSchedule(
    projectId: string,
    request: ConfigureDefaultScheduleRequest,
  ): Promise<DefaultScheduleResponse> {
    await this.getProjectOrThrow(projectId);
    const defaultShift = await this.getDefaultShiftOrThrow(projectId);

    return this.prisma.$transaction(
      async (transaction): Promise<DefaultScheduleResponse> => {
        const schedules = await transaction.schedule.findMany({
          orderBy: { startsOn: "desc" },
          where: {
            ownerId: projectId,
            ownerType: projectScheduleOwnerType,
          },
        });
        const startsOn = dateOnlyToDate(request.startsOn);
        const endsOn =
          request.endsOn === null ? null : dateOnlyToDate(request.endsOn);
        const workdayMask = createWorkdayMask(request.workdays);
        const matchingSchedule = schedules.find(
          (schedule: Schedule): boolean =>
            schedule.startsOn.getTime() === startsOn.getTime() &&
            schedule.endsOn?.getTime() === endsOn?.getTime() &&
            schedule.workdayMask === workdayMask &&
            schedule.shiftId === defaultShift.id,
        );
        if (matchingSchedule !== undefined) {
          return createDefaultScheduleResponse(matchingSchedule);
        }
        if (
          schedules.length > 0 &&
          request.startsOn <= getChinaDateOnly(new Date())
        ) {
          throw new ConflictException({
            message: "SCHEDULE_HISTORY_IS_IMMUTABLE_USE_A_FUTURE_START_DATE",
            projectId,
            startsOn: request.startsOn,
          });
        }
        const latestSchedule = schedules[0];
        if (
          latestSchedule !== undefined &&
          startsOn.getTime() <= latestSchedule.startsOn.getTime()
        ) {
          throw new ConflictException({
            message: "SCHEDULE_START_MUST_FOLLOW_THE_LATEST_VERSION",
            latestStartsOn: toDateOnly(latestSchedule.startsOn),
            projectId,
            startsOn: request.startsOn,
          });
        }
        if (
          latestSchedule !== undefined &&
          (latestSchedule.endsOn === null ||
            latestSchedule.endsOn.getTime() >= startsOn.getTime())
        ) {
          await transaction.schedule.update({
            data: {
              endsOn: new Date(startsOn.getTime() - 24 * 60 * 60 * 1000),
            },
            where: { id: latestSchedule.id },
          });
        }
        const schedule = await transaction.schedule.create({
          data: {
            endsOn,
            ownerId: projectId,
            ownerType: projectScheduleOwnerType,
            shiftId: defaultShift.id,
            startsOn,
            workdayMask,
          },
        });

        return createDefaultScheduleResponse(schedule);
      },
    );
  }

  async submitAttendanceRecord(
    projectId: string,
    userId: string,
    request: SubmitAttendanceRecordRequest,
  ): Promise<SubmitAttendanceRecordResponse> {
    const project = await this.getProjectOrThrow(projectId);
    this.assertProjectAcceptsPunch(project);
    const participant = await this.resolveAttendanceParticipant(
      userId,
      projectId,
    );
    if (participant.status !== "ACTIVE" || !participant.requiresAttendance)
      throw new BadRequestException({
        message: "当前成员不在场或无需考勤，不能新增打卡。",
      });
    const attendanceDate = dateOnlyToDate(request.attendanceDate);
    const occurredAt = this.env.FACE_DEV_STUB
      ? new Date(request.occurredAt)
      : new Date();
    this.assertOccurredAtMatchesAttendanceDate(
      occurredAt,
      request.attendanceDate,
    );
    const overtimePoint = parseOvertimePoint(request.pointCode);
    if (overtimePoint !== null) {
      if (participant.taskAttendanceOnly) throw new BadRequestException({ message: "临时任务按开工、完工时间自动统计加班。" });
      await this.getParticipantPlan(projectId, participant, request.attendanceDate);
    }
    const overtimeTarget = overtimePoint === null ? null : await resolveOvertimePunch(this.prisma, projectId, participant, request.pointCode, occurredAt);
    const taskPoint = parseTaskPoint(request.pointCode);
    const taskTarget = taskPoint === null ? null : await resolveTaskPunch(this.prisma, projectId, userId, request.pointCode, occurredAt);
    const plan: EffectivePlan = overtimeTarget !== null ? { name: "加班", isWorkday: true, points: [{ code: request.pointCode, label: overtimeTarget.kind === "START" ? "加班进场" : "加班退场", kind: overtimeTarget.kind, time: "00:00", graceMins: 0 }] } : taskTarget === null ? await this.getParticipantPlan(projectId, participant, request.attendanceDate) : {
      name: taskTarget.assignment.task.title, isWorkday: true,
      points: [{ code: request.pointCode, label: taskTarget.kind === "START" ? "任务开工" : "任务完工", kind: taskTarget.kind, time: "00:00", graceMins: 0 }],
    };
    if (
      !plan.isWorkday ||
      !plan.points.some((point) => point.code === request.pointCode)
    )
      throw new BadRequestException({
        message: "ATTENDANCE_POINT_NOT_SCHEDULED",
      });

    const geofenceDecision = this.requireAttendanceLocation(project, request);
    await this.uploads.requireOwnedImage(
      userId,
      request.sitePhotoObjectKey,
      request.sitePhotoHash,
    );
    const safetyContext = this.safetyContext(
      projectId,
      userId,
      participant,
      request.attendanceDate,
      request.pointCode,
    );
    const confirmation = await this.prisma.$transaction((tx) =>
      this.safety.requireConfirmation(
        tx,
        safetyContext,
        request.safetyConfirmationId,
      ),
    );
    const proof = this.env.FACE_DEV_STUB
      ? null
      : await this.faces.requireProof(
          {
            projectId,
            userId,
            attendanceDate: request.attendanceDate,
            pointCode: request.pointCode,
            owner: {
              ownerType: participant.participantType,
              ownerId: participant.participantId,
            },
          },
          request.faceVerificationSessionId,
        );
    if (proof !== null && proof.safetyConfirmationId !== confirmation.id)
      throw new BadRequestException({
        message: "SAFETY_FACE_SESSION_MISMATCH",
      });
    const selfieObjectKey =
      proof === null ? request.selfieObjectKey : proof.selfieObjectKey;
    const selfieHash = proof === null ? request.selfieHash : proof.selfieHash;
    if (typeof selfieObjectKey !== "string" || typeof selfieHash !== "string")
      throw new BadRequestException({ message: "ATTENDANCE_SELFIE_REQUIRED" });
    const faceResult =
      proof === null
        ? await this.faceConnector.verifyFace({
            baselineRef: null,
            selfieObjectKey,
          })
        : { detected: true, score: Number(proof.score) };
    const facePassed = deriveFacePassed(
      faceResult,
      this.env.FACE_SCORE_THRESHOLD,
    );
    const abnormalReason: string | null = facePassed ? null : "FACE_NOT_PASSED";
    const status: AttendanceRecordStatusValue =
      abnormalReason === null ? "VALID" : "INVALID";
    const recordData: Prisma.AttendanceRecordUncheckedCreateInput = {
      abnormalReason,
      attendanceDate,
      taskAssignmentId: taskTarget?.assignment.id ?? null,
      faceVerificationSessionId: proof?.id ?? null,
      safetyConfirmationId: confirmation.id,
      facePassed,
      faceScore: String(faceResult.score),
      geofenceDistanceM: formatMeters(
        Math.min(geofenceDecision.distanceM, maxStoredGeofenceDistanceM),
      ),
      latitude: request.latitude,
      locationAccuracyM:
        request.locationAccuracyM === null
          ? null
          : formatMeters(
              Math.min(
                Number(request.locationAccuracyM),
                maxStoredGeofenceDistanceM,
              ),
            ),
      longitude: request.longitude,
      occurredAt,
      participantId: participant.participantId,
      participantType: participant.participantType,
      pointCode: request.pointCode,
      pointLabel: plan.points.find((point) => point.code === request.pointCode)!
        .label,
      projectId,
      selfieHash,
      selfieObjectKey,
      sitePhotoHash: request.sitePhotoHash,
      sitePhotoObjectKey: request.sitePhotoObjectKey,
      source: "DEVICE",
      status,
    };
    const { record, result } = await this.prisma.$transaction(async (tx) => {
      await workerClockLock(tx, userId);
      if (overtimeTarget !== null) await resolveOvertimePunch(tx, projectId, participant, request.pointCode, occurredAt);
      if (overtimeTarget === null && plan.points.find((point) => point.code === request.pointCode)?.kind === "START") await assertNoOpenOvertime(tx, participant);
      if (taskTarget === null && participant.participantType === "WORKER" && plan.points.find((point) => point.code === request.pointCode)?.kind === "START") await assertNoOpenTask(tx, participant.participantId);
      if (taskTarget !== null) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`team-task:${taskTarget.assignment.taskId}`}))`;
      }
      const currentTask = taskTarget === null ? null : await resolveTaskPunch(tx, projectId, userId, request.pointCode, occurredAt);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${attendanceLockKey(projectId, participant.participantType, participant.participantId, request.attendanceDate)}, 0))`;
      await this.assertPointAvailable(
        tx,
        projectId,
        participant.participantType,
        participant.participantId,
        request.attendanceDate,
        request.pointCode,
      );
      await this.safety.requireConfirmation(tx, safetyContext, confirmation.id);
      if (proof !== null) await this.faces.consumeProof(tx, proof);
      const record = await tx.attendanceRecord.create({ data: recordData });
      if (currentTask !== null) {
        await applyTaskPunch(tx, currentTask, record);
        if (currentTask.assignment.startedAt !== null) {
          const startDay: string = getChinaDateOnly(currentTask.assignment.startedAt);
          if (startDay !== request.attendanceDate) await recalculateTaskResult(tx, participant.memberId, projectId, participant.participantId, startDay, new Date());
        }
        const result = await recalculateTaskResult(tx, participant.memberId, projectId, participant.participantId, request.attendanceDate, new Date());
        return { record, result };
      }
      if (overtimeTarget !== null) {
        if (overtimeTarget.startedAt !== null && overtimeTarget.date !== request.attendanceDate) await this.recalculateDailyResult(tx, projectId, overtimeTarget.date, participant.participantType, participant.participantId);
        const result = await this.recalculateDailyResult(tx, projectId, request.attendanceDate, participant.participantType, participant.participantId);
        return { record, result };
      }
      const result = await this.recalculateAttendanceResult(
        tx,
        projectId,
        request.attendanceDate,
        attendanceDate,
        participant,
        plan.points,
      );
      return { record, result };
    });

    return {
      record: createAttendanceRecordResponse(record),
      result: createAttendanceResultResponse(result),
    };
  }

  async getTaskAttendanceToday(projectId: string, userId: string, taskId: string): Promise<AttendanceTodayResponse> {
    const row = await ownTaskAssignment(this.prisma, projectId, userId, taskId);
    const project = row.task.team.project;
    const date: string = getChinaDateOnly(new Date());
    const points = (["START", "END"] as const).map((kind) => {
      const stamp = kind === "START" ? row.startedAt : row.finishedAt;
      const planned = kind === "START" ? row.task.startsAt : row.task.endsAt;
      return { pointCode: taskPointCode(taskId, kind), kind, label: kind === "START" ? "开工" : "完工", graceMins: 0, scheduledTime: new Date(planned.getTime() + 8 * 3600000).toISOString().slice(11, 16), record: stamp === null ? null : { occurredAt: stamp.toISOString(), status: "VALID" as const, abnormalReason: null } };
    });
    return { attendanceDate: date, configured: true, isWorkday: row.task.status === "OPEN" && row.member.status === "ACTIVE" && project.status === "ACTIVE", shiftName: `临时任务 · ${row.task.title}`, geofence: { centerLatitude: String(project.centerLatitude), centerLongitude: String(project.centerLongitude), radiusM: project.geofenceRadiusM, locationAccuracyLimitM: project.locationAccuracyLimitM }, points, result: null };
  }

  async getOvertimeAttendanceToday(projectId: string, userId: string): Promise<AttendanceTodayResponse> {
    const project = await this.getProjectOrThrow(projectId);
    const participant = await this.resolveAttendanceParticipant(userId, projectId);
    const date = getChinaDateOnly(new Date());
    const evidence = await loadOvertimeEvidence(this.prisma, projectId, participant);
    const open = overtimeWorkIntervals(evidence).find((row) => row.end === null);
    const overtimeDate = open === undefined ? date : getChinaDateOnly(open.start);
    const threshold = await resolveOvertimeThreshold(this.prisma, projectId, overtimeDate);
    const start = evidence.find((row) => row.pointCode === overtimePointCode(overtimeDate, "START"));
    const end = evidence.find((row) => row.pointCode === overtimePointCode(overtimeDate, "END"));
    const kinds = start === undefined ? ["START" as const] : ["START" as const, "END" as const];
    return {
      // 没设加班时段算“还没安排”，不是“今天休息”：工作日照样可能要加班。
      attendanceDate: date, configured: threshold !== null || start !== undefined,
      isWorkday: project.status === "ACTIVE" && participant.status === "ACTIVE" && participant.requiresAttendance && !participant.taskAttendanceOnly && isAttendanceMemberOn(participant, date),
      shiftName: threshold === null ? "项目尚未设置加班时段" : `加班打卡 · ${overtimeDate}`,
      geofence: { centerLatitude: String(project.centerLatitude), centerLongitude: String(project.centerLongitude), radiusM: project.geofenceRadiusM, locationAccuracyLimitM: project.locationAccuracyLimitM },
      points: kinds.map((kind) => { const row = kind === "START" ? start : end; return { pointCode: overtimePointCode(overtimeDate, kind), kind, label: kind === "START" ? "加班进场" : "加班退场", graceMins: 0, scheduledTime: kind === "START" ? threshold ?? "00:00" : "00:00", record: row === undefined ? null : { occurredAt: row.occurredAt.toISOString(), status: "VALID" as const, abnormalReason: null } }; }),
      result: null,
    };
  }

  async getAttendanceToday(
    projectId: string,
    userId: string,
  ): Promise<AttendanceTodayResponse> {
    const project = await this.getProjectOrThrow(projectId);
    const participant = await this.resolveAttendanceParticipant(
      userId,
      projectId,
    );
    const attendanceDateText = getChinaDateOnly(new Date());
    const attendanceDate = dateOnlyToDate(attendanceDateText);
    const geofence: AttendanceTodayGeofence = {
      locationAccuracyLimitM: project.locationAccuracyLimitM,
      centerLatitude: String(project.centerLatitude),
      centerLongitude: String(project.centerLongitude),
      radiusM: project.geofenceRadiusM,
    };

    if (
      project.status !== "ACTIVE" ||
      participant.status !== "ACTIVE" ||
      !participant.requiresAttendance
    )
      return {
        attendanceDate: attendanceDateText,
        configured: true,
        geofence,
        isWorkday: false,
        points: [],
        result: null,
        shiftName: "项目或成员已停用考勤",
      };
    const plan = await this.getParticipantPlan(
      projectId,
      participant,
      attendanceDateText,
    );
    if (!plan.isWorkday)
      return {
        attendanceDate: attendanceDateText,
        configured: true,
        geofence,
        isWorkday: false,
        points: [],
        result: null,
        shiftName: plan.name,
      };

    const [records, result] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        orderBy: {
          occurredAt: "asc",
        },
        where: {
          attendanceDate,
          participantId: participant.participantId,
          participantType: participant.participantType,
          projectId,
        },
      }),
      this.prisma.attendanceResult.findUnique({
        where: {
          projectId_attendanceDate_participantType_participantId: {
            attendanceDate,
            participantId: participant.participantId,
            participantType: participant.participantType,
            projectId,
          },
        },
      }),
    ]);

    const makeups = await this.prisma.makeupRequest.findMany({
      where: {
        projectId,
        participantId: participant.participantId,
        participantType: participant.participantType,
        attendanceDate,
        status: "APPROVED",
      },
    });
    const summary = summarizeScheduledAttendance(
      plan.points,
      attendanceDateText,
      [
        ...records.map(toAttendanceRecordInput),
        ...makeups.map(toMakeupRecordInput),
      ],
      new Date(),
    );
    const overtime = await loadOvertimeEvidence(this.prisma, projectId, participant);
    const rules = await this.worktime.rulesForProjects([projectId]);
    const classified = classifyWorktime([
      ...scheduledWorkIntervals(plan.points, attendanceDateText, [...records.map(toAttendanceRecordInput), ...makeups.map(toMakeupRecordInput)], new Date(), "REGULAR"),
      ...overtimeWorkIntervals(overtime),
    ], attendanceDateText, resolveWorktimeRule(rules.get(projectId) ?? [], attendanceDateText), new Date());
    return {
      attendanceDate: attendanceDateText,
      configured: true,
      geofence,
      isWorkday: true,
      points: plan.points.map((point) => ({
        pointCode: point.code,
        label: point.label,
        kind: point.kind,
        scheduledTime: point.time,
        graceMins: point.graceMins,
        record:
          summary.selectedRecords[point.code] === undefined
            ? null
            : {
                occurredAt:
                  summary.selectedRecords[point.code]!.occurredAt.toISOString(),
                status: "VALID" as const,
                abnormalReason: null,
              },
      })),
      result:
        result === null
          ? null
          : createAttendanceResultResponse({ ...result, ...summary, workedMinutes: classified.workedMinutes, isMissingPunch: summary.isMissingPunch || classified.isPendingVerification }),
      shiftName: plan.name,
    };
  }

  async recalculateDailyResult(
    database: Prisma.TransactionClient,
    projectId: string,
    attendanceDateText: string,
    participantType: ProfileOwnerTypeValue,
    participantId: string,
  ): Promise<AttendanceResult> {
    const attendanceDate = dateOnlyToDate(attendanceDateText);
    const member =
      participantType === "WORKER"
        ? await database.projectWorkerMember.findUnique({
            where: {
              projectId_workerId: { projectId, workerId: participantId },
            },
            include: { worker: true },
          })
        : await database.projectManagerMember.findUnique({
            where: {
              projectId_managerId: { projectId, managerId: participantId },
            },
            include: { manager: true },
          });
    if (member === null)
      throw new BadRequestException({
        message: "ATTENDANCE_PARTICIPANT_MEMBERSHIP_NOT_FOUND",
      });
    const participant: AttendanceParticipant = {
      memberId: member.id,
      participantId,
      participantType,
      teamId: "teamId" in member ? member.teamId : member.teamScopeId,
      roleLevel:
        "roleCode" in member
          ? roleLevelForMember(member.roleCode)
          : roleLevelForMember(workerRole(member.projectRoleLabel)),
      userId: "worker" in member ? member.worker.userId : member.manager.userId,
      status: member.status,
      requiresAttendance: member.requiresAttendance,
      enteredAt: member.enteredAt,
      exitedAt: member.exitedAt,
      roleCode:
        "roleCode" in member
          ? member.roleCode
          : workerRole(member.projectRoleLabel),
      projectRoleLabel:
        "roleCode" in member ? member.roleCode : member.projectRoleLabel,
    };
    const plan = await this.participantPlan(
      database,
      projectId,
      participant,
      attendanceDateText,
    );
    return this.recalculateAttendanceResult(
      database,
      projectId,
      attendanceDateText,
      attendanceDate,
      participant,
      plan.points,
    );
  }

  async getParticipantPlan(
    projectId: string,
    participant: AttendanceParticipant,
    date: string,
  ): Promise<EffectivePlan> {
    return this.participantPlan(this.prisma, projectId, participant, date);
  }
  private async participantPlan(
    database: Prisma.TransactionClient,
    projectId: string,
    participant: AttendanceParticipant,
    date: string,
  ): Promise<EffectivePlan> {
    const data = await loadPlanningData(database, [projectId]);
    const state = memberStateOn(participant, data.histories, date);
    if (!isAttendanceMemberOn(state, date))
      throw new BadRequestException({
        message: "该日期不在有效考勤成员期间内。",
        projectId,
        date,
      });
    return resolveAttendancePlan(data, projectId, participant, date);
  }
  async getMyPlan(
    projectId: string,
    userId: string,
    date: string,
  ): Promise<EffectivePlan> {
    return this.getParticipantPlan(
      projectId,
      await this.resolveAttendanceParticipant(userId, projectId),
      date,
    );
  }
  private assertProjectAcceptsPunch(project: Project): void {
    if (project.status !== "ACTIVE")
      throw new BadRequestException({
        message: "项目未开工、已暂停或已结束，不能新增打卡。",
        projectId: project.id,
        status: project.status,
      });
  }
  async assertPointAvailable(
    database: Prisma.TransactionClient,
    projectId: string,
    participantType: ProfileOwnerTypeValue,
    participantId: string,
    date: string,
    pointCode: string,
  ): Promise<void> {
    const where = {
      projectId,
      participantType,
      participantId,
      attendanceDate: dateOnlyToDate(date),
      pointCode,
    };
    const [record, makeup] = await Promise.all([
      database.attendanceRecord.findFirst({
        where: { ...where, status: "VALID" },
      }),
      database.makeupRequest.findFirst({
        where: { ...where, status: "APPROVED" },
      }),
    ]);
    if (record !== null || makeup !== null)
      throw new ConflictException({
        message: "该时点已有有效打卡或已批准补卡，请刷新记录。",
      });
  }

  private async getProjectOrThrow(projectId: string): Promise<Project> {
    const project = await this.prisma.project.findUnique({
      where: {
        id: projectId,
      },
    });

    if (project === null) {
      throw new NotFoundException({
        message: "PROJECT_NOT_FOUND",
        projectId,
      });
    }

    return project;
  }

  private async getDefaultShiftOrThrow(
    projectId: string,
  ): Promise<ShiftWithSegments> {
    const shift = await this.prisma.shift.findFirst({
      include: { segments: true },
      where: { isDefault: true, projectId },
    });
    if (shift === null)
      throw new BadRequestException({
        message: "DEFAULT_SHIFT_NOT_CONFIGURED",
        projectId,
      });
    return shift;
  }

  private async loadProjectSchedulesWithShift(
    projectId: string,
  ): Promise<readonly ProjectScheduleWithShift[]> {
    return this.prisma.schedule.findMany({
      include: {
        shift: {
          include: {
            segments: true,
          },
        },
      },
      orderBy: {
        startsOn: "desc",
      },
      where: {
        ownerId: projectId,
        ownerType: projectScheduleOwnerType,
      },
    });
  }

  private async resolveAttendanceParticipant(
    userId: string,
    projectId: string,
  ): Promise<AttendanceParticipant> {
    const [workerProfile, managerProfile] = await Promise.all([
      this.prisma.workerProfile.findUnique({
        include: {
          projectMemberships: {
            where: {
              projectId,
            },
          },
        },
        where: {
          userId,
        },
      }),
      this.prisma.managerProfile.findUnique({
        include: {
          projectMemberships: {
            where: {
              projectId,
            },
          },
        },
        where: {
          userId,
        },
      }),
    ]);

    if (workerProfile !== null && managerProfile !== null) {
      throw new ConflictException({
        message: "USER_BOUND_TO_MULTIPLE_ATTENDANCE_PROFILE_TYPES",
        projectId,
        userId,
      });
    }

    if (workerProfile !== null) {
      const workerParticipant = getValidWorkerMember(workerProfile, projectId);

      if (workerParticipant !== null) {
        return workerParticipant;
      }
    }

    if (managerProfile !== null) {
      const managerParticipant = getValidManagerMember(
        managerProfile,
        projectId,
      );

      if (managerParticipant !== null) {
        return managerParticipant;
      }
    }

    throw new BadRequestException({
      message: "ATTENDANCE_PARTICIPANT_MEMBERSHIP_NOT_FOUND",
      projectId,
      userId,
    });
  }

  private requireAttendanceLocation(
    project: Project,
    position: AttendancePosition,
  ): GeofenceDecision {
    const decision = this.createGeofenceDecision(
      project,
      position.latitude,
      position.longitude,
    );
    if (!decision.isInside)
      throw new BadRequestException({
        message: "OUTSIDE_GEOFENCE",
        projectId: project.id,
        distanceM: Math.round(decision.distanceM),
        radiusM: project.geofenceRadiusM,
      });
    if (
      project.locationAccuracyLimitM !== null &&
      (position.locationAccuracyM === null ||
        Number(position.locationAccuracyM) > project.locationAccuracyLimitM)
    )
      throw new BadRequestException({
        message: "LOCATION_ACCURACY_INSUFFICIENT",
        limitM: project.locationAccuracyLimitM,
      });
    return decision;
  }

  private createGeofenceDecision(
    project: Project,
    latitude: string,
    longitude: string,
  ): GeofenceDecision {
    const distanceM = calculateDistanceMeters(
      Number(String(project.centerLatitude)),
      Number(String(project.centerLongitude)),
      Number(latitude),
      Number(longitude),
    );

    return {
      distanceM,
      isInside: distanceM <= project.geofenceRadiusM,
    };
  }

  private assertOccurredAtMatchesAttendanceDate(
    occurredAt: Date,
    attendanceDate: string,
  ): void {
    const occurredDate = getChinaDateOnly(occurredAt);

    if (occurredDate !== attendanceDate) {
      throw new BadRequestException({
        attendanceDate,
        message: "ATTENDANCE_OCCURRED_AT_DATE_MISMATCH",
        occurredAt: occurredAt.toISOString(),
        occurredDate,
      });
    }
  }

  private async recalculateAttendanceResult(
    database: Prisma.TransactionClient,
    projectId: string,
    attendanceDateText: string,
    attendanceDate: Date,
    participant: AttendanceParticipant,
    points: readonly ScheduledAttendancePoint[],
  ): Promise<AttendanceResult> {
    const [records, approvedMakeupRequests] = await Promise.all([
      database.attendanceRecord.findMany({
        orderBy: {
          occurredAt: "asc",
        },
        where: {
          attendanceDate,
          participantId: participant.participantId,
          participantType: participant.participantType,
          projectId,
        },
      }),
      database.makeupRequest.findMany({
        where: {
          attendanceDate,
          participantId: participant.participantId,
          participantType: participant.participantType,
          projectId,
          status: "APPROVED",
        },
      }),
    ]);
    let summary: ReturnType<typeof summarizeScheduledAttendance>;
    try {
      summary = summarizeScheduledAttendance(
        points,
        attendanceDateText,
        [
          ...records.map(toAttendanceRecordInput),
          ...approvedMakeupRequests.map(toMakeupRecordInput),
        ],
        new Date(),
      );
    } catch (error: unknown) {
      throw new BadRequestException({
        message: "ATTENDANCE_SUMMARY_RECALCULATION_FAILED",
        projectId,
        attendanceDate: attendanceDateText,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
    const abnormalRecordCount = records.filter(
      (record: AttendanceRecord): boolean => record.status === "INVALID",
    ).length;
    const calculatedAt = new Date();
    const overtime = await loadOvertimeEvidence(database, projectId, participant);
    const versions = await this.worktime.rulesForProjectsIn(database, [projectId]);
    const classified = classifyWorktime([
      ...scheduledWorkIntervals(points, attendanceDateText, [...records.map(toAttendanceRecordInput), ...approvedMakeupRequests.map(toMakeupRecordInput)], calculatedAt, "REGULAR"),
      ...overtimeWorkIntervals(overtime),
    ], attendanceDateText, resolveWorktimeRule(versions.get(projectId) ?? [], attendanceDateText), calculatedAt);

    return database.attendanceResult.upsert({
      create: {
        abnormalRecordCount,
        approvedMakeupCount: approvedMakeupRequests.length,
        attendanceDate,
        calculatedAt,
        isAbsent: summary.isAbsent && classified.workedMinutes === 0,
        isEarlyLeave: summary.isEarlyLeave,
        isLate: summary.isLate,
        isMissingPunch: summary.isMissingPunch || classified.isPendingVerification,
        participantId: participant.participantId,
        participantType: participant.participantType,
        projectId,
        workedMinutes: classified.workedMinutes,
      },
      update: {
        abnormalRecordCount,
        approvedMakeupCount: approvedMakeupRequests.length,
        calculatedAt,
        isAbsent: summary.isAbsent && classified.workedMinutes === 0,
        isEarlyLeave: summary.isEarlyLeave,
        isLate: summary.isLate,
        isMissingPunch: summary.isMissingPunch || classified.isPendingVerification,
        workedMinutes: classified.workedMinutes,
      },
      where: {
        projectId_attendanceDate_participantType_participantId: {
          attendanceDate,
          participantId: participant.participantId,
          participantType: participant.participantType,
          projectId,
        },
      },
    });
  }
}
