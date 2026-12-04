# 试用反馈第一批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 公司人员列出未进项目的公司管理员；班组长能给本班组加正式工人；工作台选的职级首页也跟着；复用页一次多选。

**Architecture:** 四项互不依赖，各自一个任务，可在各自的 worktree 里并行做、最后按任务顺序合并。只有 Task 2 动后端接口和权限；Task 4、5 只改小程序；Task 1 前后端都改。

**Tech Stack:** NestJS 10 + Prisma 6、Taro 4.2 + React 18、vitest。约定见仓库 `CLAUDE.md`（ESM `.js` 后缀、手写 Zod 解析、错误常量、`API_ERROR_MESSAGES`、`app.config.ts` 注册页面、`FEATURES` 工作台入口、页面加载失败用 `StateView`、提交失败用 `Notice tone="error"`）。

**Spec:** `docs/superpowers/specs/2026-12-04-trial-feedback-design.md`

## Global Constraints

- 界面文字用中文，代码标识和错误常量用英文；新错误常量要在 `apps/miniprogram/src/services/error-messages.ts` 的 `API_ERROR_MESSAGES` 里配中文。
- 不改五级职级和权限码的定义；新接口用已有权限码。
- 先写测试、看它失败、再实现（TDD）。后端优先写进现有的 `*.e2e.test.ts`（内存假库）；需要真库的写进对应 `*.integration.test.ts`（`test:database` 的文件清单里已有的文件）。
- 小程序不做组件渲染测试：判断逻辑抽到 `*-view.ts` 或 `services/` 里的纯函数再测。
- 提交信息结尾：`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。不推送、不部署、不连正式库。
- 每个任务结束前必须通过：`corepack pnpm typecheck`、`corepack pnpm test`、`corepack pnpm --filter @construction/miniprogram exec tsc --noEmit`；动了后端的再跑 `corepack pnpm --filter @construction/api test:database`。

## Review Focus

1. 班组长加人时传别的班组的 `teamId`、或在请求里塞管理员身份 → 一律拒绝（Task 2 测）。
2. 公司管理员同时也是某项目成员 → 公司人员里只出现一行，不重复（Task 1 测）。
3. 存在本机的职级选择已经不存在（被撤职、换账号）→ 回到最高职级，不报错、不白屏（Task 4 测）。
4. 批量复用里有人已经在目标项目 → 这个人失败并写明原因，其他人照常成功（Task 5 测）。
5. 班组长添加的手机号和本公司已有档案重复 → 和项目管理员添加时同样的错误提示（Task 2 测）。

---

### Task 1: 公司人员列出未进项目的公司管理员

**Files:**
- Modify: `apps/api/src/management/company-people.service.ts`（`page()`、`person()`）、`company-people.types.ts`
- Modify: `apps/miniprogram/src/pages/company-people/*`、`apps/miniprogram/src/pages/company-person/*`（显示“公司管理员，未进项目”“暂无项目任职”）
- Test: 公司人员相关的现有 e2e 或 `company-admin.integration.test.ts`；小程序的 view 纯函数测试

**Interfaces:**
- Produces: 列表行和人员详情多一个字段 `companyAdmin: boolean`（在任的 `CompanyManagerMember`）；未进项目的人 `projectCount: 0`、`memberships: []`。

- [ ] 测试：在任公司管理员、无项目任职 → 出现在“全部”里，`companyAdmin: true`、`projectCount: 0`；同一人同时是项目成员 → 只一行；按项目筛选时不出现；`GET .../people/MANAGER/:profileId` 对他返回 200 而不是 404，`memberships: []`；已卸任（非 ACTIVE）的公司管理员不额外列出。
- [ ] 确认失败 → 实现 → 通过。
- [ ] 小程序：列表副标题和人员页按 `companyAdmin`、`projectCount` 显示；人员页对公司管理员不显示“离岗”（服务端本来就拒）。
- [ ] 全部检查通过后提交。

### Task 2: 班组长给本班组加正式工人

**Files:**
- Modify: `apps/api/src/team-work/team-work.controller.ts`（新接口）、新服务方法放在 `team-work` 模块里，复用 `management/participants.service.ts` 的建档逻辑和 `bindings/bindings.service.ts` 的邀请码生成（必要时把它们导出给 team-work 模块）
- Create: 小程序页面 `apps/miniprogram/src/pages/team-add-worker/index.tsx`（注册到 `app.config.ts`），`routing/features.ts` 的 `teamLeader` 加“添加工人”
- Test: `apps/api/test/team-work.e2e.test.ts` 或 `team-work.integration.test.ts`

**Interfaces:**
- Produces: `POST /team-work/teams/:teamId/workers`，权限 `team.work.manage`、范围来自 `teamId`；请求 `{ displayName: string; phone: string; workType: string }`（严格，不认其它字段）；响应 `{ memberId: string; profileId: string; invitation: { code: string; expiresAt: string } }`。

- [ ] 测试：班组长给本班组加人 → 201，档案在本项目、`teamId` 是该班组、身份普通工人、在场、参与考勤、未绑定，返回邀请码；请求里多带 `teamId`、`projectRoleLabel`、`additionalRoles` 等字段 → 400；给不是自己负责的班组加 → 403；工人身份调用 → 403；手机号和本公司已有档案重复 → 与项目管理员添加相同的错误常量；写一条操作记录。
- [ ] 确认失败 → 实现 → 通过。
- [ ] 小程序页面：姓名、手机号、工种三项，提交后显示邀请码（只显示一次，可复制）和“7 天内有效，丢了请找项目管理员在‘邀请绑定’里重发”；校验失败、提交失败用 `Notice tone="error"`。
- [ ] 全部检查（含 `test:database`）通过后提交。

### Task 3: 工作台选的职级，首页也跟着

**Files:**
- Create: `apps/miniprogram/src/services/work-scope.ts`
- Modify: `apps/miniprogram/src/pages/workspace/index.tsx`、`apps/miniprogram/src/pages/home/index.tsx`，以及首页各角色面板中需要接收范围的地方
- Test: `apps/miniprogram/test/work-scope.test.ts`

**Interfaces:**
- Produces: `saveWorkScope(userId: string, key: string): void`、`loadWorkScope(userId: string): string | null`（Taro storage，键名带 userId）；`pickWorkScope<T>(scopes: readonly T[], savedKey: string | null, keyOf: (scope: T) => string): T | undefined`（找不到保存的就返回第一个，即最高职级）。

- [ ] 测试：保存后按同一账号读回；不同账号互不影响；保存的范围已不在列表里 → 返回第一个；列表为空 → undefined。
- [ ] 确认失败 → 实现 → 通过。
- [ ] 工作台切换时保存；首页每次显示（`useDidShow`）读取所选范围，按它的职级选首页面板，并把范围交给面板（班组、项目、公司）。没有选择时行为和现在一样。
- [ ] 全部检查通过后提交。

### Task 4: 复用页一次多选

**Files:**
- Modify: `apps/miniprogram/src/pages/person-reuse/index.tsx`、`reuse-view.ts`
- Test: `apps/miniprogram/test/` 下复用页 view 的测试（新建或沿用现有）

**Interfaces:**
- Produces: `reuseResultSummary(results: readonly { name: string; ok: boolean; reason?: string }[]): { okCount: number; failed: readonly { name: string; reason: string }[] }`。

- [ ] 测试：全部成功、部分失败、全部失败三种汇总；失败原因原样保留。
- [ ] 确认失败 → 实现 → 通过。
- [ ] 页面：名单改为可勾选多人（已选人数显示在底部按钮上），岗位、班组、进场日期填一次；提交逐个调用现有复用接口，一个失败不影响其它；结束后显示汇总，成功的人从名单移除，失败的保留勾选以便重试。
- [ ] 全部检查通过后提交。
