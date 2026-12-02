# 微信云托管适配 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让后端能在微信云托管上运行，小程序能通过 `wx.cloud.callContainer` 访问它，同时不改变测试服务器的任何行为。

**Architecture:** 后端用一个开关 `WX_CLOUD_RUN` 切换文件存储（本地磁盘或对象存储）和登录方式（换凭证或读微信身份头）；上传接口用一个拦截器同时接受 multipart 和“云文件编号”。小程序把请求层拆出可替换的传输，文件上传收拢到一个函数里。

**Tech Stack:** NestJS 10、Prisma 6、`cos-nodejs-sdk-v5`（新增）、Taro 4.2、vitest。

**Spec:** `docs/superpowers/specs/2026-12-01-wechat-cloudrun-design.md`

## Global Constraints

- `WX_CLOUD_RUN` 未设置时，所有现有测试必须原样通过，测试服务器行为不变。
- 内部通道：请求 ≤ 100 KB，响应 ≤ 1 MB，超时 ≤ 15 秒。
- 云托管模式下图片上限 `512 * 1024` 字节，视频上限 `5 * 1024 * 1024` 字节，Excel 分块 `384 * 1024` 字节。
- 小程序上传目录固定为 `inbox/`，后端自己的文件固定在 `private/` 下。
- API 相对导入带 `.js` 后缀；错误体的 `message` 用大写常量，小程序在 `services/error-messages.ts` 里配中文。
- 不启用测试登录的正式构建：`TARO_APP_TEST_LOGIN` 不为 `true`。

## Review Focus

- 云文件编号指向 `inbox/` 以外的路径（比如别人的底照）：必须被拒绝。→ Task 2
- 云文件超过上限：先查大小再下载，返回 413，不把整个文件读进内存。→ Task 2
- 云托管模式下请求没带 `X-WX-OPENID`（公网直接访问）：登录必须失败，不能退回到换凭证。→ Task 3
- Excel 分块请求的偏移量越界或不是整数：返回 400，不返回空文件。→ Task 4
- 已经有超级管理员时再执行 `init`：必须拒绝，不能多建一位。→ Task 5

---

### Task 1: 对象存储适配

**Files:**
- Create: `apps/api/src/infrastructure/wxcloud/object-store.ts`、`cos-object-store.ts`、`wxcloud-credentials.ts`
- Create: `apps/api/src/infrastructure/storage/object-store-storage.ts`
- Modify: `apps/api/src/config/env.ts`、`.env.example`、`apps/api/src/uploads/uploads.module.ts`、`apps/api/package.json`
- Test: `apps/api/test/object-store-storage.test.ts`、`apps/api/test/env.test.ts`

**Interfaces:**
- Produces:
  - `type ObjectStore = { size(key): Promise<number | null>; get(key): Promise<Buffer | null>; put(key, data: Buffer, contentType: string): Promise<void>; remove(key): Promise<void> }`，令牌 `OBJECT_STORE`（未启用时提供 `null`）。
  - `class ObjectStoreStorage implements ReadableStoragePort`，构造参数 `(store: ObjectStore, prefix = "private/")`；对象不存在时抛出带 `code: "ENOENT"` 的错误（现有调用方靠它判断文件丢失）。
  - `createCosObjectStore({ bucket, region, credentials })`，`fetchWxCloudCredentials(fetchImpl)` 请求 `http://api.weixin.qq.com/_/cos/getauth`。
  - 环境变量 `WX_CLOUD_RUN`、`WX_CLOUD_BUCKET`、`WX_CLOUD_REGION`（默认 `ap-shanghai`）。

- [ ] 测试：`ObjectStoreStorage` 写入后读回相同字节且键带 `private/` 前缀；读不存在的键抛出 `code === "ENOENT"`；`WX_CLOUD_RUN=true` 而 `WX_CLOUD_BUCKET` 为空时 `loadEnv` 拒绝启动。
- [ ] 跑测试确认失败 → 实现 → 跑通 → 提交。

### Task 2: 上传接口接受云文件编号

**Files:**
- Create: `apps/api/src/uploads/cloud-inbox.ts`、`apps/api/src/uploads/upload-file.interceptor.ts`
- Modify: `uploads.module.ts`、`uploads.controller.ts`、`attendance/attendance.controller.ts`、`face/face.controller.ts`、`account/account.controller.ts`
- Test: `apps/api/test/cloud-inbox.test.ts`、`apps/api/test/uploads.e2e.test.ts`

**Interfaces:**
- Consumes: `ObjectStore`、`OBJECT_STORE`。
- Produces:
  - `class CloudInbox { take(fileId: string, maxBytes: number): Promise<UploadedMultipartFile> }`。
  - 文件编号格式 `cloud://<环境>.<存储桶>/inbox/<16–64 位字母数字下划线短横>.<jpg|jpeg|png|mp4>`，存储桶必须等于 `WX_CLOUD_BUCKET`。
  - 错误：`CLOUD_UPLOAD_NOT_ENABLED`(400)、`CLOUD_FILE_ID_INVALID`(400)、`CLOUD_FILE_NOT_FOUND`(400)、`UPLOAD_FILE_TOO_LARGE`(413)。
  - 图片实际上限为 `min(maxBytes, CLOUD_IMAGE_MAX_BYTES)`，视频为 `maxBytes`。
  - `UploadFileInterceptor(maxBytes: number)`：multipart 请求交给 multer，JSON 请求里有 `fileId` 就调用 `CloudInbox.take` 并写到 `request.file`。

- [ ] 测试：合法编号取回字节、`mimetype` 按扩展名给出、取完后 `inbox/` 原件被删除；`cloud://e.b/private/x.jpg` 和 `cloud://e.other/inbox/….jpg` 被拒；超限时不调用 `get`；未启用时返回 `CLOUD_UPLOAD_NOT_ENABLED`；`POST /uploads` 用 JSON `{ fileId }` 得到与 multipart 相同结构的响应。
- [ ] 跑测试确认失败 → 实现 → 跑通 → 提交。

### Task 3: 用微信身份头登录

**Files:**
- Create: `apps/api/src/auth/wechat-cloud-identity.ts`
- Modify: `auth.controller.ts`、`auth.service.ts`
- Test: `apps/api/test/auth.e2e.test.ts`

**Interfaces:**
- Produces: `wechatCloudIdentity(headers): { openid: string; unionid?: string } | null`（要求 `x-wx-openid` 和 `x-wx-source` 都非空）；`AuthService.loginWithWechatIdentity(identity, metadata)`；缺身份头时 401 `WECHAT_CLOUD_IDENTITY_MISSING`。

- [ ] 测试：`WX_CLOUD_RUN=true` 时带身份头登录成功且不调用换凭证连接器；不带身份头返回 401；`WX_CLOUD_RUN=false` 时身份头被忽略、仍走换凭证。
- [ ] 跑测试确认失败 → 实现 → 跑通 → 提交。

### Task 4: Excel 分块下载

**Files:**
- Modify: `apps/api/src/reports/report-exports.controller.ts`、`report-exports.service.ts`
- Test: `apps/api/test/reports.e2e.test.ts` 或新的 `report-export-chunk.test.ts`

**Interfaces:**
- Produces: `GET /report-exports/:id/file-chunk?offset=<非负整数>` → `{ base64: string; offset: number; nextOffset: number | null; totalBytes: number; fileName: string }`，每块 `REPORT_CHUNK_BYTES = 384 * 1024`；纯函数 `reportChunk(bytes: Buffer, offset: number, name: string)`。

- [ ] 测试：900 KB 的内容分三块取回后拼起来与原文件一致，最后一块 `nextOffset === null`；偏移量等于或超过总长、为负、不是整数时 400 `REPORT_CHUNK_OFFSET_INVALID`。
- [ ] 跑测试确认失败 → 实现 → 跑通 → 提交。

### Task 5: 首位超级管理员

**Files:**
- Modify: `apps/api/src/system/system-admins.ts`
- Test: `apps/api/test/system-admin.integration.test.ts`

**Interfaces:**
- Produces: `initFirstSystemAdmin(prisma, phone: string, name: string)`；命令 `system-admin init --phone 13800000000 --name 张三`；错误码 `SYSTEM_ADMIN_EXISTS`、`ACCOUNT_ALREADY_BOUND`，沿用 `ACCOUNT_NOT_FOUND`、`ACCOUNT_DISABLED`。

- [ ] 测试：空库里已登录未绑定的账号执行后成为已绑定的管理人员并持有全局 `SYSTEM_ADMIN`，写一条操作记录；已有超级管理员时拒绝；账号已绑定时拒绝。
- [ ] 跑测试确认失败 → 实现 → `test:database` 跑通 → 提交。

### Task 6: 小程序传输层

**Files:**
- Create: `apps/miniprogram/src/services/transport.ts`、`apps/miniprogram/src/services/cloud.ts`
- Modify: `src/config/env.ts`、`config/index.ts`、`src/services/apiClient.ts`、`src/services/client.ts`、`src/app.tsx`、`test/taro-mock.ts`、`test/apiClient.test.ts`
- Test: `apps/miniprogram/test/transport.test.ts`

**Interfaces:**
- Produces:
  - `CLOUD_ENV`、`CLOUD_SERVICE`、`CLOUD_RUN`（`src/config/env.ts`）。
  - `type Transport = (request: { path: string; method: "GET" | "POST" | "PUT" | "DELETE"; data?: unknown; header: Record<string, string> }) => Promise<{ statusCode: number; data: unknown }>`。
  - `createHttpTransport(baseUrl)`、`createCloudTransport(env, service)`、`transport`（按 `CLOUD_RUN` 选好的那个）。
  - `createApiClient(transport: Transport)`。

- [ ] 测试：云传输把 `path`、`method`、`data` 传给 `callContainer`，请求头带 `X-WX-SERVICE` 和 `Authorization`，`timeout` 为 15000；`callContainer` 失败时抛出 `statusCode === 0` 的 `ApiError`。
- [ ] 跑测试确认失败 → 实现 → 全部小程序测试跑通 → 提交。

### Task 7: 小程序文件上传和下载

**Files:**
- Create: `apps/miniprogram/src/services/file-transfer.ts`
- Modify: `src/services/uploads.ts`、`account.ts`、`face.ts`、`report-exports.ts`、`error-messages.ts`
- Test: `apps/miniprogram/test/file-transfer.test.ts`

**Interfaces:**
- Consumes: `transport`、`CLOUD_RUN`、`cloudApi()`。
- Produces:
  - `sendFile(input: { path: string; filePath: string; kind: "image" | "video"; fields?: Record<string, string>; timeout?: number }): Promise<{ statusCode: number; data: string }>`，返回结构与 `Taro.uploadFile` 相同。
  - `fitImage(filePath, maxBytes)`：超限就压缩，压不下来抛出“照片过大”。
  - `saveChunks(fileName, fetchChunk)`：逐块写入 `USER_DATA_PATH` 并返回本地路径。

- [ ] 测试：云模式下 `sendFile` 先调 `cloud.uploadFile`（`cloudPath` 以 `inbox/` 开头并保留扩展名），再用 JSON 把 `fileId` 和表单字段发给原路径；HTTP 模式下仍调 `Taro.uploadFile`；`saveChunks` 第一块用 `writeFile`、之后用 `appendFile`，直到 `nextOffset === null`。
- [ ] 跑测试确认失败 → 实现 → 全部小程序测试和 `tsc` 跑通 → 提交。

### Task 8: 构建脚本、镜像和文档

**Files:**
- Create: `Dockerfile`、`.dockerignore`、`container.config.json`、`deploy/cloudrun/start.sh`、`deploy/cloudrun/env.example.json`、`docs/微信云托管部署.md`
- Modify: `apps/miniprogram/scripts/package-weapp.mjs`、`dev-weapp.mjs`、`README.md`、`CLAUDE.md`、`docs/项目总文档.md`

**Interfaces:**
- Produces: `corepack pnpm package:weapp --cloud-env <环境ID> --cloud-service <服务名>`；容器启动命令先 `prisma migrate deploy`、再 `prisma db seed`（`SKIP_DB_SEED=true` 时跳过）、再 `node dist/main.js`。

- [ ] 本机 `docker build` 成功；容器连本地 PostgreSQL 空库启动后 `/health` 返回 `{"status":"ok"}`，库里有角色基础数据。
- [ ] `corepack pnpm typecheck`、`corepack pnpm test`、小程序 `tsc`、`test:database`、两种小程序构建全部通过 → 提交。
