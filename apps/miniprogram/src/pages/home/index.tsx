import { useDidShow } from "@tarojs/taro";
import { useCallback, useState } from "react";

import { scopeKey } from "../../components/role-panels/scope";
import {
  AppHeader,
  BottomNav,
  Screen,
  SkeletonRows,
  SkeletonSign,
} from "../../components/ui/index";
import { WorkerHome } from "../../components/worker-home";
import { API_BASE_URL, FRONTEND_DEMO } from "../../config/env";
import { useCachedRead } from "../../hooks/use-cached-read";
import { useSessionGuard } from "../../hooks/use-session-guard";
import { useWorkScope } from "../../hooks/use-work-scope";
import { roleHomePanel } from "../../routing/roleHome";
import { fetchMyRoleScopes } from "../../services/management";
import type { WorkRoleScope } from "../../services/management.types";
import { useSession } from "../../store/session";

import { homeWorkScope } from "./home-model";
import { CompanyAdminHome } from "./views/company-admin";
import { LeaderHome } from "./views/leader";
import { NoRoleHome } from "./views/no-role";
import { APP_NAME } from "./views/parts";
import { ProjectAdminHome } from "./views/project-admin";
import { SystemAdminHome } from "./views/system-admin";

/**
 * 首页按工作台选的职级和范围显示，没选过就按最高职级：每个职级一个视图，
 * 都是根页面（页头不带返回，底部是导航）。
 */
export default function Home(): JSX.Element {
  useSessionGuard();
  const { state, phase } = useSession();
  const me = state.me;
  const userId = me?.user.id;
  // 每次回到首页都重新读工作台的选择，范围列表也核对一下（30 秒内直接用缓存）。
  const work = useWorkScope(userId);
  const [shown, setShown] = useState<number>(0);
  useDidShow(() => setShown((count) => count + 1));
  // 只有选过才要核对范围列表；和各首页同一份缓存。
  const scopes = useCachedRead<readonly WorkRoleScope[]>(
    userId === undefined || work.savedKey === null
      ? null
      : `${userId}:role-scopes`,
    fetchMyRoleScopes,
    shown,
    "工作范围没读到，请重试。",
  );
  const { save } = work;
  const onChooseScope = useCallback(
    (scope: WorkRoleScope): void => save(scopeKey(scope)),
    [save],
  );
  if (me === null)
    // 会话还没读回来（或正要跳去登录）：先把版面站住。
    return (
      <Screen header={<AppHeader title={APP_NAME} />}>
        <SkeletonSign />
        <SkeletonRows rows={3} gap />
        <BottomNav active="home" />
      </Screen>
    );
  // 换了账号就重新开始，不带着上一个人的选择和状态。
  const key = `${FRONTEND_DEMO}:${API_BASE_URL}:${me.user.id}`;
  const chosen = homeWorkScope({
    highestRoleCode: me.roles.highestRoleCode,
    savedKey: work.savedKey,
    scopes: scopes.data,
    assignments: me.roles.assignments,
  });
  switch (roleHomePanel(chosen.roleCode)) {
    case "worker":
      return <WorkerHome key={`${key}:${phase}`} userId={me.user.id} />;
    case "teamLeader":
      return (
        <LeaderHome
          key={key}
          me={me}
          scopeId={chosen.scopeId}
          onChooseScope={onChooseScope}
        />
      );
    case "projectAdmin":
      return (
        <ProjectAdminHome
          key={key}
          me={me}
          scopeId={chosen.scopeId}
          onChooseScope={onChooseScope}
        />
      );
    case "companyAdmin":
      return (
        <CompanyAdminHome
          key={key}
          me={me}
          scopeId={chosen.scopeId}
          onChooseScope={onChooseScope}
        />
      );
    case "systemAdmin":
      return <SystemAdminHome key={key} me={me} />;
    case "none":
      return <NoRoleHome />;
  }
}
