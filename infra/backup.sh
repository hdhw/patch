#!/bin/sh
# Writes one checked dump of the database to BACKUP_DIR and deletes dumps older than BACKUP_KEEP_DAYS.
set -eu
cd "$(dirname "$0")/.."
umask 077
dir=${BACKUP_DIR:-backups}
keep=${BACKUP_KEEP_DAYS:-14}
mkdir -p "$dir"
file="$dir/patch-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f "$file.part"' EXIT

docker compose exec -T postgres pg_dump -U patch -d patch -Fc > "$file.part"
docker compose exec -T postgres pg_restore --list < "$file.part" > /dev/null
mv "$file.part" "$file"
find "$dir" -maxdepth 1 -name 'patch-*.dump' -mtime +"$keep" -delete
echo "Saved $file"
