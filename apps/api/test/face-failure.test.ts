import { describe, expect, test } from "vitest";
import { faceFailureReason } from "../src/face/face-failure.js";

describe("face failure reason", () => {
  test("only failed sessions carry a reason", () => {
    expect(faceFailureReason("VERIFIED", null)).toBeNull();
    expect(faceFailureReason("PENDING", null)).toBeNull();
  });

  test("tells a different face apart from a bad action or light", () => {
    for (const code of [
      "FACE_SCORE_BELOW_THRESHOLD",
      "FailedOperation.CompareLowSimilarity",
      "FailedOperation.CompareFail",
      "FailedOperation.LifePhotoDetectNoFaces",
    ])
      expect(faceFailureReason("FAILED", code)).toBe("FACE_MISMATCH");
    for (const code of [
      "FailedOperation.ActionCloseEye",
      "FailedOperation.ActionLightDark",
      "FailedOperation.SilentDetectFail",
      "FailedOperation.LivessDetectFail",
    ])
      expect(faceFailureReason("FAILED", code)).toBe("LIVENESS");
    for (const code of [
      null,
      "FACE_VIDEO_PROVIDER_ERROR",
      "FACE_ACTION_CREATION_FAILED",
      "FailedOperation.CompareSystemError",
    ])
      expect(faceFailureReason("FAILED", code)).toBe("OTHER");
  });
});
