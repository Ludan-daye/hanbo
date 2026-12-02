# 微信云托管用的后端镜像。在云托管控制台绑定本仓库后，按这个文件构建。
# 测试服务器不用它，用的是 deploy/test/Dockerfile。操作步骤见 docs/微信云托管部署.md。
FROM node:22-bookworm-slim

# 构建机在国内：npm 包走腾讯云镜像（云托管官方模板的做法）。
# 系统包默认用 Debian 官方源：这个基础镜像没带根证书，而腾讯云的 Debian 镜像会跳转到 HTTPS，装不上。
# 官方源太慢时，可以把 DEBIAN_MIRROR 改成不跳转的 HTTP 镜像，例如 http://mirrors.aliyun.com。
# Prisma 引擎下载不动时，把 PRISMA_ENGINES_MIRROR 改成 https://registry.npmmirror.com/-/binary/prisma。
ARG DEBIAN_MIRROR=
ARG NPM_REGISTRY=https://mirrors.cloud.tencent.com/npm/
ARG PRISMA_ENGINES_MIRROR=
ENV COREPACK_NPM_REGISTRY=${NPM_REGISTRY} \
    npm_config_registry=${NPM_REGISTRY}

RUN if [ -n "$DEBIAN_MIRROR" ]; then sed -i "s|http://deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources; fi \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable \
    && corepack prepare pnpm@9.15.4 --activate

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY packages/domain/package.json packages/domain/package.json
# 没指定镜像时把空变量去掉，免得 Prisma 把空字符串当成下载地址。
RUN if [ -z "$PRISMA_ENGINES_MIRROR" ]; then unset PRISMA_ENGINES_MIRROR; fi \
    && pnpm install --frozen-lockfile --filter @construction/api... --filter construction-site-personnel-management-system

COPY packages/domain packages/domain
COPY apps/api/src apps/api/src
COPY --chown=node:node apps/api/prisma apps/api/prisma
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/nest-cli.json apps/api/
RUN if [ -z "$PRISMA_ENGINES_MIRROR" ]; then unset PRISMA_ENGINES_MIRROR; fi \
    && pnpm --filter @construction/api prisma:generate \
    && pnpm --filter @construction/domain build \
    && pnpm --filter @construction/api build
COPY deploy/cloudrun/start.sh /app/start.sh

# 不含密钥的固定配置写在镜像里，控制台只需要填密钥和地址（清单见部署文档）。
# 试用期（2026-12-01 起）：环境还没有真实使用，负责人要求能一键切换角色做测试，所以暂时标为测试环境并打开测试登录。
# 正式启用前必须把下面两行改回 DEPLOYMENT_ENV=production 和 TEST_LOGIN_ENABLED=false，并清空试用数据，
# 步骤见 docs/微信云托管部署.md 的“试用期”一节。其余开发用的旁路始终关闭。
ENV NODE_ENV=production \
    DEPLOYMENT_ENV=test \
    TEST_LOGIN_ENABLED=true \
    WECHAT_DEV_LOGIN=false \
    FACE_DEV_STUB=false \
    API_PORT=3000 \
    AUTH_REFRESH_TOKEN_TTL_SECONDS=2592000 \
    JWT_ACCESS_TOKEN_TTL_SECONDS=900 \
    WX_CLOUD_RUN=true \
    WX_CLOUD_REGION=ap-shanghai \
    TENCENT_FACE_MODE=VIDEO_ACTION \
    TENCENT_FACE_REGION=ap-guangzhou \
    WECHAT_APP_ID=wx963d4a4c8a6b9a45
# 启动检查要求非空的旧配置，云托管上用不到。
ENV OBJECT_STORAGE_ENDPOINT=http://unused.invalid \
    OBJECT_STORAGE_BUCKET=unused \
    OBJECT_STORAGE_ACCESS_KEY=unused \
    OBJECT_STORAGE_SECRET_KEY=unused \
    FACE_SERVICE_BASE_URL=http://unused.invalid \
    FACE_SERVICE_API_KEY=unused

WORKDIR /app/apps/api
USER node
EXPOSE 3000
CMD ["sh", "/app/start.sh"]
