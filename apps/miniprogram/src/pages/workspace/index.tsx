import { useEffect, useState } from "react";

import { CompanySuspendedNotice } from "../../components/company-suspended-notice";
import { RolePanel, ScopeChooser } from "../../components/role-panels/index";
import { scopeKey, scopeLine } from "../../components/role-panels/scope";
import {
  AppHeader,
  BottomNav,
  Row,
  Screen,
  SectionTitle,
  Sheet,
  StateView,
} from "../../components/ui/index";
import { useCachedRead } from "../../hooks/use-cached-read";
import { usePageRefresh } from "../../hooks/use-page-refresh";
import { useSessionGuard } from "../../hooks/use-session-guard";
import { useWorkScope } from "../../hooks/use-work-scope";
import { PANEL_LABELS } from "../../routing/features";
import { roleHomePanel, type PanelKey } from "../../routing/roleHome";
import { errorMessage } from "../../services/error-messages";
import {
  fetchPendingMakeups,
  type PendingMakeup,
} from "../../services/makeups";
import {
  fetchCompanyOverview,
  fetchMyRoleScopes,
  fetchProjectOverview,
} from "../../services/management";
import type {
  CompanyOverview,
  ProjectOverview,
  WorkRoleScope,
} from "../../services/management.types";
import { chinaToday } from "../../services/time";
import { pickWorkScope } from "../../services/work-scope";
import {
  fetchSystemOverview,
  type SystemOverview,
} from "../../services/workflows";
import {
  companyAdminStatuses,
  projectAdminStatuses,
  systemAdminStatuses,
} from "../home/home-model";
import { useSession } from "../../store/session";

// 每个职级的入口归在哪个标题下。
const GROUP_TITLE: Readonly<Record<PanelKey, string>> = {
  worker: "本人",
  teamLeader: "班组",
  projectAdmin: "项目",
  companyAdmin: "公司",
  systemAdmin: "平台",
  none: "",
};
const APPROVALS_URL = "/pages/team-makeups/index";

/**
 * 工作台只放管理的事，每个入口带一句说明。兼任几个职级的人在顶上切换。
 * 本人的项目、任务、考勤和补卡在“我的”里。
 */
export default function Workspace(): JSX.Element {
  useSessionGuard();
  const { state } = useSession();
  const { revision, refresh } = usePageRefresh();
  const [scopes, setScopes] = useState<readonly WorkRoleScope[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<boolean>(false);
  const userId = state.me?.user.id;
  // 选的职级记在本机（按账号分开），首页也跟着；重新打开还是上次的。
  const work = useWorkScope(userId);
  useEffect(() => {
    let cancelled = false;
    setError(null);
    void fetchMyRoleScopes()
      .then((rows) => {
        if (!cancelled) setScopes(rows);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorMessage(cause, "读取工作范围失败"));
      });
    return () => {
      cancelled = true;
    };
  }, [revision, userId]);
  // 选过的已经不在了（被撤职），就回到第一个，也就是最高职级。
  const selected: WorkRoleScope | undefined =
    scopes === null
      ? undefined
      : pickWorkScope<WorkRoleScope>(scopes, work.savedKey, scopeKey);
  const panel = roleHomePanel(selected?.roleCode ?? null);
  // 班组长的补卡审批后面写还有几条没批。和首页用同一份缓存，刚从首页过来不用再读。
  const teamId =
    selected?.roleCode === "TEAM_LEADER" && selected.scopeType === "TEAM"
      ? selected.scopeId
      : null;
  const pending = useCachedRead<readonly PendingMakeup[]>(
    userId === undefined || teamId === null
      ? null
      : `${userId}:team-pending-makeups:${teamId}`,
    () => fetchPendingMakeups(teamId ?? ""),
    revision,
  );
  const pendingCount = pending.data?.length ?? 0;
  // 项目管理员的补卡、违规、底照三项后面写待办数，和首页同一份概览缓存。
  const projectId =
    selected?.roleCode === "PROJECT_ADMIN" && selected.scopeType === "PROJECT"
      ? selected.scopeId
      : null;
  const date = chinaToday();
  const overview = useCachedRead<ProjectOverview>(
    userId === undefined || projectId === null
      ? null
      : `${userId}:project-overview:${projectId}:${date}`,
    () => fetchProjectOverview(projectId ?? "", date),
    revision,
  );
  // 公司管理员的补卡审批（只有你能批的）和调人申请后面写数，和公司首页同一份缓存。
  const companyId =
    selected?.roleCode === "COMPANY_ADMIN" && selected.scopeType === "COMPANY"
      ? selected.scopeId
      : null;
  const company = useCachedRead<CompanyOverview>(
    userId === undefined || companyId === null
      ? null
      : `${userId}:company-overview:${companyId}:${date}`,
    () => fetchCompanyOverview(companyId ?? "", date),
    revision,
  );
  // 超级管理员的平台管理、补卡审批后面写数，和平台首页同一份缓存。
  const platform = selected?.roleCode === "SYSTEM_ADMIN";
  const system = useCachedRead<SystemOverview>(
    userId === undefined || !platform ? null : `${userId}:system-overview`,
    fetchSystemOverview,
    revision,
  );
  const statuses =
    platform
      ? systemAdminStatuses(system.data?.todos ?? null)
      : companyId !== null
      ? companyAdminStatuses(company.data?.todos ?? null)
      : projectId !== null
      ? projectAdminStatuses(overview.data?.todos ?? null)
      : pendingCount > 0
        ? {
            [APPROVALS_URL]: {
              kind: "warn" as const,
              text: `${pendingCount} 条`,
            },
          }
        : undefined;

  return (
    <Screen header={<AppHeader title="工作台" />}>
      <CompanySuspendedNotice />
      {error ? (
        <StateView title="工作范围读取失败" sub={error} onRetry={refresh} />
      ) : scopes === null ? (
        <StateView title="正在读取工作范围" />
      ) : selected === undefined ? (
        <StateView
          kind="empty"
          title="还没有分配角色"
          sub="管理员给你分配角色以后，这里会出现你能管的事。"
        />
      ) : choosing ? (
        <ScopeChooser
          title="选择职级和范围"
          scopes={scopes}
          current={selected}
          showRole
          onChoose={(scope) => {
            work.save(scopeKey(scope));
            setChoosing(false);
          }}
          onCancel={() => setChoosing(false)}
        />
      ) : (
        <>
          <Sheet gap>
            <Row
              title={PANEL_LABELS[panel]}
              sub={scopeLine(selected)}
              value={scopes.length > 1 ? "切换" : undefined}
              chevron={scopes.length > 1}
              onClick={scopes.length > 1 ? () => setChoosing(true) : undefined}
            />
          </Sheet>
          <SectionTitle>{GROUP_TITLE[panel]}</SectionTitle>
          <RolePanel
            panel={panel}
            scope={selected}
            statuses={statuses}
          />
        </>
      )}
      <BottomNav active="workspace" />
    </Screen>
  );
}
