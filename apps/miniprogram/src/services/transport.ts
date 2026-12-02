import Taro from "@tarojs/taro";

import { API_BASE_URL, CLOUD_ENV, CLOUD_RUN, CLOUD_SERVICE } from "../config/env";

import { cloudApi, CloudUnavailableError } from "./cloud";

export type TransportRequest = {
  readonly path: string;
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly data?: unknown;
  readonly header: Record<string, string>;
};
export type TransportResponse = {
  readonly statusCode: number;
  readonly data: unknown;
};
/** How one request reaches the API. Everything above it (sign-in refresh, error copy) is shared. */
export type Transport = (
  request: TransportRequest,
) => Promise<TransportResponse>;

/** A server address: the test server, or a computer on the same network. */
export const createHttpTransport =
  (baseUrl: string): Transport =>
  ({ path, method, data, header }) =>
    Taro.request({ url: `${baseUrl}${path}`, method, data, header });

// WeChat refuses a longer timeout for callContainer.
const CLOUD_TIMEOUT_MS = 15_000;

/** WeChat cloud hosting: the request travels inside WeChat, so no server domain is configured. */
export const createCloudTransport =
  (env: string, service: string): Transport =>
  async ({ path, method, data, header }) => {
    const response = await cloudApi("callContainer")({
      config: { env },
      path,
      method,
      data,
      header: { ...header, "X-WX-SERVICE": service },
      timeout: CLOUD_TIMEOUT_MS,
    });
    return { statusCode: response.statusCode, data: response.data };
  };

const CLOUD_FAILURES: Readonly<Record<number, string>> = {
  102002: "服务响应超时，请稍后重试。",
  [-606001]: "提交的内容过大，请精简后重试。",
  [-606002]: "返回的内容过大，请缩小查询范围后重试。",
};

/** What to tell the user when a request never got an answer. */
export const transportFailureMessage = (cause: unknown): string => {
  if (cause instanceof CloudUnavailableError) return cause.message;
  const code: unknown =
    typeof cause === "object" && cause !== null && "errCode" in cause
      ? cause.errCode
      : null;
  return (
    (typeof code === "number" ? CLOUD_FAILURES[code] : undefined) ??
    "网络连接未完成，请检查网络后重试。"
  );
};

/** The transport this build was configured for. Chosen on first use, so the demo build never needs one. */
export const defaultTransport = (): Transport =>
  CLOUD_RUN
    ? createCloudTransport(CLOUD_ENV, CLOUD_SERVICE)
    : createHttpTransport(API_BASE_URL);
