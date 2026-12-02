import { CLOUD_RUN, FRONTEND_DEMO } from "../config/env";
import { readDemoPhoto } from "./demo/photo";
import { demoEnrollFace } from "./demo/client";
import { apiClient } from "./client";
import { fetchMe } from "./auth";
import type { AttendanceLocation } from "./geofence";
import type { AttendancePointCode } from "./me.types";
import { ApiError } from "./apiClient";
import { messageForApiError } from "./error-messages";
import { sendFile } from "./file-transfer";
import { noteWrite } from "./read-cache";

export type FaceProfile = {
  readonly id: string;
  readonly ownerType: "WORKER" | "MANAGER";
  readonly ownerId: string;
  readonly status: string;
  readonly version: number;
  readonly reviewReason: string | null;
  readonly createdAt: string;
  readonly reviewedAt: string | null;
};

export type MyFace = {
  readonly mode:
    | "DEVELOPMENT"
    | "WECHAT_NATIVE"
    | "VIDEO_ACTION"
    | "UNCONFIGURED";
  readonly consentText: string;
  readonly consentVersion: string;
  readonly profile: FaceProfile | null;
};

export type FaceSession = {
  readonly id: string;
  readonly bizToken: string;
  readonly expiresAt: string;
};
/** 服务端给的没通过原因大类；旧版服务端不返回。 */
export type FaceFailureReason = "FACE_MISMATCH" | "LIVENESS" | "OTHER";
export type CompletedFaceSession = {
  readonly id: string;
  readonly status: string;
  readonly expiresAt: string;
  readonly failureReason?: FaceFailureReason | null;
};
export type VideoFaceSession = {
  readonly id: string;
  readonly actionSequence: readonly ("1" | "2")[];
  readonly expiresAt: string;
};
export type FaceLivenessTestResult = CompletedFaceSession & {
  readonly purpose: "LIVENESS_TEST";
  readonly score: number | null;
  readonly failureCode: string | null;
  readonly requestId: string | null;
};

export const createVideoFaceSession = async (
  projectId: string,
  pointCode: AttendancePointCode,
  position: AttendanceLocation,
  safetyConfirmationId: string,
): Promise<VideoFaceSession> =>
  apiClient.request<VideoFaceSession>(
    `/attendance/projects/${projectId}/face-verifications/video`,
    {
      method: "POST",
      data: {
        safetyConfirmationId,
        pointCode,
        latitude: position.latitude,
        longitude: position.longitude,
        locationAccuracyM: position.accuracyM,
      },
    },
  );

export const fetchVideoFaceResult = async (
  projectId: string,
  pointCode: AttendancePointCode,
  sessionId: string,
): Promise<CompletedFaceSession> =>
  apiClient.request<CompletedFaceSession>(
    `/attendance/projects/${projectId}/face-verifications/${sessionId}/video-result?pointCode=${pointCode}`,
    { method: "GET" },
  );

const pause = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * 云托管的请求最长等 15 秒，核验偶尔更久。请求超时不等于核验失败：服务端会把它做完。
 * 这里改为查结果，每 2 秒一次，最多 10 次；服务端根本没收到录像时把原来的错误交回去，由用户重试。
 * 只在云托管上这样做：连服务器地址时上传本身会等两分钟，行为保持原样。
 */
export const settleAfterTimeout = async <Result extends CompletedFaceSession>(
  reason: unknown,
  fetchResult: () => Promise<Result>,
  wait: (milliseconds: number) => Promise<void> = pause,
  onCloudHosting: boolean = CLOUD_RUN,
): Promise<Result> => {
  if (!onCloudHosting || !(reason instanceof ApiError) || reason.statusCode !== 0)
    throw reason;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await wait(2000);
    const current = await fetchResult();
    if (current.status === "PENDING") break;
    if (current.status !== "VERIFYING") return current;
  }
  throw reason;
};

export const uploadFaceVideo = async (
  projectId: string,
  pointCode: AttendancePointCode,
  sessionId: string,
  filePath: string,
): Promise<CompletedFaceSession> => {
  try {
    return parseFaceSessionResult(
      await uploadFaceVideoFile(
        `/attendance/projects/${projectId}/face-verifications/${sessionId}/video`,
        filePath,
        { pointCode },
      ),
    );
  } catch (reason: unknown) {
    return settleAfterTimeout(reason, () =>
      fetchVideoFaceResult(projectId, pointCode, sessionId),
    );
  }
};

const uploadFaceVideoFile = async (
  path: string,
  filePath: string,
  formData: Readonly<Record<string, string>>,
): Promise<unknown> => {
  await fetchMe();
  const response = await sendFile({
    path,
    filePath,
    kind: "video",
    fields: formData,
    timeout: 120_000,
  });
  const body: unknown = JSON.parse(response.data);
  if (response.statusCode < 200 || response.statusCode >= 300) {
    const code: string =
      typeof body === "object" && body !== null && "message" in body
        ? String(body.message)
        : "UNKNOWN";
    const message: string =
      response.statusCode === 413 || code === "FACE_VIDEO_SIZE_INVALID"
        ? "录像超过 5MB，请重新录制。"
        : messageForApiError(
            response.statusCode,
            code,
            "录像核验未完成，请确认本次结果后再试。",
          );
    throw new ApiError(response.statusCode, message, body);
  }
  noteWrite();
  return body;
};

const parseFaceSessionResult = (body: unknown): CompletedFaceSession => {
  if (
    typeof body !== "object" ||
    body === null ||
    !("id" in body) ||
    !("status" in body) ||
    !("expiresAt" in body) ||
    typeof body.id !== "string" ||
    typeof body.status !== "string" ||
    typeof body.expiresAt !== "string"
  )
    throw new Error("录像核验返回格式异常，请联系管理员。");
  const failureReason: unknown =
    "failureReason" in body ? body.failureReason : null;
  return {
    id: body.id,
    status: body.status,
    expiresAt: body.expiresAt,
    failureReason:
      failureReason === "FACE_MISMATCH" ||
      failureReason === "LIVENESS" ||
      failureReason === "OTHER"
        ? failureReason
        : null,
  };
};

const parseLivenessTestResult = (body: unknown): FaceLivenessTestResult => {
  const session: CompletedFaceSession = parseFaceSessionResult(body);
  if (
    typeof body !== "object" ||
    body === null ||
    !("purpose" in body) ||
    body.purpose !== "LIVENESS_TEST" ||
    !("score" in body) ||
    (body.score !== null &&
      (typeof body.score !== "number" || !Number.isFinite(body.score))) ||
    !("failureCode" in body) ||
    (body.failureCode !== null && typeof body.failureCode !== "string") ||
    !("requestId" in body) ||
    (body.requestId !== null && typeof body.requestId !== "string")
  )
    throw new Error("活体测试返回格式异常，请联系管理员。");
  return {
    ...session,
    purpose: "LIVENESS_TEST",
    score: body.score,
    failureCode: body.failureCode,
    requestId: body.requestId,
  };
};

export const createLivenessTest = (): Promise<VideoFaceSession> =>
  apiClient.request("/face-profiles/me/liveness-tests", { method: "POST" });

export const fetchLivenessTestResult = async (
  sessionId: string,
): Promise<FaceLivenessTestResult> =>
  parseLivenessTestResult(
    await apiClient.request(`/face-profiles/me/liveness-tests/${sessionId}`, {
      method: "GET",
    }),
  );

export const uploadLivenessTestVideo = async (
  sessionId: string,
  filePath: string,
): Promise<FaceLivenessTestResult> => {
  try {
    return parseLivenessTestResult(
      await uploadFaceVideoFile(
        `/face-profiles/me/liveness-tests/${sessionId}/video`,
        filePath,
        {},
      ),
    );
  } catch (reason: unknown) {
    return settleAfterTimeout(reason, () => fetchLivenessTestResult(sessionId));
  }
};

export const faceStatusLabel = (status: string): string =>
  ({
    PENDING: "待管理员审核",
    APPROVED: "已审核，可用于打卡",
    REJECTED: "审核未通过",
    REPLACED: "已重新录入",
  })[status] ?? status;

export const fetchMyFace = async (): Promise<MyFace> =>
  apiClient.request<MyFace>("/face-profiles/me", { method: "GET" });

export const enrollMyFace = async (
  filePath: string,
  consentVersion: string,
): Promise<FaceProfile> => {
  if (FRONTEND_DEMO) {
    const profile = demoEnrollFace(await readDemoPhoto(filePath), consentVersion);
    noteWrite();
    return profile;
  }
  await fetchMe();
  const response = await sendFile({
    path: "/face-profiles/me",
    filePath,
    kind: "image",
    fields: { consentVersion },
  });
  if (response.statusCode < 200 || response.statusCode >= 300) {
    if (response.statusCode === 413)
      throw new Error("底照不能超过 2MB，请重新拍摄或压缩图片。");
    throw new Error(
      `人脸底照提交失败（${response.statusCode}），请检查图片和登录状态后重试。`,
    );
  }
  noteWrite();
  return JSON.parse(response.data) as FaceProfile;
};

export const fetchProjectFaces = async (
  projectId: string,
): Promise<readonly FaceProfile[]> =>
  apiClient.request<readonly FaceProfile[]>(
    `/face-profiles/projects/${projectId}`,
    { method: "GET" },
  );
export const fetchFacePhoto = async (
  projectId: string,
  profileId: string,
): Promise<{ readonly dataUrl: string }> =>
  apiClient.request<{ readonly dataUrl: string }>(
    `/face-profiles/projects/${projectId}/${profileId}/photo`,
    { method: "GET" },
  );
export const reviewFaceProfile = async (
  projectId: string,
  profileId: string,
  decision: "APPROVED" | "REJECTED",
  reason: string,
): Promise<FaceProfile> =>
  apiClient.request<FaceProfile>(
    `/face-profiles/projects/${projectId}/${profileId}/review`,
    { method: "POST", data: { decision, reason } },
  );
export const createFaceSession = async (
  projectId: string,
  pointCode: AttendancePointCode,
  position: AttendanceLocation,
  safetyConfirmationId: string,
): Promise<FaceSession> =>
  apiClient.request<FaceSession>(
    `/attendance/projects/${projectId}/face-verifications`,
    {
      method: "POST",
      data: {
        safetyConfirmationId,
        pointCode,
        latitude: position.latitude,
        longitude: position.longitude,
        locationAccuracyM: position.accuracyM,
      },
    },
  );
export const completeFaceSession = async (
  projectId: string,
  pointCode: AttendancePointCode,
  sessionId: string,
): Promise<CompletedFaceSession> =>
  apiClient.request<CompletedFaceSession>(
    `/attendance/projects/${projectId}/face-verifications/${sessionId}/complete`,
    { method: "POST", data: { pointCode } },
  );
