type MakeupDraft = {
  readonly projectId: string | null;
  readonly date: string;
  readonly loadedContext: string | null;
  readonly plan: {
    readonly isWorkday: boolean;
    readonly points: readonly { readonly code: string }[];
  } | null;
  readonly point: string;
  readonly reason: string;
  readonly busy: boolean;
  readonly submitted: boolean;
};

export const makeupPlanContext = (
  projectId: string | null,
  date: string,
): string => `${projectId ?? ""}/${date}`;
export const canSubmitWorkerMakeup = (input: MakeupDraft): boolean =>
  input.projectId !== null &&
  input.loadedContext === makeupPlanContext(input.projectId, input.date) &&
  input.plan?.isWorkday === true &&
  input.plan.points.some((point) => point.code === input.point) &&
  input.reason.trim().length > 0 &&
  !input.busy &&
  !input.submitted;

/** 当天已经有有效打卡的时点；无效（异常）的打卡还可以补。 */
export const validPointCodes = (today: {
  readonly points: readonly {
    readonly pointCode: string;
    readonly record: { readonly status: string } | null;
  }[];
}): string[] =>
  today.points
    .filter((point) => point.record?.status === "VALID")
    .map((point) => point.pointCode);

/** 默认选哪张卡：指定的 > 当天还没有有效记录的第一张 > 第一张。 */
export const preferredMakeupPoint = <P extends { readonly code: string }>(
  points: readonly P[],
  requested: string | undefined,
  recorded: readonly string[],
): P | undefined =>
  points.find((row) => row.code === requested) ??
  points.find((row) => !recorded.includes(row.code)) ??
  points[0];
