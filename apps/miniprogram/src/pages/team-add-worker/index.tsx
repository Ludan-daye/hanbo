import { View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useState } from "react";
import type { NewTeamWorker, TeamWorkerInput } from "@construction/domain";

import { NoTeamScreen } from "../../components/team-site/index";
import {
  BottomBar,
  Button,
  Card,
  CardActions,
  CardMeta,
  Code,
  FormInput,
  Notice,
  PageHeader,
  Screen,
  Sheet,
} from "../../components/ui/index";
import { useLeaveGuard } from "../../hooks/use-leave-guard";
import { useManagedTeamId } from "../../hooks/use-management-scope";
import { useSessionGuard } from "../../hooks/use-session-guard";
import { errorMessage } from "../../services/error-messages";
import { addTeamWorker } from "../../services/team-work";
import {
  EMPTY_WORKER,
  INVITATION_HINT,
  invalidWorkerFields,
  teamWorkerBody,
  type AddWorkerFields,
} from "../../services/team-worker-form";
import { useSession } from "../../store/session";

import "./index.scss";

/**
 * 班组长给本班组加正式工人：只填姓名、手机号、工种。
 * 身份固定为普通工人，今天进场、参与考勤；用工资料和底照仍由项目管理员审核。
 * 成功后档案邀请码只在这里显示一次。
 */
export default function TeamAddWorkerPage(): JSX.Element {
  useSessionGuard();
  const { state } = useSession();
  const teamId = useManagedTeamId(state.me);
  const [fields, setFields] = useState<AddWorkerFields>(EMPTY_WORKER);
  // 点过提交、没通过检查之后，把有问题的行标出来。
  const [checked, setChecked] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    readonly name: string;
    readonly worker: NewTeamWorker;
  } | null>(null);
  useLeaveGuard(
    created === null ? null : "邀请码离开后不再显示，确定已经复制了吗？",
  );

  if (!teamId) return <NoTeamScreen title="添加工人" me={state.me} />;

  const invalid = checked ? invalidWorkerFields(fields) : [];
  const submit = async (): Promise<void> => {
    if (busy) return;
    let body: TeamWorkerInput;
    try {
      body = teamWorkerBody(fields);
    } catch (failure: unknown) {
      setChecked(true);
      setError(errorMessage(failure, "请填写姓名、11 位手机号和工种。"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const worker = await addTeamWorker(teamId, body);
      setCreated({ name: body.displayName, worker });
      setFields(EMPTY_WORKER);
      setChecked(false);
    } catch (failure: unknown) {
      setError(errorMessage(failure, "添加工人没有成功，请重试。"));
    } finally {
      setBusy(false);
    }
  };
  const copy = async (code: string): Promise<void> => {
    try {
      await Taro.setClipboardData({ data: code });
      await Taro.showToast({ icon: "success", title: "已复制" });
    } catch {
      await Taro.showToast({ icon: "none", title: "没复制上，请再点一次" });
    }
  };

  const header = <PageHeader title="添加工人" />;
  if (created !== null)
    return (
      <Screen header={header}>
        <View className="m-fade">
          <Card gap>
            <CardMeta>已把{created.name}加入本班组。他的邀请码：</CardMeta>
            <View className="team-add-worker-code">
              <Code>{created.worker.invitation.code}</Code>
            </View>
            <CardMeta>
              邀请码只显示这一次，复制后发给他本人，由他在微信里绑定。
              {INVITATION_HINT}。
            </CardMeta>
            <CardActions>
              <Button
                onClick={() => {
                  void copy(created.worker.invitation.code);
                }}
              >
                复制邀请码
              </Button>
              <Button
                variant="text"
                onClick={() => {
                  setCreated(null);
                  setError(null);
                }}
              >
                再添加一个
              </Button>
            </CardActions>
          </Card>
        </View>
        <Notice>
          他的用工资料核实和人脸底照审核，仍由项目管理员办理。
        </Notice>
      </Screen>
    );
  return (
    <Screen header={header}>
      <Sheet gap>
        <FormInput
          label="姓名"
          required
          value={fields.displayName}
          placeholder="请输入姓名"
          maxLength={30}
          error={invalid.includes("displayName")}
          onInput={(displayName) => setFields({ ...fields, displayName })}
        />
        <FormInput
          label="手机号"
          required
          value={fields.phone}
          placeholder="11 位手机号"
          type="number"
          maxLength={11}
          error={invalid.includes("phone")}
          onInput={(phone) => setFields({ ...fields, phone })}
        />
        <FormInput
          label="工种"
          required
          value={fields.workType}
          placeholder="例如：钢筋工、电工"
          maxLength={40}
          error={invalid.includes("workType")}
          onInput={(workType) => setFields({ ...fields, workType })}
        />
      </Sheet>
      {error !== null ? <Notice tone="error">{error}</Notice> : null}
      <Notice>
        加入本班组，身份是普通工人，今天进场、参与考勤。提交后生成他的邀请码。
      </Notice>
      <BottomBar
        primary={busy ? "添加中…" : "添加并生成邀请码"}
        busy={busy}
        onPrimary={() => {
          void submit();
        }}
      />
    </Screen>
  );
}
