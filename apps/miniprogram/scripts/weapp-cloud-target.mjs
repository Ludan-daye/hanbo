// @ts-check
/**
 * The WeChat cloud hosting environment and service a production build calls.
 * @param {{ "cloud-env"?: string, "cloud-service"?: string, "test-login"?: boolean }} values
 * @returns {{ env: string, service: string }}
 */
export const cloudTarget = (values) => {
  const env = values["cloud-env"] ?? "";
  const service = values["cloud-service"] ?? "";
  if (env.length === 0 || service.length === 0) {
    throw new Error("需要同时给出 --cloud-env <环境 ID> 和 --cloud-service <服务名>，都在微信云托管控制台里能看到。");
  }
  if (!/^[A-Za-z0-9-]+$/.test(env)) throw new Error(`环境 ID 只含字母、数字和短横线，例如 prod-2g8kabc123。收到的是：${env}`);
  if (!/^[A-Za-z0-9_-]+$/.test(service)) throw new Error(`服务名只含字母、数字、下划线和短横线。收到的是：${service}`);
  if (values["test-login"] === true) throw new Error("云托管是正式环境，不能带测试登录入口。去掉 --test-login。");
  return { env, service };
};
