# デプロイ手順(Fly.io)

設計の根拠は `soonish-v1-design.md` §19.5。ここは手順だけ。

## なぜコンテナが要るのか

**PGroonga。** 日本語の語彙検索(§8)の中核で、これが無いと
「彼女と行きたくて保存した東京のお店」が引けない。そして PGroonga は:

- Neon / Supabase / RDS / Fly Postgres — **どれも拡張の追加を許していない**
- Cloudflare D1(SQLite)— pgvector すら入らない

拡張を入れた Postgres を自分で動かす以外に道が無い。それが
`server/docker/postgres/Dockerfile`。ここがコンテナ必須の唯一の理由で、
API とワーカーは Node が動けばどこでもよい(Fly が結局コンテナなので揃えてある)。

**捨てる選択肢もある。** PGroonga をやめれば全部マネージドに載る。
ただし日本語検索は Postgres 標準の FTS(日本語のトークナイザが無い)に落ちるので、
検索の質が製品の芯ごと落ちる。v1 では採らない。

---

## 1 回だけの準備

```bash
brew install flyctl && fly auth login
```

### DB を立てる

```bash
cd server
fly launch --no-deploy --name soonish-db --region nrt --config docker/postgres/fly.toml
fly volumes create pgdata --size 10 --region nrt -a soonish-db
fly secrets set POSTGRES_PASSWORD="$(openssl rand -base64 24)" -a soonish-db
fly deploy -a soonish-db --config docker/postgres/fly.toml --dockerfile docker/postgres/Dockerfile
```

**外に公開しない。** Fly の内部ネットワークからだけ届けばよい。

### R2 のバケットを作る

Cloudflare ダッシュボード → R2 → バケット作成(例 `soonish-imports`)。
API トークンは **Object Read & Write** で発行する。

### API とワーカーを立てる

```bash
fly launch --no-deploy --name soonish --region nrt

fly secrets set \
  DATABASE_URL="postgres://soonish:<上で作ったパスワード>@soonish-db.internal:5432/soonish" \
  JWT_SIGNING_SECRET="$(openssl rand -base64 32)" \
  API_BASE_URL="https://soonish.fly.dev" \
  BLOB_S3_ENDPOINT="https://<account-id>.r2.cloudflarestorage.com" \
  BLOB_S3_BUCKET="soonish-imports" \
  BLOB_S3_ACCESS_KEY_ID="..." \
  BLOB_S3_SECRET_ACCESS_KEY="..." \
  BLOB_S3_REGION="auto" \
  -a soonish

fly deploy -a soonish
```

`API_BASE_URL` は **OAuth の issuer になる**。独自ドメインに移すときは
ここも変える(発行済みのトークンは issuer が変わると無効になる)。

### マイグレーション

```bash
fly ssh console -a soonish -C "pnpm --filter @soonish/db db:migrate"
```

拡張の作成もこのコマンドが行う(`packages/db/src/migrate.ts`)。

### cleanup を定期実行する

期限切れの scope / 認可コード / トークンと、孤児になったアップロードを掃除する。
1 日 1 回で足りる。

```bash
fly machine run . --schedule daily -a soonish \
  --command "pnpm --filter @soonish/worker exec tsx -e \
    'import {makeWorkerUtils} from \"graphile-worker\";
     const u = await makeWorkerUtils({connectionString: process.env.DATABASE_URL});
     await u.addJob(\"cleanup\", {}); await u.release();'"
```

---

## 毎回のデプロイ

```bash
cd server && fly deploy -a soonish
```

`fly.toml` の `[processes]` で API とワーカーが同じイメージから立ち上がる。
**版がずれないのが要**で、別々のアプリにすると片方だけ古い状態が起きる。

### 確認

```bash
curl https://soonish.fly.dev/health          # revision がデプロイした版か
fly logs -a soonish
fly status -a soonish                         # api と worker の両方が動いているか
```

---

## 接続先を切り替える

iOS 側の API のベース URL を本番に向ける。デプロイのたびに変えるものではないので、
`SoonishEnvironment` の既定値を変更する。

MCP の URL は `https://soonish.fly.dev/mcp`。
アプリの「いつものAI」から出るチュートリアルにこの URL が表示される。

---

## 落とし穴

- **`DEV_AUTH_ENABLED` を本番に置かない。** 置いてもサーバー側の多重ガードが
  localhost 以外で拒否するが、そもそも渡さない(`apps/api/src/auth/dev-auth.ts`)。
- **`min_machines_running` を 0 にしない。** MCP クライアントは前触れなく叩きに来る。
  コールドスタート中に OAuth のやり取りが落ちると、ユーザーには
  「AI から繋がらない」としか見えない。
- **アップロード置き場は R2 にする。** API とワーカーは別のマシンなので、
  ローカルディスクだとワーカーがアップロードを読めない(同じ形の事故を一度踏んだ。§9.6)。
- **DB のバックアップは自前。** Fly のボリュームスナップショットは既定で 5 日保持。
  `fly volumes snapshots list` で確認できる。足りなければ `pg_dump` を別途回す。
