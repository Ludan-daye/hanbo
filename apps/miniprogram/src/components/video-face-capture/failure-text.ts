import type { FaceFailureReason } from "../../services/face";

/** 核验没通过时说清是哪类问题：和底照对不上就别让人反复在光线上找原因。 */
export const faceFailureText = (
  reason: FaceFailureReason | null | undefined,
): string =>
  reason === "FACE_MISMATCH"
    ? "和底照对不上。如果确实是本人，请联系项目管理员核对底照，必要时重拍底照。"
    : reason === "LIVENESS"
      ? "动作没有识别通过，请本人在光线充足处，按提示顺序做动作。"
      : "核验没有通过，请重试；多次不行请联系项目管理员。";
