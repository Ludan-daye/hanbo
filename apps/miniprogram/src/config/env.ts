export const API_BASE_URL: string = process.env.TARO_APP_API_BASE_URL || "http://localhost:3000";
export const FRONTEND_DEMO: boolean = process.env.TARO_APP_DATA_MODE === "demo";
// 微信云托管：两项都填了，请求就走微信内部通道（wx.cloud.callContainer），不再用上面的地址。
export const CLOUD_ENV: string = process.env.TARO_APP_CLOUD_ENV || "";
export const CLOUD_SERVICE: string = process.env.TARO_APP_CLOUD_SERVICE || "";
export const CLOUD_RUN: boolean = !FRONTEND_DEMO && CLOUD_ENV.length > 0 && CLOUD_SERVICE.length > 0;
export const TEST_LOGIN_ENABLED: boolean = !FRONTEND_DEMO && process.env.TARO_APP_TEST_LOGIN === "true";
export const ACCESS_TOKEN_KEY: string = FRONTEND_DEMO ? "demoAccessToken" : "accessToken";
export const REFRESH_TOKEN_KEY: string = FRONTEND_DEMO ? "demoRefreshToken" : "refreshToken";
