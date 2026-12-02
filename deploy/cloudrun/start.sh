#!/bin/sh
# 云托管容器的启动命令：先把数据库升到当前版本，再启动服务。
# 多个实例同时启动时，迁移由数据库锁保证只执行一次；基础数据是收敛式写入，重复执行没有副作用。
set -eu
cd /app/apps/api

# 数据库在公网上时，DATABASE_CA_CERT_BASE64 带着数据库证书机构的证书。写成文件后，
# DATABASE_URL 里的 sslcert=/tmp/hanbo-db-ca.crt&sslaccept=strict 才能核对连上的确实是我们的数据库。
if [ -n "${DATABASE_CA_CERT_BASE64:-}" ]; then
  printf '%s' "$DATABASE_CA_CERT_BASE64" | base64 -d > /tmp/hanbo-db-ca.crt
fi

echo '{"event":"database_migrate_start"}'
./node_modules/.bin/prisma migrate deploy

# 角色和权限的基础数据。数据库离得远时这一步会拖慢启动，首次部署成功后可以设 SKIP_DB_SEED=true 跳过；
# 之后凡是升级了权限定义的版本，要去掉这个变量再部署一次。
if [ "${SKIP_DB_SEED:-false}" != "true" ]; then
  echo '{"event":"database_seed_start"}'
  # 直接用 tsx 执行：prisma db seed 要在 PATH 里找 tsx，而容器里不经过 pnpm，找不到。
  ./node_modules/.bin/tsx prisma/seed.ts
fi

# 打开了“开放接口服务”的云托管会接管容器发往 api.weixin.qq.com 的请求，用的是它在容器里生成的自签名证书。
# Node 自带根证书，不认系统证书库，官方文档要求用这个变量指给它；否则登录时向微信核对登录凭证会因为
# 证书校验失败而报错。证书不存在时 Node 只打印一行警告，不影响启动。
export NODE_EXTRA_CA_CERTS=/app/cert/certificate.crt
if [ -f "$NODE_EXTRA_CA_CERTS" ]; then
  echo '{"event":"platform_certificate_present"}'
else
  echo '{"event":"platform_certificate_absent"}'
fi

echo '{"event":"api_start"}'
exec node dist/main.js
