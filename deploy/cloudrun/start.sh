#!/bin/sh
# 云托管容器的启动命令：先把数据库升到当前版本，再启动服务。
# 多个实例同时启动时，迁移由数据库锁保证只执行一次；基础数据是收敛式写入，重复执行没有副作用。
set -eu
cd /app/apps/api

echo '{"event":"database_migrate_start"}'
./node_modules/.bin/prisma migrate deploy

# 角色和权限的基础数据。数据库离得远时这一步会拖慢启动，首次部署成功后可以设 SKIP_DB_SEED=true 跳过；
# 之后凡是升级了权限定义的版本，要去掉这个变量再部署一次。
if [ "${SKIP_DB_SEED:-false}" != "true" ]; then
  echo '{"event":"database_seed_start"}'
  # 直接用 tsx 执行：prisma db seed 要在 PATH 里找 tsx，而容器里不经过 pnpm，找不到。
  ./node_modules/.bin/tsx prisma/seed.ts
fi

echo '{"event":"api_start"}'
exec node dist/main.js
