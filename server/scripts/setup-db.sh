#!/usr/bin/env bash
# ローカル開発用の Postgres セットアップ。
#
#   $ ./scripts/setup-db.sh
#
# 拡張(vector / pgroonga)の作成には superuser 権限が要るため、
# アプリ用ロールではなく管理ユーザーでここだけ先に済ませておく。
# アプリ側の migrate は `create extension if not exists` を流すが、
# 既に存在すれば何もしないので権限エラーにはならない。
set -euo pipefail

ADMIN_DB="${ADMIN_DB:-postgres}"
APP_ROLE="${APP_ROLE:-soonish}"
APP_PASSWORD="${APP_PASSWORD:-soonish}"
DATABASES=("${DEV_DB:-soonish_dev}" "${TEST_DB:-soonish_test}")

psql -d "$ADMIN_DB" -tc "select 1 from pg_roles where rolname='$APP_ROLE'" | grep -q 1 \
  || psql -d "$ADMIN_DB" -c "create role $APP_ROLE login password '$APP_PASSWORD'"

for db in "${DATABASES[@]}"; do
  psql -d "$ADMIN_DB" -tc "select 1 from pg_database where datname='$db'" | grep -q 1 \
    || createdb -O "$APP_ROLE" "$db"

  psql -d "$db" -v ON_ERROR_STOP=1 <<SQL
create extension if not exists "vector";
create extension if not exists "pgroonga";
grant all on schema public to $APP_ROLE;
grant all privileges on database $db to $APP_ROLE;
SQL
  echo "[setup-db] ready: $db"
done
