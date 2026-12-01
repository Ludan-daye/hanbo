import { describe, expect, test } from "vitest";

import { ApiError } from "../src/services/apiClient";
import { settleAfterTimeout, type CompletedFaceSession } from "../src/services/face";

const timeout = new ApiError(0, "服务响应超时，请稍后重试。", { errCode: 102002 });
const session = (status: string): CompletedFaceSession => ({ id: "s1", status, expiresAt: "2026-12-01T08:00:00.000Z" });
const noWait = async (): Promise<void> => {};

describe("settleAfterTimeout", () => {
  // callContainer gives up after 15 seconds; the server finishes the check regardless.
  test("waits for the result the server is still working out", async () => {
    const answers = ["VERIFYING", "VERIFYING", "VERIFIED"];
    let asked = 0;

    const result = await settleAfterTimeout(timeout, async () => session(answers[asked++]!), noWait);

    expect(result.status).toBe("VERIFIED");
    expect(asked).toBe(3);
  });

  test("returns a failed check as a result, not as the timeout", async () => {
    await expect(settleAfterTimeout(timeout, async () => session("FAILED"), noWait)).resolves.toMatchObject({ status: "FAILED" });
  });

  test("lets the user retry when the video never reached the server", async () => {
    await expect(settleAfterTimeout(timeout, async () => session("PENDING"), noWait)).rejects.toBe(timeout);
  });

  test("stops asking after twenty seconds", async () => {
    let asked = 0;

    await expect(
      settleAfterTimeout(timeout, async () => {
        asked += 1;
        return session("VERIFYING");
      }, noWait),
    ).rejects.toBe(timeout);
    expect(asked).toBe(10);
  });

  test("leaves every other failure alone", async () => {
    const refused = new ApiError(400, "录像超过 5MB，请重新录制。", {});
    const cancelled = { errMsg: "uploadFile:fail abort" };
    const never = async (): Promise<CompletedFaceSession> => {
      throw new Error("must not ask");
    };

    await expect(settleAfterTimeout(refused, never, noWait)).rejects.toBe(refused);
    await expect(settleAfterTimeout(cancelled, never, noWait)).rejects.toBe(cancelled);
  });
});
