import { useDidShow } from "@tarojs/taro";
import { useCallback, useEffect, useState } from "react";

import { loadWorkScope, saveWorkScope } from "../services/work-scope";

/**
 * 工作台选的“职级＋范围”（scopeKey）。工作台和首页都是底部导航页，一直留着，
 * 所以每次显示都重新读一次本机，另一边改过的这边也跟上。
 */
export const useWorkScope = (
  userId: string | undefined,
): {
  readonly savedKey: string | null;
  readonly save: (key: string) => void;
} => {
  const read = (): string | null =>
    userId === undefined ? null : loadWorkScope(userId);
  const [savedKey, setSavedKey] = useState<string | null>(read);
  // 换了账号马上读那个账号的。
  useEffect(() => {
    setSavedKey(userId === undefined ? null : loadWorkScope(userId));
  }, [userId]);
  useDidShow(() => setSavedKey(read()));
  const save = useCallback(
    (key: string): void => {
      setSavedKey(key);
      if (userId !== undefined) saveWorkScope(userId, key);
    },
    [userId],
  );
  return { savedKey, save };
};
