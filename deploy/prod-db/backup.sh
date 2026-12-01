#!/usr/bin/env bash
# 每天备份一次正式库，保留 30 天。照片和录像在云托管的对象存储里，不在这里。
set -Eeuo pipefail
umask 077

root=/opt/hanbo-prod-db/backups
backup_dir="$root/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -m 700 "$backup_dir"
docker compose --env-file /opt/hanbo-prod-db/.env -f /opt/hanbo-prod-db/compose.yaml exec -T postgres \
  pg_dump -U postgres -d hanbo_prod --format=custom --no-owner --no-acl < /dev/null > "$backup_dir/database.dump"
cd "$backup_dir"
sha256sum database.dump > SHA256SUMS
find "$root" -mindepth 1 -maxdepth 1 -type d -name '20*T*Z' -mtime +30 -exec rm -rf {} +
printf '{"event":"prod_db_backup_completed","path":"%s"}\n' "$backup_dir"
