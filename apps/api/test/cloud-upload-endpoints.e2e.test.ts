import type { CanActivate, ExecutionContext, INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { AccountController } from "../src/account/account.controller.js";
import { AccountService } from "../src/account/account.service.js";
import { WorkerRegistrationService } from "../src/account/worker-registration.service.js";
import { AttendanceController } from "../src/attendance/attendance.controller.js";
import { AttendanceService } from "../src/attendance/attendance.service.js";
import { AccessTokenGuard } from "../src/auth/access-token.guard.js";
import { ActiveCompanyGuard } from "../src/authorization/active-company.guard.js";
import { PermissionsGuard } from "../src/authorization/permissions.guard.js";
import { FaceLivenessTestService } from "../src/face/face-liveness-test.service.js";
import { FaceController } from "../src/face/face.controller.js";
import { FaceService } from "../src/face/face.service.js";
import { CloudInbox } from "../src/uploads/cloud-inbox.js";
import type { UploadedMultipartFile } from "../src/uploads/uploads.types.js";

import { createMemoryObjectStore } from "./support/memory-object-store.js";

// The four upload endpoints besides POST /uploads, called the way the mini program calls them on
// WeChat cloud hosting: a JSON body naming a file in the cloud inbox, plus the endpoint's own fields.
// The services are stand-ins; what is under test is that each endpoint hands them the file and the fields.

const BUCKET = "7072-prod-1300000000";
const fileId = (name: string): string => `cloud://prod-2g8k.${BUCKET}/inbox/${name}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01]);

type Received = { readonly method: string; readonly args: readonly unknown[] };

const signedIn: CanActivate = {
  canActivate: (context: ExecutionContext): boolean => {
    context.switchToHttp().getRequest<{ user?: object }>().user = { sessionId: "s1", userId: "u1" };
    return true;
  },
};

describe("upload endpoints on WeChat cloud hosting", (): void => {
  let app: INestApplication;
  let bucket: ReturnType<typeof createMemoryObjectStore>;
  let received: Received[];

  const recorder = (methods: readonly string[]): object =>
    Object.fromEntries(
      methods.map((method) => [
        method,
        async (...args: unknown[]): Promise<object> => {
          received.push({ args, method });
          return { ok: true };
        },
      ]),
    );
  const fileOf = (call: Received | undefined, index: number): UploadedMultipartFile => call?.args[index] as UploadedMultipartFile;

  beforeEach(async (): Promise<void> => {
    bucket = createMemoryObjectStore();
    received = [];
    const moduleRef = await Test.createTestingModule({
      controllers: [AccountController, FaceController, AttendanceController],
      providers: [
        { provide: CloudInbox, useValue: new CloudInbox(bucket, BUCKET) },
        { provide: AccountService, useValue: recorder(["setAvatar"]) },
        { provide: WorkerRegistrationService, useValue: {} },
        { provide: FaceService, useValue: recorder(["enroll"]) },
        { provide: FaceLivenessTestService, useValue: recorder(["verify"]) },
        { provide: AttendanceService, useValue: recorder(["verifyVideoFaceSession"]) },
      ],
    })
      .overrideGuard(AccessTokenGuard)
      .useValue(signedIn)
      .overrideGuard(ActiveCompanyGuard)
      .useValue(signedIn)
      .overrideGuard(PermissionsGuard)
      .useValue(signedIn)
      .compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, "127.0.0.1");
  });

  afterEach(async (): Promise<void> => {
    await app.close();
  });

  test("avatar", async (): Promise<void> => {
    bucket.objects.set("inbox/aaaaaaaaaaaaaaaaaaaa.jpg", JPEG);

    await request(app.getHttpServer()).post("/account/avatar").send({ fileId: fileId("aaaaaaaaaaaaaaaaaaaa.jpg") }).expect(201);

    expect(received.map((call) => call.method)).toEqual(["setAvatar"]);
    expect(received[0]!.args[0]).toBe("u1");
    expect(fileOf(received[0], 1)).toMatchObject({ buffer: JPEG, mimetype: "image/jpeg", size: 5 });
    expect(bucket.objects.size).toBe(0);
  });

  test("face baseline photo, with the consent the person gave", async (): Promise<void> => {
    bucket.objects.set("inbox/bbbbbbbbbbbbbbbbbbbb.jpg", JPEG);

    await request(app.getHttpServer())
      .post("/face-profiles/me")
      .send({ consentVersion: "2026-11", fileId: fileId("bbbbbbbbbbbbbbbbbbbb.jpg") })
      .expect(201);

    expect(received[0]).toMatchObject({ method: "enroll" });
    expect(received[0]!.args[0]).toBe("u1");
    expect(fileOf(received[0], 1)).toMatchObject({ buffer: JPEG, mimetype: "image/jpeg" });
    expect(received[0]!.args[2]).toBe("2026-11");
  });

  test("face baseline photo is still refused without consent", async (): Promise<void> => {
    bucket.objects.set("inbox/bbbbbbbbbbbbbbbbbbbb.jpg", JPEG);

    const response = await request(app.getHttpServer())
      .post("/face-profiles/me")
      .send({ fileId: fileId("bbbbbbbbbbbbbbbbbbbb.jpg") })
      .expect(400);

    expect(response.body.message).toBe("FACE_CONSENT_REQUIRED");
    expect(received).toEqual([]);
  });

  test("attendance face video, for the punch it belongs to", async (): Promise<void> => {
    const video = Buffer.alloc(3 * 1024 * 1024, 7);
    bucket.objects.set("inbox/cccccccccccccccccccc.mp4", video);

    await request(app.getHttpServer())
      .post("/attendance/projects/p1/face-verifications/session-1/video")
      .send({ fileId: fileId("cccccccccccccccccccc.mp4"), pointCode: "MORNING_IN" })
      .expect(201);

    expect(received[0]).toMatchObject({ method: "verifyVideoFaceSession" });
    expect(received[0]!.args.slice(0, 4)).toEqual(["p1", "u1", "MORNING_IN", "session-1"]);
    expect(fileOf(received[0], 4)).toMatchObject({ mimetype: "video/mp4", size: 3 * 1024 * 1024 });
  });

  test("liveness test video", async (): Promise<void> => {
    bucket.objects.set("inbox/dddddddddddddddddddd.mp4", Buffer.from("video"));

    await request(app.getHttpServer())
      .post("/face-profiles/me/liveness-tests/session-2/video")
      .send({ fileId: fileId("dddddddddddddddddddd.mp4") })
      .expect(201);

    expect(received[0]).toMatchObject({ method: "verify" });
    expect(received[0]!.args.slice(0, 2)).toEqual(["u1", "session-2"]);
    expect(fileOf(received[0], 2)).toMatchObject({ mimetype: "video/mp4", size: 5 });
  });

  test("a video over the endpoint's 5 MB is turned away before any check is paid for", async (): Promise<void> => {
    bucket.objects.set("inbox/eeeeeeeeeeeeeeeeeeee.mp4", Buffer.alloc(5 * 1024 * 1024 + 1));

    const response = await request(app.getHttpServer())
      .post("/attendance/projects/p1/face-verifications/session-1/video")
      .send({ fileId: fileId("eeeeeeeeeeeeeeeeeeee.mp4"), pointCode: "MORNING_IN" })
      .expect(413);

    expect(response.body.message).toBe("UPLOAD_FILE_TOO_LARGE");
    expect(received).toEqual([]);
  });
});
