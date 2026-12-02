import { afterEach, describe, expect, test } from "vitest";

import Taro, { __setCloud, __setRequestHandler } from "./taro-mock";
import { ApiError, createApiClient } from "../src/services/apiClient";
import { createCloudTransport, createHttpTransport } from "../src/services/transport";

afterEach(() => {
  Taro.removeStorageSync("accessToken");
  Taro.removeStorageSync("refreshToken");
  __setCloud({});
});

describe("cloud transport", () => {
  test("sends the request through callContainer to the named service", async () => {
    const calls: unknown[] = [];
    __setCloud({
      callContainer: async (options: never) => {
        calls.push(options);
        return { statusCode: 201, data: { id: "p1" } };
      },
    });

    const response = await createCloudTransport("prod-2g8k", "hanbo-api")({
      path: "/attendance/projects/p%201/punch?mode=overtime",
      method: "POST",
      data: { pointCode: "MORNING_IN" },
      header: { Authorization: "Bearer tok-1" },
    });

    expect(response).toEqual({ statusCode: 201, data: { id: "p1" } });
    expect(calls).toEqual([
      {
        config: { env: "prod-2g8k" },
        path: "/attendance/projects/p%201/punch?mode=overtime",
        method: "POST",
        data: { pointCode: "MORNING_IN" },
        header: { Authorization: "Bearer tok-1", "X-WX-SERVICE": "hanbo-api" },
        timeout: 15000,
      },
    ]);
  });

  test("carries the sign-in refresh the same way a direct connection does", async () => {
    Taro.setStorageSync("accessToken", "old");
    Taro.setStorageSync("refreshToken", "r1");
    const paths: string[] = [];
    __setCloud({
      callContainer: async (options: never) => {
        const { header, path } = options as { header: Record<string, string>; path: string };
        paths.push(path);
        if (path === "/auth/refresh") return { statusCode: 200, data: { accessToken: "new" } };
        return header.Authorization === "Bearer old"
          ? { statusCode: 401, data: { message: "expired" } }
          : { statusCode: 200, data: { ok: true } };
      },
    });

    const client = createApiClient(createCloudTransport("prod-2g8k", "hanbo-api"));

    await expect(client.request("/me/projects")).resolves.toEqual({ ok: true });
    expect(paths).toEqual(["/me/projects", "/auth/refresh", "/me/projects"]);
    expect(Taro.getStorageSync("accessToken")).toBe("new");
  });

  test.each([
    [{ errCode: 102002, errMsg: "请求超时" }, "服务响应超时，请稍后重试。"],
    [{ errCode: -606001, errMsg: "请求包大小超过 100KB" }, "提交的内容过大，请精简后重试。"],
    [{ errCode: -606002, errMsg: "响应包大小超过 1MB" }, "返回的内容过大，请缩小查询范围后重试。"],
    [{ errCode: -601034, errMsg: "没有权限，请先开通云托管" }, "网络连接未完成，请检查网络后重试。"],
  ])("explains %j in the user's terms", async (failure: object, message: string) => {
    __setCloud({ callContainer: async () => Promise.reject(failure) });
    const client = createApiClient(createCloudTransport("prod-2g8k", "hanbo-api"));

    const outcome = await client.request("/me/projects").catch((error: unknown) => error);

    expect(outcome).toBeInstanceOf(ApiError);
    expect(outcome).toMatchObject({ statusCode: 0, message, responseBody: failure });
  });

  test("asks for a newer WeChat when callContainer does not exist", async () => {
    const client = createApiClient(createCloudTransport("prod-2g8k", "hanbo-api"));

    await expect(client.request("/me/projects")).rejects.toMatchObject({
      statusCode: 0,
      message: "当前微信版本过低，请升级微信后重试。",
    });
  });
});

describe("http transport", () => {
  test("requests the path under the server address", async () => {
    const calls: unknown[] = [];
    __setRequestHandler(async (options) => {
      calls.push(options);
      return { statusCode: 200, data: { ok: true } };
    });

    const response = await createHttpTransport("https://api.example.com")({
      path: "/health",
      method: "GET",
      header: {},
    });

    expect(response).toEqual({ statusCode: 200, data: { ok: true } });
    expect(calls).toEqual([{ url: "https://api.example.com/health", method: "GET", data: undefined, header: {} }]);
  });
});
