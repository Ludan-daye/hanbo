import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { AppModule } from "../src/app.module.js";
import { provisionTestAccounts } from "../src/auth/provision-test-accounts.js";
import { TEST_ACCOUNTS, TEST_ACCOUNT_CODES } from "../src/auth/test-accounts.js";
import { API_ENV } from "../src/config/env.module.js";
import type { ApiEnv } from "../src/config/env.js";
import { PrismaService } from "../src/infrastructure/database/prisma.service.js";
import { LocalDiskStorage } from "../src/infrastructure/storage/local-disk-storage.js";

describe.skipIf(process.env.DATABASE_FOUNDATION_TEST_URL === undefined)("test login with real HTTP and database", () => {
  let app: INestApplication;
  let database: PrismaService;
  let uploads: string;

  beforeAll(async (): Promise<void> => {
    const url: string | undefined = process.env.DATABASE_FOUNDATION_TEST_URL;
    if (url === undefined || !new URL(url).searchParams.get("schema")?.startsWith("database_foundation_"))
      throw new Error("Run test:database against an isolated local schema.");
    uploads = await mkdtemp(join(tmpdir(), "hanbo-test-login-"));
    vi.stubEnv("DATABASE_URL", url);
    vi.stubEnv("UPLOADS_DIR", uploads);
    vi.stubEnv("DEPLOYMENT_ENV", "test");
    vi.stubEnv("TEST_LOGIN_ENABLED", "true");
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    await app.listen(0, "127.0.0.1");
    database = app.get(PrismaService);
    for (const code of TEST_ACCOUNT_CODES) {
      const account = TEST_ACCOUNTS[code];
      // The projectless worker is created by provisioning itself.
      if (account.projectless === true) continue;
      const role = await database.role.findUniqueOrThrow({ where: { code: account.roleCode } });
      await database.user.create({ data: {
        openid: code, isBound: true,
        roles: { create: { roleId: role.id, scopeId: "database-test-project", scopeType: "PROJECT" } },
        ...(code === "dev-worker"
          ? { workerProfile: { create: { encryptedName: "legacy-placeholder", phone: account.phone,
              employmentStatus: "ACTIVE", realNameStatus: "PENDING", faceProfileStatus: "PENDING", workType: "木工" } } }
          : { managerProfile: { create: { name: account.name, phone: account.phone, status: "ACTIVE" } } }),
      } });
    }
    await provisionTestAccounts(database, app.get<ApiEnv>(API_ENV).PERSONNEL_ENCRYPTION_KEY, new LocalDiskStorage(uploads));
  });

  afterAll(async (): Promise<void> => {
    if (app !== undefined) await app.close();
    if (uploads !== undefined) await rm(uploads, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  test("the projectless worker gets its own openid and survives a second provisioning", async (): Promise<void> => {
    const user = await database.user.findUniqueOrThrow({ where: { openid: "test-login-worker-2" }, include: { roles: true, workerProfile: true } });
    expect(user).toMatchObject({ isBound: false, phone: TEST_ACCOUNTS["dev-worker-2"].phone, roles: [], workerProfile: null });
    expect(await database.user.count({ where: { openid: "dev-worker-2" } })).toBe(0);
    await provisionTestAccounts(database, app.get<ApiEnv>(API_ENV).PERSONNEL_ENCRYPTION_KEY, new LocalDiskStorage(uploads));
    expect(await database.user.count({ where: { openid: "test-login-worker-2" } })).toBe(1);
  });

  test("without file storage it prepares the identities and leaves avatars as they are", async (): Promise<void> => {
    const before = await database.user.findUniqueOrThrow({ where: { openid: "dev-team" } });
    await database.user.update({ where: { id: before.id }, data: { avatarContentType: null, avatarObjectKey: null, nickname: null } });
    try {
      await provisionTestAccounts(database, app.get<ApiEnv>(API_ENV).PERSONNEL_ENCRYPTION_KEY, null);
      const after = await database.user.findUniqueOrThrow({ where: { openid: "dev-team" } });
      expect(after).toMatchObject({ avatarContentType: null, avatarObjectKey: null, nickname: TEST_ACCOUNTS["dev-team"].name, phone: TEST_ACCOUNTS["dev-team"].phone });
    } finally {
      await database.user.update({ where: { id: before.id }, data: { avatarContentType: before.avatarContentType, avatarObjectKey: before.avatarObjectKey } });
    }
  });

  test("rejects unknown accounts, unexpected fields and incomplete profiles", async (): Promise<void> => {
    const server = app.getHttpServer();
    const sessionCount: number = await database.userSession.count();
    await request(server).post("/auth/test/login").send({ account: "real-wechat-account" }).expect(400);
    await request(server).post("/auth/test/login").send({ account: "dev-worker", passcode: "unexpected" }).expect(400);
    const user = await database.user.findUniqueOrThrow({ where: { openid: "dev-worker" } });
    await database.user.update({ where: { id: user.id }, data: { encryptedRealName: null } });
    await request(server).post("/auth/test/login").send({ account: "dev-worker" }).expect(403);
    await database.user.update({ where: { id: user.id }, data: { encryptedRealName: user.encryptedRealName } });
    expect(await database.userSession.count()).toBe(sessionCount);
  });

  test.each(TEST_ACCOUNT_CODES)("%s logs in, saves its matching identity, refreshes and logs out", async (account): Promise<void> => {
    const server = app.getHttpServer();
    const login = await request(server).post("/auth/test/login").send({ account }).expect(201);
    expect(login.headers["cache-control"]).toBe("no-store");
    const token: string = login.body.accessToken;
    const me = await request(server).get("/auth/me").auth(token, { type: "bearer" }).expect(200);
    const projectless = TEST_ACCOUNTS[account].projectless === true;
    // dev-worker-2 starts in no project: unbound, no role, ready to take a temporary invitation.
    expect(me.body.roles.highestRoleCode).toBe(projectless ? null : TEST_ACCOUNTS[account].roleCode);
    if (projectless) expect(me.body.user.isBound).toBe(false);
    expect(me.headers["cache-control"]).toBe("no-store");
    await request(server).get("/auth/me").auth(token, { type: "bearer" }).expect(200);
    const profile = await request(server).get("/account/profile").auth(token, { type: "bearer" }).expect(200);
    expect(profile.body.realName).toBe(TEST_ACCOUNTS[account].name);
    expect(profile.body.avatarDataUrl).toMatch(/^data:image\/png;base64,/);
    const saved = await request(server).put("/account/profile").auth(token, { type: "bearer" })
      .send({ realName: profile.body.realName, nickname: profile.body.nickname, phone: profile.body.phone }).expect(200);
    expect(saved.body.realName).toBe(TEST_ACCOUNTS[account].name);
    if (account === "dev-worker") {
      const blocked = await request(server).get("/me/projects").auth(token, { type: "bearer" }).expect(403);
      expect(blocked.body.message).toBe("WORKER_REGISTRATION_REQUIRED");
      await request(server).put("/account/worker-registration").auth(token, { type: "bearer" }).send({
        idNumber: "110105194912310011", residentialAddress: "测试市测试街道 2 号",
        emergencyContactName: "测试联系人", emergencyContactPhone: "13800000884",
        hasLongTermMedication: false, medicationDetails: "", hasPersonalInsurance: false, insuranceDetails: "",
        payrollBankCard: "6222020000000000000",
      }).expect(200);
    }
    if (!projectless) await request(server).get("/me/projects").auth(token, { type: "bearer" }).expect(200);
    const refreshed = await request(server).post("/auth/refresh").send({ refreshToken: login.body.refreshToken }).expect(201);
    await request(server).get("/auth/me").auth(refreshed.body.accessToken, { type: "bearer" }).expect(200);
    await request(server).post("/auth/logout").auth(token, { type: "bearer" }).expect(201);
    await request(server).post("/auth/refresh").send({ refreshToken: login.body.refreshToken }).expect(401);
    await request(server).get("/auth/me").auth(token, { type: "bearer" }).expect(401);
  });

  test.each([
    { deployment: "production", enabled: false },
    { deployment: "production", enabled: true },
    { deployment: "test", enabled: false },
  ])("test-login is unavailable in $deployment with enabled=$enabled", async ({ deployment, enabled }): Promise<void> => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(API_ENV).useValue({ ...app.get<ApiEnv>(API_ENV), DEPLOYMENT_ENV: deployment, TEST_LOGIN_ENABLED: enabled }).compile();
    const disabled: INestApplication = module.createNestApplication();
    try {
      await disabled.listen(0, "127.0.0.1");
      await request(disabled.getHttpServer()).post("/auth/test/login").send({ account: "dev-worker" }).expect(404);
    } finally { await disabled.close(); }
  });
});
