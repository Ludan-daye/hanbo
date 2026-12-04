import { View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useEffect, useState } from "react";

import { MemberRoleEditor } from "../../components/member-role-editor";
import {
  DateRow,
  SelectRow,
} from "../../components/member-role-editor/form-rows";
import {
  joinText,
  personInitial,
} from "../../components/member-role-editor/person-text";
import {
  BottomBar,
  Button,
  Check,
  Chips,
  FormInput,
  FormRow,
  FormSwitch,
  Links,
  Notice,
  PageHeader,
  Row,
  Screen,
  SearchField,
  SectionTitle,
  Sheet,
  SignLine,
  SkeletonRows,
  StateView,
} from "../../components/ui/index";
import { useManagedProjectId } from "../../hooks/use-management-scope";
import { canGrantProjectAdmin } from "../../routing/projectAdmin";
import { useSessionGuard } from "../../hooks/use-session-guard";
import { participantPermissionRole } from "../../routing/permissionLevels";
import type {
  ManagedParticipant,
  MemberRoleAssignment,
  ParticipantPage,
  ProjectTeam,
  ReuseProject,
} from "../../services/management.types";
import { fetchProjectTeams } from "../../services/management";
import {
  fetchParticipantPage,
  fetchProject,
  fetchReuseProjects,
  reusePerson,
} from "../../services/workflows";
import { chinaToday, formatChinaDate } from "../../services/time";
import {
  fetchProjectTransfers,
  fetchTransferCandidates,
  fetchTransferSources,
  requestTransfer,
  transferStatusLabel,
  type TransferMode,
  type TransferRequest,
} from "../../services/transfers";

const TRANSFER_MODES: ReadonlyArray<{ readonly value: TransferMode; readonly label: string }> = [
  { value: "MOVE", label: "调走" },
  { value: "CONCURRENT", label: "兼任" },
];
import { useSession } from "../../store/session";
import { errorMessage } from "../../services/error-messages";

import {
  arrangedFields,
  personName,
  reuseBody,
  reuseResultSummary,
  reuseSummaryHeadline,
  sharedArrangement,
  sourceStatus,
  submitEach,
  toggleSelection,
  type ReuseArrangement,
} from "./reuse-view";

/**
 * 来源项目：自己也管的项目直接复用；本公司别的项目要向公司管理员申请（决定 6）。
 */
type SourceProject = ReuseProject & { readonly request: boolean };


export default function PersonReuse(): JSX.Element {
  useSessionGuard();
  const { state } = useSession();
  const projectId: string | null = useManagedProjectId(state.me);
  const initialTeamId: string | undefined = Taro.useRouter().params.teamId;
  // 两步：先勾人（可以多个），再给他们一起安排岗位。同一个页面里切换。
  const [step, setStep] = useState<"pick" | "arrange">("pick");
  const [sources, setSources] = useState<readonly SourceProject[] | null>(null);
  const [transfers, setTransfers] = useState<readonly TransferRequest[]>([]);
  const [sourcesAttempt, setSourcesAttempt] = useState<number>(0);
  const [targetName, setTargetName] = useState<string | null>(null);
  const [revision, setRevision] = useState<number>(0);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [teams, setTeams] = useState<readonly ProjectTeam[]>([]);
  const [teamId, setTeamId] = useState<string | null>(initialTeamId ?? null);
  const [people, setPeople] = useState<ParticipantPage | null>(null);
  const [selected, setSelected] = useState<readonly ManagedParticipant[]>([]);
  const [roles, setRoles] = useState<readonly MemberRoleAssignment[]>([
    { roleCode: "WORKER", teamId: null },
  ]);
  const [role, setRole] = useState<string>("");
  const [searchInput, setSearchInput] = useState<string>("");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState<number>(1);
  const [enteredAt, setEnteredAt] = useState<string>(new Date().toISOString());
  const [requiresAttendance, setRequiresAttendance] = useState<boolean>(true);
  // 向公司申请时选调走（默认，原项目办退场）还是兼任（Q11）。
  const [mode, setMode] = useState<TransferMode>("MOVE");
  const [busy, setBusy] = useState<boolean>(false);
  // 逐个办理时已经办完几个，按钮上显示进度。
  const [progress, setProgress] = useState<number>(0);
  // 有人没成功时留在安排页，写明谁没成功、为什么；成功的已从名单里拿掉。
  const [summary, setSummary] = useState<ReturnType<typeof reuseResultSummary> | null>(null);
  // 提交后停在结果上说清楚办成了什么，不再一声不响地退回去。
  const [done, setDone] = useState<{ readonly title: string; readonly sub: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 点过“加入本项目”、没通过检查之后，把有问题的行标出来。
  const [checked, setChecked] = useState<boolean>(false);
  useEffect(() => {
    if (!projectId) return;
    let cancelled: boolean = false;
    void Promise.all([
      fetchReuseProjects(projectId),
      fetchTransferSources(projectId),
      fetchProjectTeams(projectId),
      fetchProject(projectId),
      // 申请记录没读到不挡选人。
      fetchProjectTransfers(projectId).catch(
        (): readonly TransferRequest[] => [],
      ),
    ]).then(
      ([projects, others, rows, project, requests]): void => {
        if (!cancelled) {
          const all: readonly SourceProject[] = [
            ...projects.map((row) => ({ ...row, request: false })),
            ...others.map((row) => ({ ...row, request: true })),
          ];
          setSources(all);
          setTeams(rows);
          setSourceId(all[0]?.id ?? null);
          setTargetName(project.name);
          setTransfers(requests);
        }
      },
      (failure: unknown): void => {
        if (!cancelled) setError(errorMessage(failure, "读取可复用项目失败"));
      },
    );
    return (): void => {
      cancelled = true;
    };
  }, [projectId, sourcesAttempt]);
  useEffect(() => {
    const timer = setTimeout((): void => {
      const next = searchInput.trim();
      // 换关键词、翻页都不清掉已勾的人：安排页会把勾着的人逐个列出来。
      setSearch(next);
      setPage(1);
    }, 350);
    return (): void => clearTimeout(timer);
  }, [searchInput]);
  const source = sources?.find((row) => row.id === sourceId);
  const requesting: boolean = source?.request === true;
  useEffect(() => {
    if (!sourceId || !projectId) return;
    let cancelled: boolean = false;
    setPeople(null);
    setError(null);
    void (
      requesting
        ? fetchTransferCandidates(projectId, sourceId, {
            page,
            pageSize: 50,
            search,
          })
        : fetchParticipantPage(sourceId, {
            page,
            pageSize: 50,
            search,
            teamId: null,
            participantType: null,
            status: null,
            notInProjectId: projectId,
          })
    ).then(
      (rows): void => {
        if (!cancelled) setPeople(rows);
      },
      (failure: unknown): void => {
        if (!cancelled) setError(errorMessage(failure, "读取来源人员失败"));
      },
    );
    return (): void => {
      cancelled = true;
    };
  }, [sourceId, requesting, projectId, page, search, revision]);
  const toggle = (person: ManagedParticipant): void => {
    try {
      participantPermissionRole(person);
    } catch (failure: unknown) {
      setError(errorMessage(failure, "这个人的岗位资料有问题，暂时不能复用。"));
      return;
    }
    setSelected(toggleSelection(selected, person));
    setChecked(false);
    setError(null);
  };
  const arrange = (): void => {
    try {
      // 岗位和职级只填一次：大家原来一样就预填，不一样就留给负责人填。
      const prefill = sharedArrangement(selected, initialTeamId);
      setRoles(prefill.roles);
      setRole(prefill.post);
    } catch (failure: unknown) {
      setError(errorMessage(failure, "有人的岗位资料有问题，暂时不能复用。"));
      return;
    }
    setChecked(false);
    setError(null);
    setSummary(null);
    setStep("arrange");
  };
  const reselect = (): void => {
    setError(null);
    setChecked(false);
    setSummary(null);
    setStep("pick");
  };
  const submit = async (): Promise<void> => {
    if (!projectId || selected.length === 0 || busy) return;
    const arrangement: ReuseArrangement = {
      enteredAt,
      post: role,
      requiresAttendance,
      roles,
      teamId,
    };
    try {
      // 先把每个人的资料都拼一遍：表单不完整就一个都不发。
      for (const person of selected) arrangedFields(person, arrangement);
    } catch (failure: unknown) {
      setChecked(true);
      setError(errorMessage(failure, "请检查本项目的身份。"));
      return;
    }
    const count: number = selected.length;
    const confirmation = await Taro.showModal({
      title: requesting ? "向公司管理员申请" : "确认加入本项目",
      content: `${count > 1 ? `一共 ${count} 人，逐个办理。` : ""}${
        requesting
          ? mode === "MOVE"
            ? "公司管理员同意后，沿用档案和微信绑定加入本项目，原项目办退场。"
            : "公司管理员同意后，沿用档案和微信绑定加入本项目，原项目身份照旧。"
          : "沿用档案和微信绑定，保留原项目记录。"
      }`,
      confirmText: requesting ? "提交申请" : "确认加入",
    });
    if (!confirmation.confirm) return;
    const batch: readonly ManagedParticipant[] = selected;
    setBusy(true);
    setProgress(0);
    setError(null);
    setSummary(null);
    try {
      const results = await submitEach(
        batch,
        (person) =>
          requesting
            ? requestTransfer(projectId, { ...arrangedFields(person, arrangement), mode })
            : reusePerson(projectId, reuseBody(person, arrangement)),
        setProgress,
      );
      const succeeded = new Set<string>(
        results.filter((row) => row.ok).map((row) => row.memberId),
      );
      // 成功的从名单和勾选里拿掉，没成功的留着勾，方便改好重试。
      setSelected(batch.filter((person) => !succeeded.has(person.memberId)));
      setPeople((current) =>
        current === null
          ? current
          : {
              ...current,
              items: current.items.filter((person) => !succeeded.has(person.memberId)),
              total: Math.max(0, current.total - succeeded.size),
            },
      );
      if (requesting && succeeded.size > 0)
        setTransfers(
          await fetchProjectTransfers(projectId).catch(
            (): readonly TransferRequest[] => transfers,
          ),
        );
      const outcome = reuseResultSummary(results);
      if (outcome.failed.length > 0) {
        setSummary(outcome);
        return;
      }
      const subject: string =
        batch.length === 1 ? (batch[0]!.displayName ?? "这个人") : `${batch.length} 人`;
      setDone(
        requesting
          ? {
              title: "申请已提交",
              sub: `${subject}从${source?.name ?? "原项目"}调到${targetName ?? "本项目"}，等公司管理员同意后加入${mode === "MOVE" ? "，原项目在进场前一天办退场" : "，原项目身份照旧"}。进度在下面“调人申请”里看。`,
            }
          : {
              title: "已加入本项目",
              sub: `${subject}已加入${targetName ?? "本项目"}，沿用原档案和微信绑定。`,
            },
      );
      setStep("pick");
    } finally {
      setBusy(false);
    }
  };

  if (!projectId)
    return (
      <Screen header={<PageHeader title="复用人员" />}>
        <StateView kind="empty" title="请从项目人员页面进入" />
      </Screen>
    );

  if (step === "arrange" && selected.length > 0) {
    // 只是工人时，才需要填岗位、选考勤班组；班组长和管理员的班组由身份决定。
    const onlyWorker = !roles.some(
      (assignment) => assignment.roleCode !== "WORKER",
    );
    return (
      <Screen header={<PageHeader title="安排岗位" onBack={reselect} />}>
        {selected.length > 1 ? (
          <SectionTitle>{`已选 ${selected.length} 人，点一下可以去掉`}</SectionTitle>
        ) : null}
        <Sheet gap>
          {selected.map((person) => (
            <Row
              key={person.memberId}
              title={personName(person)}
              avatar={personInitial(person.displayName)}
              sub={joinText([
                person.workType ?? "工种待补录",
                person.phone,
                sourceStatus(person.status, source?.status),
              ])}
              onClick={
                selected.length > 1 && !busy
                  ? () => setSelected(toggleSelection(selected, person))
                  : undefined
              }
            >
              {selected.length > 1 ? <Check checked /> : null}
            </Row>
          ))}
        </Sheet>
        <SectionTitle>在本项目</SectionTitle>
        <Sheet>
          <MemberRoleEditor
            value={roles}
            onChange={setRoles}
            teams={teams}
            disabled={busy}
            invalid={checked}
            locked={canGrantProjectAdmin(state.me) ? [] : ["PROJECT_ADMIN"]}
          />
          {onlyWorker && selected.some((person) => person.participantType === "WORKER") ? (
            <FormInput
              label="本项目岗位"
              required
              value={role}
              placeholder="例如：照明安装"
              maxLength={40}
              error={checked && !role.trim()}
              onInput={setRole}
            />
          ) : null}
          {onlyWorker ? (
            <SelectRow
              label="班组"
              options={["暂不分配", ...teams.map((team) => team.name)]}
              index={teams.findIndex((team) => team.id === teamId) + 1}
              value={teams.find((team) => team.id === teamId)?.name ?? ""}
              placeholder="暂不分配"
              onChange={(picked) => setTeamId(teams[picked - 1]?.id ?? null)}
            />
          ) : null}
          <DateRow
            label="进场日期"
            value={formatChinaDate(enteredAt)}
            end={chinaToday()}
            onChange={(value) =>
              setEnteredAt(new Date(`${value}T00:00:00+08:00`).toISOString())
            }
          />
          <FormSwitch
            label="参与考勤"
            checked={requiresAttendance}
            onChange={setRequiresAttendance}
          />
          {requesting ? (
            <FormRow label="原项目">
              <Chips
                onSheet
                options={TRANSFER_MODES}
                selected={[mode]}
                onToggle={(value) => {
                  if (!busy) setMode(value);
                }}
              />
            </FormRow>
          ) : null}
        </Sheet>
        <Notice>
          {requesting
            ? `公司管理员同意后加到${targetName ?? "本项目"}，沿用原档案和微信绑定。${mode === "MOVE" ? "调走：原项目在进场前一天办退场，记录保留。" : "兼任：原项目的身份照旧。"}`
            : `加到${targetName ?? "本项目"}后，沿用原档案和微信绑定，原项目的记录保留。`}
        </Notice>
        {summary !== null ? (
          <Notice tone="error">
            <View>{reuseSummaryHeadline(summary, requesting)}</View>
            {summary.failed.map((row, index) => (
              <View key={index}>{`${row.name}：${row.reason}`}</View>
            ))}
          </Notice>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        <BottomBar
          primary={
            busy
              ? `${requesting ? "提交中" : "加入中"}… ${progress}/${selected.length}`
              : `${requesting ? "提交申请" : "加入本项目"}${selected.length > 1 ? `（${selected.length} 人）` : ""}`
          }
          busy={busy}
          onPrimary={() => {
            void submit();
          }}
        >
          <Button variant="text" disabled={busy} onClick={reselect}>
            重新选人
          </Button>
        </BottomBar>
      </Screen>
    );
  }

  if (done !== null)
    return (
      <Screen header={<PageHeader title="复用人员" />}>
        <SignLine title={done.title} sub={done.sub} />
        {transfers.length > 0 ? (
          <>
            <SectionTitle>调人申请</SectionTitle>
            <Sheet>
              {transfers.slice(0, 5).map((row) => (
                <Row
                  key={row.id}
                  title={row.displayName ?? "姓名待补录"}
                  sub={`从${row.sourceProjectName}，${formatChinaDate(row.createdAt)}申请`}
                  status={transferStatusLabel(row.status)}
                />
              ))}
            </Sheet>
          </>
        ) : null}
        <BottomBar primary="完成" onPrimary={() => void Taro.navigateBack()}>
          <Button
            variant="text"
            onClick={() => {
              setDone(null);
              setRevision(revision + 1);
            }}
          >
            继续加人
          </Button>
        </BottomBar>
      </Screen>
    );

  const hasPrevious = page > 1;
  const hasNext = people !== null && page * people.pageSize < people.total;
  return (
    <Screen header={<PageHeader title="复用人员" />}>
      <SignLine
        title={`加到 ${targetName ?? "本项目"}`}
        sub={
          requesting
            ? `${source?.name ?? "这个来源项目"}不归你管，从那里调人要公司管理员同意后才加入`
            : "沿用原档案和微信绑定，原项目的记录保留；已经在本项目的人不列出"
        }
      />
      {transfers.length > 0 ? (
        <>
          <SectionTitle>调人申请</SectionTitle>
          <Sheet>
            {transfers.slice(0, 5).map((row) => (
              <Row
                key={row.id}
                title={row.displayName ?? "姓名待补录"}
                sub={`从${row.sourceProjectName}，${formatChinaDate(row.createdAt)}申请`}
                status={transferStatusLabel(row.status)}
              />
            ))}
          </Sheet>
        </>
      ) : null}
      {sources === null ? (
        error ? (
          <StateView
            kind="error"
            title="可以复用的项目没读到"
            sub={error}
            onRetry={() => {
              setError(null);
              setSourcesAttempt(sourcesAttempt + 1);
            }}
          />
        ) : (
          <StateView kind="loading" title="正在读取可以复用的项目" />
        )
      ) : sources.length === 0 ? (
        <StateView
          kind="empty"
          title="没有可以调人的项目"
          sub="本公司还没有别的项目。"
        />
      ) : (
        <>
          <Sheet gap>
            <SelectRow
              label="从哪个项目"
              options={sources.map((row) =>
                row.request ? `${row.name}（需申请）` : row.name,
              )}
              index={sources.findIndex((row) => row.id === sourceId)}
              value={source?.name ?? ""}
              placeholder="请选择"
              onChange={(picked) => {
                const next = sources[picked];
                if (!next || next.id === sourceId) return;
                setSourceId(next.id);
                // 换了来源项目，已勾的人清掉：申请和直接复用不能混在一次里办。
                setSelected([]);
                setPage(1);
                setError(null);
              }}
            />
          </Sheet>
          <SearchField
            value={searchInput}
            placeholder="搜索姓名、手机号或工种"
            onInput={setSearchInput}
          />
          {people === null ? (
            error ? (
              <StateView
                kind="error"
                title="人员没读到"
                sub={error}
                onRetry={() => {
                  setError(null);
                  setRevision(revision + 1);
                }}
              />
            ) : (
              <SkeletonRows rows={5} gap />
            )
          ) : people.items.length === 0 ? (
            <StateView
              kind="empty"
              title="没有找到人"
              sub={
                search ? "换个关键词再试。" : "这个项目里还没有可以复用的人。"
              }
            />
          ) : (
            <Sheet gap>
              {people.items.map((person) => (
                <Row
                  key={person.memberId}
                  title={person.displayName ?? "姓名待补录"}
                  avatar={personInitial(person.displayName)}
                  sub={joinText([
                    person.workType ?? "工种待补录",
                    sourceStatus(person.status, source?.status),
                  ])}
                  onClick={() => toggle(person)}
                >
                  <Check
                    checked={selected.some((row) => row.memberId === person.memberId)}
                  />
                </Row>
              ))}
            </Sheet>
          )}
          {hasPrevious || hasNext ? (
            <Links>
              {hasPrevious ? (
                <Button
                  variant="text"
                  onClick={() => setPage(page - 1)}
                >
                  上一页
                </Button>
              ) : null}
              {hasNext ? (
                <Button
                  variant="text"
                  onClick={() => setPage(page + 1)}
                >
                  下一页
                </Button>
              ) : null}
            </Links>
          ) : null}
          {error !== null && people !== null ? (
            <Notice tone="error">{error}</Notice>
          ) : null}
          <BottomBar
            primary={
              selected.length > 0
                ? `下一步：安排岗位（已选 ${selected.length} 人）`
                : "下一步：安排岗位"
            }
            disabled={selected.length === 0}
            onPrimary={arrange}
          />
        </>
      )}
    </Screen>
  );
}
