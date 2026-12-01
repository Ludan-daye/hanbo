import { describe, expect, test } from "vitest";

import { cloudTarget } from "../scripts/weapp-cloud-target.mjs";

describe("cloudTarget", () => {
  test("names the cloud hosting environment and service the build will call", () => {
    expect(cloudTarget({ "cloud-env": "prod-2g8kabc123", "cloud-service": "hanbo-api" })).toEqual({
      env: "prod-2g8kabc123",
      service: "hanbo-api",
    });
  });

  test.each([
    [{}],
    [{ "cloud-env": "prod-2g8kabc123" }],
    [{ "cloud-service": "hanbo-api" }],
    [{ "cloud-env": "", "cloud-service": "hanbo-api" }],
  ])("needs both values: %j", (values) => {
    expect(() => cloudTarget(values)).toThrow("--cloud-env");
  });

  test.each(["prod 2g8k", "prod/2g8k", "https://prod-2g8k"])("refuses %j as an environment id", (env) => {
    expect(() => cloudTarget({ "cloud-env": env, "cloud-service": "hanbo-api" })).toThrow("环境 ID");
  });

  test("never builds the production client with the test sign-in", () => {
    expect(() => cloudTarget({ "cloud-env": "prod-2g8k", "cloud-service": "hanbo-api", "test-login": true })).toThrow(
      "测试登录",
    );
  });
});
