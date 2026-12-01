#!/usr/bin/env bash
# 打印云托管要填的两项环境变量：数据库连接串和证书机构的证书。
# 输出里有数据库密码：只重定向进文件，不要贴到聊天、工单或仓库里。
#   sudo bash /opt/hanbo-prod-db/connection.sh > 本地文件
set -Eeuo pipefail

base=/opt/hanbo-prod-db
value() {
  grep -E "^$1=" "$base/.env" | cut -d= -f2-
}
printf '{\n  "DATABASE_URL": "postgresql://hanbo_app:%s@%s:%s/hanbo_prod?schema=public&sslmode=require&sslaccept=strict&sslcert=/tmp/hanbo-db-ca.crt&connection_limit=10",\n  "DATABASE_CA_CERT_BASE64": "%s"\n}\n' \
  "$(value HANBO_APP_PASSWORD)" "$(value HANBO_DB_HOST)" "$(value HANBO_DB_PORT)" "$(base64 -w0 "$base/ca/ca.crt")"
