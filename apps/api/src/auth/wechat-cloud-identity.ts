export type WechatIdentity = { readonly openid: string; readonly unionid?: string };

type Headers = Record<string, string | string[] | undefined>;

const single = (headers: Headers, name: string): string => {
  const value = headers[name];
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
};

/**
 * Who WeChat says is calling. Cloud hosting adds these headers to callContainer requests, and
 * x-wx-source marks a request that really came through WeChat. They can only be trusted while
 * the service's public access is switched off, which the deployment guide requires.
 */
export const wechatCloudIdentity = (headers: Headers): WechatIdentity | null => {
  const openid = single(headers, "x-wx-openid");
  if (openid.length === 0 || single(headers, "x-wx-source").length === 0) return null;
  const unionid = single(headers, "x-wx-unionid");
  return unionid.length === 0 ? { openid } : { openid, unionid };
};
