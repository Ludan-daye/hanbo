import { z } from "zod";

// Inside a WeChat cloud hosting container the open API service answers this plain-HTTP address
// with short-lived credentials for the environment's bucket. It needs「开放接口服务」switched on.
export const WX_CLOUD_CREDENTIALS_ENDPOINT = "http://api.weixin.qq.com/_/cos/getauth";

export type WxCloudFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type WxCloudCredentials = {
  readonly ExpiredTime: number;
  readonly SecurityToken: string;
  readonly TmpSecretId: string;
  readonly TmpSecretKey: string;
};

const credentialsSchema = z.object({
  ExpiredTime: z.coerce.number().positive(),
  TmpSecretId: z.string().min(1),
  TmpSecretKey: z.string().min(1),
  Token: z.string().min(1),
});

/**
 * Credentials that are fetched on first use and again two minutes before they expire.
 * A failed fetch is not remembered, so the next call tries again.
 */
export const createCredentialSource = (
  fetchCredentials: () => Promise<WxCloudCredentials>,
  nowSeconds: () => number = (): number => Date.now() / 1000,
): (() => Promise<WxCloudCredentials>) => {
  let current: WxCloudCredentials | null = null;
  return async (): Promise<WxCloudCredentials> => {
    if (current === null || current.ExpiredTime - 120 <= nowSeconds()) current = await fetchCredentials();
    return current;
  };
};

export const fetchWxCloudCredentials = async (fetchImplementation: WxCloudFetch): Promise<WxCloudCredentials> => {
  const response = await fetchImplementation(WX_CLOUD_CREDENTIALS_ENDPOINT, { signal: AbortSignal.timeout(5000) });
  const result = credentialsSchema.safeParse(await response.json().catch((): null => null));

  // The body is never echoed: on success it is the secret itself.
  if (!result.success) {
    throw new Error(JSON.stringify({ message: "WX_CLOUD_CREDENTIALS_UNAVAILABLE", status: response.status }));
  }

  return {
    ExpiredTime: result.data.ExpiredTime,
    SecurityToken: result.data.Token,
    TmpSecretId: result.data.TmpSecretId,
    TmpSecretKey: result.data.TmpSecretKey,
  };
};
