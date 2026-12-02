# 自由测试账号 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 试用环境多 20 个点一下就能登录、等级随意任命的测试账号（员工一至十五、新人一至五）。

**Architecture:** 账号清单放在 `packages/domain`，后端和小程序共用。后端测试登录多认一类“自由账号”，只看账号存在、未停用、资料完整；`seed.test-logins.ts` 另调一个只建不改的准备函数。小程序登录页多一组可折叠的“自由账号”。

**Tech Stack:** TypeScript、NestJS 10、Prisma 6、Taro 4.2、vitest。

**Spec:** `docs/superpowers/specs/2026-12-02-sandbox-test-accounts-design.md`

## Global Constraints

- 员工：`staff-01`…`staff-15`，姓名“员工一”…“员工十五”，手机 13900000001…13900000015，openid `test-staff-01`…；已绑定，`dev-project`（示例工地一号）`dev-team`（一号班组）的工人，工种“普工”，用工登记已填（虚构），资料核实待核实，没有底照。
- 新人：`newcomer-01`…`newcomer-05`，姓名“新人一”…“新人五”，手机 13900000101…13900000105，openid `test-newcomer-01`…；未绑定、无档案、无职级。
- 自由账号登录不查等级和绑定；不存在 → 409 `TEST_ACCOUNT_NOT_READY`；被停用 → 403 `USER_DISABLED`；资料不全 → 403 `ACCOUNT_PROFILE_REQUIRED`。
- 准备函数只建不改：账号已存在就整个跳过。
- 原有六个身份的行为、顺序、准备方式不变；测试登录关闭时自由账号同样 404。

## Review Focus

1. 负责人改过的员工（任命、停用、退场）再跑准备脚本 → 一律不变。Task 2 测。
2. 员工被任命为项目管理员后登录 → 照常登录，看到的是新等级。Task 2 测。
3. 被停用的员工登录 → 提示账号已停用，而不是“测试账号未初始化”。Task 2 测。
4. 虚构身份证号要过校验且互不重复，否则员工一登录就卡在用工登记或建号时撞唯一索引。Task 1、2 测。
5. 示例项目或班组不存在（没跑过 dev seed）→ 准备脚本报错说明原因，不建半截账号。Task 2 测。

---

### Task 1: 共用的账号清单

**Files:**
- Create: `packages/domain/src/sandbox-accounts.ts`
- Modify: `packages/domain/src/index.ts`（加 `export * from "./sandbox-accounts.js";`）
- Test: `packages/domain/test/sandbox-accounts.test.ts`

**Interfaces:**
- Produces: `type SandboxAccount = { readonly code: string; readonly name: string; readonly phone: string; readonly joined: boolean }`；`SANDBOX_ACCOUNTS: readonly SandboxAccount[]`（先 15 个员工，后 5 个新人）；`sandboxAccount(code: string): SandboxAccount | undefined`；`syntheticIdNumber(index: number): string`（1 起，过 `validIdNumber`）。

- [ ] Step 1: 测试——共 20 个，15 个 `joined`；`staff-01` = 员工一/13900000001，`staff-15` = 员工十五/13900000015，`newcomer-01` = 新人一/13900000101，`newcomer-05` = 新人五/13900000105；代码、手机号各不重复且手机号符合 `/^1[3-9]\d{9}$/`；`sandboxAccount("staff-16")` 为 undefined；`syntheticIdNumber(1..20)` 都过 `validIdNumber` 且互不相同。
- [ ] Step 2: 跑 `corepack pnpm --filter @construction/domain exec vitest run test/sandbox-accounts.test.ts`，预期因模块不存在而失败。
- [ ] Step 3: 实现。身份证号：`110101` + `199001` + 两位日（index）+ `001` + 校验位。
- [ ] Step 4: 同一命令通过；`corepack pnpm --filter @construction/domain build`。
- [ ] Step 5: 提交。

### Task 2: 后端登录和准备

**Files:**
- Create: `apps/api/src/auth/provision-sandbox-accounts.ts`
- Modify: `apps/api/src/auth/test-accounts.ts`（加 `sandboxAccountOpenid(code: string): string` → `test-${code}`）、`apps/api/src/auth/auth.controller.ts`（请求体 `account` 认两类代码）、`apps/api/src/auth/auth.service.ts`（`loginTestAccount` 分支）、`apps/api/src/account/worker-registration.service.ts`（抽出 `workerIdNumberHash(idNumber: string, key: string): string` 并自用）、`apps/api/prisma/seed.test-logins.ts`（之后调用准备函数并打印建了几个）
- Test: `apps/api/test/test-login.integration.test.ts`、`apps/api/test/provision-sandbox-accounts.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `SANDBOX_ACCOUNTS`、`sandboxAccount`、`syntheticIdNumber`。
- Produces: `provisionSandboxAccounts(database: PrismaClient, encryptionKey: string): Promise<number>`（返回本次新建的个数）。

- [ ] Step 1: 测试（beforeAll 先 upsert `dev-company`/`dev-project`/`dev-team`，再跑两个准备函数）：
  - “prepares fifteen staff and five newcomers and leaves them alone afterwards”：员工 15、新人 5；`staff-01` 已绑定、WORKER@PROJECT `dev-project`、成员在 `dev-team`、`registrationCompletedAt` 非空、解密的身份证号过 `validIdNumber`；`newcomer-01` 未绑定、无档案、无职级。给 `staff-02` 加 TEAM_LEADER 职级、改昵称后再跑一次 → 返回 0，职级和昵称都还在。
  - “a free account signs in whatever its level”：`staff-03` 加 PROJECT_ADMIN@PROJECT 后登录 201，`/auth/me` 最高职级 PROJECT_ADMIN，`/me/projects` 200；`newcomer-01` 登录 201，`isBound` false。
  - “refuses free accounts that are missing or disabled”：`staff-16` → 400；删掉不存在的号用的 `newcomer-05` 用户 → 409 `TEST_ACCOUNT_NOT_READY`（测完由准备函数补回）；停用 `staff-04` → 403 `USER_DISABLED`。
  - 另在 `apps/api/test/provision-sandbox-accounts.test.ts`（不连库）：“refuses to prepare anything without the demo project”——给一个 `$transaction` 直接回调、`project.findUnique`/`team.findUnique` 返回 null、`user.create` 记录调用的假库，断言抛出含 `dev-project` 的错误且 `user.create` 没被调用。
  - 现有“test-login is unavailable…”再断言 `staff-01` 也是 404。
- [ ] Step 2: `corepack pnpm --filter @construction/api test:database`，预期新用例失败（模块不存在）。
- [ ] Step 3: 实现。准备函数在一个事务里：找不到 `dev-project` 或 `dev-team` 就抛错；逐个账号，openid 已存在就跳过；员工建用户、工人档案（加密姓名、搜索摘要、工种“普工”、用工登记虚构资料）、项目成员、WORKER 职级；新人只建用户；每个新建写 `TEST_ACCOUNT_PROVISIONED` 操作记录（`metadata.account` = 代码）。
- [ ] Step 4: `test:database` 全绿；`corepack pnpm --filter @construction/api test`、`corepack pnpm typecheck` 通过。
- [ ] Step 5: 提交。

### Task 3: 小程序登录页和文档

**Files:**
- Modify: `apps/miniprogram/src/services/auth.ts`（`loginTestAccount(account: TestAccountCode | SandboxAccount["code"])`）、`apps/miniprogram/src/pages/login/index.tsx`（测试登录下面加一组默认收起的“自由账号”，每行标题是姓名，副标题是手机号和“已在示例工地一号，可任命成任何等级”或“未加入项目，测邀请用”）、`CLAUDE.md`、`docs/微信云托管部署.md`（试用期一节）、`docs/项目总文档.md`（测试账号表）
- Test: 无新单测（页面不做组件测试）；验证用 `corepack pnpm --filter @construction/miniprogram exec tsc --noEmit` 和小程序 vitest 全量。

- [ ] Step 1: 改代码和文档。
- [ ] Step 2: tsc 和 `corepack pnpm --filter @construction/miniprogram exec vitest run` 通过。
- [ ] Step 3: 提交。

### Task 4: 上线

- [ ] 推 `project-admin:main`（负责人已同意），等新版本上线。
- [ ] 本机用镜像连正式库跑 `seed.test-logins.ts`，确认新建 20。
- [ ] 重建试用版小程序、生成预览码；在开发者工具里用 callContainer 登录 `staff-01`、`newcomer-01` 验证。
