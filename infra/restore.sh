#!/bin/sh
# Restores a dump from backup.sh. The dump goes into a new database first, so a broken file changes nothing.
set -eu
dump=$(realpath "${1:?usage: infra/restore.sh backups/patch-....dump}")
cd "$(dirname "$0")/.."
old="patch_before_$(date -u +%Y%m%d%H%M%S)"
sql() { docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -q -U patch -d postgres -c "$1"; }

printf 'Replace the live database with %s? Type "restore": ' "$dump"
read -r answer
[ "$answer" = restore ] || { echo "Nothing was changed."; exit 1; }

sql 'drop database if exists patch_restore'
sql 'create database patch_restore'
docker compose exec -T postgres pg_restore -U patch -d patch_restore --exit-on-error < "$dump"

docker compose stop api worker
sql "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('patch', 'patch_restore')" > /dev/null
sql "alter database patch rename to $old"
sql 'alter database patch_restore rename to patch'
# Queued jobs belong to the old data. The worker queues unfinished reviews and webhooks again by itself.
docker compose exec -T redis redis-cli flushall > /dev/null
docker compose up -d

echo "Restored. The previous database is kept as $old. When you no longer need it:"
echo "  docker compose exec postgres dropdb -U patch $old"
