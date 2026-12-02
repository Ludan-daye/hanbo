#!/usr/bin/env bash
# 在数据库服务器上安装或更新正式库。可以重复执行，不会动已有的数据、密码和证书。
#   sudo bash setup.sh 服务器公网IP [端口，默认 25432]
set -Eeuo pipefail
umask 077

if [ "$(id -u)" -ne 0 ]; then
  printf 'Run with sudo.\n' >&2
  exit 2
fi
host="${1:-}"
port="${2:-25432}"
if [[ ! "$host" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || [[ ! "$port" =~ ^[0-9]{2,5}$ ]]; then
  printf 'Usage: sudo bash setup.sh PUBLIC_IPV4 [PORT]\n' >&2
  exit 2
fi

base=/opt/hanbo-prod-db
source_dir="$(cd "$(dirname "$0")" && pwd)"
compose=(docker compose --env-file "$base/.env" -f "$base/compose.yaml")

install -d -m 755 "$base" "$base/config"
install -d -m 700 "$base/ca" "$base/backups"
install -m 644 "$source_dir/compose.yaml" "$base/compose.yaml"
install -m 644 "$source_dir/pg_hba.conf" "$base/config/pg_hba.conf"
install -m 700 "$source_dir/backup.sh" "$source_dir/connection.sh" "$base/"

# 密码只在第一次生成，之后沿用。
if [ ! -f "$base/.env" ]; then
  printf 'POSTGRES_PASSWORD=%s\nHANBO_APP_PASSWORD=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > "$base/.env"
fi
sed -i '/^HANBO_DB_HOST=/d;/^HANBO_DB_PORT=/d' "$base/.env"
printf 'HANBO_DB_HOST=%s\nHANBO_DB_PORT=%s\n' "$host" "$port" >> "$base/.env"

# 自己的证书机构：后端拿它的证书核对“连上的确实是这台数据库”。
if [ ! -f "$base/ca/ca.key" ]; then
  openssl ecparam -name prime256v1 -genkey -noout -out "$base/ca/ca.key"
  openssl req -x509 -new -key "$base/ca/ca.key" -sha256 -days 3650 -out "$base/ca/ca.crt" -config <(printf '%s\n' \
    '[req]' 'distinguished_name=dn' 'x509_extensions=v3' 'prompt=no' \
    '[dn]' 'CN=hanbo-prod-db-ca' \
    '[v3]' 'basicConstraints=critical,CA:TRUE' 'keyUsage=critical,keyCertSign,cRLSign' 'subjectKeyIdentifier=hash')
fi

# 服务器证书写明公网 IP；IP 换了就重新签发。
if [ ! -f "$base/config/server.crt" ] || ! openssl x509 -in "$base/config/server.crt" -noout -checkip "$host" | grep -q 'does match'; then
  request="$(mktemp)"
  openssl ecparam -name prime256v1 -genkey -noout -out "$base/config/server.key"
  openssl req -new -key "$base/config/server.key" -subj "/CN=$host" -out "$request"
  openssl x509 -req -in "$request" -CA "$base/ca/ca.crt" -CAkey "$base/ca/ca.key" -CAcreateserial -sha256 -days 3650 \
    -out "$base/config/server.crt" -extfile <(printf '%s\n' \
    "subjectAltName=IP:$host" 'basicConstraints=CA:FALSE' 'keyUsage=critical,digitalSignature' 'extendedKeyUsage=serverAuth')
  rm -f "$request"
fi
# 私钥必须属于容器里的 postgres 用户，否则数据库拒绝启动。
postgres_owner="$(docker run --rm --entrypoint sh postgres:16-alpine -c 'echo "$(id -u postgres):$(id -g postgres)"')"
chown "$postgres_owner" "$base/config/server.key"
chmod 600 "$base/config/server.key"
chmod 644 "$base/config/server.crt"

"${compose[@]}" config --quiet
"${compose[@]}" up -d --wait --wait-timeout 90 postgres
# 已经在运行时，让它重新读取访问规则和证书，不用重启。
"${compose[@]}" exec -T postgres psql -q -U postgres -d postgres -c 'SELECT pg_reload_conf()' < /dev/null > /dev/null

# 应用账号：只拥有应用库，没有超级用户权限。密码经标准输入传入，并且不让这几句进数据库日志。
app_password="$(grep -E '^HANBO_APP_PASSWORD=' "$base/.env" | cut -d= -f2-)"
"${compose[@]}" exec -T postgres psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres <<SQL
SET log_statement = 'none';
SET log_min_error_statement = 'panic';
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hanbo_app') THEN
    CREATE ROLE hanbo_app LOGIN;
  END IF;
END \$\$;
ALTER ROLE hanbo_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '$app_password';
ALTER DATABASE hanbo_prod OWNER TO hanbo_app;
REVOKE CONNECT ON DATABASE hanbo_prod FROM PUBLIC;
SQL
# 迁移里要用的扩展，由超级用户先建好。
"${compose[@]}" exec -T postgres psql -q -v ON_ERROR_STOP=1 -U postgres -d hanbo_prod \
  -c 'CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public' < /dev/null

install -m 644 "$source_dir/hanbo-prod-db-backup.service" "$source_dir/hanbo-prod-db-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now hanbo-prod-db-backup.timer > /dev/null

printf '{"event":"prod_db_ready","host":"%s","port":%s}\n' "$host" "$port"
