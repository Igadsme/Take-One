#!/usr/bin/env bash
set -euo pipefail
container="${1:?pass the PostgreSQL service container ID}"
docker exec "$container" pg_dump -U takeone -Fc takeone_test > /tmp/takeone-ci.dump
docker exec "$container" createdb -U takeone takeone_restore_test
docker exec -i "$container" pg_restore -U takeone --exit-on-error -d takeone_restore_test < /tmp/takeone-ci.dump
query='SELECT (SELECT count(*) FROM "User"),(SELECT count(*) FROM "Message"),(SELECT count(*) FROM "Activity"),(SELECT count(*) FROM "Memory"),(SELECT count(*) FROM "_prisma_migrations");'
source="$(docker exec "$container" psql -U takeone -d takeone_test -Atc "$query")"
restored="$(docker exec "$container" psql -U takeone -d takeone_restore_test -Atc "$query")"
test "$source" = "$restored"
docker exec "$container" psql -U takeone -d takeone_restore_test -v ON_ERROR_STOP=1 -Atc "SELECT count(*) FROM pg_trigger WHERE tgname IN ('chat_tombstone','match_chat_check','snapshot_immutable')" | grep -qx 3
echo "Populated PostgreSQL backup/restore smoke passed: $restored"
rm -f /tmp/takeone-ci.dump
