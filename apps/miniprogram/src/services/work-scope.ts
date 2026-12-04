import Taro from "@tarojs/taro";

// 兼任几个职级的人在工作台顶上选的“职级＋范围”，记在本机、按账号分开，首页也跟着它显示。
// 重新打开小程序还是上次的选择；选过的已经不在了（被撤职、换了账号），就回到最高职级。

const storageKey = (userId: string): string => `workScope:v1:${userId}`;

/** 记下这个账号选的范围（键见 role-panels/scope 的 scopeKey）。本机存储用不了时，这次照常用，只是不记住。 */
export const saveWorkScope = (userId: string, key: string): void => {
  try {
    Taro.setStorageSync(storageKey(userId), key);
  } catch {
    // 记不住不影响这次使用。
  }
};

/** 这个账号上次选的范围；没选过或读不到时是 null。 */
export const loadWorkScope = (userId: string): string | null => {
  try {
    const stored: unknown = Taro.getStorageSync(storageKey(userId));
    return typeof stored === "string" && stored.length > 0 ? stored : null;
  } catch {
    return null;
  }
};

/** 选过的还在就用它，否则用第一个（列表按职级从高到低，第一个就是最高职级）；列表为空时没有。 */
export const pickWorkScope = <T>(
  scopes: readonly T[],
  savedKey: string | null,
  keyOf: (scope: T) => string,
): T | undefined =>
  (savedKey === null
    ? undefined
    : scopes.find((scope) => keyOf(scope) === savedKey)) ?? scopes[0];
