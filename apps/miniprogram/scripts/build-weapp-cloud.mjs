// @ts-check
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cloudTarget } from "./weapp-cloud-target.mjs";

// Build the production mini program: requests go through wx.cloud.callContainer to WeChat cloud
// hosting, so there is no server address and never a test sign-in. Output: apps/miniprogram/dist-weapp.
const { values } = parseArgs({
  options: { "cloud-env": { type: "string" }, "cloud-service": { type: "string" }, "test-login": { type: "boolean" } },
  strict: true,
  allowPositionals: false,
});
const target = cloudTarget(values);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const env = { ...process.env, TARO_APP_DATA_MODE: "http", TARO_APP_TEST_LOGIN: "false", TARO_APP_CLOUD_ENV: target.env, TARO_APP_CLOUD_SERVICE: target.service };
delete env.TARO_APP_API_BASE_URL;
const build = spawnSync("corepack", ["pnpm", "--filter", "@construction/miniprogram", "build:weapp"], { cwd: root, env, stdio: "inherit" });
if (build.error) throw build.error;
if (build.status !== 0) throw new Error(`WeChat build failed with exit code ${build.status}. Fix the build error above.`);
console.info(JSON.stringify({
  message: "Cloud hosting build ready",
  cloudEnv: target.env,
  cloudService: target.service,
  output: resolve(root, "apps/miniprogram/dist-weapp"),
  next: "Open apps/miniprogram in WeChat DevTools and upload, or run the DevTools CLI upload command.",
}, null, 2));
