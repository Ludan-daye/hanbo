import { describe, expect, test } from "vitest";

import { loadEnv } from "../src/config/env.js";

const baseEnv = (): NodeJS.ProcessEnv => ({
  AUTH_REFRESH_TOKEN_TTL_SECONDS: "2592000",
  API_PORT: "3000",
  DATABASE_URL: "postgresql://construction:construction@localhost:5432/construction_personnel?schema=public",
  FACE_SERVICE_API_KEY: "face-service-key",
  FACE_SERVICE_BASE_URL: "http://localhost:8000",
  JWT_ACCESS_TOKEN_SECRET: "test-jwt-secret-with-at-least-32-characters",
  JWT_ACCESS_TOKEN_TTL_SECONDS: "900",
  NODE_ENV: "development",
  OBJECT_STORAGE_ACCESS_KEY: "object-storage-access-key",
  OBJECT_STORAGE_BUCKET: "construction-personnel",
  OBJECT_STORAGE_ENDPOINT: "http://localhost:9000",
  OBJECT_STORAGE_SECRET_KEY: "object-storage-secret-key",
  WECHAT_APP_ID: "wechat-app-id",
  WECHAT_APP_SECRET: "wechat-app-secret"
});

describe("loadEnv", () => {
  test("runs outside WeChat cloud hosting unless told otherwise", () => {
    const env = loadEnv(baseEnv());
    expect(env.WX_CLOUD_RUN).toBe(false);
    expect(env.WX_CLOUD_REGION).toBe("ap-shanghai");
    expect(env.WX_CLOUD_SKIP_LOGIN_CODE_CHECK).toBe(false);
  });

  test("refuses to start on WeChat cloud hosting without a bucket to keep files in", () => {
    expect(() => loadEnv({ ...baseEnv(), WX_CLOUD_RUN: "true" })).toThrow("WX_CLOUD_BUCKET");
    expect(loadEnv({ ...baseEnv(), WX_CLOUD_BUCKET: "7072-prod-1300000000", WX_CLOUD_RUN: "true" }).WX_CLOUD_RUN).toBe(true);
  });

  test("defaults WECHAT_DEV_LOGIN to false and CORS_ALLOWED_ORIGINS to empty", () => {
    const env = loadEnv(baseEnv());
    expect(env.WECHAT_DEV_LOGIN).toBe(false);
    expect(env.CORS_ALLOWED_ORIGINS).toBe("");
  });

  test("parses WECHAT_DEV_LOGIN=true in non-production", () => {
    const env = loadEnv({ ...baseEnv(), WECHAT_DEV_LOGIN: "true" });
    expect(env.WECHAT_DEV_LOGIN).toBe(true);
  });

  test("rejects WECHAT_DEV_LOGIN=true when NODE_ENV is production", () => {
    expect(() => loadEnv({ ...baseEnv(), NODE_ENV: "production", WECHAT_DEV_LOGIN: "true" })).toThrow();
  });

  test("defaults FACE_SCORE_THRESHOLD to 80 and FACE_DEV_STUB to false", () => {
    const env = loadEnv(baseEnv());
    expect(env.FACE_SCORE_THRESHOLD).toBe(80);
    expect(env.FACE_DEV_STUB).toBe(false);
    expect(env.FACE_DEV_STUB_SCORE).toBe(95);
  });

  test("rejects FACE_DEV_STUB=true when NODE_ENV is production", () => {
    expect(() => loadEnv({ ...baseEnv(), NODE_ENV: "production", FACE_DEV_STUB: "true" })).toThrow();
  });
});
