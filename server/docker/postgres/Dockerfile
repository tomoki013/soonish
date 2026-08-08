# Soonish が必要とする拡張入りの Postgres。
#   - pgvector: ベクトル検索(設計書 §8)
#   - PGroonga: 日本語の語彙検索(同上)
# 公式イメージにはどちらも入っていないため、ここで 1 枚にまとめる。
# ローカル・CI・本番で同じ土台を使うことで「手元では通るのに」を防ぐ。
FROM postgres:17-bookworm

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends wget lsb-release ca-certificates gnupg; \
    \
    # PGroonga の公式 apt リポジトリ
    wget -q https://packages.groonga.org/debian/groonga-apt-source-latest-bookworm.deb; \
    apt-get install -y --no-install-recommends ./groonga-apt-source-latest-bookworm.deb; \
    rm groonga-apt-source-latest-bookworm.deb; \
    apt-get update; \
    apt-get install -y --no-install-recommends postgresql-17-pgdg-pgroonga; \
    \
    # pgvector
    apt-get install -y --no-install-recommends postgresql-17-pgvector; \
    \
    apt-get purge -y --auto-remove wget lsb-release gnupg; \
    rm -rf /var/lib/apt/lists/*

# 初期化時に拡張を作っておく(アプリのロールには superuser 権限が無いため)
RUN printf '%s\n' \
    'CREATE EXTENSION IF NOT EXISTS "vector";' \
    'CREATE EXTENSION IF NOT EXISTS "pgroonga";' \
    > /docker-entrypoint-initdb.d/00-extensions.sql
