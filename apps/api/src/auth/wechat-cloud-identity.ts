export type WechatIdentity = { readonly openid: string; readonly unionid?: string };

type Headers = Record<string, string | string[] | undefined>;

const single = (headers: Headers, name: string): string => {
  const value = headers[name];
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
};

/**
 * Who WeChat says is calling. Cloud hosting adds these headers to callContainer requests, and
 * x-wx-source marks a request that came through WeChat. Whether a caller outside WeChat could set
 * them depends on the platform and on the service's public access being off, so the login does not
 * rest on them alone: the caller's login code has to name the same person.
 */
export const wechatCloudIdentity = (headers: Headers, appId: string): WechatIdentity | null => {
  const openid = single(headers, "x-wx-openid");
  if (openid.length === 0 || single(headers, "x-wx-source").length === 0) return null;
  const callerAppId = single(headers, "x-wx-appid");
  if (callerAppId.length > 0 && callerAppId !== appId) return null;
  const unionid = single(headers, "x-wx-unionid");
  return unionid.length === 0 ? { openid } : { openid, unionid };
};
