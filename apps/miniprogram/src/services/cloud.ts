import Taro from "@tarojs/taro";

import { CLOUD_ENV, CLOUD_RUN } from "../config/env";

type CloudConfig = { readonly env: string };

/** wx.cloud, typed for what this app uses on WeChat cloud hosting. Taro's typings stop short of callContainer. */
export type CloudApi = {
  init(config: CloudConfig): void;
  callContainer(options: {
    readonly config: CloudConfig;
    readonly path: string;
    readonly method: string;
    readonly data?: unknown;
    readonly header: Record<string, string>;
    readonly timeout: number;
  }): Promise<{ readonly statusCode: number; readonly data: unknown }>;
  uploadFile(options: {
    readonly cloudPath: string;
    readonly filePath: string;
    readonly config: CloudConfig;
  }): Promise<{ readonly fileID: string }>;
};

/** callContainer needs base library 2.23.0; an older WeChat has no way to reach the service. */
export class CloudUnavailableError extends Error {
  constructor() {
    super("当前微信版本过低，请升级微信后重试。");
    this.name = "CloudUnavailableError";
  }
}

/** One wx.cloud method, or the reason it cannot be used. */
export const cloudApi = <Name extends keyof CloudApi>(name: Name): CloudApi[Name] => {
  const cloud = (Taro as unknown as { readonly cloud?: Partial<CloudApi> }).cloud;
  const method = cloud?.[name];
  if (typeof method !== "function") throw new CloudUnavailableError();
  return method.bind(cloud) as CloudApi[Name];
};

/** Once at launch, before the first request. A WeChat that is too old is reported by that request instead. */
export const initCloud = (): void => {
  if (!CLOUD_RUN) return;
  try {
    cloudApi("init")({ env: CLOUD_ENV });
  } catch (reason: unknown) {
    console.warn("CLOUD_INIT_FAILED", reason);
  }
};
